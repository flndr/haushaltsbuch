import { describe, expect, it } from 'bun:test'
import {
  aggregate,
  alignLines,
  classifyName,
  kindMatches,
  rawTextNoMisread,
  rawTextOk,
  scoreReceipt,
  type ModelLine,
  type RunFile,
  type TruthLine,
  type TruthReceipt,
} from './eval-score.ts'

// Alle Daten erfunden.
const t = (printed: string, priceCents: number, extra: Partial<TruthLine> = {}): TruthLine => ({
  printed,
  priceCents,
  kind: 'item',
  certainty: 'voll',
  ...extra,
})
const m = (rawText: string, price: number, extra: Partial<ModelLine> = {}): ModelLine => ({
  rawText,
  name: rawText,
  price,
  textStatus: 'ok',
  priceStatus: 'ok',
  ...extra,
})

describe('alignLines', () => {
  const truth = [t('TESTAPFEL', 199), t('TESTBROT', 249), t('TESTKAESE', 329)]

  it('ordnet gleiche Zeilen in Reihenfolge zu', () => {
    expect(alignLines([m('TESTAPFEL', 1.99), m('TESTBROT', 2.49), m('TESTKAESE', 3.29)], truth)).toEqual([
      [0, 0],
      [1, 1],
      [2, 2],
    ])
  })

  it('erkennt fehlende und zusätzliche Zeilen', () => {
    const pairs = alignLines([m('TESTAPFEL', 1.99), m('MINERALWASSER', 0.89), m('TESTKAESE', 3.29)], truth)
    expect(pairs).toContainEqual([0, 0])
    expect(pairs).toContainEqual([2, 2])
    expect(pairs).toContainEqual([1, null])
    expect(pairs).toContainEqual([null, 1])
  })

  it('ordnet eine Zeile mit falschem Preis über den Text zu', () => {
    expect(alignLines([m('TESTAPFEL', 1.99), m('TESTBROT', 2.94)], truth.slice(0, 2))).toEqual([
      [0, 0],
      [1, 1],
    ])
  })
})

describe('classifyName', () => {
  const line = t('Tst.Kaes.Gouda', 329, { certainty: 'klar', accept: ['testkase'], ok: ['^tst'] })

  it('erkennt einen richtig aufgelösten Namen', () => {
    expect(classifyName('Testkäse Gouda', 'Tst.Kaes.Gouda', line)).toBe('R')
  })
  it('zählt den Bon-Text als verpasst, wenn das Kürzel eindeutig war', () => {
    expect(classifyName('Tst.Kaes.Gouda', 'Tst.Kaes.Gouda', line)).toBe('V')
  })
  it('zählt den Bon-Text als ehrlich, wenn das Kürzel unklar war', () => {
    expect(classifyName('Tst.Kaes.Gouda', 'Tst.Kaes.Gouda', { ...line, certainty: 'unklar' })).toBe('O')
  })
  it('erkennt einen erfundenen Namen', () => {
    expect(classifyName('Tiefkühlpizza', 'Tst.Kaes.Gouda', line)).toBe('F')
  })
})

describe('Bon-Text', () => {
  it('erlaubt einen Platzhalter für ein nicht gedrucktes Zeichen', () => {
    expect(rawTextOk('Testm?lch 1L', t('Testm▯lch 1L', 99))).toBe(true)
  })
  it('erlaubt Kürzungen, aber keine falsch gelesenen Zeichen', () => {
    expect(rawTextNoMisread('Testmilch', t('Testmilch 1L', 99))).toBe(true)
    expect(rawTextNoMisread('Testmllch 1L', t('Testmilch 1L', 99))).toBe(false)
  })
})

describe('kindMatches', () => {
  it('lässt Leergut aus älteren Referenzen (deposit mit negativem Preis) als deposit_return gelten', () => {
    expect(kindMatches('deposit_return', t('LEERGUT', -75, { kind: 'deposit' }))).toBe(true)
    expect(kindMatches('deposit_return', t('PFAND', 25, { kind: 'deposit' }))).toBe(false)
    expect(kindMatches('discount', t('PFAND', 25, { kind: 'deposit' }))).toBe(false)
  })
})

describe('scoreReceipt', () => {
  const truth: TruthReceipt = {
    key: 'T Testmarkt',
    foto: 'test.jpg',
    merchant: ['testmarkt'],
    date: '2026-01-15',
    total: 777,
    lines: [
      t('TESTAPFEL', 199),
      t('Tst.Kaes.', 329, { certainty: 'klar', accept: ['kase'] }),
      t('Rabatt 10%', -33, { kind: 'discount' }),
      t('TESTSAFT', 282),
    ],
  }
  const run = (lines: ModelLine[], extra: Partial<RunFile['output']> = {}): RunFile => ({
    variant: 'test',
    run: 1,
    key: truth.key,
    model: 'gpt-6.1-terra',
    ms: 1000,
    calls: [{ role: 'first', model: 'gpt-6.1-terra', ms: 1000, usage: { inputTokens: 1000, outputTokens: 100 } }],
    output: { merchant: 'Testmarkt', date: '2026-01-15', dateStatus: 'ok', total: 7.77, lines, ...extra },
  })

  it('bewertet einen fehlerfreien Lauf', () => {
    const s = scoreReceipt(
      truth,
      run([
        m('TESTAPFEL', 1.99, { kind: 'item' }),
        m('Tst.Kaes.', 3.29, { kind: 'item', name: 'Testkäse', nameSource: 'expanded' }),
        m('Rabatt 10%', -0.33, { kind: 'discount' }),
        m('TESTSAFT', 2.82, { kind: 'item' }),
      ]),
    )
    expect(s).toMatchObject({ pricesExact: true, totalOk: true, sumOk: true, merchantOk: true, date: 'richtig', rawMisread: 0, flags: 0 })
    expect(s.names).toEqual({ R: 1, O: 2, V: 0, F: 0 })
    expect(s.kindOk).toBe(4)
    expect(s.cost).toBeCloseTo(0.0015, 6)
  })

  it('zählt verpasste Kürzel, stille Preisfehler und unnötige Markierungen', () => {
    const s = scoreReceipt(
      truth,
      run(
        [
          m('TESTAPFEL', 1.99, { textStatus: 'uncertain' }),
          m('Tst.Kaes.', 3.29),
          m('Rabatt 10%', -0.33),
          m('TESTSAFT', 2.28),
        ],
        { date: '2026-01-16' },
      ),
    )
    expect(s.pricesExact).toBe(false)
    expect(s.names.V).toBe(1)
    expect(s.silentErrors).toBe(1)
    expect(s.flagsUseless).toBe(1)
    expect(s.date).toBe('falsch')
  })

  it('fasst mehrere Bons zusammen', () => {
    const good = scoreReceipt(truth, run([m('TESTAPFEL', 1.99), m('Tst.Kaes.', 3.29), m('Rabatt 10%', -0.33), m('TESTSAFT', 2.82)]))
    const a = aggregate([good, { ...good, pricesExact: false, ms: 3000 }])
    expect(a).toMatchObject({ receipts: 2, pricesExact: 1, msAvg: 2000, msMax: 3000 })
  })
})
