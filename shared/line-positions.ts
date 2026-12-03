// Lage der Zeilen auf dem Foto (PLAN.md Abschnitt 21): Ein eigener Modellaufruf nach dem Lesen liefert je
// Zeile eine Strecke mitten durch die gedruckte Zeile. Hier wird geprüft, ob das plausibel ist, und daraus
// der Balken für den Ausschnitt beim Prüfen berechnet. Im Zweifel gilt: keine Lage, also keine Markierung –
// eine falsche Markierung wäre schlechter als keine. Ohne Datenbank und ohne Modell; Tests in
// line-positions.test.ts.
//
// Die Prüfung erkennt durcheinandergeratene Angaben, aber keine gleichmäßig verschobenen: Rutscht ein
// Modell bei allen Zeilen um eine Zeile, passt jede einzelne Strecke trotzdem. Deshalb nur Modelle
// benutzen, die auf echten Fotos gemessen sind (gpt-6-luna verrutscht genau so).

/** Strecke vom Anfang des Artikeltexts zum Ende des Preises: [x1, y1, x2, y2], 0–999 über das ganze Foto. */
export type LinePosition = [number, number, number, number]

/** Größter Wert des Rasters, in dem das Modell antwortet (0 = links bzw. oben). */
export const POSITION_MAX = 999

/** Kürzer ist kein Artikeltext (Rastereinheiten). */
const MIN_WIDTH = 20
/** Steiler liegt kein Bon, den man noch lesen kann (Rastereinheiten hoch je Rastereinheit breit). */
const MAX_SLOPE = 0.5
/** So weit darf die Neigung von der ihrer Nachbarn abweichen; kurze Strecken sind ungenauer (+ Einheiten / Breite). */
const SLOPE_TOLERANCE = 0.08
const SLOPE_SLACK = 4
/** Zwei Zeilen, die viel enger stehen als üblich, sind vermutlich dieselbe gedruckte Zeile. */
const MIN_GAP_SHARE = 0.4

/** Höhe des Balkens: Anteil am Zeilenabstand, mit Grenzen (Rastereinheiten). */
const MARK_GAP_SHARE = 0.85
const MARK_MIN = 8
const MARK_MAX = 26
const MARK_DEFAULT = 16

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

const slopeOf = ([x1, y1, x2, y2]: LinePosition) => (y2 - y1) / (x2 - x1)

/** Höhe der Zeile an der Stelle `x`: So lassen sich eingerückte und schräge Zeilen vergleichen. */
const yAt = (p: LinePosition, x: number) => p[1] + slopeOf(p) * (x - p[0])

/** Übliche Stelle für Vergleiche: der linke Rand der meisten Zeilen. */
const referenceX = (positions: LinePosition[]) => median(positions.map((p) => p[0]))

function plausible(p: LinePosition): boolean {
  return p.every((v) => Number.isInteger(v) && v >= 0 && v <= POSITION_MAX) && p[2] - p[0] >= MIN_WIDTH && Math.abs(slopeOf(p)) <= MAX_SLOPE
}

/** Abstände direkt aufeinanderfolgender Zeilen (nach Nummer), gemessen an derselben Stelle. */
function gaps(positions: Array<LinePosition | null>): Array<{ lower: number; gap: number }> {
  const known = positions.filter((p): p is LinePosition => p !== null)
  if (known.length < 2) return []
  const x = referenceX(known)
  const out: Array<{ lower: number; gap: number }> = []
  for (let i = 1; i < positions.length; i++) {
    const a = positions[i - 1]
    const b = positions[i]
    if (a && b) out.push({ lower: i, gap: yAt(b, x) - yAt(a, x) })
  }
  return out
}

/**
 * Prüft die Antwort des Modells, Einträge [Zeilennummer, x1, y1, x2, y2]. Ergebnis: je gelesener Zeile
 * ihre Lage oder null. Eine unplausible Zeile verliert nur ihre eigene Lage. Passen die Nummern nicht
 * oder stehen die Zeilen nicht von oben nach unten, ist die ganze Antwort unbrauchbar (null).
 */
export function checkPositions(entries: number[][], lineCount: number): Array<LinePosition | null> | null {
  const positions = new Array<LinePosition | null>(lineCount).fill(null)
  let last = -1
  for (const entry of entries) {
    const [line, x1, y1, x2, y2] = entry
    if (entry.length !== 5 || !Number.isInteger(line) || line! <= last || line! >= lineCount) return null
    last = line!
    const p: LinePosition = [x1!, y1!, x2!, y2!]
    if (plausible(p)) positions[line!] = p
  }

  // Neigung: Benachbarte Zeilen liegen fast gleich schräg, auch auf einem gewölbten Bon. Verglichen wird
  // mit den Angaben vor dem Aussortieren, damit das Ergebnis nicht von der Reihenfolge abhängt.
  const before = [...positions]
  positions.forEach((p, i) => {
    if (!p) return
    const near: number[] = []
    for (const step of [-1, 1]) {
      let found = 0
      for (let k = i + step; k >= 0 && k < lineCount && found < 2; k += step) {
        const other = before[k]
        if (!other) continue
        near.push(slopeOf(other))
        found++
      }
    }
    if (near.length >= 2 && Math.abs(slopeOf(p) - median(near)) > SLOPE_TOLERANCE + SLOPE_SLACK / (p[2] - p[0])) positions[i] = null
  })

  const known = positions.filter((p): p is LinePosition => p !== null)
  if (known.length === 0) return null
  const x = referenceX(known)
  for (let i = 1; i < known.length; i++) {
    if (yAt(known[i]!, x) <= yAt(known[i - 1]!, x)) return null
  }

  const distances = gaps(positions)
  if (distances.length >= 2) {
    const usual = median(distances.map((d) => d.gap))
    for (const { lower, gap } of distances) {
      if (gap < usual * MIN_GAP_SHARE) {
        positions[lower - 1] = null
        positions[lower] = null
      }
    }
  }
  return positions.some((p) => p !== null) ? positions : null
}

/** Markierung einer Zeile auf dem Foto; alle Werte als Anteil der Breite (x) bzw. Höhe (y) des Fotos. */
export interface LineMark {
  /** Anfang (links) und Ende (rechts) der Zeile, auf halber Schrifthöhe */
  x1: number
  y1: number
  x2: number
  y2: number
  /** Höhe des Balkens */
  height: number
  /** linker und rechter Rand aller Zeilen des Fotos: So zeigt der Ausschnitt immer Text und Preis. */
  left: number
  right: number
}

/** Balken für die Zeile `lineNo`; null ohne (plausible) Lage. */
export function lineMark(positions: Array<LinePosition | null>, lineNo: number): LineMark | null {
  const p = positions[lineNo]
  if (!p) return null
  const distances = gaps(positions)
  // Der engere Nachbar zählt (über oder unter einer Mengenzeile ist der Abstand doppelt so groß), höchstens
  // aber der übliche Abstand.
  const own = distances.filter((d) => d.lower === lineNo || d.lower === lineNo + 1).map((d) => d.gap)
  const gap = distances.length > 0 ? Math.min(median(distances.map((d) => d.gap)), ...own) : null
  const height = gap === null ? MARK_DEFAULT : Math.min(MARK_MAX, Math.max(MARK_MIN, gap * MARK_GAP_SHARE))
  const known = positions.filter((q): q is LinePosition => q !== null)
  const share = (v: number) => v / POSITION_MAX
  return {
    x1: share(p[0]),
    y1: share(p[1]),
    x2: share(p[2]),
    y2: share(p[3]),
    height: share(height),
    left: share(Math.min(...known.map((q) => q[0]))),
    right: share(Math.max(...known.map((q) => q[2]))),
  }
}

/** Überstand des Balkens links und rechts (Anteil der Fotobreite). */
const MARK_PAD = 0.012

/**
 * Ecken des Balkens als Punkte für ein SVG mit `viewBox="0 0 1 1"`, das genau über dem Foto liegt: oben
 * links, oben rechts, unten rechts, unten links. Der Überstand folgt der Neigung der Zeile.
 */
export function markPolygon(mark: LineMark): string {
  const slope = (mark.y2 - mark.y1) / (mark.x2 - mark.x1)
  const left = Math.max(0, mark.x1 - MARK_PAD)
  const right = Math.min(1, mark.x2 + MARK_PAD)
  const yLeft = mark.y1 - slope * (mark.x1 - left)
  const yRight = mark.y2 + slope * (right - mark.x2)
  const half = mark.height / 2
  return [
    [left, yLeft - half],
    [right, yRight - half],
    [right, yRight + half],
    [left, yLeft + half],
  ]
    .map(([x, y]) => `${x!.toFixed(5)},${y!.toFixed(5)}`)
    .join(' ')
}
