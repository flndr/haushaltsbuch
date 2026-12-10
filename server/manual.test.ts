// Einkauf ohne Bon von Hand eintragen (manual.ts, PLAN.md Abschnitt 27), gegen eine eigene Datenbank im Speicher
// mit erfundenen Einkäufen: was angelegt wird, was zählt, was gelernt wird und was als Duplikat gilt.
import { beforeEach, describe, expect, it } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { refreshDuplicate } from './checks.ts'
import { statsFor } from './counting.ts'
import { ruleKey } from './logic.ts'
import { createManualReceipt, ManualError, merchantNames, type ManualLine } from './manual.ts'
import { openDatabase } from './migrations.ts'

let db: Database

beforeEach(() => {
  db = openDatabase(':memory:')
})

const cat = (key: string) => (db.prepare('SELECT id FROM categories WHERE key = ?').get(key) as { id: number }).id
const line = (name: string | null, priceCents: number, category?: string): ManualLine => ({ name, priceCents, categoryId: category ? cat(category) : null })
const bakery = (date = '2026-11-20', cents = 400) => createManualReceipt(db, { merchant: 'Bäckerei Korn', date, items: [line(null, cents, 'backwaren')] }).receiptId
const items = (receiptId: number) =>
  db
    .prepare(
      `SELECT raw_text AS text, name, rule_key AS key, price_cents AS cents, kind, category_id AS category, category_source AS source,
         photo_id AS photo, health, product_type AS productType, parent_id AS parent
       FROM items WHERE receipt_id = ? ORDER BY line_no`,
    )
    .all(receiptId) as Array<Record<string, unknown>>
const duplicate = (id: number) =>
  db.prepare('SELECT duplicate_of AS of, duplicate_match AS match FROM receipts WHERE id = ?').get(id) as { of: number | null; match: string | null }

/** Fotografierter Bon mit sicherem Datum und einer Zeile; `total` null = Summe nicht gelesen. */
function photographed(merchant: string, date: string, cents: number, total: number | null = cents): number {
  const id = Number(
    db.prepare("INSERT INTO receipts (merchant, date, date_source, printed_total_cents) VALUES (?, ?, 'printed', ?)").run(merchant, date, total).lastInsertRowid,
  )
  db.prepare("INSERT INTO items (receipt_id, line_no, raw_text, rule_key, name, price_cents, kind) VALUES (?, 0, 'DINKELBROT', 'DINKELBROT', 'Dinkelbrot', ?, 'item')").run(
    id,
    cents,
  )
  return id
}

describe('createManualReceipt', () => {
  it('legt einen Bon ohne Fotos an: Datum vom Nutzer, keine gedruckte Summe, Herkunft manual', () => {
    const id = bakery()
    expect(db.prepare('SELECT merchant, date, date_source, date_issue, printed_total_cents, origin, time, currency FROM receipts WHERE id = ?').get(id)).toEqual({
      merchant: 'Bäckerei Korn',
      date: '2026-11-20',
      date_source: 'user',
      date_issue: null,
      printed_total_cents: null,
      origin: 'manual',
      time: null,
      currency: null,
    })
    expect(db.prepare('SELECT count(*) AS n FROM photos').get()).toEqual({ n: 0 })
  })

  it('zählt in der Auswertung mit genau seinem Betrag in seiner Kategorie', () => {
    const before = statsFor(db, '2026-11-01', '2026-11-30')
    bakery()
    const after = statsFor(db, '2026-11-01', '2026-11-30')
    expect(after.totalCents - before.totalCents).toBe(400)
    expect(after.receiptCount - before.receiptCount).toBe(1)
    expect(after.byCategory.find((c) => c.categoryId === cat('backwaren'))?.cents).toBe(400)
    expect(statsFor(db, '2026-12-01', '2026-12-31').totalCents).toBe(0)
  })

  it('ohne Namen steht die Kategorie als Text, mit leerem Regelschlüssel: Die Position lernt und erbt nichts', () => {
    db.prepare("INSERT INTO rules (rule_key, category_id, health) VALUES (?, ?, 'not_preferred')").run(ruleKey('Backwaren'), cat('getraenke'))
    const { receiptId, chosen } = createManualReceipt(db, { merchant: null, date: '2026-11-20', items: [line(null, 400, 'backwaren')] })
    expect(items(receiptId)).toEqual([
      { text: 'Backwaren', name: 'Backwaren', key: '', cents: 400, kind: 'item', category: cat('backwaren'), source: 'user', photo: null, health: null, productType: null, parent: null },
    ])
    expect(chosen).toEqual([])
    expect(db.prepare('SELECT merchant FROM receipts WHERE id = ?').get(receiptId)).toEqual({ merchant: null })
  })

  it('mit Namen: gewählte Kategorie gilt und wird zum Merken gemeldet; ohne Wahl gilt eine gemerkte Regel, sonst bleibt die Position offen', () => {
    db.prepare("INSERT INTO rules (rule_key, category_id, health, product_type) VALUES (?, ?, 'preferred', 'Brot')").run(ruleKey('Dinkelbrot'), cat('backwaren'))
    const { receiptId, chosen } = createManualReceipt(db, {
      merchant: 'Wochenmarkt Südplatz',
      date: '2026-11-21',
      items: [line('Tomaten', 250, 'obst-gemuese'), line('Dinkelbrot', 390), line('Honigglas', 650)],
    })
    expect(items(receiptId).map((i) => [i.text, i.category, i.source, i.health, i.productType])).toEqual([
      ['Tomaten', cat('obst-gemuese'), 'user', null, null],
      ['Dinkelbrot', cat('backwaren'), 'rule', 'preferred', 'Brot'],
      ['Honigglas', null, null, null, null],
    ])
    expect(chosen).toEqual([{ ruleKey: ruleKey('Tomaten'), categoryId: cat('obst-gemuese') }])
  })

  it('macht aus „Pfand“ eine Pfandzeile und aus „Rabatt“ einen Abzug, beide ohne Kategorie', () => {
    const { receiptId, chosen } = createManualReceipt(db, {
      merchant: 'Getränke Ost',
      date: '2026-11-22',
      items: [line('Apfelschorle', 899, 'getraenke'), line('Pfand', 330, 'getraenke'), line('Rabatt', 100)],
    })
    const rows = items(receiptId)
    expect(rows.map((i) => [i.kind, i.cents, i.category])).toEqual([
      ['item', 899, cat('getraenke')],
      ['deposit', 330, null],
      ['discount', -100, null],
    ])
    // Bezüge wie auf einem gelesenen Bon: Das Pfand gehört zum Getränk darüber.
    const drink = (db.prepare("SELECT id FROM items WHERE receipt_id = ? AND raw_text = 'Apfelschorle'").get(receiptId) as { id: number }).id
    expect(rows[1]!.parent).toBe(drink)
    expect(chosen.map((c) => c.ruleKey)).toEqual([ruleKey('Apfelschorle')])
    const stats = statsFor(db, '2026-11-01', '2026-11-30')
    expect([stats.totalCents, stats.depositPaidCents]).toEqual([799, 330])
  })

  it('schließt eine Position aus, wenn „Ausgeschlossen“ gewählt ist, und meldet nichts zum Merken', () => {
    const excluded = cat('ausgeschlossen')
    const { receiptId, chosen } = createManualReceipt(db, { merchant: 'Kiosk', date: '2026-11-20', items: [line('Geschenkkarte', 2500, 'ausgeschlossen')] })
    expect(items(receiptId)[0]).toMatchObject({ category: excluded, source: 'user' })
    expect(chosen).toEqual([])
    expect(statsFor(db, '2026-11-01', '2026-11-30').totalCents).toBe(0)
  })

  it('lehnt ab: keine Position, Betrag 0, weder Name noch Kategorie, unbekannte Kategorie – und legt dann nichts an', () => {
    const attempt = (list: ManualLine[]) => () => createManualReceipt(db, { merchant: 'Kiosk', date: '2026-11-20', items: list })
    expect(attempt([])).toThrow(ManualError)
    expect(attempt([line('Zeitung', 0, 'sonstiges')])).toThrow('Position 1: Bitte einen Betrag eingeben')
    expect(attempt([line('Zeitung', 250, 'sonstiges'), line('  ', 100)])).toThrow('Position 2: Bitte angeben, was es war, oder eine Kategorie wählen')
    expect(attempt([{ name: 'Zeitung', priceCents: 250, categoryId: 999999 }])).toThrow('Unbekannte Kategorie')
    expect(db.prepare('SELECT (SELECT count(*) FROM receipts) AS r, (SELECT count(*) FROM items) AS i').get()).toEqual({ r: 0, i: 0 })
  })
})

describe('Duplikate bei Einträgen von Hand', () => {
  it('zwei gleiche Einträge am selben Tag zählen beide – der Nutzer hat beide gewollt', () => {
    const first = bakery()
    const second = bakery()
    expect([duplicate(first).of, duplicate(second).of]).toEqual([null, null])
    refreshDuplicate(db, first)
    expect([duplicate(first).of, duplicate(second).of]).toEqual([null, null])
    expect(statsFor(db, '2026-11-01', '2026-11-30').totalCents).toBe(800)
  })

  it('wird der Bon später doch fotografiert, ist der Eintrag das mögliche Duplikat und zählt nicht mehr', () => {
    const manual = bakery()
    const photo = photographed('Bäckerei Korn', '2026-11-20', 400)
    refreshDuplicate(db, photo)
    expect(duplicate(photo).of).toBeNull()
    expect(duplicate(manual)).toEqual({ of: photo, match: 'possible' })
    expect(statsFor(db, '2026-11-01', '2026-11-30').totalCents).toBe(400)
  })

  it('auch neben einem fotografierten Bon ohne gelesene Summe gilt der Bon, nie der Eintrag', () => {
    const manual = bakery()
    const photo = photographed('Bäckerei Korn', '2026-11-20', 400, null)
    refreshDuplicate(db, photo)
    expect([duplicate(photo).of, duplicate(manual).of]).toEqual([null, photo])
    // Auch bei erneuter Prüfung des Eintrags (z. B. nach geändertem Datum) bleibt die Richtung.
    refreshDuplicate(db, manual)
    expect([duplicate(photo).of, duplicate(manual).of]).toEqual([null, photo])
  })

  it('gibt es den Bon schon, ist der Eintrag gleich beim Anlegen ein mögliches Duplikat', () => {
    const photo = photographed('Bäckerei Korn', '2026-11-20', 400)
    const manual = bakery()
    expect(duplicate(manual)).toEqual({ of: photo, match: 'possible' })
  })

  it('kein Duplikat bei anderem Tag, anderem Betrag oder ohne Händler', () => {
    const photo = photographed('Bäckerei Korn', '2026-11-20', 400)
    const otherDay = bakery('2026-11-21')
    const otherAmount = bakery('2026-11-20', 450)
    const noMerchant = createManualReceipt(db, { merchant: null, date: '2026-11-20', items: [line(null, 400, 'backwaren')] }).receiptId
    refreshDuplicate(db, photo)
    expect([otherDay, otherAmount, noMerchant].map((id) => duplicate(id).of)).toEqual([null, null, null])
  })

  it('„Kein Duplikat“ des Nutzers bleibt, auch wenn der Bon neu geprüft wird', () => {
    const manual = bakery()
    const photo = photographed('Bäckerei Korn', '2026-11-20', 400)
    refreshDuplicate(db, photo)
    db.prepare('UPDATE receipts SET duplicate_of = NULL, duplicate_match = NULL, duplicate_dismissed = 1 WHERE id = ?').run(manual)
    refreshDuplicate(db, photo)
    refreshDuplicate(db, manual)
    expect(duplicate(manual).of).toBeNull()
  })
})

describe('merchantNames', () => {
  it('nennt jeden Händler einmal, die häufigsten zuerst, ohne leere Namen', () => {
    bakery('2026-11-18')
    bakery('2026-11-19')
    photographed('Discount Nord', '2026-11-20', 1234)
    createManualReceipt(db, { merchant: null, date: '2026-11-20', items: [line(null, 100, 'sonstiges')] })
    createManualReceipt(db, { merchant: '   ', date: '2026-11-20', items: [line(null, 100, 'sonstiges')] })
    expect(merchantNames(db)).toEqual(['Bäckerei Korn', 'Discount Nord'])
  })
})
