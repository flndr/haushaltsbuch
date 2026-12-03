// Dateien eines Fotos (PLAN.md Abschnitt 24, „Ein Upload, drei Bilder“):
//
// | Bild         | Ordner       | Spalte                 | Wofür                                              |
// | ------------ | ------------ | ---------------------- | -------------------------------------------------- |
// | Modellfassung | `uploads/`  | `photos.file`          | alles, was das Modell bekommt; Fotobetrachter, Ausschnitte |
// | Original     | `originals/` | `photos.original_file` | aufgehoben für später, nirgends gezeigt            |
// | Vorschau     | `previews/`  | `photos.preview_file`  | Listen, Warteschlange, kleine Vorschaubilder       |
//
// Fotos von vor Schritt 15 behalten ihre Datei in uploads/ als Modellfassung und haben kein Original; ihre
// Vorschau entsteht beim ersten Abruf (`previewFile`). Gelöscht wird nur, wenn der Nutzer ein Foto oder einen
// Bon löscht (`removePhotoFiles`), nie beim Start oder sonst von selbst.
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { db, originalDir, previewDir, uploadDir } from './db.ts'
import { normalizePhoto, previewPhoto } from './image.ts'

/** Was von einem Foto auf der Platte liegt (Spalten von `photos`). */
export interface PhotoFileRow {
  id: number
  file: string
  original_file: string | null
  preview_file: string | null
}

/** Dateinamen der drei Bilder eines neuen Fotos (in ihren Ordnern). */
export interface PhotoFiles {
  file: string
  originalFile: string
  previewFile: string
}

/** Modellfassung und Vorschau, aus dem Original gerechnet, noch nicht gespeichert. */
export interface DerivedImages {
  model: Buffer
  preview: Buffer
}

export const modelPath = (row: Pick<PhotoFileRow, 'file'>): string => path.join(uploadDir, row.file)

/** Pfad des Originals; null bei Fotos ohne Original (von vor Schritt 15). */
export const originalPath = (row: Pick<PhotoFileRow, 'original_file'>): string | null =>
  row.original_file ? path.join(originalDir, row.original_file) : null

/**
 * Modellfassung (genau `normalizePhoto`, wie in den Bewertungsskripten) und Vorschau aus dem Original. Wirft,
 * wenn sharp das Bild nicht lesen kann (z. B. abgeschnittene Datei mit heilem Kopf).
 */
export async function deriveImages(original: Buffer): Promise<DerivedImages> {
  const model = await normalizePhoto(original)
  const preview = await previewPhoto(original)
  return { model, preview }
}

/** Schreibt unter einem vorläufigen Namen und benennt dann um: Unter dem endgültigen Namen liegt nie eine halbe Datei. */
function writeAtomic(target: string, data: Buffer): void {
  const temp = path.join(path.dirname(target), `.${path.basename(target)}.${randomUUID()}.tmp`)
  try {
    fs.writeFileSync(temp, data)
    fs.renameSync(temp, target)
  } catch (err) {
    fs.rmSync(temp, { force: true })
    throw err
  }
}

/**
 * Speichert die drei Bilder eines neuen Fotos unter einem gemeinsamen neuen Namen: das Original Byte für Byte, wie
 * es kam. Scheitert eine Datei, sind danach auch die anderen wieder weg.
 */
export function writePhotoFiles(original: Buffer, images: DerivedImages): PhotoFiles {
  const name = `${randomUUID()}.jpg`
  const files: PhotoFiles = { file: name, originalFile: name, previewFile: name }
  const written: string[] = []
  try {
    for (const [dir, data] of [
      [originalDir, original],
      [uploadDir, images.model],
      [previewDir, images.preview],
    ] as const) {
      const target = path.join(dir, name)
      writeAtomic(target, data)
      written.push(target)
    }
  } catch (err) {
    for (const f of written) fs.rmSync(f, { force: true })
    throw err
  }
  return files
}

/** Löscht alle Bilder eines Fotos – nur beim Löschen eines Fotos oder Bons und beim Aufräumen eines gescheiterten Uploads. */
export function removePhotoFiles(row: Pick<PhotoFileRow, 'file' | 'original_file' | 'preview_file'>): void {
  fs.rmSync(path.join(uploadDir, row.file), { force: true })
  if (row.original_file) fs.rmSync(path.join(originalDir, row.original_file), { force: true })
  if (row.preview_file) fs.rmSync(path.join(previewDir, row.preview_file), { force: true })
}

/** Vorschauen, die gerade entstehen (mehrere Abrufe desselben Fotos rechnen nur einmal). */
const making = new Map<number, Promise<string | null>>()

/**
 * Pfad der Vorschau. Fehlt sie (Fotos von vor Schritt 15, oder die Datei ist weg), entsteht sie jetzt: aus dem
 * Original, sonst aus der Modellfassung, und wird am Foto vermerkt. null = lässt sich nicht machen (dann zeigt
 * der Aufrufer die Modellfassung).
 */
export async function previewFile(row: PhotoFileRow): Promise<string | null> {
  if (row.preview_file) {
    const existing = path.join(previewDir, row.preview_file)
    if (fs.existsSync(existing)) return existing
  }
  let pending = making.get(row.id)
  if (!pending) {
    pending = makePreview(row).finally(() => making.delete(row.id))
    making.set(row.id, pending)
  }
  return pending
}

async function makePreview(row: PhotoFileRow): Promise<string | null> {
  const original = originalPath(row)
  const source = original && fs.existsSync(original) ? original : modelPath(row)
  let data: Buffer
  try {
    data = await previewPhoto(fs.readFileSync(source))
  } catch (err) {
    console.error(`Foto ${row.id}: Vorschau nicht möglich –`, err instanceof Error ? err.message : err)
    return null
  }
  const name = row.preview_file ?? row.file
  const target = path.join(previewDir, name)
  writeAtomic(target, data)
  // Ohne await bis hier: Wurde das Foto inzwischen gelöscht, gehört die Vorschau niemandem und geht gleich wieder.
  const stored = db.prepare('UPDATE photos SET preview_file = ? WHERE id = ? AND file = ?').run(name, row.id, row.file)
  if (stored.changes === 0) {
    fs.rmSync(target, { force: true })
    return null
  }
  return target
}
