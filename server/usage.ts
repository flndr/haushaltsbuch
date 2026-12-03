// API-Kosten: jeder echte Modellaufruf der App als Zeile in `ai_usage` – Art, Modell, gemeldete
// Tokens und Kosten zum Zeitpunkt des Aufrufs (server/pricing.ts) – und die Summen für Bon-Detail
// und Auswertung. Datenbank als Parameter (Tests mit In-Memory-Datenbank in usage.test.ts).
//
// Erfasst wird nur im Ablauf der App (worker.ts, api.ts), nie in ai.ts selbst: Die
// Bewertungsskripte (scripts/eval-*.ts) rufen extractReceipt, readReceipt und classifyItems direkt
// auf und landen so nie in der Datenbank. Der Mock (AI_PROVIDER=mock) erzeugt keine Zeilen.
//
// Zuordnung zum Bon (zur Abfragezeit): Eine Zeile hängt entweder an einem Foto (Lesen, Nachlesen,
// Einordnen nach dem Lesen – eingeordnet wird je Foto –, Zeilen auf dem Foto suchen) oder, ohne Foto, an einem Bon („Sonstiges
// neu prüfen“). Foto-Zeilen gehören zum Bon des Fotos (photos.receipt_id) und folgen ihm beim
// Anhängen, Trennen und Zusammenführen. Bon-Zeilen zieht `moveReceiptCosts` beim Zusammenführen
// mit; beim Trennen bleiben sie am ursprünglichen Bon. Gelöschte Fotos und Bons lassen die Zeilen
// stehen (Fremdschlüssel SET NULL): Die Kosten sind trotzdem entstanden und zählen in der Summe.
import type { Database } from 'bun:sqlite'
import type { ApiCall, ApiCallKind, ApiCostSummary, ReceiptApiCost } from '../shared/types.ts'
import type { ModelCall, ReceiptReading } from './ai.ts'
import type { Provider } from './config.ts'
import { dayInZone, sqliteUtc } from './logic.ts'
import { costMicroUsd } from './pricing.ts'

/** Woran ein Aufruf hängt: an einem Foto oder (ohne Foto) am ganzen Bon. */
export type CallAnchor = { photoId: number } | { receiptId: number }

/**
 * Speichert Modellaufrufe mit Tokens und Kosten. Im Mock nichts. Ein Foto oder Bon, das es nicht
 * mehr gibt (während des Aufrufs gelöscht), wird nicht verknüpft; die Kosten bleiben trotzdem.
 * Ein Fehler beim Speichern stört den Ablauf nie, er wird nur gemeldet.
 */
export function recordCalls(db: Database, provider: Provider, calls: ModelCall[], anchor: CallAnchor): void {
  if (provider === 'mock' || calls.length === 0) return
  try {
    const insert = db.prepare(
      `INSERT INTO ai_usage (kind, model, photo_id, receipt_id, input_tokens, cache_read_tokens, cache_write_tokens,
         output_tokens, reasoning_tokens, cost_micro_usd, failed)
       VALUES (?, ?, (SELECT id FROM photos WHERE id = ?), (SELECT id FROM receipts WHERE id = ?), ?, ?, ?, ?, ?, ?, ?)`,
    )
    const photoId = 'photoId' in anchor ? anchor.photoId : null
    const receiptId = 'receiptId' in anchor ? anchor.receiptId : null
    db.transaction(() => {
      for (const c of calls) {
        const u = c.usage
        insert.run(
          c.kind,
          c.model,
          photoId,
          receiptId,
          u?.inputTokens ?? null,
          u?.inputTokenDetails?.cacheReadTokens ?? null,
          u?.inputTokenDetails?.cacheWriteTokens ?? null,
          u?.outputTokens ?? null,
          u?.outputTokenDetails?.reasoningTokens ?? null,
          costMicroUsd(c.model, u),
          c.failed ? 1 : 0,
        )
      }
    })()
  } catch (err) {
    console.error('API-Kosten konnten nicht gespeichert werden:', err)
  }
}

/** Die Aufrufe einer Lesung: erste Lesung, Nachlesen und ein gescheitertes Nachlesen (Tokens unbekannt). */
export function readingCalls(reading: Pick<ReceiptReading, 'calls' | 'reread'>): ModelCall[] {
  const calls: ModelCall[] = reading.calls.map((c) => ({ kind: c.role === 'first' ? 'read' : 'reread', model: c.model, usage: c.usage, failed: false }))
  // Gescheitert ist das Nachlesen selbst nur, wenn es keine Antwort gab (sonst steht sie schon in calls).
  if (reading.reread?.error && !reading.calls.some((c) => c.role === 'reread')) {
    calls.push({ kind: 'reread', model: reading.reread.model, usage: null, failed: true })
  }
  return calls
}

/** Zieht die Bon-Zeilen beim Zusammenführen mit (vor dem Löschen des Quell-Bons aufrufen). */
export function moveReceiptCosts(db: Database, fromReceiptId: number, toReceiptId: number): void {
  db.prepare('UPDATE ai_usage SET receipt_id = ? WHERE receipt_id = ?').run(toReceiptId, fromReceiptId)
}

interface UsageRow {
  id: number
  created_at: string
  kind: ApiCallKind
  model: string
  photo_id: number | null
  input_tokens: number | null
  cache_read_tokens: number | null
  cache_write_tokens: number | null
  output_tokens: number | null
  reasoning_tokens: number | null
  cost_micro_usd: number | null
  failed: number
}

const COLUMNS = `id, created_at, kind, model, photo_id, input_tokens, cache_read_tokens, cache_write_tokens,
  output_tokens, reasoning_tokens, cost_micro_usd, failed`

function toCall(r: UsageRow): ApiCall {
  return {
    id: r.id,
    at: sqliteUtc(r.created_at).toISOString(),
    kind: r.kind,
    model: r.model,
    photoId: r.photo_id,
    inputTokens: r.input_tokens,
    cacheReadTokens: r.cache_read_tokens,
    cacheWriteTokens: r.cache_write_tokens,
    outputTokens: r.output_tokens,
    reasoningTokens: r.reasoning_tokens,
    costMicroUsd: r.cost_micro_usd,
    failed: r.failed === 1,
  }
}

/** Alle Aufrufe eines Bons: die seiner Fotos und die am Bon selbst. */
export function receiptApiCost(db: Database, receiptId: number): ReceiptApiCost {
  const rows = db
    .prepare(
      `SELECT ${COLUMNS} FROM ai_usage WHERE photo_id IN (SELECT id FROM photos WHERE receipt_id = ?)
       UNION ALL
       SELECT ${COLUMNS} FROM ai_usage WHERE photo_id IS NULL AND receipt_id = ?
       ORDER BY id`,
    )
    .all(receiptId, receiptId) as UsageRow[]
  const calls = rows.map(toCall)
  const sum = (kinds: ApiCallKind[]) => calls.filter((c) => kinds.includes(c.kind)).reduce((n, c) => n + (c.costMicroUsd ?? 0), 0)
  // Von einem Modell gelesen, aber ohne Aufzeichnung: vor der Kostenerfassung (der Mock kostet nichts).
  const unrecorded = db
    .prepare(
      `SELECT count(*) AS n FROM photos p
       WHERE p.receipt_id = ? AND p.extraction IS NOT NULL AND (p.read_model IS NULL OR p.read_model NOT LIKE 'mock%')
         AND NOT EXISTS (SELECT 1 FROM ai_usage u WHERE u.photo_id = p.id AND u.kind IN ('read', 'reread'))`,
    )
    .get(receiptId) as { n: number }
  return {
    calls,
    totalMicroUsd: sum(['read', 'reread', 'classify', 'decide', 'locate']),
    readMicroUsd: sum(['read']),
    rereadMicroUsd: sum(['reread']),
    classifyMicroUsd: sum(['classify', 'decide']),
    locateMicroUsd: sum(['locate']),
    unknownCount: calls.filter((c) => c.costMicroUsd === null).length,
    unrecordedPhotos: unrecorded.n,
  }
}

/**
 * Summen für die Auswertung. Der Zeitraum gilt für den Tag des Aufrufs in `timeZone` – dann ist
 * das Geld ausgegeben worden. Ø pro Bon: Kosten im Zeitraum, die einem Bon zugeordnet sind, geteilt
 * durch die Zahl dieser Bons (nur Bons mit Aufzeichnung). Für einen Haushalt sind das wenige
 * tausend Zeilen; gerechnet wird in TypeScript.
 */
export function apiCostSummary(db: Database, from: string, to: string, timeZone: string): ApiCostSummary {
  const rows = db
    .prepare(
      `SELECT u.created_at AS createdAt, u.cost_micro_usd AS cost,
         CASE WHEN u.photo_id IS NOT NULL THEN p.receipt_id ELSE u.receipt_id END AS receiptId
       FROM ai_usage u LEFT JOIN photos p ON p.id = u.photo_id`,
    )
    .all() as Array<{ createdAt: string; cost: number | null; receiptId: number | null }>
  let since: string | null = null
  let totalMicroUsd = 0
  let periodMicroUsd = 0
  let periodCalls = 0
  let periodUnknown = 0
  let attributed = 0
  const receipts = new Set<number>()
  for (const r of rows) {
    const day = dayInZone(sqliteUtc(r.createdAt), timeZone)
    if (since === null || day < since) since = day
    totalMicroUsd += r.cost ?? 0
    if (day < from || day > to) continue
    periodCalls++
    periodMicroUsd += r.cost ?? 0
    if (r.cost === null) periodUnknown++
    if (r.receiptId !== null) {
      receipts.add(r.receiptId)
      attributed += r.cost ?? 0
    }
  }
  return {
    from,
    to,
    since,
    totalMicroUsd,
    periodMicroUsd,
    periodCalls,
    periodReceipts: receipts.size,
    perReceiptMicroUsd: receipts.size > 0 ? Math.round(attributed / receipts.size) : null,
    periodUnknown,
  }
}
