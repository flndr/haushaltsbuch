// Ausschnitt vom Foto beim Prüfen. Kennt die App die Lage der Zeile (PLAN.md Abschnitt 21,
// shared/line-positions.ts), zeigt `markView` sie genau, mit Markierung. Sonst wird geschätzt (PLAN.md
// Abschnitt 20): aus der Nummer der Zeile im Verhältnis zu allen Zeilen des Fotos, mit Platz für Kopf
// (Händler, Anschrift) und Fuß (Summe, Zahlung, Datum, Steuer), wenn das Foto sie zeigt. Dann wird großzügig
// gezeigt (gut ein Drittel des Fotos), ohne Markierung.
//
// Schätzung von Auge nachgemessen an sieben echten Fotos (drei Discounter, 9 bis 50 Zeilen, mit und ohne Kopf
// bzw. Summe): Mit Kopf beginnen die Artikel nach etwa 6 Zeilenhöhen, mit Summe folgen etwa 8 Zeilenhöhen Fuß,
// rundherum liegen je etwa 4 % Tisch. Die Schätzung lag bis zu 20 % der Fotohöhe daneben; ein Fenster von 34 %
// (am Bildrand angehalten) enthielt bei allen sieben die erste und die letzte Artikelzeile. In der App: 48 von 50
// geprüften Zeilen auf 17 echten Fotos im Ausschnitt; daneben nur ein Drogerie-Bon mit sehr langem Fuß.
import type { LineMark } from './line-positions.ts'

export interface CropPhoto {
  /** Zeilen der Lesung dieses Fotos */
  lineCount: number
  hasHeader: boolean
  hasTotal: boolean
}

/** Zeilenhöhen für Kopf und Fuß und der Rand rundherum (Anteil der Fotohöhe). */
export const CROP_HEAD_LINES = 6
export const CROP_FOOT_LINES = 8
export const CROP_MARGIN = 0.04
/** So viel der Fotohöhe zeigt ein Ausschnitt (Tippen öffnet das ganze Foto). */
export const CROP_VISIBLE = 0.34

/** Lage auf dem Foto (0 = oben, 1 = unten) für eine Stelle in Zeilenhöhen, gezählt ab dem oberen Rand des Bons. */
function at(photo: CropPhoto, units: number): number {
  const head = photo.hasHeader ? CROP_HEAD_LINES : 0
  const foot = photo.hasTotal ? CROP_FOOT_LINES : 0
  const total = Math.max(1, head + Math.max(1, photo.lineCount) + foot)
  return CROP_MARGIN + (1 - 2 * CROP_MARGIN) * Math.min(1, Math.max(0, units / total))
}

/** Mitte der Zeile `lineNo` (ab 0); null, wenn die Zeile nicht auf dem Foto steht. */
export function lineCenter(photo: CropPhoto, lineNo: number): number | null {
  if (lineNo < 0 || lineNo >= photo.lineCount) return null
  return at(photo, (photo.hasHeader ? CROP_HEAD_LINES : 0) + lineNo + 0.5)
}

/** Mitte mehrerer Zeilen (z. B. die Zeilen an der Nahtstelle zweier Fotos). */
export function linesCenter(photo: CropPhoto, lineNos: number[]): number | null {
  const centers = lineNos.map((n) => lineCenter(photo, n)).filter((c): c is number => c !== null)
  if (centers.length === 0) return null
  return (Math.min(...centers) + Math.max(...centers)) / 2
}

/** Kopf des Bons (Händler, Anschrift); ohne Kopf der obere Rand. */
export function headCenter(photo: CropPhoto): number {
  return at(photo, photo.hasHeader ? CROP_HEAD_LINES / 2 : 0)
}

/** Fuß des Bons (Summe, Zahlung, meist auch Datum und Uhrzeit); ohne Summe der untere Rand. */
export function footCenter(photo: CropPhoto): number {
  const head = photo.hasHeader ? CROP_HEAD_LINES : 0
  return at(photo, head + Math.max(1, photo.lineCount) + (photo.hasTotal ? CROP_FOOT_LINES / 2 : 0))
}

/**
 * Vergrößerung und Mitte des Ausschnitts: Der Rahmen (Seitenverhältnis `boxRatio` = Höhe / Breite) zeigt
 * `visible` der Fotohöhe, mindestens aber die ganze Breite (kein leerer Rand links und rechts). Die Mitte
 * bleibt so weit im Bild, dass oben und unten kein leerer Rand entsteht.
 * `zoom` = Breite des Bildes in Rahmenbreiten; `center` = Stelle des Bildes (0..1), die in der Mitte steht.
 */
export function cropView(center: number, imageRatio: number, boxRatio: number, visible = CROP_VISIBLE): { zoom: number; center: number } {
  const zoom = Math.max(1, boxRatio / (imageRatio * visible))
  // Tatsächlich sichtbarer Anteil der Höhe bei dieser Vergrößerung
  const shown = Math.min(1, boxRatio / (imageRatio * zoom))
  const half = shown / 2
  return { zoom, center: Math.min(1 - half, Math.max(half, center)) }
}

/** So viele Zeilenhöhen zeigt der Ausschnitt um eine markierte Zeile, mindestens diesen Anteil der Fotohöhe. */
export const MARK_VISIBLE_LINES = 8
export const MARK_MIN_VISIBLE = 0.12
/** Rand links und rechts neben den Zeilen (Anteil der Fotobreite). */
const MARK_SIDE = 0.04

/**
 * Ausschnitt um eine Zeile mit bekannter Lage: enger als geschätzt, in der Breite immer der ganze Bon (Text
 * und Preis), und nie über den Bildrand hinaus. Werte wie bei `cropView`, dazu `centerX` (Stelle des Bildes
 * in der Breite, die in der Mitte steht).
 */
export function markView(mark: LineMark, imageRatio: number, boxRatio: number): { zoom: number; center: number; centerX: number } {
  const visible = Math.min(CROP_VISIBLE, Math.max(MARK_MIN_VISIBLE, mark.height * MARK_VISIBLE_LINES))
  const width = Math.min(1, mark.right - mark.left + 2 * MARK_SIDE)
  const zoom = Math.max(1, Math.min(boxRatio / (imageRatio * visible), 1 / width))
  const clamp = (v: number, half: number) => Math.min(1 - half, Math.max(half, v))
  return {
    zoom,
    center: clamp((mark.y1 + mark.y2) / 2, Math.min(1, boxRatio / (imageRatio * zoom)) / 2),
    centerX: clamp((mark.left + mark.right) / 2, 1 / zoom / 2),
  }
}
