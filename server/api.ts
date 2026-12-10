import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'
import type {
  Category,
  GroupHint,
  HealthResponse,
  HealthTrendResponse,
  ItemDetail,
  ItemsResponse,
  LineKind,
  LinkScope,
  MergeCandidate,
  MergePreview,
  MonthTotal,
  PartLinkStatus,
  QueueEntry,
  QueueResponse,
  ReceiptReason,
  ReviewGroup,
  ReviewItem,
  ReviewLink,
  ReviewNeighbor,
  ReviewPhoto,
  ReviewReceipt,
  ReviewResponse,
  UploadResponse,
  UploadSkipped,
} from '../shared/types.ts'
import { TAKEN_AT_PATTERN } from '../shared/exif.ts'
import { lineMark, type LineMark, type LinePosition } from '../shared/line-positions.ts'
import { displayText } from '../shared/text.ts'
import { classifyItems, classifyOptionsFromConfig, type ModelCall } from './ai.ts'
import { refreshDuplicatesAround } from './checks.ts'
import { config } from './config.ts'
import { MAX_MONTHS, monthCount, monthTotals, RECEIPT_SWITCH_OFF_SQL, receiptExclusions, statsFor } from './counting.ts'
import { allCategories, db, otherCategoryId } from './db.ts'
import { photoProblem } from './image.ts'
import { normalizeKind } from './lines.ts'
import { createManualReceipt, MANUAL_MAX_ITEMS, ManualError, merchantNames } from './manual.ts'
import { deriveImages, originalPath, previewFile, removePhotoFiles, writePhotoFiles, type PhotoFiles } from './photo-files.ts'
import { captureOrder, dayInZone, receiptDateProblem, ruleKey } from './logic.ts'
import { HEALTH_VALUES, OTHER_CATEGORY_KEY } from './migrations.ts'
import { computeLinks, receiptRows, type LinkRow } from './relink.ts'
import {
  confirmPartLink,
  ConversionError,
  directionFor,
  deletePhoto,
  deleteReceipt,
  dismissDuplicate,
  getItem,
  getReceipt,
  HEALTH_OPEN_SQL,
  itemColumns,
  listPartLinks,
  listReceipts,
  mergeCandidates,
  mergePreview,
  mergeReceipts,
  OPEN_ITEM_SQL,
  PartLinkError,
  rejectPartLink,
  reopenPartLink,
  photoFile,
  photoRow,
  photoUrl,
  receiptChecks,
  relinkReceipt,
  rememberRule,
  setEuroAmount,
  setReceiptDate,
  setReceiptExcluded,
  splitReceipt,
  applyDiscountsIncluded,
  SumFixError,
  toPhoto,
  validDate,
  type PhotoRow,
} from './store.ts'
import { classifyRequest, wakeWorker } from './worker.ts'
import { healthFor, healthFromModel, healthMissing, rememberHealth, setItemHealth } from './health.ts'
import { HealthFill, healthFillRoutes } from './health-fill.ts'
import { healthTrendFor } from './health-trend.ts'
import { applyCategoryToSameText, excludedCategoryId, excludeItem, getItemDetail, includeItem, listItemRows } from './items.ts'
import { forecastRoutes } from './forecast-api.ts'
import { reportRoutes } from './report.ts'
import { apiCostRoutes } from './usage-api.ts'
import { recordCalls } from './usage.ts'

export const api = new Hono()

/**
 * Gesundheit und Produktart nachtragen: ein Auftrag im Hintergrund (health-fill.ts), Endpunkte am Ende
 * dieser Datei, Fortschritt auch in der Warteschlange.
 */
export const healthFill = new HealthFill({ db, options: classifyOptionsFromConfig })

function fail(status: 400 | 404, message: string): never {
  throw new HTTPException(status, { message })
}

function idParam(value: string): number {
  const id = Number(value)
  if (!Number.isInteger(id) || id <= 0) fail(400, 'Ungültige ID')
  return id
}

async function body<T>(c: { req: { json: () => Promise<unknown> } }, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await c.req.json().catch(() => null))
  if (!parsed.success) fail(400, 'Ungültige Eingabe')
  return parsed.data
}

function categoryExists(id: number): boolean {
  return db.prepare('SELECT 1 FROM categories WHERE id = ?').get(id) !== null
}

const isoDate = z.string().refine((v) => validDate(v) !== null)
const cents = z.number().int().min(-10_000_000).max(10_000_000)
/** Eingegebener Text, bereinigt wie eine Lesung (PLAN.md Abschnitt 23) – Kopiertes hat oft unsichtbare Zeichen. */
const typedText = z.string().transform(displayText)
const itemName = typedText.pipe(z.string().min(1).max(200))

// ---- Kategorien -----------------------------------------------------------

api.get('/categories', (c) => {
  const categories: Category[] = allCategories().map(({ id, key, name, color, area }) => ({ id, key, name, color, area }))
  return c.json(categories)
})

// ---- Upload und Warteschlange ---------------------------------------------

/** „Heute“ in der Zeitzone des Betriebs (TZ, Standard Europe/Berlin); im Mock auch fest (DEMO_TODAY). */
function today(): string {
  return config.demoToday ?? dayInZone(new Date(), config.timeZone)
}

/** So viel vom Anfang einer Datei prüft `photoProblem` beim Upload (Maße, Format, Drehung stehen im Kopf). */
const HEAD_BYTES = 1024 * 1024

function parseJson(value: unknown): unknown {
  if (typeof value !== 'string' || !value) return null
  try {
    return JSON.parse(value)
  } catch {
    return null
  }
}

/**
 * Upload eines oder mehrerer Fotos (PLAN.md Abschnitt 24). Der Browser bereitet jedes Foto vor (richtig herum,
 * höchstens 12 MP, JPEG; web/src/photo-prep.ts) und schickt den SHA-256 und die Aufnahmezeit der Datei vom Handy
 * mit (`sha256`, `takenAt`); `lastModified` ist der Ersatz ohne EXIF. Der Server prüft, speichert die Datei
 * unverändert als Original und macht sofort Modellfassung und Vorschau daraus – bevor das Foto in die
 * Warteschlange kommt, damit das Lesen nie auf sie wartet. Passt ein Foto nicht, wird der ganze Upload mit 400
 * abgelehnt. Ist genau dieses Handyfoto schon hochgeladen (auch im selben Upload), wird es übersprungen und in
 * `skipped` gemeldet (Duplikate Stufe 1, PLAN.md Abschnitt 5).
 */
api.post('/uploads', async (c) => {
  // Das Formular direkt lesen, nicht über `parseBody`: Das hielte den ganzen Upload zweimal im Speicher (roh und
  // zerlegt); gemessen mit 20 Fotos (192 MB) Spitze 498 statt 634 MB. Kein Formular (z. B. JSON) heißt: keine Fotos.
  const form = await c.req.raw.formData().catch(() => new FormData())
  const files = form.getAll('photos').filter((f): f is File => f instanceof File)
  if (files.length === 0) fail(400, 'Keine Fotos erhalten')
  /** Ein Textfeld; doppelt geschickt gilt es wie bisher als nicht da. */
  const field = (name: string): unknown => {
    const values = form.getAll(name)
    return values.length === 1 ? values[0] : null
  }

  const hintsParsed = z.array(z.enum(['auto', 'continue', 'new'])).safeParse(parseJson(field('hints')))
  const hints = hintsParsed.success ? hintsParsed.data : []
  const modifiedParsed = z.array(z.number().nullable()).safeParse(parseJson(field('lastModified')))
  const modified = modifiedParsed.success ? modifiedParsed.data : []
  const modifiedAt = (index: number): string | null => {
    const ms = modified[index]
    return typeof ms === 'number' && Number.isFinite(ms) && ms > 946_684_800_000 ? new Date(ms).toISOString() : null
  }
  const listField = (name: string): unknown[] => {
    const value = parseJson(field(name))
    return Array.isArray(value) ? value : []
  }
  const sentSha = listField('sha256')
  const sentTakenAt = listField('takenAt')

  // Erst alle Fotos prüfen, dann speichern und gemeinsam einreihen: Ein nicht vorbereitetes Foto
  // bricht den Upload ab, statt eine halbe Serie in die Warteschlange zu legen.
  const notPrepared = (i: number, reason: string): never =>
    fail(400, `Foto ${i + 1} („${files[i]!.name}“) ist nicht vorbereitet (${reason}). Bitte über die App hochladen.`)
  const checked: Array<{ sha: string; takenAt: string | null }> = []
  for (const [i, file] of files.entries()) {
    const sent = sentSha[i]
    const sha = typeof sent === 'string' && /^[0-9a-f]{64}$/i.test(sent) ? sent.toLowerCase() : notPrepared(i, 'Prüfsumme des Originals fehlt')
    // Der Kopf genügt (sharp liest nur ihn); so liegt beim Prüfen nicht jedes Foto noch einmal im Speicher.
    const problem = await photoProblem(Buffer.from(await file.slice(0, HEAD_BYTES).arrayBuffer()))
    if (problem) notPrepared(i, problem)
    const takenAt = sentTakenAt[i]
    checked.push({ sha, takenAt: typeof takenAt === 'string' && TAKEN_AT_PATTERN.test(takenAt) ? takenAt : null })
  }

  // Ab hier ein Upload nach dem anderen: Zwischen der Suche nach bekannten Hashes und dem Eintragen wird gerechnet
  // (await) – zwei gleichzeitige Uploads desselben Fotos kämen sonst beide durch. Spart auch Speicher.
  const done = await nextUploadTurn()
  try {
    return c.json(await storeUpload({ files, checked, hints, modifiedAt, notPrepared }))
  } finally {
    done()
  }
})

interface UploadInput {
  files: File[]
  /** je Datei: Hash der Datei vom Handy und Aufnahmezeit, schon geprüft */
  checked: Array<{ sha: string; takenAt: string | null }>
  hints: GroupHint[]
  modifiedAt: (index: number) => string | null
  notPrepared: (index: number, reason: string) => never
}

/**
 * Speichert die geprüften Fotos eines Uploads: bekannte Handyfotos überspringen, je neues Foto Original,
 * Modellfassung und Vorschau schreiben – eins nach dem anderen (ein 12-MP-Foto braucht dekodiert 36 MB) –, dann
 * alle Zeilen in einer Transaktion. Scheitert irgendetwas, bleibt von diesem Upload nichts liegen.
 */
async function storeUpload({ files, checked, hints, modifiedAt, notPrepared }: UploadInput): Promise<UploadResponse> {
  const known = db.prepare('SELECT id, file, receipt_id FROM photos WHERE file_sha256 = ? ORDER BY id LIMIT 1')
  const fresh: Array<{ index: number; sha: string; takenAt: string | null }> = []
  const skipped: Array<{ index: number; photo: { id: number; file: string } | null; receiptId: number | null; sameAs: number | null }> = []
  const inThisUpload = new Map<string, number>()
  for (const [index, { sha, takenAt }] of checked.entries()) {
    const existing = known.get(sha) as { id: number; file: string; receipt_id: number | null } | null
    if (existing) {
      skipped.push({ index, photo: existing, receiptId: existing.receipt_id, sameAs: null })
      continue
    }
    const earlier = inThisUpload.get(sha)
    if (earlier !== undefined) {
      skipped.push({ index, photo: null, receiptId: null, sameAs: earlier })
      continue
    }
    inThisUpload.set(sha, fresh.length)
    fresh.push({ index, sha, takenAt })
  }

  const saved: Array<(typeof fresh)[number] & { files: PhotoFiles }> = []
  let photoIds: number[]
  try {
    for (const p of fresh) {
      // Bytes erst hier holen: So liegt immer nur ein Foto zusätzlich zum Upload im Speicher.
      const original = Buffer.from(await files[p.index]!.arrayBuffer())
      const images = await deriveImages(original).catch(() => notPrepared(p.index, 'kein lesbares Bild'))
      saved.push({ ...p, files: writePhotoFiles(original, images) })
    }

    const batchId = randomUUID()
    const insert = db.prepare(
      `INSERT INTO photos (batch_id, seq, hint, file, original_file, preview_file, original_name, taken_at, client_modified_at,
         file_sha256, prev_photo_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    // Aus der Mediathek kommen die Fotos oft rückwärts oder gemischt: nach Aufnahmezeit einreihen (PLAN.md
    // Abschnitt 19). Der Worker liest in dieser Reihenfolge, und ein Foto setzt das vorige fort.
    const order = captureOrder(
      saved.map((p) => ({ hint: hints[p.index] ?? 'auto', takenAt: p.takenAt, modifiedAt: modifiedAt(p.index), name: files[p.index]!.name })),
    )
    photoIds = db.transaction(() => {
      // Vorgänger ist das vorige eingereihte Foto – ein übersprungenes zerreißt die Serie nicht.
      let prev: number | null = null
      const ids: number[] = []
      order.forEach((k, seq) => {
        const p = saved[k]!
        const { file, originalFile, previewFile } = p.files
        const id = Number(
          insert.run(batchId, seq, hints[p.index] ?? 'auto', file, originalFile, previewFile, files[p.index]!.name, p.takenAt, modifiedAt(p.index), p.sha, prev)
            .lastInsertRowid,
        )
        prev = id
        ids[k] = id
      })
      // in Upload-Reihenfolge, wie die Dateien geschickt wurden
      return ids
    })()
  } catch (e) {
    for (const p of saved) removePhotoFiles({ file: p.files.file, original_file: p.files.originalFile, preview_file: p.files.previewFile })
    throw e
  }
  if (photoIds.length > 0) wakeWorker()
  return {
    photoIds,
    skipped: skipped.map((s): UploadSkipped => {
      // übersprungen wegen eines Fotos im selben Upload: dessen neue Zeile
      const photo = s.photo ?? { id: photoIds[s.sameAs!]!, file: saved[s.sameAs!]!.files.file }
      return { name: files[s.index]!.name, photoId: photo.id, previewUrl: photoUrl(photo, 'preview'), receiptId: s.receiptId }
    }),
  }
}

let uploadTurn: Promise<void> = Promise.resolve()

/** Wartet, bis kein anderer Upload mehr speichert; die Funktion gibt den Platz wieder frei. */
function nextUploadTurn(): Promise<() => void> {
  let release!: () => void
  const mine = new Promise<void>((resolve) => (release = resolve))
  const before = uploadTurn
  uploadTurn = before.then(() => mine)
  return before.then(() => release)
}

api.get('/queue', (c) => {
  const photos = db
    .prepare(
      `SELECT * FROM photos WHERE status <> 'done' OR created_at >= datetime('now', '-1 day') ORDER BY id DESC`,
    )
    .all() as PhotoRow[]
  const receiptIds = [...new Set(photos.map((p) => p.receipt_id).filter((id): id is number => id !== null))]
  const receipts =
    receiptIds.length > 0 ? listReceipts(`WHERE r.id IN (${receiptIds.map(() => '?').join(',')})`, receiptIds) : []
  const byId = new Map(receipts.map((r) => [r.id, r]))

  const classifying = new Set(photos.filter((p) => p.status === 'classifying').map((p) => p.receipt_id))
  const entries: QueueEntry[] = []
  const seen = new Set<number>()
  for (const photo of photos) {
    if (photo.receipt_id === null) {
      entries.push({ kind: 'photo', photo: toPhoto(photo) })
    } else if (!seen.has(photo.receipt_id)) {
      seen.add(photo.receipt_id)
      const receipt = byId.get(photo.receipt_id)
      if (receipt) entries.push({ kind: 'receipt', receipt, classifying: classifying.has(photo.receipt_id) })
    }
  }
  const fill = healthFill.summary()
  const joins = listPartLinks(['auto', 'confirmed', 'suggested', 'rejected'], { photoIds: photos.map((p) => p.id) })
  const response: QueueResponse = {
    photosTotal: photos.length,
    photosDone: photos.filter((p) => p.status === 'done').length,
    photosActive: photos.filter((p) => p.status === 'processing' || p.status === 'classifying').length,
    parallel: config.ai.parallel,
    busy: fill?.running === true || photos.some((p) => p.status === 'queued' || p.status === 'processing' || p.status === 'classifying'),
    entries,
    healthFill: fill,
    joins,
  }
  return c.json(response)
})

function photoOr404(id: number): PhotoRow {
  return photoRow(id) ?? fail(404, 'Foto nicht gefunden')
}

api.post('/photos/:id/retry', (c) => {
  const photo = photoOr404(idParam(c.req.param('id')))
  if (photo.status !== 'error') fail(400, 'Nur fehlgeschlagene Fotos lassen sich erneut versuchen')
  db.prepare("UPDATE photos SET status = 'queued', error = NULL WHERE id = ?").run(photo.id)
  wakeWorker()
  return c.json({ ok: true })
})

api.delete('/photos/:id', (c) => {
  const photo = photoOr404(idParam(c.req.param('id')))
  if (photo.receipt_id !== null) fail(400, 'Das Foto gehört zu einem Bon – lösche stattdessen den Bon')
  if (photo.status === 'processing' || photo.status === 'classifying') fail(400, 'Das Foto wird gerade gelesen')
  deletePhoto(photo)
  return c.json({ ok: true })
})

const JPEG_HEADERS = { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' }

/** Modellfassung: das Bild, das das Modell bekommt (Fotobetrachter, Ausschnitte, Duplikat-Vergleich). */
api.get('/photos/:id/image', (c) => {
  const photo = photoOr404(idParam(c.req.param('id')))
  return c.body(new Uint8Array(fs.readFileSync(photoFile(photo))), 200, JPEG_HEADERS)
})

/** Vorschau für Listen und die Warteschlange; fehlt sie (ältere Fotos), entsteht sie jetzt, sonst die Modellfassung. */
api.get('/photos/:id/preview', async (c) => {
  const photo = photoOr404(idParam(c.req.param('id')))
  const file = (await previewFile(photo)) ?? photoFile(photo)
  return c.body(new Uint8Array(fs.readFileSync(file)), 200, JPEG_HEADERS)
})

/** Original, wie der Browser es geschickt hat – nur Fotos ab Schritt 15 haben eins. */
api.get('/photos/:id/original', (c) => {
  const photo = photoOr404(idParam(c.req.param('id')))
  const file = originalPath(photo)
  if (!file || !fs.existsSync(file)) fail(404, 'Zu diesem Foto gibt es kein Original')
  return c.body(new Uint8Array(fs.readFileSync(file)), 200, JPEG_HEADERS)
})

// ---- Bons -----------------------------------------------------------------

function receiptOr404(id: number) {
  return getReceipt(id) ?? fail(404, 'Bon nicht gefunden')
}

/** Zeitraum-Filter auf das Kaufdatum; ohne Datum zählt der Tag des Uploads. */
const RECEIPT_DAY = 'coalesce(r.date, date(r.created_at))'

function range(c: { req: { query: (k: string) => string | undefined } }): { from: string; to: string } {
  const from = validDate(c.req.query('from')) ?? '0000-01-01'
  const to = validDate(c.req.query('to')) ?? today()
  if (from > to) fail(400, 'Der Zeitraum endet vor seinem Anfang')
  return { from, to }
}

api.get('/receipts', (c) => {
  const { from, to } = c.req.query('from') || c.req.query('to') ? range(c) : { from: '0000-01-01', to: '9999-12-31' }
  return c.json(listReceipts(`WHERE ${RECEIPT_DAY} BETWEEN ? AND ?`, [from, to]))
})

api.get('/receipts/:id', (c) => c.json(receiptOr404(idParam(c.req.param('id')))))

/**
 * Einkauf ohne Bon von Hand eintragen (PLAN.md Abschnitt 27): ein Bon ohne Fotos mit seinen Positionen, ohne
 * Modellaufruf. Eine gewählte Kategorie zu einem eingegebenen Namen wird gemerkt wie beim Einordnen von Hand.
 */
api.post('/receipts', async (c) => {
  const input = await body(
    c,
    z.object({
      merchant: typedText.pipe(z.string().max(100)).nullable().optional(),
      date: isoDate,
      items: z
        .array(z.object({ name: typedText.pipe(z.string().max(200)).nullable().optional(), priceCents: cents, categoryId: z.number().int().nullable().optional() }))
        .min(1)
        .max(MANUAL_MAX_ITEMS),
    }),
  )
  const dateProblem = receiptDateProblem(input.date, today())
  if (dateProblem) fail(400, dateProblem)
  try {
    const receiptId = db.transaction(() => {
      const created = createManualReceipt(db, {
        merchant: input.merchant ?? null,
        date: input.date,
        items: input.items.map((i) => ({ name: i.name ?? null, priceCents: i.priceCents, categoryId: i.categoryId ?? null })),
      })
      for (const pick of created.chosen) if (rememberByDefault(pick.categoryId)) rememberRule(pick.ruleKey, pick.categoryId)
      return created.receiptId
    })()
    return c.json(receiptOr404(receiptId))
  } catch (err) {
    if (err instanceof ManualError) fail(400, err.message)
    throw err
  }
})

/** Bekannte Händlernamen als Vorschläge fürs Eintragen von Hand, die häufigsten zuerst. */
api.get('/merchants', (c) => c.json(merchantNames(db)))

api.patch('/receipts/:id', async (c) => {
  const id = idParam(c.req.param('id'))
  const receipt = receiptOr404(id)
  const patch = await body(
    c,
    z.object({
      merchant: typedText.pipe(z.string().max(100)).nullable().optional(),
      date: isoDate.nullable().optional(),
      printedTotalCents: cents.nullable().optional(),
      euroCents: cents.nullable().optional(),
      notDuplicate: z.literal(true).optional(),
      excluded: z.boolean().optional(),
    }),
  )
  const dateProblem = patch.date ? receiptDateProblem(patch.date, today()) : null
  if (dateProblem) fail(400, dateProblem)
  if (receipt.origin === 'manual') {
    // Ohne Fotos gibt es nichts, woraus sich ein Datum schätzen oder eine Summe ablesen ließe.
    if (patch.date === null) fail(400, 'Ein Eintrag von Hand braucht ein Datum')
    if (patch.printedTotalCents != null) fail(400, 'Ein Eintrag von Hand hat keine gedruckte Summe – ändere die Beträge der Positionen')
  }
  try {
    db.transaction(() => {
      if (patch.merchant !== undefined) db.prepare('UPDATE receipts SET merchant = ? WHERE id = ?').run(patch.merchant || null, id)
      if (patch.printedTotalCents !== undefined) {
        db.prepare('UPDATE receipts SET printed_total_cents = ? WHERE id = ?').run(patch.printedTotalCents, id)
      }
      // Ein gesetztes Datum gilt als vom Nutzer und wird beim Neulesen nicht überschrieben.
      if (patch.date !== undefined) setReceiptDate(id, patch.date)
      if (patch.euroCents !== undefined) setEuroAmount(id, patch.euroCents)
      if (patch.excluded !== undefined) setReceiptExcluded(id, patch.excluded)
      if (patch.notDuplicate) dismissDuplicate(id)
      else if (patch.merchant !== undefined || patch.printedTotalCents !== undefined) refreshDuplicatesAround(db, id)
    })()
  } catch (err) {
    if (err instanceof ConversionError) fail(400, err.message)
    throw err
  }
  return c.json(receiptOr404(id))
})

/**
 * „Rabatte sind schon abgezogen“: Die Summe weicht genau um die Rabatte ab (`ReceiptDetail.discountsIncluded`), weil
 * der gelesene Preis schon der nach dem Nachlass war. Erhöht den Preis jedes Artikels um seinen Rabatt.
 */
api.post('/receipts/:id/discounts-included', (c) => {
  const id = idParam(c.req.param('id'))
  receiptOr404(id)
  try {
    db.transaction(() => applyDiscountsIncluded(id))()
  } catch (err) {
    if (err instanceof SumFixError) fail(400, err.message)
    throw err
  }
  return c.json(receiptOr404(id))
})

api.delete('/receipts/:id', (c) => {
  const id = idParam(c.req.param('id'))
  receiptOr404(id)
  deleteReceipt(id)
  return c.json({ ok: true })
})

api.post('/receipts/:id/split', async (c) => {
  const id = idParam(c.req.param('id'))
  const { photoId } = await body(c, z.object({ photoId: z.number().int() }))
  const receipt = receiptOr404(id)
  if (receipt.photos.findIndex((p) => p.id === photoId) < 1) fail(400, 'Dieses Foto lässt sich nicht abtrennen')
  const receiptId = db.transaction(() => splitReceipt(id, photoId))()
  return c.json({ receiptId })
})

api.get('/receipts/:id/merge-candidates', (c) => {
  const id = idParam(c.req.param('id'))
  receiptOr404(id)
  const candidates: MergeCandidate[] = mergeCandidates(id)
  return c.json(candidates)
})

/** Zweiter Bon und, falls vorgegeben, welcher der beiden oben ist (sonst erkennt der Server die Richtung). */
function mergePair(id: number, withId: number, upper: number | undefined): void {
  const manual = receiptOr404(id).origin === 'manual' || receiptOr404(withId).origin === 'manual'
  if (id === withId) fail(400, 'Ein Bon kann nicht mit sich selbst zusammengeführt werden')
  if (manual) fail(400, 'Ein Eintrag von Hand hat keine Fotos und lässt sich nicht zusammensetzen')
  if (upper !== undefined && upper !== id && upper !== withId) fail(400, 'Oben kann nur einer der beiden Bons stehen')
}

api.get('/receipts/:id/merge-preview', (c) => {
  const id = idParam(c.req.param('id'))
  const withId = idParam(c.req.query('with') ?? '')
  const upper = c.req.query('upper') ? idParam(c.req.query('upper')!) : undefined
  mergePair(id, withId, upper)
  const preview: MergePreview | null = mergePreview(id, withId, upper)
  if (!preview) fail(400, 'Einer der Bons hat keine Fotos')
  return c.json(preview)
})

/**
 * Führt zwei Bons zusammen; es bleibt intoReceiptId. Welcher Teil oben ist, entscheidet der Server wie in
 * merge-preview, außer `upperReceiptId` gibt die gezeigte Reihenfolge vor.
 */
api.post('/receipts/:id/merge', async (c) => {
  const id = idParam(c.req.param('id'))
  const { intoReceiptId, upperReceiptId } = await body(c, z.object({ intoReceiptId: z.number().int(), upperReceiptId: z.number().int().optional() }))
  mergePair(id, intoReceiptId, upperReceiptId)
  db.transaction(() => mergeReceipts(id, intoReceiptId, { direction: directionFor(id, intoReceiptId, upperReceiptId) }))()
  return c.json({ receiptId: intoReceiptId })
})

// ---- Teile langer Bons (PLAN.md Abschnitt 19) -----------------------------------------------

const LINK_STATUSES = ['auto', 'suggested', 'confirmed', 'rejected'] as const satisfies readonly PartLinkStatus[]

/** ?status=suggested (Standard) oder mehrere mit Komma (auto,confirmed); ?batch= nur Verbindungen mit einem Foto dieses Uploads. */
api.get('/links', (c) => {
  const parsed = z.array(z.enum(LINK_STATUSES)).min(1).safeParse((c.req.query('status') ?? 'suggested').split(',').map((s) => s.trim()))
  if (!parsed.success) fail(400, 'Unbekannter Zustand – erlaubt sind auto, suggested, confirmed und rejected')
  return c.json(listPartLinks(parsed.data, { batchId: c.req.query('batch') || undefined }))
})

api.post('/links/:id/reopen', (c) => {
  const id = idParam(c.req.param('id'))
  try {
    db.transaction(() => reopenPartLink(id))()
  } catch (err) {
    if (err instanceof PartLinkError) fail(400, err.message)
    throw err
  }
  return c.json({ ok: true })
})

api.post('/links/:id/confirm', (c) => {
  const id = idParam(c.req.param('id'))
  try {
    const receiptId = db.transaction(() => confirmPartLink(id))()
    return c.json({ receiptId })
  } catch (err) {
    if (err instanceof PartLinkError) fail(400, err.message)
    throw err
  }
})

api.post('/links/:id/reject', (c) => {
  const id = idParam(c.req.param('id'))
  try {
    db.transaction(() => rejectPartLink(id))()
  } catch (err) {
    if (err instanceof PartLinkError) fail(400, err.message)
    throw err
  }
  return c.json({ ok: true })
})

// ---- Positionen -----------------------------------------------------------

api.post('/receipts/:id/items', async (c) => {
  const id = idParam(c.req.param('id'))
  const receipt = receiptOr404(id)
  const input = await body(
    c,
    z.object({ name: itemName, priceCents: cents, categoryId: z.number().int().nullable().optional() }),
  )
  if (input.categoryId != null && !categoryExists(input.categoryId)) fail(400, 'Unbekannte Kategorie')
  const lastPhoto = receipt.photos.at(-1)
  const lineNo = (db.prepare('SELECT coalesce(max(line_no), -1) + 1 AS n FROM items WHERE receipt_id = ?').get(id) as { n: number }).n
  // Dasselbe Sicherheitsnetz wie beim Lesen: „Rabatt 1,00“ wird ein Abzug, „Pfand“ eine Pfandzeile.
  const { kind, flipSign } = normalizeKind(null, input.name, input.priceCents)
  const categoryId = kind === 'item' ? (input.categoryId ?? null) : null
  const newId = db.transaction(() => {
    const result = db
      .prepare(
        `INSERT INTO items (receipt_id, photo_id, line_no, raw_text, rule_key, name, price_cents, category_id, confidence, kind, category_source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        lastPhoto?.id ?? null,
        lineNo,
        input.name,
        ruleKey(input.name),
        input.name,
        flipSign ? -input.priceCents : input.priceCents,
        categoryId,
        categoryId != null ? 1 : null,
        kind,
        categoryId != null ? 'user' : null,
      )
    relinkReceipt(id)
    return Number(result.lastInsertRowid)
  })()
  return c.json(getItem(newId))
})

const linkSchema = z.union([
  z.object({ scope: z.literal('item'), parentId: z.number().int() }),
  z.object({ scope: z.literal('receipt') }),
  z.object({ scope: z.literal('auto') }),
])

/**
 * Standard für „Merken“: ja, außer bei „Sonstiges“ (sonst entstehen dauerhaft falsche Regeln) und
 * „Ausgeschlossen“ (wird nie gemerkt, PLAN.md Abschnitt 14).
 */
function rememberByDefault(categoryId: number): boolean {
  return categoryId !== otherCategoryId() && categoryId !== excludedCategoryId(db)
}

const NEVER_REMEMBERED = '„Ausgeschlossen“ wird nie gemerkt – jede Position wird einzeln ausgeschlossen'

api.patch('/items/:id', async (c) => {
  const id = idParam(c.req.param('id'))
  const patch = await body(
    c,
    z.object({
      name: itemName.optional(),
      priceCents: cents.optional(),
      categoryId: z.number().int().nullable().optional(),
      remember: z.boolean().optional(),
      readStatus: z.enum(['ok', 'uncertain', 'unreadable']).optional(),
      link: linkSchema.optional(),
      applyToSameText: z.boolean().optional(),
      excluded: z.boolean().optional(),
      health: z.enum(HEALTH_VALUES).nullable().optional(),
    }),
  )
  const row = db.prepare('SELECT rule_key, kind, receipt_id FROM items WHERE id = ?').get(id) as {
    rule_key: string
    kind: LineKind
    receipt_id: number
  } | null
  if (!row) fail(404, 'Position nicht gefunden')
  if (patch.categoryId != null && !categoryExists(patch.categoryId)) fail(400, 'Unbekannte Kategorie')
  if ((patch.categoryId !== undefined || patch.excluded !== undefined) && row.kind !== 'item') {
    fail(400, 'Rabatte, Pfand und Leergut haben keine eigene Kategorie – sie zählen bei ihrem Artikel bzw. als Pfand')
  }
  if (patch.health !== undefined && row.kind !== 'item') fail(400, 'Rabatte, Pfand und Leergut haben keine eigene Einstufung – sie zählen bei ihrem Artikel')
  // „Ausgeschlossen“ über die Kategorie gewählt wirkt wie „Ausschließen“.
  const excludedId = excludedCategoryId(db)
  const exclude = patch.excluded ?? (patch.categoryId != null && patch.categoryId === excludedId ? true : undefined)
  if (exclude !== undefined && (patch.remember || patch.applyToSameText)) fail(400, NEVER_REMEMBERED)
  if (patch.excluded !== undefined && patch.categoryId !== undefined) fail(400, 'Bitte entweder eine Kategorie wählen oder ausschließen')
  if (patch.link !== undefined) {
    if (row.kind !== 'discount' && row.kind !== 'deposit') fail(400, 'Nur Rabatte und Pfand lassen sich einem Artikel zuordnen')
    if (patch.link.scope === 'item') {
      const parent = db.prepare('SELECT kind, receipt_id, overlap FROM items WHERE id = ?').get(patch.link.parentId) as {
        kind: LineKind
        receipt_id: number
        overlap: number
      } | null
      if (!parent || parent.receipt_id !== row.receipt_id || parent.kind !== 'item' || parent.overlap !== 0) {
        fail(400, 'Der gewählte Artikel steht nicht auf diesem Bon')
      }
    }
  }

  db.transaction(() => {
    if (patch.name !== undefined) db.prepare('UPDATE items SET name = ? WHERE id = ?').run(patch.name, id)
    if (patch.priceCents !== undefined) db.prepare('UPDATE items SET price_cents = ? WHERE id = ?').run(patch.priceCents, id)
    if (patch.readStatus !== undefined) db.prepare('UPDATE items SET read_status = ? WHERE id = ?').run(patch.readStatus, id)
    // Gesundheit von Hand: unabhängig von Kategorie und „Ausgeschlossen“; gemerkt wird standardmäßig.
    if (patch.health !== undefined) setItemHealth(db, id, patch.health, patch.remember ?? true)
    if (exclude === true) excludeItem(db, id)
    else if (exclude === false) includeItem(db, id)
    else if (patch.categoryId !== undefined) {
      // Eine neu gewählte Kategorie ersetzt auch, was vor dem Ausschließen galt.
      db.prepare(
        'UPDATE items SET category_id = ?, confidence = ?, category_source = ?, category_before_exclusion = NULL, source_before_exclusion = NULL WHERE id = ?',
      ).run(patch.categoryId, patch.categoryId === null ? null : 1, patch.categoryId === null ? null : 'user', id)
      if (patch.categoryId !== null && (patch.remember ?? rememberByDefault(patch.categoryId))) rememberRule(row.rule_key, patch.categoryId)
      if (patch.categoryId !== null && patch.applyToSameText) applyCategoryToSameText(db, row.rule_key, patch.categoryId, id)
    }
    if (patch.link !== undefined) {
      const link = patch.link
      if (link.scope === 'auto') db.prepare('UPDATE items SET link_source = NULL WHERE id = ?').run(id)
      else {
        db.prepare("UPDATE items SET parent_id = ?, link_scope = ?, link_source = 'user' WHERE id = ?").run(
          link.scope === 'item' ? link.parentId : null,
          link.scope satisfies LinkScope,
          id,
        )
      }
    }
    relinkReceipt(row.receipt_id)
  })()
  return c.json(getItem(id))
})

api.delete('/items/:id', (c) => {
  const id = idParam(c.req.param('id'))
  const row = db.prepare('SELECT receipt_id FROM items WHERE id = ?').get(id) as { receipt_id: number } | null
  if (!row) fail(404, 'Position nicht gefunden')
  db.transaction(() => {
    db.prepare('DELETE FROM items WHERE id = ?').run(id)
    relinkReceipt(row.receipt_id)
  })()
  return c.json({ ok: true })
})

// ---- Prüfliste ------------------------------------------------------------

/**
 * Positionen in „Sonstiges“, die nicht der Nutzer selbst so eingeordnet hat – nicht aus ganz
 * ausgeschlossenen Bons (ein Bon mit einer Sonstiges-Position hat nicht nur ausgeschlossene Artikel,
 * deshalb genügt hier der Schalter).
 */
const OTHER_RECHECK_SQL = `FROM items i JOIN categories c ON c.id = i.category_id JOIN receipts r ON r.id = i.receipt_id
  WHERE c.key = '${OTHER_CATEGORY_KEY}' AND i.kind = 'item' AND i.overlap = 0
    AND (i.category_source IS NULL OR i.category_source <> 'user') AND ${RECEIPT_SWITCH_OFF_SQL('r')}`

function neighbor(row: LinkRow | undefined): ReviewNeighbor | null {
  return row ? { rawText: row.raw_text, name: row.name, priceCents: row.price_cents, kind: row.kind } : null
}

function nearestItemIndex(rows: LinkRow[], from: number, step: -1 | 1): number | null {
  for (let i = from + step; i >= 0 && i < rows.length; i += step) if (rows[i]!.kind === 'item') return i
  return null
}

/** Gründe, die sich in der Prüfliste lösen lassen (Summe und Lesung brauchen das Bon-Detail). */
const REVIEW_REASONS: ReceiptReason[] = ['duplicate', 'foreign_currency', 'date_missing', 'date_uncertain', 'date_implausible']

/**
 * Foto für den geschätzten Ausschnitt in der Prüfliste: Zeilen der Lesung, Kopf und Summe (wie `toPhoto`);
 * null ohne Lesung.
 */
function reviewPhotoReader(): (photoId: number) => ReviewPhoto | null {
  const query = db.prepare(
    `SELECT file, json_array_length(extraction, '$.lines') AS lineCount, json_extract(extraction, '$.hasHeader') AS hasHeader,
       json_extract(extraction, '$.hasTotal') AS hasTotal, json_extract(extraction, '$.total') IS NOT NULL AS withTotal
     FROM photos WHERE id = ? AND extraction IS NOT NULL`,
  )
  const cache = new Map<number, ReviewPhoto | null>()
  return (id) => {
    if (!cache.has(id)) {
      const row = query.get(id) as { file: string; lineCount: number | null; hasHeader: number | null; hasTotal: number | null; withTotal: number } | null
      cache.set(
        id,
        row
          ? { id, url: photoUrl({ id, file: row.file }), lineCount: row.lineCount ?? 0, hasHeader: row.hasHeader !== 0, hasTotal: row.hasTotal === 1 && row.withTotal === 1 }
          : null,
      )
    }
    return cache.get(id)!
  }
}

/** Lage einer Zeile auf ihrem Foto (PLAN.md Abschnitt 21), falls bekannt. */
function lineMarkReader(): (photoId: number, lineNo: number) => LineMark | null {
  const query = db.prepare('SELECT line_positions AS positions FROM photos WHERE id = ?')
  const cache = new Map<number, Array<LinePosition | null> | null>()
  return (id, lineNo) => {
    if (!cache.has(id)) {
      const row = query.get(id) as { positions: string | null } | null
      cache.set(id, row?.positions ? (JSON.parse(row.positions) as Array<LinePosition | null>) : null)
    }
    const positions = cache.get(id)
    return positions ? lineMark(positions, lineNo) : null
  }
}

/**
 * Bons mit Duplikat, Fremdwährung oder Datumsproblem – nicht, solange sie noch verarbeitet werden,
 * und nicht, wenn sie ganz ausgeschlossen sind (dann zählt ihr Datum nirgends).
 */
function reviewReceipts(reviewPhoto: (photoId: number) => ReviewPhoto | null): ReviewReceipt[] {
  const photoIds = db.prepare('SELECT id, file FROM photos WHERE receipt_id = ? ORDER BY position, id')
  return listReceipts(
    `WHERE r.duplicate_of IS NOT NULL OR r.date_issue IS NOT NULL OR (r.currency IS NOT NULL AND r.currency <> 'EUR' AND r.euro_cents IS NULL)`,
  )
    .filter((r) => !r.fullyExcluded && !r.reasons.includes('pending') && r.reasons.some((x) => REVIEW_REASONS.includes(x)))
    .map((r) => {
      const rows = photoIds.all(r.id) as Array<{ id: number; file: string }>
      const photos = rows.map((p) => reviewPhoto(p.id)).filter((p): p is ReviewPhoto => p !== null)
      return { ...r, ...receiptChecks(r.id), photoUrl: rows.length > 0 ? photoUrl(rows[0]!) : null, photos }
    })
}

function reviewResponse(): ReviewResponse {
  const candidates = db
    .prepare(
      `SELECT ${itemColumns('i')}, i.rule_key AS ruleKey, r.merchant, r.merchant_type AS merchantType, r.date,
         -- Zeilennummer für den Ausschnitt nur, wenn die Zeile wirklich aus der Lesung dieses Fotos stammt
         -- (von Hand angelegte Positionen hängen am letzten Foto, stehen aber nicht darauf).
         CASE WHEN json_extract(p.extraction, '$.lines[' || i.line_no || '].rawText') IS i.raw_text THEN i.line_no END AS lineNo
       FROM items i JOIN receipts r ON r.id = i.receipt_id
       LEFT JOIN photos p ON p.id = i.photo_id
       WHERE i.overlap = 0 AND (${OPEN_ITEM_SQL('i')} OR ${HEALTH_OPEN_SQL('i')})
         -- Positionen eines (möglicherweise) doppelten Bons erst nach der Entscheidung zum Bon.
         AND r.duplicate_of IS NULL
         -- Positionen, die gerade eingeordnet werden, kämen sonst kurz vorher in die Prüfliste.
         AND (p.status IS NULL OR p.status <> 'classifying')
       ORDER BY i.receipt_id DESC, i.id`,
    )
    .all() as Array<Omit<ReviewItem, 'before' | 'after' | 'photo' | 'mark'> & { ruleKey: string }>
  // Ausgeschlossenes muss nie eingeordnet werden: nichts aus ganz ausgeschlossenen Bons (Schalter oder
  // alle Artikel ausgeschlossen). Artikel mit offener Kategorie sind nie ausgeschlossen – sie haben keine
  // Kategorie; bei offener Gesundheit schließt HEALTH_OPEN_SQL ausgeschlossene aus.
  const exclusions = receiptExclusions(db, [...new Set(candidates.map((r) => r.receiptId))])
  const open = candidates.filter((r) => !exclusions.get(r.receiptId)?.fullyExcluded)

  const rowsOf = new Map<number, LinkRow[]>()
  const rows = (receiptId: number) => {
    let list = rowsOf.get(receiptId)
    if (!list) rowsOf.set(receiptId, (list = receiptRows(db, receiptId)))
    return list
  }
  const reviewPhoto = reviewPhotoReader()
  const markOf = lineMarkReader()
  const withContext = ({ ruleKey: _key, ...item }: (typeof open)[number]): ReviewItem => {
    const list = rows(item.receiptId)
    const i = list.findIndex((r) => r.id === item.id)
    const photo = item.lineNo !== null && item.photoId !== null ? reviewPhoto(item.photoId) : null
    const lineNo = photo ? item.lineNo : null
    const mark = photo && lineNo !== null ? markOf(photo.id, lineNo) : null
    return { ...item, before: neighbor(list[i - 1]), after: neighbor(list[i + 1]), photo, lineNo, mark }
  }

  const groups: ReviewGroup[] = []
  const byKey = new Map<string, ReviewGroup>()
  const links: ReviewLink[] = []
  for (const row of open) {
    if (row.kind === 'item') {
      const key = row.ruleKey || `#${row.id}`
      let group = byKey.get(key)
      if (!group) {
        group = { key, items: [] }
        byKey.set(key, group)
        groups.push(group)
      }
      group.items.push(withContext(row))
    } else {
      const { rows: list, results } = computeLinks(db, row.receiptId)
      const i = list.findIndex((r) => r.id === row.id)
      const result = results[i]
      const prev = nearestItemIndex(list, i, -1)
      const next = nearestItemIndex(list, i, 1)
      const suggestion = result?.suggestion
      links.push({
        discount: withContext(row),
        previous: prev === null ? null : getItem(list[prev]!.id),
        next: next === null ? null : getItem(list[next]!.id),
        suggestion: suggestion === 'receipt' ? 'receipt' : suggestion == null ? null : suggestion < i ? 'previous' : 'next',
      })
    }
  }
  const otherRecheckCount = (db.prepare(`SELECT count(*) AS n ${OTHER_RECHECK_SQL}`).get() as { n: number }).n
  const receipts = reviewReceipts(reviewPhoto)
  const joins = listPartLinks(['suggested'])
  const articles = open.filter((r) => r.kind === 'item')
  return {
    groups,
    links,
    receipts,
    joins,
    // Jede Position einmal, auch wenn Kategorie und Gesundheit offen sind.
    openCount: open.length + receipts.length + joins.length,
    categoryOpenCount: articles.filter((r) => r.categoryId === null).length,
    healthOpenCount: articles.filter((r) => r.health === null && r.suggestedHealth !== null).length,
    otherRecheckCount,
    healthMissing: healthMissing(db),
  }
}

api.get('/review', (c) => c.json(reviewResponse()))

api.post('/review/assign', async (c) => {
  const input = await body(
    c,
    z.object({
      itemIds: z.array(z.number().int()).min(1).max(500),
      categoryId: z.number().int().optional(),
      health: z.enum(HEALTH_VALUES).optional(),
      remember: z.boolean().optional(),
    }),
  )
  if ((input.categoryId === undefined) === (input.health === undefined)) fail(400, 'Bitte entweder eine Kategorie oder eine Gesundheit wählen')
  if (input.categoryId !== undefined) {
    if (!categoryExists(input.categoryId)) fail(400, 'Unbekannte Kategorie')
    if (input.categoryId === excludedCategoryId(db)) fail(400, NEVER_REMEMBERED)
  }
  const items = input.itemIds.map(
    (id) => db.prepare('SELECT id, kind, rule_key, receipt_id FROM items WHERE id = ?').get(id) as {
      id: number
      kind: LineKind
      rule_key: string
      receipt_id: number
    } | null,
  )
  if (items.some((i) => !i)) fail(404, 'Position nicht gefunden')
  if (items.some((i) => i!.kind !== 'item')) {
    fail(400, input.health ? 'Rabatte, Pfand und Leergut haben keine eigene Einstufung' : 'Rabatte, Pfand und Leergut haben keine eigene Kategorie')
  }
  const keys = new Set(items.map((i) => i!.rule_key))
  db.transaction(() => {
    if (input.health !== undefined) {
      // Gesundheit von Hand: sicher, ändert nie die Kategorie; gemerkt wird standardmäßig (wie im Detail).
      for (const item of items) setItemHealth(db, item!.id, input.health, false)
      if (input.remember ?? true) for (const key of keys) rememberHealth(db, key, input.health, items[0]!.id)
      return
    }
    const categoryId = input.categoryId!
    const set = db.prepare("UPDATE items SET category_id = ?, confidence = 1, category_source = 'user' WHERE id = ?")
    for (const item of items) set.run(categoryId, item!.id)
    if (input.remember ?? rememberByDefault(categoryId)) for (const key of keys) rememberRule(key, categoryId)
    for (const receiptId of new Set(items.map((i) => i!.receipt_id))) relinkReceipt(receiptId)
  })()
  return c.json({ ok: true })
})

/**
 * „Sonstiges neu prüfen“: legt alle Positionen in Sonstiges, die nicht der Nutzer selbst so
 * eingeordnet hat, mit einem neuen Vorschlag des Klassifizierers zurück in die Prüfliste. Es wird
 * nichts automatisch umgeordnet (Entscheidung des Besitzers, PLAN.md Abschnitt 12 Punkt 8).
 * Scheitert das Modell für einen Bon, bleibt „Sonstiges“ der Vorschlag.
 */
api.post('/review/recheck-other', async (c) => {
  const rows = db.prepare(`SELECT i.id, i.receipt_id ${OTHER_RECHECK_SQL} ORDER BY i.receipt_id, i.id`).all() as Array<{
    id: number
    receipt_id: number
  }>
  const otherId = otherCategoryId()
  const categories = allCategories()
  const byReceipt = new Map<number, number[]>()
  for (const r of rows) byReceipt.set(r.receipt_id, [...(byReceipt.get(r.receipt_id) ?? []), r.id])
  const reopen = db.prepare(
    'UPDATE items SET category_id = NULL, category_source = NULL, suggested_category_id = ?, confidence = ? WHERE id = ?',
  )
  const receipts = [...byReceipt.entries()]
  const options = classifyOptionsFromConfig()
  // Höchstens drei Bons gleichzeitig beim Modell.
  for (let start = 0; start < receipts.length; start += 3) {
    await Promise.all(
      receipts.slice(start, start + 3).map(async ([receiptId, ids]) => {
        const request = classifyRequest(receiptId, ids)
        let results: Awaited<ReturnType<typeof classifyItems>> | null = null
        const calls: ModelCall[] = []
        try {
          results = await classifyItems(request, categories, options, calls)
        } catch (err) {
          console.error(`Sonstiges neu prüfen, Bon ${receiptId}: Modell nicht erreichbar, Vorschlag bleibt Sonstiges:`, err)
        }
        // Gefragt wird je Bon über mehrere Fotos hinweg: die Kosten hängen am Bon (usage.ts).
        recordCalls(db, options.provider, calls, { receiptId })
        db.transaction(() => {
          ids.forEach((id, k) => {
            const r = results?.[k]
            if (r && r.categoryId !== null) reopen.run(r.categoryId, r.confidence, id)
            else reopen.run(otherId, null, id)
            // Gesundheit und Produktart kommen im selben Aufruf mit; nur, wo noch keine Einstufung steht.
            healthFromModel(db, id, r, options.healthMinConfidence)
          })
          relinkReceipt(receiptId)
        })()
      }),
    )
  }
  return c.json({ count: rows.length })
})

// ---- Auswertung -----------------------------------------------------------

/**
 * Auswertung eines Zeitraums (`statsFor` in counting.ts); ohne Angabe gilt der laufende Monat. Liefert jeden
 * Monat des Zeitraums, deshalb höchstens `MAX_MONTHS`.
 */
api.get('/stats', (c) => {
  const now = today()
  const from = validDate(c.req.query('from')) ?? `${now.slice(0, 7)}-01`
  const to = validDate(c.req.query('to')) ?? now
  if (from > to) fail(400, 'Der Zeitraum endet vor seinem Anfang')
  if (monthCount(from, to) > MAX_MONTHS) fail(400, `Der Zeitraum ist zu lang (höchstens ${MAX_MONTHS / 12} Jahre)`)
  return c.json(statsFor(db, from, to, now))
})

/** Alle Monate mit Bons und ihre Ausgaben (`monthTotals`): Zeitraum-Panel und „Alles“ (PLAN.md Abschnitt 25). */
api.get('/months', (c) => {
  const response: MonthTotal[] = monthTotals(db)
  return c.json(response)
})

// ---- Gesundheit (PLAN.md Abschnitt 15) ------------------------------------------------------------

/** Seite „Gesundheit“: Summen wie die Auswertung, dazu was noch nachzutragen ist. Standard: laufender Monat. */
api.get('/health', (c) => {
  const now = today()
  const from = validDate(c.req.query('from')) ?? `${now.slice(0, 7)}-01`
  const to = validDate(c.req.query('to')) ?? now
  if (from > to) fail(400, 'Der Zeitraum endet vor seinem Anfang')
  const response: HealthResponse = { ...healthFor(db, from, to), missing: healthMissing(db) }
  return c.json(response)
})

/**
 * Trend-Graph der Übersicht: Anteil „nicht bevorzugt“ je Woche bzw. Monat bis zum Ende des Zeitraums
 * (höchstens heute) und die Tendenz (shared/health-trend.ts). Standard: laufender Monat.
 */
api.get('/health/trend', (c) => {
  const now = today()
  const from = validDate(c.req.query('from')) ?? `${now.slice(0, 7)}-01`
  const to = validDate(c.req.query('to')) ?? now
  if (from > to) fail(400, 'Der Zeitraum endet vor seinem Anfang')
  const response: HealthTrendResponse = { ...healthTrendFor(db, from, to, now), missing: healthMissing(db) }
  return c.json(response)
})

// ---- Positionen-Seite und Detailseite ---------------------------------------

/**
 * Alle Positionen des Zeitraums; gefiltert, sortiert und gruppiert wird im Browser
 * (shared/positions.ts). Ohne Angabe gilt wie bei /stats der laufende Monat.
 */
api.get('/items', (c) => {
  const now = new Date().toISOString().slice(0, 10)
  const from = validDate(c.req.query('from')) ?? `${now.slice(0, 7)}-01`
  const to = validDate(c.req.query('to')) ?? now
  if (from > to) fail(400, 'Der Zeitraum endet vor seinem Anfang')
  const response: ItemsResponse = { from, to, items: listItemRows(db, from, to) }
  return c.json(response)
})

api.get('/items/:id', (c) => {
  const data = getItemDetail(db, idParam(c.req.param('id')))
  if (!data) fail(404, 'Diese Position gibt es nicht mehr. Vielleicht wurde der Bon gelöscht.')
  const { photoId, ...rest } = data
  const photo = photoId === null ? null : photoRow(photoId)
  const detail: ItemDetail = { ...rest, photo: photo ? toPhoto(photo) : null }
  return c.json(detail)
})

// ---- Gesundheit nachtragen (health-fill.ts): POST /health/fill startet, GET /health/fill zeigt den Zustand ----
api.route('/', healthFillRoutes(healthFill))

// ---- API-Kosten (usage-api.ts) ------------------------------------------------
api.route('/', apiCostRoutes)

// ---- Prognosen (forecast-api.ts, PLAN.md Abschnitt 16) --------------------------------------
api.route('/', forecastRoutes(db, today))

// ---- Druckausgabe eines Monats (report.ts, PLAN.md Abschnitt 18) ------------------------------
api.route('/', reportRoutes(db, today))
