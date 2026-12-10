// Reine Logik ohne Datenbank und ohne KI – in logic.test.ts getestet.
import { displayText, stripInvisible } from '../shared/text.ts'
import type {
  DateIssue,
  DateSource,
  DateStatus,
  DuplicateMatch,
  Health,
  LineKind,
  LinkScope,
  NameSource,
  PriceStatus,
  ReadStatus,
  ReadingDifference,
  ReceiptReason,
  ReceiptStatus,
  RereadReason,
  TextStatus,
} from '../shared/types.ts'

/** Großbuchstaben ohne unsichtbare Zeichen und Satzzeichen; Umlaute ausgeschrieben, andere Akzente entfernt. */
function normalizeText(s: string): string {
  return stripInvisible(s)
    .toUpperCase()
    .replace(/Ä/g, 'AE')
    .replace(/Ö/g, 'OE')
    .replace(/Ü/g, 'UE')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
}

/**
 * Schlüssel, unter dem eine Bon-Zeile für gemerkte Regeln wiedererkannt wird (`rule_key`).
 * Großbuchstaben ohne Satzzeichen, Umlaute ausgeschrieben ("Körn." = "KOERN"), ohne
 * Artikelnummern (reine Ziffernfolgen ab 5 Stellen) und ohne vorangestellte Menge mit Stückpreis
 * ("5x 0,95 …"). Schema v3 liest den Bon-Text ohne Artikelnummer und Mengenzeile; ältere
 * Lesungen hatten sie oft dabei – so greifen gemerkte Regeln in beiden Fällen.
 * Ein fehlendes Zeichen ("?") trennt wie ein Satzzeichen; mehr Toleranz gibt es bewusst nicht,
 * damit eine Regel nie auf ein anderes Produkt überspringt. Unsichtbare Zeichen fallen weg, statt zu trennen:
 * Der Schlüssel hängt nur davon ab, wie der Text angezeigt wird (`displayText`, PLAN.md Abschnitt 23).
 * Wer hier etwas ändert, muss `rule_key` mit einer neuen Migration neu rechnen (siehe rule-keys.ts).
 */
export function ruleKey(rawText: string): string {
  const withoutQuantity = displayText(rawText).replace(/^\s*\d{1,3}\s?[xX×]\s?\d{1,3}[.,][\d?]{2}\s+(?=\S)/, '')
  const key = normalizeText(withoutQuantity)
  const stripped = key
    .split(' ')
    .filter((t) => !/^\d{5,}$/.test(t))
    .join(' ')
  return stripped || key
}

export function eurosToCents(euros: number): number {
  return Math.round(euros * 100)
}

export function formatCents(cents: number): string {
  return (cents / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €'
}

function levenshtein(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost)
    }
    prev = cur
  }
  return prev[b.length]!
}

export interface Line {
  rawText: string
  priceCents: number
  readStatus: ReadStatus
  /** Lesestatus nur des Preises; fehlt er (alte Lesung, von Hand angelegt), gilt `readStatus`. Nur für `findSeam`. */
  priceStatus?: PriceStatus | null
  /** fehlt bei alten Daten: gilt als 'item' */
  kind?: LineKind
  /** Kategorie, Gesundheit oder Bezug hat der Nutzer selbst gewählt; `findSeam` ersetzt die Zeile dann nicht. */
  decided?: boolean
}

/**
 * Zwei Zeilen von verschiedenen Fotos gelten als dieselbe Bon-Zeile, wenn der Preis gleich ist
 * und der Text fast gleich (das Modell liest dieselbe Zeile nicht immer zeichengenau gleich).
 * Verschiedene Zeilenarten sind nie dieselbe Zeile, und Rabatt-/Pfandzeilen müssen im Text exakt
 * übereinstimmen – „Rabatt 5%“ und „Rabatt 10%“ lägen sonst innerhalb der Toleranz.
 */
export function sameLine(a: Line, b: Line): boolean {
  return a.priceCents === b.priceCents && sameText(a, b)
}

/** Wie `sameLine`, aber ohne den Preis: dieselbe Bon-Zeile, vielleicht mit falsch gelesenem Preis. */
function sameText(a: Line, b: Line, keys?: [string, string]): boolean {
  const kind = a.kind ?? 'item'
  if (kind !== (b.kind ?? 'item')) return false
  const [ka, kb] = keys ?? [ruleKey(a.rawText), ruleKey(b.rawText)]
  if (ka === kb) return true
  if (kind !== 'item') return false
  const longest = Math.max(ka.length, kb.length)
  if (longest === 0) return false
  return levenshtein(ka, kb) / longest <= 0.25
}

export interface Overlap {
  /** So viele Zeilen am Anfang des neuen Fotos sind Wiederholungen. */
  skipNext: number
  /**
   * true: Die letzte Zeile des vorherigen Fotos wird ausgeblendet – sie war angeschnitten, oder sie ist unsicher
   * gelesen und dieselbe Zeile steht sicher auf dem neuen Foto (`findSeam`).
   */
  dropPrevLast: boolean
  /** Davon echte Artikel – nur sie zählen als Beleg dafür, dass zwei Fotos zusammengehören. */
  matchedItems: number
}

/**
 * Sucht die Überlappung zwischen dem Ende des vorherigen Fotos und dem Anfang des nächsten.
 * Es werden nur Zeilen in derselben Reihenfolge verglichen – ein zweimal gekauftes Produkt
 * an anderer Stelle wird nicht entfernt. An der Schnittkante darf je eine schlecht gelesene
 * (angeschnittene) Zeile ignoriert werden.
 */
export function findOverlap(prev: Line[], next: Line[]): Overlap {
  return strictOverlap(prev, next, (i, j) => sameLine(prev[i]!, next[j]!)).overlap
}

/** Ausschnitt an der Schnittkante: Zeilen [upperFrom, upperTo) des oberen und [lowerFrom, lowerTo) des unteren Fotos. */
interface SeamWindow {
  upperFrom: number
  upperTo: number
  lowerFrom: number
  lowerTo: number
}

interface WindowOverlap {
  overlap: Overlap
  window: SeamWindow | null
}

const NO_OVERLAP: Overlap = { skipNext: 0, dropPrevLast: false, matchedItems: 0 }
const isItem = (l: Line) => (l.kind ?? 'item') === 'item'

/** `findOverlap` mit dem gefundenen Ausschnitt; `eq(i, j)` vergleicht Zeile i oben mit Zeile j unten. */
function strictOverlap(prev: Line[], next: Line[], eq: (i: number, j: number) => boolean): WindowOverlap {
  let best: WindowOverlap = { overlap: NO_OVERLAP, window: null }
  let bestMatched = 0
  const prevLast = prev.at(-1)
  const dropPrevOptions = prevLast && prevLast.readStatus !== 'ok' ? [false, true] : [false]
  const dropNextOptions = next[0] && next[0].readStatus !== 'ok' ? [0, 1] : [0]

  for (const dropPrev of dropPrevOptions) {
    const pLength = dropPrev ? prev.length - 1 : prev.length
    for (const dropNext of dropNextOptions) {
      const nLength = next.length - dropNext
      for (let k = Math.min(pLength, nLength); k >= 1; k--) {
        const from = pLength - k
        let all = true
        for (let i = 0; i < k && all; i++) all = eq(from + i, dropNext + i)
        if (all) {
          // Rabatt-/Pfandzeilen werden als Wiederholung erkannt, zählen aber nicht als Beleg für
          // die Zusammengehörigkeit zweier Fotos (belongsToPrevious) – dafür sind sie zu gleichförmig.
          if (k > bestMatched) {
            bestMatched = k
            best = {
              overlap: { skipNext: k + dropNext, dropPrevLast: dropPrev, matchedItems: prev.slice(from, pLength).filter(isItem).length },
              window: { upperFrom: from, upperTo: pLength, lowerFrom: dropNext, lowerTo: dropNext + k },
            }
          }
          break
        }
      }
    }
  }
  return best
}

// ---- Teile eines langen Bons zusammensetzen (PLAN.md Abschnitt 19) --------------------------

/** Ab so vielen Zeilen an der Schnittkante darf eine Zeile je angefangene 8 abweichen (`findSeam`). */
export const TOLERANT_MIN_LINES = 8

/**
 * Zeilenpaar an der Schnittkante: Index im oberen und im unteren Foto. exact = dieselbe Zeile (`sameLine`:
 * Preis gleich, Text fast gleich); sameText = Text genau gleich gelesen (`displayText`); samePrice = Preis gleich.
 */
export interface SeamPair {
  upper: number
  lower: number
  exact: boolean
  sameText: boolean
  samePrice: boolean
}

/**
 * sure = sicher dieselben Zeilen: mindestens 2 gleiche Artikelzeilen in Folge, ab 8 Zeilen auch mit
 * einzelnen Lesefehlern. weak = Hinweis, aber kein Beleg: nur eine gleiche Artikelzeile oder eine kurze
 * Überlappung mit einem anders gelesenen Preis.
 */
export type SeamStrength = 'sure' | 'weak'

export interface Seam {
  /** wie `findOverlap`: so viele Zeilen am Anfang des unteren Fotos sind Wiederholungen */
  overlap: Overlap
  /** Paare in Bon-Reihenfolge (Indizes in den übergebenen Zeilen) */
  pairs: SeamPair[]
  /** gleiche Artikelzeilen unter den Paaren */
  exactItems: number
  strength: SeamStrength | null
}

/** Längste gemeinsame Teilfolge zweier Ausschnitte; liefert Indexpaare relativ zu den Anfängen. */
function lcsPairs(m: number, n: number, eq: (i: number, j: number) => boolean): Array<[number, number]> {
  const t = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0))
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) t[i]![j] = eq(i, j) ? t[i + 1]![j + 1]! + 1 : Math.max(t[i + 1]![j]!, t[i]![j + 1]!)
  }
  const out: Array<[number, number]> = []
  let i = 0
  let j = 0
  while (i < m && j < n) {
    if (eq(i, j)) {
      out.push([i, j])
      i++
      j++
    } else if (t[i + 1]![j]! >= t[i]![j + 1]!) i++
    else j++
  }
  return out
}

/**
 * Überlappung, die einzelne Lesefehler verzeiht: Fenster von j Zeilen am Ende des oberen und k Zeilen am
 * Anfang des unteren Fotos (|j − k| ≤ 1, beide ab 8 Zeilen), höchstens eine abweichende, fehlende oder
 * zusätzliche Zeile je angefangene 8 Zeilen, an beiden Enden verankert (höchstens eine angeschnittene
 * Zeile Spiel). Gewinnt nur, wenn sie mehr gleiche Zeilen findet als `baseline` (die exakte Überlappung).
 * Steht zwischen zwei gleichen Zeilen auf jeder Seite genau eine andere, zählt sie halb (gleicher Preis)
 * oder ganz (gleicher Text, anderer Preis) – so gewinnt bei einem Lesefehler genau an der Schnittkante das
 * Fenster, das die falsch gelesene Wiederholung mit ausblendet, bei einer fehlenden Zeile das kürzere.
 * Gemessen mit eingesetzten Fehlern in den Lesungen eines echten Uploads: 45 von 45 je Fehlerart, außer
 * einem unleserlichen Text mit anderem Preis genau an der Schnittkante (statt 2–3 von 45 mit `findOverlap`).
 */
function tolerantOverlap(
  prev: Line[],
  next: Line[],
  eq: (i: number, j: number) => boolean,
  textEq: (i: number, j: number) => boolean,
  baseline: number,
): WindowOverlap | null {
  let best: WindowOverlap | null = null
  let bestScore = baseline
  for (let k = TOLERANT_MIN_LINES; k <= Math.min(next.length, prev.length + 1); k++) {
    for (const j of [k, k - 1, k + 1]) {
      if (j < TOLERANT_MIN_LINES || j > prev.length) continue
      const from = prev.length - j
      const pairs = lcsPairs(j, k, (a, b) => eq(from + a, b))
      if (pairs.length === 0) continue
      const size = Math.max(j, k)
      const misses = size - pairs.length
      if (misses > Math.floor(size / TOLERANT_MIN_LINES)) continue
      const [a0, b0] = pairs[0]!
      const [a1, b1] = pairs.at(-1)!
      if (a0 > 1 || b0 > 1 || a1 < j - 2 || b1 < k - 2) continue
      let credit = 0
      let pa = -1
      let pb = -1
      for (const [a, b] of [...pairs, [j, k] as [number, number]]) {
        if (a - pa === 2 && b - pb === 2) {
          const [x, y] = [from + pa + 1, pb + 1]
          credit += textEq(x, y) ? 1 : prev[x]!.priceCents === next[y]!.priceCents ? 0.5 : 0
        }
        pa = a
        pb = b
      }
      const score = pairs.length - 2 * misses + credit
      if (score > bestScore) {
        bestScore = score
        best = {
          overlap: { skipNext: k, dropPrevLast: false, matchedItems: pairs.filter(([a]) => isItem(prev[from + a]!)).length },
          window: { upperFrom: from, upperTo: prev.length, lowerFrom: 0, lowerTo: k },
        }
      }
    }
  }
  return best
}

/** Höchstens so lang ist eine kurze Überlappung, in der ein Preis anders gelesen sein darf (dann nur „weak“). */
const SHORT_WINDOW_MAX = TOLERANT_MIN_LINES - 1

/**
 * Wie `findOverlap`, aber für das Zusammensetzen zweier Teile eines langen Bons, in beide Richtungen
 * verwendbar: Ende des oberen Fotos gegen Anfang des unteren. Findet die exakte Überlappung, ab 8 Zeilen
 * auch mit einzelnen Lesefehlern (tolerant), und bewertet sie:
 *
 * - sure: mindestens 2 gleiche Artikelzeilen in Folge (oder die tolerante Überlappung ab 8 Zeilen)
 * - weak: genau eine gleiche Artikelzeile an der Kante, oder 2–7 Zeilen mit gleichem Text, von denen
 *   genau eine einen anderen Preis hat (mindestens eine Artikelzeile gleich)
 * - null: nichts Gemeinsames
 *
 * `overlap` sagt, was beim Zusammensetzen ausgeblendet wird: die Wiederholungen im unteren Foto, die Lesung
 * oben bleibt. Ausnahme ist nur die letzte Zeile oben, wenn sie unsicher und ihr Paar unten sicher gelesen ist
 * (`lowerReadingCounts`); dann ist sie ausgeblendet (`dropPrevLast`), und das Paar unten zählt. `pairs` enthält
 * es trotzdem, damit Rang und Stärke gleich bleiben (gespeichert ohne, `pairsOf`).
 * Ob der Aufbau passt (Kopf, Summe) und der Händler widerspricht, prüft der Aufrufer.
 */
export function findSeam(upper: Line[], lower: Line[]): Seam {
  const upperKeys = upper.map((l) => ruleKey(l.rawText))
  const lowerKeys = lower.map((l) => ruleKey(l.rawText))
  const textCache = new Map<number, boolean>()
  const textEq = (i: number, j: number): boolean => {
    const key = i * (lower.length + 1) + j
    let v = textCache.get(key)
    if (v === undefined) textCache.set(key, (v = sameText(upper[i]!, lower[j]!, [upperKeys[i]!, lowerKeys[j]!])))
    return v
  }
  const eq = (i: number, j: number) => upper[i]!.priceCents === lower[j]!.priceCents && textEq(i, j)

  const strict = strictOverlap(upper, lower, eq)
  let chosen: WindowOverlap = tolerantOverlap(upper, lower, eq, textEq, strict.overlap.skipNext) ?? strict
  let strength: SeamStrength | null = chosen.overlap.matchedItems >= 2 ? 'sure' : null
  let positional = chosen === strict
  if (!strength) {
    const short = shortWindow(upper, lower, eq, textEq)
    if (short && short.overlap.skipNext > chosen.overlap.skipNext) {
      chosen = short
      positional = true
      strength = 'weak'
    } else if (strict.overlap.matchedItems === 1) {
      chosen = strict
      positional = true
      strength = 'weak'
    }
  }
  const found = chosen.window ? windowPairs(chosen.window, positional, eq) : []
  const pairs = found.map((p) => ({
    ...p,
    sameText: displayText(upper[p.upper]!.rawText) === displayText(lower[p.lower]!.rawText),
    samePrice: upper[p.upper]!.priceCents === lower[p.lower]!.priceCents,
  }))
  // Stärke, Paare und `matchedItems` stehen fest; geändert wird danach höchstens, welche Lesung der letzten Zeile
  // oben zählt. Ob und wie Teile verbunden werden, bleibt so wie ohne diese Regel. Nur mit mindestens einem
  // weiteren Paar: Eine einzelne gleiche Zeile kann zufällig passen (zweimal gekauft, Pfand).
  let { overlap } = chosen
  const twin = found.length >= 2 ? found.find((p) => p.upper === upper.length - 1) : undefined
  if (twin && lowerReadingCounts(upper[twin.upper]!, lower[twin.lower]!, twin.exact)) {
    overlap = { ...overlap, dropPrevLast: true, skipNext: twin.lower }
  }
  return {
    overlap,
    pairs,
    exactItems: pairs.filter((p) => p.exact && isItem(upper[p.upper]!)).length,
    strength,
  }
}

/** Kein Verlass auf den Preis: unsicher oder unlesbar gelesen, und der Nutzer hat die Zeile nicht mit „passt so“ bestätigt. */
const priceUncertain = (line: Line) => line.readStatus !== 'ok' && (line.priceStatus ?? line.readStatus) !== 'ok'

/**
 * Gilt für die letzte Zeile oben (`edge`) die Lesung derselben Zeile unten (`twin`, ihr Paar in der Überlappung)?
 * Unten steht sie ganz, oben ist sie oft angeschnitten (PLAN.md Abschnitt 22). Nur, wenn unten Text und Preis sicher
 * gelesen sind, oben nicht, und der Nutzer an der Zeile oben noch nichts entschieden hat. Ein sicherer Preis oben
 * weicht nur demselben Preis (`exact`): Sonst verschwände ein sicher gelesener Betrag, wenn unten eine andere Zeile
 * an ihrer Stelle steht. Fehlt das Paar, bleibt es wie bisher (die Zeile oben zählt, außer die exakte Überlappung
 * verwirft sie ohnehin).
 */
function lowerReadingCounts(edge: Line, twin: Line, exact: boolean): boolean {
  if (edge.readStatus === 'ok' || twin.readStatus !== 'ok' || edge.decided) return false
  return exact || priceUncertain(edge)
}

/** Kurze Überlappung (2–7 Zeilen) mit gleichem Text, genau einem anders gelesenen Preis und mindestens einer gleichen Artikelzeile. */
function shortWindow(
  upper: Line[],
  lower: Line[],
  eq: (i: number, j: number) => boolean,
  textEq: (i: number, j: number) => boolean,
): WindowOverlap | null {
  for (let k = Math.min(SHORT_WINDOW_MAX, upper.length, lower.length); k >= 2; k--) {
    const from = upper.length - k
    let inexact = 0
    let exactItems = 0
    let fits = true
    for (let i = 0; i < k && fits; i++) {
      if (!textEq(from + i, i)) fits = false
      else if (eq(from + i, i)) exactItems += isItem(upper[from + i]!) ? 1 : 0
      else inexact++
    }
    if (fits && inexact === 1 && exactItems >= 1) {
      return {
        overlap: { skipNext: k, dropPrevLast: false, matchedItems: exactItems },
        window: { upperFrom: from, upperTo: upper.length, lowerFrom: 0, lowerTo: k },
      }
    }
  }
  return null
}

/**
 * Zeilenpaare eines Ausschnitts. Positionell (exakte und kurze Überlappung): Zeile für Zeile. Sonst über
 * die längste gemeinsame Teilfolge; liegt zwischen zwei gleichen Zeilen auf jeder Seite genau eine
 * andere, gilt sie als dieselbe Zeile mit Lesefehler (exact = false).
 */
function windowPairs(w: SeamWindow, positional: boolean, eq: (i: number, j: number) => boolean): Array<Pick<SeamPair, 'upper' | 'lower' | 'exact'>> {
  const m = w.upperTo - w.upperFrom
  const n = w.lowerTo - w.lowerFrom
  if (positional) {
    return Array.from({ length: Math.min(m, n) }, (_, i) => ({
      upper: w.upperFrom + i,
      lower: w.lowerFrom + i,
      exact: eq(w.upperFrom + i, w.lowerFrom + i),
    }))
  }
  const anchors = lcsPairs(m, n, (a, b) => eq(w.upperFrom + a, w.lowerFrom + b))
  const out: Array<Pick<SeamPair, 'upper' | 'lower' | 'exact'>> = []
  let pa = -1
  let pb = -1
  for (const [a, b] of [...anchors, [m, n] as [number, number]]) {
    if (a - pa === 2 && b - pb === 2) out.push({ upper: w.upperFrom + pa + 1, lower: w.lowerFrom + pb + 1, exact: false })
    if (a < m && b < n) out.push({ upper: w.upperFrom + a, lower: w.lowerFrom + b, exact: true })
    pa = a
    pb = b
  }
  return out
}

/** Widerspricht der Händler nicht? Fehlt ein Name, ist es kein Widerspruch (`sameMerchant` sonst). */
export function merchantsFit(a: string | null, b: string | null): boolean {
  if (!a?.trim() || !b?.trim()) return true
  return sameMerchant(a, b)
}

/** Nummer im Dateinamen („IMG_5124.jpeg“ → 5124), ab 3 Ziffern; null ohne. */
export function fileNumber(name: string): number | null {
  const m = /(\d{3,})\D*$/.exec(name)
  return m ? Number(m[1]) : null
}

export interface CaptureInfo {
  hint: 'auto' | 'continue' | 'new'
  /** EXIF DateTimeOriginal */
  takenAt: string | null
  /** File.lastModified aus dem Browser (ISO) */
  modifiedAt: string | null
  /** Dateiname beim Upload */
  name: string
}

/** Aufnahmezeitpunkt in ms: EXIF, sonst Dateidatum des Browsers; null ohne. */
export function captureInstant(p: Pick<CaptureInfo, 'takenAt' | 'modifiedAt'>): number | null {
  for (const value of [p.takenAt, p.modifiedAt]) {
    const ms = value ? Date.parse(value) : NaN
    if (Number.isFinite(ms)) return ms
  }
  return null
}

/**
 * Reihenfolge, in der die Fotos eines Uploads eingereiht werden (Indizes in `photos`). Aus der Mediathek
 * kommen sie oft rückwärts oder gemischt; dann zählt die Aufnahme: haben alle Fotos eine Aufnahmezeit
 * (EXIF, sonst Dateidatum), nach ihr, sonst – wenn alle eine Nummer im Dateinamen haben – nach der Nummer,
 * sonst wie hochgeladen. Nur wenn alle Fotos `auto` sind: Kamera-Serien mit „Fortsetzung“ und „Neuer
 * Bon“ bleiben in Aufnahme-Reihenfolge.
 */
export function captureOrder(photos: CaptureInfo[]): number[] {
  const indices = photos.map((_, i) => i)
  if (photos.some((p) => p.hint !== 'auto')) return indices
  const times = photos.map(captureInstant)
  const numbers = photos.map((p) => fileNumber(p.name))
  if (times.every((t) => t !== null)) {
    return indices.sort((a, b) => times[a]! - times[b]! || (numbers[a] ?? 0) - (numbers[b] ?? 0) || a - b)
  }
  if (numbers.every((n) => n !== null)) return indices.sort((a, b) => numbers[a]! - numbers[b]! || a - b)
  return indices
}

export interface PhotoFacts {
  hint: 'auto' | 'continue' | 'new'
  hasHeader: boolean
}

export interface PrevFacts {
  /** Auf dem bisherigen Bon wurde schon eine Summe gefunden. */
  hasTotal: boolean
  /** Überlappende Artikelzeilen (`Overlap.matchedItems`); Rabatt- und Pfandzeilen zählen nicht. */
  overlapLines: number
  /** Artikelzeilen auf dem vorherigen Foto; überlappen alle, wiederholt das neue Foto das ganze vorherige. */
  prevItems: number
}

/**
 * Gehört das neue Foto zum Bon des vorherigen Fotos aus demselben Upload?
 *
 * Hat der bisherige Bon schon seine Summe, beginnt ein neuer Kassenzettel, wenn das neue Foto einen
 * Kopf zeigt oder das ganze vorherige Foto wiederholt – auch wenn alle Zeilen gleich sind. Eine
 * Fortsetzung wiederholt nach der Summe weder den Kopf noch den ganzen Bon, nur Zeilen an der
 * Schnittkante. Gleiche Zeilen heißen dann: ein zweites Foto desselben Bons (das erkennt die
 * Duplikatprüfung) oder ein zweiter Einkauf mit gleichem Inhalt (der als Überlappung still verschwände).
 */
export function belongsToPrevious(photo: PhotoFacts, prev: PrevFacts | null): boolean {
  if (!prev) return false
  if (photo.hint === 'new') return false
  if (photo.hint === 'continue') return true
  const repeatsWhole = prev.prevItems > 0 && prev.overlapLines >= prev.prevItems
  if (prev.hasTotal && (photo.hasHeader || repeatsWhole)) return false
  // Ohne mindestens 2 gemeinsame Artikelzeilen nie (PLAN.md Abschnitt 19): Früher genügte „kein Kopf und
  // vorher keine Summe“ – in 93 von 500 Reihenfolgen eines echten Uploads klebte das fremde Bons zusammen.
  return prev.overlapLines >= 2
}

export interface StatusInput {
  printedTotalCents: number | null
  itemsTotalCents: number
  itemCount: number
  problemCount: number
  /** Fotos des Bons werden noch gelesen oder eingeordnet */
  pending?: boolean
  /** Bon ist (möglicherweise) ein Duplikat; null = nein */
  duplicate?: DuplicateMatch | null
  /** Belegwährung, wenn nicht Euro und noch nicht umgerechnet (`foreignCurrency`) */
  foreignCurrency?: string | null
  dateIssue?: DateIssue | null
  /** Von Hand eingetragen (kein Bon, PLAN.md Abschnitt 27): Es gibt keine gedruckte Summe, die fehlen könnte */
  manual?: boolean
}

export interface StatusResult {
  status: ReceiptStatus
  /** Satz zum wichtigsten Grund; null bei ok */
  statusReason: string | null
  reasons: ReceiptReason[]
}

const DATE_REASON: Record<DateIssue, ReceiptReason> = {
  missing: 'date_missing',
  uncertain: 'date_uncertain',
  implausible: 'date_implausible',
}

/**
 * Gründe, einen Bon nachzusehen (PLAN.md Abschnitt 7). Stimmt die gedruckte Summe mit den
 * Positionen überein, gilt der Bon als richtig gelesen – ein falsch gelesener Preis würde die
 * Summe brechen. Dazu kommen Duplikat, Fremdwährung und Datum. `pending` allein macht keinen
 * Bon zu „check“: Er wird gerade noch verarbeitet. `statusReason` nennt den wichtigsten Grund.
 */
export function receiptStatus(r: StatusInput): StatusResult {
  const reasons: ReceiptReason[] = []
  const sentences: string[] = []
  const add = (reason: ReceiptReason, sentence: string | null) => {
    reasons.push(reason)
    if (sentence) sentences.push(sentence)
  }
  if (r.pending) add('pending', null)
  if (r.duplicate) add('duplicate', r.duplicate === 'sure' ? 'Doppelt – zählt nicht mit' : 'Möglicherweise doppelt – zählt nicht mit')
  if (r.foreignCurrency) add('foreign_currency', `Beträge in ${r.foreignCurrency} – bitte den abgebuchten Euro-Betrag eintragen`)
  if (r.itemCount === 0) add('no_items', r.manual ? 'Keine Positionen eingetragen' : 'Keine Positionen erkannt')
  else if (r.manual) {
    // Die Summe eines Eintrags von Hand ist die Summe seiner Positionen – nichts zu vergleichen.
  } else if (r.printedTotalCents === null) add('no_total', 'Keine Summe auf dem Bon gefunden')
  else {
    const diff = Math.abs(r.printedTotalCents - r.itemsTotalCents)
    if (diff !== 0) add('sum_mismatch', `Summe weicht um ${formatCents(diff)} ab`)
  }
  if (r.dateIssue) {
    const sentence: Record<DateIssue, string> = {
      missing: 'Kein Datum auf dem Bon – Datum geschätzt',
      uncertain: 'Datum unsicher – bitte bestätigen',
      implausible: 'Datum unplausibel – bitte prüfen',
    }
    add(DATE_REASON[r.dateIssue], sentence[r.dateIssue])
  }
  const status: ReceiptStatus = reasons.some((x) => x !== 'pending') ? 'check' : 'ok'
  return { status, statusReason: sentences[0] ?? null, reasons }
}

/**
 * „Teil fehlt?“ (PLAN.md Abschnitt 19): top = das erste Foto zeigt keinen Kopf, bottom = keine gedruckte Summe,
 * both = beides. Ergeben die Zeilen genau die gedruckte Summe, fehlt oben nichts – jede fehlende Zeile würde die
 * Summe brechen (dasselbe Argument wie bei „Summe stimmt“); dass das Modell keinen Kopf gesehen hat, ist dann kein
 * Grund zu fragen. Ohne Summe lässt sich das nicht prüfen, dort bleibt die Frage.
 */
export function missingPartOf(r: { firstHasHeader: boolean; printedTotalCents: number | null; itemsTotalCents: number; lineCount: number }): 'top' | 'bottom' | 'both' | null {
  const bottom = r.printedTotalCents === null
  const complete = !bottom && r.lineCount > 0 && r.printedTotalCents === r.itemsTotalCents
  const top = !r.firstHasHeader && !complete
  return top && bottom ? 'both' : top ? 'top' : bottom ? 'bottom' : null
}

/** Zeile eines Bons für `discountsAlreadyDeducted` */
export interface SumLine {
  kind: LineKind
  priceCents: number
  /** Artikel, zu dem ein Rabatt gehört (`items.parent_id`); null = keiner */
  parentId: number | null
  linkScope: LinkScope | null
}

/**
 * Weicht die Summe genau um die Rabatte ab? Manche Bons drucken je Artikel Preis, Nachlass und Summe nebeneinander;
 * liest das Modell die Summe als Preis und den Nachlass dazu als Rabattzeile, ist der Rabatt zweimal abgezogen. Erkannt
 * wird das nur rechnerisch: Mit den Rabatten weicht die Summe ab, ohne sie stimmt sie auf den Cent, und jeder Rabatt
 * gehört zu einem Artikel (sonst ließe er sich keinem Preis zurechnen). Liefert Betrag (positiv) und Anzahl der
 * Rabatte, sonst null. Korrigiert wird nie von selbst – der Nutzer bestätigt es am Bon.
 */
export function discountsAlreadyDeducted(lines: SumLine[], printedTotalCents: number | null): { cents: number; count: number } | null {
  if (printedTotalCents === null) return null
  const discounts = lines.filter((l) => l.kind === 'discount' && l.priceCents < 0)
  if (discounts.length === 0) return null
  const total = lines.reduce((n, l) => n + l.priceCents, 0)
  const cents = -discounts.reduce((n, l) => n + l.priceCents, 0)
  if (total === printedTotalCents || total + cents !== printedTotalCents) return null
  if (!discounts.every((d) => d.linkScope === 'item' && d.parentId !== null)) return null
  return { cents, count: discounts.length }
}

// ---- Datum (PLAN.md Abschnitt 4) ----------------------------------------------------------

/** Tag (YYYY-MM-DD) eines Zeitpunkts in einer Zeitzone, z. B. Europe/Berlin. */
export function dayInZone(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(instant)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00'
  return `${get('year')}-${get('month')}-${get('day')}`
}

/** Zeitstempel von SQLite (`datetime('now')`, UTC, „2026-11-28 23:30:00“) als Date. */
export function sqliteUtc(value: string): Date {
  return new Date(value.replace(' ', 'T') + 'Z')
}

/** "2026-11-28" + n Tage */
export function addDays(day: string, n: number): string {
  const d = new Date(day + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

function isCalendarDay(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1900) return false
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCMonth() === m - 1 && date.getUTCDate() === d
}

function isoOf(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/** Ersetzt jedes "?" durch jede Ziffer. */
function expandDigits(pattern: string): string[] {
  const i = pattern.indexOf('?')
  if (i < 0) return [pattern]
  return Array.from({ length: 10 }, (_, digit) => expandDigits(pattern.slice(0, i) + digit + pattern.slice(i + 1))).flat()
}

/** Höchstens so viele "?" werden aufgelöst; mehr gilt als nicht lesbar. */
const MAX_UNKNOWN_DIGITS = 3

/**
 * Alle Kalenderdaten, die ein gedrucktes Datum bedeuten kann (sortiert, ohne Filter):
 * - "?" steht für jede Ziffer,
 * - ein einstelliger Tag bei zweistelligem Monat („6.11.2026“) kann ein abgeschnittener zweistelliger
 *   sein: zusätzlich 16. und 26. (und 3x., wenn es den Tag gibt),
 * - zweistellige Jahre sind 20xx.
 * Erkannt werden „TT.MM.JJJJ“, „TT.MM.JJ“ (auch mit / oder -) und „JJJJ-MM-TT“. null = kein Datum im Text.
 */
export function dateReadings(text: string): string[] | null {
  const iso = /(?<![\d?])([\d?]{4})-([\d?]{2})-([\d?]{2})(?![\d?])/.exec(text)
  const eu = iso ? null : /(?<![\d?])([\d?]{1,2})\s?[./-]\s?([\d?]{1,2})\s?[./-]\s?([\d?]{4}|[\d?]{2})(?![\d?])/.exec(text)
  if (!iso && !eu) return null
  const [day, month, year] = iso ? [iso[3]!, iso[2]!, iso[1]!] : [eu![1]!, eu![2]!, eu![3]!]
  if ((day + month + year).split('?').length - 1 > MAX_UNKNOWN_DIGITS) return null
  const dayPatterns = day.length === 1 && month.length === 2 ? [day, `1${day}`, `2${day}`, `3${day}`] : [day]
  const years = expandDigits(year).map((y) => (y.length === 2 ? 2000 + Number(y) : Number(y)))
  const out = new Set<string>()
  for (const y of years) {
    for (const m of expandDigits(month).map(Number)) {
      for (const d of dayPatterns.flatMap(expandDigits).map(Number)) {
        if (isCalendarDay(y, m, d)) out.add(isoOf(y, m, d))
      }
    }
  }
  return [...out].sort()
}

/** Woher der Aufnahmetag stammt: EXIF des Fotos, Änderungsdatum der Datei, Tag des Hochladens. */
export type CaptureSource = 'photo' | 'file' | 'upload'

export interface Capture {
  /** YYYY-MM-DD */
  day: string
  source: CaptureSource
}

/** Aufnahmetag eines Fotos: EXIF, sonst Änderungsdatum der Datei aus dem Browser, sonst Tag des Hochladens. */
export interface PhotoTimes {
  /** EXIF DateTimeOriginal, „YYYY-MM-DDTHH:MM:SS“ in Ortszeit der Kamera (ggf. mit Offset) */
  takenAt: string | null
  /** File.lastModified aus dem Browser, als ISO-Zeitpunkt */
  clientModifiedAt: string | null
  /** photos.created_at (SQLite, UTC) */
  uploadedAt: string
}

/**
 * Tag der Aufnahme. EXIF zählt mit seinem Kalendertag (Ortszeit der Kamera), das Dateidatum und
 * der Upload in der Zeitzone des Betriebs. Ein Wert nach dem Upload-Tag + 1 oder vor 2000 ist
 * unbrauchbar (falsch gestellte Uhr) und wird übergangen.
 */
export function captureDay(photo: PhotoTimes, timeZone: string): Capture {
  const uploadDay = dayInZone(sqliteUtc(photo.uploadedAt), timeZone)
  const usable = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= '2000-01-01' && day <= addDays(uploadDay, 1)
  if (photo.takenAt && usable(photo.takenAt.slice(0, 10))) return { day: photo.takenAt.slice(0, 10), source: 'photo' }
  if (photo.clientModifiedAt) {
    const instant = new Date(photo.clientModifiedAt)
    if (!Number.isNaN(instant.getTime())) {
      const day = dayInZone(instant, timeZone)
      if (usable(day)) return { day, source: 'file' }
    }
  }
  return { day: uploadDay, source: 'upload' }
}

export interface DateInput {
  /** Datum wie gedruckt, fehlende Ziffern als "?" (Schema v3); null bei älteren Lesungen oder ohne Datum */
  dateText: string | null
  /** Datum laut Modell (YYYY-MM-DD) */
  modelDate: string | null
  modelStatus: DateStatus | null
  /** Aufnahmetag des Fotos */
  capture: Capture
}

export interface DateResolution {
  /** Datum, auf dem der Bon zählt */
  date: string
  source: DateSource
  /** null = sicher */
  issue: DateIssue | null
  /** zum Auswählen (siehe `ReceiptChecks.dateCandidates`) */
  candidates: string[]
}

/** So weit darf ein Bon vor der Aufnahme liegen. */
export const MAX_RECEIPT_AGE_DAYS = 400

/** So viele Tage nach heute darf ein von Hand eingetragenes Datum liegen (Zeitzonen, Tippfehler am Tag). */
export const MAX_DAYS_AHEAD = 2

/**
 * Prüft ein von Hand eingetragenes Kaufdatum (`PATCH /receipts/:id`); null = in Ordnung, sonst ein deutscher Satz.
 * Vor 2000 heißt meist ein zweistelliges Jahr („26“ wird im Datumsfeld zu 0026), in der Zukunft ein Tippfehler.
 * Beides würde Summen, „Alles“ und das Zeitraum-Panel sprengen.
 */
export function receiptDateProblem(date: string, today: string): string | null {
  if (date < '2000-01-01') return `Das Datum ${date.slice(8, 10)}.${date.slice(5, 7)}.${date.slice(0, 4)} liegt vor 2000 – bitte das Jahr vierstellig eingeben.`
  if (date > addDays(today, MAX_DAYS_AHEAD)) return `Das Datum ${date.slice(8, 10)}.${date.slice(5, 7)}.${date.slice(0, 4)} liegt in der Zukunft.`
  return null
}

/**
 * Entscheidet das Datum eines Bons (PLAN.md Abschnitt 4). Das Modell merkt nicht, wenn eine Ziffer
 * abgeschnitten ist – deshalb entscheidet der Server:
 * 1. Lesarten aus dem gedruckten Text (`dateReadings`), ohne Text das Datum des Modells.
 * 2. Filter: nicht nach dem Aufnahmetag + 1 Tag, nicht älter als 400 Tage davor.
 * 3. Bleibt genau eine Lesart, ist das Datum sicher (außer das Modell meldet selbst „uncertain“).
 *    Bleiben mehrere, ist es unsicher; gezählt wird auf der Lesart des Modells, sonst der
 *    jüngsten bis zum Aufnahmetag. Bleibt keine, ist es unplausibel und zählt am Aufnahmetag.
 * 4. Kein Datum: Aufnahmetag (geschätzt).
 */
export function resolveReceiptDate(input: DateInput): DateResolution {
  const { capture } = input
  const estimate = (issue: DateIssue, candidates: string[] = []): DateResolution => ({
    date: capture.day,
    source: capture.source,
    issue,
    candidates,
  })
  const modelDate = input.modelDate && /^\d{4}-\d{2}-\d{2}$/.test(input.modelDate) ? input.modelDate : null
  let readings = input.dateText ? dateReadings(input.dateText) : null
  if (!readings || readings.length === 0) readings = modelDate ? (dateReadings(modelDate) ?? []) : []
  if (readings.length === 0) return estimate('missing')

  const latest = addDays(capture.day, 1)
  const earliest = addDays(capture.day, -MAX_RECEIPT_AGE_DAYS)
  const plausible = readings.filter((d) => d >= earliest && d <= latest)
  if (plausible.length === 0) return estimate('implausible', readings.slice(0, 4))
  if (plausible.length === 1) {
    const uncertain = input.modelStatus === 'uncertain'
    return { date: plausible[0]!, source: 'printed', issue: uncertain ? 'uncertain' : null, candidates: uncertain ? plausible : [] }
  }
  const best =
    (modelDate && plausible.includes(modelDate) ? modelDate : null) ?? plausible.filter((d) => d <= capture.day).at(-1) ?? plausible[0]!
  return { date: best, source: 'printed', issue: 'uncertain', candidates: plausible }
}

// ---- Doppelte Bons (PLAN.md Abschnitt 5) ----------------------------------------------------

/** Was zwei Bons über sich verraten. */
export interface DuplicateFacts {
  merchant: string | null
  date: string | null
  /** Datum steht sicher fest (vom Bon ohne Problem oder vom Nutzer) */
  dateSure: boolean
  /** HH:MM oder HH:MM:SS */
  time: string | null
  /** gedruckte Summe in der Belegwährung; null = nicht gelesen (z. B. Foto unten abgeschnitten) */
  printedTotalCents: number | null
  /** Summe der sichtbaren Zeilen in der Belegwährung */
  lineTotalCents: number
  receiptNumber: string | null
  tseNumber: string | null
  /** sichtbare Zeilen in Bon-Reihenfolge (in der Belegwährung) */
  lines: Line[]
}

/** Bon- und TSE-Nummern ohne Leer- und Satzzeichen und ohne führende Nullen. */
function normalizeNumber(value: string | null): string | null {
  const v = value?.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^0+(?=.)/, '')
  return v ? v : null
}

type Relation = 'same' | 'different' | 'unknown'

/** Kürzere Nummern (Filiale „0042“, Kasse „2“) sind zu häufig, um zwei Bons gleichzusetzen. */
const MIN_NUMBER_LENGTH = 4
/** Ab so vielen Zeichen darf eine Lesung der Anfang der anderen sein. */
const MIN_PREFIX_LENGTH = 6

/**
 * Vergleicht zwei Nummern. Bei Bon-Nummern (`prefix`) gilt auch gleich, wenn eine Lesung weitere
 * Ziffern mitnimmt – so gemessen an zwei Fotos desselben Bons (Ziffern hier erfunden: „4711002233“
 * und „4711002233 0012 0007“).
 */
function numberRelation(a: string | null, b: string | null, prefix: boolean): Relation {
  const x = normalizeNumber(a)
  const y = normalizeNumber(b)
  if (!x || !y) return 'unknown'
  if (x === y) return x.length >= MIN_NUMBER_LENGTH ? 'same' : 'unknown'
  const [short, long] = x.length <= y.length ? [x, y] : [y, x]
  if (prefix && long.startsWith(short)) return short.length >= MIN_PREFIX_LENGTH ? 'same' : 'unknown'
  return 'different'
}

/**
 * same = gleiche Minute; close = höchstens 2 min auseinander (kein Widerspruch, aber auch kein
 * Beleg); misread = genau eine Ziffer von HH:MM verschieden (10:41 / 10:47 – eher verlesen als ein
 * zweiter Einkauf); different = Widerspruch.
 */
type TimeRelation = 'same' | 'close' | 'misread' | 'different' | 'unknown'

function timeRelation(a: string | null, b: string | null): TimeRelation {
  const ma = a ? /^(\d{1,2}):(\d{2})/.exec(a) : null
  const mb = b ? /^(\d{1,2}):(\d{2})/.exec(b) : null
  if (!ma || !mb) return 'unknown'
  const da = ma[1]!.padStart(2, '0') + ma[2]!
  const db = mb[1]!.padStart(2, '0') + mb[2]!
  const minutes = (d: string) => Number(d.slice(0, 2)) * 60 + Number(d.slice(2))
  const diff = Math.abs(minutes(da) - minutes(db))
  if (diff === 0) return 'same'
  if (diff <= 2) return 'close'
  const changed = [...da].filter((c, i) => c !== db[i]).length
  return changed === 1 ? 'misread' : 'different'
}

/**
 * same = gleicher Betrag; part = ein Bon ohne gelesene Summe kann ein Teil des anderen sein;
 * different = zwei verschiedene, je mit ihren Zeilen stimmige Summen (Widerspruch); unclear =
 * verschieden, aber mindestens eine Summe passt nicht zu ihren Zeilen (verlesen?).
 * Eine Summe, die nicht zu den eigenen Zeilen passt, kann verlesen sein – dann zählt auch die Summe
 * der Zeilen.
 */
type AmountRelation = 'same' | 'part' | 'different' | 'unclear'

function amountRelation(a: DuplicateFacts, b: DuplicateFacts): AmountRelation {
  const pa = a.printedTotalCents
  const pb = b.printedTotalCents
  if (pa !== null && pb !== null) {
    if (pa === pb || pa === b.lineTotalCents || a.lineTotalCents === pb) return 'same'
    return pa === a.lineTotalCents && pb === b.lineTotalCents ? 'different' : 'unclear'
  }
  if (pa === null && pb === null) return a.lines.length > 0 && a.lineTotalCents === b.lineTotalCents ? 'same' : 'part'
  const [whole, piece] = pa !== null ? [a, b] : [b, a]
  // Alle Zeilen zu sehen, nur die Summe nicht: derselbe Betrag
  if (piece.lineTotalCents === whole.printedTotalCents || piece.lineTotalCents === whole.lineTotalCents) return 'same'
  return 'part'
}

/** Gleicher Händler, auch wenn ein Name den anderen fortsetzt („ALDI“ / „ALDI SÜD“). */
export function sameMerchant(a: string | null, b: string | null): boolean {
  const x = a ? normalizeText(a) : ''
  const y = b ? normalizeText(b) : ''
  if (!x || !y) return false
  return x === y || x.startsWith(y + ' ') || y.startsWith(x + ' ')
}

/** Anzahl der Zeilen, die in beiden Bons in derselben Reihenfolge vorkommen (längste gemeinsame Teilfolge). */
function commonLines(a: Line[], b: Line[]): number {
  let prev = new Array<number>(b.length + 1).fill(0)
  for (let i = 1; i <= a.length; i++) {
    const cur = [0]
    for (let j = 1; j <= b.length; j++) {
      cur[j] = sameLine(a[i - 1]!, b[j - 1]!) ? prev[j - 1]! + 1 : Math.max(prev[j]!, cur[j - 1]!)
    }
    prev = cur
  }
  return prev[b.length]!
}

/** Ab so vielen Zeilen des kleineren Bons zählt der Zeilenvergleich als sicherer Beleg. */
const DUPLICATE_MIN_LINES = 8
/** Ab so vielen Zeilen genügt ein Teilfoto ohne Summe für „möglicherweise“ auch ohne gleichen Händler. */
const PART_MIN_LINES = 6

/**
 * Schließen die Angaben ohne Zeilen schon aus, dass b ein Duplikat von a ist? Zwei je stimmige,
 * verschiedene Summen; zwei verschiedene sichere Daten; Uhrzeiten, die mehr als 2 min und in mehr
 * als einer Ziffer auseinanderliegen; zwei verschiedene TSE-Nummern. (Vorfilter für die Suche.)
 */
export function duplicateExcluded(a: DuplicateFacts, b: DuplicateFacts): boolean {
  if (amountRelation(a, b) === 'different') return true
  if (a.dateSure && b.dateSure && a.date !== b.date) return true
  if (timeRelation(a.time, b.time) === 'different') return true
  return numberRelation(a.tseNumber, b.tseNumber, false) === 'different'
}

/**
 * Ist Bon b ein Duplikat von Bon a (oder umgekehrt)? Falsch-Positive wiegen schwerer als ein
 * „möglicherweise“, das der Nutzer mit einem Tipp klärt.
 *
 * Widersprüche (`duplicateExcluded`) schlagen jede Gemeinsamkeit. Einzelne Lesefehler sind kein
 * Widerspruch: eine Summe, die nicht zu ihren Zeilen passt, eine Uhrzeit mit einer anderen Ziffer,
 * eine fehlende Summe (Teilfoto), ein fehlender Händler.
 *
 * Sicher doppelt: gleiche TSE-Nummer; gleiche Bon-Nummer und passender Betrag; gleicher Betrag, Tag
 * und Minute bei gleichem Händler oder gleichen Zeilen (nicht bei zwei verschiedenen Bon-Nummern);
 * gleicher Betrag und mindestens 90 % der Zeilen des kleineren Bons in derselben Reihenfolge (ab 8
 * Zeilen, nicht bei einer Uhrzeit mit einer anderen Ziffer). Nummern unter 4 Zeichen zählen nicht.
 *
 * Möglicherweise doppelt, nie bei zwei verschiedenen Bon-Nummern (eher ein zweiter Einkauf mit
 * gleichem Inhalt als eine verlesene Nummer): gleicher Betrag bei gleichem Händler oder mindestens
 * der Hälfte gleicher Zeilen; Teilfoto ohne Summe, dessen Zeilen zu 90 % im anderen Bon stehen (ab 6
 * Zeilen, ab 3 bei gleichem Händler); gleiche Bon-Nummer beim gleichen Händler.
 */
export function duplicateMatch(a: DuplicateFacts, b: DuplicateFacts): DuplicateMatch | null {
  if (duplicateExcluded(a, b)) return null
  const amount = amountRelation(a, b)
  const time = timeRelation(a.time, b.time)
  const tse = numberRelation(a.tseNumber, b.tseNumber, false)
  const number = numberRelation(a.receiptNumber, b.receiptNumber, true)
  const merchant = sameMerchant(a.merchant, b.merchant)
  const sameMoment = a.date !== null && a.date === b.date && time === 'same'
  const smaller = Math.min(a.lines.length, b.lines.length)
  const share = smaller > 0 ? commonLines(a.lines, b.lines) / smaller : 0
  const linesAlike = smaller >= 2 && share >= 0.9

  // Sicher doppelt
  if (tse === 'same') return 'sure'
  if (number === 'same' && (amount === 'same' || amount === 'part')) return 'sure'
  if (number !== 'different' && sameMoment && ((amount === 'same' && merchant) || ((amount === 'same' || amount === 'part') && linesAlike))) {
    return 'sure'
  }
  // Eine Uhrzeit mit einer anderen Ziffer ist eher verlesen, kann aber auch ein zweiter Einkauf kurz
  // danach sein: ohne gleiche Nummer höchstens „möglicherweise“.
  if (time !== 'misread' && amount === 'same' && smaller >= DUPLICATE_MIN_LINES && share >= 0.9) return 'sure'

  // Möglicherweise doppelt
  if (number === 'different') return null
  if (amount === 'same' && (merchant || (smaller >= 2 && share >= 0.5))) return 'possible'
  if (amount === 'part' && share >= 0.9 && (smaller >= PART_MIN_LINES || (smaller >= 3 && merchant))) return 'possible'
  if (number === 'same' && merchant) return 'possible'
  return null
}

/**
 * Darf Bon `candidate` das Original von Bon `self` sein? Ein Bon mit gelesener Summe geht einem
 * Teilfoto ohne Summe vor (sonst zählte das Teilfoto und der vollständige Bon nicht); sonst der
 * ältere. Die Reihenfolge ist streng, so entstehen keine Kreise.
 */
export function ranksBefore(
  candidate: { id: number; printedTotalCents: number | null },
  self: { id: number; printedTotalCents: number | null },
): boolean {
  const c = candidate.printedTotalCents === null ? 1 : 0
  const s = self.printedTotalCents === null ? 1 : 0
  return c !== s ? c < s : candidate.id < self.id
}

// ---- Fremdwährung (PLAN.md Abschnitt 6) ---------------------------------------------------

/** ISO-Code einer gelesenen Währung („EUR“, „CZK“); „€“ und „Kč“ werden erkannt. null = unbekannt. */
export function normalizeCurrency(value: string | null | undefined): string | null {
  const v = value?.trim().toUpperCase()
  if (!v) return null
  if (v === '€' || v === 'EURO') return 'EUR'
  if (v === 'KČ' || v === 'KC') return 'CZK'
  return /^[A-Z]{3}$/.test(v) ? v : null
}

/** Belegwährung, solange der Bon nicht in Euro ist und noch kein Euro-Betrag eingetragen wurde; sonst null. */
export function foreignCurrency(currency: string | null, euroCents: number | null): string | null {
  return currency && currency !== 'EUR' && euroCents === null ? currency : null
}

/**
 * Rechnet die Beträge eines Bons anteilig in Euro um. Kurs = euroCents / baseCents; base ist die
 * gedruckte Summe in der Belegwährung (sonst die Summe der Zeilen). Gerundet wird centgenau nach der
 * Methode der größten Reste: Die Euro-Beträge ergeben zusammen die umgerechnete Summe der Zeilen –
 * bei stimmiger Summe also genau `euroCents`. Rabatte (negativ), Pfand und Leergut werden mit
 * demselben Kurs umgerechnet. null, wenn base nicht positiv ist.
 */
export function convertToEuro(values: number[], baseCents: number, euroCents: number): number[] | null {
  if (!(baseCents > 0) || !Number.isInteger(euroCents)) return null
  const raw = values.map((v) => (v * euroCents) / baseCents)
  const target = Math.round((values.reduce((a, b) => a + b, 0) * euroCents) / baseCents)
  const parts = raw.map((r) => Math.floor(r + 1e-9))
  let rest = target - parts.reduce((a, b) => a + b, 0)
  const order = raw.map((r, i) => ({ i, frac: r - parts[i]! })).sort((x, y) => y.frac - x.frac || x.i - y.i)
  for (let k = 0; rest > 0 && order.length > 0; k++, rest--) parts[order[k % order.length]!.i]! += 1
  for (let k = 0; rest < 0 && order.length > 0; k++, rest++) parts[order[order.length - 1 - (k % order.length)]!.i]! -= 1
  return parts
}

// ---- Einordnen: Stimmen der Klassifizierer zusammenführen -------------------------

/** Vorschlag eines Klassifizierers: Kategorie (null = keine) und Sicherheit 0..1 */
export interface Vote {
  categoryId: number | null
  confidence: number
}

/** llm = nur Sprachmodell, decisions = nur Decisions API, both = Sprachmodell mit Decisions als Gegenprobe */
export type ClassifierMode = 'llm' | 'decisions' | 'both'

export interface CategoryDecision {
  /** Vorschlag; null = keiner */
  categoryId: number | null
  confidence: number
  /** true = ohne Rückfrage übernehmen; false = nur Vorschlag, die Position kommt in die Prüfliste */
  auto: boolean
}

/**
 * Entscheidet aus den Stimmen, welche Kategorie gilt (PLAN.md Abschnitt 3):
 * - llm / decisions: automatisch ab `minConfidence`.
 * - both: automatisch, wenn Decisions mindestens `minConfidence` liefert, oder wenn beide dieselbe
 *   Kategorie nennen und das Sprachmodell mindestens `minConfidence` angibt.
 * - „Sonstiges“ wird nie automatisch vergeben, nur vorgeschlagen.
 * Sonst ist der Vorschlag die Kategorie des Sprachmodells (im Test die genauere), ohne sie die
 * von Decisions. Fehlt eine Stimme (Aufruf gescheitert), gilt nur die andere Regel.
 */
export function decideCategory(
  mode: ClassifierMode,
  llm: Vote | null,
  decisions: Vote | null,
  opts: { minConfidence: number; otherCategoryId: number | null },
): CategoryDecision {
  const sure = (v: Vote | null): boolean => v !== null && v.categoryId !== null && v.confidence >= opts.minConfidence
  let pick: Vote | null = null
  if (mode === 'llm') pick = sure(llm) ? llm : null
  else if (mode === 'decisions') pick = sure(decisions) ? decisions : null
  else if (sure(decisions)) pick = decisions
  else if (llm && decisions && sure(llm) && decisions.categoryId === llm.categoryId) pick = llm
  if (pick && pick.categoryId !== opts.otherCategoryId) return { categoryId: pick.categoryId, confidence: pick.confidence, auto: true }
  const has = (v: Vote | null): v is Vote => v !== null && v.categoryId !== null
  const suggestion = pick ?? (mode === 'decisions' ? (has(decisions) ? decisions : null) : has(llm) ? llm : has(decisions) ? decisions : null)
  return suggestion ? { categoryId: suggestion.categoryId, confidence: suggestion.confidence, auto: false } : { categoryId: null, confidence: 0, auto: false }
}

// ---- Gesundheit: sicher oder offen (PLAN.md Abschnitt 15) --------------------------

/** Antwort des Modells zur Gesundheit einer Zeile. */
export interface HealthVote {
  health: Health | null
  /** 0..1; null = keine Angabe (gilt als unsicher) */
  healthConfidence: number | null
}

export interface HealthDecision {
  /** Einstufung, die gilt; null = offen (die Position kommt mit Vorschlag in die Prüfliste) */
  health: Health | null
  /** Vorschlag bei offener Gesundheit; sonst null */
  suggested: Health | null
  confidence: number | null
}

/**
 * Entscheidet, ob die Gesundheit des Modells gilt oder offen bleibt (wie `decideCategory` bei der
 * Kategorie): sicher erst ab `minConfidence`. Ist der Produktname nur vermutet (`guess`, etwa 70 %
 * richtig), ist auch die Gesundheit unsicher. Fehlt die Sicherheit, ebenso. null = das Modell hat nichts
 * geliefert (dann bleibt alles, wie es ist).
 */
export function decideHealth(
  vote: HealthVote | null | undefined,
  opts: { minConfidence: number; nameSource: NameSource | null },
): HealthDecision | null {
  if (!vote?.health) return null
  const confidence = vote.healthConfidence
  const sure = confidence !== null && confidence >= opts.minConfidence && opts.nameSource !== 'guess'
  return sure ? { health: vote.health, suggested: null, confidence } : { health: null, suggested: vote.health, confidence }
}

// ---- Lesen: Status, Nachlesen, Vergleich zweier Lesungen ---------------------------

/**
 * Lesestatus einer Zeile aus den getrennten Angaben für Text und Preis: Ein unsicherer Preis
 * zählt immer; ein eindeutig ergänztes Zeichen im Text (inferred) gilt als sicher.
 */
export function deriveReadStatus(textStatus: TextStatus, priceStatus: PriceStatus): ReadStatus {
  if (priceStatus !== 'ok') return priceStatus
  return textStatus === 'inferred' ? 'ok' : textStatus
}

/** Was nach einer Lesung über den Bon feststeht – Grundlage für Nachlesen und Gewinner. */
export interface ReadingCheck {
  /** true/false: Positionen ergeben die gedruckte Summe bzw. nicht; null: keine Summe gelesen. */
  sumOk: boolean | null
  /** Zeilen mit nicht sicher gelesenem Preis */
  uncertainPrices: number
  /** Zeilen mit Lesestatus ungleich ok */
  uncertainLines: number
  /** Eine Summe müsste zu sehen sein (letztes Foto des Uploads). Mitten in einem langen Bon fehlt sie zu Recht. */
  totalExpected: boolean
  /**
   * Der einzige unsichere Preis steht in einer Randzeile, deren Nachbarfoto noch kommen kann (Regel 2, PLAN.md
   * Abschnitt 22): kein Grund zum Nachlesen. Nicht gesetzt = nein.
   */
  waitsForNeighbor?: boolean
}

export interface CheckInput {
  /** neue, sichtbare Zeilen (was die Überlappung ausblendet, zählt in keiner Summe und gehört nicht dazu) */
  lines: Array<{
    priceCents: number
    readStatus: ReadStatus
    priceStatus: PriceStatus
    /** Randzeile, deren Nachbarfoto noch kommen kann (`judge` im Worker); sonst nicht gesetzt */
    openEdge?: boolean
  }>
  /** Summe der sichtbaren Positionen des Bons auf anderen Fotos */
  previousCents: number
  /** gedruckte Summe, gegen die geprüft wird; null = keine */
  totalCents: number | null
  totalExpected: boolean
}

export function checkReading(input: CheckInput): ReadingCheck {
  const sum = input.previousCents + input.lines.reduce((a, l) => a + l.priceCents, 0)
  const uncertain = input.lines.filter((l) => l.priceStatus !== 'ok')
  return {
    sumOk: input.totalCents === null ? null : sum === input.totalCents,
    uncertainPrices: uncertain.length,
    uncertainLines: input.lines.filter((l) => l.readStatus !== 'ok').length,
    totalExpected: input.totalExpected,
    waitsForNeighbor: uncertain.length === 1 && uncertain[0]!.openEdge === true,
  }
}

/**
 * Auffälligkeiten, bei denen ein zweites Modell dasselbe Foto unabhängig noch einmal liest. Jeder unsichere oder
 * unlesbare Preis löst aus, auch bei stimmiger Summe. Ausnahme ist nur der einzige unsichere Preis eines Fotos in
 * einer Randzeile, deren Nachbarfoto noch kommen kann (`waitsForNeighbor`, PLAN.md Abschnitt 22). Als unsicher
 * markiert bleibt er trotzdem.
 */
export function rereadReasons(check: ReadingCheck): RereadReason[] {
  const reasons: RereadReason[] = []
  if (check.sumOk === false) reasons.push('sum_mismatch')
  if (check.uncertainPrices > 0 && !check.waitsForNeighbor) reasons.push('price_uncertain')
  if (check.sumOk === null && check.totalExpected) reasons.push('total_missing')
  return reasons
}

/**
 * Gewinnt die zweite Lesung? Eine stimmige Summe schlägt alles, danach zählen weniger unsichere
 * Zeilen. Bei Gleichstand gilt die zweite: Die erste war auffällig, die zweite stammt vom
 * genaueren Modell.
 */
export function preferReread(first: ReadingCheck, reread: ReadingCheck): boolean {
  const firstOk = first.sumOk === true
  const rereadOk = reread.sumOk === true
  if (firstOk !== rereadOk) return rereadOk
  return reread.uncertainLines <= first.uncertainLines
}

export interface CompareLine {
  rawText: string
  priceCents: number
}

/** Bon-Texte zweier Lesungen derselben Zeile (Lesefehler und Satzzeichen toleriert, Preis egal). */
function similarText(a: string, b: string): boolean {
  const ka = ruleKey(a)
  const kb = ruleKey(b)
  if (ka === kb) return true
  const longest = Math.max(ka.length, kb.length)
  return longest > 0 && levenshtein(ka, kb) / longest <= 0.4
}

/** Zeilenpaare zweier Lesungen desselben Fotos wie in `compareReadings`: Index der ersten → Index der zweiten. */
function alignReadings(a: CompareLine[], b: CompareLine[]): Map<number, number> {
  const S = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  const score = (i: number, j: number) => (similarText(a[i]!.rawText, b[j]!.rawText) ? (a[i]!.priceCents === b[j]!.priceCents ? 3 : 2) : 0)
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const sc = score(i - 1, j - 1)
      S[i]![j] = Math.max(S[i - 1]![j]!, S[i]![j - 1]!, sc > 0 ? S[i - 1]![j - 1]! + sc : 0)
    }
  }
  const pairs = new Map<number, number>()
  let i = a.length
  let j = b.length
  while (i > 0 && j > 0) {
    const sc = score(i - 1, j - 1)
    if (sc > 0 && S[i]![j] === S[i - 1]![j - 1]! + sc) {
      pairs.set(i - 1, j - 1)
      i--
      j--
    } else if (S[i]![j] === S[i - 1]![j]) i--
    else j--
  }
  return pairs
}

/**
 * Welche Zeile der zweiten Lesung ist die Randzeile `lineNo` der ersten (Nachlesen nachholen, PLAN.md Abschnitt 22)?
 * Zugeordnet wird wie in `compareReadings` über ähnlichen Bon-Text in gleicher Reihenfolge. Passt der angeschnittene
 * Text nicht, genügt die Stelle: Die Zeile ist auch in der zweiten Lesung die erste bzw. letzte, und ihr Nachbar ist
 * zugeordnet. null = nicht gefunden (die zweite Lesung hat die Zeile nicht oder nicht erkennbar).
 */
export function catchUpCounterpart(first: CompareLine[], second: CompareLine[], lineNo: number): number | null {
  const pairs = alignReadings(first, second)
  const direct = pairs.get(lineNo)
  if (direct !== undefined) return direct
  if (first.length < 2 || second.length < 2) return null
  if (lineNo === first.length - 1 && pairs.get(lineNo - 1) === second.length - 2) return second.length - 1
  if (lineNo === 0 && pairs.get(1) === 1) return 0
  return null
}

/**
 * Gilt für die nachgelesene Randzeile der Preis der zweiten Lesung? Wie `preferReread`, nur für diese eine Zeile:
 * Stimmt die Summe des Bons mit genau einem der beiden Preise, gilt er; sonst der sicherer gelesene, bei Gleichstand
 * der zweite (das genauere Modell). `visibleCents` enthält den ersten Preis.
 */
export function catchUpPrefersSecond(
  first: { cents: number; priceStatus: PriceStatus },
  second: { cents: number; priceStatus: PriceStatus },
  sum: { visibleCents: number; printedCents: number | null },
): boolean {
  if (sum.printedCents !== null) {
    const firstOk = sum.visibleCents === sum.printedCents
    const secondOk = sum.visibleCents - first.cents + second.cents === sum.printedCents
    if (firstOk !== secondOk) return secondOk
  }
  const rank = (s: PriceStatus) => (s === 'ok' ? 0 : s === 'uncertain' ? 1 : 2)
  return rank(second.priceStatus) <= rank(first.priceStatus)
}

/**
 * Vergleicht die gültige mit der anderen Lesung desselben Fotos: Zeilen werden in Reihenfolge
 * über ähnlichen Bon-Text zugeordnet. `lineNo` in den Ergebnissen ist der Index der gültigen
 * Lesung; der Aufrufer ersetzt ihn durch die Positions-ID.
 */
export function compareReadings(
  chosen: { lines: CompareLine[]; totalCents: number | null },
  other: { lines: CompareLine[]; totalCents: number | null },
): Array<Omit<ReadingDifference, 'itemId'> & { lineNo: number | null }> {
  const a = chosen.lines
  const b = other.lines
  // Längste gemeinsame Teilfolge; gleicher Preis wiegt etwas mehr, damit Wiederholungen richtig paaren.
  const S = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  const score = (i: number, j: number) => (similarText(a[i]!.rawText, b[j]!.rawText) ? (a[i]!.priceCents === b[j]!.priceCents ? 3 : 2) : 0)
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const sc = score(i - 1, j - 1)
      S[i]![j] = Math.max(S[i - 1]![j]!, S[i]![j - 1]!, sc > 0 ? S[i - 1]![j - 1]! + sc : 0)
    }
  }
  const out: Array<Omit<ReadingDifference, 'itemId'> & { lineNo: number | null }> = []
  let i = a.length
  let j = b.length
  while (i > 0 || j > 0) {
    const sc = i > 0 && j > 0 ? score(i - 1, j - 1) : 0
    if (sc > 0 && S[i]![j] === S[i - 1]![j - 1]! + sc) {
      const x = a[i - 1]!
      const y = b[j - 1]!
      if (x.priceCents !== y.priceCents) {
        out.push({ kind: 'price', lineNo: i - 1, rawText: x.rawText, cents: x.priceCents, otherCents: y.priceCents })
      }
      i--
      j--
    } else if (i > 0 && (j === 0 || S[i]![j] === S[i - 1]![j])) {
      const x = a[i - 1]!
      out.push({ kind: 'extra', lineNo: i - 1, rawText: x.rawText, cents: x.priceCents, otherCents: null })
      i--
    } else {
      const y = b[j - 1]!
      out.push({ kind: 'missing', lineNo: null, rawText: y.rawText, cents: null, otherCents: y.priceCents })
      j--
    }
  }
  out.reverse()
  if (chosen.totalCents !== other.totalCents) {
    out.push({ kind: 'total', lineNo: null, rawText: null, cents: chosen.totalCents, otherCents: other.totalCents })
  }
  return out
}
