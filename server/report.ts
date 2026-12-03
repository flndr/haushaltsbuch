// Druckausgabe eines Monats (GET /report?month=YYYY-MM, PLAN.md Abschnitt 18). Die Zahlen der Übersicht
// kommen unverändert aus `statsFor` (dieselben wie /stats), die Positionen aus `listItemRows` (wie
// /items), die Beträge je Bon aus `attribute` – alles über die zentrale Zählregel in counting.ts.
// Damit gilt: Summe der Bons im Haushaltsbuch = Summe der Positionen = Ausgaben der Übersicht.
// Bekommt Datenbank und „heute“ als Parameter (eingebunden am Ende von api.ts; Tests in report.test.ts).
import type { Database } from 'bun:sqlite'
import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { monthRange } from '../shared/positions.ts'
import type { DateIssue, DateSource, ReportReceipt, ReportResponse } from '../shared/types.ts'
import { RECEIPT_DAY, loadLines, statsFor } from './counting.ts'
import { listItemRows } from './items.ts'
import { attribute } from './lines.ts'
import { foreignCurrency } from './logic.ts'

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/

/** Erster und letzter Tag eines Monats „YYYY-MM“; null, wenn die Angabe kein Monat ist. */
export function monthBounds(month: string): { from: string; to: string } | null {
  const m = MONTH.exec(month)
  if (!m) return null
  const r = monthRange(Number(m[1]), Number(m[2]) - 1)
  return { from: r.von, to: r.bis }
}

/** Datum nicht vom Bon, sondern geschätzt (wie `isEstimated` in der Web-App). */
const ESTIMATED: ReadonlySet<DateSource | null> = new Set<DateSource | null>(['photo', 'file', 'upload'])

interface ReceiptRow {
  id: number
  merchant: string | null
  day: string
  dateSource: DateSource | null
  dateIssue: DateIssue | null
  printedTotalCents: number | null
  duplicateOf: number | null
  currency: string | null
  euroCents: number | null
  excluded: number
  linesTotalCents: number
  lineCount: number
  itemCount: number
}

/**
 * Alle Bons des Monats (Kaufdatum, ohne Datum der Tag des Uploads), auch die, die nicht zählen
 * (doppelt, nicht in Euro, ganz ausgeschlossen), älteste zuerst. Beträge im Haushaltsbuch nach
 * `attribute`: Artikel nach Rabatten (auch Bon-Rabatte anteilig), ohne Pfand und ohne Ausgeschlossenes.
 */
export function reportReceipts(db: Database, from: string, to: string): ReportReceipt[] {
  const rows = db
    .prepare(
      `SELECT r.id, r.merchant, ${RECEIPT_DAY} AS day, r.date_source AS dateSource, r.date_issue AS dateIssue,
         r.printed_total_cents AS printedTotalCents, r.duplicate_of AS duplicateOf, r.currency, r.euro_cents AS euroCents,
         r.excluded, coalesce(i.total, 0) AS linesTotalCents, coalesce(i.lines, 0) AS lineCount, coalesce(i.items, 0) AS itemCount
       FROM receipts r
       LEFT JOIN (
         SELECT receipt_id, sum(price_cents) AS total, count(*) AS lines, sum(kind = 'item') AS items
         FROM items WHERE overlap = 0 GROUP BY receipt_id
       ) i ON i.receipt_id = r.id
       WHERE ${RECEIPT_DAY} BETWEEN ? AND ?
       ORDER BY day, r.id`,
    )
    .all(from, to) as ReceiptRow[]
  // Alle Bons des Monats durch `attribute` – auch die, die nicht zählen, damit „ganz ausgeschlossen“
  // überall gleich entschieden wird. Beträge gibt es nur für zählende Bons.
  const { shares, fullyExcluded } = attribute(loadLines(db, `${RECEIPT_DAY} BETWEEN ? AND ?`, [from, to]))
  const book = new Map<number, number>()
  const deposit = new Map<number, number>()
  const excludedPart = new Map<number, number>()
  const add = (m: Map<number, number>, id: number, cents: number) => m.set(id, (m.get(id) ?? 0) + cents)
  for (const s of shares) {
    if (s.bucket === 'deposit') {
      if (!s.excluded) add(deposit, s.receiptId, s.cents)
    } else if (s.excluded) add(excludedPart, s.receiptId, s.cents)
    else add(book, s.receiptId, s.cents)
  }
  return rows.map((r) => {
    const foreign = foreignCurrency(r.currency, r.euroCents)
    const valid = r.duplicateOf === null && foreign === null
    const whole = r.excluded === 1 || fullyExcluded.has(r.id)
    const counted = valid && !whole
    return {
      id: r.id,
      merchant: r.merchant,
      date: r.day,
      dateEstimated: ESTIMATED.has(r.dateSource),
      dateUncertain: !ESTIMATED.has(r.dateSource) && r.dateIssue !== null,
      itemCount: r.itemCount,
      totalCents: r.printedTotalCents ?? r.linesTotalCents,
      foreignCurrency: foreign,
      duplicate: r.duplicateOf !== null,
      fullyExcluded: whole,
      sumMismatch: r.lineCount > 0 && r.printedTotalCents !== null && r.printedTotalCents !== r.linesTotalCents,
      counted,
      bookCents: counted ? (book.get(r.id) ?? 0) : 0,
      depositCents: counted ? (deposit.get(r.id) ?? 0) : 0,
      excludedCents: valid ? (excludedPart.get(r.id) ?? 0) : 0,
    }
  })
}

/** Druckausgabe eines Monats „YYYY-MM“; `today` = Stand (Vormonatsvergleich wie in der Übersicht). */
export function reportFor(db: Database, month: string, today: string): ReportResponse {
  const bounds = monthBounds(month)
  if (!bounds) throw new Error(`Kein Monat: ${month}`)
  const { from, to } = bounds
  return {
    month,
    from,
    to,
    today,
    stats: statsFor(db, from, to, today),
    receipts: reportReceipts(db, from, to),
    items: listItemRows(db, from, to).filter((r) => r.excluded === null),
  }
}

/** Routen unter /api; `today` liefert „heute“ in der Zeitzone des Betriebs. Ohne Monat: der laufende. */
export function reportRoutes(db: Database, today: () => string): Hono {
  const routes = new Hono()
  routes.get('/report', (c) => {
    const now = today()
    const month = c.req.query('month') || now.slice(0, 7)
    if (!monthBounds(month)) throw new HTTPException(400, { message: 'Ungültiger Monat (erwartet JJJJ-MM)' })
    return c.json(reportFor(db, month, now))
  })
  return routes
}
