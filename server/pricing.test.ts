import { describe, expect, it } from 'bun:test'
import { cost, costMicroUsd } from './pricing.ts'

// Alle Tokenzahlen erfunden.

describe('cost (Bewertungswerkzeug)', () => {
  it('rechnet Cache-Schreiben und Cache-Lesen zum eigenen Satz', () => {
    const usage = { inputTokens: 1_000_000, outputTokens: 100_000, inputTokenDetails: { cacheWriteTokens: 600_000, cacheReadTokens: 100_000 } }
    // 300k normal × 1 + 100k gelesen × 0,05 + 600k geschrieben × 1,25 + 100k Ausgabe × 5
    expect(cost('gpt-6.1-terra', usage)).toBeCloseTo(0.3 + 0.005 + 0.75 + 0.5, 6)
  })
  it('ist ohne Messwerte 0 und bei unbekanntem Modell NaN', () => {
    expect(cost('gpt-6.1-terra', null)).toBe(0)
    expect(cost('unbekannt', { inputTokens: 1 })).toBeNaN()
  })
})

describe('costMicroUsd (Kostenerfassung)', () => {
  it('rechnet in Millionstel US-$, Cache-Lesen und -Schreiben zum eigenen Satz', () => {
    // terra: 2000 normal × 1 + 1000 gelesen × 0,05 + 500 geschrieben × 1,25 + 800 Ausgabe × 5
    const usage = { inputTokens: 3500, outputTokens: 800, inputTokenDetails: { cacheReadTokens: 1000, cacheWriteTokens: 500 } }
    expect(costMicroUsd('gpt-6.1-terra', usage)).toBe(2000 + 50 + 625 + 4000)
  })

  it('zählt Denk-Tokens als Ausgabe (sie stecken schon in outputTokens)', () => {
    const usage = { inputTokens: 1000, outputTokens: 300, outputTokenDetails: { reasoningTokens: 200 } }
    // astra: 1000 × 8 + 300 × 40
    expect(costMicroUsd('gpt-6.2-astra', usage)).toBe(8000 + 12000)
  })

  it('nimmt beim Cache-Schreiben ohne eigenen Satz den Eingabesatz', () => {
    const usage = { inputTokens: 1000, outputTokens: 0, inputTokenDetails: { cacheWriteTokens: 1000 } }
    expect(costMicroUsd('gpt-5.4', usage)).toBe(2500)
  })

  it('rundet auf ganze Millionstel', () => {
    // luna: 1234 × 0,1 + 57 × 0,5 = 123,4 + 28,5
    expect(costMicroUsd('gpt-6-luna', { inputTokens: 1234, outputTokens: 57 })).toBe(152)
  })

  it('stimmt mit cost überein', () => {
    const usage = { inputTokens: 4321, outputTokens: 987, inputTokenDetails: { cacheReadTokens: 321 } }
    expect(costMicroUsd('gpt-6.2-astra', usage)! / 1e6).toBeCloseTo(cost('gpt-6.2-astra', usage), 6)
  })

  it('ist unbekannt (null) bei unbekanntem Modell oder ohne gemeldete Tokens – nie geschätzt', () => {
    expect(costMicroUsd('lokales-modell', { inputTokens: 1000, outputTokens: 100 })).toBeNull()
    expect(costMicroUsd('gpt-6.1-terra', null)).toBeNull()
    expect(costMicroUsd('gpt-6.1-terra', {})).toBeNull()
  })
})
