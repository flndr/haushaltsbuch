// Gesundheit im Verlauf für den Trend-Graphen der Übersicht (`GET /health/trend`, PLAN.md Abschnitt 15).
// Lädt die Zeilen wie `healthFor` (zentrale Zählregel in counting.ts: Rabatte beim Artikel, Pfand und
// Ausgeschlossenes nie, Duplikate und nicht umgerechnete Fremdwährung nie) und rechnet mit
// shared/health-trend.ts. Offene Gesundheit (das Modell war unsicher: `health` NULL mit Vorschlag) zählt
// wie bei `/health` und `/stats` nicht mit. Datenbank als Parameter (Tests in health-trend.test.ts).
import type { Database } from 'bun:sqlite'
import type { HealthState, HealthTrendResponse } from '../shared/types.ts'
import { healthTrend, trendFrame, type RatedSpend } from '../shared/health-trend.ts'
import { healthState } from '../shared/positions.ts'
import { COUNTED_SQL, EXCLUDED_ITEM_SQL, RECEIPT_DAY, countsAsSpend, healthOfShare, loadLines } from './counting.ts'
import { attribute } from './lines.ts'

/**
 * Erster Tag mit einer bewerteten Position (Bevorzugt oder Nicht bevorzugt, sicher eingestuft – Offenes
 * hat `health` NULL) bis `end`, in einem Bon, der zählt; null = keiner. Entscheidet nur, ob der Verlauf Wochen oder Monate zeigt und ab wann es eine
 * Tendenz gibt.
 */
export function firstRatedDay(db: Database, end: string): string | null {
  const row = db
    .prepare(
      `SELECT min(${RECEIPT_DAY}) AS day FROM items i JOIN receipts r ON r.id = i.receipt_id
       WHERE i.kind = 'item' AND i.overlap = 0 AND i.health IN ('preferred', 'not_preferred')
         AND NOT ${EXCLUDED_ITEM_SQL('i')} AND ${COUNTED_SQL('r')} AND r.excluded = 0 AND ${RECEIPT_DAY} <= ?`,
    )
    .get(end) as { day: string | null } | null
  return row?.day ?? null
}

/** Verlauf des Anteils „nicht bevorzugt“ und Tendenz für den Zeitraum `from`–`to` (ohne `missing`). */
export function healthTrendFor(db: Database, from: string, to: string, today: string): Omit<HealthTrendResponse, 'missing'> {
  const end = to < today ? to : today
  const frame = trendFrame(from, to, today, firstRatedDay(db, end))
  const lines = loadLines(db, `${RECEIPT_DAY} BETWEEN ? AND ? AND ${COUNTED_SQL('r')}`, [frame.slots[0]!.from, frame.slots.at(-1)!.to])
  const stateById = new Map<number, HealthState>(lines.map((l) => [l.id, healthState(l.health, l.suggestedHealth)]))
  const dayOf = new Map(lines.map((l) => [l.receiptId, l.day]))
  const spends: RatedSpend[] = []
  for (const s of attribute(lines).shares) {
    if (!countsAsSpend(s)) continue
    // nur sicher Eingestuftes; offen (`uncertain`), noch nicht eingestuft und Ignoriert zählen nicht
    const health = healthOfShare(s, stateById)
    if (health === 'preferred' || health === 'not_preferred') spends.push({ day: dayOf.get(s.receiptId)!, health, cents: s.cents })
  }
  return healthTrend(frame, spends, today)
}
