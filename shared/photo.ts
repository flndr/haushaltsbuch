// Drei Bilder je Foto (PLAN.md Abschnitt 24, „Ein Upload, drei Bilder“):
//
// - **Original:** Der Browser dreht das Handyfoto richtig herum und kodiert es als JPEG (Qualität 90), in
//   der Größe des Handyfotos, aber höchstens 12 MP: lange Seite höchstens 4032 px, kurze höchstens 3024 px
//   (web/src/photo-prep.ts). Ein 3024 × 4032-Foto bleibt so groß, 24- und 48-MP-Fotos werden verkleinert.
//   Der Server speichert es Byte für Byte, wie es kam, und hebt es für später auf.
// - **Modellfassung:** macht der Server daraus, genau wie bisher: höchstens 2000 × 4000 px, JPEG-Qualität 82
//   (`normalizePhoto` in server/image.ts). Nur sie bekommt das Modell; mit ihr sind alle Messungen gemacht.
// - **Vorschau:** klein, für Listen und die Warteschlange (server/image.ts).
//
// Browser und Server nehmen diese Werte – wer sie ändert, ändert beide.

/** Original: lange Seite höchstens so lang (iPhone-Hauptkamera mit 12 MP: 4032 × 3024) */
export const ORIGINAL_MAX_LONG = 4032
/** Original: kurze Seite höchstens so lang */
export const ORIGINAL_MAX_SHORT = 3024
/** JPEG-Qualität des Originals 1–100; der Browser bekommt `ORIGINAL_JPEG_QUALITY / 100` */
export const ORIGINAL_JPEG_QUALITY = 90

/**
 * Größter Upload in Bytes (Bun.serve `maxRequestBodySize`, sonst 128 MB; die Web-App prüft vorher selbst). Ein Foto mit
 * 12 MP als JPEG 0,90 hat gemessen 1,7 MB (erfundener Bon auf einem Tisch) bis 4 MB (unruhige Fläche), reines Rauschen
 * als schlimmster Fall 9,6 MB: 20 Fotos sind höchstens 192 MB, mit Reserve. Mehr belegte nur Speicher auf dem Server
 * (PLAN.md Abschnitt 24).
 */
export const MAX_UPLOAD_BYTES = 256 * 1024 * 1024

/** Modellfassung: höchstens so breit … */
export const PHOTO_MAX_WIDTH = 2000
/** … und so hoch */
export const PHOTO_MAX_HEIGHT = 4000
/** JPEG-Qualität der Modellfassung 1–100 (sharp) */
export const PHOTO_JPEG_QUALITY = 82

/** Passt das Original in die Grenzen (hoch oder quer)? */
export function withinOriginalLimits(width: number, height: number): boolean {
  return Math.max(width, height) <= ORIGINAL_MAX_LONG && Math.min(width, height) <= ORIGINAL_MAX_SHORT
}

/**
 * Zielmaße wie `sharp.resize({ width: maxWidth, height: maxHeight, fit: 'inside', withoutEnlargement: true })`:
 * Seitenverhältnis bleibt, nie größer als vorher, gerundet wie sharp (die freie Seite wird aus dem
 * Faktor der begrenzenden Seite berechnet). Ohne Grenzen: die der Modellfassung (2000 × 4000).
 */
export function fitInside(width: number, height: number, maxWidth = PHOTO_MAX_WIDTH, maxHeight = PHOTO_MAX_HEIGHT): { width: number; height: number } {
  if (width <= maxWidth && height <= maxHeight) return { width, height }
  const xFactor = width / maxWidth
  const yFactor = height / maxHeight
  if (xFactor > yFactor) return { width: maxWidth, height: Math.max(1, Math.round(height / xFactor)) }
  return { width: Math.max(1, Math.round(width / yFactor)), height: maxHeight }
}

/**
 * Maße des Originals (richtig herum): höchstens 12 MP, hochkant in 3024 × 4032, quer in 4032 × 3024 –
 * gerundet wie sharp. Was schon passt, bleibt so groß.
 */
export function fitOriginal(width: number, height: number): { width: number; height: number } {
  return width > height
    ? fitInside(width, height, ORIGINAL_MAX_LONG, ORIGINAL_MAX_SHORT)
    : fitInside(width, height, ORIGINAL_MAX_SHORT, ORIGINAL_MAX_LONG)
}
