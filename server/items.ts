// Abfragen der Positionen-Seite und der Detailseite einer Position (docs/PLAN.md Abschnitt 10).
// Bekommt die Datenbank als Parameter, damit die Tests mit einer eigenen Datenbank laufen
// (items.test.ts). Zeilen und Zählregel kommen aus counting.ts: Rabatte zählen bei ihrem Artikel,
// Bon-Rabatte anteilig, Pfand und Leergut sind keine Ausgabe, Ausgeschlossenes ist gekennzeichnet.
import type { Database } from 'bun:sqlite'
import type {
  AttachedLine,
  CategorySource,
  Health,
  HealthSource,
  ItemDetail,
  ItemRow,
  PriceStatus,
  SameTextPurchase,
  SameTextSummary,
  TextStatus,
} from '../shared/types.ts'
import {
  COUNTED_SQL,
  EXCLUDED_ITEM_SQL,
  RECEIPT_DAY,
  excludedCategoryIds,
  exclusionOf,
  linesOfReceipts,
  loadLines,
  type LineRow,
} from './counting.ts'
import { allocate, attribute, isStorno, units } from './lines.ts'
import { relinkReceipt } from './relink.ts'

interface Built {
  rows: ItemRow[]
  /** zugerechnete Rabatt- und Pfandzeilen je Artikel */
  attached: Map<number, AttachedLine[]>
}

/**
 * Macht aus den Zeilen ganzer Bons die Zeilen der Positionen-Seite. Beträge und Ausschließen kommen
 * aus `attribute`, damit die Summe aller zählenden Zeilen genau die Ausgaben der Auswertung ist und
 * die Summe der ausgeschlossenen genau „Ausgeschlossen“ dort.
 */
function buildRows(lines: LineRow[]): Built {
  const rows: ItemRow[] = []
  const attached = new Map<number, AttachedLine[]>()
  const byReceipt = new Map<number, LineRow[]>()
  for (const l of lines) {
    const list = byReceipt.get(l.receiptId)
    if (list) list.push(l)
    else byReceipt.set(l.receiptId, [l])
  }
  for (const rl of byReceipt.values()) {
    const items = rl.filter((l) => l.kind === 'item')
    const itemIds = new Set(items.map((l) => l.id))
    const byId = new Map(rl.map((l) => [l.id, l]))
    const { shares, fullyExcluded } = attribute(rl)
    const fully = fullyExcluded.has(rl[0]!.receiptId)
    const net = new Map<number, number>()
    for (const s of shares) if (s.itemId !== null) net.set(s.itemId, s.cents)
    // Bon-Rabatte bleiben ein eigener Posten, wenn es keinen Artikel mit positivem Betrag gibt.
    const receiptDiscountKept = shares.some((s) => s.bucket === 'receipt_discount')
    const attach = (itemId: number, line: AttachedLine) => {
      const list = attached.get(itemId)
      if (list) list.push(line)
      else attached.set(itemId, [line])
    }

    const own = new Map<number, number>()
    const cancelled = new Set<number>()
    const deposit = new Map<number, number>()
    const receiptDiscounts: LineRow[] = []
    for (const l of rl) {
      if (l.kind === 'discount' && l.linkScope === 'item' && l.parentId !== null && itemIds.has(l.parentId)) {
        own.set(l.parentId, (own.get(l.parentId) ?? 0) + l.priceCents)
        if (isStorno(l.priceCents, byId.get(l.parentId)!.priceCents)) cancelled.add(l.parentId)
        attach(l.parentId, { id: l.id, kind: l.kind, rawText: l.rawText, priceCents: l.priceCents, appliedCents: l.priceCents, scope: 'item' })
      } else if (l.kind === 'discount' && l.linkScope === 'receipt' && !receiptDiscountKept) {
        receiptDiscounts.push(l)
      } else if (l.kind === 'deposit' && l.parentId !== null && itemIds.has(l.parentId)) {
        deposit.set(l.parentId, (deposit.get(l.parentId) ?? 0) + l.priceCents)
        attach(l.parentId, { id: l.id, kind: l.kind, rawText: l.rawText, priceCents: l.priceCents, appliedCents: 0, scope: 'item' })
      }
    }

    for (const l of rl) {
      const base = {
        id: l.id,
        receiptId: l.receiptId,
        date: l.day,
        dateFromUpload: !l.hasDate,
        merchant: l.merchant,
        name: l.name || l.rawText,
        rawText: l.rawText,
        ruleKey: l.ruleKey,
        quantity: l.quantity,
        readStatus: l.readStatus,
        nameSource: l.nameSource,
        excluded: exclusionOf(l, fully),
      }
      if (l.kind === 'item') {
        const paid = net.get(l.id) ?? l.priceCents
        // Anteil an Bon-Rabatten: was nach den eigenen Rabatten noch abgezogen wurde.
        const share = paid - l.priceCents - (own.get(l.id) ?? 0)
        if (share !== 0 && receiptDiscounts.length > 0) {
          const parts = allocate(share, receiptDiscounts.map((d) => -d.priceCents))
          receiptDiscounts.forEach((d, k) => {
            if (parts[k] !== 0) {
              attach(l.id, { id: d.id, kind: d.kind, rawText: d.rawText, priceCents: d.priceCents, appliedCents: parts[k]!, scope: 'receipt' })
            }
          })
        }
        rows.push({
          ...base,
          kind: 'item',
          priceCents: l.priceCents,
          discountCents: paid - l.priceCents,
          paidCents: paid,
          cancelled: cancelled.has(l.id),
          depositCents: deposit.get(l.id) ?? 0,
          categoryId: l.categoryId,
          suggestedCategoryId: l.categoryId === null ? l.suggestedCategoryId : null,
          confidence: l.confidence,
          health: l.health,
          suggestedHealth: l.health === null ? l.suggestedHealth : null,
          healthConfidence: l.healthConfidence,
          productType: l.productType,
        })
      } else if (l.kind === 'discount') {
        const absorbed =
          (l.linkScope === 'item' && l.parentId !== null && itemIds.has(l.parentId)) || (l.linkScope === 'receipt' && !receiptDiscountKept)
        if (!absorbed) {
          rows.push({
            ...base,
            kind: 'discount',
            priceCents: l.priceCents,
            discountCents: 0,
            paidCents: l.priceCents,
            cancelled: false,
            depositCents: 0,
            categoryId: null,
            suggestedCategoryId: null,
            confidence: null,
            health: null,
            suggestedHealth: null,
            healthConfidence: null,
            productType: null,
          })
        }
      }
    }
  }
  return { rows, attached }
}

/**
 * Alle Positionen der Bons im Zeitraum (Kaufdatum, ohne Datum der Tag des Uploads). Wie in der
 * Auswertung ohne Duplikate und ohne noch nicht umgerechnete Fremdwährung. Ausgeschlossenes ist
 * dabei und mit `excluded` gekennzeichnet; die Positionen-Seite zeigt es nur mit dem Filter.
 */
export function listItemRows(db: Database, from: string, to: string): ItemRow[] {
  return buildRows(loadLines(db, `${RECEIPT_DAY} BETWEEN ? AND ? AND ${COUNTED_SQL('r')}`, [from, to])).rows
}

function rowsOfReceipts(db: Database, receiptIds: number[]): Built {
  return buildRows(linesOfReceipts(db, receiptIds))
}

const unitCents = (r: ItemRow) => Math.round(r.paidCents / units(r.quantity))

function newestFirst(a: ItemRow, b: ItemRow): number {
  return b.date.localeCompare(a.date) || b.receiptId - a.receiptId || b.id - a.id
}

export type ItemDetailData = Omit<ItemDetail, 'photo'> & { photoId: number | null }

/**
 * Detailseite einer Position: Bon-Zeile mit zugerechneten Rabatten und Pfand, Bon, gemerkte Regel,
 * andere Käufe mit demselben Bon-Text und die Zeilen des Bons zum Blättern. null, wenn es die
 * Position nicht gibt oder sie keine eigene Zeile der Positionen-Seite ist (zugeordneter Rabatt,
 * Pfand, Leergut, Überlappung).
 */
export function getItemDetail(db: Database, id: number): ItemDetailData | null {
  const meta = db
    .prepare(
      `SELECT i.receipt_id AS receiptId, i.photo_id AS photoId, i.note, i.category_source AS categorySource,
         i.health_source AS healthSource, i.text_status AS textStatus, i.price_status AS priceStatus, i.rule_key AS ruleKey,
         r.merchant, r.date, r.time
       FROM items i JOIN receipts r ON r.id = i.receipt_id WHERE i.id = ?`,
    )
    .get(id) as {
    receiptId: number
    photoId: number | null
    note: string | null
    categorySource: CategorySource | null
    healthSource: HealthSource | null
    textStatus: TextStatus | null
    priceStatus: PriceStatus | null
    ruleKey: string
    merchant: string | null
    date: string | null
    time: string | null
  } | null
  if (!meta) return null

  const own = rowsOfReceipts(db, [meta.receiptId])
  const row = own.rows.find((r) => r.id === id)
  if (!row) return null

  let same: ItemRow[] = [row]
  if (row.kind === 'item' && meta.ruleKey) {
    const receiptIds = (
      db
        .prepare("SELECT DISTINCT receipt_id AS id FROM items WHERE rule_key = ? AND kind = 'item' AND overlap = 0")
        .all(meta.ruleKey) as Array<{ id: number }>
    ).map((r) => r.id)
    same = rowsOfReceipts(db, receiptIds).rows.filter((r) => r.kind === 'item' && r.ruleKey === meta.ruleKey)
  }
  const others = same.filter((r) => r.id !== id).sort(newestFirst)
  const excludedIds = excludedCategoryIds(db)
  const byCategory = new Map<number | null, number>()
  for (const r of others) byCategory.set(r.categoryId, (byCategory.get(r.categoryId) ?? 0) + 1)
  // Herkunft der Gesundheit der anderen Käufe („merken“ stellt von Hand eingestufte nie um)
  const sources = healthSources(
    db,
    others.map((r) => r.id),
  )
  const byHealth = new Map<string, { health: Health | null; user: boolean; count: number }>()
  for (const r of others) {
    const user = sources.get(r.id) === 'user'
    const k = `${r.health}|${user}`
    const entry = byHealth.get(k) ?? { health: r.health, user, count: 0 }
    entry.count++
    byHealth.set(k, entry)
  }
  const unitPrices = same.map(unitCents)
  const summary: SameTextSummary = {
    count: same.length,
    minUnitCents: Math.min(...unitPrices),
    maxUnitCents: Math.max(...unitPrices),
    days: new Set(same.map((r) => r.date)).size,
    othersByCategory: [...byCategory].map(([categoryId, count]) => ({ categoryId, count })).sort((a, b) => b.count - a.count),
    othersExcluded: others.filter((r) => r.categoryId !== null && excludedIds.has(r.categoryId)).length,
    othersByHealth: [...byHealth.values()].sort((a, b) => b.count - a.count),
  }
  const sameText: SameTextPurchase[] = others.slice(0, 50).map((r) => ({
    id: r.id,
    receiptId: r.receiptId,
    date: r.date,
    dateFromUpload: r.dateFromUpload,
    merchant: r.merchant,
    name: r.name,
    quantity: r.quantity,
    paidCents: r.paidCents,
    categoryId: r.categoryId,
    excluded: r.excluded,
    health: r.health,
    healthSource: sources.get(r.id) ?? null,
  }))
  const rule = meta.ruleKey
    ? (db.prepare('SELECT category_id AS id, health FROM rules WHERE rule_key = ?').get(meta.ruleKey) as { id: number | null; health: Health | null } | null)
    : null

  return {
    ...row,
    note: meta.note,
    categorySource: meta.categorySource,
    healthSource: meta.healthSource,
    textStatus: meta.textStatus,
    priceStatus: meta.priceStatus,
    attached: own.attached.get(id) ?? [],
    receipt: { id: meta.receiptId, merchant: meta.merchant, date: meta.date, time: meta.time },
    photoId: meta.photoId,
    ruleCategoryId: rule?.id ?? null,
    ruleHealth: rule?.health ?? null,
    sameText,
    sameTextSummary: summary,
    receiptItemIds: own.rows.map((r) => r.id),
  }
}

/** Herkunft der Gesundheit je Position. */
function healthSources(db: Database, ids: number[]): Map<number, HealthSource | null> {
  const out = new Map<number, HealthSource | null>()
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500)
    const rows = db.prepare(`SELECT id, health_source AS s FROM items WHERE id IN (${chunk.map(() => '?').join(',')})`).all(...chunk) as Array<{
      id: number
      s: HealthSource | null
    }>
    for (const r of rows) out.set(r.id, r.s)
  }
  return out
}

/**
 * „Für diesen Bon-Text merken“ auf der Detailseite: Alle anderen Artikel mit demselben Bon-Text
 * bekommen die Kategorie, auch schon zugeordnete (Entscheidung des Besitzers, PLAN.md Abschnitt 12
 * Punkt 14), aber nie ausgeschlossene (Abschnitt 14). Sie folgen damit der gemerkten Regel
 * (`category_source = rule`). Rabatte wandern zur Abfragezeit mit; die Bezüge der betroffenen Bons
 * werden neu berechnet. Gibt die Zahl der umgestellten sichtbaren Käufe zurück.
 */
export function applyCategoryToSameText(db: Database, ruleKey: string, categoryId: number, exceptId: number): number {
  if (!ruleKey) return 0
  if (excludedCategoryIds(db).has(categoryId)) throw new Error('„Ausgeschlossen“ wird nie auf andere Käufe übertragen')
  const where = `rule_key = ? AND kind = 'item' AND id <> ? AND (category_id IS NULL OR category_id <> ?) AND NOT ${EXCLUDED_ITEM_SQL('items')}`
  const affected = db.prepare(`SELECT receipt_id AS receiptId, overlap FROM items WHERE ${where}`).all(ruleKey, exceptId, categoryId) as Array<{
    receiptId: number
    overlap: number
  }>
  if (affected.length === 0) return 0
  db.prepare(`UPDATE items SET category_id = ?, confidence = 1, category_source = 'rule' WHERE ${where}`).run(
    categoryId,
    ruleKey,
    exceptId,
    categoryId,
  )
  for (const receiptId of new Set(affected.map((a) => a.receiptId))) relinkReceipt(db, receiptId)
  return affected.filter((a) => a.overlap === 0).length
}

// ---- Ausschließen einzelner Positionen (PLAN.md Abschnitt 14) ----------------------------------------

/** ID der Kategorie „Ausgeschlossen“; null, wenn es sie nicht gibt (Datenbank vor Schritt 6). */
export function excludedCategoryId(db: Database): number | null {
  return [...excludedCategoryIds(db)][0] ?? null
}

/**
 * „Ausschließen“: Der Artikel kommt in „Ausgeschlossen“ (vom Nutzer, nie gemerkt). Die bisherige
 * Kategorie und ihre Herkunft werden für „Wieder einbeziehen“ aufbewahrt; Vorschlag und Sicherheit
 * bleiben stehen. Ist der Artikel schon ausgeschlossen, ändert sich nichts. Gibt false zurück, wenn
 * es keinen solchen Artikel gibt.
 */
export function excludeItem(db: Database, id: number): boolean {
  const excludedId = excludedCategoryId(db)
  if (excludedId === null) return false
  const row = db.prepare("SELECT category_id AS categoryId, receipt_id AS receiptId FROM items WHERE id = ? AND kind = 'item'").get(id) as {
    categoryId: number | null
    receiptId: number
  } | null
  if (!row) return false
  if (row.categoryId === excludedId) return true
  db.prepare(
    `UPDATE items SET category_before_exclusion = category_id, source_before_exclusion = category_source,
       category_id = ?, category_source = 'user' WHERE id = ?`,
  ).run(excludedId, id)
  relinkReceipt(db, row.receiptId)
  return true
}

/**
 * „Wieder einbeziehen“: Der Artikel bekommt die Kategorie von vor dem Ausschließen zurück (mit ihrer
 * Herkunft); gab es keine, ist er wieder unklassifiziert und kommt in die Prüfliste. Nur für
 * ausgeschlossene Artikel; sonst passiert nichts.
 */
export function includeItem(db: Database, id: number): void {
  const row = db.prepare(`SELECT receipt_id AS receiptId FROM items WHERE id = ? AND ${EXCLUDED_ITEM_SQL('items')}`).get(id) as {
    receiptId: number
  } | null
  if (!row) return
  db.prepare(
    `UPDATE items SET category_id = category_before_exclusion,
       category_source = CASE WHEN category_before_exclusion IS NULL THEN NULL ELSE source_before_exclusion END,
       category_before_exclusion = NULL, source_before_exclusion = NULL WHERE id = ?`,
  ).run(id)
  relinkReceipt(db, row.receiptId)
}
