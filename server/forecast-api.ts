// Endpunkt der Prognosen (PLAN.md Abschnitt 16): GET /forecast?today. Die Logik steht rein in
// shared/forecast.ts; hier werden nur die Zeilen nach der zentralen Zählregel geladen (`listItemRows`,
// server/items.ts → counting.ts): ohne Duplikate, ohne nicht umgerechnete Fremdwährung, Rabatte beim
// Artikel, Pfand nicht im Betrag, Ausgeschlossenes gekennzeichnet. Bekommt Datenbank und „heute“ als
// Parameter (eingebunden am Ende von api.ts; Tests in forecast-api.test.ts mit eigener Datenbank).
import type { Database } from 'bun:sqlite'
import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { dayNum, forecast, isoOf, type ForecastLine } from '../shared/forecast.ts'
import { isIsoDate } from '../shared/positions.ts'
import type { CategoryArea, ForecastResponse } from '../shared/types.ts'
import { listItemRows } from './items.ts'
import { units } from './lines.ts'

/** So weit zurück werden Käufe geladen (Nachkaufprognose; die Hochrechnung nimmt davon ein halbes Jahr). */
export const FORECAST_HISTORY_DAYS = 365

/** Gezählte Positionen von `from` bis `to`, ergänzt um Schlüssel und Bereich der Kategorie. */
export function forecastLines(db: Database, from: string, to: string): ForecastLine[] {
  const rows = db.prepare('SELECT id, key, area FROM categories').all() as Array<{ id: number; key: string | null; area: CategoryArea }>
  const categories = new Map(rows.map((c) => [c.id, c]))
  return listItemRows(db, from, to).map((r) => {
    const c = r.categoryId === null ? undefined : categories.get(r.categoryId)
    return {
      itemId: r.id,
      date: r.date,
      kind: r.kind,
      merchant: r.merchant,
      ruleKey: r.ruleKey,
      productType: r.productType,
      name: r.name,
      categoryId: r.categoryId,
      categoryKey: c?.key ?? null,
      area: c?.area === 'food' || c?.area === 'other' ? c.area : null,
      units: units(r.quantity),
      paidCents: r.paidCents,
      excluded: r.excluded !== null,
    }
  })
}

/** Alle Prognosen für `today` aus den gezählten Positionen der letzten 365 Tage. */
export function forecastFor(db: Database, today: string): ForecastResponse {
  return forecast(forecastLines(db, isoOf(dayNum(today) - FORECAST_HISTORY_DAYS), today), today)
}

/** Routen unter /api; `today` liefert „heute“ in der Zeitzone des Betriebs. */
export function forecastRoutes(db: Database, today: () => string): Hono {
  const routes = new Hono()
  routes.get('/forecast', (c) => {
    const asked = c.req.query('today')
    if (asked !== undefined && !isIsoDate(asked)) throw new HTTPException(400, { message: 'Ungültiges Datum (erwartet JJJJ-MM-TT)' })
    return c.json(forecastFor(db, asked ?? today()))
  })
  return routes
}
