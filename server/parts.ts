// Teile eines langen Bons zusammensetzen (PLAN.md Abschnitt 19): passende Teile in beiden Richtungen
// und über Uploads hinweg finden, Verbindungen zwischen Fotos speichern (Tabelle part_links) und
// Vorschläge anlegen. Bekommt die Datenbank als Parameter, damit auch eine Migration es benutzen kann
// (wie checks.ts und relink.ts). Zusammengesetzt wird in store.ts (`mergeReceipts`).
import type { Database } from 'bun:sqlite'
import type {
  GroupHint,
  LineKind,
  PartLinkPair,
  PartLinkReason,
  PartLinkStatus,
  PartLinkStrength,
  PartLinkSumCheck,
} from '../shared/types.ts'
import { captureInstant, findSeam, merchantsFit, sameMerchant, type Line, type Seam } from './logic.ts'

/** Eine Zeile eines Fotos; `id` = Position (null bei einem Foto, das gerade erst gelesen wird). */
export interface PartLine extends Line {
  id: number | null
  lineNo: number
  kind: LineKind
}

/** Erstes oder letztes Foto eines Teils. */
export interface PartEnd {
  photoId: number
  /** Das Foto zeigt den Kopf des Bons (laut Lesung; ohne Lesung: ja, damit nichts darunter rutscht) */
  hasHeader: boolean
  hint: GroupHint
  batchId: string
  /** Aufnahmezeitpunkt in ms (EXIF, sonst Dateidatum); null ohne */
  capturedAt: number | null
  /** sichtbare Zeilen in Bon-Reihenfolge */
  lines: () => PartLine[]
}

/** Ein Bon als Teil eines (vielleicht) längeren Bons. */
export interface Part {
  /** 0 = noch kein Bon (Foto wird gerade angehängt, `virtualPart` in `attachPhoto`) */
  receiptId: number
  merchant: string | null
  /** Der Bon hat eine Summe; dann folgt unten nichts mehr. */
  hasTotal: boolean
  first: PartEnd
  last: PartEnd
}

/** Zwei Fotos höchstens so weit auseinander aufgenommen: Grund `capture_time`. */
export const CAPTURE_WINDOW_MS = 15 * 60 * 1000

/** Gründe, die eine schwache Verbindung (nur eine gleiche Zeile) mindestens braucht, um vorgeschlagen zu werden. */
const SUPPORTING: PartLinkReason[] = ['same_merchant', 'same_upload', 'capture_time']

interface PhotoEndRow {
  id: number
  hint: GroupHint
  batch_id: string
  taken_at: string | null
  client_modified_at: string | null
  has_header: number | null
}

const PHOTO_END_SQL = `SELECT p.id, p.hint, p.batch_id, p.taken_at, p.client_modified_at,
  json_extract(p.extraction, '$.hasHeader') AS has_header FROM photos p`

/** Sichtbare Zeilen eines Fotos (ohne Überlappung) in Bon-Reihenfolge; `all` auch die ausgeblendeten. */
export function photoLines(db: Database, photoId: number, all = false): PartLine[] {
  return db
    .prepare(
      `SELECT id, line_no AS lineNo, raw_text AS rawText, price_cents AS priceCents, read_status AS readStatus,
         price_status AS priceStatus, kind,
         (category_source IS 'user' OR health_source IS 'user' OR link_source IS 'user') AS decided
       FROM items WHERE photo_id = ? ${all ? '' : 'AND overlap = 0'} ORDER BY line_no, id`,
    )
    .all(photoId) as PartLine[]
}

function endOf(db: Database, row: PhotoEndRow): PartEnd {
  let cache: PartLine[] | null = null
  return {
    photoId: row.id,
    hasHeader: row.has_header !== 0,
    hint: row.hint,
    batchId: row.batch_id,
    capturedAt: captureInstant({ takenAt: row.taken_at, modifiedAt: row.client_modified_at }),
    lines: () => (cache ??= photoLines(db, row.id)),
  }
}

/** Ein Bon als Teil; null ohne Bon oder ohne Fotos. */
export function partOf(db: Database, receiptId: number): Part | null {
  const r = db.prepare('SELECT id, merchant, printed_total_cents FROM receipts WHERE id = ?').get(receiptId) as {
    id: number
    merchant: string | null
    printed_total_cents: number | null
  } | null
  if (!r) return null
  const photos = db.prepare(`${PHOTO_END_SQL} WHERE p.receipt_id = ? ORDER BY p.position, p.id`).all(receiptId) as PhotoEndRow[]
  if (photos.length === 0) return null
  const first = endOf(db, photos[0]!)
  return {
    receiptId: r.id,
    merchant: r.merchant,
    hasTotal: r.printed_total_cents !== null,
    first,
    last: photos.length === 1 ? first : endOf(db, photos.at(-1)!),
  }
}

/**
 * Ein Foto, das gerade gelesen wurde und noch zu keinem Bon gehört, als eigener Teil (`receiptId` 0):
 * Kopf, Summe und Händler aus der Lesung, Zeilen wie sie angelegt würden.
 */
export function virtualPart(
  db: Database,
  photoId: number,
  read: { hasHeader: boolean; hasTotal: boolean; merchant: string | null },
  lines: Array<Line & { kind: LineKind }>,
): Part {
  const row = db.prepare(`${PHOTO_END_SQL} WHERE p.id = ?`).get(photoId) as PhotoEndRow
  const partLines = lines.map((l, i) => ({ ...l, id: null, lineNo: i }))
  const end: PartEnd = { ...endOf(db, row), hasHeader: read.hasHeader, lines: () => partLines }
  return { receiptId: 0, merchant: read.merchant, hasTotal: read.hasTotal, first: end, last: end }
}

/**
 * Bons, die Teil eines längeren Bons sein können: ohne Summe (unten offen) oder ohne Kopf (oben offen).
 * Duplikate nicht – sie zählen nicht und würden sonst den echten Bon verdoppeln.
 */
function openReceiptIds(db: Database): number[] {
  return (
    db
      .prepare(
        `SELECT r.id FROM receipts r
         WHERE r.duplicate_of IS NULL AND EXISTS (SELECT 1 FROM photos p WHERE p.receipt_id = r.id)
           AND (r.printed_total_cents IS NULL OR coalesce((SELECT json_extract(p.extraction, '$.hasHeader') FROM photos p
                WHERE p.receipt_id = r.id ORDER BY p.position, p.id LIMIT 1), 1) = 0)
         ORDER BY r.id`,
      )
      .all() as Array<{ id: number }>
  ).map((r) => r.id)
}

/** Was außer den Zeilen für die Verbindung spricht. */
export function seamReasons(upper: Part, lower: Part): PartLinkReason[] {
  const reasons: PartLinkReason[] = []
  if (upper.first.hasHeader) reasons.push('header_top')
  if (lower.hasTotal) reasons.push('total_bottom')
  if (sameMerchant(upper.merchant, lower.merchant)) reasons.push('same_merchant')
  const a = upper.last.capturedAt
  const b = lower.first.capturedAt
  if (a !== null && b !== null && Math.abs(a - b) <= CAPTURE_WINDOW_MS) reasons.push('capture_time')
  if (upper.last.batchId === lower.first.batchId) reasons.push('same_upload')
  return reasons
}

/** Rangfolge: gleiche Zeilen, anders gelesene halb. */
export function seamScore(seam: Seam): number {
  return seam.pairs.reduce((s, p) => s + (p.exact ? 1 : 0.5), 0)
}

export interface SeamCandidate {
  upper: Part
  lower: Part
  seam: Seam
  upperLines: PartLine[]
  lowerLines: PartLine[]
  reasons: PartLinkReason[]
  score: number
  strength: PartLinkStrength
}

/**
 * Passt `lower` unter `upper`? Der Aufbau muss passen (oben keine Summe, unten kein Kopf), der Händler darf
 * nicht widersprechen (fehlt ein Name, ist es kein Widerspruch), der Nutzer darf das Paar nicht abgelehnt
 * oder getrennt haben, und unten darf nicht „Neuer Bon“ gewählt sein. Dann entscheidet `findSeam`; eine
 * schwache Verbindung braucht dazu gleichen Händler, gleichen Upload oder nahe Aufnahmezeit.
 */
export function evaluateSeam(db: Database, upper: Part, lower: Part): SeamCandidate | null {
  if (upper.receiptId !== 0 && upper.receiptId === lower.receiptId) return null
  if (upper.hasTotal || lower.first.hasHeader || lower.first.hint === 'new') return null
  if (!merchantsFit(upper.merchant, lower.merchant)) return null
  if (linkStatus(db, upper.last.photoId, lower.first.photoId) === 'rejected') return null
  const upperLines = upper.last.lines()
  const lowerLines = lower.first.lines()
  if (upperLines.length === 0 || lowerLines.length === 0) return null
  const seam = findSeam(upperLines, lowerLines)
  if (!seam.strength) return null
  const reasons = seamReasons(upper, lower)
  if (seam.strength === 'weak' && !reasons.some((r) => SUPPORTING.includes(r))) return null
  return { upper, lower, seam, upperLines, lowerLines, reasons, score: seamScore(seam), strength: seam.strength }
}

/** Abstand der Aufnahmezeiten an der Schnittkante; ohne Zeit ganz hinten. */
const captureGap = (c: SeamCandidate) =>
  c.upper.last.capturedAt !== null && c.lower.first.capturedAt !== null ? Math.abs(c.upper.last.capturedAt - c.lower.first.capturedAt) : Infinity

/** sicher vor schwach, dann mehr gleiche Zeilen, gleicher Upload, nähere Aufnahme, älterer Bon. */
function compareCandidates(a: SeamCandidate, b: SeamCandidate, self: number): number {
  const other = (c: SeamCandidate) => (c.upper.receiptId === self ? c.lower.receiptId : c.upper.receiptId)
  return (
    (a.strength === 'sure' ? 0 : 1) - (b.strength === 'sure' ? 0 : 1) ||
    b.score - a.score ||
    (a.reasons.includes('same_upload') ? 0 : 1) - (b.reasons.includes('same_upload') ? 0 : 1) ||
    captureGap(a) - captureGap(b) ||
    other(a) - other(b)
  )
}

/**
 * Alle passenden Teile zu einem Teil, in beiden Richtungen und über alle Uploads (ohne Duplikate),
 * bester Kandidat zuerst.
 */
export function seamCandidates(db: Database, part: Part): SeamCandidate[] {
  const out: SeamCandidate[] = []
  for (const id of openReceiptIds(db)) {
    if (id === part.receiptId) continue
    const other = partOf(db, id)
    if (!other) continue
    const below = evaluateSeam(db, part, other)
    if (below) out.push(below)
    const above = evaluateSeam(db, other, part)
    if (above) out.push(above)
  }
  return out.sort((a, b) => compareCandidates(a, b, part.receiptId))
}

// ---- Verbindungen speichern -----------------------------------------------------------------

export interface LinkRow {
  id: number
  upper_photo_id: number
  lower_photo_id: number
  status: PartLinkStatus
  strength: PartLinkStrength | null
  /** JSON PartLinkPair[] */
  pairs: string
  /** JSON PartLinkReason[] */
  reasons: string
  score: number
  /** Zeilennummer der angeschnittenen letzten Zeile oben, die beim Zusammensetzen ausgeblendet wurde */
  upper_dropped_line: number | null
  created_at: string
  decided_at: string | null
}

export function linkRow(db: Database, id: number): LinkRow | null {
  return db.prepare('SELECT * FROM part_links WHERE id = ?').get(id) as LinkRow | null
}

export function linkBetween(db: Database, upperPhotoId: number, lowerPhotoId: number): LinkRow | null {
  return db.prepare('SELECT * FROM part_links WHERE upper_photo_id = ? AND lower_photo_id = ?').get(upperPhotoId, lowerPhotoId) as LinkRow | null
}

function linkStatus(db: Database, upperPhotoId: number, lowerPhotoId: number): PartLinkStatus | null {
  return linkBetween(db, upperPhotoId, lowerPhotoId)?.status ?? null
}

/**
 * Zeilenpaare einer Nahtstelle in der gespeicherten Form: je Paar zählt die Zeile oben, die untere ist doppelt. Gilt
 * für die letzte Zeile oben die Lesung unten (`dropPrevLast`), ist sie kein Paar – wie eine angeschnittene Zeile, die
 * die exakte Überlappung verwirft. Rang und Stärke rechnen weiter mit allen Paaren (`seamScore`).
 */
export function pairsOf(seam: Seam, upperLines: PartLine[], lowerLines: PartLine[]): PartLinkPair[] {
  const line = (l: PartLine) => ({ itemId: l.id, lineNo: l.lineNo, rawText: l.rawText, priceCents: l.priceCents })
  const dropped = seam.overlap.dropPrevLast ? upperLines.length - 1 : -1
  return seam.pairs
    .filter((p) => p.upper !== dropped)
    .map((p) => ({
      upper: line(upperLines[p.upper]!),
      lower: line(lowerLines[p.lower]!),
      exact: p.exact,
      sameText: p.sameText,
      samePrice: p.samePrice,
    }))
}

/** Zeilennummer der letzten Zeile oben, wenn die Nahtstelle sie ausblendet (`upper_dropped_line`). */
export function droppedLine(seam: Seam, upperLines: PartLine[]): number | null {
  return seam.overlap.dropPrevLast ? upperLines.at(-1)!.lineNo : null
}

export interface LinkInput {
  upperPhotoId: number
  lowerPhotoId: number
  status: PartLinkStatus
  strength: PartLinkStrength | null
  pairs: PartLinkPair[]
  reasons: PartLinkReason[]
  score: number
  upperDroppedLine?: number | null
}

/**
 * Speichert eine Verbindung. Zusammengesetzt (auto, confirmed) und rejected überschreiben, was es zu dem
 * Paar schon gab; ein Vorschlag nie: Abgelehnt bleibt abgelehnt, Zusammengesetztes bleibt.
 */
export function saveLink(db: Database, input: LinkInput): number {
  const existing = linkBetween(db, input.upperPhotoId, input.lowerPhotoId)
  if (input.status === 'suggested' && existing && existing.status !== 'suggested') return existing.id
  const decided = input.status === 'confirmed' || input.status === 'rejected'
  const values = [
    input.status,
    input.strength,
    JSON.stringify(input.pairs),
    JSON.stringify(input.reasons),
    input.score,
    input.upperDroppedLine ?? null,
  ] as const
  if (existing) {
    db.prepare(
      `UPDATE part_links SET status = ?, strength = ?, pairs = ?, reasons = ?, score = ?, upper_dropped_line = ?,
         decided_at = ${decided ? "datetime('now')" : 'decided_at'} WHERE id = ?`,
    ).run(...values, existing.id)
    return existing.id
  }
  return Number(
    db
      .prepare(
        `INSERT INTO part_links (status, strength, pairs, reasons, score, upper_dropped_line, upper_photo_id, lower_photo_id, decided_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ${decided ? "datetime('now')" : 'NULL'})`,
      )
      .run(...values, input.upperPhotoId, input.lowerPhotoId).lastInsertRowid,
  )
}

/** Legt einen Kandidaten als Vorschlag an (nichts wird zusammengesetzt). */
export function suggest(db: Database, c: SeamCandidate): number {
  return saveLink(db, {
    upperPhotoId: c.upper.last.photoId,
    lowerPhotoId: c.lower.first.photoId,
    status: 'suggested',
    strength: c.strength,
    pairs: pairsOf(c.seam, c.upperLines, c.lowerLines),
    reasons: c.reasons,
    score: c.score,
  })
}

/** Ein abgelehnter Vorschlag wird nie wieder vorgeschlagen. */
export function rejectLink(db: Database, id: number): void {
  db.prepare("UPDATE part_links SET status = 'rejected', decided_at = datetime('now') WHERE id = ?").run(id)
}

/**
 * Steht der Vorschlag noch an der Schnittkante? Das obere Foto muss das letzte seines Bons sein, das untere
 * das erste eines anderen Bons.
 */
export function linkIsCurrent(db: Database, link: Pick<LinkRow, 'upper_photo_id' | 'lower_photo_id'>): boolean {
  const row = db
    .prepare(
      `SELECT u.receipt_id AS upper, d.receipt_id AS lower,
         NOT EXISTS (SELECT 1 FROM photos x WHERE x.receipt_id = u.receipt_id AND (x.position > u.position OR (x.position = u.position AND x.id > u.id))) AS upperLast,
         NOT EXISTS (SELECT 1 FROM photos x WHERE x.receipt_id = d.receipt_id AND (x.position < d.position OR (x.position = d.position AND x.id < d.id))) AS lowerFirst
       FROM photos u, photos d WHERE u.id = ? AND d.id = ?`,
    )
    .get(link.upper_photo_id, link.lower_photo_id) as { upper: number | null; lower: number | null; upperLast: number; lowerFirst: number } | null
  return !!row && row.upper !== null && row.lower !== null && row.upper !== row.lower && row.upperLast === 1 && row.lowerFirst === 1
}

/** Vorschläge, die nicht mehr an einer Schnittkante stehen (zusammengeführt, getrennt, gelöscht), entfernen. */
export function pruneSuggestions(db: Database): void {
  const rows = db.prepare("SELECT id, upper_photo_id, lower_photo_id FROM part_links WHERE status = 'suggested'").all() as Array<
    Pick<LinkRow, 'id' | 'upper_photo_id' | 'lower_photo_id'>
  >
  const remove = db.prepare('DELETE FROM part_links WHERE id = ?')
  for (const r of rows) if (!linkIsCurrent(db, r)) remove.run(r.id)
}

// ---- Summe nach dem Zusammensetzen ----------------------------------------------------------

/** Ausgaben: Artikel und Rabatte, ohne Pfand und Leergut (wie die Auswertung ohne Pfand-Saldo). */
const isSpending = (l: Pick<Line, 'kind'>) => (l.kind ?? 'item') === 'item' || l.kind === 'discount'

function sums(db: Database, receiptId: number, overlap: 0 | 1): { cents: number; spending: number; lines: number } {
  return db
    .prepare(
      `SELECT coalesce(sum(price_cents), 0) AS cents, coalesce(sum(CASE WHEN kind IN ('item', 'discount') THEN price_cents ELSE 0 END), 0) AS spending,
         count(*) AS lines FROM items WHERE receipt_id = ? AND overlap = ?`,
    )
    .get(receiptId, overlap) as { cents: number; spending: number; lines: number }
}

const printedTotal = (db: Database, receiptId: number) =>
  (db.prepare('SELECT printed_total_cents AS t FROM receipts WHERE id = ?').get(receiptId) as { t: number | null } | null)?.t ?? null

/**
 * Summe, wenn `lower` unter `upper` gesetzt würde: alle sichtbaren Zeilen beider Bons ohne die, die die
 * Nahtstelle ausblendet; gedruckt zählt die Summe des unteren Teils, sonst die des oberen.
 */
export function projectedSum(db: Database, upperReceiptId: number, lowerReceiptId: number, seam: Seam, upperLines: Line[], lowerLines: Line[]): PartLinkSumCheck {
  const hidden = [...lowerLines.slice(0, seam.overlap.skipNext), ...(seam.overlap.dropPrevLast ? upperLines.slice(-1) : [])]
  const up = sums(db, upperReceiptId, 0)
  const low = sums(db, lowerReceiptId, 0)
  const hiddenCents = hidden.reduce((s, l) => s + l.priceCents, 0)
  const hiddenSpendingCents = hidden.filter(isSpending).reduce((s, l) => s + l.priceCents, 0)
  const linesCents = up.cents + low.cents - hiddenCents
  const printedCents = printedTotal(db, lowerReceiptId) ?? printedTotal(db, upperReceiptId)
  return {
    printedCents,
    linesCents,
    differenceCents: printedCents === null ? null : printedCents - linesCents,
    hiddenLines: hidden.length,
    hiddenCents,
    spendingCents: up.spending + low.spending - hiddenSpendingCents,
    hiddenSpendingCents,
  }
}

/** Summenprüfung eines schon zusammengesetzten Bons: sichtbare Zeilen gegen die doppelten. */
export function receiptSum(db: Database, receiptId: number): PartLinkSumCheck {
  const visible = sums(db, receiptId, 0)
  const hidden = sums(db, receiptId, 1)
  const printedCents = printedTotal(db, receiptId)
  return {
    printedCents,
    linesCents: visible.cents,
    differenceCents: printedCents === null ? null : printedCents - visible.cents,
    hiddenLines: hidden.lines,
    hiddenCents: hidden.cents,
    spendingCents: visible.spending,
    hiddenSpendingCents: hidden.spending,
  }
}

// ---- Richtung beim Zusammenführen von Hand --------------------------------------------------

export interface MergeDirection {
  upper: number
  lower: number
  basis: 'overlap' | 'header' | 'total' | 'default' | 'user'
}

/**
 * Welcher von zwei Bons ist oben? Gibt es nur in einer Richtung mindestens 2 gleiche Zeilen an der Kante,
 * diese; sonst der Teil mit Kopf oben, sonst der Teil mit Summe unten; sonst eine Richtung mit wenigstens
 * einer gleichen Zeile; sonst wie früher: `source` wird unter `target` angehängt.
 */
export function mergeDirection(db: Database, source: number, target: number): MergeDirection {
  const s = partOf(db, source)
  const t = partOf(db, target)
  const fallback: MergeDirection = { upper: target, lower: source, basis: 'default' }
  if (!s || !t) return fallback
  const strength = (upper: Part, lower: Part) => findSeam(upper.last.lines(), lower.first.lines()).strength
  const below = strength(t, s) // source unter target
  const above = strength(s, t) // source über target
  if ((below === 'sure') !== (above === 'sure')) return below === 'sure' ? { ...fallback, basis: 'overlap' } : { upper: source, lower: target, basis: 'overlap' }
  if (s.first.hasHeader !== t.first.hasHeader) return s.first.hasHeader ? { upper: source, lower: target, basis: 'header' } : { ...fallback, basis: 'header' }
  if (s.hasTotal !== t.hasTotal) return s.hasTotal ? { ...fallback, basis: 'total' } : { upper: source, lower: target, basis: 'total' }
  if ((below === 'weak') !== (above === 'weak')) return below === 'weak' ? { ...fallback, basis: 'overlap' } : { upper: source, lower: target, basis: 'overlap' }
  return fallback
}

// ---- Bestand (Migration) --------------------------------------------------------------------

/**
 * Bestehende Nahtstellen (Bons mit mehreren Fotos) als Verbindung festhalten, damit Herkunft und Zeilenpaare
 * angezeigt werden können: auto, wenn das untere Foto im Upload direkt auf das obere folgte (der Worker
 * hat es angehängt), confirmed bei „Fortsetzung“ oder wenn der Nutzer von Hand zusammengeführt hat.
 */
export function recordExistingSeams(db: Database): void {
  const receipts = db.prepare('SELECT receipt_id AS id FROM photos WHERE receipt_id IS NOT NULL GROUP BY receipt_id HAVING count(*) > 1').all() as Array<{
    id: number
  }>
  for (const { id } of receipts) {
    const photos = db
      .prepare('SELECT id, hint, prev_photo_id, batch_id FROM photos WHERE receipt_id = ? ORDER BY position, id')
      .all(id) as Array<{ id: number; hint: GroupHint; prev_photo_id: number | null; batch_id: string }>
    const part = partOf(db, id)!
    for (let i = 1; i < photos.length; i++) {
      const upper = photos[i - 1]!
      const lower = photos[i]!
      if (linkBetween(db, upper.id, lower.id)) continue
      const upperLines = photoLines(db, upper.id)
      const lowerLines = photoLines(db, lower.id, true)
      const seam = findSeam(upperLines, lowerLines)
      const allUpper = photoLines(db, upper.id, true)
      const lastUpper = allUpper.at(-1)
      const dropped = lastUpper && upperLines.length > 0 && !upperLines.some((l) => l.id === lastUpper.id) ? lastUpper.lineNo : null
      const worker = lower.prev_photo_id === upper.id && lower.batch_id === upper.batch_id && lower.hint === 'auto'
      const reasons: PartLinkReason[] = []
      if (i === 1 && part.first.hasHeader) reasons.push('header_top')
      if (i === photos.length - 1 && part.hasTotal) reasons.push('total_bottom')
      if (upper.batch_id === lower.batch_id) reasons.push('same_upload')
      if (lower.hint === 'continue') reasons.push('continue_hint')
      saveLink(db, {
        upperPhotoId: upper.id,
        lowerPhotoId: lower.id,
        status: worker ? 'auto' : 'confirmed',
        strength: seam.strength,
        pairs: pairsOf(seam, upperLines, lowerLines),
        reasons,
        score: seamScore(seam),
        upperDroppedLine: dropped,
      })
    }
  }
}

/**
 * Alle offenen Teile im Bestand durchsuchen und passende nur als Vorschlag anlegen – am Bestand ändert sich
 * ohne Zutun des Nutzers nichts (PLAN.md Abschnitt 19, Schritt 9).
 */
export function suggestExistingParts(db: Database): number {
  const parts = openReceiptIds(db)
    .map((id) => partOf(db, id))
    .filter((p): p is Part => p !== null)
  let count = 0
  for (const upper of parts) {
    if (upper.hasTotal) continue
    for (const lower of parts) {
      if (lower === upper || lower.first.hasHeader) continue
      const c = evaluateSeam(db, upper, lower)
      if (c) {
        suggest(db, c)
        count++
      }
    }
  }
  return count
}
