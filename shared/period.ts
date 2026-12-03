// Zeitraum der Auswertung ohne Browser und Datenbank (PLAN.md Abschnitt 25): Schnellwahlen („Dieser Monat“,
// „Letzte 12 Monate“, „Dieses Jahr“, „Alles“), Erkennen der Wahl aus von/bis, Namen, Blättern mit Grenzen und
// die Monate für das Zeitraum-Panel. Gespeichert wird immer nur von/bis (in der Adresse); welche Wahl gilt, erkennt
// die App an den Daten. Tests in period.test.ts.
import type { MonthTotal } from './types.ts'
import { monthRange, yearRange } from './positions.ts'

export const MONTHS_LONG = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']
export const MONTHS_SHORT = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez']

export interface Range {
  /** YYYY-MM-DD */
  from: string
  /** YYYY-MM-DD */
  to: string
}

/** Ein Zeitraum, wie die App ihn nennt. `month` 0..11. */
export type Period =
  | { mode: 'month'; year: number; month: number }
  | { mode: 'year'; year: number }
  | { mode: 'last12'; from: string; to: string }
  | { mode: 'all'; from: string; to: string }
  | { mode: 'custom'; from: string; to: string }

export type QuickId = 'thisMonth' | 'last12' | 'thisYear' | 'all'
export const QUICK_IDS: QuickId[] = ['thisMonth', 'last12', 'thisYear', 'all']

/**
 * Was zum Erkennen und Blättern nötig ist: heute (YYYY-MM-DD, im Browser die lokale Zeit) und der erste
 * Monat mit Bons (YYYY-MM; null = noch keine Bons oder noch nicht geladen).
 */
export interface PeriodContext {
  today: string
  firstMonth: string | null
}

const pad2 = (n: number) => String(n).padStart(2, '0')

/**
 * 2026, 11 -> "2026-12" (month 0..11, darf über- oder unterlaufen). Ganzzahlig gerechnet: `Date.UTC` bildet die
 * Jahre 0–99 auf 1900–1999 ab (ein Datum „0026-11-12“ würde sonst zu 1926).
 */
export function monthKey(year: number, month: number): string {
  const total = year * 12 + month
  const y = Math.floor(total / 12)
  return `${String(y).padStart(4, '0')}-${pad2(total - y * 12 + 1)}`
}

/** "2026-12" -> { year: 2026, month: 11 } */
export function monthOfKey(key: string): { year: number; month: number } {
  return { year: Number(key.slice(0, 4)), month: Number(key.slice(5, 7)) - 1 }
}

/** "2026-12", -12 -> "2025-12" */
export function addMonths(key: string, n: number): string {
  const { year, month } = monthOfKey(key)
  return monthKey(year, month + n)
}

function rangeOfMonth(key: string): Range {
  const { year, month } = monthOfKey(key)
  const r = monthRange(year, month)
  return { from: r.von, to: r.bis }
}

/** Laufender Monat (YYYY-MM). */
function currentMonth(ctx: PeriodContext): string {
  return ctx.today.slice(0, 7)
}

/** Erster Monat mit Bons, höchstens der laufende (ohne Bons: der laufende). */
export function startMonth(ctx: PeriodContext): string {
  const now = currentMonth(ctx)
  return ctx.firstMonth && ctx.firstMonth < now ? ctx.firstMonth : now
}

/** Daten einer Schnellwahl (zum Zeitpunkt der Wahl). */
export function quickRange(id: QuickId, ctx: PeriodContext): Range {
  const now = currentMonth(ctx)
  if (id === 'thisMonth') return rangeOfMonth(now)
  if (id === 'thisYear') {
    const y = yearRange(Number(now.slice(0, 4)))
    return { from: y.von, to: y.bis }
  }
  // Die zwölf ganzen Monate vor dem laufenden: am 03.12.2026 Dezember 2025 bis November 2026.
  if (id === 'last12') return { from: rangeOfMonth(addMonths(now, -12)).from, to: rangeOfMonth(addMonths(now, -1)).to }
  // Alles: vom ersten Monat mit Bons bis zum Ende des laufenden
  return { from: rangeOfMonth(startMonth(ctx)).from, to: rangeOfMonth(now).to }
}

const same = (a: Range, b: Range) => a.from === b.from && a.to === b.to

/**
 * Welche Schnellwahl im Panel gewählt aussieht; null = keine. Eine Regel für Kopf und Panel (ein Name, ein Haken):
 * `periodOf` entscheidet, der Kalender geht vor. Ein ganzer Monat ist immer der Monat (seine Kachel ist gewählt), ein
 * ganzes Jahr immer das Jahr („Ganzes Jahr“) – auch wenn „Dieser Monat“, „Dieses Jahr“, „Letzte 12 Monate“ (im Januar
 * = das Vorjahr) oder „Alles“ (Bons erst ab Januar) dieselben Daten ergeben. Gewählt aussehen können also nur
 * „Letzte 12 Monate“ und „Alles“; „Dieser Monat“ und „Dieses Jahr“ sind Abkürzungen zu Kachel bzw. Jahr.
 */
export function quickOf(range: Range, ctx: PeriodContext): QuickId | null {
  const p = periodOf(range, ctx)
  return p.mode === 'last12' || p.mode === 'all' ? p.mode : null
}

/**
 * Zeitraum aus von/bis: ganzer Monat, ganzes Jahr, dann (mit `ctx`) „Letzte 12 Monate“ und „Alles“, sonst
 * frei gewählt. Ein Monat bleibt ein Monat, auch wenn „Alles“ gerade nur diesen Monat umfasst.
 */
export function periodOf(range: Range, ctx?: PeriodContext): Period {
  const { from, to } = range
  const key = from.slice(0, 7)
  if (same(rangeOfMonth(key), range)) return { mode: 'month', ...monthOfKey(key) }
  const year = Number(from.slice(0, 4))
  const y = yearRange(year)
  if (from === y.von && to === y.bis) return { mode: 'year', year }
  if (ctx) {
    if (same(quickRange('last12', ctx), range)) return { mode: 'last12', from, to }
    if (same(quickRange('all', ctx), range)) return { mode: 'all', from, to }
  }
  return { mode: 'custom', from, to }
}

export function periodRange(p: Period): Range {
  if (p.mode === 'month') return rangeOfMonth(monthKey(p.year, p.month))
  if (p.mode === 'year') {
    const y = yearRange(p.year)
    return { from: y.von, to: y.bis }
  }
  return { from: p.from, to: p.to }
}

/** "2026-12-03" -> "03.12." */
function dayMonth(iso: string): string {
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.`
}
/** "2026-12-03" -> "03.12.2026" */
function fullDate(iso: string): string {
  return `${dayMonth(iso)}${iso.slice(0, 4)}`
}

/** „01.12. – 31.12.2026“; über einen Jahreswechsel mit beiden Jahren. */
export function rangeText(r: Range): string {
  return r.from.slice(0, 4) === r.to.slice(0, 4) ? `${dayMonth(r.from)} – ${fullDate(r.to)}` : `${fullDate(r.from)} – ${fullDate(r.to)}`
}

/** „Dezember 2026“, „2026“, „Letzte 12 Monate“, „Alles“ oder „15.11. – 02.12.2026“ (Kopf, Titel). */
export function periodTitle(p: Period): string {
  if (p.mode === 'month') return `${MONTHS_LONG[p.month]} ${p.year}`
  if (p.mode === 'year') return String(p.year)
  if (p.mode === 'last12') return 'Letzte 12 Monate'
  if (p.mode === 'all') return 'Alles'
  return rangeText(p)
}

/** „im Dezember“, „im Jahr 2026“, „in den letzten 12 Monaten“, „seit Oktober 2025“, „vom 15.11. bis 02.12.2026“ */
export function periodPhrase(p: Period): string {
  if (p.mode === 'month') return `im ${MONTHS_LONG[p.month]}`
  if (p.mode === 'year') return `im Jahr ${p.year}`
  if (p.mode === 'last12') return 'in den letzten 12 Monaten'
  if (p.mode === 'all') {
    const { year, month } = monthOfKey(p.from.slice(0, 7))
    return `seit ${MONTHS_LONG[month]} ${year}`
  }
  return p.from.slice(0, 4) === p.to.slice(0, 4) ? `vom ${dayMonth(p.from)} bis ${fullDate(p.to)}` : `vom ${fullDate(p.from)} bis ${fullDate(p.to)}`
}

/** Erster Buchstabe groß („Im Dezember …“, „Seit Oktober 2025 …“). */
export function capitalize(s: string): string {
  return s.charAt(0).toLocaleUpperCase('de-DE') + s.slice(1)
}

/** Kurz neben einer Schnellwahl: „Dezember 2026“, „Dez 2025 – Nov 2026“, „2026“, „seit Okt 2025“. */
export function quickSub(id: QuickId, ctx: PeriodContext): string {
  const short = (key: string) => `${MONTHS_SHORT[monthOfKey(key).month]} ${key.slice(0, 4)}`
  const now = currentMonth(ctx)
  if (id === 'thisMonth') return `${MONTHS_LONG[monthOfKey(now).month]} ${now.slice(0, 4)}`
  if (id === 'thisYear') return now.slice(0, 4)
  if (id === 'last12') return `${short(addMonths(now, -12))} – ${short(addMonths(now, -1))}`
  return `seit ${short(startMonth(ctx))}`
}

export const QUICK_LABEL: Record<QuickId, string> = {
  thisMonth: 'Dieser Monat',
  last12: 'Letzte 12 Monate',
  thisYear: 'Dieses Jahr',
  all: 'Alles',
}

/**
 * Blättern im Kopf (‹ ›): einen Monat bzw. ein Jahr weiter. null = geht nicht: › über den laufenden Monat
 * (bzw. das laufende Jahr) hinaus, ‹ vor den ersten Monat (das erste Jahr) mit Bons; bei „Letzte 12 Monate“,
 * „Alles“ und einem eigenen Zeitraum gibt es kein Blättern.
 */
export function stepPeriod(p: Period, dir: -1 | 1, ctx: PeriodContext): Period | null {
  const now = currentMonth(ctx)
  const first = startMonth(ctx)
  if (p.mode === 'month') {
    const key = addMonths(monthKey(p.year, p.month), dir)
    if (dir > 0 && key > now) return null
    if (dir < 0 && key < first) return null
    return { mode: 'month', ...monthOfKey(key) }
  }
  if (p.mode === 'year') {
    const year = p.year + dir
    if (dir > 0 && year > Number(now.slice(0, 4))) return null
    if (dir < 0 && year < Number(first.slice(0, 4))) return null
    return { mode: 'year', year }
  }
  return null
}

/** Kann man in diesem Zeitraum überhaupt blättern (Monat oder Jahr)? */
export function steppable(p: Period): boolean {
  return p.mode === 'month' || p.mode === 'year'
}

export interface PanelMonth {
  /** YYYY-MM */
  month: string
  /** Ausgaben wie /stats; null = keine Bons in diesem Monat */
  totalCents: number | null
  /** der laufende Monat („läuft“) */
  running: boolean
}

/**
 * Monate für das Zeitraum-Panel, neueste Jahre zuerst, im Jahr von Januar an: alle Monate vom ersten mit Bons
 * bis zum laufenden (auch Lücken ohne Bons, damit das Raster dem Kalender folgt). Ohne Bons nur der laufende.
 * Bons mit einem Datum nach dem laufenden Monat verlängern die Liste bis dorthin.
 */
export function panelMonths(months: MonthTotal[], ctx: PeriodContext): { year: number; months: PanelMonth[] }[] {
  const now = currentMonth(ctx)
  const totals = new Map(months.map((m) => [m.month, m.totalCents]))
  const keys = months
    .map((m) => m.month)
    .filter((k) => plausibleMonth(k, ctx))
    .sort()
  const first = keys[0] && keys[0] < now ? keys[0] : now
  const last = keys.at(-1) && keys.at(-1)! > now ? keys.at(-1)! : now
  const all: PanelMonth[] = []
  for (let key = first; key <= last; key = addMonths(key, 1)) all.push({ month: key, totalCents: totals.get(key) ?? null, running: key === now })
  const years = [...new Set(all.map((m) => Number(m.month.slice(0, 4))))].sort((a, b) => b - a)
  return years.map((year) => ({ year, months: all.filter((m) => Number(m.month.slice(0, 4)) === year) }))
}

/** Frühester Monat, den die App als Monat mit Bons gelten lässt (ein Datum davor ist ein Tippfehler wie „0026“). */
export const EARLIEST_MONTH = '2000-01'

/**
 * Monat mit Bons, der für Panel, „Alles“ und die Grenzen von ‹ › zählt: ab 2000 und höchstens ein Jahr nach dem
 * laufenden. Unplausible Daten (vor PLAN.md Abschnitt 25 von Hand eingetragen) würden sonst Tausende Monate ergeben.
 */
export function plausibleMonth(key: string, ctx: Pick<PeriodContext, 'today'>): boolean {
  return key >= EARLIEST_MONTH && key <= addMonths(ctx.today.slice(0, 7), 12)
}

/** Erster plausibler Monat mit Bons aus der Liste von `GET /months` (null = keiner). */
export function firstMonthOf(months: MonthTotal[] | null | undefined, today: string): string | null {
  const keys = (months ?? []).map((m) => m.month).filter((k) => plausibleMonth(k, { today }))
  return keys.length === 0 ? null : keys.reduce((a, k) => (k < a ? k : a))
}
