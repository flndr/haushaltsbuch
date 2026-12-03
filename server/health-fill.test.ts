// Nachtragen als Auftrag im Hintergrund (health-fill.ts) gegen eine eigene Datenbank im Speicher, mit dem
// Mock bzw. einem eingesetzten Modell: Warteschlange, höchstens drei zugleich, ein Auftrag zur Zeit,
// Fehler je Bon, Kosten, Ablauf nach dem Ende und die beiden Endpunkte.
import { beforeEach, describe, expect, it } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { APICallError, RetryError } from 'ai'
import type { Health, HealthFillStatus } from '../shared/types.ts'
import { modelErrorLog, modelErrorText, rateItems, readFailureText, type ClassifyOptions, type ClassifyRequest, type HealthGuess, type ModelCall } from './ai.ts'
import { FILL_KEEP_MS, FILL_PARALLEL, HealthFill, healthFillRoutes } from './health-fill.ts'
import { missingHealth } from './health.ts'
import { ruleKey } from './logic.ts'
import { openDatabase } from './migrations.ts'

let db: Database

beforeEach(() => {
  db = openDatabase(':memory:')
})

const MOCK: ClassifyOptions = {
  provider: 'mock',
  classifier: 'llm',
  model: 'mock',
  decisionModel: 'mock',
  minConfidence: 0.7,
  healthMinConfidence: 0.7,
}

const cat = (key: string) => (db.prepare('SELECT id FROM categories WHERE key = ?').get(key) as { id: number }).id

/** Bon mit Artikeln ohne Gesundheit und ohne Produktart (wie von vor der Einstufung). */
function receipt(merchant: string, date: string, texts: string[]): { id: number; items: number[] } {
  const id = Number(db.prepare('INSERT INTO receipts (merchant, date) VALUES (?, ?)').run(merchant, date).lastInsertRowid)
  const insert = db.prepare(
    `INSERT INTO items (receipt_id, line_no, raw_text, rule_key, name, price_cents, category_id, kind, category_source)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'item', 'model')`,
  )
  const items = texts.map((t, i) => Number(insert.run(id, i, t, ruleKey(t), t, 100 + i, cat('vorraete-fertiges')).lastInsertRowid))
  return { id, items }
}

const health = (id: number) =>
  db.prepare('SELECT health, suggested_health, product_type, category_id FROM items WHERE id = ?').get(id) as {
    health: Health | null
    suggested_health: Health | null
    product_type: string | null
    category_id: number
  }

/**
 * Modell zum Einsetzen, das erst antwortet, wenn der Test es erlaubt (dann wie der Mock); `asked` sind alle
 * Anfragen in der Reihenfolge des Eingangs, `answerAll` beantwortet alle offenen.
 */
function controlledModel() {
  const asked: Array<{ request: ClassifyRequest; open: boolean; answer: () => void; fail: (err: unknown) => void }> = []
  let maxRunning = 0
  const running = () => asked.filter((a) => a.open).length
  const rate = (request: ClassifyRequest, options: ClassifyOptions, calls: ModelCall[] = []) =>
    new Promise<Array<HealthGuess | null>>((resolve, reject) => {
      const entry = {
        request,
        open: true,
        answer: () => {
          entry.open = false
          resolve(rateItems(request, options, calls))
        },
        fail: (err: unknown) => {
          entry.open = false
          reject(err)
        },
      }
      asked.push(entry)
      maxRunning = Math.max(maxRunning, running())
    })
  const answerAll = () => asked.filter((a) => a.open).forEach((a) => a.answer())
  return { rate, asked, answerAll, running, maxRunning: () => maxRunning }
}

const tick = () => new Promise((r) => setTimeout(r, 0))

/** Beantwortet alles, bis der Auftrag fertig ist. */
async function drain(fill: HealthFill, model: ReturnType<typeof controlledModel>) {
  while (fill.status()?.running) {
    model.answerAll()
    await tick()
  }
}

describe('Gesundheit nachtragen im Hintergrund', () => {
  it('arbeitet alle Bons ab, neueste zuerst, höchstens drei zugleich; Kategorien bleiben', async () => {
    const bons = [
      receipt('Markt A', '2026-11-02', ['BIO BANANEN', 'CHIPS PAPRIKA']),
      receipt('Markt B', '2026-11-20', ['H-MILCH 3,5%']),
      receipt('Markt C', '2026-11-12', ['FRUCHTJOGHURT', 'TOMATEN']),
      receipt('Markt D', '2026-11-25', ['VOLLKORNBROT']),
      receipt('Markt E', '2026-11-01', ['COLA 1,5L']),
    ]
    const model = controlledModel()
    const fill = new HealthFill({ db, options: () => MOCK, rate: model.rate })

    const started = fill.start()!
    expect(started).toMatchObject({ running: true, total: 5, finished: 0, finishedAt: null })
    expect(started.receipts.map((r) => r.merchant)).toEqual(['Markt D', 'Markt B', 'Markt C', 'Markt A', 'Markt E'])
    expect(started.receipts.map((r) => r.state)).toEqual(['running', 'running', 'running', 'waiting', 'waiting'])
    expect(started.receipts[2]).toMatchObject({ receiptId: bons[2]!.id, date: '2026-11-12', items: 2 })
    expect(model.asked).toHaveLength(FILL_PARALLEL)

    // Ein zweiter Start liefert denselben Auftrag und fragt nichts doppelt.
    expect(fill.start()!.startedAt).toBe(started.startedAt)
    expect(model.asked).toHaveLength(3)

    model.asked[1]!.answer()
    await tick()
    const mid = fill.status()!
    expect(mid).toMatchObject({ running: true, finished: 1, rated: 1, uncertain: 0 })
    expect(mid.receipts.map((r) => r.state)).toEqual(['running', 'done', 'running', 'running', 'waiting'])
    expect(mid.receipts[1]).toMatchObject({ rated: 1, uncertain: 0, costMicroUsd: 0, error: null })

    await drain(fill, model)
    await fill.idle()
    expect(model.asked.map((a) => a.request.merchant)).toEqual(['Markt D', 'Markt B', 'Markt C', 'Markt A', 'Markt E'])
    expect(model.maxRunning()).toBe(FILL_PARALLEL)

    const done = fill.status()!
    expect(done).toMatchObject({ running: false, total: 5, finished: 5, failed: 0, rated: 7, uncertain: 1, costMicroUsd: 0, costIncomplete: false })
    expect(done.finishedAt).not.toBeNull()
    expect(done.receipts.every((r) => r.state === 'done')).toBe(true)
    // Unsicheres bleibt offen mit Vorschlag, die Kategorie bleibt, wie sie war.
    expect(health(bons[2]!.items[0]!)).toEqual({
      health: null,
      suggested_health: 'preferred',
      product_type: 'Fruchtjoghurt',
      category_id: cat('vorraete-fertiges'),
    })
    expect(health(bons[0]!.items[1]!)).toMatchObject({ health: 'not_preferred', product_type: 'Chips' })
    expect(missingHealth(db).size).toBe(0)
    expect(fill.start()).toBeNull()
  })

  it('ein Fehler bleibt beim Bon: kurze Meldung, der Bon bleibt offen, die anderen laufen weiter', async () => {
    const ok = receipt('Markt A', '2026-11-10', ['BIO BANANEN'])
    const broken = receipt('Markt B', '2026-11-11', ['CHIPS PAPRIKA'])
    const model = controlledModel()
    const fill = new HealthFill({ db, options: () => MOCK, rate: model.rate })
    fill.start()
    const [b, a] = model.asked
    b!.fail(new APICallError({ message: 'Too Many Requests', url: 'http://127.0.0.1/v1/responses', requestBodyValues: {}, statusCode: 429 }))
    a!.answer()
    await fill.idle()
    const job = fill.status()!
    expect(job).toMatchObject({ running: false, finished: 2, failed: 1, rated: 1 })
    expect(job.receipts.find((r) => r.receiptId === broken.id)).toMatchObject({
      state: 'failed',
      error: 'Zu viele Anfragen oder Guthaben aufgebraucht',
      rated: 0,
    })
    expect(job.receipts.find((r) => r.receiptId === ok.id)).toMatchObject({ state: 'done', error: null })
    expect([...missingHealth(db).keys()]).toEqual([broken.id])

    // Der nächste Start fragt nur noch, was fehlt.
    const again = fill.start()!
    expect(again.receipts.map((r) => r.receiptId)).toEqual([broken.id])
    await drain(fill, model)
    await fill.idle()
    expect(missingHealth(db).size).toBe(0)
  })

  it('fragt beim Abarbeiten neu, was fehlt: inzwischen von Hand Eingestuftes und gelöschte Bons nicht', async () => {
    const first = receipt('Markt A', '2026-11-20', ['BIO BANANEN'])
    const second = receipt('Markt B', '2026-11-19', ['BIO BANANEN'])
    const third = receipt('Markt C', '2026-11-18', ['CHIPS PAPRIKA', 'COLA 1,5L'])
    const handSet = receipt('Markt D', '2026-11-17', ['TOMATEN'])
    const deleted = receipt('Markt E', '2026-11-16', ['COLA 1,5L'])
    const model = controlledModel()
    const fill = new HealthFill({ db, options: () => MOCK, rate: model.rate })
    fill.start()
    expect(fill.status()!.receipts.map((r) => r.state)).toEqual(['running', 'running', 'running', 'waiting', 'waiting'])
    // Während die ersten laufen: der Nutzer stuft eine wartende Position selbst ein und löscht einen Bon.
    db.prepare("UPDATE items SET health = 'preferred', health_source = 'user', product_type = 'Tomaten' WHERE id = ?").run(handSet.items[0]!)
    db.prepare('DELETE FROM items WHERE receipt_id = ?').run(deleted.id)
    db.prepare('DELETE FROM receipts WHERE id = ?').run(deleted.id)
    await drain(fill, model)
    await fill.idle()
    expect(model.asked.map((a) => a.request.merchant)).toEqual(['Markt A', 'Markt B', 'Markt C'])
    expect(fill.status()!.receipts.map((r) => [r.receiptId, r.state, r.items, r.rated])).toEqual([
      [first.id, 'done', 1, 1],
      [second.id, 'done', 1, 1],
      [third.id, 'done', 2, 2],
      [handSet.id, 'done', 0, 0],
      [deleted.id, 'done', 0, 0],
    ])
    expect(health(handSet.items[0]!)).toMatchObject({ health: 'preferred', product_type: 'Tomaten' })
  })

  it('Kosten je Bon und bisher; unbekannter Preis wird gekennzeichnet; Aufrufe hängen am Bon', async () => {
    const a = receipt('Markt A', '2026-11-10', ['BIO BANANEN'])
    const b = receipt('Markt B', '2026-11-09', ['CHIPS PAPRIKA'])
    const options: ClassifyOptions = { ...MOCK, provider: 'openai', model: 'gpt-6-luna' }
    const rate = async (request: ClassifyRequest, _o: ClassifyOptions, calls: ModelCall[] = []) => {
      // luna: 1500 × 0,1 + 120 × 0,5 = 210 Millionstel US-$; ein unbekanntes Modell hat keinen Preis
      calls.push({ kind: 'classify', model: request.merchant === 'Markt A' ? 'gpt-6-luna' : 'lokal', usage: { inputTokens: 1500, outputTokens: 120 }, failed: false })
      return rateItems(request, MOCK)
    }
    const fill = new HealthFill({ db, options: () => options, rate })
    fill.start()
    await fill.idle()
    const job = fill.status()!
    expect(job).toMatchObject({ costMicroUsd: 210, costIncomplete: true })
    expect(job.receipts.map((r) => [r.merchant, r.costMicroUsd])).toEqual([
      ['Markt A', 210],
      ['Markt B', null],
    ])
    expect(db.prepare('SELECT receipt_id, photo_id, model, cost_micro_usd FROM ai_usage ORDER BY id').all()).toEqual([
      { receipt_id: a.id, photo_id: null, model: 'gpt-6-luna', cost_micro_usd: 210 },
      { receipt_id: b.id, photo_id: null, model: 'lokal', cost_micro_usd: null },
    ])
  })

  it('bleibt nach dem Ende eine halbe Stunde abrufbar, auch in der Kurzfassung', async () => {
    receipt('Markt A', '2026-11-10', ['BIO BANANEN'])
    let now = Date.parse('2026-11-29T10:00:00Z')
    const fill = new HealthFill({ db, options: () => MOCK, now: () => now })
    expect(fill.status()).toBeNull()
    fill.start()
    await fill.idle()
    expect(fill.status()).toMatchObject({ startedAt: '2026-11-29T10:00:00.000Z', finishedAt: '2026-11-29T10:00:00.000Z' })
    now += FILL_KEEP_MS
    expect(fill.summary()).toEqual({
      running: false,
      startedAt: '2026-11-29T10:00:00.000Z',
      finishedAt: '2026-11-29T10:00:00.000Z',
      total: 1,
      finished: 1,
      rated: 1,
      uncertain: 0,
      failed: 0,
      costMicroUsd: 0,
      costIncomplete: false,
    })
    now += 1
    expect(fill.status()).toBeNull()
    expect(fill.summary()).toBeNull()
  })

  it('Endpunkte: GET liefert den Zustand, POST startet und antwortet sofort, ohne Fehlendes 400', async () => {
    const r = receipt('Markt A', '2026-11-10', ['BIO BANANEN'])
    const model = controlledModel()
    const fill = new HealthFill({ db, options: () => MOCK, rate: model.rate })
    const routes = healthFillRoutes(fill)
    expect(await (await routes.request('/health/fill')).json()).toEqual({ job: null })

    const res = await routes.request('/health/fill', { method: 'POST' })
    expect(res.status).toBe(200)
    const started = (await res.json()) as HealthFillStatus
    expect(started.job).toMatchObject({ running: true, total: 1, receipts: [{ receiptId: r.id, merchant: 'Markt A', state: 'running' }] })

    model.asked[0]!.answer()
    await fill.idle()
    const status = (await (await routes.request('/health/fill')).json()) as HealthFillStatus
    expect(status.job).toMatchObject({ running: false, finished: 1, receipts: [{ state: 'done', rated: 1 }] })

    const none = await routes.request('/health/fill', { method: 'POST' })
    expect(none.status).toBe(400)
    expect(((await none.json()) as { error: string }).error).toContain('nichts nachzutragen')
  })
})

describe('Meldung zu einem gescheiterten Modellaufruf', () => {
  const apiError = (statusCode?: number) =>
    new APICallError({ message: 'x', url: 'http://127.0.0.1/v1/responses', requestBodyValues: {}, statusCode })

  it('kurz und deutsch, nach HTTP-Status; Wiederholungen zählen mit ihrem letzten Fehler', () => {
    expect(modelErrorText(apiError())).toBe('Modell nicht erreichbar')
    expect(modelErrorText(apiError(401))).toBe('API-Schlüssel abgelehnt')
    expect(modelErrorText(apiError(429))).toBe('Zu viele Anfragen oder Guthaben aufgebraucht')
    expect(modelErrorText(apiError(503))).toBe('Modell gerade gestört')
    expect(modelErrorText(apiError(400))).toBe('Modell lehnt die Anfrage ab (HTTP 400)')
    expect(modelErrorText(new RetryError({ message: 'x', reason: 'maxRetriesExceeded', errors: [apiError(500), apiError(429)] }))).toBe(
      'Zu viele Anfragen oder Guthaben aufgebraucht',
    )
    expect(modelErrorText(new Error('irgendwas'))).toBe('Modell hat nicht geantwortet')
  })

  it('aufgebrauchtes Guthaben (429 mit insufficient_quota) heißt so; beim Lesen mit der Zahl der Versuche', () => {
    const quota = new APICallError({
      message: 'You exceeded your current quota',
      url: 'http://127.0.0.1/v1/responses',
      requestBodyValues: {},
      statusCode: 429,
      responseBody: JSON.stringify({ error: { message: 'You exceeded your current quota', type: 'insufficient_quota', code: 'insufficient_quota' } }),
    })
    expect(modelErrorText(quota)).toBe('Guthaben beim Anbieter aufgebraucht')
    const retried = new RetryError({ message: 'x', reason: 'maxRetriesExceeded', errors: [apiError(429), apiError(429), apiError(503), apiError(429)] })
    expect(readFailureText(retried)).toBe('Zu viele Anfragen oder Guthaben aufgebraucht (4 Versuche)')
    expect(readFailureText(apiError(401))).toBe('API-Schlüssel abgelehnt')
    // kein Fehler des Modellaufrufs: der Text selbst
    expect(readFailureText(new Error('ENOENT: Datei fehlt'))).toBe('ENOENT: Datei fehlt')
    expect(modelErrorLog(retried)).toBe('HTTP 429: x')
    expect(modelErrorLog(new Error('anders'))).toBeNull()
  })
})
