// Rechnen für den Fotobetrachter (web/src/photo-viewer.tsx): Einpassen, Begrenzen, Zoomen zu einem
// Punkt, Mausbewegung → Ausschnitt, Zwei-Finger-Zoom und sanftes Nachziehen. Reine Funktionen ohne
// DOM, damit sie sich testen lassen. Alle Längen in CSS-Pixeln.
//
// Lage des Bildes: (x, y) ist die linke obere Bildecke relativ zur Bühne, `zoom` das Vielfache der
// eingepassten Größe (1 = eingepasst, ganzes Foto sichtbar). Dargestellte Breite =
// Bildbreite × fit × zoom.

export interface Size {
  w: number
  h: number
}

export interface Point {
  x: number
  y: number
}

export interface View {
  zoom: number
  x: number
  y: number
}

/** Bühne und Bild; `fit` ist der Maßstab, mit dem das ganze Bild in die Bühne passt. */
export interface Frame {
  stage: Size
  image: Size
  fit: number
}

export const MIN_ZOOM = 1
export const MAX_ZOOM = 8
/** Doppelklick bzw. Doppeltipp: zwischen eingepasst und dieser Stufe wechseln. */
export const DOUBLE_ZOOM = 2.5
/** Ein Schritt mit Knopf oder Taste (+ / −). */
export const ZOOM_STEP = 1.5
/** Randzone der Mausführung je Seite (Anteil der Bühne): Dort ist der Bildrand schon ganz zu sehen. */
export const FOLLOW_EDGE = 0.06

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

export function clampZoom(zoom: number): number {
  return clamp(zoom, MIN_ZOOM, MAX_ZOOM)
}

/** Maßstab, mit dem das Bild mit `pad` Abstand ringsum in die Bühne passt (auch vergrößernd). */
export function fitScale(stage: Size, image: Size, pad = 0): number {
  if (image.w <= 0 || image.h <= 0) return 1
  const w = Math.max(1, stage.w - 2 * pad)
  const h = Math.max(1, stage.h - 2 * pad)
  return Math.min(w / image.w, h / image.h)
}

export function frameOf(stage: Size, image: Size, pad = 0): Frame {
  return { stage, image, fit: fitScale(stage, image, pad) }
}

/** Dargestellte Größe des Bildes bei `zoom`. */
export function contentSize(frame: Frame, zoom: number): Size {
  return { w: frame.image.w * frame.fit * zoom, h: frame.image.h * frame.fit * zoom }
}

/**
 * Eine Achse: Ist das Bild größer als die Bühne, bleibt kein Rand frei. Ist es kleiner, bleibt es ganz
 * zu sehen, darf aber außermittig stehen – sonst würde Zoomen zum Mauszeiger bei einem schmalen Bon
 * seitlich wegrutschen. Mittig stellen `fitView` und `settleView`.
 */
export function clampAxis(offset: number, stage: number, content: number): number {
  if (content <= stage) return clamp(offset, 0, stage - content)
  return clamp(offset, stage - content, 0)
}

/** Zoom begrenzen und das Bild so verschieben, dass an keiner Seite leerer Grund zu sehen ist. Eingepasst steht es mittig. */
export function clampView(view: View, frame: Frame): View {
  const zoom = clampZoom(view.zoom)
  const c = contentSize(frame, zoom)
  if (zoom <= MIN_ZOOM) return { zoom, x: (frame.stage.w - c.w) / 2, y: (frame.stage.h - c.h) / 2 }
  return { zoom, x: clampAxis(view.x, frame.stage.w, c.w), y: clampAxis(view.y, frame.stage.h, c.h) }
}

/** Eingepasst und mittig. */
export function fitView(frame: Frame): View {
  return clampView({ zoom: MIN_ZOOM, x: 0, y: 0 }, frame)
}

/** In jeder Richtung, in der das Bild kleiner als die Bühne ist, mittig stellen (nach einer Geste mit den Fingern). */
export function settleView(view: View, frame: Frame): View {
  const v = clampView(view, frame)
  const c = contentSize(frame, v.zoom)
  return {
    zoom: v.zoom,
    x: c.w <= frame.stage.w ? (frame.stage.w - c.w) / 2 : v.x,
    y: c.h <= frame.stage.h ? (frame.stage.h - c.h) / 2 : v.y,
  }
}

export function isZoomed(view: View): boolean {
  return view.zoom > 1.01
}

/** Zoomstufe in Prozent der eingepassten Größe. */
export function zoomPercent(zoom: number): number {
  return Math.round(zoom * 100)
}

/** Bildpunkt (in Pixeln des Bildes) unter einem Punkt der Bühne. */
export function imagePointAt(view: View, point: Point, frame: Frame): Point {
  const s = frame.fit * view.zoom
  return { x: (point.x - view.x) / s, y: (point.y - view.y) / s }
}

/** Auf `zoom` gehen und dabei den Bildpunkt unter `point` an seiner Stelle lassen (soweit die Ränder es erlauben). */
export function zoomAt(view: View, zoom: number, point: Point, frame: Frame): View {
  const z = clampZoom(zoom)
  const u = imagePointAt(view, point, frame)
  const s = frame.fit * z
  return clampView({ zoom: z, x: point.x - u.x * s, y: point.y - u.y * s }, frame)
}

/** Verschieben um `delta` (Finger), an den Rändern begrenzt. */
export function panBy(view: View, delta: Point, frame: Frame): View {
  return clampView({ zoom: view.zoom, x: view.x + delta.x, y: view.y + delta.y }, frame)
}

/**
 * Eine Achse der Mausführung: Maus von `from` nach `to` (Lage in der Bühne). Der Ausschnitt rückt
 * anteilig zum restlichen Weg bis zur Randzone vor; erreicht die Maus die Randzone, ist der Bildrand
 * da. Steht die Maus schon in der Randzone, zählt der Weg bis zum Bühnenrand.
 */
function followAxis(offset: number, from: number, to: number, stage: number, content: number, edge: number): number {
  if (content <= stage) return clampAxis(offset, stage, content)
  const end = stage - content // Lage, bei der das Bildende (rechts bzw. unten) am Bühnenrand steht
  const zone = stage * edge
  const d = to - from
  if (d === 0) return clampAxis(offset, stage, content)
  if (d < 0) {
    const mark = from > zone ? zone : 0
    if (from <= mark) return 0
    const share = Math.min(1, -d / (from - mark))
    return clampAxis(offset + (0 - offset) * share, stage, content)
  }
  const mark = from < stage - zone ? stage - zone : stage
  if (from >= mark) return end
  const share = Math.min(1, d / (mark - from))
  return clampAxis(offset + (end - offset) * share, stage, content)
}

/**
 * Mausführung: Der Ausschnitt wandert in die Richtung, in die sich die Maus bewegt. Maus am linken
 * Rand der Bühne zeigt den linken Bildrand, am rechten Rand den rechten, oben den oberen, unten den
 * unteren (je mit einer Randzone von `edge`). Gerechnet wird mit der Bewegung, nicht mit der Lage:
 * So springt nach einem Zoom zum Mauszeiger nichts, und der Rand ist trotzdem immer erreichbar. Wer
 * nur zoomt und nichts verstellt, bekommt dieselbe gleichmäßige Zuordnung wie Lage → Ausschnitt.
 */
export function followPointer(view: View, from: Point, to: Point, frame: Frame, edge = FOLLOW_EDGE): View {
  const c = contentSize(frame, view.zoom)
  return clampView(
    {
      zoom: view.zoom,
      x: followAxis(view.x, from.x, to.x, frame.stage.w, c.w, edge),
      y: followAxis(view.y, from.y, to.y, frame.stage.h, c.h, edge),
    },
    frame,
  )
}

/**
 * Zwei Finger: Zoom im Verhältnis der Fingerabstände, der Bildpunkt unter der Mitte zu Beginn folgt
 * der Mitte der Finger (zoomen und verschieben zugleich).
 */
export function pinchView(start: View, startMid: Point, startDist: number, mid: Point, dist: number, frame: Frame): View {
  const z = clampZoom(start.zoom * (startDist > 0 ? dist / startDist : 1))
  const u = imagePointAt(start, startMid, frame)
  const s = frame.fit * z
  return clampView({ zoom: z, x: mid.x - u.x * s, y: mid.y - u.y * s }, frame)
}

/**
 * Neue Zoomstufe nach einem Mausrad-Ereignis, stufenlos. `deltaMode` wie bei WheelEvent (0 Pixel,
 * 1 Zeilen, 2 Seiten). Zwei-Finger-Zoom auf dem Trackpad kommt als Rad mit Strg und kleinen Werten.
 */
export function wheelZoom(zoom: number, deltaY: number, deltaMode = 0, ctrlKey = false): number {
  const px = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY
  const step = clamp(px, -200, 200) * (ctrlKey ? 0.01 : 0.0015)
  const z = clampZoom(zoom * Math.exp(-step))
  // Kurz vor „eingepasst“ einrasten, damit der Ausschnitt wirklich mittig steht.
  return z < 1.02 ? 1 : z
}

/** Ein Schritt mit Knopf oder Taste: `dir` 1 = vergrößern, −1 = verkleinern. */
export function stepZoom(zoom: number, dir: 1 | -1): number {
  const z = clampZoom(dir > 0 ? zoom * ZOOM_STEP : zoom / ZOOM_STEP)
  return z < 1.02 ? 1 : z
}

/** Doppelklick bzw. Doppeltipp an `point`: gezoomt → eingepasst, sonst DOUBLE_ZOOM an dieser Stelle. */
export function toggleZoom(view: View, point: Point, frame: Frame): View {
  return isZoomed(view) ? fitView(frame) : zoomAt(view, DOUBLE_ZOOM, point, frame)
}

/**
 * Sanftes Nachziehen: ein Bildschritt von `from` Richtung `to` nach `dtMs` Millisekunden
 * (exponentiell, Zeitkonstante `tauMs`). Zoom und Lage gleiten mit demselben Anteil, so bleibt beim
 * Zoomen zu einem Punkt dieser Punkt auch unterwegs an seiner Stelle. Nahe genug = Ziel.
 */
export function approach(from: View, to: View, dtMs: number, tauMs = 90): View {
  const k = tauMs <= 0 ? 1 : 1 - Math.exp(-Math.max(0, dtMs) / tauMs)
  const next = {
    zoom: from.zoom + (to.zoom - from.zoom) * k,
    x: from.x + (to.x - from.x) * k,
    y: from.y + (to.y - from.y) * k,
  }
  return sameView(next, to) ? to : next
}

export function sameView(a: View, b: View): boolean {
  return Math.abs(a.x - b.x) < 0.3 && Math.abs(a.y - b.y) < 0.3 && Math.abs(a.zoom - b.zoom) < 0.0005
}

export type Swipe = 'prev' | 'next' | 'close' | null

/**
 * Wischen mit einem Finger, solange nicht gezoomt: waagerecht blättert (nach links = weiter), nach
 * unten schließt. Kurze, schnelle Bewegungen zählen auch (`ms` = Dauer der Berührung).
 */
export function swipeOf(delta: Point, ms: number): Swipe {
  const ax = Math.abs(delta.x)
  const ay = Math.abs(delta.y)
  const fast = ms > 0 && ms < 300
  if (ax > ay * 1.2 && (ax > 70 || (fast && ax > 30))) return delta.x < 0 ? 'next' : 'prev'
  if (delta.y > 0 && ay > ax * 1.2 && (ay > 110 || (fast && ay > 50))) return 'close'
  return null
}
