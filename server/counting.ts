// Was in Summen zählt – die eine Stelle dafür (PLAN.md Abschnitt 14). Auswertung (/stats),
// Positionen-Seite (/items, items.ts), Bon-Zusammenfassungen und Bon-Anzeige (store.ts), Prüfliste,
// „Sonstiges neu prüfen“ und „Bons nachsehen“ (api.ts) laden ihre Zeilen hier und rechnen mit
// `attribute` (lines.ts). Bekommt die Datenbank als Parameter (Tests in counting.test.ts).
//
// Zwei Ebenen:
// - Bon: zählt nur, wenn er gültig ist (`COUNTED_SQL`: kein Duplikat, Euro oder umgerechnet) und
//   nicht ganz ausgeschlossen (Schalter `receipts.excluded` oder alle Artikel ausgeschlossen).
// - Artikel: Kategorie im Bereich „excluded“. Rabatte, Pfand und der Anteil an Bon-Rabatten gehen
//   mit ihrem Artikel; das rechnet `attribute`.
import type { Database } from 'bun:sqlite'
import type {
  CategoryAmount,
  ExcludedLine,
  Exclusion,
  Health,
  HealthState,
  HealthTotals,
  LineKind,
  LinkScope,
  MerchantStat,
  MonthCoverage,
  MonthStats,
  MonthTotal,
  NameSource,
  PreviousPeriod,
  ProductStat,
  ReadStatus,
  StatsResponse,
  YearBefore,
} from '../shared/types.ts'
import { healthState, merchantOf } from '../shared/positions.ts'
import { COUNTED_SQL } from './checks.ts'
import { attribute, type AmountLine, type Attribution, type Share } from './lines.ts'
import { EXCLUDED_AREA } from './migrations.ts'

export { COUNTED_SQL }

/** Tag, an dem ein Bon zählt: Kaufdatum, ohne Datum der Tag des Uploads (wie überall). */
export const RECEIPT_DAY = 'coalesce(r.date, date(r.created_at))'

/**
 * SQL-Bedingung: Artikel in einer Kategorie des Bereichs „excluded“. `i` = Alias von items. Nie NULL
 * (auch ohne Kategorie nicht), damit `NOT …` unklassifizierte Positionen nicht verliert.
 */
export const EXCLUDED_ITEM_SQL = (i: string) =>
  `(${i}.kind = 'item' AND ${i}.category_id IS NOT NULL AND ${i}.category_id IN (SELECT id FROM categories WHERE area = '${EXCLUDED_AREA}'))`

/**
 * SQL-Vorfilter auf receipts: Schalter „Ganzen Bon ausschließen“ ist aus. Ganz ausgeschlossen ist
 * ein Bon auch, wenn alle Artikel ausgeschlossen sind; das entscheidet `attribute`. Wo nur nach
 * Artikeln außerhalb von „Ausgeschlossen“ gesucht wird (Sonstiges neu prüfen), genügt dieser Filter.
 */
export const RECEIPT_SWITCH_OFF_SQL = (r: string) => `${r}.excluded = 0`

/** IDs der Kategorien im Bereich „excluded“ (heute nur „Ausgeschlossen“). */
export function excludedCategoryIds(db: Database): Set<number> {
  const rows = db.prepare(`SELECT id FROM categories WHERE area = '${EXCLUDED_AREA}'`).all() as Array<{ id: number }>
  return new Set(rows.map((r) => r.id))
}

// ---- Zeilen laden ------------------------------------------------------------------------------------

/** Eine sichtbare Zeile eines Bons mit allem, was Auswertung, Positionen-Seite und Bon-Anzeige brauchen. */
export interface LineRow extends AmountLine {
  kind: LineKind
  linkScope: LinkScope | null
  quantity: number | null
  rawText: string
  name: string
  ruleKey: string
  readStatus: ReadStatus
  nameSource: NameSource | null
  day: string
  hasDate: boolean
  merchant: string | null
  /** Artikel in „Ausgeschlossen“ */
  excluded: boolean
  /** Schalter „Ganzen Bon ausschließen“ */
  receiptExcluded: boolean
  /** Gesundheit (nur Artikel; null = offen oder noch nicht eingestuft) */
  health: Health | null
  /** Vorschlag bei offener Gesundheit (nur Artikel) und Sicherheit */
  suggestedHealth: Health | null
  healthConfidence: number | null
  /** Vorschlag bei offener Kategorie und Sicherheit der Kategorie */
  suggestedCategoryId: number | null
  confidence: number | null
  productType: string | null
}

const LINE_SQL = `SELECT i.id, i.receipt_id AS receiptId, i.kind, i.parent_id AS parentId, i.link_scope AS linkScope,
    i.category_id AS categoryId, i.price_cents AS priceCents, i.quantity, i.raw_text AS rawText, i.name,
    i.rule_key AS ruleKey, i.read_status AS readStatus, i.name_source AS nameSource,
    ${RECEIPT_DAY} AS day, r.date IS NOT NULL AS hasDate, r.merchant,
    ${EXCLUDED_ITEM_SQL('i')} AS excluded, r.excluded AS receiptExcluded,
    CASE WHEN i.kind = 'item' THEN i.health END AS health,
    CASE WHEN i.kind = 'item' THEN i.suggested_health END AS suggestedHealth, i.health_confidence AS healthConfidence,
    i.suggested_category_id AS suggestedCategoryId, i.confidence, i.product_type AS productType
  FROM items i JOIN receipts r ON r.id = i.receipt_id LEFT JOIN photos p ON p.id = i.photo_id`

type RawLine = Omit<LineRow, 'hasDate' | 'excluded' | 'receiptExcluded'> & { hasDate: number; excluded: number; receiptExcluded: number }

/** Sichtbare Zeilen (ohne Überlappung), Bon für Bon in Bon-Reihenfolge. `where` bezieht sich auf i und r. */
export function loadLines(db: Database, where: string, params: Array<string | number>): LineRow[] {
  const rows = db
    .prepare(`${LINE_SQL} WHERE i.overlap = 0 AND (${where}) ORDER BY i.receipt_id, p.position, i.line_no, i.id`)
    .all(...params) as RawLine[]
  return rows.map((r) => ({ ...r, hasDate: r.hasDate === 1, excluded: r.excluded === 1, receiptExcluded: r.receiptExcluded === 1 }))
}

/** Alle sichtbaren Zeilen der genannten Bons (in Blöcken, SQLite begrenzt die Zahl der Parameter). */
export function linesOfReceipts(db: Database, receiptIds: number[]): LineRow[] {
  const out: LineRow[] = []
  for (let i = 0; i < receiptIds.length; i += 500) {
    const chunk = receiptIds.slice(i, i + 500)
    out.push(...loadLines(db, `i.receipt_id IN (${chunk.map(() => '?').join(',')})`, chunk))
  }
  return out
}

/** Warum eine Zeile nicht zählt; null = zählt. `fully` = ihr Bon ist ganz ausgeschlossen. */
export function exclusionOf(line: Pick<LineRow, 'kind' | 'excluded' | 'receiptExcluded'>, fully: boolean): Exclusion | null {
  if (line.receiptExcluded) return 'receipt'
  if (line.kind === 'item' && line.excluded) return 'item'
  return fully ? 'receipt' : null
}

// ---- Bons ---------------------------------------------------------------------------------------------

export interface ReceiptExclusion {
  /** Schalter an oder alle Artikel ausgeschlossen: zählt gar nicht, auch nicht als Bon */
  fullyExcluded: boolean
  /** Teil der Zeilen-Summe, der nicht ins Haushaltsbuch geht */
  excludedCents: number
  excludedItemCount: number
  /** je Zeile der ausgeschlossene Teil (ganz ausgeschlossene Zeilen immer, Anteile an Bon-Rabatten wenn ≠ 0) */
  lines: ExcludedLine[]
}

/** Ausgeschlossenes je Bon (Bon-Liste, Bon-Detail, Prüfliste). Fehlende IDs fehlen auch im Ergebnis. */
export function receiptExclusions(db: Database, receiptIds: number[]): Map<number, ReceiptExclusion> {
  const out = new Map<number, ReceiptExclusion>()
  if (receiptIds.length === 0) return out
  const lines = linesOfReceipts(db, receiptIds)
  const { excludedCents, fullyExcluded } = attribute(lines)
  for (let i = 0; i < receiptIds.length; i += 500) {
    const chunk = receiptIds.slice(i, i + 500)
    const rows = db.prepare(`SELECT id, excluded FROM receipts WHERE id IN (${chunk.map(() => '?').join(',')})`).all(...chunk) as Array<{
      id: number
      excluded: number
    }>
    for (const r of rows) {
      out.set(r.id, { fullyExcluded: r.excluded === 1 || fullyExcluded.has(r.id), excludedCents: 0, excludedItemCount: 0, lines: [] })
    }
  }
  for (const l of lines) {
    const entry = out.get(l.receiptId)
    const cents = excludedCents.get(l.id) ?? 0
    if (!entry) continue
    if (l.kind === 'item' && l.excluded) entry.excludedItemCount++
    if (!excludedCents.has(l.id)) continue
    entry.excludedCents += cents
    entry.lines.push({ itemId: l.id, cents })
  }
  return out
}

// ---- Auswertung ---------------------------------------------------------------------------------------

/** Die `count` Monate (YYYY-MM) bis einschließlich des Monats von `to`, älteste zuerst. */
export function monthsUpTo(to: string, count: number): string[] {
  const last = to.slice(0, 7)
  return Array.from({ length: count }, (_, i) => addMonths(last, i - (count - 1)))
}

/**
 * `months` der Auswertung umfasst mindestens so viele Monate bis einschließlich des Monats von `to`: So
 * zeigt auch ein einzelner Monat einen kurzen Verlauf (PLAN.md Abschnitt 26).
 */
export const MIN_MONTHS = 6

/** Längster Zeitraum für `/stats` in Monaten (100 Jahre); länger ist keine sinnvolle Anfrage. */
export const MAX_MONTHS = 1200

const pad2 = (n: number) => String(n).padStart(2, '0')

/** Monat „YYYY-MM“ um `n` Monate verschoben (ohne Date: auch vor dem Jahr 100 richtig). */
export function addMonths(month: string, n: number): string {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + n
  const year = Math.floor(index / 12)
  return `${String(year).padStart(4, '0')}-${pad2(index - year * 12 + 1)}`
}

/** Zahl der Kalendermonate von `from` bis `to` (YYYY-MM oder YYYY-MM-DD), beide eingeschlossen. */
export function monthCount(from: string, to: string): number {
  const index = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7))
  return index(to) - index(from) + 1
}

/** Letzter Tag eines Monats „YYYY-MM“ als „YYYY-MM-DD“. */
export function monthEnd(month: string): string {
  const year = Number(month.slice(0, 4))
  const m = Number(month.slice(5, 7))
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
  const days = m === 2 ? (leap ? 29 : 28) : [4, 6, 9, 11].includes(m) ? 30 : 31
  return `${month}-${pad2(days)}`
}

/** Derselbe Tag ein Jahr früher; der 29. Februar wird zum 28. */
export function yearEarlier(day: string): string {
  const month = addMonths(day.slice(0, 7), -12)
  const last = monthEnd(month)
  return day.slice(8, 10) > last.slice(8, 10) ? last : `${month}-${day.slice(8, 10)}`
}

/**
 * Tag des ersten gültigen Bons überhaupt (`COUNTED_SQL`; auch ganz ausgeschlossene, denn auch sie zeigen,
 * dass erfasst wurde); null = noch keiner. Ab hier gilt ein Monat als erfasst (`MonthStats.coverage`).
 */
export function firstReceiptDay(db: Database): string | null {
  const row = db.prepare(`SELECT min(${RECEIPT_DAY}) AS day FROM receipts r WHERE ${COUNTED_SQL('r')}`).get() as { day: string | null } | null
  return row?.day ?? null
}

/** Wie weit ein ganzer Kalendermonat erfasst ist (siehe `MonthStats.coverage`). */
export function monthCoverage(month: string, today: string, recordedFrom: string | null): MonthCoverage {
  const first = `${month}-01`
  const last = monthEnd(month)
  if (first > today) return 'future'
  if (recordedFrom === null || recordedFrom > last) return 'before'
  if (today <= last) return 'running'
  return recordedFrom > first ? 'started' : 'complete'
}

/**
 * Derselbe Zeitraum ein Jahr früher (siehe `StatsResponse.yearBefore`): Läuft der Zeitraum noch, nur bis
 * zum gleichen Tag des Vorjahres, wie beim Vormonat (`previousRange`).
 */
export function yearBeforeRange(from: string, to: string, today: string): { from: string; to: string; partial: boolean } {
  const partial = today >= from && today < to
  return { from: yearEarlier(from), to: yearEarlier(partial ? today : to), partial }
}

const byCents = (a: CategoryAmount, b: CategoryAmount) => b.cents - a.cents

function categoryAmounts(map: Map<number | null, number>): CategoryAmount[] {
  return [...map].map(([categoryId, cents]) => ({ categoryId, cents })).sort(byCents)
}

// ---- Gesundheit (PLAN.md Abschnitt 15): Summen nach derselben Zählregel -----------------------------

export function emptyHealthTotals(): HealthTotals {
  return {
    preferredCents: 0,
    notPreferredCents: 0,
    ignoredCents: 0,
    uncertainCents: 0,
    openCents: 0,
    preferredCount: 0,
    notPreferredCount: 0,
    ignoredCount: 0,
    uncertainCount: 0,
    openCount: 0,
  }
}

/** Zählende Ausgaben (wie die Auswertung): ohne Pfand und Leergut, ohne Ausgeschlossenes. */
export const countsAsSpend = (s: Share) => s.bucket !== 'deposit' && !s.excluded

/**
 * Gesundheit einer zählenden Ausgabe: die des Artikels (`uncertain` = offen mit Vorschlag); Rabatte ohne
 * Artikel sind „noch nicht eingestuft“ (null).
 */
export function healthOfShare(share: Pick<Share, 'itemId'>, stateById: ReadonlyMap<number, HealthState>): HealthState {
  return share.itemId === null ? null : (stateById.get(share.itemId) ?? null)
}

/**
 * Zählt eine Ausgabe in die Summen (eine Position = eins, wie auf der Positionen-Seite). „Ignoriert“,
 * offen und noch nicht eingestuft sind eigene Summen: Die Position zählt sonst überall mit, nur nicht in
 * den Prozenten.
 */
export function addHealth(t: HealthTotals, health: HealthState, cents: number): void {
  if (health === 'preferred') {
    t.preferredCents += cents
    t.preferredCount++
  } else if (health === 'not_preferred') {
    t.notPreferredCents += cents
    t.notPreferredCount++
  } else if (health === 'ignored') {
    t.ignoredCents += cents
    t.ignoredCount++
  } else if (health === 'uncertain') {
    t.uncertainCents += cents
    t.uncertainCount++
  } else {
    t.openCents += cents
    t.openCount++
  }
}

/** Vormonat zum Vergleich, wenn `from`–`to` genau ein Monat ist (siehe `StatsResponse.previous`). */
export function previousRange(from: string, to: string, today: string): { from: string; to: string; partial: boolean } | null {
  const [y, m] = from.split('-').map(Number) as [number, number]
  const last = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate() // month 1..12
  const pad = (n: number) => String(n).padStart(2, '0')
  if (from !== `${y}-${pad(m)}-01` || to !== `${y}-${pad(m)}-${pad(last(y, m))}`) return null
  const py = m === 1 ? y - 1 : y
  const pm = m === 1 ? 12 : m - 1
  const prevFrom = `${py}-${pad(pm)}-01`
  const prevLast = last(py, pm)
  // Läuft der Monat noch: bis zum gleichen Tag (am 31. höchstens bis zum letzten Tag des Vormonats).
  const partial = today >= from && today < to
  const day = partial ? Math.min(Number(today.slice(8, 10)), prevLast) : prevLast
  return { from: prevFrom, to: `${py}-${pad(pm)}-${pad(day)}`, partial }
}

const isOpen = (l: LineRow) => (l.kind === 'item' && l.categoryId === null) || (l.kind === 'discount' && l.linkScope === 'open')

/** Ausgaben und Bons eines Monats (oder seines Teils im Zeitraum). */
interface MonthBucket {
  cents: number
  receipts: number
  byCategory: Map<number | null, number>
}

/**
 * Auswertung eines Zeitraums. Gerechnet wird mit `attribute`: Rabatte zählen bei ihrem Artikel,
 * Rabatte auf den ganzen Einkauf werden anteilig verteilt, Pfand und Leergut sind ein eigener Saldo
 * und keine Ausgabe. Ausgeschlossenes geht in keine Summe, kein Diagramm und keinen Zähler ein; es
 * steht nur in `excludedCents`, `excludedCount` und `excludedReceiptCount`.
 *
 * Für die Startseite als Dashboard (PLAN.md Abschnitt 26) dazu jeder Monat des Zeitraums (mindestens
 * `MIN_MONTHS` bis zum Monat von `to`), der Schnitt je Monat, die Händler und derselbe Zeitraum ein Jahr
 * früher. Geladen wird deshalb ab einem Jahr vor dem ersten Monat; alles in einem Durchgang über die Anteile.
 */
export function statsFor(db: Database, from: string, to: string, today = '9999-12-31'): StatsResponse {
  const spanFirst = from.slice(0, 7)
  const spanLast = to.slice(0, 7)
  const minFirst = monthsUpTo(to, MIN_MONTHS)[0]!
  const firstMonth = minFirst < spanFirst ? minFirst : spanFirst
  const monthKeys = Array.from({ length: monthCount(firstMonth, spanLast) }, (_, i) => addMonths(firstMonth, i))
  // Ab einem Jahr vor dem ersten Monat (für `yearAgoCents` und `yearBefore`) bis `to`: Die Monate vor dem
  // Zeitraum liegen ganz davor, der letzte Monat endet für die Auswertung mit `to`.
  const lineFrom = `${addMonths(firstMonth, -12)}-01`
  const lineTo = to
  const lines = loadLines(db, `${RECEIPT_DAY} BETWEEN ? AND ? AND ${COUNTED_SQL('r')}`, [lineFrom, lineTo])
  // Ein Bon liegt ganz an einem Tag; die Anteile gehören deshalb immer zum Tag ihres Bons.
  const dayOf = new Map(lines.map((l) => [l.receiptId, l.day]))
  const attribution: Attribution = attribute(lines)
  const { shares, fullyExcluded, excludedCents: excludedByLine } = attribution
  const inRange = (day: string) => day >= from && day <= to
  // Artikel, Pfand und Leergut sind ganz oder gar nicht ausgeschlossen (nur Bon-Rabatte anteilig).
  const lineOut = (l: LineRow) => fullyExcluded.has(l.receiptId) || excludedByLine.has(l.id)

  const byCategory = new Map<number | null, number>()
  let totalCents = 0
  let unclassifiedCents = 0
  let savedCents = 0
  let itemCount = 0
  let excludedCents = 0
  let excludedCount = 0
  const itemShare = new Map<number, { cents: number; excluded: boolean }>()
  for (const s of shares) {
    if (s.bucket === 'deposit') continue
    if (s.itemId !== null) itemShare.set(s.itemId, s)
    if (!inRange(dayOf.get(s.receiptId)!)) continue
    if (s.excluded) {
      excludedCents += s.cents
      excludedCount++
      continue
    }
    totalCents += s.cents
    savedCents += s.savedCents
    if (s.itemId !== null) itemCount++
    if (s.categoryId === null) unclassifiedCents += s.cents
    byCategory.set(s.categoryId, (byCategory.get(s.categoryId) ?? 0) + s.cents)
  }

  const range = lines.filter((l) => inRange(l.day))
  const counting = range.filter((l) => !lineOut(l))
  const unclassifiedCount = counting.filter(isOpen).length
  const depositPaidCents = counting.filter((l) => l.kind === 'deposit').reduce((sum, l) => sum + l.priceCents, 0)
  const depositReturnedCents = 0 - counting.filter((l) => l.kind === 'deposit_return').reduce((sum, l) => sum + l.priceCents, 0)

  // Produkte = Artikel mit demselben Regelschlüssel; Name und Kategorie: die häufigsten.
  const products = new Map<string, { names: Map<string, number>; cats: Map<number | null, number>; count: number; cents: number; gross: number }>()
  for (const l of counting) {
    if (l.kind !== 'item' || l.priceCents <= 0 || !l.ruleKey) continue
    const p = products.get(l.ruleKey) ?? { names: new Map(), cats: new Map(), count: 0, cents: 0, gross: 0 }
    p.names.set(l.name, (p.names.get(l.name) ?? 0) + 1)
    p.cats.set(l.categoryId, (p.cats.get(l.categoryId) ?? 0) + 1)
    p.count++
    p.gross += l.priceCents
    p.cents += itemShare.get(l.id)?.cents ?? l.priceCents
    products.set(l.ruleKey, p)
  }
  const most = <K,>(m: Map<K, number>): K => [...m].sort((a, b) => b[1] - a[1])[0]![0]
  const topProducts: ProductStat[] = [...products]
    .map(([key, p]) => ({ key, name: most(p.names), categoryId: most(p.cats), count: p.count, cents: p.cents, savedCents: p.gross - p.cents }))
    .sort((a, b) => b.count - a.count || b.cents - a.cents)
    .slice(0, 8)

  // Bons: gültig (COUNTED_SQL) und nicht ganz ausgeschlossen. Auch Bons ohne Zeilen zählen als Bon.
  const receipts = db
    .prepare(`SELECT r.id, ${RECEIPT_DAY} AS day, r.excluded, r.merchant FROM receipts r WHERE ${RECEIPT_DAY} BETWEEN ? AND ? AND ${COUNTED_SQL('r')}`)
    .all(lineFrom, lineTo) as Array<{ id: number; day: string; excluded: number; merchant: string | null }>
  const receiptOut = (r: { id: number; excluded: number }) => r.excluded === 1 || fullyExcluded.has(r.id)
  const receiptCount = receipts.filter((r) => inRange(r.day) && !receiptOut(r)).length
  const excludedReceiptCount = receipts.filter((r) => inRange(r.day) && receiptOut(r)).length
  const merchantById = new Map(receipts.map((r) => [r.id, merchantOf(r)]))

  // Ein Durchgang: je Monat der ganze Monat (Monate vor dem Zeitraum, Vorjahr) und der Teil im Zeitraum,
  // dazu die Händler, der Vormonat und das Vorjahr. Alles nach `countsAsSpend` wie `totalCents`.
  const wholeMonth = new Map<string, MonthBucket>()
  const spanMonth = new Map<string, MonthBucket>()
  const bucketOf = (map: Map<string, MonthBucket>, month: string): MonthBucket => {
    let b = map.get(month)
    if (!b) map.set(month, (b = { cents: 0, receipts: 0, byCategory: new Map() }))
    return b
  }
  const merchants = new Map<string, MerchantStat>()
  const merchantStat = (merchant: string): MerchantStat => {
    let m = merchants.get(merchant)
    if (!m) merchants.set(merchant, (m = { merchant, cents: 0, receiptCount: 0 }))
    return m
  }
  const prevRange = previousRange(from, to, today)
  const yearRange = yearBeforeRange(from, to, today)
  let prevCents = 0
  let yearCents = 0
  for (const s of shares) {
    if (!countsAsSpend(s)) continue
    const day = dayOf.get(s.receiptId)!
    const month = day.slice(0, 7)
    const buckets = inRange(day) ? [bucketOf(wholeMonth, month), bucketOf(spanMonth, month)] : [bucketOf(wholeMonth, month)]
    for (const b of buckets) {
      b.cents += s.cents
      b.byCategory.set(s.categoryId, (b.byCategory.get(s.categoryId) ?? 0) + s.cents)
    }
    if (inRange(day)) merchantStat(merchantById.get(s.receiptId)!).cents += s.cents
    if (prevRange && day >= prevRange.from && day <= prevRange.to) prevCents += s.cents
    if (day >= yearRange.from && day <= yearRange.to) yearCents += s.cents
  }
  for (const r of receipts) {
    if (receiptOut(r)) continue
    bucketOf(wholeMonth, r.day.slice(0, 7)).receipts++
    if (!inRange(r.day)) continue
    bucketOf(spanMonth, r.day.slice(0, 7)).receipts++
    merchantStat(merchantById.get(r.id)!).receiptCount++
  }

  const recordedFrom = firstReceiptDay(db)
  const months: MonthStats[] = monthKeys.map((month) => {
    const span = month < spanFirst ? 'outside' : (month === spanFirst && from !== `${month}-01`) || (month === spanLast && to !== monthEnd(month)) ? 'part' : 'whole'
    const b = (span === 'outside' ? wholeMonth : spanMonth).get(month)
    const coverage = monthCoverage(month, today, recordedFrom)
    const receiptCount = b?.receipts ?? 0
    // Vorjahresmonat nur, wenn er ganz erfasst ist und Bons hat (wie beim Schnitt)
    const ago = addMonths(month, -12)
    const agoBucket = wholeMonth.get(ago)
    const agoCounts = monthCoverage(ago, today, recordedFrom) === 'complete' && (agoBucket?.receipts ?? 0) > 0
    return {
      month,
      totalCents: b?.cents ?? 0,
      receiptCount,
      byCategory: categoryAmounts(b?.byCategory ?? new Map()),
      span,
      coverage,
      inAverage: span === 'whole' && coverage === 'complete' && receiptCount > 0,
      yearAgoCents: agoCounts ? agoBucket!.cents : null,
    }
  })
  const averaged = months.filter((m) => m.inAverage)
  const average = averaged.length > 0 ? { cents: Math.round(averaged.reduce((n, m) => n + m.totalCents, 0) / averaged.length), monthCount: averaged.length } : null

  // Vormonat (liegt immer in den geladenen Monaten), Vorjahr und Gesundheit nach derselben Zählregel.
  const previous: PreviousPeriod | null = prevRange ? { ...prevRange, totalCents: prevCents } : null
  const yearBefore: YearBefore | null =
    recordedFrom === null || recordedFrom > yearRange.to ? null : { ...yearRange, totalCents: yearCents, complete: recordedFrom <= yearRange.from }
  const health = emptyHealthTotals()
  const stateById = new Map(lines.map((l) => [l.id, healthState(l.health, l.suggestedHealth)]))
  for (const s of shares) if (countsAsSpend(s) && inRange(dayOf.get(s.receiptId)!)) addHealth(health, healthOfShare(s, stateById), s.cents)

  return {
    from,
    to,
    totalCents,
    receiptCount,
    itemCount,
    unclassifiedCents,
    unclassifiedCount,
    byCategory: categoryAmounts(byCategory),
    depositPaidCents,
    depositReturnedCents,
    savedCents,
    months,
    topProducts,
    excludedCents,
    excludedCount,
    excludedReceiptCount,
    previous,
    health,
    average,
    merchants: [...merchants.values()]
      .filter((m) => m.cents !== 0 || m.receiptCount > 0)
      .sort((a, b) => b.cents - a.cents || b.receiptCount - a.receiptCount || a.merchant.localeCompare(b.merchant, 'de')),
    yearBefore,
    recordedFrom,
  }
}

/**
 * Alle Monate mit gültigen Bons (`COUNTED_SQL`) und ihre Ausgaben, älteste zuerst (`GET /months`, Zeitraum-Panel
 * und „Alles“, PLAN.md Abschnitt 25). Gerechnet wie `statsFor`: Anteile aus `attribute`, ohne Pfand und Leergut,
 * ohne Ausgeschlossenes; der Monat eines Bons ist der seines Tages (`RECEIPT_DAY`). Ein Monat, dessen Bons alle
 * ausgeschlossen sind, steht mit 0 da.
 */
export function monthTotals(db: Database): MonthTotal[] {
  const lines = loadLines(db, COUNTED_SQL('r'), [])
  const dayOf = new Map(lines.map((l) => [l.receiptId, l.day]))
  const totals = new Map<string, number>()
  const months = db.prepare(`SELECT DISTINCT substr(${RECEIPT_DAY}, 1, 7) AS month FROM receipts r WHERE ${COUNTED_SQL('r')}`).all() as Array<{
    month: string
  }>
  for (const m of months) totals.set(m.month, 0)
  for (const s of attribute(lines).shares) {
    if (!countsAsSpend(s)) continue
    const month = dayOf.get(s.receiptId)!.slice(0, 7)
    totals.set(month, (totals.get(month) ?? 0) + s.cents)
  }
  return [...totals]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([month, totalCents]) => ({ month, totalCents }))
}
