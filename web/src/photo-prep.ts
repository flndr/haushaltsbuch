// Fotos vor dem Hochladen im Browser vorbereiten (PLAN.md Abschnitt 24, „Ein Upload, drei Bilder“): richtig
// herum drehen und als JPEG (Qualität 0,90) kodieren, in der Größe des Handyfotos, aber höchstens 12 MP (lange
// Seite 4032 px, kurze 3024 px; shared/photo.ts). Ein 12-MP-iPhone-Foto bleibt so groß, 24- und 48-MP-Fotos werden
// verkleinert. Das ist das Original, das der Server Byte für Byte aufhebt; Modellfassung und Vorschau macht er
// selbst daraus. Neu kodiert wird immer – so geht auch das EXIF des Handys (mit dem Ort der Aufnahme) nicht mit.
//
// Vorher liest der Browser aus der Datei vom Handy, was das neue JPEG nicht mehr hat: den SHA-256
// (Duplikate Stufe 1, verträglich mit den gespeicherten Hashes früherer Uploads) und die Aufnahmezeit
// aus EXIF (Reihenfolge langer Bons, Datum ohne Datum auf dem Bon).
import { photoInfo } from '../../shared/exif.ts'
import { fitOriginal, ORIGINAL_JPEG_QUALITY } from '../../shared/photo.ts'
import { sha256HexAsync } from '../../shared/sha256.ts'
import type { UploadPhoto } from './api.ts'

/**
 * Größte Fläche, die der Browser dekodieren soll (50 MP, reicht für 48-MP-Fotos). Größere Fotos gelten als nicht
 * lesbar: Dekodiert bräuchten sie über 200 MB, das hält Safari auf dem iPhone nicht sicher durch.
 */
const MAX_DECODE_PIXELS = 50_000_000

export interface PreparedPhoto extends UploadPhoto {
  /** Größe der Datei vom Handy in Bytes */
  originalSize: number
  width: number
  height: number
}

export type PrepareResult = { ok: true; photo: PreparedPhoto } | { ok: false; error: string }

interface Decoded {
  source: CanvasImageSource
  width: number
  height: number
  release: () => void
}

type Size = { width: number; height: number }

/**
 * Dekodiert mit angewendeter EXIF-Ausrichtung: erst `createImageBitmap`, sonst `<img>`. Mit `width` bittet es den
 * Browser, gleich verkleinert zu dekodieren (nur die Breite: Die Höhe folgt aus dem Seitenverhältnis – hat der
 * Browser die Ausrichtung nicht angewendet, passt sie dann nicht und das fällt auf). Kennt er das nicht, kommt das
 * Foto in voller Größe.
 */
async function decodeWithBitmap(file: Blob, width?: number): Promise<Decoded> {
  const bitmap = await createImageBitmap(
    file,
    width ? { imageOrientation: 'from-image', resizeWidth: width, resizeQuality: 'high' } : { imageOrientation: 'from-image' },
  )
  return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() }
}

function decodeWithImage(file: Blob): Promise<Decoded> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.style.imageOrientation = 'from-image'
    const release = () => {
      img.onload = img.onerror = null
      img.removeAttribute('src')
      URL.revokeObjectURL(url)
    }
    img.onload = () => resolve({ source: img, width: img.naturalWidth, height: img.naturalHeight, release })
    img.onerror = () => {
      release()
      reject(new Error('Bild nicht lesbar'))
    }
    img.src = url
  })
}

/**
 * Dekodiert das Foto richtig herum. `expected` sind die Maße laut Dateikopf mit angewendeter Ausrichtung, `target`
 * die Maße des Originals danach. Passt das Ergebnis zu keinem von beiden (der Browser hat die Ausrichtung nicht
 * angewendet), wird der andere Weg versucht; passt auch der nicht, gilt das Foto als nicht lesbar – sonst käme es
 * gedreht an. Beim verkleinerten Dekodieren darf die Höhe um 1 px abweichen (Rundung des Browsers).
 */
async function decodeUpright(file: Blob, expected: Size | null, target: Size | null): Promise<Decoded> {
  const same = (d: Decoded, s: Size, slack = 0) => d.width === s.width && Math.abs(d.height - s.height) <= slack
  const fits = (d: Decoded) => !expected || same(d, expected) || (target !== null && same(d, target, 1))
  const shrink = expected && target && target.width < expected.width ? target.width : undefined
  let failure: unknown = new Error('Bild nicht lesbar')
  const attempts: Array<() => Promise<Decoded>> = []
  if (typeof createImageBitmap === 'function') {
    if (shrink) attempts.push(() => decodeWithBitmap(file, shrink))
    attempts.push(() => decodeWithBitmap(file))
  }
  attempts.push(() => decodeWithImage(file))
  for (const decode of attempts) {
    try {
      const d = await decode()
      if (d.width > 0 && d.height > 0 && fits(d)) return d
      d.release()
      failure = new Error(`Ausrichtung nicht angewendet (${d.width} × ${d.height})`)
    } catch (e) {
      failure = e
    }
  }
  throw failure
}

function newCanvas(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Kein Canvas')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  return { canvas, ctx }
}

/** Safari gibt den Speicher eines Canvas erst frei, wenn es keine Fläche mehr hat. */
function freeCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0
  canvas.height = 0
}

/**
 * Zeichnet das Foto in der Größe des Originals auf weißen Grund, beim Verkleinern in einem Schritt mit
 * `imageSmoothingQuality: 'high'`. (Gemessen in Chromium: Schrittweises Halbieren macht quer aufgenommene Fotos
 * unschärfer.) 12 MP liegen unter der Grenze von Safari für ein Canvas (etwa 16,7 MP).
 */
function drawScaled(image: Decoded, width: number, height: number): HTMLCanvasElement {
  const { canvas, ctx } = newCanvas(width, height)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(image.source, 0, 0, width, height)
  // Hat der Browser das Canvas nicht angelegt (kein Speicher), ist es leer und durchsichtig.
  if (ctx.getImageData(width >> 1, height >> 1, 1, 1).data[3] !== 255) {
    freeCanvas(canvas)
    throw new Error('Canvas leer')
  }
  return canvas
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob && blob.type === 'image/jpeg' ? resolve(blob) : reject(new Error('JPEG nicht erzeugt'))), 'image/jpeg', quality),
  )
}

/**
 * Dreht ein Foto richtig herum, verkleinert es nur, wenn es mehr als 12 MP hat, und kodiert es als JPEG – das
 * Original, wie der Server es aufhebt (für die Messung im Browser exportiert).
 */
export async function makeOriginal(
  file: Blob,
  expected: Size | null = null,
  quality = ORIGINAL_JPEG_QUALITY / 100,
): Promise<{ blob: Blob; width: number; height: number }> {
  const target = expected ? fitOriginal(expected.width, expected.height) : null
  const image = await decodeUpright(file, expected, target)
  try {
    // Ohne Maße aus dem Dateikopf zählt, was der Browser dekodiert hat.
    const { width, height } = target ?? fitOriginal(image.width, image.height)
    const canvas = drawScaled(image, width, height)
    try {
      return { blob: await toJpeg(canvas, quality), width, height }
    } finally {
      freeCanvas(canvas)
    }
  } finally {
    image.release()
  }
}

/** Kurzer Text für die Kachel, wenn ein Foto nicht vorbereitet werden kann. */
function failureText(file: File): string {
  return /hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name) ? 'HEIC nicht lesbar' : 'Nicht lesbar'
}

/**
 * Bereitet ein Foto für den Upload vor: Hash und Aufnahmezeit der Datei vom Handy lesen, dann drehen, bei mehr als
 * 12 MP verkleinern und kodieren. Wirft nie; geht es nicht, kommt ein kurzer Fehlertext für die Kachel.
 */
export async function preparePhoto(file: File): Promise<PrepareResult> {
  const fail = (): PrepareResult => ({ ok: false, error: failureText(file) })
  try {
    const bytes = new Uint8Array(await file.arrayBuffer())
    const sha256 = await sha256HexAsync(bytes)
    let takenAt: string | null = null
    let expected: Size | null = null
    try {
      const info = photoInfo(bytes)
      takenAt = info.takenAt
      if (info.format === 'jpeg' && info.width && info.height) expected = { width: info.width, height: info.height }
    } catch {
      // ohne Aufnahmezeit weiter: dann zählt das Dateidatum
    }
    if (expected && expected.width * expected.height > MAX_DECODE_PIXELS) return fail()
    const { blob, width, height } = await makeOriginal(file, expected)
    return {
      ok: true,
      photo: {
        file: new File([blob], file.name, { type: 'image/jpeg', lastModified: file.lastModified }),
        lastModified: file.lastModified || null,
        sha256,
        takenAt,
        originalSize: file.size,
        width,
        height,
      },
    }
  } catch {
    return fail()
  }
}
