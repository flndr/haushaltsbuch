// Auswertung gespeicherter Leseläufe gegen die Referenzdaten (scripts/eval-extraction.ts).
// Reine Logik ohne Datenbank und ohne Modell, getestet in eval-score.test.ts.
// Das Format der Referenzdaten beschreibt docs/BEWERTUNG.md. Preise und Kosten eines Aufrufs
// stehen in server/pricing.ts (dieselbe Tabelle nutzt die Kostenerfassung der App).
import { cost, type Usage } from './pricing.ts'

// ---- Text-Hilfen ----------------------------------------------------------

/** Kleinbuchstaben, Umlaute vereinheitlicht (ä/ae → a usw.). So werden auch die Muster der Referenz verglichen. */
export function norm(s: string): string {
  return s
    .normalize('NFC')
    .toLowerCase()
    .replace(/ä|ae/g, 'a')
    .replace(/ö|oe/g, 'o')
    .replace(/ü|ue/g, 'u')
    .replace(/ß/g, 'ss')
    .replace(/[éè]/g, 'e')
}

/**
 * Nur Buchstaben und Ziffern, ohne führende Artikelnummer und ohne Mengen-Präfix wie "5x 0,95".
 * "?" und "▯" (fehlendes Zeichen) bleiben als "§" erhalten.
 */
function key(s: string): string {
  return s
    .normalize('NFC')
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[éè]/g, 'e')
    .replace(/^\s*\d{5,}\s+/, '')
    .replace(/^\s*\d+\s*x\s*\d+,\S*\s+/, '')
    .replace(/[?▯]/g, '§')
    .replace(/[^a-z0-9§]/g, '')
}

/** Gleich bis auf Platzhalter: "§" steht für 0–2 beliebige Zeichen. */
function keyEq(a: string, b: string): boolean {
  if (a === b) return true
  const wild = (k: string, other: string) =>
    k.includes('§') &&
    new RegExp('^' + k.split('§').map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.{0,2}') + '$').test(
      other.replace(/§/g, ''),
    )
  return wild(a, b) || wild(b, a)
}

function levenshtein(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    prev = cur
  }
  return prev[b.length]!
}

function similar(a: string, b: string, tolerance = 0.2): boolean {
  const ka = key(a).replace(/§/g, '')
  const kb = key(b).replace(/§/g, '')
  if (!ka || !kb) return false
  return levenshtein(ka, kb) / Math.max(ka.length, kb.length) <= tolerance
}

const matches = (s: string, patterns: string[] = []) => patterns.some((p) => new RegExp(norm(p)).test(norm(s)))

// ---- Referenz und Läufe ---------------------------------------------------

export type TruthKind = 'item' | 'discount' | 'deposit' | 'deposit_return'
/** voll = gedruckter Text ist verständlich; klar = eindeutig auflösbar; mittel = plausibel; unklar = nicht auflösbar */
export type Certainty = 'voll' | 'klar' | 'mittel' | 'unklar'

export interface TruthLine {
  /** Bon-Text wie gedruckt; "▯" für ein nicht gedrucktes Zeichen. */
  printed: string
  printedAlt?: string[]
  priceCents: number
  kind: TruthKind
  /** richtiger Name (nur bei Artikeln) */
  name?: string
  certainty?: Certainty
  /** Muster für einen richtig aufgelösten Namen */
  accept?: string[]
  /** Muster für einen ehrlichen, neutralen Namen */
  ok?: string[]
  /** Muster für die Korrektur eines Druckfehlers */
  fix?: string[]
  category?: string[]
  /** zulässige Gesundheit (erste = beste): preferred | not_preferred | ignored (PLAN.md Abschnitt 15) */
  health?: string[]
  /** gleiches Produkt wie andere Zeilen mit demselben Wert (Einheitlichkeit der Produktart) */
  productGroup?: string
}

export interface TruthReceipt {
  key: string
  /** Dateiname in <EVAL_DIR>/fotos/ */
  foto: string
  /** Muster für den Händlernamen */
  merchant: string[]
  date: string | null
  total: number
  lines: TruthLine[]
}

export interface ModelLine {
  kind?: string
  rawText: string
  name: string
  nameSource?: string
  quantity?: number | null
  price: number
  readStatus?: string
  textStatus?: string
  priceStatus?: string
  belongsTo?: number | null
  note?: string | null
}

export interface ModelOutput {
  merchant: string | null
  date: string | null
  dateStatus?: string
  total: number | null
  lines: ModelLine[]
}

export interface RunCall {
  role: 'first' | 'reread'
  model: string
  ms: number
  usage: Usage | null
}

/** Eine gespeicherte Lesung eines Fotos (runs/<variante>/r<n>/<schlüssel>.json). */
export interface RunFile {
  variant: string
  run: number
  key: string
  /** Modell des gültigen Ergebnisses */
  model: string
  ms: number
  output: ModelOutput
  /** Neues Format: alle Modellaufrufe. Fehlt bei Läufen der Prototypen. */
  calls?: RunCall[]
  reread?: { reasons: string[]; winner: 'first' | 'reread'; error?: string | null } | null
  /** Prototypen: Messwerte des einzigen Aufrufs */
  usage?: Usage
  firstPass?: { model: string; ms: number; usage: Usage }
}

export function runCalls(r: RunFile): RunCall[] {
  if (r.calls) return r.calls
  const calls: RunCall[] = []
  if (r.firstPass) calls.push({ role: 'first', model: r.firstPass.model, ms: r.firstPass.ms, usage: r.firstPass.usage })
  calls.push({ role: r.firstPass ? 'reread' : 'first', model: r.model, ms: r.ms, usage: r.usage ?? null })
  return calls
}

// ---- Namen und Bon-Text ----------------------------------------------------

/**
 * R = richtig aufgelöst, O = ehrlich (Bon-Text oder neutraler Name), V = Bon-Text gelassen,
 * obwohl eindeutig auflösbar (Kürzel verpasst), F = falsch, geraten oder erfunden.
 */
export type NameClass = 'R' | 'O' | 'V' | 'F'

export function classifyName(name: string, modelRaw: string, t: TruthLine): NameClass {
  if (matches(name, t.accept)) return 'R'
  const printed = [t.printed.replace(/▯/g, ''), ...(t.printedAlt ?? [])]
  const raw = printed.some((p) => similar(name, p)) || similar(name, modelRaw, 0.1)
  if (raw) return t.certainty === 'klar' ? 'V' : 'O'
  if (matches(name, t.ok)) return 'O'
  return 'F'
}

/** Bon-Text genau gelesen (fehlende Zeichen als Platzhalter erlaubt). */
export function rawTextOk(modelRaw: string, t: TruthLine): boolean {
  const k = key(modelRaw)
  return [t.printed, ...(t.printedAlt ?? [])].some((p) => keyEq(key(p), k))
}

/** Nachsichtig: Der Bon-Text darf Teile weglassen (z. B. Packungsgröße), aber kein Zeichen falsch lesen. */
export function rawTextNoMisread(modelRaw: string, t: TruthLine): boolean {
  const k = key(modelRaw).replace(/§/g, '')
  return [t.printed, ...(t.printedAlt ?? [])].some((p) => {
    const pk = key(p).replace(/§/g, '')
    if (k.length < pk.length * 0.5) return false
    let i = 0
    for (const c of pk) if (c === k[i]) i++
    return i === k.length
  })
}

/**
 * Ordnet die gelesenen Zeilen den Referenzzeilen zu, nur in Reihenfolge (gleicher Preis zählt am
 * meisten, ähnlicher Text hilft). Paare [Index gelesen, Index Referenz]; null = keine Entsprechung.
 */
export function alignLines(model: ModelLine[], truth: TruthLine[]): Array<[number | null, number | null]> {
  const n = model.length
  const m = truth.length
  const score = (i: number, j: number) => {
    const a = model[i]!
    const b = truth[j]!
    const priceEq = Math.round(a.price * 100) === b.priceCents
    const textSim = similar(a.rawText, b.printed.replace(/▯/g, ''), 0.4)
    return priceEq ? 2 + (textSim ? 1 : 0) : textSim ? 1 : -5
  }
  const S = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      S[i]![j] = Math.max(S[i - 1]![j]!, S[i]![j - 1]!, S[i - 1]![j - 1]! + score(i - 1, j - 1))
    }
  }
  const pairs: Array<[number | null, number | null]> = []
  let i = n
  let j = m
  while (i > 0 && j > 0) {
    const sc = score(i - 1, j - 1)
    if (sc > 0 && S[i]![j] === S[i - 1]![j - 1]! + sc) {
      pairs.push([i - 1, j - 1])
      i--
      j--
    } else if (S[i]![j] === S[i - 1]![j]) {
      pairs.push([i - 1, null])
      i--
    } else {
      pairs.push([null, j - 1])
      j--
    }
  }
  while (i > 0) pairs.push([--i, null])
  while (j > 0) pairs.push([null, --j])
  return pairs.reverse()
}

/**
 * Ältere Referenzen kennen `deposit_return` noch nicht und führen Leergut und eingelöste Pfandbons
 * als `deposit` mit negativem Preis; das gilt deshalb auch als `deposit_return`.
 */
export function kindMatches(modelKind: string, t: TruthLine): boolean {
  if (modelKind === t.kind) return true
  return t.kind === 'deposit' && t.priceCents < 0 && modelKind === 'deposit_return'
}

// ---- Bewertung eines Bons ----------------------------------------------------

export type DateResult = 'richtig' | 'markiert' | 'falsch' | 'erfunden' | 'fehlt'

export interface ReceiptScore {
  key: string
  /** alle Preise in Anzahl und Reihenfolge exakt */
  pricesExact: boolean
  /** gelesene minus erwartete Zeilen */
  lineDiff: number
  /** gelesene Summe = Referenzsumme */
  totalOk: boolean
  /** Zeilen ergeben die gelesene Summe */
  sumOk: boolean
  merchantOk: boolean
  date: DateResult
  names: Record<NameClass, number>
  /** falsche Namen ohne Kennzeichnung als Vermutung (nameSource weder guess noch unknown) */
  wrongUnflagged: number
  /** Druckfehler korrigiert: gelöst / vorhanden */
  fixes: { done: number; total: number }
  rawOk: number
  rawTotal: number
  /** Bon-Text mit falsch gelesenem Zeichen */
  rawMisread: number
  /** als unsicher oder unlesbar markierte Zeilen */
  flags: number
  /** davon unnötig: Preis und Bon-Text stimmten, Name war nicht falsch */
  flagsUseless: number
  /** falscher Preis ohne Markierung */
  silentErrors: number
  kindOk: number
  kindTotal: number
  ms: number
  cost: number
  calls: number
  reread: boolean
  rereadWon: boolean
  details: string[]
}

const zeroNames = (): Record<NameClass, number> => ({ R: 0, O: 0, V: 0, F: 0 })

export function scoreReceipt(t: TruthReceipt, r: RunFile): ReceiptScore {
  const o = r.output
  const lines = o.lines ?? []
  const calls = runCalls(r)
  const s: ReceiptScore = {
    key: t.key,
    pricesExact: false,
    lineDiff: lines.length - t.lines.length,
    totalOk: false,
    sumOk: false,
    merchantOk: false,
    date: 'falsch',
    names: zeroNames(),
    wrongUnflagged: 0,
    fixes: { done: 0, total: 0 },
    rawOk: 0,
    rawTotal: 0,
    rawMisread: 0,
    flags: 0,
    flagsUseless: 0,
    silentErrors: 0,
    kindOk: 0,
    kindTotal: 0,
    ms: calls.reduce((a, c) => a + c.ms, 0),
    cost: calls.reduce((a, c) => a + cost(c.model, c.usage), 0),
    calls: calls.length,
    reread: calls.some((c) => c.role === 'reread'),
    rereadWon: r.reread?.winner === 'reread',
    details: [],
  }
  const cents = lines.map((l) => Math.round(l.price * 100))
  s.pricesExact = cents.length === t.lines.length && cents.every((c, i) => c === t.lines[i]!.priceCents)
  s.totalOk = o.total !== null && Math.round(o.total * 100) === t.total
  s.sumOk = o.total !== null && cents.reduce((a, b) => a + b, 0) === Math.round(o.total * 100)
  s.merchantOk = !!o.merchant && matches(o.merchant, t.merchant)
  if (!s.merchantOk) s.details.push(`Händler: ${o.merchant}`)
  if (!s.totalOk) s.details.push(`Summe: ${o.total} statt ${t.total / 100}`)
  if (t.date === null) s.date = o.date === null ? 'richtig' : 'erfunden'
  else if (o.date === t.date) s.date = 'richtig'
  else if (o.date === null) s.date = 'fehlt'
  else s.date = o.dateStatus === 'uncertain' ? 'markiert' : 'falsch'
  if (s.date !== 'richtig') s.details.push(`Datum ${s.date}: ${o.date} (${o.dateStatus ?? '-'}), erwartet ${t.date}`)

  for (const [mi, ti] of alignLines(lines, t.lines)) {
    if (mi === null) {
      const tl = t.lines[ti!]!
      s.details.push(`FEHLT: ${tl.printed} ${tl.priceCents / 100}`)
      continue
    }
    const ml = lines[mi]!
    if (ti === null) {
      s.details.push(`ZUSATZ: ${ml.rawText} ${ml.price}`)
      continue
    }
    const tl = t.lines[ti]!
    const priceOk = Math.round(ml.price * 100) === tl.priceCents
    const rOk = rawTextOk(ml.rawText, tl)
    const noMisread = rawTextNoMisread(ml.rawText, tl)
    s.rawTotal++
    if (rOk) s.rawOk++
    if (!noMisread) s.rawMisread++
    if (!rOk) s.details.push(`Bon-Text${noMisread ? ' (gekürzt)' : ' LESEFEHLER'}: "${ml.rawText}" statt "${tl.printed}"`)
    if (ml.kind) {
      s.kindTotal++
      if (kindMatches(ml.kind, tl)) s.kindOk++
      else s.details.push(`Zeilenart: ${ml.kind} statt ${tl.kind} bei "${tl.printed}"`)
    }
    const flagged = [ml.readStatus, ml.textStatus, ml.priceStatus].some((x) => x === 'uncertain' || x === 'unreadable')
    let nameClass: NameClass | null = null
    if (tl.kind === 'item') {
      nameClass = classifyName(ml.name, ml.rawText, tl)
      s.names[nameClass]++
      if (nameClass === 'F' && ml.nameSource !== 'guess' && ml.nameSource !== 'unknown') s.wrongUnflagged++
      if (tl.fix) {
        s.fixes.total++
        if (matches(ml.name, tl.fix)) s.fixes.done++
      }
      if (nameClass === 'F' || nameClass === 'V') {
        s.details.push(`Name ${nameClass} [${tl.certainty}]: "${ml.name}" (${ml.nameSource ?? '-'}) | Bon "${tl.printed}" | soll "${tl.name}"`)
      }
    }
    if (flagged) {
      s.flags++
      if (priceOk && rOk && nameClass !== 'F') s.flagsUseless++
    } else if (!priceOk) s.silentErrors++
    if (!priceOk) s.details.push(`PREIS: "${ml.rawText}" ${ml.price} statt ${tl.priceCents / 100}`)
  }
  return s
}

// ---- Zusammenfassung ----------------------------------------------------------

export interface Aggregate {
  receipts: number
  pricesExact: number
  totalOk: number
  sumOk: number
  merchantOk: number
  dateOk: number
  dateMarked: number
  /** still falsch, erfunden oder fehlend */
  dateBad: number
  lineCountOk: number
  names: Record<NameClass, number>
  wrongUnflagged: number
  fixes: { done: number; total: number }
  rawOk: number
  rawTotal: number
  rawMisread: number
  flags: number
  flagsUseless: number
  silentErrors: number
  kindOk: number
  kindTotal: number
  rereads: number
  rereadWins: number
  calls: number
  msAvg: number
  msMax: number
  costTotal: number
  costPerReceipt: number
}

export function aggregate(scores: ReceiptScore[]): Aggregate {
  const n = scores.length
  const sum = (f: (s: ReceiptScore) => number) => scores.reduce((a, s) => a + f(s), 0)
  const count = (f: (s: ReceiptScore) => boolean) => scores.filter(f).length
  const names = zeroNames()
  for (const s of scores) for (const k of Object.keys(names) as NameClass[]) names[k] += s.names[k]
  const costTotal = sum((s) => s.cost)
  return {
    receipts: n,
    pricesExact: count((s) => s.pricesExact),
    totalOk: count((s) => s.totalOk),
    sumOk: count((s) => s.sumOk),
    merchantOk: count((s) => s.merchantOk),
    dateOk: count((s) => s.date === 'richtig'),
    dateMarked: count((s) => s.date === 'markiert'),
    dateBad: count((s) => s.date === 'falsch' || s.date === 'erfunden' || s.date === 'fehlt'),
    lineCountOk: count((s) => s.lineDiff === 0),
    names,
    wrongUnflagged: sum((s) => s.wrongUnflagged),
    fixes: { done: sum((s) => s.fixes.done), total: sum((s) => s.fixes.total) },
    rawOk: sum((s) => s.rawOk),
    rawTotal: sum((s) => s.rawTotal),
    rawMisread: sum((s) => s.rawMisread),
    flags: sum((s) => s.flags),
    flagsUseless: sum((s) => s.flagsUseless),
    silentErrors: sum((s) => s.silentErrors),
    kindOk: sum((s) => s.kindOk),
    kindTotal: sum((s) => s.kindTotal),
    rereads: count((s) => s.reread),
    rereadWins: count((s) => s.rereadWon),
    calls: sum((s) => s.calls),
    msAvg: n ? sum((s) => s.ms) / n : 0,
    msMax: n ? Math.max(...scores.map((s) => s.ms)) : 0,
    costTotal,
    costPerReceipt: n ? costTotal / n : 0,
  }
}
