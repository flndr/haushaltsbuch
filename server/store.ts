// Datenbankzugriffe für Bons, Fotos und Positionen.
import type {
  LineKind,
  LinkScope,
  DuplicateInfo,
  DuplicateMatch,
  Item,
  MergeCandidate,
  MergePreview,
  PartLink,
  PartLinkOrigin,
  PartLinkPair,
  PartLinkPhoto,
  PartLinkReason,
  PartLinkStatus,
  Photo,
  PhotoReading,
  PriceStatus,
  ReceiptChecks,
  ReceiptComposition,
  ReceiptDetail,
  ReceiptSeam,
  ReceiptSummary,
  RereadReason,
} from '../shared/types.ts'
import { extractionLines, type Extraction } from './ai.ts'
import {
  captureOf,
  deleteReceiptRow,
  dependentsOf,
  printedDateOf,
  refreshDuplicate,
  refreshDuplicatesAround,
  refreshReceiptDate,
} from './checks.ts'
import { config } from './config.ts'
import { EXCLUDED_ITEM_SQL, receiptExclusions } from './counting.ts'
import { db } from './db.ts'
import { productTypeOfKey } from './health.ts'
import { refHint } from './lines.ts'
import {
  captureInstant,
  compareReadings,
  convertToEuro,
  deriveReadStatus,
  discountsAlreadyDeducted,
  eurosToCents,
  findSeam,
  foreignCurrency,
  missingPartOf,
  normalizeCurrency,
  receiptStatus,
  ruleKey,
  sameMerchant,
  type Line,
} from './logic.ts'
import {
  droppedLine,
  linkBetween,
  linkIsCurrent,
  linkRow,
  mergeDirection,
  pairsOf,
  partOf,
  photoLines,
  projectedSum,
  pruneSuggestions,
  receiptSum,
  rejectLink,
  saveLink,
  seamReasons,
  seamScore,
  virtualPart,
  type LinkRow,
  type MergeDirection,
} from './parts.ts'
import { modelPath, removePhotoFiles } from './photo-files.ts'
import { relinkReceipt as relinkIn } from './relink.ts'
import type { ReceiptExclusion } from './counting.ts'
import { moveReceiptCosts } from './usage.ts'

export interface PhotoRow {
  id: number
  batch_id: string
  seq: number
  hint: 'auto' | 'continue' | 'new'
  /** Modellfassung in uploads/ (PLAN.md Abschnitt 24) – das Bild, das das Modell bekommt */
  file: string
  /** Original in originals/, wie der Browser es geschickt hat; null bei Fotos von vor Schritt 15 */
  original_file: string | null
  /** Vorschau in previews/; null = noch nicht gemacht (Fotos von vor Schritt 15 bekommen sie beim ersten Abruf) */
  preview_file: string | null
  original_name: string
  status: Photo['status']
  error: string | null
  receipt_id: number | null
  position: number | null
  /** gültiges Leseergebnis als JSON (vor Schema v3 im alten Format) */
  extraction: string | null
  /** Modell, dessen Ergebnis gilt */
  read_model: string | null
  /** Modell, das nachgelesen hat; null = nicht nachgelesen */
  reread_model: string | null
  /** JSON StoredReread */
  reread: string | null
  /** Lage der gelesenen Zeilen, geprüft (JSON Array<LinePosition | null>, PLAN.md Abschnitt 21); null = unbekannt */
  line_positions: string | null
  /** Suche nach der Lage: null = nicht gefragt, error = gescheitert oder unplausibel (keine Wiederholung) */
  locate_status: 'queued' | 'done' | 'error' | null
  /** EXIF DateTimeOriginal der Originaldatei */
  taken_at: string | null
  /** File.lastModified aus dem Browser (ISO) */
  client_modified_at: string | null
  /** SHA-256 der Originaldatei (Duplikate Stufe 1); null bei Fotos von vor dieser Angabe */
  file_sha256: string | null
  /** vorheriges Foto derselben Serie (Upload); null = erstes Foto */
  prev_photo_id: number | null
  /** Nachlesen nachholen (Regel 2, PLAN.md Abschnitt 22); null = hat nie auf ein Nachbarfoto gewartet */
  catch_up: 'waiting' | 'queued' | 'settled' | 'skipped' | 'done' | null
  /** Zeile (line_no), deren unsicherer Preis auf das Nachbarfoto wartet */
  catch_up_line: number | null
  created_at: string
}

/** Was zum Nachlesen gespeichert wird (photos.reread). */
export interface StoredReread {
  reasons: RereadReason[]
  winner: 'first' | 'reread'
  error: string | null
  /** die andere, nicht gültige Lesung */
  other: Extraction | null
  /**
   * Nachgeholtes Nachlesen einer Randzeile (PLAN.md Abschnitt 22): Es gilt weiter die erste Lesung, nur für Zeile
   * `lineNo` (in der anderen Lesung `otherLineNo`) gilt der Preis der zweiten, wenn `adopted`. `firstCents` und
   * `firstPriceStatus` sind die Werte der Position davor.
   */
  catchUp?: {
    /** null nur, wenn beim Zuordnen keine eindeutige Randzeile zu finden war (sollte nie vorkommen) */
    lineNo: number | null
    otherLineNo: number | null
    adopted: boolean
    firstCents: number | null
    firstPriceStatus: PriceStatus | null
  }
}

export function photoRow(id: number): PhotoRow | null {
  return db.prepare('SELECT * FROM photos WHERE id = ?').get(id) as PhotoRow | null
}

/**
 * Adresse eines Bildes: Modellfassung (`image`) oder Vorschau (`preview`). Mit dem Dateinamen als `v`, weil der Browser
 * die Bilder einen Tag lang zwischenspeichert und eine ID nach dem Löschen des neuesten Fotos wieder vergeben wird:
 * Ein neues Foto bekommt so immer eine neue Adresse.
 */
export function photoUrl(photo: { id: number; file: string }, kind: 'image' | 'preview' = 'image'): string {
  return `/api/photos/${photo.id}/${kind}?v=${encodeURIComponent(photo.file.replace(/\.jpg$/, ''))}`
}

export function toPhoto(row: PhotoRow): Photo {
  const read = row.extraction ? (JSON.parse(row.extraction) as Partial<Extraction>) : null
  const captured = captureInstant({ takenAt: row.taken_at, modifiedAt: row.client_modified_at })
  return {
    id: row.id,
    position: row.position,
    status: row.status,
    error: row.error,
    imageUrl: photoUrl(row),
    previewUrl: photoUrl(row, 'preview'),
    reading: photoReading(row),
    batchId: row.batch_id,
    hasHeader: read ? read.hasHeader !== false : null,
    hasTotal: read ? read.hasTotal === true && read.total != null : null,
    takenAt: row.taken_at,
    capturedAt: captured === null ? null : new Date(captured).toISOString(),
    lineCount: (db.prepare('SELECT count(*) AS n FROM items WHERE photo_id = ?').get(row.id) as { n: number }).n,
  }
}

export function forCompare(e: Extraction) {
  return {
    lines: e.lines.map((l) => ({ rawText: l.rawText, priceCents: eurosToCents(l.price) })),
    totalCents: e.total === null ? null : eurosToCents(e.total),
  }
}

/** Modell, Nachlesen und die Preisunterschiede zwischen beiden Lesungen eines Fotos. */
function photoReading(row: PhotoRow): PhotoReading {
  const info = row.reread ? (JSON.parse(row.reread) as StoredReread) : null
  let differences: PhotoReading['differences'] = []
  if (info?.other && row.extraction) {
    const chosen = forCompare(JSON.parse(row.extraction) as Extraction)
    const other = forCompare(info.other)
    // Nachgeholt: Für diese eine Zeile gilt der Preis der zweiten Lesung, die andere ist dort die erste.
    const c = info.catchUp
    if (c?.adopted && c.lineNo !== null && c.otherLineNo !== null && chosen.lines[c.lineNo] && other.lines[c.otherLineNo]) {
      const first = chosen.lines[c.lineNo]!.priceCents
      chosen.lines[c.lineNo] = { ...chosen.lines[c.lineNo]!, priceCents: other.lines[c.otherLineNo]!.priceCents }
      other.lines[c.otherLineNo] = { ...other.lines[c.otherLineNo]!, priceCents: first }
    }
    const diffs = compareReadings(chosen, other)
    if (diffs.length > 0) {
      const ids = new Map(
        (db.prepare('SELECT id, line_no FROM items WHERE photo_id = ?').all(row.id) as Array<{ id: number; line_no: number }>).map(
          (r) => [r.line_no, r.id],
        ),
      )
      differences = diffs.map(({ lineNo, ...d }) => ({ ...d, itemId: lineNo === null ? null : (ids.get(lineNo) ?? null) }))
    }
  }
  return {
    model: row.read_model,
    rereadModel: row.reread_model,
    rereadReasons: info?.reasons ?? [],
    winner: info?.winner ?? null,
    rereadError: info?.error ?? null,
    differences,
    catchUp: catchUpReading(row, info),
  }
}

/** Was beim nachgeholten Nachlesen mit der wartenden Randzeile geschah (PLAN.md Abschnitt 22). */
function catchUpReading(row: PhotoRow, info: StoredReread | null): PhotoReading['catchUp'] {
  const c = info?.catchUp
  if (!c || !row.extraction) return null
  const first = JSON.parse(row.extraction) as Extraction
  const line = c.lineNo === null ? undefined : first.lines[c.lineNo]
  const second = info.other && c.otherLineNo !== null ? extractionLines(info.other)[c.otherLineNo] : undefined
  const item =
    c.lineNo === null ? null : (db.prepare('SELECT id FROM items WHERE photo_id = ? AND line_no = ?').get(row.id, c.lineNo) as { id: number } | null)
  return {
    edge: c.lineNo === 0 && first.lines.length > 1 ? 'top' : 'bottom',
    itemId: item?.id ?? null,
    rawText: line?.rawText ?? null,
    adopted: c.adopted,
    firstCents: c.firstCents,
    secondCents: second?.priceCents ?? null,
  }
}

/** Die Modellfassung eines Fotos (uploads/): das Bild, das das Modell bekommt (PLAN.md Abschnitt 24). */
export function photoFile(row: PhotoRow): string {
  return modelPath(row)
}

/** Spalten einer Position im Format von `Item`; `alias` ist der Tabellenname in Abfragen mit JOIN. */
export function itemColumns(alias = 'items'): string {
  const a = alias + '.'
  return `${a}id, ${a}receipt_id AS receiptId, ${a}photo_id AS photoId, ${a}raw_text AS rawText, ${a}name,
  ${a}price_cents AS priceCents, ${a}quantity, ${a}price_original_cents AS originalPriceCents, ${a}category_id AS categoryId,
  ${a}suggested_category_id AS suggestedCategoryId, ${a}confidence, ${a}read_status AS readStatus, ${a}note,
  ${a}kind, ${a}parent_id AS parentId, ${a}link_scope AS linkScope, ${a}link_source AS linkSource,
  ${a}category_source AS categorySource,
  ${a}name_source AS nameSource, ${a}text_status AS textStatus, ${a}price_status AS priceStatus,
  ${a}health, ${a}health_source AS healthSource, ${a}suggested_health AS suggestedHealth,
  ${a}health_confidence AS healthConfidence, ${a}product_type AS productType`
}

/** Bezüge von Rabatt und Pfand eines Bons neu berechnen (nach jeder Änderung). */
export function relinkReceipt(receiptId: number): void {
  relinkIn(db, receiptId)
}

export function getItem(id: number): Item | null {
  return db.prepare(`SELECT ${itemColumns()} FROM items WHERE id = ?`).get(id) as Item | null
}

/** Offen = Artikel ohne Kategorie oder Rabatt mit unklarem Bezug (SQL-Bedingung auf items). */
export const OPEN_ITEM_SQL = (a: string) =>
  `((${a}.kind = 'item' AND ${a}.category_id IS NULL) OR (${a}.kind = 'discount' AND ${a}.link_scope = 'open'))`

/**
 * Offene Gesundheit (SQL-Bedingung auf items): Das Modell war unsicher und hat nur einen Vorschlag
 * gemacht. Nicht bei ausgeschlossenen Artikeln – sie zählen nirgends, auch nicht in der Gesundheit.
 */
export const HEALTH_OPEN_SQL = (a: string) =>
  `(${a}.kind = 'item' AND ${a}.health IS NULL AND ${a}.suggested_health IS NOT NULL AND NOT ${EXCLUDED_ITEM_SQL(a)})`

/**
 * Bon zählt in Auswertungen mit (SQL-Bedingung auf receipts): kein (möglicher) Duplikat und Beträge
 * in Euro oder schon umgerechnet (PLAN.md Abschnitte 5 und 6). Was dazu ausgeschlossen ist
 * (Abschnitt 14), entscheidet counting.ts.
 */
export { COUNTED_SQL } from './checks.ts'

const SUMMARY_SQL = `
SELECT r.id, r.merchant, r.date, r.time, r.printed_total_cents AS printedTotalCents,
  coalesce(i.total, 0) AS itemsTotalCents,
  coalesce(i.n, 0) AS itemCount,
  coalesce(i.lines, 0) AS lineCount,
  coalesce(i.unclassified, 0) AS unclassifiedCount,
  coalesce(i.open, 0) AS openCount,
  coalesce(i.problems, 0) AS problemCount,
  (SELECT count(*) FROM photos p WHERE p.receipt_id = r.id) AS photoCount,
  EXISTS (SELECT 1 FROM photos p WHERE p.receipt_id = r.id AND p.status <> 'done') AS pending,
  r.date_source AS dateSource, r.date_issue AS dateIssue, r.duplicate_of AS duplicateOf, r.duplicate_match AS duplicateMatch,
  r.currency, r.euro_cents AS euroCents, r.excluded, r.origin,
  -- Kopf auf dem ersten Foto laut Lesung; ohne Lesung gilt er als vorhanden („Teil fehlt?“)
  coalesce((SELECT json_extract(p.extraction, '$.hasHeader') FROM photos p WHERE p.receipt_id = r.id ORDER BY p.position, p.id LIMIT 1), 1) AS firstHasHeader
FROM receipts r
LEFT JOIN (
  SELECT receipt_id, sum(price_cents) AS total, sum(kind = 'item') AS n, count(*) AS lines,
    sum(${OPEN_ITEM_SQL('items')}) AS unclassified, sum(${OPEN_ITEM_SQL('items')} OR ${HEALTH_OPEN_SQL('items')}) AS open,
    sum(read_status <> 'ok') AS problems
  FROM items WHERE overlap = 0 GROUP BY receipt_id
) i ON i.receipt_id = r.id`

type SummaryRow = Omit<
  ReceiptSummary,
  'status' | 'statusReason' | 'reasons' | 'counted' | 'excluded' | 'fullyExcluded' | 'excludedCents' | 'excludedItemCount' | 'missingPart'
> & {
  time: string | null
  lineCount: number
  pending: number
  duplicateMatch: DuplicateMatch | null
  euroCents: number | null
  excluded: number
  firstHasHeader: number
}

const NOTHING_EXCLUDED: ReceiptExclusion = { fullyExcluded: false, excludedCents: 0, excludedItemCount: 0, lines: [] }

function toSummary(row: SummaryRow, exclusion: ReceiptExclusion): ReceiptSummary & { time: string | null } {
  const { lineCount, pending, duplicateMatch, euroCents, excluded, firstHasHeader, ...rest } = row
  const foreign = foreignCurrency(row.currency, euroCents)
  const status = receiptStatus({
    printedTotalCents: row.printedTotalCents,
    itemsTotalCents: row.itemsTotalCents,
    // Für die Summenprüfung zählen alle Zeilen; auch ein reiner Leergutbon hat Positionen.
    itemCount: lineCount,
    problemCount: row.problemCount,
    pending: pending === 1,
    duplicate: row.duplicateOf !== null ? (duplicateMatch ?? 'possible') : null,
    foreignCurrency: foreign,
    dateIssue: row.dateIssue,
    manual: row.origin === 'manual',
  })
  return {
    ...rest,
    // Ausgeschlossenes muss nie eingeordnet werden.
    unclassifiedCount: exclusion.fullyExcluded ? 0 : row.unclassifiedCount,
    openCount: exclusion.fullyExcluded ? 0 : row.openCount,
    ...status,
    counted: row.duplicateOf === null && foreign === null,
    excluded: excluded === 1,
    fullyExcluded: exclusion.fullyExcluded,
    excludedCents: exclusion.excludedCents,
    excludedItemCount: exclusion.excludedItemCount,
    missingPart:
      row.photoCount === 0
        ? null
        : missingPartOf({ firstHasHeader: firstHasHeader !== 0, printedTotalCents: row.printedTotalCents, itemsTotalCents: row.itemsTotalCents, lineCount }),
  }
}

export function listReceipts(where = '', params: Array<string | number> = []): ReceiptSummary[] {
  const rows = db
    .prepare(`${SUMMARY_SQL} ${where} ORDER BY coalesce(r.date, date(r.created_at)) DESC, r.id DESC`)
    .all(...params) as SummaryRow[]
  const exclusions = receiptExclusions(
    db,
    rows.map((r) => r.id),
  )
  return rows.map((row) => {
    const { time: _time, ...summary } = toSummary(row, exclusions.get(row.id) ?? NOTHING_EXCLUDED)
    return summary
  })
}

/** Bild-Adresse des ersten Fotos eines Bons; null = keins. */
function firstPhotoUrl(receiptId: number): string | null {
  const photo = db.prepare('SELECT id, file FROM photos WHERE receipt_id = ? ORDER BY position, id LIMIT 1').get(receiptId) as {
    id: number
    file: string
  } | null
  return photo ? photoUrl(photo) : null
}

/** Angaben zum Nachsehen von Datum, Duplikat und Währung (Bon-Detail und Prüfliste). */
export function receiptChecks(id: number): ReceiptChecks {
  const row = db
    .prepare(
      `SELECT date_text, date_candidates, duplicate_of, duplicate_match, euro_cents, printed_total_original_cents
       FROM receipts WHERE id = ?`,
    )
    .get(id) as {
    date_text: string | null
    date_candidates: string | null
    duplicate_of: number | null
    duplicate_match: DuplicateMatch | null
    euro_cents: number | null
    printed_total_original_cents: number | null
  } | null
  const capture = captureOf(db, id, config.timeZone)
  let duplicate: DuplicateInfo | null = null
  if (row?.duplicate_of != null) {
    const other = listReceipts('WHERE r.id = ?', [row.duplicate_of])[0]
    if (other) {
      duplicate = {
        receiptId: other.id,
        merchant: other.merchant,
        date: other.date,
        totalCents: other.printedTotalCents ?? other.itemsTotalCents,
        match: row.duplicate_match ?? 'possible',
        photoUrl: firstPhotoUrl(other.id),
        ownPhotoUrl: firstPhotoUrl(id),
      }
    }
  }
  return {
    dateText: row?.date_text ?? null,
    dateCandidates: row?.date_candidates ? (JSON.parse(row.date_candidates) as string[]) : [],
    capturedOn: capture?.day ?? null,
    capturedSource: capture?.source ?? null,
    duplicate,
    euroCents: row?.euro_cents ?? null,
    originalTotalCents: row?.printed_total_original_cents ?? null,
  }
}

export function getReceipt(id: number): ReceiptDetail | undefined {
  const row = db.prepare(`${SUMMARY_SQL} WHERE r.id = ?`).get(id) as SummaryRow | null
  if (!row) return undefined
  const photos = db.prepare('SELECT * FROM photos WHERE receipt_id = ? ORDER BY position').all(id) as PhotoRow[]
  const items = db
    .prepare(
      `SELECT ${itemColumns('i')} FROM items i WHERE i.receipt_id = ? AND i.overlap = 0
       ORDER BY (SELECT position FROM photos p WHERE p.id = i.photo_id), i.line_no, i.id`,
    )
    .all(id) as Item[]
  const meta = db
    .prepare(
      `SELECT merchant_type AS merchantType, date_status AS dateStatus,
         receipt_number AS receiptNumber, tse_number AS tseNumber FROM receipts WHERE id = ?`,
    )
    .get(id) as Pick<ReceiptDetail, 'merchantType' | 'dateStatus' | 'receiptNumber' | 'tseNumber'>
  const exclusion = receiptExclusions(db, [id]).get(id) ?? NOTHING_EXCLUDED
  return {
    ...toSummary(row, exclusion),
    ...meta,
    ...receiptChecks(id),
    discountsIncluded: inEuro(row) ? discountsAlreadyDeducted(items, row.printedTotalCents) : null,
    photos: photos.map(toPhoto),
    items,
    excludedLines: exclusion.lines,
    composition: compositionOf(id, photos),
  }
}

/** Beträge in Euro und nie umgerechnet – nur dann lassen sich Preise einfach um ihren Rabatt erhöhen. */
const inEuro = (row: { currency: string | null; euroCents: number | null }) => (row.currency === null || row.currency === 'EUR') && row.euroCents === null

/**
 * „Rabatte sind schon abgezogen“ (`discountsAlreadyDeducted`): erhöht den Preis jedes Artikels um seinen Rabatt.
 * Der gelesene Preis war schon der nach dem Nachlass; danach steht der Artikel mit dem Preis davor da, der Rabatt
 * bleibt als Zeile (die Ersparnis stimmt), und die Zeilen ergeben die gedruckte Summe. Wirft, wenn die Rechnung
 * nicht (mehr) aufgeht. Gibt die Zahl der Rabatte zurück.
 */
export function applyDiscountsIncluded(receiptId: number): number {
  const receipt = db.prepare('SELECT printed_total_cents AS printedTotalCents, currency, euro_cents AS euroCents FROM receipts WHERE id = ?').get(receiptId) as {
    printedTotalCents: number | null
    currency: string | null
    euroCents: number | null
  } | null
  const lines = db
    .prepare('SELECT id, kind, price_cents AS priceCents, parent_id AS parentId, link_scope AS linkScope FROM items WHERE receipt_id = ? AND overlap = 0')
    .all(receiptId) as Array<{ id: number; kind: LineKind; priceCents: number; parentId: number | null; linkScope: LinkScope | null }>
  const found = receipt && inEuro(receipt) ? discountsAlreadyDeducted(lines, receipt.printedTotalCents) : null
  if (!found) throw new SumFixError('Die Summe weicht nicht genau um die Rabatte ab – bitte die Zeilen einzeln prüfen')
  const raise = db.prepare('UPDATE items SET price_cents = price_cents + ? WHERE id = ? AND receipt_id = ?')
  for (const l of lines) if (l.kind === 'discount' && l.priceCents < 0) raise.run(-l.priceCents, l.parentId!, receiptId)
  relinkReceipt(receiptId)
  refreshDuplicatesAround(db, receiptId)
  return found.count
}

export class SumFixError extends Error {}

const parseJson = <T>(value: string): T => JSON.parse(value) as T

/**
 * Fotos eines Bons von oben nach unten und je Nahtstelle die Zeilenpaare und die Herkunft. Fehlt die
 * gespeicherte Verbindung (sollte seit Schritt 11 nicht vorkommen), werden die Paare aus den Zeilen
 * berechnet und die Nahtstelle gilt als von der App erkannt.
 */
/** Wer verbunden hat; ohne gemeinsame Zeile eigens gekennzeichnet. */
function originOf(status: PartLinkStatus, pairs: PartLinkPair[]): PartLinkOrigin | null {
  if (status === 'auto') return 'auto'
  if (status !== 'confirmed') return null
  return pairs.length === 0 ? 'user_no_overlap' : 'user'
}

function compositionOf(receiptId: number, photos: PhotoRow[]): ReceiptComposition {
  const seams = photos.slice(1).map((lower, i): ReceiptSeam => {
    const upper = photos[i]!
    const link = linkBetween(db, upper.id, lower.id)
    const hiddenLines = (db.prepare('SELECT count(*) AS n FROM items WHERE photo_id = ? AND overlap = 1').get(lower.id) as { n: number }).n
    if (link && (link.status === 'auto' || link.status === 'confirmed')) {
      const pairs = parseJson<PartLinkPair[]>(link.pairs)
      return {
        linkId: link.id,
        upperPhotoId: upper.id,
        lowerPhotoId: lower.id,
        origin: originOf(link.status, pairs)!,
        pairs,
        reasons: parseJson<PartLinkReason[]>(link.reasons),
        strength: link.strength,
        createdAt: link.created_at,
        decidedAt: link.decided_at,
        hiddenLines: hiddenLines + (link.upper_dropped_line === null ? 0 : 1),
      }
    }
    const upperLines = photoLines(db, upper.id)
    const lowerLines = photoLines(db, lower.id, true)
    const seam = findSeam(upperLines, lowerLines)
    return {
      linkId: null,
      upperPhotoId: upper.id,
      lowerPhotoId: lower.id,
      origin: 'auto',
      pairs: pairsOf(seam, upperLines, lowerLines),
      reasons: [],
      strength: seam.strength,
      createdAt: null,
      decidedAt: null,
      hiddenLines,
    }
  })
  const first = photos[0]
  const last = photos.at(-1)
  const suggested = first && last
    ? (db
        .prepare("SELECT id, upper_photo_id, lower_photo_id FROM part_links WHERE status = 'suggested' AND (upper_photo_id = ? OR lower_photo_id = ?) ORDER BY id")
        .all(last.id, first.id) as Array<Pick<LinkRow, 'id' | 'upper_photo_id' | 'lower_photo_id'>>)
        .filter((l) => linkIsCurrent(db, l))
        .map((l) => l.id)
    : []
  return { photoIds: photos.map((p) => p.id), seams, sumCheck: receiptSum(db, receiptId), suggestedLinkIds: suggested }
}

function lastPhotoOf(receiptId: number): PhotoRow | null {
  return db.prepare('SELECT * FROM photos WHERE receipt_id = ? ORDER BY position DESC LIMIT 1').get(receiptId) as
    | PhotoRow
    | null
}

/**
 * Überlappung zwischen dem letzten Foto eines Bons und einem neuen Foto (`findSeam`, ab 8 Zeilen mit
 * einzelnen Lesefehlern); `prevItems` = Artikelzeilen des letzten Fotos (überlappen alle, wiederholt das
 * neue Foto das ganze, siehe `belongsToPrevious`).
 */
export function overlapWithReceipt(receiptId: number, next: Line[]) {
  const last = lastPhotoOf(receiptId)
  const prev = last ? photoLines(db, last.id) : []
  const seam = findSeam(prev, next)
  return { ...seam.overlap, strength: seam.strength, prevItems: prev.filter((l) => (l.kind ?? 'item') === 'item').length }
}

/**
 * Kopf- und Summendaten eines Bons aus den Leseergebnissen seiner Fotos neu ableiten. Das Datum
 * entscheidet `refreshReceiptDate` (checks.ts); ein vom Nutzer gesetztes Datum bleibt.
 */
export function refreshReceiptMeta(receiptId: number): void {
  const photos = db
    .prepare('SELECT extraction FROM photos WHERE receipt_id = ? AND extraction IS NOT NULL ORDER BY position')
    .all(receiptId) as Array<{ extraction: string }>
  // Ältere Fotos haben das Leseergebnis vor Schema v3: neue Felder fehlen dort.
  const extractions = photos.map((p) => JSON.parse(p.extraction) as Partial<Extraction>)
  type Key = 'merchant' | 'merchantType' | 'time' | 'currency'
  const first = <K extends Key>(key: K) => extractions.find((e) => e[key])?.[key] ?? null
  const last = <K extends 'receiptNumber' | 'tseTransactionNumber'>(key: K) => extractions.findLast((e) => e[key])?.[key] ?? null
  const withTotal = extractions.findLast((e) => e.hasTotal && e.total != null)
  const printed = printedDateOf(extractions)
  db.prepare(
    `UPDATE receipts SET merchant = ?, merchant_type = ?, date_text = ?, date_status = ?, time = ?,
       printed_total_cents = ?, receipt_number = ?, tse_number = ?, currency = ? WHERE id = ?`,
  ).run(
    first('merchant'),
    first('merchantType'),
    printed.dateText,
    printed.dateStatus,
    first('time'),
    withTotal ? eurosToCents(withTotal.total!) : null,
    last('receiptNumber'),
    last('tseTransactionNumber'),
    normalizeCurrency(first('currency')),
    receiptId,
  )
  refreshReceiptDate(db, receiptId, { ...printed, date: validDate(printed.date) }, config.timeZone)
}

export function validDate(value: string | null | undefined): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  return Number.isNaN(Date.parse(value)) ? null : value
}

export function createReceipt(): number {
  return Number(db.prepare('INSERT INTO receipts DEFAULT VALUES').run().lastInsertRowid)
}

/**
 * Hängt ein gelesenes Foto an einen Bon an und legt seine Zeilen als Positionen an.
 * Zeilen, die schon auf dem vorherigen Foto stehen, werden als Überlappung markiert statt
 * gelöscht – so bleiben sie erhalten, falls der Bon später wieder getrennt wird. Die Nahtstelle wird als
 * Verbindung gespeichert (part_links, Zustand `link.status`, Standard auto).
 *
 * `checkDuplicates: false`: Duplikate prüft der Aufrufer selbst, nachdem alle Teile zusammengesetzt sind
 * (Worker, PLAN.md Abschnitt 19) – sonst gälte ein kurzer oberer Teil als Teilfoto des unteren.
 * Gibt die IDs der neuen, sichtbaren Positionen zurück.
 */
export function attachPhoto(
  photoId: number,
  receiptId: number,
  extraction: Extraction,
  opts: { checkDuplicates?: boolean; link?: { status: 'auto' | 'confirmed'; reasons?: PartLinkReason[] } } = {},
): number[] {
  // Neue Zeilen kommen in der Belegwährung; eine Umrechnung gilt dann nicht mehr.
  revertConversion(receiptId)
  const lines = extractionLines(extraction)
  const last = lastPhotoOf(receiptId)
  const prevLines = last ? photoLines(db, last.id) : []
  const seam = findSeam(prevLines, lines)
  if (seam.overlap.dropPrevLast) {
    db.prepare('UPDATE items SET overlap = 1 WHERE id = ?').run(prevLines.at(-1)!.id)
  }
  const upperPart = last ? partOf(db, receiptId) : null
  const reasons = upperPart
    ? seamReasons(upperPart, virtualPart(db, photoId, { hasHeader: extraction.hasHeader, hasTotal: extraction.hasTotal && extraction.total !== null, merchant: extraction.merchant }, lines))
    : []
  db.prepare('UPDATE photos SET receipt_id = ?, position = ? WHERE id = ?').run(
    receiptId,
    last ? last.position! + 1 : 0,
    photoId,
  )
  const insert = db.prepare(
    `INSERT INTO items (receipt_id, photo_id, line_no, raw_text, rule_key, name, price_cents, quantity, read_status, note, overlap,
       kind, ref_line_no, ref_hint, applies_to_receipt, name_source, text_status, price_status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  // Zeilenart und Vorzeichen nach dem Sicherheitsnetz (normalizeKind), siehe extractionLines.
  const kinds = lines.map((l) => l.kind)
  const newIds: number[] = []
  extraction.lines.forEach((line, i) => {
    const isOverlap = i < seam.overlap.skipNext
    const normalized = lines[i]!
    // Der Bezug ist ein Index in den Zeilen dieses Fotos, also eine line_no desselben Fotos. Als
    // Richtung (ref_hint) übersteht er das Zusammensetzen mehrerer Fotos.
    const ref = line.belongsTo !== null && line.belongsTo >= 0 && line.belongsTo < extraction.lines.length && line.belongsTo !== i ? line.belongsTo : null
    const result = insert.run(
      receiptId,
      photoId,
      i,
      line.rawText,
      ruleKey(line.rawText),
      line.name || line.rawText,
      normalized.priceCents,
      line.quantity,
      deriveReadStatus(line.textStatus, line.priceStatus),
      line.note,
      isOverlap ? 1 : 0,
      normalized.kind,
      ref,
      refHint(kinds, i, ref, line.appliesToReceipt).hint,
      line.appliesToReceipt ? 1 : 0,
      line.nameSource,
      line.textStatus,
      line.priceStatus,
    )
    if (!isOverlap) newIds.push(Number(result.lastInsertRowid))
  })
  if (last) {
    // Verbindung mit den gespeicherten Positionen (IDs).
    saveLink(db, {
      upperPhotoId: last.id,
      lowerPhotoId: photoId,
      status: opts.link?.status ?? 'auto',
      strength: seam.strength,
      pairs: pairsOf(seam, prevLines, photoLines(db, photoId, true)),
      reasons: [...reasons, ...(opts.link?.reasons ?? [])],
      score: seamScore(seam),
      upperDroppedLine: droppedLine(seam, prevLines),
    })
    pruneSuggestions(db)
  }
  refreshReceiptMeta(receiptId)
  relinkReceipt(receiptId)
  if (opts.checkDuplicates !== false) refreshDuplicate(db, receiptId)
  return newIds
}

/** Macht aus einem Foto und allen folgenden einen eigenen Bon. */
export function splitReceipt(receiptId: number, photoId: number): number {
  const photos = db.prepare('SELECT * FROM photos WHERE receipt_id = ? ORDER BY position').all(receiptId) as PhotoRow[]
  const index = photos.findIndex((p) => p.id === photoId)
  if (index < 1) throw new Error('Dieses Foto lässt sich nicht abtrennen')
  const moved = photos.slice(index)
  // Die Nahtstelle merken: Ein vom Nutzer getrenntes Paar wird nie wieder verbunden (PLAN.md Abschnitt 19).
  const upper = photos[index - 1]!
  const link = linkBetween(db, upper.id, moved[0]!.id)
  saveLink(db, {
    upperPhotoId: upper.id,
    lowerPhotoId: moved[0]!.id,
    status: 'rejected',
    strength: link?.strength ?? null,
    pairs: link ? (JSON.parse(link.pairs) as PartLinkPair[]) : [],
    reasons: link ? (JSON.parse(link.reasons) as PartLinkReason[]) : [],
    score: link?.score ?? 0,
    upperDroppedLine: null,
  })
  // Eine beim Zusammensetzen ausgeblendete, angeschnittene letzte Zeile oben gehört wieder dazu.
  if (link?.upper_dropped_line != null) {
    db.prepare('UPDATE items SET overlap = 0 WHERE photo_id = ? AND line_no = ?').run(upper.id, link.upper_dropped_line)
  }
  // Der Euro-Betrag galt für den ganzen Bon; nach dem Trennen muss er neu eingetragen werden.
  revertConversion(receiptId)
  const newId = createReceipt()
  // Ein ausgeschlossener Bon bleibt es auch in seinen Teilen: Nichts zählt ohne Zutun des Nutzers mit.
  db.prepare('UPDATE receipts SET excluded = (SELECT excluded FROM receipts WHERE id = ?) WHERE id = ?').run(receiptId, newId)
  moved.forEach((p, i) => {
    db.prepare('UPDATE photos SET receipt_id = ?, position = ? WHERE id = ?').run(newId, i, p.id)
    db.prepare('UPDATE items SET receipt_id = ? WHERE photo_id = ?').run(newId, p.id)
  })
  // Die Überlappung am Schnitt gab es nur wegen der Zusammenführung. Eine letzte Zeile, für die das Foto darunter
  // gilt, bleibt ausgeblendet: Diese Nahtstelle besteht weiter.
  const below = moved[1] ? linkBetween(db, moved[0]!.id, moved[1].id) : null
  db.prepare('UPDATE items SET overlap = 0 WHERE photo_id = ? AND line_no IS NOT ?').run(moved[0]!.id, below?.upper_dropped_line ?? null)
  refreshReceiptMeta(receiptId)
  refreshReceiptMeta(newId)
  relinkReceipt(receiptId)
  relinkReceipt(newId)
  pruneSuggestions(db)
  refreshDuplicatesAround(db, receiptId)
  refreshDuplicate(db, newId)
  return newId
}

export interface MergeOptions {
  /** Welcher Teil oben ist; Standard: `mergeDirection` (Überlappung, Kopf, Summe). */
  direction?: Pick<MergeDirection, 'upper' | 'lower'>
  /** auto = von der App sicher erkannt (Worker); confirmed = vom Nutzer (Standard) */
  status?: 'auto' | 'confirmed'
  /** false: Duplikate prüft der Aufrufer, nachdem alle Teile zusammengesetzt sind (Worker) */
  checkDuplicates?: boolean
}

/**
 * Führt zwei Bons zu einem zusammen; es bleibt `targetId`, `sourceId` wird aufgelöst. Welcher Teil oben ist,
 * entscheidet `mergeDirection`, wenn `direction` fehlt: Der Teil mit Kopf kommt oben, der mit Summe unten,
 * sonst die Richtung mit gleichen Zeilen; sonst wie früher `sourceId` unten an `targetId`. Die
 * Wiederholungen am Anfang des unteren Teils werden als Überlappung markiert (nie gelöscht), die
 * Nahtstelle als Verbindung gespeichert. Gibt die Bons zurück, die ein Original suchen müssen, wenn
 * `checkDuplicates` false ist.
 */
export function mergeReceipts(sourceId: number, targetId: number, opts: MergeOptions = {}): number[] {
  const { upper, lower } = opts.direction ?? mergeDirection(db, sourceId, targetId)
  revertConversion(sourceId)
  revertConversion(targetId)
  const upperPhotos = db.prepare('SELECT * FROM photos WHERE receipt_id = ? ORDER BY position, id').all(upper) as PhotoRow[]
  const lowerPhotos = db.prepare('SELECT * FROM photos WHERE receipt_id = ? ORDER BY position, id').all(lower) as PhotoRow[]
  const upperLast = upperPhotos.at(-1)
  const lowerFirst = lowerPhotos[0]
  if (upperLast && lowerFirst) {
    const upperPart = partOf(db, upper)!
    const lowerPart = partOf(db, lower)!
    const upperLines = photoLines(db, upperLast.id)
    const lowerLines = photoLines(db, lowerFirst.id)
    const seam = findSeam(upperLines, lowerLines)
    const hide = db.prepare('UPDATE items SET overlap = 1 WHERE id = ?')
    if (seam.overlap.dropPrevLast) hide.run(upperLines.at(-1)!.id)
    for (const line of lowerLines.slice(0, seam.overlap.skipNext)) hide.run(line.id)
    saveLink(db, {
      upperPhotoId: upperLast.id,
      lowerPhotoId: lowerFirst.id,
      status: opts.status ?? 'confirmed',
      strength: seam.strength,
      pairs: pairsOf(seam, upperLines, lowerLines),
      reasons: seamReasons(upperPart, lowerPart),
      score: seamScore(seam),
      upperDroppedLine: droppedLine(seam, upperLines),
    })
  }
  ;[...upperPhotos, ...lowerPhotos].forEach((p, position) => {
    db.prepare('UPDATE photos SET receipt_id = ?, position = ? WHERE id = ?').run(targetId, position, p.id)
  })
  db.prepare('UPDATE items SET receipt_id = ? WHERE receipt_id = ?').run(targetId, sourceId)
  // War einer der beiden Bons ausgeschlossen, ist es der zusammengeführte auch (zurücknehmen geht mit einem Klick).
  db.prepare('UPDATE receipts SET excluded = max(excluded, (SELECT excluded FROM receipts WHERE id = ?)) WHERE id = ?').run(sourceId, targetId)
  moveReceiptCosts(db, sourceId, targetId)
  // Duplikate des aufgelösten Bons suchen danach neu (sonst zählten sie still wieder mit).
  const orphans = dependentsOf(db, sourceId)
  db.prepare('DELETE FROM receipts WHERE id = ?').run(sourceId)
  refreshReceiptMeta(targetId)
  relinkReceipt(targetId)
  pruneSuggestions(db)
  if (opts.checkDuplicates === false) return orphans
  refreshDuplicatesAround(db, targetId)
  for (const id of orphans) refreshDuplicate(db, id)
  return []
}

// ---- Verbindungen zwischen Teilen langer Bons (PLAN.md Abschnitt 19) -----------------------------

function partLinkPhoto(photoId: number): PartLinkPhoto {
  const row = photoRow(photoId)!
  const photo = toPhoto(row)
  const receipt = row.receipt_id === null ? undefined : listReceipts('WHERE r.id = ?', [row.receipt_id])[0]
  return {
    photoId,
    imageUrl: photo.imageUrl,
    previewUrl: photo.previewUrl,
    batchId: row.batch_id,
    hasHeader: photo.hasHeader !== false,
    hasTotal: photo.hasTotal === true,
    takenAt: photo.takenAt,
    capturedAt: photo.capturedAt,
    lineCount: photo.lineCount,
    receiptId: row.receipt_id,
    merchant: receipt?.merchant ?? null,
    date: receipt?.date ?? null,
    dateEstimated: receipt?.dateSource === 'photo' || receipt?.dateSource === 'file' || receipt?.dateSource === 'upload',
    printedTotalCents: receipt?.printedTotalCents ?? null,
    itemsTotalCents: receipt?.itemsTotalCents ?? 0,
    photoCount: receipt?.photoCount ?? 0,
    missingPart: receipt?.missingPart ?? null,
  }
}

const EMPTY_SUM = { printedCents: null, linesCents: 0, differenceCents: null, hiddenLines: 0, hiddenCents: 0, spendingCents: 0, hiddenSpendingCents: 0 }

function toPartLink(row: LinkRow): PartLink {
  const upper = partLinkPhoto(row.upper_photo_id)
  const lower = partLinkPhoto(row.lower_photo_id)
  const pairs = JSON.parse(row.pairs) as PartLinkPair[]
  let sumCheck = upper.receiptId !== null && upper.receiptId === lower.receiptId ? receiptSum(db, upper.receiptId) : null
  if (!sumCheck && upper.receiptId !== null && lower.receiptId !== null) {
    // Noch getrennt: so, wie es nach dem Zusammensetzen wäre.
    const upperLines = photoLines(db, row.upper_photo_id)
    const lowerLines = photoLines(db, row.lower_photo_id)
    sumCheck = projectedSum(db, upper.receiptId, lower.receiptId, findSeam(upperLines, lowerLines), upperLines, lowerLines)
  }
  return {
    id: row.id,
    status: row.status,
    origin: originOf(row.status, pairs),
    upper,
    lower,
    pairs,
    matchedLines: pairs.filter((p) => p.exact).length,
    strength: row.strength,
    reasons: JSON.parse(row.reasons) as PartLinkReason[],
    score: row.score,
    createdAt: row.created_at,
    decidedAt: row.decided_at,
    sumCheck: sumCheck ?? EMPTY_SUM,
  }
}

/**
 * Verbindungen der angegebenen Zustände, auf Wunsch nur die mit einem Foto aus dem Upload `batchId`;
 * Vorschläge nur, solange beide Fotos an der Schnittkante ihres Bons stehen.
 */
export function listPartLinks(statuses: PartLinkStatus[], filter: { batchId?: string; photoIds?: number[] } = {}): PartLink[] {
  const where: string[] = [`l.status IN (${statuses.map(() => '?').join(', ')})`]
  const params: Array<string | number> = [...statuses]
  if (filter.batchId) {
    where.push('(u.batch_id = ? OR d.batch_id = ?)')
    params.push(filter.batchId, filter.batchId)
  }
  if (filter.photoIds) {
    if (filter.photoIds.length === 0) return []
    const marks = filter.photoIds.map(() => '?').join(', ')
    where.push(`(u.id IN (${marks}) OR d.id IN (${marks}))`)
    params.push(...filter.photoIds, ...filter.photoIds)
  }
  const rows = db
    .prepare(
      `SELECT l.* FROM part_links l JOIN photos u ON u.id = l.upper_photo_id JOIN photos d ON d.id = l.lower_photo_id
       WHERE ${where.join(' AND ')} ORDER BY l.score DESC, l.id`,
    )
    .all(...params) as LinkRow[]
  return rows.filter((r) => r.status !== 'suggested' || linkIsCurrent(db, r)).map(toPartLink)
}

export class PartLinkError extends Error {}

/**
 * Vorschlag annehmen: setzt beide Bons richtig herum zusammen; es bleibt der ältere Bon. Wirft
 * PartLinkError mit anzeigbarem Text, wenn der Vorschlag nicht mehr aktuell ist.
 */
export function confirmPartLink(id: number): number {
  const link = linkRow(db, id)
  if (!link) throw new PartLinkError('Diesen Vorschlag gibt es nicht mehr')
  if (link.status === 'auto' || link.status === 'confirmed') throw new PartLinkError('Diese Teile sind schon zusammengesetzt')
  if (!linkIsCurrent(db, link)) throw new PartLinkError('Der Vorschlag ist nicht mehr aktuell – die Fotos gehören inzwischen zu anderen Bons')
  const upper = (db.prepare('SELECT receipt_id FROM photos WHERE id = ?').get(link.upper_photo_id) as { receipt_id: number }).receipt_id
  const lower = (db.prepare('SELECT receipt_id FROM photos WHERE id = ?').get(link.lower_photo_id) as { receipt_id: number }).receipt_id
  const [source, target] = upper < lower ? [lower, upper] : [upper, lower]
  mergeReceipts(source, target, { direction: { upper, lower }, status: 'confirmed' })
  return target
}

/** „Zwei Einkäufe“: Der Vorschlag wird nie wieder gemacht. */
export function rejectPartLink(id: number): void {
  const link = linkRow(db, id)
  if (!link) throw new PartLinkError('Diesen Vorschlag gibt es nicht mehr')
  if (link.status === 'auto' || link.status === 'confirmed') throw new PartLinkError('Diese Teile sind schon zusammengesetzt – zum Trennen „Ab hier trennen“ im Bon')
  rejectLink(db, id)
}

/**
 * „Rückgängig“ nach Bestätigen oder Ablehnen: wieder ein offener Vorschlag. Ein bestätigter, noch
 * zusammengesetzter Bon wird dazu an der Nahtstelle getrennt (ohne die Nahtstelle als abgelehnt zu merken).
 * Automatische Verbindungen nimmt „Trennen“ im Bon zurück.
 */
export function reopenPartLink(id: number): void {
  const link = linkRow(db, id)
  if (!link) throw new PartLinkError('Diesen Vorschlag gibt es nicht mehr')
  if (link.status === 'auto') throw new PartLinkError('Automatisch zusammengesetzt – zum Rückgängigmachen „Trennen“ im Bon')
  if (link.status === 'suggested') return
  if (link.status === 'confirmed') {
    const upper = photoRow(link.upper_photo_id)
    const lower = photoRow(link.lower_photo_id)
    if (!upper || !lower || upper.receipt_id === null || upper.receipt_id !== lower.receipt_id || lower.position !== upper.position! + 1) {
      throw new PartLinkError('Die Fotos stehen nicht mehr so zusammen – bitte im Bon trennen')
    }
    splitReceipt(upper.receipt_id, lower.id)
  } else if (!linkIsCurrent(db, link)) {
    throw new PartLinkError('Der Vorschlag ist nicht mehr aktuell – die Fotos gehören inzwischen zu anderen Bons')
  }
  db.prepare("UPDATE part_links SET status = 'suggested', decided_at = NULL WHERE id = ?").run(id)
}

/** Reihenfolge zweier Bons beim Zusammenführen: erkannt (`mergeDirection`) oder vom Nutzer vorgegeben. */
export function directionFor(receiptId: number, withReceiptId: number, upperReceiptId?: number): MergeDirection {
  if (upperReceiptId === receiptId) return { upper: receiptId, lower: withReceiptId, basis: 'user' }
  if (upperReceiptId === withReceiptId) return { upper: withReceiptId, lower: receiptId, basis: 'user' }
  return mergeDirection(db, receiptId, withReceiptId)
}

/**
 * Vorschau „Mit anderem Bon zusammenführen“: erkannte (oder mit `upperReceiptId` vorgegebene) Reihenfolge,
 * passende Zeilen, Gründe, Summe danach. Ändert nichts.
 */
export function mergePreview(receiptId: number, withReceiptId: number, upperReceiptId?: number): MergePreview | null {
  const direction = directionFor(receiptId, withReceiptId, upperReceiptId)
  const upper = partOf(db, direction.upper)
  const lower = partOf(db, direction.lower)
  if (!upper || !lower) return null
  const upperLines = upper.last.lines()
  const lowerLines = lower.first.lines()
  const seam = findSeam(upperLines, lowerLines)
  const pairs = pairsOf(seam, upperLines, lowerLines)
  return {
    receiptId,
    withReceiptId,
    upperReceiptId: direction.upper,
    lowerReceiptId: direction.lower,
    upper: partLinkPhoto(upper.last.photoId),
    lower: partLinkPhoto(lower.first.photoId),
    rejected: linkBetween(db, upper.last.photoId, lower.first.photoId)?.status === 'rejected',
    placement: direction.upper === receiptId ? 'above' : 'below',
    basis: direction.basis,
    pairs,
    matchedLines: pairs.filter((p) => p.exact).length,
    strength: seam.strength,
    reasons: seamReasons(upper, lower),
    sumCheck: projectedSum(db, direction.upper, direction.lower, seam, upperLines, lowerLines),
  }
}

/**
 * Bons für den Dialog „Mit anderem Bon zusammensetzen“, passende zuerst: gleiche Zeilen an der Schnittkante
 * (sicher vor schwach, mehr vor weniger), dann gleicher Händler, wenn einem der beiden ein Teil fehlt, dann
 * gleicher Händler, dann nahe Aufnahmezeit, dann die neuesten. Richtung je Kandidat wie in der Vorschau. Duplikate nicht. Ändert nichts.
 */
export function mergeCandidates(receiptId: number): MergeCandidate[] {
  const self = partOf(db, receiptId)
  if (!self) return []
  const summaries = listReceipts('WHERE r.id <> ? AND r.duplicate_of IS NULL', [receiptId])
  const selfMissing = (listReceipts('WHERE r.id = ?', [receiptId])[0]?.missingPart ?? null) !== null
  const firstPhoto = db.prepare('SELECT id, file FROM photos WHERE receipt_id = ? ORDER BY position, id LIMIT 1')
  const candidates = summaries.flatMap((s): Array<MergeCandidate & { rank: number[] }> => {
    const other = partOf(db, s.id)
    if (!other) return []
    const direction = mergeDirection(db, receiptId, s.id)
    const [upper, lower] = direction.upper === receiptId ? [self, other] : [other, self]
    const seam = findSeam(upper.last.lines(), lower.first.lines())
    const a = upper.last.capturedAt
    const b = lower.first.capturedAt
    const gap = a !== null && b !== null ? Math.round(Math.abs(a - b) / 1000) : null
    const same = sameMerchant(self.merchant, other.merchant)
    const matchedLines = seam.pairs.filter((p) => p.exact).length
    const photo = firstPhoto.get(s.id) as { id: number; file: string } | null
    return [
      {
        receiptId: s.id,
        merchant: s.merchant,
        date: s.date,
        dateEstimated: s.dateSource === 'photo' || s.dateSource === 'file' || s.dateSource === 'upload',
        printedTotalCents: s.printedTotalCents,
        itemsTotalCents: s.itemsTotalCents,
        photoCount: s.photoCount,
        missingPart: s.missingPart,
        photoUrl: photo ? photoUrl(photo) : null,
        placement: direction.upper === receiptId ? 'above' : 'below',
        basis: direction.basis,
        matchedLines,
        strength: seam.strength,
        sameMerchant: same,
        captureGapSeconds: gap,
        rejected: linkBetween(db, upper.last.photoId, lower.first.photoId)?.status === 'rejected',
        rank: [
          seam.strength === 'sure' ? 0 : seam.strength === 'weak' ? 1 : 2,
          -matchedLines,
          same && (s.missingPart !== null || selfMissing) ? 0 : 1,
          same ? 0 : 1,
          gap ?? Number.MAX_SAFE_INTEGER,
          -s.id,
        ],
      },
    ]
  })
  candidates.sort((x, y) => {
    for (let i = 0; i < x.rank.length; i++) if (x.rank[i] !== y.rank[i]) return x.rank[i]! - y.rank[i]!
    return 0
  })
  return candidates.map(({ rank: _rank, ...c }) => c)
}

/** Löscht einen Bon mit seinen Fotos; seine Duplikate suchen ein neues Original (`deleteReceiptRow`). */
export function deleteReceipt(receiptId: number): void {
  const photos = db.prepare('SELECT * FROM photos WHERE receipt_id = ?').all(receiptId) as PhotoRow[]
  deleteReceiptRow(db, receiptId)
  for (const p of photos) deletePhoto(p)
}

/** Löscht ein Foto mit allen seinen Bildern (Modellfassung, Original, Vorschau). */
export function deletePhoto(row: PhotoRow): void {
  db.prepare('DELETE FROM photos WHERE id = ?').run(row.id)
  removePhotoFiles(row)
}

/**
 * Merkt sich eine Zuordnung und wendet sie auf alle Artikel mit demselben Bon-Text an, die noch
 * offen sind oder ihre Kategorie aus einer Regel haben. Vom Modell oder vom Nutzer eingeordnete und
 * ausgeschlossene Positionen bleiben, wie sie sind. Regeln lernen nur aus Artikeln. „Ausgeschlossen“
 * wird nie gemerkt (PLAN.md Abschnitt 14): Die Regeltabelle lehnt die Kategorie ab (Trigger aus
 * Schritt 6), deshalb wirft die Funktion dann. Die Regel merkt sich dazu die jüngste Produktart des
 * Bon-Texts; eine gemerkte Gesundheit bleibt, wie sie ist (PLAN.md Abschnitt 15).
 */
export function rememberRule(key: string, categoryId: number): void {
  if (!key) return
  db.prepare(
    `INSERT INTO rules (rule_key, category_id, product_type) VALUES (?, ?, ?)
     ON CONFLICT(rule_key) DO UPDATE SET category_id = excluded.category_id, product_type = coalesce(excluded.product_type, rules.product_type)`,
  ).run(key, categoryId, productTypeOfKey(db, key))
  const where = `rule_key = ? AND kind = 'item' AND (category_id IS NULL OR category_source = 'rule') AND NOT ${EXCLUDED_ITEM_SQL('items')}`
  const receipts = db.prepare(`SELECT DISTINCT receipt_id FROM items WHERE ${where}`).all(key) as Array<{ receipt_id: number }>
  db.prepare(`UPDATE items SET category_id = ?, confidence = 1, category_source = 'rule' WHERE ${where}`).run(categoryId, key)
  for (const r of receipts) relinkReceipt(r.receipt_id)
}

// ---- Datum, Duplikat und Fremdwährung (vom Nutzer) ---------------------------------------------

/** Datum vom Nutzer setzen oder bestätigen („Stimmt so“); null = wieder automatisch entscheiden. */
export function setReceiptDate(receiptId: number, date: string | null): void {
  if (date !== null) {
    db.prepare("UPDATE receipts SET date = ?, date_source = 'user', date_issue = NULL, date_candidates = NULL WHERE id = ?").run(date, receiptId)
  } else {
    db.prepare('UPDATE receipts SET date_source = NULL WHERE id = ?').run(receiptId)
    const photos = db
      .prepare('SELECT extraction FROM photos WHERE receipt_id = ? AND extraction IS NOT NULL ORDER BY position')
      .all(receiptId) as Array<{ extraction: string }>
    const printed = printedDateOf(photos.map((p) => JSON.parse(p.extraction) as Partial<Extraction>))
    refreshReceiptDate(db, receiptId, { ...printed, date: validDate(printed.date) }, config.timeZone)
  }
  refreshDuplicatesAround(db, receiptId)
}

/** Schalter „Ganzen Bon ausschließen“ (PLAN.md Abschnitt 14). Die Kategorien der Positionen bleiben. */
export function setReceiptExcluded(receiptId: number, excluded: boolean): void {
  db.prepare('UPDATE receipts SET excluded = ? WHERE id = ?').run(excluded ? 1 : 0, receiptId)
}

/** „Kein Duplikat – mitzählen“: Der Bon wird nicht mehr als Duplikat markiert. */
export function dismissDuplicate(receiptId: number): void {
  db.prepare('UPDATE receipts SET duplicate_of = NULL, duplicate_match = NULL, duplicate_dismissed = 1 WHERE id = ?').run(receiptId)
}

export class ConversionError extends Error {}

/** Nimmt eine Umrechnung in Euro zurück: Beträge wieder in der Belegwährung. */
export function revertConversion(receiptId: number): void {
  const row = db.prepare('SELECT euro_cents FROM receipts WHERE id = ?').get(receiptId) as { euro_cents: number | null } | null
  if (!row || row.euro_cents === null) return
  db.prepare('UPDATE items SET price_cents = price_original_cents, price_original_cents = NULL WHERE receipt_id = ? AND price_original_cents IS NOT NULL').run(
    receiptId,
  )
  db.prepare(
    'UPDATE receipts SET printed_total_cents = printed_total_original_cents, printed_total_original_cents = NULL, euro_cents = NULL WHERE id = ?',
  ).run(receiptId)
}

/**
 * Bon in Fremdwährung mit dem abgebuchten Euro-Betrag umrechnen (`convertToEuro`, anteilig und
 * centgenau). Die Originalwerte bleiben in `price_original_cents` und
 * `printed_total_original_cents`; die Belegwährung bleibt in `currency`. null nimmt die Umrechnung
 * zurück. Wirft ConversionError mit anzeigbarem Text.
 */
export function setEuroAmount(receiptId: number, euroCents: number | null): void {
  const row = db.prepare('SELECT currency FROM receipts WHERE id = ?').get(receiptId) as { currency: string | null } | null
  if (!row) return
  revertConversion(receiptId)
  if (euroCents === null) return
  if (!row.currency || row.currency === 'EUR') throw new ConversionError('Die Beträge dieses Bons sind schon in Euro')
  if (euroCents <= 0) throw new ConversionError('Bitte einen Euro-Betrag größer als 0 eintragen')
  const items = db
    .prepare(
      `SELECT i.id, i.price_cents AS cents FROM items i LEFT JOIN photos p ON p.id = i.photo_id
       WHERE i.receipt_id = ? AND i.overlap = 0 ORDER BY p.position, i.line_no, i.id`,
    )
    .all(receiptId) as Array<{ id: number; cents: number }>
  const printed = (db.prepare('SELECT printed_total_cents AS cents FROM receipts WHERE id = ?').get(receiptId) as { cents: number | null }).cents
  const base = printed ?? items.reduce((sum, i) => sum + i.cents, 0)
  const converted = convertToEuro(
    items.map((i) => i.cents),
    base,
    euroCents,
  )
  if (!converted) throw new ConversionError('Umrechnen geht nur, wenn der Bon eine Summe über 0 hat')
  const update = db.prepare('UPDATE items SET price_original_cents = price_cents, price_cents = ? WHERE id = ?')
  items.forEach((item, k) => update.run(converted[k]!, item.id))
  db.prepare(
    `UPDATE receipts SET euro_cents = ?, printed_total_original_cents = printed_total_cents,
       printed_total_cents = CASE WHEN printed_total_cents IS NULL THEN NULL ELSE ? END WHERE id = ?`,
  ).run(euroCents, euroCents, receiptId)
}
