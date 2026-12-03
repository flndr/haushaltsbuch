// Endpunkt der Prognosen (forecast-api.ts) gegen eine eigene Datenbank im Speicher mit erfundenen Bons:
// Es zählt dieselbe Regel wie in der Auswertung (Duplikate, Fremdwährung, Ausgeschlossenes, Rabatte, Pfand).
import { beforeEach, describe, expect, it } from 'bun:test'
import type { Database } from 'bun:sqlite'
import type { ForecastResponse, LineKind, LinkScope } from '../shared/types.ts'
import { statsFor } from './counting.ts'
import { forecastFor, forecastLines, forecastRoutes } from './forecast-api.ts'
import { excludeItem } from './items.ts'
import { ruleKey } from './logic.ts'
import { openDatabase } from './migrations.ts'

let db: Database

beforeEach(() => {
  db = openDatabase(':memory:')
})

const cat = (key: string) => (db.prepare('SELECT id FROM categories WHERE key = ?').get(key) as { id: number }).id

function receipt(merchant: string, date: string, extra: { duplicateOf?: number; currency?: string } = {}): number {
  return Number(
    db
      .prepare('INSERT INTO receipts (merchant, date, duplicate_of, currency) VALUES (?, ?, ?, ?)')
      .run(merchant, date, extra.duplicateOf ?? null, extra.currency ?? null).lastInsertRowid,
  )
}

interface LineInput {
  text: string
  cents: number
  kind?: LineKind
  category?: string
  parent?: number
  scope?: LinkScope
  productType?: string
  quantity?: number
}

function lines(receiptId: number, input: LineInput[]): number[] {
  const insert = db.prepare(
    `INSERT INTO items (receipt_id, line_no, raw_text, rule_key, name, price_cents, quantity, category_id, kind, parent_id, link_scope, link_source,
       category_source, product_type)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  const ids: number[] = []
  input.forEach((l, i) => {
    const scope = l.scope ?? (l.parent !== undefined ? 'item' : null)
    const categoryId = l.category ? cat(l.category) : null
    ids.push(
      Number(
        insert.run(
          receiptId,
          i,
          l.text,
          ruleKey(l.text),
          l.text,
          l.cents,
          l.quantity ?? null,
          categoryId,
          l.kind ?? 'item',
          l.parent === undefined ? null : ids[l.parent]!,
          scope,
          scope ? 'user' : null,
          categoryId === null ? null : 'model',
          l.productType ?? null,
        ).lastInsertRowid,
      ),
    )
  })
  return ids
}

/** Wocheneinkauf: Milch unter zwei verschiedenen Bon-Texten, Rabatt, Pfand, Leergut, Coupon. */
function weeklyShop(date: string, merchant = 'Markt A'): number[] {
  const id = receipt(merchant, date)
  return lines(id, [
    { text: merchant === 'Markt A' ? 'BIO H MILCH 1L' : 'H-VOLLMILCH 3,5%', cents: 230, quantity: 2, category: 'milch-eier', productType: 'H-Milch' },
    { text: 'HAEHNCHENBRUST', cents: 998, category: 'fleisch-fisch', productType: 'Hähnchenbrust' },
    { text: 'Rabatt 20%', cents: -200, kind: 'discount', parent: 1 },
    { text: 'MINERALWASSER 6X1,5L', cents: 294, category: 'getraenke', productType: 'Mineralwasser' },
    { text: 'Pfand', cents: 150, kind: 'deposit', parent: 3 },
    { text: 'Leergut', cents: -75, kind: 'deposit_return' },
    { text: 'Coupon', cents: -50, kind: 'discount', scope: 'receipt' },
  ])
}

const NOV = ['2026-11-01', '2026-11-30'] as const

describe('forecastFor', () => {
  it('rechnet „bisher“ wie die Auswertung: Rabatte beim Artikel, Pfand nie, ohne Duplikate, Fremdwährung und Ausgeschlossenes', () => {
    for (const d of ['2026-10-03', '2026-10-10', '2026-10-17', '2026-10-24', '2026-10-31', '2026-11-07', '2026-11-14']) weeklyShop(d)
    const fuel = receipt('Tankstelle', '2026-11-12')
    lines(fuel, [{ text: 'DIESEL', cents: 7500, category: 'tanken-auto', productType: 'Diesel' }])
    const dup = receipt('Markt A', '2026-11-14', { duplicateOf: fuel })
    lines(dup, [{ text: 'BIO H MILCH 1L', cents: 999, category: 'milch-eier', productType: 'H-Milch' }])
    const czk = receipt('Obchod', '2026-11-13', { currency: 'CZK' })
    lines(czk, [{ text: 'PIVO', cents: 4500, category: 'getraenke' }])
    const private_ = receipt('Kiosk', '2026-11-15')
    const [smokes] = lines(private_, [
      { text: 'ZIGARETTEN', cents: 900, category: 'tabak', productType: 'Zigaretten' },
      { text: 'BROETCHEN', cents: 120, category: 'backwaren', productType: 'Brötchen' },
    ])
    excludeItem(db, smokes!)
    const whole = receipt('Markt B', '2026-11-16')
    lines(whole, [{ text: 'H-VOLLMILCH 3,5%', cents: 115, category: 'milch-eier', productType: 'H-Milch' }])
    db.prepare('UPDATE receipts SET excluded = 1 WHERE id = ?').run(whole)

    const today = '2026-11-20'
    const f = forecastFor(db, today)
    const stats = statsFor(db, NOV[0], NOV[1], today)
    expect(f.month.spentCents).toBe(stats.totalCents)
    expect(f.month.spentCents).toBe(2 * (230 + 998 - 200 + 294 - 50) + 7500 + 120)
    expect(f.month.byCategory.reduce((n, c) => n + c.spentCents, 0)).toBe(stats.totalCents)

    // Milch: gleiche Produktart unter zwei Bon-Texten, nur gezählte Käufe; der ganz ausgeschlossene Bon fehlt.
    const milk = f.restock.find((i) => i.key === 'pt:h-milch')!
    expect(milk.purchaseCount).toBe(7)
    expect(milk.lastDate).toBe('2026-11-14')
    expect(milk.typicalUnits).toBe(2)
    expect(milk.unitCents).toBe(Math.round((230 - Math.round(50 * 230 / (230 + 798 + 294))) / 2))
    // Ausgeschlossene Zigaretten sind weder Kauf noch wiederkehrende Ausgabe
    expect(f.restock.some((i) => i.key === 'pt:zigaretten') || f.recurring.some((i) => i.key === 'pt:zigaretten')).toBe(false)
    // Tanken ist nie auf der Nachkaufliste
    expect(f.restock.some((i) => i.key === 'pt:diesel')).toBe(false)
  })

  it('lädt ein Jahr zurück und nichts nach heute; Kategorie mit Schlüssel und Bereich', () => {
    lines(receipt('Markt A', '2025-11-01'), [{ text: 'ALT', cents: 100, category: 'backwaren' }])
    lines(receipt('Markt A', '2026-11-10'), [{ text: 'BROT', cents: 250, category: 'backwaren', productType: 'Brot' }])
    lines(receipt('Markt A', '2026-11-25'), [{ text: 'SPAETER', cents: 300, category: 'backwaren' }])
    const got = forecastLines(db, '2025-11-20', '2026-11-20')
    expect(got.map((l) => l.ruleKey)).toEqual(['BROT'])
    expect(got[0]).toMatchObject({ categoryKey: 'backwaren', area: 'food', productType: 'Brot', units: 1, excluded: false })
    const f = forecastFor(db, '2026-11-20')
    expect(f.items).toBe(1)
    expect(f.itemsWithoutProductType).toBe(0)
    expect(f.month.status).toBe('none')
    expect(f.month.reason).toBe('few_days')
  })
})

describe('GET /forecast', () => {
  it('nimmt „heute“ aus der Zeitzone des Betriebs, sonst aus der Adresse', async () => {
    lines(receipt('Markt A', '2026-11-10'), [{ text: 'BROT', cents: 250, category: 'backwaren' }])
    const routes = forecastRoutes(db, () => '2026-11-20')
    const plain = (await (await routes.request('/forecast')).json()) as ForecastResponse
    expect(plain.today).toBe('2026-11-20')
    expect(plain.month.spentCents).toBe(250)
    const asked = (await (await routes.request('/forecast?today=2026-11-05')).json()) as ForecastResponse
    expect(asked.today).toBe('2026-11-05')
    expect(asked.month.spentCents).toBe(0)
    expect((await routes.request('/forecast?today=2026-13-01')).status).toBe(400)
  })
})
