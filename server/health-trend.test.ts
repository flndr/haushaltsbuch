// Gesundheit im Verlauf (health-trend.ts) gegen eine eigene Datenbank im Speicher, mit erfundenen Bons:
// dieselbe Zählregel wie `GET /health` (Rabatte beim Artikel, Pfand, Ausgeschlossenes und Duplikate nie,
// offene Gesundheit nicht in den Anteilen).
import { beforeEach, describe, expect, it } from 'bun:test'
import type { Database } from 'bun:sqlite'
import type { Health, LineKind, LinkScope } from '../shared/types.ts'
import { statsFor } from './counting.ts'
import { healthFor, setItemHealth } from './health.ts'
import { firstRatedDay, healthTrendFor } from './health-trend.ts'
import { excludeItem } from './items.ts'
import { ruleKey } from './logic.ts'
import { openDatabase } from './migrations.ts'

let db: Database

beforeEach(() => {
  db = openDatabase(':memory:')
})

const cat = (key: string) => (db.prepare('SELECT id FROM categories WHERE key = ?').get(key) as { id: number }).id

function receipt(date: string): number {
  return Number(db.prepare('INSERT INTO receipts (merchant, date) VALUES (?, ?)').run('Testmarkt', date).lastInsertRowid)
}

interface LineInput {
  text: string
  cents: number
  kind?: LineKind
  category?: string
  parent?: number
  scope?: LinkScope
  health?: Health
}

function lines(receiptId: number, input: LineInput[]): number[] {
  const insert = db.prepare(
    `INSERT INTO items (receipt_id, line_no, raw_text, rule_key, name, price_cents, category_id, kind, parent_id, link_scope, link_source,
       category_source, health, health_source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  const ids: number[] = []
  input.forEach((l, i) => {
    const scope = l.scope ?? (l.parent !== undefined ? 'item' : null)
    const categoryId = l.category ? cat(l.category) : null
    const run = insert.run(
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
      l.health ? 'model' : null,
    )
    ids.push(Number(run.lastInsertRowid))
  })
  return ids
}

/** Wocheneinkauf: Gemüse (bevorzugt), Chips mit Rabatt (nicht bevorzugt), Pfand, Babybrei, offenes Brot. */
function shop(date: string, chipsCents = 300): { id: number; lines: number[] } {
  const id = receipt(date)
  return {
    id,
    lines: lines(id, [
      { text: 'GEMUESE', cents: 1500, category: 'obst-gemuese', health: 'preferred' },
      { text: 'CHIPS', cents: chipsCents, category: 'suesses-snacks', health: 'not_preferred' },
      { text: 'Rabatt', cents: -100, kind: 'discount', parent: 1 },
      { text: 'WASSER', cents: 100, category: 'getraenke', health: 'preferred' },
      { text: 'Pfand', cents: 25, kind: 'deposit', parent: 3 },
      { text: 'BABYBREI', cents: 229, category: 'baby-kind', health: 'ignored' },
      { text: 'BROT', cents: 300, category: 'backwaren' },
    ]),
  }
}

describe('Verlauf aus der Datenbank', () => {
  it('Wochen mit denselben Beträgen wie die Seite „Gesundheit“', () => {
    shop('2026-11-10')
    shop('2026-11-18', 500)
    shop('2026-11-25')
    const t = healthTrendFor(db, '2026-11-01', '2026-11-30', '2026-11-29')
    expect(t.unit).toBe('week')
    expect(t.firstRatedDay).toBe('2026-11-10')
    const rated = t.points.filter((p) => p.notPreferredShare !== null)
    expect(rated.map((p) => p.from)).toEqual(['2026-11-09', '2026-11-16', '2026-11-23'])
    // Rabatt beim Artikel, Pfand nie, Ignoriert und Offenes nicht
    expect(rated[0]).toMatchObject({ preferredCents: 1600, notPreferredCents: 200, preferredCount: 2, notPreferredCount: 1, uncertain: false })
    expect(rated[1]).toMatchObject({ notPreferredCents: 400 })
    expect(t.points.at(-1)!.running).toBe(true)
    const h = healthFor(db, '2026-11-01', '2026-11-30')
    expect(rated.reduce((n, p) => n + p.preferredCents, 0)).toBe(h.totals.preferredCents)
    expect(rated.reduce((n, p) => n + p.notPreferredCents, 0)).toBe(h.totals.notPreferredCents)
    // erst drei Wochen bewertet: Tendenz ab dem Montag der vierten
    expect(t.verdict).toMatchObject({ direction: null, readyFrom: '2026-11-30' })
  })

  it('Ausgeschlossenes, ganz ausgeschlossene Bons und Duplikate zählen nicht', () => {
    const a = shop('2026-11-10')
    excludeItem(db, a.lines[1]!)
    const b = shop('2026-11-18')
    db.prepare('UPDATE receipts SET excluded = 1 WHERE id = ?').run(b.id)
    const c = shop('2026-11-25')
    const d = shop('2026-11-25')
    db.prepare('UPDATE receipts SET duplicate_of = ?, duplicate_match = ? WHERE id = ?').run(c.id, 'sure', d.id)
    const t = healthTrendFor(db, '2026-11-01', '2026-11-30', '2026-11-29')
    const byWeek = Object.fromEntries(t.points.map((p) => [p.from, [p.preferredCents, p.notPreferredCents]]))
    expect(byWeek['2026-11-09']).toEqual([1600, 0])
    expect(byWeek['2026-11-16']).toEqual([0, 0])
    expect(byWeek['2026-11-23']).toEqual([1600, 200])
  })

  it('offene Gesundheit (Modell unsicher) zählt wie bei /health und /stats nicht mit', () => {
    const a = shop('2026-11-10')
    // Chips mit Rabatt: das Modell war unsicher, offen mit Vorschlag (Migrationsschritt 10)
    db.prepare("UPDATE items SET health = NULL, health_source = NULL, suggested_health = 'not_preferred', health_confidence = 0.55 WHERE id = ?").run(
      a.lines[1]!,
    )
    // Woche davor: nur ein offener Kuchen – ist noch keine Einstufung
    const early = receipt('2026-11-03')
    const [cake] = lines(early, [{ text: 'KUCHEN', cents: 450, category: 'backwaren' }])
    db.prepare("UPDATE items SET suggested_health = 'not_preferred', health_confidence = 0.6 WHERE id = ?").run(cake!)

    const t = healthTrendFor(db, '2026-11-01', '2026-11-30', '2026-11-29')
    expect(t.firstRatedDay).toBe('2026-11-10')
    expect(firstRatedDay(db, '2026-11-09')).toBeNull()
    const week = (from: string) => t.points.find((p) => p.from === from)!
    expect(week('2026-11-02')).toMatchObject({ preferredCents: 0, notPreferredCents: 0, notPreferredShare: null })
    expect(week('2026-11-09')).toMatchObject({ preferredCents: 1600, notPreferredCents: 0, notPreferredCount: 0, notPreferredShare: 0 })
    // dieselben Beträge wie die Seite „Gesundheit“ und die Auswertung; Offenes steht dort getrennt
    const h = healthFor(db, '2026-11-01', '2026-11-30')
    const s = statsFor(db, '2026-11-01', '2026-11-30', '2026-11-29')
    expect(h.totals).toMatchObject({ uncertainCents: 200 + 450, uncertainCount: 2 })
    expect(s.health).toMatchObject({ uncertainCents: 200 + 450, uncertainCount: 2 })
    const sum = (key: 'preferredCents' | 'notPreferredCents') => t.points.reduce((n, p) => n + p[key], 0)
    expect(sum('preferredCents')).toBe(h.totals.preferredCents)
    expect(sum('notPreferredCents')).toBe(h.totals.notPreferredCents)
    expect(sum('notPreferredCents')).toBe(s.health.notPreferredCents)

    // bestätigt der Nutzer den Vorschlag, zählt die Position
    setItemHealth(db, a.lines[1]!, 'not_preferred', false)
    const after = healthTrendFor(db, '2026-11-01', '2026-11-30', '2026-11-29')
    expect(after.points.find((p) => p.from === '2026-11-09')).toMatchObject({ notPreferredCents: 200, notPreferredCount: 1 })
  })

  it('erste Bewertung: nur Bons, die zählen, und nur bis zum Ende', () => {
    const early = shop('2026-08-03')
    db.prepare('UPDATE receipts SET excluded = 1 WHERE id = ?').run(early.id)
    shop('2026-09-01')
    shop('2026-12-01')
    expect(firstRatedDay(db, '2026-11-29')).toBe('2026-09-01')
    expect(firstRatedDay(db, '2026-08-31')).toBeNull()
  })

  it('Jahr mit langem Verlauf: Monate und eine Tendenz', () => {
    for (const m of ['01', '02', '03', '04', '05', '06', '07', '08']) shop(`2026-${m}-10`, 1500)
    for (const m of ['09', '10', '11']) shop(`2026-${m}-10`, 300)
    const t = healthTrendFor(db, '2026-01-01', '2026-12-31', '2026-11-29')
    expect(t.unit).toBe('month')
    expect(t.points).toHaveLength(12)
    expect(t.points.at(-1)!.from).toBe('2026-11-01')
    expect(t.verdict).toMatchObject({ direction: 'less', window: 3 })
    // ein einzelner Monat zeigt auch bei langem Verlauf Wochen
    expect(healthTrendFor(db, '2026-11-01', '2026-11-30', '2026-11-29').unit).toBe('week')
  })
})
