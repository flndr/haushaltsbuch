// Warteschlange: liest bis zu AI_PARALLEL Fotos gleichzeitig (Standard 3), ordnet sie aber eins nach dem
// anderen in Upload-Reihenfolge zu (genauer: in der Reihenfolge, in der sie geholt wurden) – mit demselben
// Ergebnis, als liefen sie einzeln. Die Reihenfolge ist wichtig, weil ein Foto die Fortsetzung des vorherigen
// sein kann.
//
// Ablauf eines Fotos: queued → processing (Lesen) → classifying (gelesen und einem Bon
// zugeordnet, Positionen werden eingeordnet) → done. Der Wechsel auf classifying passiert in
// derselben Transaktion wie das Anlegen der Positionen. Bricht der Server beim Einordnen ab,
// nimmt der Worker das Foto nach dem Neustart wieder auf und ordnet die offenen Positionen ein;
// Fotos in processing kommen beim Start zurück in die Schlange (`requeueInterrupted` in db.ts).
//
// Danach, nur für Fotos mit einer Frage beim Prüfen: Zeilen auf dem Foto suchen (`locatePhoto`, PLAN.md
// Abschnitt 21), ein eigener Modellaufruf. Er ändert nichts am Status (das Foto ist schon done) und kommt
// erst dran, wenn kein Foto mehr aufs Lesen oder Einordnen wartet. Was noch aussteht, steht in
// `photos.locate_status`; was scheitert, wird nie von selbst wiederholt.
//
// Gleichzeitig (docs/ARCHITEKTUR.md, „Gleichzeitig lesen“):
// - Bis zu `config.ai.parallel` Durchgänge (`runLoop`) holen sich je ein Foto (`takeNext`, synchron: Status
//   processing, bevor das nächste gewählt wird) und bearbeiten es ganz: lesen, zuordnen, einordnen. Danach
//   holen sie das nächste; ein neuer Upload kommt so im laufenden Durchgang mit dran.
// - Gleichzeitig laufen nur die Modellaufrufe (Lesen, Nachlesen, Einordnen). Was von der Reihenfolge
//   abhängt – die Bewertung fürs Nachlesen (`judge`), Zuordnen, Zusammensetzen, Duplikate – macht ein Foto
//   erst, wenn das vor ihm geholte Foto zugeordnet oder gescheitert ist (`turn`). Diese Schritte sind
//   synchron (bun:sqlite) und ohne `await` dazwischen; zwei Fotos werden also nie gleichzeitig zugeordnet.
// - Ein Foto, das vor seinem Vorgänger fertig gelesen ist, wartet deshalb mit dem Zuordnen. Allein auf
//   `joinParts` (beide Richtungen) zu vertrauen genügte nicht: „Fortsetzung“ ohne gemeinsame Zeile hängt nur
//   über `prev_photo_id` an, und ob nachgelesen wird, hängt vom schon zugeordneten Teil darüber ab.
// - Nachlesen nachholen (PLAN.md Abschnitt 22): Das letzte Foto eines Uploads entscheidet für die Fotos, deren
//   Randzeile auf ein Nachbarfoto gewartet hat, und holt das Nachlesen nach, bevor es seinen Platz freigibt.
import fs from 'node:fs'
import { checkPositions, type LinePosition } from '../shared/line-positions.ts'
import type { MerchantType, NameSource, PriceStatus, ReadStatus, TextStatus } from '../shared/types.ts'
import {
  classifyItems,
  classifyOptionsFromConfig,
  extractionLines,
  JudgeError,
  locateLines,
  locateOptionsFromConfig,
  modelErrorLog,
  readFailureText,
  readOptionsFromConfig,
  readReceipt,
  rereadPhoto,
  usageOfError,
  type ClassifyRequest,
  type Extraction,
  type ModelCall,
  type Reading,
} from './ai.ts'
import { refreshDuplicate, refreshDuplicatesAround } from './checks.ts'
import { config } from './config.ts'
import { allCategories, db } from './db.ts'
import { healthFromModel, healthFromRules, healthFromSameText, knownProductTypes } from './health.ts'
import {
  belongsToPrevious,
  catchUpCounterpart,
  catchUpPrefersSecond,
  checkReading,
  deriveReadStatus,
  eurosToCents,
  merchantsFit,
  type ReadingCheck,
} from './logic.ts'
import { partOf, seamCandidates, suggest, type SeamCandidate } from './parts.ts'
import { receiptRows } from './relink.ts'
import {
  attachPhoto,
  createReceipt,
  forCompare,
  HEALTH_OPEN_SQL,
  mergeReceipts,
  OPEN_ITEM_SQL,
  overlapWithReceipt,
  photoFile,
  photoRow,
  relinkReceipt,
  type PhotoRow,
  type StoredReread,
} from './store.ts'
import { readingCalls, recordCalls } from './usage.ts'

/** Ein geholtes Foto. `turn` erfüllt sich, wenn das davor geholte Foto zugeordnet oder gescheitert ist. */
type Task =
  | { step: 'read'; photo: PhotoRow; turn: Promise<void>; release: () => void }
  /** nach einem Neustart in classifying: schon zugeordnet, es fehlt nur das Einordnen */
  | { step: 'classify'; photo: PhotoRow }
  /** fertig (done), gesucht wird nur noch die Lage der Zeilen */
  | { step: 'locate'; photo: PhotoRow }
  /** Nachlesen nachholen, das nach einem Neustart (oder Löschen) liegen geblieben ist (PLAN.md Abschnitt 22) */
  | { step: 'catchup'; photo: PhotoRow; turn: Promise<void>; release: () => void }

/** Fotos, die gerade ein Durchgang bearbeitet (auch solche in classifying). */
const taken = new Set<number>()
/** Fotos, deren Nachlesen gerade nachgeholt wird; getrennt von `taken`, weil dasselbe Foto zugleich gesucht werden kann. */
const catchingUp = new Set<number>()
/** Erfüllt sich, wenn das zuletzt geholte Foto zugeordnet oder gescheitert ist. */
let lastTurn: Promise<void> = Promise.resolve()
let loops = 0
let idleWaiters: Array<() => void> = []

/** Stößt die Verarbeitung an; mehrfaches Aufrufen ist harmlos. */
export function wakeWorker(): void {
  while (loops < config.ai.parallel) {
    const task = takeNext()
    if (!task) return
    loops++
    void runLoop(task)
  }
}

/** Wartet, bis die Warteschlange leer ist (für Tests und Skripte). */
export async function workerIdle(): Promise<void> {
  while (loops > 0) await new Promise<void>((resolve) => idleWaiters.push(resolve))
}

/** So viele Fotos werden gerade bearbeitet (gelesen, warten aufs Zuordnen, werden eingeordnet oder ihre Zeilen gesucht). */
export function workerActive(): number {
  return taken.size
}

/** Ein Durchgang: bearbeitet Fotos, bis keins mehr wartet. */
async function runLoop(first: Task): Promise<void> {
  try {
    // Holt synchron nach dem vorigen Foto das nächste; sind (nach Verkleinern von AI_PARALLEL) zu viele
    // Durchgänge unterwegs, endet dieser.
    for (let task: Task | null = first; task; task = loops <= config.ai.parallel ? takeNext() : null) await runTask(task)
  } finally {
    loops--
    if (loops === 0) {
      const waiters = idleWaiters
      idleWaiters = []
      for (const resolve of waiters) resolve()
    }
  }
}

/**
 * Zuerst ein liegen gebliebenes Nachholen (`nextCatchUp`), dann das älteste wartende Foto (queued, oder classifying
 * nach einem Neustart), das noch kein Durchgang hat; gibt es keins, das älteste, dessen Zeilen noch gesucht werden sollen.
 * Synchron: Status und `taken` stehen, bevor ein anderer Durchgang wählen kann – kein Foto wird doppelt geholt.
 */
function takeNext(): Task | null {
  const pending = nextCatchUp()
  if (pending) return pending
  const photo = db
    .prepare(
      `SELECT * FROM photos WHERE status IN ('queued', 'classifying') AND id NOT IN (SELECT value FROM json_each(?))
       ORDER BY id LIMIT 1`,
    )
    .get(JSON.stringify([...taken])) as PhotoRow | null
  if (!photo) return nextToLocate()
  taken.add(photo.id)
  if (photo.status === 'classifying') return { step: 'classify', photo }
  db.prepare("UPDATE photos SET status = 'processing', error = NULL WHERE id = ?").run(photo.id)
  const turn = lastTurn
  let release!: () => void
  lastTurn = new Promise<void>((resolve) => (release = resolve))
  return { step: 'read', photo: { ...photo, status: 'processing', error: null }, turn, release }
}

/**
 * Liegen gebliebenes Nachholen (PLAN.md Abschnitt 22). Im Normalfall holt das Foto nach, mit dem ein Upload endet,
 * noch während es an der Reihe ist (`readAndPlace`). Hierher kommt es nur, wenn der Server dazwischen beendet wurde
 * oder das letzte Foto eines Uploads gelöscht wurde: Dann entscheidet `sweepWaiting` für Uploads, in denen nichts
 * mehr läuft, und das Nachholen bekommt einen eigenen Platz in der Reihenfolge.
 */
function nextCatchUp(): Task | null {
  sweepWaiting()
  const photo = db
    .prepare(`SELECT * FROM photos WHERE catch_up = 'queued' AND id NOT IN (SELECT value FROM json_each(?)) ORDER BY id LIMIT 1`)
    .get(JSON.stringify([...catchingUp])) as PhotoRow | null
  if (!photo) return null
  catchingUp.add(photo.id)
  const turn = lastTurn
  let release!: () => void
  lastTurn = new Promise<void>((resolve) => (release = resolve))
  return { step: 'catchup', photo, turn, release }
}

/** Entscheidet für wartende Fotos in Uploads, in denen kein Foto mehr kommt und keins mehr bearbeitet wird. */
function sweepWaiting(): void {
  const batches = db.prepare("SELECT DISTINCT batch_id AS batch FROM photos WHERE catch_up = 'waiting'").all() as Array<{ batch: string }>
  for (const { batch } of batches) {
    const busy = db
      .prepare(
        `SELECT 1 FROM photos WHERE batch_id = ? AND (status IN ('queued', 'processing') OR id IN (SELECT value FROM json_each(?)))`,
      )
      .get(batch, JSON.stringify([...taken]))
    if (!busy) db.transaction(() => decideCatchUps(batch, null))()
  }
}

function nextToLocate(): Task | null {
  if (!locateOptionsFromConfig()) return null
  const photo = db
    .prepare(
      `SELECT * FROM photos WHERE status = 'done' AND locate_status = 'queued' AND id NOT IN (SELECT value FROM json_each(?))
       ORDER BY id LIMIT 1`,
    )
    .get(JSON.stringify([...taken])) as PhotoRow | null
  if (!photo) return null
  taken.add(photo.id)
  return { step: 'locate', photo }
}

async function runTask(task: Task): Promise<void> {
  const { id } = task.photo
  try {
    if (task.step === 'locate') {
      await locatePhoto(task.photo)
      return
    }
    if (task.step === 'catchup') {
      try {
        await catchUp(id, task.turn)
      } finally {
        void task.turn.then(task.release)
      }
      return
    }
    const placed = task.step === 'read' ? await readAndPlace(task) : true
    if (!placed) return
    await classifyOpenItems(id)
    const locate = locateOptionsFromConfig() !== null && hasQuestion(id)
    db.prepare("UPDATE photos SET status = 'done', locate_status = ? WHERE id = ?").run(locate ? 'queued' : null, id)
  } catch (err) {
    // Sollte nie passieren (Modellfehler fangen readAndPlace, classifyOpenItems und locatePhoto selbst). Ohne
    // diesen Fang bliebe das Foto in processing oder classifying (oder zum Suchen) stehen und würde immer
    // wieder geholt – beim Suchen jedes Mal mit einem bezahlten Aufruf.
    console.error(`Foto ${id}: unerwarteter Fehler`, err)
    if (task.step === 'locate') db.prepare("UPDATE photos SET locate_status = 'error' WHERE id = ? AND locate_status = 'queued'").run(id)
    db.prepare("UPDATE photos SET status = 'error', error = ? WHERE id = ? AND status = 'processing'").run(`Fehler beim Lesen: ${readFailureText(err)}`, id)
    db.prepare("UPDATE photos SET status = 'done' WHERE id = ? AND status = 'classifying'").run(id)
  } finally {
    if (task.step !== 'catchup') taken.delete(id)
  }
}

/** Liest ein Foto und ordnet es zu, sobald es dran ist; false = gescheitert (Status error). */
async function readAndPlace(task: Extract<Task, { step: 'read' }>): Promise<boolean> {
  const { photo, turn } = task
  /** Fotos dieses Uploads, deren Nachlesen jetzt nachgeholt wird; null = noch nicht entschieden. */
  let catchUps: number[] | null = null
  try {
    const image = fs.readFileSync(photoFile(photo))
    const options = readOptionsFromConfig()
    const check = judge(photo)
    // API-Kosten am Foto festhalten (usage.ts) – auch für Fotos ohne Bon, gescheiterte Aufrufe und wenn erst
    // die Bewertung der fertigen Lesung scheitert.
    const reading = await readReceipt(image, photo.original_name, options, async (e) => {
      // Bewertet wird im Zusammenhang der schon zugeordneten Fotos – erst, wenn der Vorgänger zugeordnet ist.
      await turn
      return check(e)
    }).catch((err: unknown) => {
      const judging = err instanceof JudgeError
      const calls: ModelCall[] = judging ? readingCalls(err.reading) : [{ kind: 'read', model: options.model, usage: usageOfError(err), failed: true }]
      recordCalls(db, options.provider, calls, { photoId: photo.id })
      throw judging ? err.cause : err
    })
    recordCalls(db, options.provider, readingCalls(reading), { photoId: photo.id })
    const { extraction } = reading
    if (!extraction.isReceipt || extraction.lines.length === 0) {
      throw new UserError('Kein lesbarer Bon erkannt – bitte neu fotografieren')
    }
    const reread: StoredReread | null = reading.reread && {
      reasons: reading.reread.reasons,
      winner: reading.reread.winner,
      error: reading.reread.error,
      other: reading.other,
    }
    if (reading.reread) {
      console.log(
        `Foto ${photo.id}: nachgelesen mit ${reading.reread.model} (${reading.reread.reasons.join(', ')}), es gilt die ${reading.reread.winner === 'reread' ? 'zweite' : 'erste'} Lesung`,
      )
    }
    // Ohne Nachlese-Bewertung (z. B. Nachlesen aus) hat readReceipt nicht gewartet.
    await turn
    catchUps = db.transaction(() => {
      db.prepare(
        `UPDATE photos SET extraction = ?, read_model = ?, reread_model = ?, reread = ?, line_positions = NULL, locate_status = NULL,
           status = 'classifying' WHERE id = ?`,
      ).run(JSON.stringify(extraction), reading.model, reading.reread?.model ?? null, reread && JSON.stringify(reread), photo.id)
      // Erst zusammensetzen, dann Duplikate prüfen (PLAN.md Abschnitt 19): Sonst gälte ein kurzer oberer
      // Teil als Teilfoto des unteren und zählte nicht mit.
      const { receiptId, orphans, joined } = joinParts(placePhoto(photo, extraction))
      for (const message of joined) console.log(message)
      refreshDuplicatesAround(db, receiptId)
      for (const id of orphans) refreshDuplicate(db, id)
      if (reading.waited) markWaiting(photo.id)
      return decideCatchUps(photo.batch_id, photo.id)
    })()
    for (const id of catchUps) catchingUp.add(id)
    return true
  } catch (err) {
    const message = err instanceof UserError ? err.message : `Fehler beim Lesen: ${readFailureText(err)}`
    // Erwartete Fälle (z. B. kein Bon auf dem Foto) ohne Stacktrace, Fehler des Anbieters mit Status und
    // Meldung, alles andere vollständig.
    const detail = modelErrorLog(err)
    if (err instanceof UserError) console.error(`Foto ${photo.id}: ${message}`)
    else if (detail) console.error(`Foto ${photo.id}: ${message} – ${detail}`)
    else console.error(`Foto ${photo.id}:`, err)
    db.prepare("UPDATE photos SET status = 'error', error = ? WHERE id = ?").run(message, photo.id)
    return false
  } finally {
    // Der Nachfolger ist erst dran, wenn auch alle Fotos davor zugeordnet oder gescheitert sind – und wenn
    // nachgeholt ist, was dieses Foto als letztes seines Uploads entschieden hat: So ordnet niemand dazwischen zu,
    // und das Ergebnis hängt nicht davon ab, wie viele Fotos gleichzeitig gelesen werden.
    await turn
    try {
      if (catchUps === null) {
        catchUps = db.transaction(() => decideCatchUps(photo.batch_id, photo.id))()
        for (const id of catchUps) catchingUp.add(id)
      }
      for (const id of catchUps) await catchUp(id)
    } catch (err) {
      console.error(`Foto ${photo.id}: Nachlesen nachholen gescheitert`, err)
    } finally {
      task.release()
    }
  }
}

class UserError extends Error {}

/** Führt `fn` in einer Transaktion aus und rollt alles zurück. Synchron: Niemand sonst sieht den Zwischenstand. */
function rolledBack<T>(fn: () => T): T {
  const undo = new Error('zurückgerollt')
  let value!: T
  try {
    db.transaction(() => {
      value = fn()
      throw undo
    })()
  } catch (err) {
    if (err !== undo) throw err
  }
  return value
}

// ---- Nachlesen nachholen (PLAN.md Abschnitt 22) ---------------------------------------------------------
//
// Regel 2 lässt ein Foto ohne Nachlesen zuordnen, wenn sein einziger unsicherer Preis in einer Randzeile steht und
// das Nachbarfoto noch kommen kann (`readReceipt` meldet `waited`). Das Foto wartet dann (`catch_up = 'waiting'`).
// Entschieden wird, wenn das letzte Foto seines Uploads an der Reihe war (zugeordnet oder gescheitert): Hat das
// Nachbarfoto die Zeile übernommen (ausgeblendet), ist nichts zu tun; hat der Nutzer den Preis bestätigt oder
// geändert, auch nicht; sonst wird das Foto nachgelesen, solange das letzte Foto noch an der Reihe ist.

/** Merkt sich nach dem Zuordnen die Randzeile, deren unsicherer Preis auf das Nachbarfoto wartet. */
function markWaiting(photoId: number): void {
  const lines = db.prepare("SELECT line_no AS lineNo FROM items WHERE photo_id = ? AND overlap = 0 AND price_status <> 'ok'").all(photoId) as Array<{
    lineNo: number
  }>
  // Genau eine, wie bei der Bewertung (`judge` ordnet mit denselben Schritten probeweise zu). Sonst wird gleich
  // nachgeholt, ohne eine Zeile zu übernehmen (sollte nie vorkommen).
  if (lines.length !== 1) {
    console.error(`Foto ${photoId}: ${lines.length} statt einer unsicheren Randzeile, es wird gleich nachgelesen`)
    db.prepare("UPDATE photos SET catch_up = 'queued', catch_up_line = NULL WHERE id = ?").run(photoId)
    return
  }
  db.prepare("UPDATE photos SET catch_up = 'waiting', catch_up_line = ? WHERE id = ?").run(lines[0]!.lineNo, photoId)
}

interface WaitedItem {
  id: number
  receipt_id: number
  price_cents: number
  price_status: PriceStatus | null
  read_status: ReadStatus
  text_status: TextStatus | null
  overlap: number
  price_original_cents: number | null
}

function waitedItem(photo: PhotoRow): WaitedItem | null {
  return db
    .prepare(
      `SELECT id, receipt_id, price_cents, price_status, read_status, text_status, overlap, price_original_cents
       FROM items WHERE photo_id = ? AND line_no = ?`,
    )
    .get(photo.id, photo.catch_up_line) as WaitedItem | null
}

/**
 * Hat der Nutzer den Preis schon bestätigt („passt so“), geändert oder den Bon in Euro umgerechnet? Dann wird nicht
 * nachgeholt: Was er setzt, überschreibt niemand.
 */
function userSetPrice(photo: PhotoRow, item: WaitedItem): boolean {
  const read = photo.extraction ? extractionLines(JSON.parse(photo.extraction) as Extraction)[photo.catch_up_line ?? -1] : undefined
  return item.read_status === 'ok' || item.price_status === 'ok' || item.price_original_cents !== null || !read || read.priceCents !== item.price_cents
}

/**
 * Entscheidet für die wartenden Fotos eines Uploads, sobald keins mehr kommen kann: kein anderes Foto des Uploads
 * ist noch in der Schlange oder wird gelesen (`hostId` = das Foto, das gerade an der Reihe war; null = es läuft
 * keins mehr). Gibt die Fotos zurück, deren Nachlesen jetzt nachzuholen ist (`catch_up = 'queued'`).
 */
function decideCatchUps(batchId: string, hostId: number | null): number[] {
  if (hostId !== null) {
    const coming = db.prepare("SELECT 1 FROM photos WHERE batch_id = ? AND id <> ? AND status IN ('queued', 'processing')").get(batchId, hostId)
    if (coming) return []
  }
  const waiting = db.prepare("SELECT * FROM photos WHERE batch_id = ? AND catch_up = 'waiting' ORDER BY id").all(batchId) as PhotoRow[]
  const queued: number[] = []
  const rereadOn = Boolean(readOptionsFromConfig().rereadModel)
  for (const photo of waiting) {
    const item = waitedItem(photo)
    const state = !rereadOn || !item ? 'skipped' : item.overlap === 1 ? 'settled' : userSetPrice(photo, item) ? 'skipped' : 'queued'
    db.prepare('UPDATE photos SET catch_up = ? WHERE id = ?').run(state, photo.id)
    if (state === 'queued') queued.push(photo.id)
  }
  return queued
}

/**
 * Holt das Nachlesen eines Fotos nach: ein Aufruf mit dem Nachlese-Modell (Kosten am Foto), dann – wenn `turn`
 * gegeben ist, erst wenn das Foto davor zugeordnet ist – `applyCatchUp`. Wird nie von selbst wiederholt; nur ein
 * Neustart mitten im Aufruf führt ihn noch einmal aus (wie beim Lesen).
 */
async function catchUp(photoId: number, turn?: Promise<void>): Promise<void> {
  try {
    const photo = photoRow(photoId)
    if (!photo || photo.catch_up !== 'queued') return
    const options = readOptionsFromConfig()
    const model = options.rereadModel ?? null
    let second: Reading | null = null
    let error: string | null = null
    if (model) {
      try {
        second = await rereadPhoto(fs.readFileSync(photoFile(photo)), photo.original_name, { ...options, rereadModel: model })
        recordCalls(db, options.provider, [{ kind: 'reread', model, usage: second.usage, failed: false }], { photoId })
      } catch (err) {
        error = readFailureText(err)
        console.error(`Foto ${photoId}: Nachlesen (nachgeholt) mit ${model} fehlgeschlagen, es gilt die erste Lesung –`, modelErrorLog(err) ?? err)
        recordCalls(db, options.provider, [{ kind: 'reread', model, usage: usageOfError(err), failed: true }], { photoId })
      }
    }
    if (turn) await turn
    db.transaction(() => applyCatchUp(photoId, model, second?.extraction ?? null, error))()
  } catch (err) {
    console.error(`Foto ${photoId}: Nachlesen nachholen gescheitert`, err)
    db.prepare("UPDATE photos SET catch_up = 'done' WHERE id = ? AND catch_up = 'queued'").run(photoId)
  } finally {
    catchingUp.delete(photoId)
  }
}

/**
 * Übernimmt das Ergebnis des nachgeholten Nachlesens. Es gilt weiter die erste Lesung; nur die wartende Randzeile
 * bekommt den Preis der zweiten, wenn er gewinnt (`catchUpPrefersSecond`). Text, Name, Kategorie, Gesundheit und
 * alles andere bleiben. Hat der Nutzer den Preis inzwischen selbst gesetzt oder das Nachbarfoto die Zeile
 * übernommen, ändert sich nichts. Beide Lesungen bleiben gespeichert (`photos.reread`).
 */
function applyCatchUp(photoId: number, model: string | null, second: Extraction | null, error: string | null): void {
  const photo = photoRow(photoId)
  if (!photo || photo.catch_up !== 'queued') return
  if (!model) {
    db.prepare("UPDATE photos SET catch_up = 'skipped' WHERE id = ?").run(photoId)
    return
  }
  const lineNo = photo.catch_up_line
  const item = lineNo === null ? null : waitedItem(photo)
  const first = photo.extraction ? (JSON.parse(photo.extraction) as Extraction) : null
  let otherLineNo: number | null = null
  let adopted = false
  if (lineNo !== null && first && second?.isReceipt && second.lines.length > 0 && item && item.overlap === 0 && !userSetPrice(photo, item)) {
    otherLineNo = catchUpCounterpart(forCompare(first).lines, forCompare(second).lines, lineNo)
    const mine = extractionLines(first)[lineNo]
    const theirs = otherLineNo === null ? undefined : extractionLines(second)[otherLineNo]
    if (mine && theirs && theirs.kind === mine.kind) {
      const { cents } = db.prepare('SELECT coalesce(sum(price_cents), 0) AS cents FROM items WHERE receipt_id = ? AND overlap = 0').get(item.receipt_id) as {
        cents: number
      }
      const { printed } = db.prepare('SELECT printed_total_cents AS printed FROM receipts WHERE id = ?').get(item.receipt_id) as { printed: number | null }
      const firstStatus = item.price_status ?? item.read_status
      if (catchUpPrefersSecond({ cents: item.price_cents, priceStatus: firstStatus }, { cents: theirs.priceCents, priceStatus: theirs.priceStatus }, { visibleCents: cents, printedCents: printed })) {
        db.prepare('UPDATE items SET price_cents = ?, price_status = ?, read_status = ? WHERE id = ?').run(
          theirs.priceCents,
          theirs.priceStatus,
          deriveReadStatus(item.text_status ?? 'ok', theirs.priceStatus),
          item.id,
        )
        adopted = true
      }
    }
  }
  const stored: StoredReread = {
    reasons: ['price_uncertain'],
    winner: 'first',
    error,
    other: second,
    catchUp: { lineNo, otherLineNo, adopted, firstCents: item?.price_cents ?? null, firstPriceStatus: item?.price_status ?? null },
  }
  db.prepare("UPDATE photos SET reread_model = ?, reread = ?, catch_up = 'done' WHERE id = ?").run(model, JSON.stringify(stored), photoId)
  if (adopted) {
    // Mit dem neuen Preis kann eine Nahtstelle jetzt sicher passen, die vorher nur ein Vorschlag war: wie nach dem
    // Zuordnen zusammensetzen, danach Duplikate prüfen.
    relinkReceipt(item!.receipt_id)
    const { receiptId, orphans, joined } = joinParts(item!.receipt_id)
    for (const message of joined) console.log(message)
    refreshDuplicatesAround(db, receiptId)
    for (const id of orphans) refreshDuplicate(db, id)
  }
  console.log(`Foto ${photoId}: nachgelesen mit ${model} (nachgeholt, Zeile ${lineNo}), ${adopted ? 'es gilt der Preis der zweiten Lesung' : 'die Zeile bleibt'}`)
}

/**
 * Kann das Nachbarfoto noch kommen, das eine Randzeile ganz zeigt (Regel 2, PLAN.md Abschnitt 22)? Gefragt wird in
 * `judge`, also erst, wenn alle Fotos davor zugeordnet oder gescheitert sind. Es zählen nur Fotos, die später im
 * selben Upload stehen und noch zu keinem Bon gehören (nach „Erneut versuchen“ sind sie das oft schon). Ihr Status
 * zählt nicht: Ob ein späteres Foto schon gescheitert ist, hängt davon ab, wie schnell es gelesen wurde.
 *
 * - below (unter der letzten Zeile): ein Foto aus der Mediathek (`auto`; `joinParts` kann es in beide Richtungen
 *   ansetzen) oder eine „Fortsetzung“ direkt nach diesem Foto. Eine „Fortsetzung“ weiter hinten hängt an ihrem
 *   eigenen Vorgänger, ein „Neuer Bon“ kommt nie unter ein anderes Foto.
 * - above (über der ersten Zeile): nur, wenn auch dieses Foto `auto` ist und später ein `auto`-Foto kommt. Über ein
 *   Foto mit „Neuer Bon“ setzt `joinParts` nichts, und eine „Fortsetzung“ kommt unter ihr voriges Foto. Andere Fälle
 *   (etwa ein späteres Kamerafoto über einem Foto aus der Mediathek) sind möglich, aber selten: Dort wird
 *   nachgelesen, im Zweifel lieber einmal zu oft.
 */
function neighborsToCome(photo: PhotoRow): { above: boolean; below: boolean } {
  const later = db
    .prepare('SELECT hint, prev_photo_id FROM photos WHERE batch_id = ? AND seq > ? AND receipt_id IS NULL')
    .all(photo.batch_id, photo.seq) as Array<Pick<PhotoRow, 'hint' | 'prev_photo_id'>>
  const auto = later.some((p) => p.hint === 'auto')
  return {
    above: auto && photo.hint === 'auto',
    below: auto || later.some((p) => p.hint === 'continue' && p.prev_photo_id === photo.id),
  }
}

/**
 * Bewertet ein Leseergebnis im ganzen Bon: Das Foto wird probeweise zugeordnet und mit passenden Teilen
 * verbunden, mit denselben Schritten wie danach wirklich, und alles wieder zurückgerollt (`placePhoto` und
 * `joinParts` dürfen deshalb nur die Datenbank ändern). Geprüft werden alle sichtbaren Zeilen des Bons gegen
 * die Summe auf dem Foto, sonst gegen die eines Teils darunter. Eine fehlende Summe ist nur am Ende des
 * Uploads auffällig; mitten in einem langen Bon folgt sie auf einem späteren Foto. Ein unterer Teil, der
 * (noch) allein steht, wird nicht wegen der Summe nachgelesen: Sie gilt für Zeilen, die auf einem anderen
 * Foto stehen (PLAN.md Abschnitt 19). Nach dem Zusammensetzen wird sie geprüft und nur angezeigt.
 *
 * Offener Rand (PLAN.md Abschnitt 22): die erste Zeile ohne Kopf, solange kein Foto darüber hängt, und die letzte
 * ohne Summe, solange keins darunter hängt – beide nur, wenn es noch kommen kann (`neighborsToCome`).
 */
function judge(photo: PhotoRow): (extraction: Extraction) => ReadingCheck {
  const lastInUpload = db.prepare('SELECT 1 FROM photos WHERE batch_id = ? AND seq > ?').get(photo.batch_id, photo.seq) === null
  return (extraction) =>
    rolledBack(() => {
      // Kopf, Summe und Händler des Bons kommen aus der gespeicherten Lesung.
      db.prepare('UPDATE photos SET extraction = ? WHERE id = ?').run(JSON.stringify(extraction), photo.id)
      const part = partOf(db, joinParts(placePhoto(photo, extraction)).receiptId)!
      const isTop = part.first.photoId === photo.id
      const isBottom = part.last.photoId === photo.id
      const alone = isTop && isBottom && !extraction.hasHeader

      const neighbors = neighborsToCome(photo)
      const openTop = isTop && !extraction.hasHeader && neighbors.above
      const openBottom = isBottom && !part.hasTotal && !extraction.hasTotal && extraction.total === null && neighbors.below
      const isOpenEdge = (lineNo: number) => (openTop && lineNo === 0) || (openBottom && lineNo === extraction.lines.length - 1)

      const lines = db
        .prepare(
          `SELECT line_no AS lineNo, price_cents AS priceCents, read_status AS readStatus, price_status AS priceStatus
           FROM items WHERE photo_id = ? AND overlap = 0`,
        )
        .all(photo.id) as Array<{ lineNo: number; priceCents: number; readStatus: ReadStatus; priceStatus: PriceStatus }>
      const others = db
        .prepare('SELECT coalesce(sum(price_cents), 0) AS cents FROM items WHERE receipt_id = ? AND overlap = 0 AND photo_id IS NOT ?')
        .get(part.receiptId, photo.id) as { cents: number }

      const ownTotal = extraction.hasTotal && extraction.total !== null ? eurosToCents(extraction.total) : null
      const lowerTotal = isBottom ? null : (db.prepare('SELECT printed_total_cents AS t FROM receipts WHERE id = ?').get(part.receiptId) as { t: number | null }).t
      return checkReading({
        lines: lines.map((l) => ({ ...l, openEdge: isOpenEdge(l.lineNo) })),
        previousCents: others.cents,
        totalCents: alone ? null : (ownTotal ?? lowerTotal),
        totalExpected: isBottom && !alone && lastInUpload,
      })
    })
}

/**
 * Bon des vorherigen Fotos derselben Serie (`prev_photo_id`), wenn das Foto ihn fortsetzt; null =
 * neuer Bon. Der Vorgänger wird beim Upload festgehalten, damit ein übersprungenes Foto (schon
 * hochgeladen) eine Serie nicht zerreißt. Angehängt wird nur mit mindestens 2 gemeinsamen Artikelzeilen
 * (oder „Fortsetzung“) und wenn der Händler nicht widerspricht.
 */
function previousReceiptFor(photo: PhotoRow, extraction: Extraction): number | null {
  if (photo.prev_photo_id === null) return null
  const prev = db
    .prepare("SELECT * FROM photos WHERE id = ? AND status IN ('classifying', 'done') AND receipt_id IS NOT NULL")
    .get(photo.prev_photo_id) as PhotoRow | null
  if (prev?.receipt_id) {
    const receipt = db.prepare('SELECT printed_total_cents, merchant FROM receipts WHERE id = ?').get(prev.receipt_id) as {
      printed_total_cents: number | null
      merchant: string | null
    }
    if (photo.hint === 'continue') return prev.receipt_id
    if (!merchantsFit(receipt.merchant, extraction.merchant)) return null
    const overlap = overlapWithReceipt(prev.receipt_id, extractionLines(extraction))
    // Nur eine sichere Überlappung zählt; eine schwache (eine Zeile, ein anders gelesener Preis in einer
    // kurzen Überlappung) wird höchstens vorgeschlagen (joinParts).
    const belongs = belongsToPrevious(
      { hint: photo.hint, hasHeader: extraction.hasHeader },
      {
        hasTotal: receipt.printed_total_cents !== null,
        overlapLines: overlap.strength === 'sure' ? overlap.matchedItems : 0,
        prevItems: overlap.prevItems,
      },
    )
    if (belongs) return prev.receipt_id
  }
  return null
}

/** Hängt das Foto an den Bon des vorigen Fotos an oder legt einen neuen Bon an; gibt den Bon zurück. */
function placePhoto(photo: PhotoRow, extraction: Extraction): number {
  const prev = previousReceiptFor(photo, extraction)
  if (prev !== null) {
    const byUser = photo.hint === 'continue'
    attachPhoto(photo.id, prev, extraction, {
      checkDuplicates: false,
      link: byUser ? { status: 'confirmed', reasons: ['continue_hint'] } : { status: 'auto' },
    })
    return prev
  }
  const receiptId = createReceipt()
  attachPhoto(photo.id, receiptId, extraction, { checkDuplicates: false })
  return receiptId
}

/**
 * Teile in beiden Richtungen und über Uploads hinweg verbinden (PLAN.md Abschnitt 19): Solange es einen
 * sicher passenden Teil gibt (mindestens 2 gleiche Zeilen in Folge, Aufbau passt, Händler widerspricht
 * nicht, nicht abgelehnt), wird er angesetzt – der beste zuerst, danach wird erneut gesucht (Mittelteile).
 * Es bleibt jeweils der ältere Bon. Schwächere Treffer werden nur vorgeschlagen. Duplikate prüft danach
 * der Aufrufer; `orphans` sind Bons, die ein neues Original suchen müssen. `joined` sind Meldungen fürs Log;
 * `judge` verwirft sie, weil dort nur probeweise verbunden wird.
 */
function joinParts(receiptId: number): { receiptId: number; orphans: number[]; joined: string[] } {
  let current = receiptId
  const orphans: number[] = []
  const joined: string[] = []
  for (let guard = 0; guard < 100; guard++) {
    const part = partOf(db, current)
    const best: SeamCandidate | undefined = part ? seamCandidates(db, part).find((c) => c.strength === 'sure') : undefined
    if (!best) break
    const other = best.upper.receiptId === current ? best.lower.receiptId : best.upper.receiptId
    const [source, target] = other < current ? [current, other] : [other, current]
    joined.push(
      `Bon ${best.upper.receiptId} und ${best.lower.receiptId} zusammengesetzt (Foto ${best.upper.last.photoId} über ${best.lower.first.photoId}, ${best.seam.pairs.length} gleiche Zeilen)`,
    )
    orphans.push(...mergeReceipts(source, target, { direction: { upper: best.upper.receiptId, lower: best.lower.receiptId }, status: 'auto', checkDuplicates: false }))
    current = target
  }
  const part = partOf(db, current)
  if (part) for (const c of seamCandidates(db, part)) suggest(db, c)
  return { receiptId: current, orphans, joined }
}

interface OpenItem {
  id: number
  receipt_id: number
  rule_key: string
  name_source: NameSource | null
}

/**
 * Ordnet die noch offenen Artikel eines Fotos ein: erst gemerkte Regeln, dann der Klassifizierer
 * mit dem ganzen Bon als Zusammenhang. Rabatte, Pfand und Leergut bekommen keine Kategorie.
 * Ohne Rückfrage übernommen wird nur, was der Klassifizierer als sicher meldet (nie „Sonstiges“).
 * Ist der Produktname nur vermutet (nameSource guess, etwa 70 % richtig), bleibt es beim
 * Vorschlag – sonst ginge eine falsche Vermutung still in die Auswertung ein. Scheitert das Modell,
 * bleiben die Positionen unklassifiziert; der Bon selbst ist trotzdem gespeichert.
 *
 * Gesundheit und Produktart (PLAN.md Abschnitte 15 und 16), unabhängig von der Kategorie: erst eine
 * gemerkte Regel, sonst die Antwort des Sprachmodells aus demselben Aufruf (gilt nur, wenn es sicher ist
 * und der Name nicht nur vermutet; sonst offen mit Vorschlag in der Prüfliste), sonst der jüngste Kauf mit
 * demselben Bon-Text (so bekommen per Regel eingeordnete Positionen beides ohne Modellaufruf).
 */
async function classifyOpenItems(photoId: number): Promise<void> {
  const items = db
    .prepare(
      `SELECT id, receipt_id, rule_key, name_source FROM items
       WHERE photo_id = ? AND overlap = 0 AND kind = 'item' AND category_id IS NULL ORDER BY line_no`,
    )
    .all(photoId) as OpenItem[]
  if (items.length === 0) return
  const receiptId = items[0]!.receipt_id

  // Eine Regel kann auch nur die Gesundheit merken (ohne Kategorie).
  const findRule = db.prepare('SELECT category_id FROM rules WHERE rule_key = ? AND category_id IS NOT NULL')
  const setCategory = db.prepare(
    'UPDATE items SET category_id = ?, confidence = ?, category_source = ?, suggested_category_id = NULL WHERE id = ?',
  )
  const setSuggestion = db.prepare('UPDATE items SET suggested_category_id = ?, confidence = ? WHERE id = ?')

  const open: OpenItem[] = []
  db.transaction(() => {
    for (const item of items) {
      const rule = findRule.get(item.rule_key) as { category_id: number } | null
      if (rule) setCategory.run(rule.category_id, 1, 'rule', item.id)
      else open.push(item)
    }
    healthFromRules(
      db,
      items.map((i) => i.id),
    )
  })()

  if (open.length > 0) {
    const options = classifyOptionsFromConfig()
    const calls: ModelCall[] = []
    try {
      const categories = allCategories()
      const request = classifyRequest(receiptId, open.map((i) => i.id))
      const results = await classifyItems(request, categories, options, calls)
      db.transaction(() => {
        open.forEach((item, k) => {
          const result = results[k]
          healthFromModel(db, item.id, result, options.healthMinConfidence)
          if (!result || result.categoryId === null || !categories.some((c) => c.id === result.categoryId)) return
          if (result.auto && item.name_source !== 'guess') setCategory.run(result.categoryId, result.confidence, 'model', item.id)
          else setSuggestion.run(result.categoryId, result.confidence, item.id)
        })
      })()
    } catch (err) {
      console.error('Klassifizierung fehlgeschlagen, Positionen bleiben unklassifiziert:', err)
    }
    // Eingeordnet wird je Foto; die Kosten hängen deshalb am Foto (usage.ts).
    recordCalls(db, options.provider, calls, { photoId })
  }
  healthFromSameText(
    db,
    items.map((i) => i.id),
  )
  // Gleiche Kategorie davor und danach macht einen Rabatt eindeutig (linkLines). Während des Einordnens
  // kann ein anderes Foto den Bon angesetzt haben (es bleibt der ältere Bon): den jetzigen nehmen.
  const now = db.prepare('SELECT receipt_id FROM photos WHERE id = ?').get(photoId) as { receipt_id: number | null } | null
  if (now?.receipt_id) relinkReceipt(now.receipt_id)
}

/**
 * Steht auf dem Foto eine Zeile, nach der die Prüfliste fragt (Kategorie, Gesundheit oder Rabatt offen)?
 * Wie dort nicht bei (möglicherweise) doppelten und ganz ausgeschlossenen Bons.
 */
function hasQuestion(photoId: number): boolean {
  return (
    db
      .prepare(
        `SELECT 1 FROM items i JOIN receipts r ON r.id = i.receipt_id
         WHERE i.photo_id = ? AND i.overlap = 0 AND (${OPEN_ITEM_SQL('i')} OR ${HEALTH_OPEN_SQL('i')})
           AND r.duplicate_of IS NULL AND r.excluded = 0 LIMIT 1`,
      )
      .get(photoId) !== null
  )
}

/**
 * Sucht die gelesenen Zeilen auf dem Foto, damit die Prüfliste sie markieren kann (PLAN.md Abschnitt 21).
 * Sind die Fragen inzwischen beantwortet, entfällt der Aufruf. Scheitert er oder ist die Antwort
 * unplausibel, bleibt es beim geschätzten Ausschnitt; ein zweiter Versuch kostete noch einmal Geld.
 */
async function locatePhoto(photo: PhotoRow): Promise<void> {
  const options = locateOptionsFromConfig()
  if (!options || !photo.extraction || !hasQuestion(photo.id)) {
    db.prepare('UPDATE photos SET locate_status = NULL WHERE id = ?').run(photo.id)
    return
  }
  const calls: ModelCall[] = []
  let positions: Array<LinePosition | null> | null = null
  try {
    const { lines } = JSON.parse(photo.extraction) as Extraction
    const image = fs.readFileSync(photoFile(photo))
    positions = checkPositions(await locateLines(image, photo.original_name, lines, options, calls), lines.length)
    if (!positions) console.error(`Foto ${photo.id}: Lage der Zeilen unplausibel, der Ausschnitt bleibt geschätzt`)
  } catch (err) {
    console.error(`Foto ${photo.id}: Zeilen nicht gefunden, der Ausschnitt bleibt geschätzt –`, modelErrorLog(err) ?? (err instanceof Error ? err.message : err))
  }
  recordCalls(db, options.provider, calls, { photoId: photo.id })
  // Die Nummern gelten nur für diese Lesung: nach dem Warten nur speichern, wenn sie noch dieselbe ist.
  db.prepare('UPDATE photos SET line_positions = ?, locate_status = ? WHERE id = ? AND extraction = ?').run(
    positions && JSON.stringify(positions),
    positions ? 'done' : 'error',
    photo.id,
    photo.extraction,
  )
}

/** Anfrage an den Klassifizierer: alle sichtbaren Zeilen des Bons, gefragt werden `itemIds`. */
export function classifyRequest(receiptId: number, itemIds: number[]): ClassifyRequest {
  const receipt = db.prepare('SELECT merchant, merchant_type FROM receipts WHERE id = ?').get(receiptId) as {
    merchant: string | null
    merchant_type: MerchantType | null
  }
  const rows = receiptRows(db, receiptId)
  const sources = new Map(
    (
      db.prepare('SELECT id, name_source FROM items WHERE receipt_id = ? AND overlap = 0').all(receiptId) as Array<{
        id: number
        name_source: NameSource | null
      }>
    ).map((r) => [r.id, r.name_source]),
  )
  const index = new Map(rows.map((r, i) => [r.id, i]))
  return {
    merchant: receipt.merchant,
    merchantType: receipt.merchant_type,
    lines: rows.map((r) => ({ rawText: r.raw_text, name: r.name, priceCents: r.price_cents, kind: r.kind, nameSource: sources.get(r.id) ?? null })),
    productTypes: knownProductTypes(db),
    ask: itemIds.map((id) => {
      const i = index.get(id)
      // Gefragt werden nur sichtbare Artikel des Bons; alles andere wäre ein Programmfehler.
      if (i === undefined) throw new Error(`Position ${id} steht nicht sichtbar auf Bon ${receiptId}`)
      return i
    }),
  }
}
