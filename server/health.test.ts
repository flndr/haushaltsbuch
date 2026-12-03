// Gesundheit (health.ts) gegen eine eigene Datenbank im Speicher, mit erfundenen Bons: dieselbe
// Zählregel wie die Auswertung, unabhängig von Kategorie und „Ausgeschlossen“, und was beim Einordnen
// und Merken woher kommt (PLAN.md Abschnitt 15).
import { beforeEach, describe, expect, it } from 'bun:test'
import type { Database } from 'bun:sqlite'
import type { Health, HealthTotals, LineKind, LinkScope } from '../shared/types.ts'
import { previousRange, statsFor } from './counting.ts'
import {
  applyRatings,
  healthFor,
  healthFromModel,
  healthFromRules,
  healthFromSameText,
  healthMissing,
  knownProductTypes,
  missingHealth,
  ratingRequest,
  rememberHealth,
  setItemHealth,
} from './health.ts'
import { excludeItem, listItemRows } from './items.ts'
import { ruleKey } from './logic.ts'
import { openDatabase } from './migrations.ts'

let db: Database

beforeEach(() => {
  db = openDatabase(':memory:')
})

const cat = (key: string) => (db.prepare('SELECT id FROM categories WHERE key = ?').get(key) as { id: number }).id

function receipt(merchant: string, date: string): number {
  return Number(db.prepare('INSERT INTO receipts (merchant, date) VALUES (?, ?)').run(merchant, date).lastInsertRowid)
}

interface LineInput {
  text: string
  cents: number
  kind?: LineKind
  category?: string
  parent?: number
  scope?: LinkScope
  health?: Health
  source?: 'rule' | 'model' | 'user'
  type?: string
}

function lines(receiptId: number, input: LineInput[]): number[] {
  const insert = db.prepare(
    `INSERT INTO items (receipt_id, line_no, raw_text, rule_key, name, price_cents, category_id, kind, parent_id, link_scope, link_source,
       category_source, health, health_source, product_type)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  const ids: number[] = []
  input.forEach((l, i) => {
    const scope = l.scope ?? (l.parent !== undefined ? 'item' : null)
    const categoryId = l.category ? cat(l.category) : null
    ids.push(
      Number(
        insert.run(
          receiptId,
          i,
          l.text,
          ruleKey(l.text),
          l.text,
          l.cents,
          categoryId,
          l.kind ?? 'item',
          l.parent === undefined ? null : ids[l.parent]!,
          scope,
          scope ? 'user' : null,
          categoryId === null ? null : 'model',
          l.health ?? null,
          l.health ? (l.source ?? 'model') : null,
          l.type ?? null,
        ).lastInsertRowid,
      ),
    )
  })
  return ids
}

/**
 * Testmarkt im November: Rabatt unter den Chips, Pfand und Preisvorteil an der Cola, Leergut, Coupon auf
 * den Einkauf, ein Babybrei (ignoriert) und ein noch nicht eingestuftes Brot.
 */
function market(date = '2026-11-10'): { id: number; lines: number[] } {
  const id = receipt('Testmarkt', date)
  return {
    id,
    lines: lines(id, [
      { text: 'BROKKOLI 500G', cents: 199, category: 'obst-gemuese', health: 'preferred', type: 'Brokkoli' },
      { text: 'CHIPS PAPRIKA', cents: 249, category: 'suesses-snacks', health: 'not_preferred', type: 'Chips' },
      { text: 'Rabatt 20%', cents: -50, kind: 'discount', parent: 1 },
      { text: 'COLA 1,5L', cents: 129, category: 'getraenke', health: 'not_preferred', type: 'Cola' },
      { text: 'EW-Pfand', cents: 25, kind: 'deposit', parent: 3 },
      { text: 'Preisvorteil', cents: -10, kind: 'discount', parent: 3 },
      { text: 'BABYBREI APFEL', cents: 229, category: 'baby-kind', health: 'ignored', type: 'Babybrei' },
      { text: 'VOLLKORNBROT', cents: 229, category: 'backwaren' },
      { text: 'Leergut', cents: -75, kind: 'deposit_return' },
      { text: 'Coupon Einkauf', cents: -100, kind: 'discount', scope: 'receipt' },
    ]),
  }
}

const sum = (t: HealthTotals) => t.preferredCents + t.notPreferredCents + t.ignoredCents + t.uncertainCents + t.openCents

/** Schwelle wie in der App (HEALTH_MIN_CONFIDENCE) */
const MIN = 0.7

describe('Zählregel', () => {
  it('rechnet wie die Auswertung: Rabatte beim Artikel, Pfand nie, Summe = Ausgaben', () => {
    market()
    const stats = statsFor(db, '2026-11-01', '2026-11-30')
    const h = healthFor(db, '2026-11-01', '2026-11-30')
    expect(sum(h.totals)).toBe(stats.totalCents)
    expect(h.totals).toEqual(stats.health)
    // Coupon −1,00 € nach größten Resten auf 199 / 199 / 119 / 229 / 229: −20 / −20 / −12 / −24 / −24
    expect(h.totals).toMatchObject({
      preferredCents: 179,
      notPreferredCents: 179 + 107,
      ignoredCents: 205,
      uncertainCents: 0,
      openCents: 205,
      preferredCount: 1,
      notPreferredCount: 2,
      ignoredCount: 1,
      uncertainCount: 0,
      openCount: 1,
    })
    // Positionen-Seite: dieselben Beträge je Einstufung
    const rows = listItemRows(db, '2026-11-01', '2026-11-30').filter((r) => r.excluded === null)
    const of = (health: Health | null) => rows.filter((r) => r.health === health).reduce((n, r) => n + r.paidCents, 0)
    expect([of('preferred'), of('not_preferred'), of('ignored'), of(null)]).toEqual([
      h.totals.preferredCents,
      h.totals.notPreferredCents,
      h.totals.ignoredCents,
      h.totals.openCents,
    ])
  })

  it('„Ignoriert“ ändert nur die Gesundheit: Summe, Kategorien und Diagramm der Auswertung bleiben', () => {
    const m = market()
    const before = statsFor(db, '2026-11-01', '2026-11-30')
    expect(setItemHealth(db, m.lines[1]!, 'ignored', false)).toBe(true)
    const after = statsFor(db, '2026-11-01', '2026-11-30')
    const { health: hb, ...restBefore } = before
    const { health: ha, ...restAfter } = after
    expect(restAfter).toEqual(restBefore)
    expect(ha.notPreferredCents).toBe(hb.notPreferredCents - 179)
    expect(ha.ignoredCents).toBe(hb.ignoredCents + 179)
    expect(db.prepare('SELECT category_id, category_source FROM items WHERE id = ?').get(m.lines[1]!)).toEqual({
      category_id: cat('suesses-snacks'),
      category_source: 'model',
    })
  })

  it('Ausgeschlossenes fehlt auch bei der Gesundheit; die Einstufung bleibt dabei stehen', () => {
    const m = market()
    excludeItem(db, m.lines[1]!)
    const stats = statsFor(db, '2026-11-01', '2026-11-30')
    const h = healthFor(db, '2026-11-01', '2026-11-30')
    expect(sum(h.totals)).toBe(stats.totalCents)
    expect(h.totals.notPreferredCount).toBe(1)
    expect(h.notPreferred.map((p) => p.name)).toEqual(['COLA 1,5L'])
    expect(db.prepare('SELECT health FROM items WHERE id = ?').get(m.lines[1]!)).toEqual({ health: 'not_preferred' })
    // ganzer Bon ausgeschlossen: nichts mehr
    db.prepare('UPDATE receipts SET excluded = 1 WHERE id = ?').run(m.id)
    expect(sum(healthFor(db, '2026-11-01', '2026-11-30').totals)).toBe(0)
  })

  it('Duplikate zählen nicht; ein Rabatt ohne Artikel ist „noch nicht eingestuft“', () => {
    const m = market()
    const dup = market()
    db.prepare('UPDATE receipts SET duplicate_of = ?, duplicate_match = ? WHERE id = ?').run(m.id, 'sure', dup.id)
    const loose = receipt('Bäcker', '2026-11-12')
    lines(loose, [{ text: 'Rabatt', cents: -30, kind: 'discount', scope: 'open' }])
    const stats = statsFor(db, '2026-11-01', '2026-11-30')
    const h = healthFor(db, '2026-11-01', '2026-11-30')
    expect(sum(h.totals)).toBe(stats.totalCents)
    expect(h.totals.openCents).toBe(205 - 30)
  })

  it('Monate, Kategorien und „am meisten nicht bevorzugt“', () => {
    market('2026-10-05')
    const m = market()
    const h = healthFor(db, '2026-11-01', '2026-11-30')
    expect(h.months.map((x) => x.month)).toEqual(['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'])
    expect(h.months.at(-1)).toEqual({ month: '2026-11', preferredCents: 179, notPreferredCents: 286 })
    expect(h.months.at(-2)).toEqual({ month: '2026-10', preferredCents: 179, notPreferredCents: 286 })
    expect(h.byCategory.find((c) => c.categoryId === cat('suesses-snacks'))).toEqual({
      categoryId: cat('suesses-snacks'),
      preferredCents: 0,
      notPreferredCents: 179,
      ignoredCents: 0,
    })
    expect(h.notPreferred.map((p) => [p.name, p.count, p.cents, p.latestItemId])).toEqual([
      ['CHIPS PAPRIKA', 1, 179, m.lines[1]!],
      ['COLA 1,5L', 1, 107, m.lines[3]!],
    ])
  })
})

describe('Vormonat bis zum gleichen Tag', () => {
  it('läuft der Monat noch, gilt der Vormonat bis zum gleichen Tag, sonst ganz', () => {
    expect(previousRange('2026-11-01', '2026-11-30', '2026-11-28')).toEqual({ from: '2026-10-01', to: '2026-10-28', partial: true })
    expect(previousRange('2026-11-01', '2026-11-30', '2026-12-02')).toEqual({ from: '2026-10-01', to: '2026-10-31', partial: false })
    expect(previousRange('2026-03-01', '2026-03-31', '2026-03-30')).toEqual({ from: '2026-02-01', to: '2026-02-28', partial: true })
    expect(previousRange('2026-01-01', '2026-01-31', '2026-01-03')).toEqual({ from: '2025-12-01', to: '2025-12-03', partial: true })
    expect(previousRange('2026-11-01', '2026-11-15', '2026-11-28')).toBeNull()
    expect(previousRange('2026-01-01', '2026-12-31', '2026-11-28')).toBeNull()
  })

  it('rechnet den Vormonat in /stats mit derselben Zählregel', () => {
    market('2026-10-05')
    market('2026-10-29')
    market()
    const stats = statsFor(db, '2026-11-01', '2026-11-30', '2026-11-28')
    expect(stats.previous).toEqual({ from: '2026-10-01', to: '2026-10-28', totalCents: stats.totalCents, partial: true })
    expect(statsFor(db, '2026-11-01', '2026-11-30', '2026-12-05').previous!.totalCents).toBe(2 * stats.totalCents)
  })
})

describe('Herkunft beim Einordnen und Merken', () => {
  it('Regel vor Modell vor gleichem Bon-Text; von Hand Gesetztes bleibt immer', () => {
    const old = receipt('Testmarkt', '2026-10-01')
    lines(old, [
      { text: 'COLA 1,5L', cents: 129, health: 'not_preferred', type: 'Cola' },
      { text: 'KAFFEE CREMA', cents: 999, health: 'preferred', source: 'user', type: 'Kaffee' },
    ])
    db.prepare("INSERT INTO rules (rule_key, health) VALUES (?, 'ignored')").run(ruleKey('ZAHNCREME'))
    const now = receipt('Testmarkt', '2026-11-10')
    const ids = lines(now, [
      { text: 'COLA 1,5L', cents: 129 },
      { text: 'KAFFEE CREMA', cents: 999 },
      { text: 'ZAHNCREME', cents: 395 },
      { text: 'NEUES PRODUKT', cents: 100 },
    ])
    healthFromRules(db, ids)
    healthFromModel(db, ids[2]!, { health: 'preferred', healthConfidence: 0.9, productType: 'Zahnpasta' }, MIN)
    healthFromModel(db, ids[3]!, { health: 'not_preferred', healthConfidence: 0.9, productType: 'Neues' }, MIN)
    healthFromSameText(db, ids)
    const got = db.prepare(`SELECT raw_text, health, health_source, product_type FROM items WHERE receipt_id = ? ORDER BY id`).all(now)
    expect(got).toEqual([
      { raw_text: 'COLA 1,5L', health: 'not_preferred', health_source: 'model', product_type: 'Cola' },
      // eine nicht gemerkte Entscheidung des Nutzers gilt nur für ihren Kauf; die Produktart schon
      { raw_text: 'KAFFEE CREMA', health: null, health_source: null, product_type: 'Kaffee' },
      { raw_text: 'ZAHNCREME', health: 'ignored', health_source: 'rule', product_type: 'Zahnpasta' },
      { raw_text: 'NEUES PRODUKT', health: 'not_preferred', health_source: 'model', product_type: 'Neues' },
    ])
    expect(knownProductTypes(db).slice(0, 2).sort()).toEqual(['Cola', 'Kaffee'])
  })

  it('merken: Regel ohne Kategorie, andere Käufe folgen, außer von Hand eingestufte', () => {
    const a = receipt('Testmarkt', '2026-10-01')
    const [handSet] = lines(a, [{ text: 'BUTTERHOERNCHEN', cents: 120, health: 'not_preferred', source: 'user' }])
    const b = receipt('Testmarkt', '2026-10-08')
    const [byModel] = lines(b, [{ text: 'BUTTERHOERNCHEN', cents: 120, health: 'not_preferred', type: 'Hörnchen' }])
    const c = receipt('Testmarkt', '2026-11-10')
    const [current] = lines(c, [{ text: 'BUTTERHOERNCHEN', cents: 120, category: 'backwaren', health: 'not_preferred' }])
    expect(setItemHealth(db, current!, 'preferred', true)).toBe(true)
    const key = ruleKey('BUTTERHOERNCHEN')
    expect(db.prepare('SELECT category_id, health, product_type FROM rules WHERE rule_key = ?').get(key)).toEqual({
      category_id: null,
      health: 'preferred',
      product_type: 'Hörnchen',
    })
    const of = (id: number) => db.prepare('SELECT health, health_source, category_id FROM items WHERE id = ?').get(id)
    expect(of(current!)).toEqual({ health: 'preferred', health_source: 'user', category_id: cat('backwaren') })
    expect(of(byModel!)).toEqual({ health: 'preferred', health_source: 'rule', category_id: null })
    expect(of(handSet!)).toEqual({ health: 'not_preferred', health_source: 'user', category_id: null })
    // nochmal merken: nichts mehr umzustellen; eine Kategorie-Regel ändert die Gesundheit nicht
    expect(rememberHealth(db, key, 'preferred', current!)).toBe(0)
    db.prepare('UPDATE rules SET category_id = ? WHERE rule_key = ?').run(cat('backwaren'), key)
    expect(db.prepare('SELECT health FROM rules WHERE rule_key = ?').get(key)).toEqual({ health: 'preferred' })
    // zurück auf „noch nicht eingestuft“
    setItemHealth(db, current!, null, true)
    expect(of(current!)).toEqual({ health: null, health_source: null, category_id: cat('backwaren') })
  })
})

describe('Nachtragen', () => {
  it('nimmt nur zählende Artikel ohne Gesundheit oder Produktart und überschreibt nichts', () => {
    const m = market()
    const dup = market()
    db.prepare('UPDATE receipts SET duplicate_of = ? WHERE id = ?').run(m.id, dup.id)
    const off = market()
    db.prepare('UPDATE receipts SET excluded = 1 WHERE id = ?').run(off.id)
    const handSet = receipt('Bäcker', '2026-11-11')
    const [bun, cake] = lines(handSet, [
      { text: 'BROETCHEN', cents: 40, category: 'backwaren', health: 'preferred', source: 'user' },
      { text: 'KUCHEN', cents: 250, category: 'backwaren' },
    ])
    excludeItem(db, cake!)
    const missing = missingHealth(db)
    expect([...missing.entries()]).toEqual([
      [m.id, [m.lines[7]!]],
      [handSet, [bun!]],
    ])
    expect(healthMissing(db)).toEqual({ receipts: 2, items: 2, estimateMicroUsd: null })
    db.exec("INSERT INTO ai_usage (kind, model, cost_micro_usd) VALUES ('classify', 'gpt-6-luna', 300), ('classify', 'gpt-6-luna', 500)")
    expect(healthMissing(db).estimateMicroUsd).toBe(800)

    const request = ratingRequest(db, handSet, [bun!])
    expect(request.lines.map((l) => [l.rawText, l.category])).toEqual([
      ['BROETCHEN', 'Backwaren'],
      ['KUCHEN', 'Ausgeschlossen'],
    ])
    expect(request.ask).toEqual([0])
    applyRatings(db, [bun!], [{ health: 'not_preferred', healthConfidence: 0.95, productType: 'Brötchen' }], MIN)
    expect(db.prepare('SELECT health, health_source, product_type, category_id FROM items WHERE id = ?').get(bun!)).toEqual({
      health: 'preferred',
      health_source: 'user',
      product_type: 'Brötchen',
      category_id: cat('backwaren'),
    })
    applyRatings(db, [m.lines[7]!], [{ health: 'preferred', healthConfidence: 0.95, productType: 'Vollkornbrot' }], MIN)
    expect(missingHealth(db).size).toBe(0)
  })
})

describe('Unsichere Gesundheit (offen mit Vorschlag)', () => {
  const state = (id: number) =>
    db.prepare('SELECT health, health_source, suggested_health, health_confidence, category_id FROM items WHERE id = ?').get(id) as {
      health: Health | null
      health_source: string | null
      suggested_health: Health | null
      health_confidence: number | null
      category_id: number | null
    }

  it('bleibt unter der Schwelle offen; ändert nichts an Summe, Kategorien und Diagramm der Auswertung', () => {
    const m = market()
    const bread = m.lines[7]!
    const before = statsFor(db, '2026-11-01', '2026-11-30')
    expect(healthFromModel(db, bread, { health: 'not_preferred', healthConfidence: 0.55, productType: 'Brot' }, MIN)).toBe('uncertain')
    expect(state(bread)).toEqual({ health: null, health_source: null, suggested_health: 'not_preferred', health_confidence: 0.55, category_id: cat('backwaren') })
    const after = statsFor(db, '2026-11-01', '2026-11-30')
    const { health: hb, ...restBefore } = before
    const { health: ha, ...restAfter } = after
    expect(restAfter).toEqual(restBefore)
    // nicht in den Prozenten: Bevorzugt und Nicht bevorzugt bleiben, das Brot zählt als offen statt nicht eingestuft
    expect(ha).toMatchObject({ preferredCents: hb.preferredCents, notPreferredCents: hb.notPreferredCents, uncertainCents: 205, uncertainCount: 1, openCents: 0, openCount: 0 })
    const h = healthFor(db, '2026-11-01', '2026-11-30')
    expect(sum(h.totals)).toBe(after.totalCents)
    expect(h.byCategory.some((c) => c.categoryId === cat('backwaren'))).toBe(false)
    expect(h.months.at(-1)).toEqual({ month: '2026-11', preferredCents: 179, notPreferredCents: 286 })
    expect(h.notPreferred.map((p) => p.name)).toEqual(['CHIPS PAPRIKA', 'COLA 1,5L'])
    // Positionen-Seite: Vorschlag und Sicherheit an der Zeile
    const row = listItemRows(db, '2026-11-01', '2026-11-30').find((r) => r.id === bread)!
    expect(row).toMatchObject({ health: null, suggestedHealth: 'not_preferred', healthConfidence: 0.55, paidCents: 205 })
    // offen ist nicht „fehlt“: das Nachtragen fragt nicht noch einmal
    expect(missingHealth(db).size).toBe(0)
  })

  it('ab der Schwelle sicher; ein nur vermuteter Name ist immer unsicher', () => {
    const r = receipt('Testmarkt', '2026-11-10')
    const [sure, guessed] = lines(r, [
      { text: 'APFELSAFT', cents: 199 },
      { text: 'KNSP.RIEG.', cents: 99 },
    ])
    db.prepare("UPDATE items SET name_source = 'guess' WHERE id = ?").run(guessed!)
    expect(healthFromModel(db, sure!, { health: 'preferred', healthConfidence: 0.7, productType: 'Saft' }, MIN)).toBe('sure')
    expect(healthFromModel(db, guessed!, { health: 'not_preferred', healthConfidence: 0.97, productType: 'Riegel' }, MIN)).toBe('uncertain')
    expect(state(sure!)).toMatchObject({ health: 'preferred', health_source: 'model', suggested_health: null, health_confidence: 0.7 })
    expect(state(guessed!)).toMatchObject({ health: null, suggested_health: 'not_preferred', health_confidence: 0.97 })
  })

  it('das Modell überschreibt nie, was Nutzer oder Regel gesetzt haben; ein neuer Vorschlag ersetzt den alten', () => {
    const r = receipt('Testmarkt', '2026-11-10')
    const [byHand, open] = lines(r, [
      { text: 'KAFFEE CREMA', cents: 999, health: 'preferred', source: 'user' },
      { text: 'FRUCHTJOGHURT', cents: 49 },
    ])
    expect(healthFromModel(db, byHand!, { health: 'not_preferred', healthConfidence: 0.99, productType: 'Kaffee' }, MIN)).toBeNull()
    expect(state(byHand!)).toMatchObject({ health: 'preferred', health_source: 'user', suggested_health: null })
    healthFromModel(db, open!, { health: 'preferred', healthConfidence: 0.6, productType: null }, MIN)
    healthFromModel(db, open!, { health: 'not_preferred', healthConfidence: 0.65, productType: null }, MIN)
    expect(state(open!)).toMatchObject({ health: null, suggested_health: 'not_preferred', health_confidence: 0.65 })
    // „Sonstiges neu prüfen“ oder eine spätere Antwort mit Sicherheit macht es sicher
    healthFromModel(db, open!, { health: 'not_preferred', healthConfidence: 0.9, productType: null }, MIN)
    expect(state(open!)).toMatchObject({ health: 'not_preferred', health_source: 'model', suggested_health: null })
  })

  it('Regel und Nutzer sind sicher und räumen den Vorschlag ab; merken stellt offene Käufe mit um', () => {
    const a = receipt('Testmarkt', '2026-10-01')
    const [older] = lines(a, [{ text: 'NUSSSCHNECKE', cents: 129 }])
    const b = receipt('Testmarkt', '2026-11-10')
    const [current, other] = lines(b, [
      { text: 'NUSSSCHNECKE', cents: 129, category: 'backwaren' },
      { text: 'MUESLI KNUSPER', cents: 249 },
    ])
    for (const id of [older!, current!]) healthFromModel(db, id, { health: 'not_preferred', healthConfidence: 0.6, productType: 'Gebäck' }, MIN)
    expect(setItemHealth(db, current!, 'not_preferred', true)).toBe(true)
    expect(state(current!)).toEqual({ health: 'not_preferred', health_source: 'user', suggested_health: null, health_confidence: null, category_id: cat('backwaren') })
    expect(state(older!)).toMatchObject({ health: 'not_preferred', health_source: 'rule', suggested_health: null, health_confidence: null })
    // eine gemerkte Regel schlägt einen offenen Vorschlag beim nächsten Einordnen
    healthFromModel(db, other!, { health: 'preferred', healthConfidence: 0.5, productType: 'Müsli' }, MIN)
    db.prepare("INSERT INTO rules (rule_key, health) VALUES (?, 'not_preferred')").run(ruleKey('MUESLI KNUSPER'))
    healthFromRules(db, [other!])
    expect(state(other!)).toMatchObject({ health: 'not_preferred', health_source: 'rule', suggested_health: null, health_confidence: null })
  })

  it('gleicher Bon-Text: ein offener Vorschlag bleibt offen, ein sicherer bleibt sicher (außer bei vermutetem Namen)', () => {
    const a = receipt('Testmarkt', '2026-10-01')
    const [openOld, sureOld] = lines(a, [
      { text: 'FRUCHTJOGHURT', cents: 49 },
      { text: 'COLA 1,5L', cents: 129 },
    ])
    healthFromModel(db, openOld!, { health: 'preferred', healthConfidence: 0.6, productType: 'Fruchtjoghurt' }, MIN)
    healthFromModel(db, sureOld!, { health: 'not_preferred', healthConfidence: 0.95, productType: 'Cola' }, MIN)
    const b = receipt('Testmarkt', '2026-11-10')
    const ids = lines(b, [
      { text: 'FRUCHTJOGHURT', cents: 49, category: 'milch-eier' },
      { text: 'COLA 1,5L', cents: 129, category: 'getraenke' },
      { text: 'COLA 1,5L', cents: 129, category: 'getraenke' },
    ])
    db.prepare("UPDATE items SET name_source = 'guess' WHERE id = ?").run(ids[2]!)
    healthFromSameText(db, ids)
    expect(ids.map((id) => state(id))).toEqual([
      { health: null, health_source: null, suggested_health: 'preferred', health_confidence: 0.6, category_id: cat('milch-eier') },
      { health: 'not_preferred', health_source: 'model', suggested_health: null, health_confidence: 0.95, category_id: cat('getraenke') },
      { health: null, health_source: null, suggested_health: 'not_preferred', health_confidence: 0.95, category_id: cat('getraenke') },
    ])
  })

  it('Nachtragen: Unsicheres bleibt offen und wird gezählt', () => {
    const r = receipt('Testmarkt', '2026-11-10')
    const ids = lines(r, [
      { text: 'BANANEN', cents: 179 },
      { text: 'FRUCHTJOGHURT', cents: 49 },
    ])
    expect([...missingHealth(db).values()]).toEqual([ids])
    const result = applyRatings(
      db,
      ids,
      [
        { health: 'preferred', healthConfidence: 0.98, productType: 'Bananen' },
        { health: 'not_preferred', healthConfidence: 0.62, productType: 'Fruchtjoghurt' },
      ],
      MIN,
    )
    expect(result).toEqual({ rated: 2, uncertain: 1 })
    expect(state(ids[1]!)).toMatchObject({ health: null, suggested_health: 'not_preferred' })
    expect(missingHealth(db).size).toBe(0)
  })
})
