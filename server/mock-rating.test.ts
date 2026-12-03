// Vorführdaten im Mock (scripts/demo-data.ts): Einordnungstabelle `<DATA_DIR>/mock-einordnung.json` und das
// feste „heute“ (DEMO_TODAY, nur im Mock). Ohne Netz und ohne Modell; die Tabelle liegt nur während dieser Tests
// im Datenordner der Tests (server/test-env.ts), damit die anderen Tests die festen Antworten bekommen.
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { classifyItems, rateItems, type ClassifyOptions, type ClassifyRequest } from './ai.ts'
import { config, demoTodaySetting } from './config.ts'
import type { CategoryRow } from './db.ts'
import { openDatabase } from './migrations.ts'

const MOCK: ClassifyOptions = {
  provider: 'mock',
  classifier: 'llm',
  model: 'mock',
  decisionModel: 'mock',
  minConfidence: 0.7,
  healthMinConfidence: 0.7,
}

const table = path.join(config.dataDir, 'mock-einordnung.json')
const categories = openDatabase(':memory:').prepare('SELECT id, key, name, color, hint, area FROM categories ORDER BY sort').all() as CategoryRow[]
const idOf = (key: string) => categories.find((c) => c.key === key)!.id

function request(texts: string[]): ClassifyRequest {
  return {
    merchant: 'Vorführmarkt',
    merchantType: 'supermarket',
    lines: texts.map((rawText) => ({ rawText, name: rawText, priceCents: 199, kind: 'item' as const })),
    ask: texts.map((_, i) => i),
  }
}

describe('Einordnungstabelle des Mocks', () => {
  beforeAll(() => {
    fs.writeFileSync(
      table,
      JSON.stringify({
        'VORFUEHR GURKE': { category: 'obst-gemuese', confidence: 0.96, health: 'preferred', healthConfidence: 0.9, productType: 'Gurke' },
        'Vorführ Kekse': { category: 'suesses-snacks', confidence: 0.55, health: 'not_preferred', healthConfidence: 0.6, productType: 'Kekse' },
        'VORFUEHR TASCHE': { category: 'sonstiges', productType: null },
        'VORFUEHR NUR ART': { productType: 'Allerlei' },
      }),
    )
  })
  afterAll(() => fs.rmSync(table, { force: true }))

  it('ordnet nach der Tabelle ein (Großschreibung egal), unsicher bleibt Vorschlag, „Sonstiges“ nie automatisch', async () => {
    const texts = ['VORFUEHR GURKE', 'vorführ kekse', 'VORFUEHR TASCHE', 'VORFUEHR NUR ART', 'BIO BANANEN', 'GANZ UNBEKANNT']
    const results = await classifyItems(request(texts), categories, MOCK)
    expect(results.map((r) => [r.categoryId, r.confidence, r.auto, r.health, r.healthConfidence, r.productType])).toEqual([
      [idOf('obst-gemuese'), 0.96, true, 'preferred', 0.9, 'Gurke'],
      [idOf('suesses-snacks'), 0.55, false, 'not_preferred', 0.6, 'Kekse'],
      [idOf('sonstiges'), 0.95, false, null, null, null],
      [null, 0, false, null, null, 'Allerlei'],
      // ohne Eintrag: die festen Antworten wie bisher
      [idOf('obst-gemuese'), 0.97, true, 'preferred', 0.95, 'Bananen'],
      [null, 0, false, null, null, null],
    ])
  })

  it('gilt auch beim Nachtragen der Gesundheit', async () => {
    expect(await rateItems(request(['VORFUEHR GURKE', 'VORFÜHR KEKSE', 'GANZ UNBEKANNT']), MOCK)).toEqual([
      { health: 'preferred', healthConfidence: 0.9, productType: 'Gurke' },
      { health: 'not_preferred', healthConfidence: 0.6, productType: 'Kekse' },
      { health: null, healthConfidence: null, productType: null },
    ])
  })

  it('liest eine geänderte Tabelle neu; ohne Datei gelten die festen Antworten', async () => {
    fs.writeFileSync(table, JSON.stringify({ 'BIO BANANEN': { category: 'vorraete-fertiges', confidence: 0.8 } }))
    // Änderungszeit sicher anders als beim ersten Lesen
    fs.utimesSync(table, new Date(), new Date(Date.now() + 5000))
    const [changed] = await classifyItems(request(['BIO BANANEN']), categories, MOCK)
    expect([changed!.categoryId, changed!.health, changed!.productType]).toEqual([idOf('vorraete-fertiges'), null, null])
    fs.rmSync(table)
    const [fixed] = await classifyItems(request(['BIO BANANEN']), categories, MOCK)
    expect([fixed!.categoryId, fixed!.productType]).toEqual([idOf('obst-gemuese'), 'Bananen'])
  })
})

describe('DEMO_TODAY', () => {
  it('nicht gesetzt oder leer: echtes Datum, ohne Hinweis', () => {
    expect(demoTodaySetting(undefined, 'mock')).toEqual({ value: null, warning: null })
    expect(demoTodaySetting('  ', 'mock')).toEqual({ value: null, warning: null })
    expect(demoTodaySetting(undefined, 'openai')).toEqual({ value: null, warning: null })
  })

  it('gilt nur im Mock', () => {
    expect(demoTodaySetting('2026-11-18', 'mock')).toEqual({ value: '2026-11-18', warning: null })
    expect(demoTodaySetting(' 2026-11-18 ', 'mock')).toEqual({ value: '2026-11-18', warning: null })
    for (const provider of ['openai', 'openai-compatible'] as const) {
      expect(demoTodaySetting('2026-11-18', provider)).toEqual({ value: null, warning: 'DEMO_TODAY gilt nur mit AI_PROVIDER=mock und wird übergangen.' })
    }
  })

  it('ungültiges Datum: echtes Datum mit Hinweis', () => {
    for (const raw of ['2026-11-31', '2026-13-01', '18.11.2026', '2026-11-1', 'heute']) {
      expect(demoTodaySetting(raw, 'mock')).toEqual({ value: null, warning: `DEMO_TODAY="${raw}" ist kein Datum (JJJJ-MM-TT) und wird übergangen.` })
    }
  })

  it('die Tests laufen ohne DEMO_TODAY', () => {
    expect(config.demoToday).toBeNull()
  })
})
