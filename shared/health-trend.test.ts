// Gesundheit im Verlauf (health-trend.ts): Wochen oder Monate, Summen je Punkt, unsichere Punkte und
// die Tendenz mit erfundenen Beträgen.
import { describe, expect, it } from 'bun:test'
import {
  TREND_MIN_CENTS,
  addMonths,
  healthTrend,
  mondayOf,
  monthEnd,
  trendFrame,
  trendPoints,
  trendSlots,
  trendUnit,
  trendVerdict,
  type RatedSpend,
} from './health-trend.ts'
import type { HealthTrendPoint } from './types.ts'

/** Ein Wocheneinkauf: bevorzugt und nicht bevorzugt in Euro am Tag `day`. */
function week(day: string, preferredEur: number, notPreferredEur: number): RatedSpend[] {
  const out: RatedSpend[] = []
  if (preferredEur) out.push({ day, health: 'preferred', cents: Math.round(preferredEur * 100) })
  if (notPreferredEur) out.push({ day, health: 'not_preferred', cents: Math.round(notPreferredEur * 100) })
  return out
}

/** Punkte direkt aus Anteilen (je Punkt 100 € bewertet, nichts = null) */
function pointsOf(shares: Array<number | null>, unit: 'week' | 'month' = 'week', end = '2026-11-29'): HealthTrendPoint[] {
  const slots = trendSlots(unit, end, shares.length)
  const spends = shares.flatMap((s, i) => (s === null ? [] : week(slots[i]!.from, 100 * (1 - s), 100 * s)))
  return trendPoints(spends, slots, end)
}

describe('Tage', () => {
  it('Montag der Woche', () => {
    expect(mondayOf('2026-11-29')).toBe('2026-11-23') // Sonntag
    expect(mondayOf('2026-11-23')).toBe('2026-11-23') // Montag
    expect(mondayOf('2026-11-01')).toBe('2026-10-26') // Sonntag, Woche beginnt im Oktober
    expect(mondayOf('2027-01-01')).toBe('2026-12-28')
  })

  it('Monate verschieben und Monatsende', () => {
    expect(addMonths('2026-11-29', -3)).toBe('2026-08-29')
    expect(addMonths('2026-05-31', -3)).toBe('2026-02-28')
    expect(addMonths('2026-01-15', -1)).toBe('2025-12-15')
    expect(monthEnd('2028-02-03')).toBe('2028-02-29')
  })
})

describe('Wochen oder Monate', () => {
  it('ein Monat oder ein kurzer Zeitraum: immer Wochen', () => {
    expect(trendUnit('2026-11-01', '2026-11-30', '2026-11-29', '2024-01-01')).toBe('week')
    expect(trendUnit('2026-01-01', '2026-01-31', '2026-01-31', '2024-01-01')).toBe('week')
    expect(trendUnit('2026-11-10', '2026-11-20', '2026-11-20', '2024-01-01')).toBe('week')
  })

  it('längerer Zeitraum: Wochen bei weniger als drei Monaten Bewertungen, sonst Monate', () => {
    expect(trendUnit('2026-01-01', '2026-12-31', '2026-11-29', '2026-11-09')).toBe('week')
    expect(trendUnit('2026-01-01', '2026-12-31', '2026-11-29', '2026-08-30')).toBe('week')
    expect(trendUnit('2026-01-01', '2026-12-31', '2026-11-29', '2026-08-29')).toBe('month')
    expect(trendUnit('2026-01-01', '2026-12-31', '2026-11-29', null)).toBe('week')
  })

  it('Rahmen endet am Ende des Zeitraums, höchstens heute', () => {
    const now = trendFrame('2026-11-01', '2026-11-30', '2026-11-29', '2026-11-09')
    expect(now.end).toBe('2026-11-29')
    expect(now.unit).toBe('week')
    expect(now.slots).toHaveLength(12)
    expect(now.slots.at(-1)).toEqual({ from: '2026-11-23', to: '2026-11-29' })
    expect(now.slots[0]).toEqual({ from: '2026-09-07', to: '2026-09-13' })

    const past = trendFrame('2026-10-01', '2026-10-31', '2026-11-29', '2026-11-09')
    expect(past.end).toBe('2026-10-31')
    expect(past.slots.at(-1)).toEqual({ from: '2026-10-26', to: '2026-11-01' })
    // Bewertungen erst nach dem Ende zählen für den Rahmen nicht
    expect(past.firstRatedDay).toBeNull()

    const year = trendFrame('2026-01-01', '2026-12-31', '2026-11-29', '2026-02-10')
    expect(year.unit).toBe('month')
    expect(year.slots[0]).toEqual({ from: '2025-12-01', to: '2025-12-31' })
    expect(year.slots.at(-1)).toEqual({ from: '2026-11-01', to: '2026-11-30' })
  })
})

describe('Punkte', () => {
  it('summiert je Woche, Anteil nach Betrag, Positionen gezählt', () => {
    const slots = trendSlots('week', '2026-11-29', 3)
    const points = trendPoints(
      [...week('2026-11-10', 40, 10), ...week('2026-11-14', 30, 0), ...week('2026-11-23', 50, 5), ...week('2026-10-01', 99, 99)],
      slots,
      '2026-11-29',
    )
    expect(points.map((p) => p.from)).toEqual(['2026-11-09', '2026-11-16', '2026-11-23'])
    expect(points[0]).toMatchObject({ preferredCents: 7000, notPreferredCents: 1000, preferredCount: 2, notPreferredCount: 1, uncertain: false, running: false })
    expect(points[0]!.notPreferredShare).toBeCloseTo(0.125)
    expect(points[1]).toMatchObject({ preferredCents: 0, notPreferredCents: 0, notPreferredShare: null, uncertain: false })
    expect(points[2]!.running).toBe(true)
    expect(points[2]!.notPreferredShare).toBeCloseTo(5 / 55)
  })

  it('unter 10 € bewertet: unsicher, auch bei 100 % nicht bevorzugt', () => {
    const slots = trendSlots('week', '2026-11-29', 2)
    const points = trendPoints([...week('2026-11-17', 0, 4.99), ...week('2026-11-24', 5, 5)], slots, '2026-11-29')
    expect(points[0]).toMatchObject({ notPreferredShare: 1, uncertain: true })
    expect(points[1]).toMatchObject({ notPreferredShare: 0.5, uncertain: false })
    expect(points[1]!.preferredCents + points[1]!.notPreferredCents).toBe(TREND_MIN_CENTS)
  })

  it('Monate: Ausgaben am Monatsrand landen im richtigen Monat', () => {
    const slots = trendSlots('month', '2026-11-29', 2)
    const points = trendPoints([...week('2026-10-31', 20, 0), ...week('2026-11-01', 0, 20)], slots, '2026-11-29')
    expect(points[0]).toMatchObject({ from: '2026-10-01', to: '2026-10-31', preferredCents: 2000, notPreferredCents: 0 })
    expect(points[1]).toMatchObject({ from: '2026-11-01', preferredCents: 0, notPreferredCents: 2000, running: true })
  })

  it('Rabatte können einen Anteil nicht über 100 % oder unter 0 % treiben', () => {
    const slots = trendSlots('week', '2026-11-29', 1)
    const points = trendPoints([{ day: '2026-11-24', health: 'preferred', cents: -200 }, ...week('2026-11-24', 0, 30)], slots, '2026-11-29')
    expect(points[0]!.notPreferredShare).toBe(1)
  })
})

describe('Tendenz', () => {
  it('letzte 4 Wochen gegen die 4 davor, nach Betrag gewichtet', () => {
    const points = pointsOf([0.2, 0.2, 0.2, 0.2, 0.14, 0.14, 0.14, 0.14, 0.09, 0.09, 0.09, 0.09])
    const v = trendVerdict(points, 'week', '2026-01-01')
    expect(v.direction).toBe('less')
    expect(v.window).toBe(4)
    expect(v.recentShare).toBeCloseTo(0.09)
    expect(v.previousShare).toBeCloseTo(0.14)
    expect(v.recentStart).toBe(8)
    expect(v.previousStart).toBe(4)
  })

  it('gewichtet nach Betrag, nicht nach Zahl der Wochen', () => {
    const slots = trendSlots('week', '2026-11-29', 8)
    const spends = [
      // vorher: vier Wochen mit 10 %
      ...slots.slice(0, 4).flatMap((s) => week(s.from, 90, 10)),
      // zuletzt: eine kleine Woche mit 100 % (12 €), drei große mit 10 %
      ...week(slots[4]!.from, 0, 12),
      ...slots.slice(5).flatMap((s) => week(s.from, 90, 10)),
    ]
    const v = trendVerdict(trendPoints(spends, slots, '2026-11-29'), 'week', '2026-01-01')
    // 42 € von 312 €, nicht der Schnitt der vier Wochenanteile (32,5 %)
    expect(v.recentShare).toBeCloseTo(42 / 312)
  })

  it('mehr nicht Bevorzugtes und gleichbleibend unter 3 Prozentpunkten', () => {
    expect(trendVerdict(pointsOf([0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.15, 0.15, 0.15, 0.15]), 'week', '2026-01-01').direction).toBe('more')
    expect(trendVerdict(pointsOf([0.1, 0.1, 0.1, 0.1, 0.12, 0.12, 0.12, 0.12]), 'week', '2026-01-01').direction).toBe('same')
    // verglichen werden die gerundeten Prozente aus dem Satz: 10 % gegen 7 % ist weniger, 10 % gegen 8 % nicht
    expect(trendVerdict(pointsOf([0.1, 0.1, 0.1, 0.1, 0.071, 0.071, 0.071, 0.071]), 'week', '2026-01-01').direction).toBe('less')
    expect(trendVerdict(pointsOf([0.1, 0.1, 0.1, 0.1, 0.076, 0.076, 0.076, 0.076]), 'week', '2026-01-01').direction).toBe('same')
    expect(trendVerdict(pointsOf([0.096, 0.096, 0.096, 0.096, 0.126, 0.126, 0.126, 0.126]), 'week', '2026-01-01').direction).toBe('more')
  })

  it('wenige Wochen: kürzere Vergleichszeiträume ab der ersten Bewertung', () => {
    // 12 Wochen, Daten erst in den letzten 5: 2 gegen 2
    const points = pointsOf([null, null, null, null, null, null, null, 0.3, 0.2, 0.2, 0.1, 0.1])
    const v = trendVerdict(points, 'week', points[7]!.from)
    expect(v.window).toBe(2)
    expect(v.recentStart).toBe(10)
    expect(v.previousStart).toBe(8)
    expect(v.direction).toBe('less')
  })

  it('zu wenige Wochen: keine Tendenz, aber ab wann', () => {
    // wie heute: bewertet seit Montag, 9.11., letzte Woche 23.–29.11.
    const points = pointsOf([null, null, null, null, null, null, null, null, null, 0.1, 0.2, 0.1])
    const v = trendVerdict(points, 'week', '2026-11-09')
    expect(v).toMatchObject({ direction: null, window: 0, readyFrom: '2026-11-30' })
    // erste Bewertung mitten in der Woche: ab dem Montag der vierten Woche
    expect(trendVerdict(points, 'week', '2026-11-12').readyFrom).toBe('2026-11-30')
  })

  it('nichts bewertet: keine Tendenz und kein Termin', () => {
    expect(trendVerdict(pointsOf([null, null, null, null]), 'week', null)).toMatchObject({ direction: null, readyFrom: null })
  })

  it('zu wenig Betrag in einem Vergleichszeitraum: keine Tendenz, kein Termin', () => {
    const slots = trendSlots('week', '2026-11-29', 8)
    const spends = [...slots.slice(0, 4).flatMap((s) => week(s.from, 90, 10)), ...week(slots[6]!.from, 3, 2)]
    const v = trendVerdict(trendPoints(spends, slots, '2026-11-29'), 'week', slots[0]!.from)
    expect(v).toMatchObject({ direction: null, window: 4, readyFrom: null })
    expect(v.recentShare).toBeCloseTo(0.4)
  })

  it('Monate: 3 gegen 3, mit wenig Verlauf 1 gegen 1', () => {
    const full = pointsOf([0.2, 0.2, 0.2, 0.2, 0.2, 0.2, 0.2, 0.2, 0.2, 0.1, 0.1, 0.1], 'month')
    expect(trendVerdict(full, 'month', '2025-01-01')).toMatchObject({ direction: 'less', window: 3 })
    const short = pointsOf([null, null, null, null, null, null, null, null, null, 0.1, 0.1, 0.2], 'month')
    expect(trendVerdict(short, 'month', short[9]!.from)).toMatchObject({ direction: 'more', window: 1 })
    const tooShort = pointsOf([null, null, null, null, null, null, null, null, null, null, null, 0.2], 'month')
    expect(trendVerdict(tooShort, 'month', tooShort[11]!.from)).toMatchObject({ direction: null, readyFrom: '2026-12-01' })
  })
})

describe('Ganzer Verlauf', () => {
  it('liefert Rahmen, Punkte und Tendenz zusammen', () => {
    const frame = trendFrame('2026-11-01', '2026-11-30', '2026-11-29', '2026-11-09')
    const r = healthTrend(frame, [...week('2026-11-10', 80, 20), ...week('2026-11-18', 90, 10), ...week('2026-11-25', 85, 15)], '2026-11-29')
    expect(r.unit).toBe('week')
    expect(r.points).toHaveLength(12)
    expect(r.points.filter((p) => p.notPreferredShare !== null)).toHaveLength(3)
    expect(r.points.at(-1)!.running).toBe(true)
    expect(r.verdict.readyFrom).toBe('2026-11-30')
    expect(r.minCents).toBe(TREND_MIN_CENTS)
    expect(r.firstRatedDay).toBe('2026-11-09')
  })
})
