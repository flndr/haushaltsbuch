// Preise der Modelle und Kosten eines Modellaufrufs. Reine Logik ohne Datenbank und ohne Modell;
// genutzt von der Kostenerfassung der App (server/usage.ts) und vom Bewertungswerkzeug
// (server/eval-score.ts). Getestet in pricing.test.ts.

/**
 * USD pro 1 Mio. Tokens (Standardtarif), Quelle: developers.openai.com/api/docs/pricing,
 * abgerufen 2026-11-28. write = Satz für das Schreiben in den Prompt-Cache (30 min).
 * Die Decisions API wird mit den Sätzen ihres Modells gerechnet (gpt-6-luna); einen eigenen
 * Tarif dafür kennt diese Tabelle nicht.
 */
export const PRICES: Record<string, { in: number; cached: number; out: number; write?: number }> = {
  'gpt-6.2-astra': { in: 8, cached: 0.4, out: 40, write: 10 },
  'gpt-6.2-sol': { in: 2, cached: 0.1, out: 10, write: 2.5 },
  'gpt-6.1-terra': { in: 1, cached: 0.05, out: 5, write: 1.25 },
  'gpt-6-luna': { in: 0.1, cached: 0.01, out: 0.5, write: 0.125 },
  'gpt-5.6-sol': { in: 4, cached: 0.4, out: 20 },
  'gpt-5.6-terra': { in: 2, cached: 0.2, out: 12 },
  'gpt-5.6-luna': { in: 0.2, cached: 0.02, out: 1.2 },
  'gpt-5.5': { in: 5, cached: 0.5, out: 30 },
  'gpt-5.4': { in: 2.5, cached: 0.25, out: 15 },
  'gpt-5.4-mini': { in: 0.75, cached: 0.075, out: 4.5 },
  'gpt-5.4-nano': { in: 0.2, cached: 0.02, out: 1.25 },
}

/** Gemeldete Tokens eines Aufrufs (Form wie `LanguageModelUsage` im AI SDK). */
export interface Usage {
  /** alle Eingabe-Tokens, aus dem Cache gelesene und in den Cache geschriebene eingeschlossen */
  inputTokens?: number
  /** alle Ausgabe-Tokens, Denk-Tokens eingeschlossen */
  outputTokens?: number
  inputTokenDetails?: { cacheReadTokens?: number; cacheWriteTokens?: number }
  outputTokenDetails?: { reasoningTokens?: number }
}

type Price = (typeof PRICES)[string]

/** Tokens mal Satz in USD pro 1 Mio. Tokens = Millionstel US-$ (noch nicht gerundet). */
function rawMicroUsd(p: Price, u: Usage): number {
  const input = u.inputTokens ?? 0
  const read = u.inputTokenDetails?.cacheReadTokens ?? 0
  const write = u.inputTokenDetails?.cacheWriteTokens ?? 0
  const plain = Math.max(0, input - read - write)
  return plain * p.in + read * p.cached + write * (p.write ?? p.in) + (u.outputTokens ?? 0) * p.out
}

/**
 * Kosten eines Aufrufs in US-$ nach den gemeldeten Tokens: aus dem Cache gelesene und in den
 * Cache geschriebene Eingabe-Tokens zu ihrem eigenen Satz. NaN bei unbekanntem Modell.
 * (Bewertungswerkzeug; die App rechnet mit `costMicroUsd`.)
 */
export function cost(model: string, u: Usage | null | undefined): number {
  if (!u) return 0
  const p = PRICES[model]
  if (!p) return Number.NaN
  return rawMicroUsd(p, u) / 1e6
}

/**
 * Kosten eines Aufrufs in Millionstel US-$ (ganze Zahl; 13 100 = 0,0131 $). Wie beim Geld in
 * Cent wird nie mit Fließkomma-Dollar gespeichert. null = unbekannt: Das Modell steht nicht in
 * `PRICES` oder der Aufruf hat keine Tokens gemeldet. Nie geschätzt.
 */
export function costMicroUsd(model: string, u: Usage | null | undefined): number | null {
  const p = PRICES[model]
  if (!p || !u || (u.inputTokens === undefined && u.outputTokens === undefined)) return null
  return Math.round(rawMicroUsd(p, u))
}
