// Druckausgabe (report.ts) gegen eine eigene Datenbank im Speicher mit erfundenen Bons: Die Summen der
// Bon-Liste und der Positionen müssen genau die Zahlen der Übersicht (/stats) ergeben – mit Rabatten,
// Pfand, Bon-Coupon, Ausgeschlossenem, Duplikat und Fremdwährung (PLAN.md Abschnitte 2, 14 und 18).
import { beforeEach, describe, expect, it } from 'bun:test'
import type { Database } from 'bun:sqlite'
import type { DateIssue, DateSource, LineKind, LinkScope, ReportResponse } from '../shared/types.ts'
import { statsFor } from './counting.ts'
import { excludeItem } from './items.ts'
import { ruleKey } from './logic.ts'
import { openDatabase } from './migrations.ts'
import { monthBounds, reportFor, reportRoutes } from './report.ts'

let db: Database

beforeEach(() => {
  db = openDatabase(':memory:')
})

const cat = (key: string) => (db.prepare('SELECT id FROM categories WHERE key = ?').get(key) as { id: number }).id

interface ReceiptInput {
  printedTotal?: number
  duplicateOf?: number
  currency?: string
  euroCents?: number
  excluded?: boolean
  dateSource?: DateSource
  dateIssue?: DateIssue
}

function receipt(merchant: string, date: string, extra: ReceiptInput = {}): number {
  return Number(
    db
      .prepare(
        `INSERT INTO receipts (merchant, date, printed_total_cents, duplicate_of, currency, euro_cents, excluded, date_source, date_issue)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        merchant,
        date,
        extra.printedTotal ?? null,
        extra.duplicateOf ?? null,
        extra.currency ?? null,
        extra.euroCents ?? null,
        extra.excluded ? 1 : 0,
        extra.dateSource ?? 'printed',
        extra.dateIssue ?? null,
      ).lastInsertRowid,
  )
}

interface LineInput {
  text: string
  cents: number
  kind?: LineKind
  category?: string
  parent?: number
  scope?: LinkScope
}

function lines(receiptId: number, input: LineInput[]): number[] {
  const insert = db.prepare(
    `INSERT INTO items (receipt_id, line_no, raw_text, rule_key, name, price_cents, category_id, kind, parent_id, link_scope, link_source, category_source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        ).lastInsertRowid,
      ),
    )
  })
  return ids
}

/** Ein November mit allem, was die Zählregel kennt; dazu je ein Bon im Oktober und im Dezember. */
function november(): Record<string, number> {
  const ids: Record<string, number> = {}
  // Rabatt am Artikel, Pfand mit Preisvorteil, Leergut, Coupon auf den Einkauf (10,97 € Ausgaben)
  ids.market = receipt('Testmarkt', '2026-11-10', { printedTotal: 1172 })
  lines(ids.market, [
    { text: 'HAEHNCHENBRUST 1KG', cents: 998, category: 'fleisch-fisch' },
    { text: 'Rabatt 20%', cents: -200, kind: 'discount', parent: 0 },
    { text: 'MINERALW. 6X1,5L', cents: 294, category: 'getraenke' },
    { text: 'EW-Pfand', cents: 150, kind: 'deposit', parent: 2 },
    { text: 'Preisvorteil', cents: -44, kind: 'discount', parent: 2 },
    { text: 'BIO-JOGHURT NATUR', cents: 99, category: 'milch-eier' },
    { text: 'Leergut', cents: -75, kind: 'deposit_return' },
    { text: 'Coupon Einkauf', cents: -50, kind: 'discount', scope: 'receipt' },
  ])
  // Tankstelle: Zigaretten mit Pfand-Dose ausgeschlossen, Diesel zählt; Summe weicht ab, Datum geschätzt
  ids.fuel = receipt('Tankstelle', '2026-11-03', { printedTotal: 9999, dateSource: 'upload', dateIssue: 'missing' })
  const fuel = lines(ids.fuel, [
    { text: 'DIESEL', cents: 6000, category: 'tanken-auto' },
    { text: 'ZIGARETTEN', cents: 900, category: 'tabak' },
    { text: 'ENERGY DOSE', cents: 199, category: 'getraenke' },
    { text: 'Pfand', cents: 25, kind: 'deposit', parent: 2 },
  ])
  excludeItem(db, fuel[1]!)
  excludeItem(db, fuel[2]!)
  // Ganzer Bon ausgeschlossen (Schalter)
  ids.private = receipt('Drogerie', '2026-11-12', { excluded: true })
  lines(ids.private, [{ text: 'PARFUM', cents: 3999, category: 'haushalt-drogerie' }])
  // Duplikat des Testmarkts und ein Bon in Kronen ohne Euro-Betrag: zählen nicht
  ids.duplicate = receipt('Testmarkt', '2026-11-10', { duplicateOf: ids.market })
  lines(ids.duplicate, [{ text: 'HAEHNCHENBRUST 1KG', cents: 998, category: 'fleisch-fisch' }])
  ids.foreign = receipt('Potraviny', '2026-11-20', { currency: 'CZK' })
  lines(ids.foreign, [{ text: 'ROHLIK', cents: 4500, category: 'backwaren' }])
  // Umgerechnet: zählt (Beträge sind dann Euro); Rabatt ohne Bezug zählt als unklassifiziert; Datum unsicher
  ids.converted = receipt('Pekarna', '2026-11-21', { currency: 'CZK', euroCents: 410, dateIssue: 'uncertain' })
  lines(ids.converted, [
    { text: 'CHLEB', cents: 450, category: 'backwaren' },
    { text: 'SLEVA', cents: -40, kind: 'discount', scope: 'open' },
  ])
  // Nur Leergut zurückgegeben: zählt als Bon mit 0 € Ausgaben
  ids.bottles = receipt('Getränkemarkt', '2026-11-30')
  lines(ids.bottles, [{ text: 'Leergut', cents: -300, kind: 'deposit_return' }])
  // Ränder: Oktober und Dezember gehören nicht dazu
  lines(receipt('Testmarkt', '2026-10-31'), [{ text: 'BROT', cents: 250, category: 'backwaren' }])
  lines(receipt('Testmarkt', '2026-12-01'), [{ text: 'BROT', cents: 260, category: 'backwaren' }])
  return ids
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)

describe('Druckausgabe eines Monats', () => {
  it('übernimmt die Zahlen der Übersicht unverändert', () => {
    november()
    const report = reportFor(db, '2026-11', '2026-11-29')
    expect(report.from).toBe('2026-11-01')
    expect(report.to).toBe('2026-11-30')
    expect(report.stats).toEqual(statsFor(db, '2026-11-01', '2026-11-30', '2026-11-29'))
    // 10,97 € Testmarkt + 60,00 € Diesel + 4,10 € umgerechnet (4,50 − 0,40)
    expect(report.stats.totalCents).toBe(1097 + 6000 + 410)
  })

  it('Bon-Liste: Summe im Haushaltsbuch, Pfand, Ausgeschlossenes und Zahl der Bons wie /stats', () => {
    november()
    const { stats, receipts } = reportFor(db, '2026-11', '2026-11-29')
    expect(sum(receipts.map((r) => r.bookCents))).toBe(stats.totalCents)
    expect(receipts.filter((r) => r.counted).length).toBe(stats.receiptCount)
    expect(sum(receipts.map((r) => r.depositCents))).toBe(stats.depositPaidCents - stats.depositReturnedCents)
    expect(sum(receipts.map((r) => r.excludedCents))).toBe(stats.excludedCents)
    expect(receipts.filter((r) => r.fullyExcluded && !r.duplicate && !r.foreignCurrency).length).toBe(stats.excludedReceiptCount)
  })

  it('Positionen: Summe und Kategorien wie /stats, ohne Ausgeschlossenes', () => {
    november()
    const { stats, items } = reportFor(db, '2026-11', '2026-11-29')
    expect(items.every((i) => i.excluded === null)).toBe(true)
    expect(sum(items.map((i) => i.paidCents))).toBe(stats.totalCents)
    expect(items.filter((i) => i.kind === 'item').length).toBe(stats.itemCount)
    const byCategory = new Map<number | null, number>()
    for (const i of items) byCategory.set(i.categoryId, (byCategory.get(i.categoryId) ?? 0) + i.paidCents)
    expect(new Map(stats.byCategory.map((c) => [c.categoryId, c.cents]))).toEqual(byCategory)
    expect(items.some((i) => i.name === 'ZIGARETTEN' || i.name === 'PARFUM' || i.name === 'ROHLIK')).toBe(false)
  })

  it('kennzeichnet jeden Bon und sortiert nach Datum', () => {
    const ids = november()
    const { receipts } = reportFor(db, '2026-11', '2026-11-29')
    expect(receipts.map((r) => r.date)).toEqual([...receipts.map((r) => r.date)].sort())
    expect(receipts.every((r) => r.date >= '2026-11-01' && r.date <= '2026-11-30')).toBe(true)
    const byId = new Map(receipts.map((r) => [r.id, r]))
    const market = byId.get(ids.market!)!
    expect(market).toMatchObject({ counted: true, bookCents: 1097, depositCents: 75, excludedCents: 0, sumMismatch: false, itemCount: 3 })
    expect(market.totalCents).toBe(1172)
    const fuel = byId.get(ids.fuel!)!
    expect(fuel).toMatchObject({ counted: true, bookCents: 6000, depositCents: 0, excludedCents: 1099, dateEstimated: true, dateUncertain: false, sumMismatch: true })
    expect(byId.get(ids.private!)).toMatchObject({ counted: false, fullyExcluded: true, bookCents: 0, excludedCents: 3999 })
    expect(byId.get(ids.duplicate!)).toMatchObject({ counted: false, duplicate: true, bookCents: 0, excludedCents: 0 })
    expect(byId.get(ids.foreign!)).toMatchObject({ counted: false, foreignCurrency: 'CZK', bookCents: 0, totalCents: 4500 })
    expect(byId.get(ids.converted!)).toMatchObject({ counted: true, foreignCurrency: null, bookCents: 410, dateUncertain: true, dateEstimated: false })
    expect(byId.get(ids.bottles!)).toMatchObject({ counted: true, bookCents: 0, depositCents: -300 })
  })

  it('ein Bon, dessen Artikel alle ausgeschlossen sind, zählt nicht als Bon', () => {
    const id = receipt('Kiosk', '2026-11-05')
    const [cigs] = lines(id, [
      { text: 'ZIGARETTEN', cents: 900, category: 'tabak' },
      { text: 'Pfand', cents: 25, kind: 'deposit' },
    ])
    excludeItem(db, cigs!)
    const { stats, receipts } = reportFor(db, '2026-11', '2026-11-29')
    expect(receipts[0]).toMatchObject({ counted: false, fullyExcluded: true, bookCents: 0, depositCents: 0, excludedCents: 900 })
    expect(stats.receiptCount).toBe(0)
    expect(stats.excludedReceiptCount).toBe(1)
  })

  it('erkennt Monate', () => {
    expect(monthBounds('2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-28' })
    expect(monthBounds('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' })
    expect(monthBounds('2026-12')).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    for (const bad of ['2026-13', '2026-00', '2026-1', '2026-11-01', 'November', '']) expect(monthBounds(bad)).toBeNull()
  })
})

describe('GET /report', () => {
  const app = () => reportRoutes(db, () => '2026-11-29')

  it('liefert den Monat und ohne Angabe den laufenden', async () => {
    november()
    const res = await app().request('/report?month=2026-11')
    expect(res.status).toBe(200)
    const body = (await res.json()) as ReportResponse
    expect(body.month).toBe('2026-11')
    expect(body.today).toBe('2026-11-29')
    expect(body.stats.totalCents).toBe(statsFor(db, '2026-11-01', '2026-11-30', '2026-11-29').totalCents)
    const current = (await (await app().request('/report')).json()) as ReportResponse
    expect(current.month).toBe('2026-11')
    const october = (await (await app().request('/report?month=2026-10')).json()) as ReportResponse
    expect(october.receipts.length).toBe(1)
    expect(october.stats.totalCents).toBe(250)
  })

  it('lehnt einen ungültigen Monat ab', async () => {
    const res = await app().request('/report?month=2026-13')
    expect(res.status).toBe(400)
  })
})
