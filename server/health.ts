// Gesundheit und Produktart (PLAN.md Abschnitte 15 und 16): woher sie beim Einordnen kommen, wie der
// Nutzer sie ändert und merkt, was noch nachzutragen ist, und die Zahlen der Seite „Gesundheit“.
// Datenbank als Parameter (Tests in health.test.ts); Modellaufrufe macht der Aufrufer (worker.ts, api.ts).
//
// Grundregeln:
// - Die Gesundheit ist unabhängig von Kategorie und „Ausgeschlossen“: Keines ändert das andere.
//   „Ignoriert“ wirkt nur auf die Prozente der Gesundheit; die Position zählt sonst überall mit.
// - Was der Nutzer von Hand setzt (`health_source = user`), überschreibt später weder Modell noch Regel.
// - Das Modell gilt nur, wenn es sicher ist (`decideHealth`: ab HEALTH_MIN_CONFIDENCE, Name nicht nur
//   vermutet). Sonst bleibt `health` NULL (offen) mit `suggested_health` und `health_confidence`; die
//   Position liegt dann in der Prüfliste. Regeln und Nutzer sind immer sicher und räumen den Vorschlag ab.
// - Gerechnet wird wie die Auswertung: Zeilen über `loadLines`, Beträge über `attribute`.
import type { Database } from 'bun:sqlite'
import type {
  Health,
  HealthCategory,
  HealthMissing,
  HealthMonth,
  HealthProduct,
  HealthResponse,
  HealthState,
  LineKind,
  MerchantType,
  NameSource,
} from '../shared/types.ts'
import { healthState } from '../shared/positions.ts'
import type { ClassifyRequest, HealthGuess } from './ai.ts'
import { decideHealth } from './logic.ts'
import {
  COUNTED_SQL,
  EXCLUDED_ITEM_SQL,
  RECEIPT_DAY,
  addHealth,
  countsAsSpend,
  emptyHealthTotals,
  healthOfShare,
  loadLines,
  monthsUpTo,
  type LineRow,
} from './counting.ts'
import { attribute, type Share } from './lines.ts'
import { receiptRows } from './relink.ts'

// ---- Beim Einordnen ------------------------------------------------------------------------------

/** Die häufigsten Produktarten (für den Prompt, damit gleiche Produkte gleich heißen). */
export function knownProductTypes(db: Database, limit = 50): string[] {
  const rows = db
    .prepare(
      `SELECT product_type AS t FROM items WHERE product_type IS NOT NULL AND kind = 'item' AND overlap = 0
       GROUP BY product_type ORDER BY count(*) DESC, max(id) DESC LIMIT ?`,
    )
    .all(limit) as Array<{ t: string }>
  return rows.map((r) => r.t)
}

function chunks<T>(list: T[], size = 500): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

/**
 * Gemerkte Regeln für Gesundheit und Produktart auf Artikel anwenden, die noch keine haben, auch auf offene
 * (Herkunft der Gesundheit `rule`, sicher). Läuft vor dem Modell: Eine gemerkte Gesundheit schlägt die
 * Antwort des Modells.
 */
export function healthFromRules(db: Database, itemIds: number[]): void {
  for (const ids of chunks(itemIds)) {
    const list = ids.map(() => '?').join(',')
    db.prepare(
      `UPDATE items SET health = (SELECT ru.health FROM rules ru WHERE ru.rule_key = items.rule_key), health_source = 'rule',
         suggested_health = NULL, health_confidence = NULL
       WHERE id IN (${list}) AND kind = 'item' AND health IS NULL
         AND EXISTS (SELECT 1 FROM rules ru WHERE ru.rule_key = items.rule_key AND ru.health IS NOT NULL)`,
    ).run(...ids)
    db.prepare(
      `UPDATE items SET product_type = (SELECT ru.product_type FROM rules ru WHERE ru.rule_key = items.rule_key)
       WHERE id IN (${list}) AND kind = 'item' AND product_type IS NULL
         AND EXISTS (SELECT 1 FROM rules ru WHERE ru.rule_key = items.rule_key AND ru.product_type IS NOT NULL)`,
    ).run(...ids)
  }
}

/** Was eine Antwort des Modells an einer Position bewirkt hat. */
export type HealthOutcome = 'sure' | 'uncertain' | null

/**
 * Antwort des Modells übernehmen, aber nur, wo noch keine Einstufung steht (nie über Regel oder Nutzer;
 * ein älterer Vorschlag wird ersetzt). Sicher ab `minConfidence` und nur bei nicht vermutetem Namen
 * (`decideHealth`), sonst offen mit Vorschlag. Gibt zurück, was gespeichert wurde (null = nichts).
 */
export function healthFromModel(db: Database, itemId: number, guess: HealthGuess | null | undefined, minConfidence: number): HealthOutcome {
  if (!guess) return null
  if (guess.productType) db.prepare("UPDATE items SET product_type = ? WHERE id = ? AND kind = 'item' AND product_type IS NULL").run(guess.productType, itemId)
  const row = db.prepare("SELECT name_source AS nameSource FROM items WHERE id = ? AND kind = 'item' AND health IS NULL").get(itemId) as {
    nameSource: NameSource | null
  } | null
  const decision = row && decideHealth(guess, { minConfidence, nameSource: row.nameSource })
  if (!decision) return null
  db.prepare('UPDATE items SET health = ?, health_source = ?, suggested_health = ?, health_confidence = ? WHERE id = ? AND health IS NULL').run(
    decision.health,
    decision.health === null ? null : 'model',
    decision.suggested,
    decision.confidence,
    itemId,
  )
  return decision.health === null ? 'uncertain' : 'sure'
}

/**
 * Artikel ohne Gesundheit und ohne Vorschlag oder ohne Produktart übernehmen sie vom jüngsten anderen
 * Kauf mit demselben Bon-Text (`rule_key`): die Gesundheit nur, wenn sie dort vom Modell stammt (eine
 * nicht gemerkte Entscheidung des Nutzers gilt nur für ihren Kauf) – sicher wie dort oder offen mit
 * demselben Vorschlag. Ist der Name hier nur vermutet, bleibt sie offen. Kostet nichts; so bekommen per
 * Regel eingeordnete Positionen beides ohne Modellaufruf.
 */
export function healthFromSameText(db: Database, itemIds: number[]): void {
  const target = db.prepare(
    `SELECT rule_key AS ruleKey, name_source AS nameSource FROM items
     WHERE id = ? AND kind = 'item' AND health IS NULL AND suggested_health IS NULL AND rule_key <> ''`,
  )
  const source = db.prepare(
    `SELECT health, suggested_health AS suggested, health_confidence AS confidence FROM items
     WHERE rule_key = ? AND id <> ? AND kind = 'item'
       AND ((health IS NOT NULL AND health_source = 'model') OR (health IS NULL AND suggested_health IS NOT NULL))
     ORDER BY id DESC LIMIT 1`,
  )
  const set = db.prepare('UPDATE items SET health = ?, health_source = ?, suggested_health = ?, health_confidence = ? WHERE id = ?')
  for (const id of itemIds) {
    const t = target.get(id) as { ruleKey: string; nameSource: NameSource | null } | null
    if (!t) continue
    const src = source.get(t.ruleKey, id) as { health: Health | null; suggested: Health | null; confidence: number | null } | null
    const value = src?.health ?? src?.suggested
    if (!src || !value) continue
    const sure = src.health !== null && t.nameSource !== 'guess'
    set.run(sure ? value : null, sure ? 'model' : null, sure ? null : value, src.confidence, id)
  }
  for (const ids of chunks(itemIds)) {
    const list = ids.map(() => '?').join(',')
    db.prepare(
      `UPDATE items SET product_type = (
           SELECT o.product_type FROM items o WHERE o.rule_key = items.rule_key AND o.id <> items.id AND o.kind = 'item'
             AND o.product_type IS NOT NULL ORDER BY o.id DESC LIMIT 1)
       WHERE id IN (${list}) AND kind = 'item' AND product_type IS NULL AND rule_key <> ''
         AND EXISTS (SELECT 1 FROM items o WHERE o.rule_key = items.rule_key AND o.id <> items.id AND o.kind = 'item'
           AND o.product_type IS NOT NULL)`,
    ).run(...ids)
  }
}

/** Jüngste Produktart eines Bon-Texts (für die Regel beim Merken); null = keine. */
export function productTypeOfKey(db: Database, ruleKey: string): string | null {
  const row = db
    .prepare("SELECT product_type AS t FROM items WHERE rule_key = ? AND kind = 'item' AND product_type IS NOT NULL ORDER BY id DESC LIMIT 1")
    .get(ruleKey) as { t: string } | null
  return row?.t ?? null
}

// ---- Vom Nutzer ------------------------------------------------------------------------------------

/**
 * Gesundheit für einen Bon-Text merken: Die Regel bekommt sie (dazu die Produktart, falls bekannt), und
 * alle anderen Artikel mit demselben `rule_key` folgen ihr (`rule`) – außer denen, die der Nutzer von
 * Hand eingestuft hat. Die Kategorie der Regel bleibt, wie sie ist. Gibt die Zahl der sichtbaren
 * Käufe zurück, deren Gesundheit sich dadurch ändert.
 */
export function rememberHealth(db: Database, ruleKey: string, health: Health, exceptItemId: number): number {
  if (!ruleKey) return 0
  db.prepare(
    `INSERT INTO rules (rule_key, health, product_type) VALUES (?, ?, ?)
     ON CONFLICT(rule_key) DO UPDATE SET health = excluded.health, product_type = coalesce(excluded.product_type, rules.product_type)`,
  ).run(ruleKey, health, productTypeOfKey(db, ruleKey))
  const where = `rule_key = ? AND kind = 'item' AND id <> ? AND (health_source IS NULL OR health_source <> 'user')`
  const changed = db
    .prepare(`SELECT count(*) AS n FROM items WHERE ${where} AND overlap = 0 AND (health IS NULL OR health <> ?)`)
    .get(ruleKey, exceptItemId, health) as { n: number }
  db.prepare(`UPDATE items SET health = ?, health_source = 'rule', suggested_health = NULL, health_confidence = NULL WHERE ${where}`).run(
    health,
    ruleKey,
    exceptItemId,
  )
  return changed.n
}

/**
 * Gesundheit einer Position von Hand setzen (Herkunft `user`, sicher; ein offener Vorschlag ist damit
 * erledigt); mit `remember` auch als Regel für den Bon-Text (`rememberHealth`). null = wieder „noch nicht
 * eingestuft“, ohne Vorschlag (dann wird nichts gemerkt). Ändert nie die Kategorie. Gibt false zurück,
 * wenn es keinen solchen Artikel gibt.
 */
export function setItemHealth(db: Database, itemId: number, health: Health | null, remember: boolean): boolean {
  const row = db.prepare("SELECT rule_key AS ruleKey FROM items WHERE id = ? AND kind = 'item'").get(itemId) as { ruleKey: string } | null
  if (!row) return false
  db.prepare('UPDATE items SET health = ?, health_source = ?, suggested_health = NULL, health_confidence = NULL WHERE id = ?').run(
    health,
    health === null ? null : 'user',
    itemId,
  )
  if (health !== null && remember) rememberHealth(db, row.ruleKey, health, itemId)
  return true
}

// ---- Nachtragen für vorhandene Bons ------------------------------------------------------------------

/**
 * Artikel ohne Gesundheit (und ohne Vorschlag – Offenes liegt schon in der Prüfliste) oder ohne
 * Produktart, die nachgetragen werden: sichtbar, nicht in „Ausgeschlossen“, aus Bons, die zählen (kein
 * Duplikat, Euro oder umgerechnet, Schalter aus) und fertig verarbeitet sind. Je Bon die IDs in
 * Bon-Reihenfolge; mit `receiptId` nur für diesen Bon (Nachtragen, kurz vor dem Aufruf).
 */
export function missingHealth(db: Database, receiptId: number | null = null): Map<number, number[]> {
  const rows = db
    .prepare(
      `SELECT i.id, i.receipt_id AS receiptId FROM items i JOIN receipts r ON r.id = i.receipt_id LEFT JOIN photos p ON p.id = i.photo_id
       WHERE i.kind = 'item' AND i.overlap = 0 AND ((i.health IS NULL AND i.suggested_health IS NULL) OR i.product_type IS NULL)
         AND NOT ${EXCLUDED_ITEM_SQL('i')} AND ${COUNTED_SQL('r')} AND r.excluded = 0
         AND NOT EXISTS (SELECT 1 FROM photos q WHERE q.receipt_id = r.id AND q.status <> 'done' AND q.status <> 'error')
         ${receiptId === null ? '' : 'AND r.id = ?'}
       ORDER BY i.receipt_id, p.position, i.line_no, i.id`,
    )
    .all(...(receiptId === null ? [] : [receiptId])) as Array<{ id: number; receiptId: number }>
  const out = new Map<number, number[]>()
  for (const r of rows) {
    const list = out.get(r.receiptId)
    if (list) list.push(r.id)
    else out.set(r.receiptId, [r.id])
  }
  return out
}

/** Zahl der nachzutragenden Bons und Artikel, mit Kostenschätzung nach dem Schnitt der bisherigen Einordnen-Aufrufe. */
export function healthMissing(db: Database): HealthMissing {
  const missing = missingHealth(db)
  const items = [...missing.values()].reduce((n, ids) => n + ids.length, 0)
  const avg = db
    .prepare("SELECT avg(cost_micro_usd) AS a FROM ai_usage WHERE kind = 'classify' AND failed = 0 AND cost_micro_usd IS NOT NULL")
    .get() as { a: number | null }
  return { receipts: missing.size, items, estimateMicroUsd: avg.a === null || missing.size === 0 ? null : Math.round(avg.a * missing.size) }
}

/**
 * Anfrage zum Nachtragen: alle sichtbaren Zeilen des Bons mit ihrer Kategorie als Zusammenhang,
 * gefragt sind `itemIds`, dazu die schon verwendeten Produktarten.
 */
export function ratingRequest(db: Database, receiptId: number, itemIds: number[]): ClassifyRequest {
  const receipt = db.prepare('SELECT merchant, merchant_type FROM receipts WHERE id = ?').get(receiptId) as {
    merchant: string | null
    merchant_type: MerchantType | null
  }
  const rows = receiptRows(db, receiptId)
  const extra = new Map(
    (
      db
        .prepare('SELECT i.id, i.name_source, c.name AS category FROM items i LEFT JOIN categories c ON c.id = i.category_id WHERE i.receipt_id = ?')
        .all(receiptId) as Array<{ id: number; name_source: NameSource | null; category: string | null }>
    ).map((r) => [r.id, r]),
  )
  const index = new Map(rows.map((r, i) => [r.id, i]))
  return {
    merchant: receipt.merchant,
    merchantType: receipt.merchant_type,
    lines: rows.map((r) => ({
      rawText: r.raw_text,
      name: r.name,
      priceCents: r.price_cents,
      kind: r.kind as LineKind,
      nameSource: extra.get(r.id)?.name_source ?? null,
      category: extra.get(r.id)?.category ?? null,
    })),
    ask: itemIds.map((id) => {
      const i = index.get(id)
      // Gefragt werden nur sichtbare Artikel des Bons (missingHealth); alles andere wäre ein Programmfehler.
      if (i === undefined) throw new Error(`Position ${id} steht nicht sichtbar auf Bon ${receiptId}`)
      return i
    }),
    productTypes: knownProductTypes(db),
  }
}

/**
 * Ergebnis des Nachtragens speichern wie beim Einordnen (`healthFromModel`: Unsicheres bleibt offen mit
 * Vorschlag): nur leere Felder, nie Kategorie, nie eine Gesundheit von Regel oder Nutzer. `itemIds` in
 * derselben Reihenfolge wie `request.ask`. Gibt zurück, zu wie vielen Artikeln das Modell etwas geliefert
 * hat und wie viele davon offen geblieben sind.
 */
export function applyRatings(
  db: Database,
  itemIds: number[],
  guesses: Array<HealthGuess | null>,
  minConfidence: number,
): { rated: number; uncertain: number } {
  return db.transaction(() => {
    let rated = 0
    let uncertain = 0
    itemIds.forEach((id, k) => {
      const g = guesses[k]
      if (g && (g.health || g.productType)) rated++
      if (healthFromModel(db, id, g, minConfidence) === 'uncertain') uncertain++
    })
    return { rated, uncertain }
  })()
}

// ---- Zahlen der Seite „Gesundheit“ --------------------------------------------------------------------

/**
 * Zahlen der Seite „Gesundheit“ für einen Zeitraum. Dieselben Zeilen und Beträge wie die Auswertung
 * (`statsFor`): Die Summe der fünf Beträge in `totals` ist deren `totalCents`. Offene Gesundheit (das
 * Modell war unsicher) steht nur in `uncertainCents`, nie in Prozenten, Verlauf oder Kategorien.
 */
export function healthFor(db: Database, from: string, to: string): Omit<HealthResponse, 'missing'> {
  const monthKeys = monthsUpTo(to, 6)
  const monthFrom = `${monthKeys[0]}-01`
  const monthTo = `${monthKeys.at(-1)}-31`
  const lines = loadLines(db, `${RECEIPT_DAY} BETWEEN ? AND ? AND ${COUNTED_SQL('r')}`, [from < monthFrom ? from : monthFrom, to > monthTo ? to : monthTo])
  const byId = new Map<number, LineRow>(lines.map((l) => [l.id, l]))
  const stateById = new Map<number, HealthState>(lines.map((l) => [l.id, healthState(l.health, l.suggestedHealth)]))
  const dayOf = new Map(lines.map((l) => [l.receiptId, l.day]))
  const shares = attribute(lines).shares.filter(countsAsSpend)
  const inRange = (s: Share) => {
    const day = dayOf.get(s.receiptId)!
    return day >= from && day <= to
  }

  const totals = emptyHealthTotals()
  const categories = new Map<number | null, HealthCategory>()
  const products = new Map<string, { cents: number; count: number; names: Map<string, number>; cats: Map<number | null, number>; merchants: Set<string>; latest: LineRow }>()
  for (const s of shares) {
    if (!inRange(s)) continue
    const health = healthOfShare(s, stateById)
    addHealth(totals, health, s.cents)
    // Offenes und noch nicht Eingestuftes zählt nur in seiner eigenen Summe, nirgends sonst auf der Seite.
    if (health === null || health === 'uncertain') continue
    const c = categories.get(s.categoryId) ?? { categoryId: s.categoryId, preferredCents: 0, notPreferredCents: 0, ignoredCents: 0 }
    if (health === 'preferred') c.preferredCents += s.cents
    else if (health === 'not_preferred') c.notPreferredCents += s.cents
    else c.ignoredCents += s.cents
    categories.set(s.categoryId, c)
    if (health !== 'not_preferred' || s.itemId === null) continue
    const line = byId.get(s.itemId)!
    const key = line.ruleKey || `#${line.id}`
    const p = products.get(key) ?? { cents: 0, count: 0, names: new Map(), cats: new Map(), merchants: new Set(), latest: line }
    p.cents += s.cents
    p.count++
    p.names.set(line.name || line.rawText, (p.names.get(line.name || line.rawText) ?? 0) + 1)
    p.cats.set(line.categoryId, (p.cats.get(line.categoryId) ?? 0) + 1)
    if (line.merchant) p.merchants.add(line.merchant)
    if (line.day > p.latest.day || (line.day === p.latest.day && line.id > p.latest.id)) p.latest = line
    products.set(key, p)
  }

  const months: HealthMonth[] = monthKeys.map((month) => ({ month, preferredCents: 0, notPreferredCents: 0 }))
  const monthIndex = new Map(monthKeys.map((m, i) => [m, i]))
  for (const s of shares) {
    const m = monthIndex.get(dayOf.get(s.receiptId)!.slice(0, 7))
    if (m === undefined) continue
    const health = healthOfShare(s, stateById)
    if (health === 'preferred') months[m]!.preferredCents += s.cents
    else if (health === 'not_preferred') months[m]!.notPreferredCents += s.cents
  }

  const most = <K,>(m: Map<K, number>): K => [...m].sort((a, b) => b[1] - a[1])[0]![0]
  const notPreferred: HealthProduct[] = [...products]
    .map(([key, p]) => ({
      key,
      name: p.latest.name || most(p.names),
      categoryId: most(p.cats),
      count: p.count,
      cents: p.cents,
      merchants: [...p.merchants].sort((a, b) => a.localeCompare(b, 'de')),
      latestItemId: p.latest.id,
    }))
    .sort((a, b) => b.cents - a.cents || b.count - a.count || a.name.localeCompare(b.name, 'de'))

  const rated = (c: HealthCategory) => c.preferredCents + c.notPreferredCents
  const byCategory = [...categories.values()].sort((a, b) => rated(b) - rated(a) || b.ignoredCents - a.ignoredCents)
  return { from, to, totals, months, byCategory, notPreferred }
}
