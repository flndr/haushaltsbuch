// Gesundheit und Produktart nachtragen als Auftrag im Hintergrund (PLAN.md Abschnitt 15): `POST /health/fill`
// startet ihn und antwortet sofort, `GET /health/fill` liefert den Zustand je Bon. So sieht die Oberfläche,
// welche Bons warten, welcher läuft und welche fertig sind, auch nach dem Verlassen der Seite.
//
// - Ein Auftrag zur Zeit; läuft einer, startet `POST` keinen zweiten, sondern liefert ihn.
// - Höchstens drei Bons gleichzeitig beim Modell; je Bon dieselbe Logik wie vorher (`ratingRequest`,
//   `rateItems`, `applyRatings`, `recordCalls`). Die fehlenden Artikel eines Bons werden erst kurz vor
//   seinem Aufruf neu bestimmt: Was der Nutzer inzwischen selbst eingestuft oder gelöscht hat, wird nicht
//   mehr gefragt.
// - Der Zustand liegt nur im Speicher. Nach einem Neustart ist er weg; dann gilt einfach wieder, was fehlt
//   (`missingHealth`). Ein beendeter Auftrag bleibt `FILL_KEEP_MS` lang abrufbar.
// Datenbank und Optionen als Parameter (Tests in health-fill.test.ts mit Datenbank im Speicher und Mock).
import type { Database } from 'bun:sqlite'
import { Hono } from 'hono'
import type { HealthFillJob, HealthFillReceipt, HealthFillStatus, HealthFillSummary } from '../shared/types.ts'
import { modelErrorText, rateItems, type ClassifyOptions, type ClassifyRequest, type HealthGuess, type ModelCall } from './ai.ts'
import { applyRatings, missingHealth, ratingRequest } from './health.ts'
import { costMicroUsd } from './pricing.ts'
import { recordCalls } from './usage.ts'

/** So viele Bons gleichzeitig beim Modell. */
export const FILL_PARALLEL = 3
/** So lange bleibt ein beendeter Auftrag abrufbar (30 Minuten). */
export const FILL_KEEP_MS = 30 * 60_000

export interface HealthFillDeps {
  db: Database
  /** Modell und Schwelle; gelesen beim Start eines Auftrags */
  options: () => ClassifyOptions
  /** Nur für Tests: statt `rateItems` (Verzögern, Scheitern) */
  rate?: (request: ClassifyRequest, options: ClassifyOptions, calls: ModelCall[]) => Promise<Array<HealthGuess | null>>
  /** Nur für Tests: Uhr in Millisekunden */
  now?: () => number
}

interface Job {
  startedAt: number
  finishedAt: number | null
  receipts: HealthFillReceipt[]
  /** erfüllt, wenn alle Bons abgearbeitet sind */
  done: Promise<void>
}

/** Kosten eines Bons: Summe der Aufrufe, null sobald einer keinen bekannten Preis hat; 0 ohne Aufruf. */
function callsCost(calls: ModelCall[]): number | null {
  let sum = 0
  for (const c of calls) {
    const cost = costMicroUsd(c.model, c.usage)
    if (cost === null) return null
    sum += cost
  }
  return sum
}

export class HealthFill {
  private job: Job | null = null
  private readonly now: () => number

  constructor(private readonly deps: HealthFillDeps) {
    this.now = deps.now ?? Date.now
  }

  /** Startet das Nachtragen; läuft schon eins, wird es geliefert. null = es fehlt nichts. */
  start(): HealthFillJob | null {
    if (this.job && this.job.finishedAt === null) return this.view(this.job)
    const { db } = this.deps
    const missing = missingHealth(db)
    if (missing.size === 0) return null
    const ids = [...missing.keys()]
    // Neueste Bons zuerst: Die Seiten zeigen standardmäßig den laufenden Monat.
    const rows = db
      .prepare(
        `SELECT id, merchant, date FROM receipts WHERE id IN (${ids.map(() => '?').join(',')})
         ORDER BY coalesce(date, date(created_at)) DESC, id DESC`,
      )
      .all(...ids) as Array<{ id: number; merchant: string | null; date: string | null }>
    const receipts: HealthFillReceipt[] = rows.map((r) => ({
      receiptId: r.id,
      merchant: r.merchant,
      date: r.date,
      state: 'waiting',
      items: missing.get(r.id)!.length,
      rated: 0,
      uncertain: 0,
      costMicroUsd: null,
      error: null,
    }))
    const job: Job = { startedAt: this.now(), finishedAt: null, receipts, done: Promise.resolve() }
    job.done = this.run(job, this.deps.options()).catch((err) => {
      // Sollte nie passieren (jeder Bon fängt seine Fehler selbst); der Auftrag gilt trotzdem als beendet.
      console.error('Gesundheit nachtragen abgebrochen:', err)
      for (const r of job.receipts) {
        if (r.state === 'waiting' || r.state === 'running') Object.assign(r, { state: 'failed', error: 'Abgebrochen' })
      }
      job.finishedAt = this.now()
    })
    this.job = job
    return this.view(job)
  }

  /** Zustand des laufenden oder zuletzt beendeten Auftrags; null nach `FILL_KEEP_MS`. */
  status(): HealthFillJob | null {
    const job = this.current()
    return job && this.view(job)
  }

  /** Fortschritt ohne die Liste der Bons (Warteschlange). */
  summary(): HealthFillSummary | null {
    const job = this.current()
    if (!job) return null
    const { receipts: _, ...summary } = this.view(job)
    return summary
  }

  /** Wartet, bis der laufende Auftrag fertig ist (Tests). */
  async idle(): Promise<void> {
    await this.job?.done
  }

  private current(): Job | null {
    const job = this.job
    if (job && job.finishedAt !== null && this.now() - job.finishedAt > FILL_KEEP_MS) this.job = null
    return this.job
  }

  private async run(job: Job, options: ClassifyOptions): Promise<void> {
    let next = 0
    const worker = async () => {
      while (next < job.receipts.length) await this.fillOne(job.receipts[next++]!, options)
    }
    await Promise.all(Array.from({ length: Math.min(FILL_PARALLEL, job.receipts.length) }, worker))
    job.finishedAt = this.now()
  }

  /** Ein Bon: wie bisher je Bon ein Aufruf; ein Fehler bleibt bei diesem Bon. */
  private async fillOne(r: HealthFillReceipt, options: ClassifyOptions): Promise<void> {
    const { db } = this.deps
    r.state = 'running'
    const calls: ModelCall[] = []
    try {
      const ids = missingHealth(db, r.receiptId).get(r.receiptId) ?? []
      r.items = ids.length
      if (ids.length > 0) {
        const request = ratingRequest(db, r.receiptId, ids)
        const guesses = await (this.deps.rate ?? rateItems)(request, options, calls)
        const applied = applyRatings(db, ids, guesses, options.healthMinConfidence)
        r.rated = applied.rated
        r.uncertain = applied.uncertain
      }
      r.state = 'done'
    } catch (err) {
      console.error(`Gesundheit nachtragen, Bon ${r.receiptId}:`, err)
      r.state = 'failed'
      r.error = modelErrorText(err)
    }
    r.costMicroUsd = callsCost(calls)
    // Die Aufrufe hängen am Bon (ai_usage, wie „Sonstiges neu prüfen“).
    recordCalls(db, options.provider, calls, { receiptId: r.receiptId })
  }

  private view(job: Job): HealthFillJob {
    const finished = job.receipts.filter((r) => r.state === 'done' || r.state === 'failed')
    const done = finished.filter((r) => r.state === 'done')
    return {
      running: job.finishedAt === null,
      startedAt: new Date(job.startedAt).toISOString(),
      finishedAt: job.finishedAt === null ? null : new Date(job.finishedAt).toISOString(),
      total: job.receipts.length,
      finished: finished.length,
      rated: done.reduce((n, r) => n + r.rated, 0),
      uncertain: done.reduce((n, r) => n + r.uncertain, 0),
      failed: finished.length - done.length,
      costMicroUsd: finished.reduce((n, r) => n + (r.costMicroUsd ?? 0), 0),
      costIncomplete: finished.some((r) => r.costMicroUsd === null),
      receipts: job.receipts.map((r) => ({ ...r })),
    }
  }
}

/** `POST /health/fill` und `GET /health/fill` (eingebunden am Ende von api.ts). */
export function healthFillRoutes(fill: HealthFill): Hono {
  const routes = new Hono()
  routes.get('/health/fill', (c) => c.json<HealthFillStatus>({ job: fill.status() }))
  routes.post('/health/fill', (c) => {
    const job = fill.start()
    if (!job) return c.json({ error: 'Es gibt nichts nachzutragen: Alle Bons haben Gesundheit und Produktart.' }, 400)
    return c.json<HealthFillStatus>({ job })
  })
  return routes
}
