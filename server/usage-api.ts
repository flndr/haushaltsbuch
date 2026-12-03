// Endpunkte der API-Kosten (unter /api, eingebunden am Ende von api.ts). Logik in usage.ts.
import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { ApiCostSummary, ReceiptApiCost } from '../shared/types.ts'
import { config } from './config.ts'
import { db } from './db.ts'
import { dayInZone } from './logic.ts'
import { validDate } from './store.ts'
import { apiCostSummary, receiptApiCost } from './usage.ts'

export const apiCostRoutes = new Hono()

apiCostRoutes.get('/receipts/:id/api-cost', (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) throw new HTTPException(400, { message: 'Ungültige ID' })
  if (!db.prepare('SELECT 1 FROM receipts WHERE id = ?').get(id)) throw new HTTPException(404, { message: 'Bon nicht gefunden' })
  const response: ReceiptApiCost = receiptApiCost(db, id)
  return c.json(response)
})

/** Zeitraum nach Tag des Aufrufs in der Zeitzone des Betriebs; ohne Angabe der laufende Monat wie bei /stats. */
apiCostRoutes.get('/api-cost', (c) => {
  const now = dayInZone(new Date(), config.timeZone)
  const from = validDate(c.req.query('from')) ?? `${now.slice(0, 7)}-01`
  const to = validDate(c.req.query('to')) ?? now
  if (from > to) throw new HTTPException(400, { message: 'Der Zeitraum endet vor seinem Anfang' })
  const response: ApiCostSummary = apiCostSummary(db, from, to, config.timeZone)
  return c.json(response)
})
