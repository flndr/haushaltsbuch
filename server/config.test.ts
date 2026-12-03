// Einstellungen aus der .env, soweit sie ohne Neustart prüfbar sind (reine Funktionen aus config.ts).
import { describe, expect, it } from 'bun:test'
import { PARALLEL_DEFAULT, PARALLEL_MAX, parallelSetting } from './config.ts'

describe('AI_PARALLEL', () => {
  it('nicht gesetzt oder leer: 3 gleichzeitig, ohne Hinweis', () => {
    expect(PARALLEL_DEFAULT).toBe(3)
    expect(parallelSetting(undefined)).toEqual({ value: 3, warning: null })
    expect(parallelSetting('')).toEqual({ value: 3, warning: null })
    expect(parallelSetting('  ')).toEqual({ value: 3, warning: null })
  })

  it('gilt von 1 bis 8', () => {
    expect(PARALLEL_MAX).toBe(8)
    expect(parallelSetting('1')).toEqual({ value: 1, warning: null })
    expect(parallelSetting(' 5 ')).toEqual({ value: 5, warning: null })
    expect(parallelSetting('8')).toEqual({ value: 8, warning: null })
  })

  it('ungültig: Standard mit Hinweis fürs Log, kein Abbruch', () => {
    for (const raw of ['0', '9', '-2', '2.5', 'drei', '3x']) {
      const { value, warning } = parallelSetting(raw)
      expect({ raw, value }).toEqual({ raw, value: 3 })
      expect(warning).toBe(`AI_PARALLEL="${raw}" ist ungültig (erlaubt ist eine ganze Zahl von 1 bis 8), es gilt 3.`)
    }
  })
})
