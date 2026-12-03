// Bilder eines Fotos (PLAN.md Abschnitt 24, shared/photo.ts): Der Browser schickt das Original (richtig
// herum, höchstens 12 MP, JPEG), der Server prüft es (`photoProblem`) und macht daraus die Modellfassung
// (`normalizePhoto`) und die Vorschau (`previewPhoto`). `normalizePhoto` nehmen auch die Bewertungsskripte
// (scripts/eval-extraction.ts, scripts/eval-duplicates.ts): App und Messung machen die Modellfassung mit demselben
// Code. Ein Unterschied bleibt (PLAN.md Abschnitt 24): Die Skripte gehen von der Datei vom Handy aus, die App vom
// Original des Browsers – vor der Modellfassung liegt also eine JPEG-Stufe (0,90) mehr.
import sharp, { type Metadata } from 'sharp'
import {
  ORIGINAL_MAX_LONG,
  ORIGINAL_MAX_SHORT,
  PHOTO_JPEG_QUALITY,
  PHOTO_MAX_HEIGHT,
  PHOTO_MAX_WIDTH,
  withinOriginalLimits,
} from '../shared/photo.ts'

/**
 * Vorschau für Listen, Warteschlange und kleine Vorschaubilder: deckt mindestens 320 × 420 px ab (größte
 * Stelle: der Fotostapel im Bon, 62 × 82 CSS-px um das 1,7-Fache vergrößert, bei dreifacher Pixeldichte).
 */
export const PREVIEW_WIDTH = 320
export const PREVIEW_HEIGHT = 420
export const PREVIEW_JPEG_QUALITY = 70

// Jedes Bild wird genau einmal umgerechnet: Der Zwischenspeicher von libvips hielte nur Speicher fest.
sharp.cache(false)

/**
 * Modellfassung: EXIF-Ausrichtung anwenden, auf höchstens 2000 × 4000 px verkleinern, als JPEG (Qualität 82).
 * Die App macht sie beim Upload aus dem Original; nur sie bekommt das Modell.
 */
export async function normalizePhoto(input: Buffer | ArrayBuffer): Promise<Buffer> {
  return sharp(input instanceof ArrayBuffer ? Buffer.from(input) : input)
    .rotate() // EXIF-Ausrichtung des Handys anwenden
    .resize({ width: PHOTO_MAX_WIDTH, height: PHOTO_MAX_HEIGHT, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: PHOTO_JPEG_QUALITY })
    .toBuffer()
}

/** Vorschau aus dem Original (bei Fotos von vor Schritt 15 aus der Modellfassung): klein, nie vergrößert. */
export async function previewPhoto(input: Buffer): Promise<Buffer> {
  return sharp(input)
    .rotate()
    .resize({ width: PREVIEW_WIDTH, height: PREVIEW_HEIGHT, fit: 'outside', withoutEnlargement: true })
    .jpeg({ quality: PREVIEW_JPEG_QUALITY })
    .toBuffer()
}

/**
 * Ist das Original so, wie der Browser es vorbereitet? JPEG, höchstens 12 MP (lange Seite 4032 px, kurze
 * 3024 px), keine EXIF-Drehung. Liefert null oder den Grund für die Fehlermeldung („größer als 12 MP …“).
 * Liest nur den Kopf (auch aus dem Anfang einer Datei); ob sich das ganze Bild lesen lässt, zeigt erst das Umrechnen.
 */
export async function photoProblem(file: Buffer): Promise<string | null> {
  let meta: Metadata
  try {
    meta = await sharp(file).metadata()
  } catch {
    return 'kein lesbares Bild'
  }
  if (meta.format !== 'jpeg') return meta.format ? `${meta.format.toUpperCase()} statt JPEG` : 'kein JPEG'
  if (!meta.width || !meta.height) return 'kein lesbares Bild'
  if (!withinOriginalLimits(meta.width, meta.height)) return `größer als 12 MP, ${ORIGINAL_MAX_SHORT} × ${ORIGINAL_MAX_LONG} px`
  if ((meta.orientation ?? 1) !== 1) return 'noch nicht richtig herum gedreht'
  return null
}
