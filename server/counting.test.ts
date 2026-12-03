// Die zentrale Zählregel (counting.ts) gegen eine eigene Datenbank im Speicher, mit erfundenen Bons:
// Auswertung, Positionen-Seite und Bon-Anzeige müssen dieselben Summen liefern, auch mit
// Ausgeschlossenem (PLAN.md Abschnitt 14).
import { beforeEach, describe, expect, it } from 'bun:test'
import type { Database } from 'bun:sqlite'
import type { LineKind, LinkScope, StatsResponse } from '../shared/types.ts'
import {
  addMonths,
  monthCount,
  monthCoverage,
  monthEnd,
  monthsUpTo,
  monthTotals,
  receiptExclusions,
  statsFor,
  yearBeforeRange,
  yearEarlier,
} from './counting.ts'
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

/** Testmarkt: Rabatt unter dem Artikel, Pfand und Preisvorteil am Wasser, Leergut, Coupon auf den Einkauf (10,97 € Ausgaben). */
function market(): { id: number; lines: number[] } {
  const id = receipt('Testmarkt', '2026-11-10')
  return {
    id,
    lines: lines(id, [
      { text: 'HAEHNCHENBRUST 1KG', cents: 998, category: 'fleisch-fisch' },
      { text: 'Rabatt 20%', cents: -200, kind: 'discount', parent: 0 },
      { text: 'MINERALW. 6X1,5L', cents: 294, category: 'getraenke' },
      { text: 'EW-Pfand', cents: 150, kind: 'deposit', parent: 2 },
      { text: 'Preisvorteil', cents: -44, kind: 'discount', parent: 2 },
      { text: 'BIO-JOGHURT NATUR', cents: 99, category: 'milch-eier' },
      { text: 'Leergut', cents: -75, kind: 'deposit_return' },
      { text: 'Coupon Einkauf', cents: -50, kind: 'discount', scope: 'receipt' },
    ]),
  }
}

/** Testtankstelle: Diesel, Kaffee, Zigaretten (erfundene Beträge). */
function gasStation(): { id: number; lines: number[] } {
  const id = receipt('Testtankstelle', '2026-11-25')
  return {
    id,
    lines: lines(id, [
      { text: 'DIESEL', cents: 6000, category: 'tanken-auto' },
      { text: 'KAFFEE TO GO', cents: 250, category: 'getraenke' },
      { text: 'ZIGARETTEN TESTMARKE', cents: 900, category: 'tabak' },
    ]),
  }
}

const NOV = ['2026-11-01', '2026-11-30'] as const

/** Summe aller sichtbaren Zeilen eines Bons (wie `itemsTotalCents` der Bon-Zusammenfassung). */
function lineSum(receiptId: number): number {
  return (db.prepare('SELECT coalesce(sum(price_cents), 0) AS s FROM items WHERE receipt_id = ? AND overlap = 0').get(receiptId) as { s: number }).s
}

/** Auswertung, Positionen-Seite und Bon-Anzeige stimmen überein. */
function expectSameSums(receiptIds: number[]): StatsResponse {
  const stats = statsFor(db, ...NOV)
  const rows = listItemRows(db, ...NOV)
  const counted = rows.filter((r) => r.excluded === null)
  const excluded = rows.filter((r) => r.excluded !== null)
  expect(counted.reduce((n, r) => n + r.paidCents, 0)).toBe(stats.totalCents)
  expect(excluded.reduce((n, r) => n + r.paidCents, 0)).toBe(stats.excludedCents)
  expect(excluded.length).toBe(stats.excludedCount)
  expect(counted.filter((r) => r.kind === 'item').length).toBe(stats.itemCount)
  // Bon-Anzeige: „im Haushaltsbuch“ = Zeilen-Summe − ausgeschlossen; enthält wie der Bon den Pfand-Saldo.
  const exclusions = receiptExclusions(db, receiptIds)
  const inBook = receiptIds.reduce((n, id) => n + lineSum(id) - exclusions.get(id)!.excludedCents, 0)
  expect(inBook).toBe(stats.totalCents + stats.depositPaidCents - stats.depositReturnedCents)
  for (const [id, e] of exclusions) expect(e.lines.reduce((n, l) => n + l.cents, 0)).toBe(e.excludedCents)
  return stats
}

describe('Zählregel: Auswertung, Positionen-Seite und Bon-Anzeige', () => {
  it('liefern ohne Ausgeschlossenes dieselben Summen', () => {
    const a = market()
    const b = gasStation()
    const stats = expectSameSums([a.id, b.id])
    expect(stats).toMatchObject({ totalCents: 1097 + 7150, receiptCount: 2, excludedCents: 0, excludedCount: 0, excludedReceiptCount: 0 })
  })

  it('nehmen eine ausgeschlossene Position mit Rabatt, Pfand und Coupon-Anteil heraus', () => {
    const a = market()
    const b = gasStation()
    const before = statsFor(db, ...NOV)
    excludeItem(db, a.lines[2]!) // Wasser: 2,94 − 0,44 Preisvorteil − 0,11 Coupon-Anteil = 2,39; Pfand 1,50
    excludeItem(db, b.lines[2]!) // Zigaretten 9,00
    const stats = expectSameSums([a.id, b.id])
    expect(stats.totalCents).toBe(before.totalCents - 239 - 900)
    expect(stats.excludedCents).toBe(239 + 900)
    expect(stats.excludedCount).toBe(2)
    expect(stats.excludedReceiptCount).toBe(0)
    expect(stats.receiptCount).toBe(2)
    // Rabatte des Wassers nicht mehr „gespart“, sein Pfand nicht mehr im Saldo
    expect(stats.savedCents).toBe(before.savedCents - 44 - 11)
    expect(stats.depositPaidCents).toBe(before.depositPaidCents - 150)
    expect(stats.depositReturnedCents).toBe(before.depositReturnedCents)
    // Tabak und Getränke (nur noch der Kaffee) in den Kategorien
    expect(stats.byCategory.find((c) => c.categoryId === cat('tabak'))).toBeUndefined()
    expect(stats.byCategory.find((c) => c.categoryId === cat('ausgeschlossen'))).toBeUndefined()
    expect(stats.byCategory.find((c) => c.categoryId === cat('getraenke'))!.cents).toBe(250)
    expect(stats.months.at(-1)!.totalCents).toBe(stats.totalCents)
    expect(stats.topProducts.map((p) => p.name)).not.toContain('MINERALW. 6X1,5L')
    // Bon-Anzeige: ganze Zeilen und der Anteil am Coupon
    const e = receiptExclusions(db, [a.id]).get(a.id)!
    expect(e).toMatchObject({ fullyExcluded: false, excludedCents: 294 + 150 - 44 - 11, excludedItemCount: 1 })
    expect(e.lines).toEqual([
      { itemId: a.lines[2]!, cents: 294 },
      { itemId: a.lines[3]!, cents: 150 },
      { itemId: a.lines[4]!, cents: -44 },
      { itemId: a.lines[7]!, cents: -11 },
    ])
    // Positionen-Seite: Kennzeichen am Artikel, zugerechnete Beträge bleiben
    const water = listItemRows(db, ...NOV).find((r) => r.id === a.lines[2])!
    expect(water).toMatchObject({ excluded: 'item', paidCents: 239, depositCents: 150 })
  })

  it('Schalter am Bon: zählt nicht, auch nicht als Bon, und lässt sich zurücknehmen', () => {
    const a = market()
    const b = gasStation()
    const before = expectSameSums([a.id, b.id])
    db.prepare('UPDATE receipts SET excluded = 1 WHERE id = ?').run(b.id)
    const off = expectSameSums([a.id, b.id])
    expect(off).toMatchObject({ totalCents: 1097, receiptCount: 1, itemCount: 3, excludedCents: 7150, excludedCount: 3, excludedReceiptCount: 1 })
    expect(off.months.at(-1)!.receiptCount).toBe(1)
    expect(off.byCategory.map((c) => c.categoryId)).not.toContain(cat('tanken-auto'))
    expect(receiptExclusions(db, [b.id]).get(b.id)).toMatchObject({ fullyExcluded: true, excludedCents: 7150, excludedItemCount: 0 })
    // Kategorien bleiben erhalten
    expect(listItemRows(db, ...NOV).filter((r) => r.receiptId === b.id).map((r) => [r.categoryId, r.excluded])).toEqual([
      [cat('tanken-auto'), 'receipt'],
      [cat('getraenke'), 'receipt'],
      [cat('tabak'), 'receipt'],
    ])
    db.prepare('UPDATE receipts SET excluded = 0 WHERE id = ?').run(b.id)
    expect(expectSameSums([a.id, b.id])).toEqual(before)
  })

  it('zählt einen Bon, dessen Artikel alle ausgeschlossen sind, nicht als Bon – Leergut und Coupon gehen mit', () => {
    const a = market()
    for (const i of [0, 2, 5]) excludeItem(db, a.lines[i]!)
    const stats = expectSameSums([a.id])
    expect(stats).toMatchObject({ totalCents: 0, receiptCount: 0, excludedReceiptCount: 1, depositPaidCents: 0, depositReturnedCents: 0, savedCents: 0 })
    expect(stats.excludedCents).toBe(1097)
    expect(receiptExclusions(db, [a.id]).get(a.id)).toMatchObject({ fullyExcluded: true, excludedCents: lineSum(a.id), excludedItemCount: 3 })
  })

  it('lässt Duplikate weiter ganz weg, auch aus „Ausgeschlossen“', () => {
    const a = gasStation()
    const copy = gasStation()
    db.prepare('UPDATE receipts SET duplicate_of = ?, excluded = 1 WHERE id = ?').run(a.id, copy.id)
    const stats = statsFor(db, ...NOV)
    expect(stats).toMatchObject({ totalCents: 7150, receiptCount: 1, excludedCents: 0, excludedReceiptCount: 0 })
    expect(listItemRows(db, ...NOV).map((r) => r.receiptId)).not.toContain(copy.id)
  })
})

describe('Monate mit Bons (GET /months, Zeitraum-Panel)', () => {
  it('rechnet je Monat wie /stats: ohne Pfand, ohne Ausgeschlossenes, ohne Duplikate', () => {
    const a = market() // November, 10,97 €
    const b = gasStation() // November, 71,50 €
    excludeItem(db, b.lines[2]!) // Zigaretten 9,00 € nicht im Haushaltsbuch
    const oct = receipt('Oktobermarkt', '2026-10-31')
    lines(oct, [
      { text: 'BROT', cents: 250, category: 'backwaren' },
      { text: 'Pfand', cents: 25, kind: 'deposit' },
    ])
    // Duplikat im September: der Monat fehlt ganz
    const sep = receipt('Septembermarkt', '2026-09-15')
    lines(sep, [{ text: 'MILCH', cents: 119, category: 'milch-eier' }])
    db.prepare('UPDATE receipts SET duplicate_of = ? WHERE id = ?').run(a.id, sep)
    // Fremdwährung ohne Euro-Betrag zählt nicht, im August also kein Monat
    const aug = receipt('Tankstelle CZ', '2026-08-02')
    lines(aug, [{ text: 'NATURAL 95', cents: 158800, category: 'tanken-auto' }])
    db.prepare("UPDATE receipts SET currency = 'CZK' WHERE id = ?").run(aug)

    const months = monthTotals(db)
    expect(months).toEqual([
      { month: '2026-10', totalCents: 250 },
      { month: '2026-11', totalCents: 1097 + 7150 - 900 },
    ])
    for (const m of months) {
      const last = new Date(Date.UTC(Number(m.month.slice(0, 4)), Number(m.month.slice(5, 7)), 0)).getUTCDate()
      expect(statsFor(db, `${m.month}-01`, `${m.month}-${last}`).totalCents).toBe(m.totalCents)
    }
  })

  it('nimmt Monate mit ganz ausgeschlossenen Bons mit 0 auf und Bons ohne Datum beim Tag des Uploads', () => {
    const b = gasStation()
    db.prepare('UPDATE receipts SET excluded = 1 WHERE id = ?').run(b.id)
    const undated = Number(db.prepare("INSERT INTO receipts (merchant, date, created_at) VALUES ('Ohne Datum', NULL, '2026-12-02 10:00:00')").run().lastInsertRowid)
    lines(undated, [{ text: 'KAFFEE', cents: 399, category: 'getraenke' }])
    expect(monthTotals(db)).toEqual([
      { month: '2026-11', totalCents: 0 },
      { month: '2026-12', totalCents: 399 },
    ])
  })

  it('ist leer ohne Bons', () => {
    expect(monthTotals(db)).toEqual([])
  })
})

// ---- Startseite als Dashboard (PLAN.md Abschnitt 26): jeder Monat, Schnitt, Händler, Vorjahr ---------------

/** Bon mit einem Artikel (erfundener Händler und Betrag). */
function shop(merchant: string | null, date: string, cents: number, category = 'obst-gemuese'): number {
  const id = Number(db.prepare('INSERT INTO receipts (merchant, date) VALUES (?, ?)').run(merchant, date).lastInsertRowid)
  lines(id, [{ text: `ARTIKEL ${id}`, cents, category }])
  return id
}

const byId = (cats: StatsResponse['byCategory']) => [...cats].sort((a, b) => (a.categoryId ?? 0) - (b.categoryId ?? 0))

/**
 * Monate, Händler, Schnitt und Vorjahr passen zur Auswertung des Zeitraums – und jeder Monat (bzw. sein Teil im
 * Zeitraum) zu einer eigenen Auswertung genau dieser Tage.
 */
function expectConsistent(s: StatsResponse, today: string): void {
  const inSpan = s.months.filter((m) => m.span !== 'outside')
  expect(inSpan.reduce((n, m) => n + m.totalCents, 0)).toBe(s.totalCents)
  expect(inSpan.reduce((n, m) => n + m.receiptCount, 0)).toBe(s.receiptCount)
  expect(s.merchants.reduce((n, m) => n + m.cents, 0)).toBe(s.totalCents)
  expect(s.merchants.reduce((n, m) => n + m.receiptCount, 0)).toBe(s.receiptCount)
  expect(s.months.length).toBe(Math.max(6, monthCount(s.from, s.to)))
  expect(s.months.at(-1)!.month).toBe(s.to.slice(0, 7))
  s.months.forEach((m, i) => {
    if (i > 0) expect(m.month).toBe(addMonths(s.months[i - 1]!.month, 1))
    expect(m.byCategory.reduce((n, c) => n + c.cents, 0)).toBe(m.totalCents)
    const first = m.span === 'outside' || `${m.month}-01` > s.from ? `${m.month}-01` : s.from
    const last = m.span === 'outside' || monthEnd(m.month) < s.to ? monthEnd(m.month) : s.to
    const alone = statsFor(db, first, last, today)
    expect([m.month, m.totalCents, m.receiptCount]).toEqual([m.month, alone.totalCents, alone.receiptCount])
    expect(byId(m.byCategory)).toEqual(byId(alone.byCategory))
    if (m.yearAgoCents !== null) {
      const ago = addMonths(m.month, -12)
      expect(m.yearAgoCents).toBe(statsFor(db, `${ago}-01`, monthEnd(ago), today).totalCents)
    }
  })
  if (s.yearBefore) expect(s.yearBefore.totalCents).toBe(statsFor(db, s.yearBefore.from, s.yearBefore.to, today).totalCents)
  const averaged = s.months.filter((m) => m.inAverage)
  const sum = averaged.reduce((n, m) => n + m.totalCents, 0)
  expect(s.average).toEqual(averaged.length > 0 ? { cents: Math.round(sum / averaged.length), monthCount: averaged.length } : null)
}

describe('Auswertung über beliebige Zeiträume (Startseite als Dashboard)', () => {
  it('Monate, Händler und Hilfen für Kalendermonate', () => {
    expect(addMonths('2026-01', -1)).toBe('2025-12')
    expect(addMonths('2025-12', 1)).toBe('2026-01')
    expect(addMonths('2026-11', -12)).toBe('2025-11')
    expect(addMonths('0001-01', -1)).toBe('0000-12')
    expect(monthsUpTo('2026-02-10', 3)).toEqual(['2025-12', '2026-01', '2026-02'])
    expect(monthCount('2025-11-15', '2026-02-01')).toBe(4)
    expect(monthCount('2000-01-01', '2099-12-31')).toBe(1200)
    expect([monthEnd('2028-02'), monthEnd('2100-02'), monthEnd('2000-02'), monthEnd('2026-04'), monthEnd('2026-12')]).toEqual([
      '2028-02-29',
      '2100-02-28',
      '2000-02-29',
      '2026-04-30',
      '2026-12-31',
    ])
    expect(yearEarlier('2028-02-29')).toBe('2027-02-28')
    expect(yearEarlier('2026-01-01')).toBe('2025-01-01')
    // Läuft der Zeitraum, nur bis zum gleichen Tag; sonst ganz (wie der Vormonat)
    expect(yearBeforeRange('2026-01-01', '2026-12-31', '2026-12-03')).toEqual({ from: '2025-01-01', to: '2025-12-03', partial: true })
    expect(yearBeforeRange('2025-12-01', '2026-11-30', '2026-12-03')).toEqual({ from: '2024-12-01', to: '2025-11-30', partial: false })
    expect(yearBeforeRange('2026-12-01', '2026-12-03', '2026-12-03')).toEqual({ from: '2025-12-01', to: '2025-12-03', partial: false })
    // Erfasst ab dem 15.10.2025, heute der 3.12.2026
    const cov = (month: string) => monthCoverage(month, '2026-12-03', '2025-10-15')
    expect(['2025-09', '2025-10', '2025-11', '2026-11', '2026-12', '2027-01'].map(cov)).toEqual(['before', 'started', 'complete', 'complete', 'running', 'future'])
    expect(monthCoverage('2025-10', '2026-12-03', '2025-10-01')).toBe('complete')
    expect(monthCoverage('2026-12', '2026-12-03', null)).toBe('before')
  })

  it('über den Jahreswechsel mit leerem Monat: jeder Monat, Schnitt ohne den leeren, Händler', () => {
    shop('Frischmarkt', '2025-10-15', 1000) // davor: Monat, in dem die Erfassung begann
    shop('Frischmarkt', '2025-11-03', 2000)
    shop('Bäckerei', '2025-11-20', 500)
    // Dezember 2025: kein Bon
    shop('Frischmarkt', '2026-01-10', 3000, 'milch-eier')
    shop('  Frischmarkt ', '2026-01-31', 700)
    shop(null, '2026-02-14', 1200, 'backwaren')
    const bottles = receipt('Getränke Ost', '2026-02-20') // nur Leergut: ein Bon, aber keine Ausgabe
    lines(bottles, [{ text: 'Leergut', cents: -75, kind: 'deposit_return' }])
    shop('Frischmarkt', '2026-03-02', 999) // nach dem Zeitraum

    const s = statsFor(db, '2025-11-01', '2026-02-28', '2026-12-03')
    expectConsistent(s, '2026-12-03')
    expect(s).toMatchObject({ totalCents: 7400, receiptCount: 6, recordedFrom: '2025-10-15', yearBefore: null })
    expect(s.months.map((m) => [m.month, m.span, m.coverage, m.totalCents, m.receiptCount, m.inAverage])).toEqual([
      ['2025-09', 'outside', 'before', 0, 0, false],
      ['2025-10', 'outside', 'started', 1000, 1, false],
      ['2025-11', 'whole', 'complete', 2500, 2, true],
      ['2025-12', 'whole', 'complete', 0, 0, false],
      ['2026-01', 'whole', 'complete', 3700, 2, true],
      ['2026-02', 'whole', 'complete', 1200, 2, true],
    ])
    expect(s.average).toEqual({ cents: Math.round(7400 / 3), monthCount: 3 })
    expect(s.months.every((m) => m.yearAgoCents === null)).toBe(true)
    expect(s.merchants).toEqual([
      { merchant: 'Frischmarkt', cents: 5700, receiptCount: 3 },
      { merchant: 'Unbekannter Händler', cents: 1200, receiptCount: 1 },
      { merchant: 'Bäckerei', cents: 500, receiptCount: 1 },
      { merchant: 'Getränke Ost', cents: 0, receiptCount: 1 },
    ])
    // Pfand und Leergut bleiben ein eigener Saldo
    expect([s.depositPaidCents, s.depositReturnedCents]).toEqual([0, 75])
  })

  it('„Alles“ über 17 Monate: laufender Monat, Vorjahresmonat, Vorjahr; Ausgeschlossenes, Duplikat und Kronen zählen nicht', () => {
    const today = '2026-12-03'
    const early = shop('Benzina', '2025-07-20', 158800) // Kronen ohne Euro-Betrag vor dem ersten Bon: kein Beginn der Erfassung
    db.prepare("UPDATE receipts SET currency = 'CZK' WHERE id = ?").run(early)
    const months = Array.from({ length: 17 }, (_, i) => addMonths('2025-08', i))
    const cents = new Map<string, number>()
    months.forEach((month, i) => {
      if (month === '2026-03') return // leer
      cents.set(month, 1000 + 10 * i)
      shop(i % 2 ? 'Frischmarkt' : 'Discount Nord', `${month}-${month === '2026-12' ? '02' : '05'}`, 1000 + 10 * i, i % 3 ? 'obst-gemuese' : 'getraenke')
    })
    // September 2026: ganz ausgeschlossener Bon, ein Duplikat, eine Quittung in Kronen
    const fuel = shop('Tankstelle', '2026-09-12', 5000, 'tanken-auto')
    db.prepare('UPDATE receipts SET excluded = 1 WHERE id = ?').run(fuel)
    const original = db.prepare("SELECT id FROM receipts WHERE date = '2026-09-05'").get() as { id: number }
    const copy = shop('Discount Nord', '2026-09-05', cents.get('2026-09')!)
    db.prepare('UPDATE receipts SET duplicate_of = ? WHERE id = ?').run(original.id, copy)
    const czk = shop('Benzina Praha', '2026-09-20', 158800, 'tanken-auto')
    db.prepare("UPDATE receipts SET currency = 'CZK' WHERE id = ?").run(czk)
    // Oktober 2026: ein ausgeschlossener Artikel auf einem Bon, der sonst zählt
    const oct = db.prepare("SELECT id FROM receipts WHERE date = '2026-10-05'").get() as { id: number }
    const [cigarettes] = lines(oct.id, [{ text: 'ZIGARETTEN TESTMARKE', cents: 900, category: 'tabak' }])
    excludeItem(db, cigarettes!)

    const s = statsFor(db, '2025-08-01', '2026-12-31', today)
    expectConsistent(s, today)
    const total = [...cents.values()].reduce((n, c) => n + c, 0)
    expect(s).toMatchObject({ totalCents: total, receiptCount: 16, excludedReceiptCount: 1, excludedCents: 5000 + 900, recordedFrom: '2025-08-05' })
    expect(s.months.length).toBe(17)
    expect(s.months.every((m) => m.span === 'whole')).toBe(true)
    expect(s.months[0]!.coverage).toBe('started')
    expect(s.months.at(-1)).toMatchObject({ month: '2026-12', coverage: 'running', totalCents: cents.get('2026-12'), inAverage: false })
    const sept = s.months.find((m) => m.month === '2026-09')!
    expect(sept).toMatchObject({ totalCents: cents.get('2026-09'), receiptCount: 1, yearAgoCents: cents.get('2025-09') })
    expect(s.months.find((m) => m.month === '2026-08')!.yearAgoCents).toBeNull() // August 2025: erst ab dem 5. erfasst
    expect(s.months.find((m) => m.month === '2026-03')).toMatchObject({ totalCents: 0, receiptCount: 0, inAverage: false, yearAgoCents: null })
    // Schnitt: September 2025 bis November 2026 ohne den leeren März = 14 Monate
    const averaged = [...cents].filter(([m]) => m >= '2025-09' && m <= '2026-11')
    expect(averaged.length).toBe(14)
    expect(s.average).toEqual({ cents: Math.round(averaged.reduce((n, [, c]) => n + c, 0) / 14), monthCount: 14 })
    // Vorjahr: läuft noch, also bis zum 3.12.2025 (der Bon vom 5.12.2025 fehlt); damals erst ab dem 5.8.2025 erfasst
    expect(s.yearBefore).toEqual({
      from: '2024-08-01',
      to: '2025-12-03',
      partial: true,
      complete: false,
      totalCents: [...cents].filter(([m]) => m <= '2025-11').reduce((n, [, c]) => n + c, 0),
    })
    const names = s.merchants.map((m) => m.merchant)
    expect(names).not.toContain('Tankstelle')
    expect(names).not.toContain('Benzina Praha')

    // Mit Euro-Betrag zählt die Quittung (umgerechnet), auch beim Händler
    db.prepare('UPDATE receipts SET euro_cents = 6500 WHERE id = ?').run(czk)
    db.prepare('UPDATE items SET price_cents = 6500 WHERE receipt_id = ?').run(czk)
    const converted = statsFor(db, '2025-08-01', '2026-12-31', today)
    expectConsistent(converted, today)
    expect(converted.totalCents).toBe(total + 6500)
    expect(converted.merchants.find((m) => m.merchant === 'Benzina Praha')).toEqual({ merchant: 'Benzina Praha', cents: 6500, receiptCount: 1 })
    expect(converted.recordedFrom).toBe('2025-08-05')
  })

  it('ein einzelner Monat liefert wie früher sechs Monate, dazu Vormonat und Vorjahr bis zum gleichen Tag', () => {
    for (const [date, c] of [
      ['2025-11-04', 800],
      ['2025-11-25', 400],
      ['2026-06-10', 1500],
      ['2026-10-12', 2000],
      ['2026-10-25', 300],
      ['2026-11-05', 1100],
    ] as const)
      shop('Frischmarkt', date, c)
    const s = statsFor(db, '2026-11-01', '2026-11-30', '2026-11-20')
    expectConsistent(s, '2026-11-20')
    expect(s.months.map((m) => [m.month, m.span, m.coverage])).toEqual([
      ['2026-06', 'outside', 'complete'],
      ['2026-07', 'outside', 'complete'],
      ['2026-08', 'outside', 'complete'],
      ['2026-09', 'outside', 'complete'],
      ['2026-10', 'outside', 'complete'],
      ['2026-11', 'whole', 'running'],
    ])
    expect(s.months.find((m) => m.month === '2026-06')!.totalCents).toBe(1500)
    // Der einzige Monat läuft noch: kein Schnitt; der Vergleich steht in `previous` und `yearBefore`
    expect(s.average).toBeNull()
    expect(s.previous).toEqual({ from: '2026-10-01', to: '2026-10-20', partial: true, totalCents: 2000 })
    expect(s.yearBefore).toEqual({ from: '2025-11-01', to: '2025-11-20', partial: true, complete: false, totalCents: 800 })
    expect(s.months.at(-1)!.yearAgoCents).toBeNull() // November 2025: erst ab dem 4. erfasst
  })

  it('eigener Zeitraum mitten im Monat: angeschnittene Monate zählen nur ihre Tage und nicht im Schnitt', () => {
    shop('Frischmarkt', '2025-12-01', 100)
    for (const [date, c] of [
      ['2026-01-10', 1000],
      ['2026-01-20', 2000],
      ['2026-02-15', 4000],
      ['2026-03-05', 8000],
      ['2026-03-20', 16000],
    ] as const)
      shop('Frischmarkt', date, c)
    const s = statsFor(db, '2026-01-15', '2026-03-10', '2026-12-03')
    expectConsistent(s, '2026-12-03')
    expect(s.totalCents).toBe(2000 + 4000 + 8000)
    expect(s.months.map((m) => [m.month, m.span, m.totalCents, m.inAverage])).toEqual([
      ['2025-10', 'outside', 0, false],
      ['2025-11', 'outside', 0, false],
      ['2025-12', 'outside', 100, false],
      ['2026-01', 'part', 2000, false],
      ['2026-02', 'whole', 4000, true],
      ['2026-03', 'part', 8000, false],
    ])
    expect(s.average).toEqual({ cents: 4000, monthCount: 1 })
    expect(s.yearBefore).toBeNull() // Januar bis März 2025: noch nichts erfasst
  })

  it('ein ganz ausgeschlossener Bon zeigt den Beginn der Erfassung, zählt aber nirgends', () => {
    const early = shop('Testtankstelle', '2026-05-28', 9000, 'tanken-auto')
    db.prepare('UPDATE receipts SET excluded = 1 WHERE id = ?').run(early)
    shop('Frischmarkt', '2026-06-03', 1200)
    const s = statsFor(db, '2026-05-01', '2026-06-30', '2026-12-03')
    expectConsistent(s, '2026-12-03')
    expect(s.recordedFrom).toBe('2026-05-28')
    expect(s.months.slice(-2).map((m) => [m.month, m.coverage, m.totalCents, m.receiptCount, m.inAverage])).toEqual([
      ['2026-05', 'started', 0, 0, false],
      ['2026-06', 'complete', 1200, 1, true],
    ])
    expect(s.merchants).toEqual([{ merchant: 'Frischmarkt', cents: 1200, receiptCount: 1 }])
    expect(s.excludedReceiptCount).toBe(1)
  })
})
