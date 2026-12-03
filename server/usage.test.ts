// Kostenerfassung gegen eine In-Memory-Datenbank, mit erfundenen Usage-Objekten (kein Modell).
// Der Ablauf im Worker mit nachgestellter OpenAI-API steht in worker.test.ts.
import { describe, expect, it } from 'bun:test'
import type { Database } from 'bun:sqlite'
import type { ModelCall } from './ai.ts'
import { openDatabase } from './migrations.ts'
import { apiCostSummary, moveReceiptCosts, readingCalls, receiptApiCost, recordCalls } from './usage.ts'

function setup(): Database {
  const db = openDatabase(':memory:')
  db.exec(`
INSERT INTO receipts (id, merchant) VALUES (1, 'Testmarkt'), (2, 'Testbäcker');
INSERT INTO photos (id, batch_id, seq, file, status, receipt_id, position, extraction, read_model) VALUES
  (10, 'b1', 0, 'a.jpg', 'done', 1, 0, '{"lines":[]}', 'gpt-6.1-terra'),
  (11, 'b1', 1, 'b.jpg', 'done', 1, 1, '{"lines":[]}', 'gpt-6.1-terra'),
  (20, 'b2', 0, 'c.jpg', 'done', 2, 0, '{"lines":[]}', 'gpt-6.1-terra'),
  (30, 'b3', 0, 'd.jpg', 'error', NULL, NULL, NULL, NULL);
`)
  return db
}

const call = (kind: ModelCall['kind'], model: string, input: number, output: number, extra: Partial<ModelCall> = {}): ModelCall => ({
  kind,
  model,
  usage: { inputTokens: input, outputTokens: output },
  failed: false,
  ...extra,
})

/** Setzt den Zeitpunkt der zuletzt eingefügten Zeilen (UTC, wie datetime('now')). */
function stamp(db: Database, at: string, ids: number[]) {
  for (const id of ids) db.prepare('UPDATE ai_usage SET created_at = ? WHERE id = ?').run(at, id)
}

const ids = (db: Database) => (db.prepare('SELECT id FROM ai_usage ORDER BY id').all() as Array<{ id: number }>).map((r) => r.id)

describe('recordCalls', () => {
  it('speichert Tokens und Kosten zum Zeitpunkt des Aufrufs', () => {
    const db = setup()
    recordCalls(
      db,
      'openai',
      [
        {
          kind: 'read',
          model: 'gpt-6.1-terra',
          usage: { inputTokens: 3000, outputTokens: 900, inputTokenDetails: { cacheReadTokens: 1000, cacheWriteTokens: 500 }, outputTokenDetails: { reasoningTokens: 300 } },
          failed: false,
        },
      ],
      { photoId: 10 },
    )
    expect(db.prepare('SELECT kind, model, photo_id, receipt_id, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, reasoning_tokens, cost_micro_usd, failed FROM ai_usage').all()).toEqual([
      {
        kind: 'read',
        model: 'gpt-6.1-terra',
        photo_id: 10,
        receipt_id: null,
        input_tokens: 3000,
        cache_read_tokens: 1000,
        cache_write_tokens: 500,
        output_tokens: 900,
        reasoning_tokens: 300,
        // 1500 × 1 + 1000 × 0,05 + 500 × 1,25 + 900 × 5
        cost_micro_usd: 1500 + 50 + 625 + 4500,
        failed: 0,
      },
    ])
  })

  it('schreibt im Mock nichts', () => {
    const db = setup()
    recordCalls(db, 'mock', [call('read', 'mock', 100, 10)], { photoId: 10 })
    expect(db.prepare('SELECT count(*) AS n FROM ai_usage').get()).toEqual({ n: 0 })
  })

  it('speichert unbekannte Preise und gescheiterte Aufrufe ohne Kosten – nichts wird geschätzt', () => {
    const db = setup()
    recordCalls(db, 'openai-compatible', [call('read', 'lokales-modell', 100, 10)], { photoId: 30 })
    recordCalls(db, 'openai', [{ kind: 'decide', model: 'gpt-6-luna', usage: null, failed: true }], { receiptId: 1 })
    expect(db.prepare('SELECT kind, photo_id, receipt_id, input_tokens, cost_micro_usd, failed FROM ai_usage ORDER BY id').all()).toEqual([
      { kind: 'read', photo_id: 30, receipt_id: null, input_tokens: 100, cost_micro_usd: null, failed: 0 },
      { kind: 'decide', photo_id: null, receipt_id: 1, input_tokens: null, cost_micro_usd: null, failed: 1 },
    ])
  })

  it('verknüpft kein inzwischen gelöschtes Foto, behält aber die Kosten', () => {
    const db = setup()
    recordCalls(db, 'openai', [call('classify', 'gpt-6-luna', 1000, 100)], { photoId: 999 })
    expect(db.prepare('SELECT photo_id, cost_micro_usd FROM ai_usage').get()).toEqual({ photo_id: null, cost_micro_usd: 150 })
  })
})

describe('readingCalls', () => {
  const usage = {
    inputTokens: 1,
    outputTokens: 1,
    totalTokens: 2,
    inputTokenDetails: { noCacheTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
    outputTokenDetails: { textTokens: 1, reasoningTokens: 0 },
  }
  it('macht aus erster Lesung und Nachlesen read und reread', () => {
    const calls = readingCalls({
      calls: [
        { role: 'first', model: 'gpt-6.1-terra', usage, extraction: null as never, ms: 1, warnings: [] },
        { role: 'reread', model: 'gpt-6.2-astra', usage, extraction: null as never, ms: 1, warnings: [] },
      ],
      reread: { model: 'gpt-6.2-astra', reasons: ['sum_mismatch'], winner: 'reread', error: null },
    })
    expect(calls.map((c) => [c.kind, c.model, c.failed])).toEqual([
      ['read', 'gpt-6.1-terra', false],
      ['reread', 'gpt-6.2-astra', false],
    ])
  })
  it('zeichnet ein gescheitertes Nachlesen mit unbekannten Tokens auf', () => {
    const calls = readingCalls({
      calls: [{ role: 'first', model: 'gpt-6.1-terra', usage, extraction: null as never, ms: 1, warnings: [] }],
      reread: { model: 'gpt-6.2-astra', reasons: ['price_uncertain'], winner: 'first', error: 'Zeitüberschreitung' },
    })
    expect(calls.at(-1)).toEqual({ kind: 'reread', model: 'gpt-6.2-astra', usage: null, failed: true })
  })
})

describe('receiptApiCost', () => {
  it('summiert Lesen, Nachlesen und Einordnen der Fotos und des Bons', () => {
    const db = setup()
    recordCalls(db, 'openai', [call('read', 'gpt-6.1-terra', 1000, 100), call('reread', 'gpt-6.2-astra', 1000, 100)], { photoId: 10 })
    recordCalls(db, 'openai', [call('classify', 'gpt-6-luna', 1000, 100), call('decide', 'gpt-6-luna', 500, 10)], { photoId: 10 })
    recordCalls(db, 'openai', [call('read', 'gpt-6.1-terra', 2000, 200)], { photoId: 11 })
    recordCalls(db, 'openai', [call('locate', 'gpt-6.1-terra', 7000, 300)], { photoId: 11 })
    recordCalls(db, 'openai', [call('classify', 'gpt-6-luna', 1000, 100), call('classify', 'unbekannt', 1, 1)], { receiptId: 1 })
    recordCalls(db, 'openai', [call('read', 'gpt-6.1-terra', 9999, 999)], { photoId: 20 })
    const cost = receiptApiCost(db, 1)
    expect(cost).toMatchObject({
      // terra 1000 + 500, 2000 + 1000; astra 8000 + 4000
      readMicroUsd: 1500 + 3000,
      rereadMicroUsd: 12_000,
      // luna 100 + 50, decide 50 + 5, Bon: 150
      classifyMicroUsd: 150 + 55 + 150,
      // terra 7000 + 1500
      locateMicroUsd: 8500,
      totalMicroUsd: 4500 + 12_000 + 355 + 8500,
      unknownCount: 1,
      unrecordedPhotos: 0,
    })
    expect(cost.calls.map((c) => [c.kind, c.photoId])).toEqual([
      ['read', 10],
      ['reread', 10],
      ['classify', 10],
      ['decide', 10],
      ['read', 11],
      ['locate', 11],
      ['classify', null],
      ['classify', null],
    ])
    expect(cost.calls[0]!.at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.000Z$/)
  })

  it('zählt Fotos, die vor der Kostenerfassung gelesen wurden; der Mock zählt nicht', () => {
    const db = setup()
    expect(receiptApiCost(db, 1)).toMatchObject({ calls: [], totalMicroUsd: 0, unrecordedPhotos: 2 })
    recordCalls(db, 'openai', [call('read', 'gpt-6.1-terra', 1000, 100)], { photoId: 10 })
    expect(receiptApiCost(db, 1).unrecordedPhotos).toBe(1)
    db.exec("UPDATE photos SET read_model = 'mock' WHERE id = 20")
    expect(receiptApiCost(db, 2).unrecordedPhotos).toBe(0)
  })

  it('folgt den Fotos beim Trennen; Bon-Zeilen ziehen beim Zusammenführen mit', () => {
    const db = setup()
    recordCalls(db, 'openai', [call('read', 'gpt-6.1-terra', 1000, 0)], { photoId: 10 })
    recordCalls(db, 'openai', [call('read', 'gpt-6.1-terra', 2000, 0)], { photoId: 11 })
    recordCalls(db, 'openai', [call('classify', 'gpt-6-luna', 1000, 0)], { receiptId: 1 })
    // Trennen: Foto 11 wird ein eigener Bon 3
    db.exec("INSERT INTO receipts (id) VALUES (3); UPDATE photos SET receipt_id = 3, position = 0 WHERE id = 11")
    expect(receiptApiCost(db, 1).totalMicroUsd).toBe(1000 + 100)
    expect(receiptApiCost(db, 3).totalMicroUsd).toBe(2000)
    // Zusammenführen: Bon 1 an Bon 2 (wie mergeReceipts: Fotos umhängen, Kosten mitnehmen, Quelle löschen)
    db.exec('UPDATE photos SET receipt_id = 2, position = 1 WHERE receipt_id = 1')
    moveReceiptCosts(db, 1, 2)
    db.exec('DELETE FROM receipts WHERE id = 1')
    expect(receiptApiCost(db, 2).totalMicroUsd).toBe(1000 + 100)
    expect(receiptApiCost(db, 2).calls.map((c) => c.kind)).toEqual(['read', 'classify'])
  })

  it('lässt beim Löschen von Bon und Foto die Kostenzeilen stehen (ohne Verknüpfung)', () => {
    const db = setup()
    recordCalls(db, 'openai', [call('read', 'gpt-6.1-terra', 1000, 0)], { photoId: 20 })
    recordCalls(db, 'openai', [call('classify', 'gpt-6-luna', 1000, 0)], { receiptId: 2 })
    db.exec('DELETE FROM receipts WHERE id = 2; DELETE FROM photos WHERE id = 20')
    expect(db.prepare('SELECT photo_id, receipt_id, cost_micro_usd FROM ai_usage ORDER BY id').all()).toEqual([
      { photo_id: null, receipt_id: null, cost_micro_usd: 1000 },
      { photo_id: null, receipt_id: null, cost_micro_usd: 100 },
    ])
    // Eine neue Zeile mit derselben ID erbt keine fremden Kosten.
    db.exec("INSERT INTO receipts (id) VALUES (2); INSERT INTO photos (id, batch_id, seq, file, receipt_id) VALUES (20, 'x', 0, 'x.jpg', 2)")
    expect(receiptApiCost(db, 2).calls).toEqual([])
  })
})

describe('apiCostSummary', () => {
  it('rechnet gesamt, im Zeitraum nach Ortszeit des Aufrufs und Ø pro Bon mit Aufzeichnung', () => {
    const db = setup()
    recordCalls(db, 'openai', [call('read', 'gpt-6.1-terra', 1000, 0)], { photoId: 10 }) // 1000, Bon 1
    recordCalls(db, 'openai', [call('read', 'gpt-6.1-terra', 3000, 0)], { photoId: 20 }) // 3000, Bon 2
    recordCalls(db, 'openai', [call('read', 'gpt-6.1-terra', 500, 0)], { photoId: 30 }) // 500, ohne Bon
    recordCalls(db, 'openai', [call('classify', 'unbekannt', 1, 1)], { receiptId: 1 }) // Preis unbekannt
    recordCalls(db, 'openai', [call('read', 'gpt-6.1-terra', 7000, 0)], { photoId: 11 }) // 7000, Bon 1, im Vormonat
    const [a, b, c, d, e] = ids(db)
    // 30.11. 23:30 UTC ist in Berlin schon der 1.12.
    stamp(db, '2026-11-30 23:30:00', [a!, b!, c!, d!])
    stamp(db, '2026-11-15 10:00:00', [e!])
    const s = apiCostSummary(db, '2026-12-01', '2026-12-31', 'Europe/Berlin')
    expect(s).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
      since: '2026-11-15',
      totalMicroUsd: 1000 + 3000 + 500 + 7000,
      periodMicroUsd: 1000 + 3000 + 500,
      periodCalls: 4,
      periodReceipts: 2,
      perReceiptMicroUsd: 2000,
      periodUnknown: 1,
    })
    expect(apiCostSummary(db, '2026-11-01', '2026-11-30', 'Europe/Berlin')).toMatchObject({ periodMicroUsd: 7000, periodReceipts: 1, perReceiptMicroUsd: 7000 })
    // in UTC gehört der Abend des 30.11. noch zum November
    expect(apiCostSummary(db, '2026-11-01', '2026-11-30', 'UTC')).toMatchObject({ periodMicroUsd: 11_500, periodCalls: 5 })
  })

  it('meldet ohne Aufzeichnung keinen Beginn und keinen Durchschnitt', () => {
    expect(apiCostSummary(setup(), '2026-12-01', '2026-12-31', 'Europe/Berlin')).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
      since: null,
      totalMicroUsd: 0,
      periodMicroUsd: 0,
      periodCalls: 0,
      periodReceipts: 0,
      perReceiptMicroUsd: null,
      periodUnknown: 0,
    })
  })
})
