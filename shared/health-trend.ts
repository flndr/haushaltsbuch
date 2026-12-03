// Gesundheit im Verlauf (PLAN.md Abschnitt 15): Zeitreihe des Anteils „nicht bevorzugt“ für den
// Trend-Graphen der Übersicht und eine einfache, robuste Tendenz. Reine Rechenlogik ohne Datenbank
// (Tests in health-trend.test.ts); die Beträge liefert server/health-trend.ts nach der zentralen
// Zählregel (Rabatte beim Artikel, Pfand und Ausgeschlossenes nie, Ignoriert und Offenes nicht).
//
// - Wochen (Montag bis Sonntag), wenn der Zeitraum höchstens einen Monat lang ist oder es weniger als
//   drei Monate Bewertungen gibt; sonst Kalendermonate. Je 12 Punkte bis zum Ende des Zeitraums,
//   höchstens bis heute.
// - Ein Punkt mit weniger als 10 € bewertetem Betrag gilt als unsicher: Eine Woche mit nur einem
//   Kuchen soll nicht als „100 % nicht bevorzugt“ dastehen.
// - Tendenz: die letzten 4 Wochen (3 Monate) gegen die 4 (3) davor, gewichtet nach Betrag. Mit weniger
//   Daten kürzer, aber nie unter 2 Wochen (1 Monat) je Seite. Unter 3 Prozentpunkten (gerundet) „gleichbleibend“.
import type { HealthTrendPoint, HealthTrendResponse, HealthTrendUnit, HealthTrendVerdict } from './types.ts'

/** Zahl der Punkte im Verlauf */
export const TREND_POINTS = 12
/** Bewerteter Betrag je Punkt, ab dem der Anteil als sicher gilt (10 €) */
export const TREND_MIN_CENTS = 1000
/**
 * Unterschied in ganzen Prozentpunkten, unter dem die Tendenz „gleichbleibend“ heißt. Verglichen werden die
 * gerundeten Anteile, die auch im Satz stehen: „10 %, vorher 13 %“ heißt nie „gleichbleibend“.
 */
export const TREND_SAME_BELOW = 3
/** Länge eines Vergleichszeitraums: höchstens `max`, mindestens `min` Punkte */
export const TREND_WINDOW: Record<HealthTrendUnit, { max: number; min: number }> = {
  week: { max: 4, min: 2 },
  month: { max: 3, min: 1 },
}

/** Eine bewertete Ausgabe (Anteil eines Artikels nach Rabatten) an ihrem Tag. */
export interface RatedSpend {
  day: string
  health: 'preferred' | 'not_preferred'
  cents: number
}

// ---- Tage (ISO-Strings, gerechnet in UTC, damit keine Zeitzone stört) ------------------------------

const MS_DAY = 86_400_000

function utc(day: string): Date {
  return new Date(`${day}T00:00:00Z`)
}

function iso(d: Date): string {
  return d.toISOString().slice(0, 10)
}

export function addDays(day: string, n: number): string {
  return iso(new Date(utc(day).getTime() + n * MS_DAY))
}

/** Tage von `a` bis `b` (b − a) */
export function daysBetween(a: string, b: string): number {
  return Math.round((utc(b).getTime() - utc(a).getTime()) / MS_DAY)
}

/** Montag der Woche (ISO-Woche, Montag bis Sonntag) */
export function mondayOf(day: string): string {
  const weekday = (utc(day).getUTCDay() + 6) % 7 // Montag = 0
  return addDays(day, -weekday)
}

/** Monatserster `n` Monate nach dem Monat von `day` */
export function monthStart(day: string, n = 0): string {
  const d = utc(day)
  return iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)))
}

/** Letzter Tag des Monats von `day` */
export function monthEnd(day: string): string {
  return addDays(monthStart(day, 1), -1)
}

/** Derselbe Tag `n` Monate verschoben, am Monatsende gekürzt (31.5. − 3 Monate = 28./29.2.) */
export function addMonths(day: string, n: number): string {
  const first = monthStart(day, n)
  const last = Number(monthEnd(first).slice(8, 10))
  return `${first.slice(0, 8)}${String(Math.min(Number(day.slice(8, 10)), last)).padStart(2, '0')}`
}

// ---- Rahmen: welche Punkte -------------------------------------------------------------------------

export interface TrendSlot {
  from: string
  to: string
}

export interface TrendFrame {
  from: string
  to: string
  /** Ende des Verlaufs: Ende des Zeitraums, höchstens heute */
  end: string
  unit: HealthTrendUnit
  slots: TrendSlot[]
  firstRatedDay: string | null
}

/**
 * Wochen, wenn der Zeitraum höchstens einen Monat lang ist (Monat oder frei bis 31 Tage) oder die erste
 * Bewertung weniger als drei Monate vor dem Ende liegt (oder es noch keine gibt); sonst Monate.
 */
export function trendUnit(from: string, to: string, end: string, firstRatedDay: string | null): HealthTrendUnit {
  if (daysBetween(from, to) <= 30) return 'week'
  if (firstRatedDay === null || firstRatedDay > addMonths(end, -3)) return 'week'
  return 'month'
}

/** Die `count` Wochen bzw. Monate bis einschließlich der Woche bzw. des Monats von `end`, älteste zuerst. */
export function trendSlots(unit: HealthTrendUnit, end: string, count = TREND_POINTS): TrendSlot[] {
  return Array.from({ length: count }, (_, i) => {
    const back = count - 1 - i
    if (unit === 'week') {
      const from = addDays(mondayOf(end), -7 * back)
      return { from, to: addDays(from, 6) }
    }
    const from = monthStart(end, -back)
    return { from, to: monthEnd(from) }
  })
}

/** Rahmen des Verlaufs für den Zeitraum `from`–`to` (siehe `HealthTrendResponse`). */
export function trendFrame(from: string, to: string, today: string, firstRatedDay: string | null): TrendFrame {
  const end = to < today ? to : today
  const first = firstRatedDay !== null && firstRatedDay <= end ? firstRatedDay : null
  const unit = trendUnit(from, to, end, first)
  return { from, to, end, unit, slots: trendSlots(unit, end), firstRatedDay: first }
}

// ---- Punkte -----------------------------------------------------------------------------------------

/** Anteil „nicht bevorzugt“ (0..1); null ohne bewerteten Betrag. */
export function notPreferredShare(preferredCents: number, notPreferredCents: number): number | null {
  const base = preferredCents + notPreferredCents
  if (base <= 0) return null
  return Math.min(1, Math.max(0, notPreferredCents / base))
}

/** Summen je Woche bzw. Monat. Ausgaben außerhalb der Punkte zählen nicht. */
export function trendPoints(spends: RatedSpend[], slots: TrendSlot[], today: string, minCents = TREND_MIN_CENTS): HealthTrendPoint[] {
  const points: HealthTrendPoint[] = slots.map((s) => ({
    from: s.from,
    to: s.to,
    preferredCents: 0,
    notPreferredCents: 0,
    preferredCount: 0,
    notPreferredCount: 0,
    notPreferredShare: null,
    uncertain: false,
    running: s.from <= today && today <= s.to,
  }))
  for (const sp of spends) {
    // Punkte sind lückenlos und aufsteigend: der letzte, der vor oder an dem Tag beginnt
    let i = points.length - 1
    while (i >= 0 && points[i]!.from > sp.day) i--
    const p = points[i]
    if (!p || sp.day > p.to) continue
    if (sp.health === 'preferred') {
      p.preferredCents += sp.cents
      p.preferredCount++
    } else {
      p.notPreferredCents += sp.cents
      p.notPreferredCount++
    }
  }
  for (const p of points) {
    p.notPreferredShare = notPreferredShare(p.preferredCents, p.notPreferredCents)
    p.uncertain = p.notPreferredShare !== null && p.preferredCents + p.notPreferredCents < minCents
  }
  return points
}

// ---- Tendenz ----------------------------------------------------------------------------------------

function windowShare(points: HealthTrendPoint[]): { share: number | null; cents: number } {
  let preferred = 0
  let notPreferred = 0
  for (const p of points) {
    preferred += p.preferredCents
    notPreferred += p.notPreferredCents
  }
  return { share: notPreferredShare(preferred, notPreferred), cents: preferred + notPreferred }
}

/**
 * Tendenz aus den Punkten: die letzten n gegen die n davor, gewichtet nach Betrag. n so groß wie
 * möglich bis 4 Wochen bzw. 3 Monate, aber nur über Punkte ab der ersten Bewertung (davor heißt „nichts
 * erfasst“, nicht „0 %“). Jeder Vergleichszeitraum braucht im Schnitt `minCents` je Punkt.
 */
export function trendVerdict(points: HealthTrendPoint[], unit: HealthTrendUnit, firstRatedDay: string | null, minCents = TREND_MIN_CENTS): HealthTrendVerdict {
  const none: HealthTrendVerdict = { direction: null, window: 0, recentShare: null, previousShare: null, recentStart: null, previousStart: null, readyFrom: null }
  if (firstRatedDay === null) return none
  const firstIdx = points.findIndex((p) => p.to >= firstRatedDay)
  if (firstIdx < 0) return none
  const span = points.length - firstIdx
  const { max, min } = TREND_WINDOW[unit]
  const n = Math.min(max, Math.floor(span / 2))
  if (n < min) {
    // ab dem Punkt, mit dem es 2 × min Punkte seit der ersten Bewertung gibt
    const start = points[firstIdx]!.from
    const readyFrom = unit === 'week' ? addDays(start, 7 * (2 * min - 1)) : monthStart(start, 2 * min - 1)
    return { ...none, readyFrom }
  }
  const recentStart = points.length - n
  const previousStart = points.length - 2 * n
  const recent = windowShare(points.slice(recentStart))
  const previous = windowShare(points.slice(previousStart, recentStart))
  if (recent.share === null || previous.share === null || recent.cents < n * minCents || previous.cents < n * minCents) {
    return { ...none, window: n, recentShare: recent.share, previousShare: previous.share, recentStart, previousStart }
  }
  const diff = Math.round(recent.share * 100) - Math.round(previous.share * 100)
  const direction = Math.abs(diff) < TREND_SAME_BELOW ? 'same' : diff < 0 ? 'less' : 'more'
  return { direction, window: n, recentShare: recent.share, previousShare: previous.share, recentStart, previousStart, readyFrom: null }
}

/** Verlauf und Tendenz für einen Rahmen aus `trendFrame` (ohne `missing`, das liefert der Server). */
export function healthTrend(frame: TrendFrame, spends: RatedSpend[], today: string, minCents = TREND_MIN_CENTS): Omit<HealthTrendResponse, 'missing'> {
  const points = trendPoints(spends, frame.slots, today, minCents)
  return {
    from: frame.from,
    to: frame.to,
    unit: frame.unit,
    points,
    verdict: trendVerdict(points, frame.unit, frame.firstRatedDay, minCents),
    firstRatedDay: frame.firstRatedDay,
    minCents,
  }
}
