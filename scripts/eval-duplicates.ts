// Bewertungswerkzeug für doppelt fotografierte Bons (PLAN.md Abschnitt 5, docs/BEWERTUNG.md).
// Die Testdaten liegen außerhalb des Repositorys in EVAL_DIR/duplikate/ (Standard data/eval/duplikate/).
//
//   bun scripts/eval-duplicates.ts photos                   Varianten aus varianten.json mit sharp erzeugen
//   bun scripts/eval-duplicates.ts read --max-calls <n>     Varianten einmal lesen (gpt-6.1-terra, low)
//   bun scripts/eval-duplicates.ts score [--details]        Duplikaterkennung auf den gespeicherten Lesungen
//
// "read" überspringt vorhandene Lesungen und liest jede Variante genau einmal, ohne Nachlesen; "score"
// ruft kein Modell auf. Die Originale werden nicht neu gelesen: Ihre Lesungen kommen aus
// runs/terra-nachlesen/r*/<key>.json. Der API-Key kommt aus der Umgebung (.env) und wird nie ausgegeben.
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { extractionLines, extractReceipt, type Extraction } from '../server/ai.ts'
import { config } from '../server/config.ts'
import type { RunCall } from '../server/eval-score.ts'
import { cost } from '../server/pricing.ts'
import { normalizePhoto } from '../server/image.ts'
import {
  belongsToPrevious,
  duplicateMatch,
  eurosToCents,
  findOverlap,
  resolveReceiptDate,
  type DuplicateFacts,
} from '../server/logic.ts'
import { evalDir, fail, intFlag, parseArgs, usd } from './eval-common.ts'

const dupDir = path.join(evalDir, 'duplikate')
const photoDir = path.join(dupDir, 'fotos')
const readingDir = path.join(dupDir, 'lesungen')
const READ_MODEL = 'gpt-6.1-terra'

interface Ops {
  /** Anteil, der an jeder Seite abgeschnitten wird */
  crop?: { top: number; bottom: number; left: number; right: number }
  rotate?: number
  scale?: number
  brightness?: number
  blur?: number
  quality?: number
}

interface VariantDef {
  name: string
  /** Schlüssel in `originals` */
  of: string
  what: string
  /** fehlt bei einem echten zweiten Foto, das schon unter duplikate/fotos/<name>.jpg liegt */
  ops?: Ops
}

export interface Definitions {
  originals: Record<string, { key: string; foto: string }>
  /** weitere Bons (Schlüssel in runs/terra-nachlesen) nur für die Prüfung auf Falsch-Positive */
  others?: string[]
  variants: VariantDef[]
}

export function loadDefinitions(): Definitions {
  const file = path.join(dupDir, 'varianten.json')
  if (!fs.existsSync(file)) fail(`Definitionen fehlen: ${file}`)
  return JSON.parse(fs.readFileSync(file, 'utf8')) as Definitions
}

// ---- photos ---------------------------------------------------------------------------------

async function makeVariant(source: Buffer, ops: Ops): Promise<Buffer> {
  // EXIF-Ausrichtung zuerst, damit Ausschnitt und Drehung sich auf das sichtbare Bild beziehen.
  let img = sharp(await sharp(source).rotate().toBuffer())
  if (ops.crop) {
    const { width, height } = await img.metadata()
    const left = Math.round(width * ops.crop.left)
    const top = Math.round(height * ops.crop.top)
    const w = Math.round(width * (1 - ops.crop.left - ops.crop.right))
    const h = Math.round(height * (1 - ops.crop.top - ops.crop.bottom))
    img = sharp(await img.extract({ left, top, width: w, height: h }).toBuffer())
  }
  // Holzton des Tisches als Hintergrund der Ecken
  if (ops.rotate) img = sharp(await img.rotate(ops.rotate, { background: { r: 150, g: 105, b: 60 } }).toBuffer())
  if (ops.scale) {
    const m = await img.metadata()
    img = sharp(await img.resize({ width: Math.round(m.width! * ops.scale) }).toBuffer())
  }
  if (ops.brightness) img = img.modulate({ brightness: ops.brightness })
  if (ops.blur) img = img.blur(ops.blur)
  return img.jpeg({ quality: ops.quality ?? 85 }).toBuffer()
}

async function photosCommand(): Promise<void> {
  const defs = loadDefinitions()
  fs.mkdirSync(photoDir, { recursive: true })
  for (const v of defs.variants) {
    const original = defs.originals[v.of] ?? fail(`Unbekanntes Original "${v.of}" bei ${v.name}`)
    if (!v.ops) {
      console.log(`${v.name}: eigenes Foto, wird nicht erzeugt`)
      continue
    }
    const out = await makeVariant(fs.readFileSync(path.join(evalDir, 'fotos', original.foto)), v.ops)
    fs.writeFileSync(path.join(photoDir, `${v.name}.jpg`), out)
    const m = await sharp(out).metadata()
    console.log(`${v.name}: ${m.width} × ${m.height}, ${Math.round(out.length / 1024)} KB – ${v.what}`)
  }
}

// ---- read -----------------------------------------------------------------------------------

interface ReadingFile {
  name: string
  of: string
  what: string
  createdAt: string
  model: string
  ms: number
  calls: RunCall[]
  output: Extraction
}

async function readCommand(args: ReturnType<typeof parseArgs>): Promise<void> {
  const maxCalls = intFlag(args, 'max-calls') ?? fail('Bitte --max-calls angeben: höchstens so viele Modellaufrufe')
  if (!config.ai.apiKey) fail('OPENAI_API_KEY fehlt (Bun lädt die .env aus dem aktuellen Verzeichnis)')
  const defs = loadDefinitions()
  fs.mkdirSync(readingDir, { recursive: true })
  let callsLeft = maxCalls
  let spent = 0
  for (const v of defs.variants) {
    const target = path.join(readingDir, `${v.name}.json`)
    if (fs.existsSync(target) || fs.existsSync(target.replace(/\.json$/, '.error.txt'))) {
      console.log(`${v.name}: schon gelesen`)
      continue
    }
    if (callsLeft < 1) {
      console.log(`${v.name}: übersprungen, --max-calls erreicht`)
      continue
    }
    callsLeft--
    // Wie in der App: dieselbe Bildaufbereitung, ein Aufruf mit dem Lesemodell, kein Nachlesen.
    const image = await normalizePhoto(fs.readFileSync(path.join(photoDir, `${v.name}.jpg`)))
    try {
      const r = await extractReceipt(image, `${v.name}.jpg`, { provider: 'openai', apiKey: config.ai.apiKey, model: READ_MODEL, reasoning: 'low' })
      const calls: RunCall[] = [{ role: 'first', model: r.model, ms: r.ms, usage: r.usage }]
      const file: ReadingFile = { name: v.name, of: v.of, what: v.what, createdAt: new Date().toISOString(), model: r.model, ms: r.ms, calls, output: r.extraction }
      fs.writeFileSync(target, JSON.stringify(file, null, 1))
      const c = cost(r.model, r.usage)
      spent += c
      const e = r.extraction
      console.log(
        `${v.name}: ${(r.ms / 1000).toFixed(1)} s, $${usd(c)}, ${e.lines.length} Zeilen, Summe ${e.total ?? '–'}, Datum ${e.dateText ?? '–'}, Uhrzeit ${e.time ?? '–'}`,
      )
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.log(`${v.name}: FEHLER ${message.slice(0, 300)}`)
      fs.writeFileSync(target.replace(/\.json$/, '.error.txt'), message)
    }
  }
  console.log(`\nKosten dieses Aufrufs: $${usd(spent)}`)
}

// ---- score ----------------------------------------------------------------------------------

/** Eine gespeicherte Lesung, wie sie die App als Bon speichern würde. */
export interface Sample {
  id: string
  /** gleiches `group` = derselbe Kassenzettel */
  group: string
  extraction: Extraction
}

/** Aufnahmetag für die Plausibilität des Datums (alle Testfotos entstanden bis zu diesem Tag). */
const CAPTURE_DAY = '2026-11-28'

export function loadSamples(defs: Definitions): Sample[] {
  const samples: Sample[] = []
  const runRoot = path.join(evalDir, 'runs', 'terra-nachlesen')
  const addRuns = (group: string, key: string) => {
    for (const run of ['r1', 'r2']) {
      const file = path.join(runRoot, run, `${key}.json`)
      if (fs.existsSync(file)) samples.push({ id: `${group}-original-${run}`, group, extraction: JSON.parse(fs.readFileSync(file, 'utf8')).output })
    }
  }
  for (const [group, o] of Object.entries(defs.originals)) addRuns(group, o.key)
  for (const key of defs.others ?? []) addRuns(key, key)
  for (const v of defs.variants) {
    const file = path.join(readingDir, `${v.name}.json`)
    if (!fs.existsSync(file)) continue
    const r = JSON.parse(fs.readFileSync(file, 'utf8')) as ReadingFile
    if (r.output.isReceipt && r.output.lines.length > 0) samples.push({ id: v.name, group: v.of, extraction: r.output })
  }
  return samples
}

/** Datum, wie es die App aus der Lesung entscheidet (`resolveReceiptDate`). */
export function dateOf(e: Extraction): { date: string; sure: boolean } {
  const d = resolveReceiptDate({ dateText: e.dateText, modelDate: e.date, modelStatus: e.dateStatus, capture: { day: CAPTURE_DAY, source: 'photo' } })
  return { date: d.date, sure: d.issue === null && d.source === 'printed' }
}

/** Was die App aus einer Lesung als Bon speichert (`refreshReceiptMeta`, `refreshReceiptDate`, checks.ts). */
function factsOf(e: Extraction): DuplicateFacts {
  const lines = extractionLines(e)
  const d = dateOf(e)
  return {
    merchant: e.merchant,
    date: d.date,
    dateSure: d.sure,
    time: e.time,
    printedTotalCents: e.hasTotal && e.total !== null ? eurosToCents(e.total) : null,
    lineTotalCents: lines.reduce((s, l) => s + l.priceCents, 0),
    receiptNumber: e.receiptNumber,
    tseNumber: e.tseTransactionNumber,
    lines,
  }
}

/** Die geprüfte Logik; das Werkzeug kann so auch einen älteren Stand vergleichen. */
export interface Logic {
  match: (a: Extraction, b: Extraction) => Outcome
  /** Hängt der Worker b (im selben Upload direkt nach a) an den Bon von a an? */
  belongs: (a: Extraction, b: Extraction) => boolean
}

export type Outcome = 'sure' | 'possible' | 'none'

export const currentLogic: Logic = {
  match: (a, b) => duplicateMatch(factsOf(a), factsOf(b)) ?? 'none',
  belongs: (a, b) => {
    // wie im Worker: Überlappung mit dem vorherigen Foto, Artikelzeilen des vorherigen Fotos
    const prev = extractionLines(a)
    return belongsToPrevious(
      { hint: 'auto', hasHeader: b.hasHeader },
      {
        hasTotal: a.hasTotal && a.total !== null,
        overlapLines: findOverlap(prev, extractionLines(b)).matchedItems,
        prevItems: prev.filter((l) => l.kind === 'item').length,
      },
    )
  },
}

export interface Case {
  section: 'uploads' | 'upload' | 'errors' | 'different' | 'sameday'
  name: string
  a: Extraction
  b: Extraction
  /** Gesamtbetrag des Kassenzettels (nur `upload`) */
  totalCents?: number
}

/**
 * Ergebnis eines Falls: bei verschiedenen Uploads und Lesefehlern sure/possible/none; im selben Upload
 * zusätzlich „angehängt“ mit dem Betrag, um den der Bon danach von der echten Summe abweicht.
 */
export function evaluate(c: Case, logic: Logic): string {
  if (c.section === 'upload') {
    if (logic.belongs(c.a, c.b)) {
      const la = extractionLines(c.a)
      const lb = extractionLines(c.b)
      const overlap = findOverlap(la, lb)
      const sum = la.reduce((s, l) => s + l.priceCents, 0) - (overlap.dropPrevLast ? la.at(-1)!.priceCents : 0) + lb.slice(overlap.skipNext).reduce((s, l) => s + l.priceCents, 0)
      const off = sum - c.totalCents!
      return off === 0 ? 'angehängt, Summe stimmt' : `angehängt, ${(off / 100).toFixed(2)} € daneben`
    }
  }
  return logic.match(c.a, c.b)
}

/** Künstliche Lesefehler in einer gespeicherten Lesung (die echten Varianten zeigten keine). */
function readingErrors(e: Extraction): Array<[string, Extraction]> {
  const out: Array<[string, Extraction]> = []
  const digit = (s: string, i: number) => s.slice(0, i) + String((Number(s[i]) + 5) % 10) + s.slice(i + 1)
  if (e.time) out.push(['Uhrzeit: eine Ziffer verlesen', { ...e, time: digit(e.time, 4) }])
  if (e.total !== null) {
    const total = eurosToCents(e.total)
    out.push(['Summe: eine Ziffer verlesen', { ...e, total: (total + (total % 1000 >= 500 ? -500 : 500)) / 100 }])
    const i = e.lines.findIndex((l) => l.kind === 'item' && l.price >= 1)
    if (i >= 0) {
      const lines = e.lines.map((l, k) => (k === i ? { ...l, price: l.price + (l.price % 10 >= 5 ? -5 : 5) } : l))
      out.push(['ein Preis verlesen', { ...e, lines }])
    }
  }
  if (e.dateStatus === 'ok') out.push(['Datum unsicher statt sicher', { ...e, dateStatus: 'uncertain' }])
  if (e.receiptNumber) {
    out.push(['Bon-Nummer nur auf einem Foto', { ...e, receiptNumber: null }])
    out.push(['Bon-Nummer mit weiteren Ziffern', { ...e, receiptNumber: `${e.receiptNumber} 0012 0007` }])
  }
  out.push(['Händler anders gelesen', { ...e, merchant: 'Filiale Nord' }])
  out.push(['Händler fehlt (Kopf abgeschnitten)', { ...e, merchant: null, hasHeader: false }])
  if (e.time) out.push(['Uhrzeit verlesen und Händler anders', { ...e, time: digit(e.time, 4), merchant: 'Filiale Nord' }])
  return out
}

/** Zweiter, echter Einkauf mit gleichem Inhalt: später am Tag, andere oder keine Bon-Nummer. */
function laterPurchase(e: Extraction, minutes: number, keepNumber: boolean): Extraction | null {
  const m = e.time ? /^(\d{1,2}):(\d{2})/.exec(e.time) : null
  if (!m) return null
  const t = Number(m[1]) * 60 + Number(m[2]) + minutes
  if (t >= 24 * 60 || (keepNumber && !e.receiptNumber)) return null
  const time = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
  const nr = e.receiptNumber && /\d$/.test(e.receiptNumber) ? e.receiptNumber.replace(/\d+$/, (d) => String(Number(d) + 1).padStart(d.length, '0')) : null
  return { ...e, time, receiptNumber: keepNumber ? nr : null, tseTransactionNumber: null }
}

export function buildCases(defs: Definitions, samples: Sample[]): Case[] {
  const cases: Case[] = []
  const groups = Object.keys(defs.originals)
  for (const g of groups) {
    const s = samples.filter((x) => x.group === g)
    const original = s.find((x) => x.id.endsWith('-original-r1'))
    // Derselbe Bon, verschiedene Uploads: alle Paare
    for (let i = 0; i < s.length; i++) {
      for (let j = i + 1; j < s.length; j++) cases.push({ section: 'uploads', name: `${s[i]!.id} / ${s[j]!.id}`, a: s[i]!.extraction, b: s[j]!.extraction })
    }
    if (!original || original.extraction.total === null) continue
    const totalCents = eurosToCents(original.extraction.total)
    // Derselbe Bon im selben Upload: Original und Variante in beiden Reihenfolgen
    for (const v of s.filter((x) => !x.id.includes('-original-'))) {
      cases.push({ section: 'upload', name: `${original.id} → ${v.id}`, a: original.extraction, b: v.extraction, totalCents })
      cases.push({ section: 'upload', name: `${v.id} → ${original.id}`, a: v.extraction, b: original.extraction, totalCents })
    }
    // Lesefehler, eingesetzt in die zweite Lesung desselben Fotos
    const second = s.find((x) => x.id.endsWith('-original-r2'))
    if (second) {
      for (const [what, changed] of readingErrors(second.extraction)) cases.push({ section: 'errors', name: `${g}: ${what}`, a: original.extraction, b: changed })
    }
  }
  // Verschiedene Bons: alle Paare über Gruppen hinweg
  for (let i = 0; i < samples.length; i++) {
    for (let j = i + 1; j < samples.length; j++) {
      if (samples[i]!.group !== samples[j]!.group) cases.push({ section: 'different', name: `${samples[i]!.id} / ${samples[j]!.id}`, a: samples[i]!.extraction, b: samples[j]!.extraction })
    }
  }
  // Zweiter Einkauf mit gleichem Inhalt am selben Tag
  const later: Array<[string, number, boolean]> = [
    ['4 h später, andere Nummer', 253, true],
    ['4 h später, ohne Nummer', 253, false],
    ['23 min später, andere Nummer', 23, true],
    ['23 min später, ohne Nummer', 23, false],
    ['10 min später, andere Nummer', 10, true],
    ['10 min später, ohne Nummer', 10, false],
  ]
  for (const s of samples.filter((x) => x.id.endsWith('-original-r1'))) {
    for (const [what, minutes, keep] of later) {
      const b = laterPurchase(s.extraction, minutes, keep)
      if (b) cases.push({ section: 'sameday', name: `${s.group}: ${what}`, a: s.extraction, b })
    }
  }
  return cases
}

export const SECTION_TITLE: Record<Case['section'], string> = {
  uploads: 'Derselbe Bon, verschiedene Uploads (Ziel: sicher oder möglich)',
  upload: 'Derselbe Bon im selben Upload (Ziel: erkannt, oder angehängt mit stimmender Summe)',
  errors: 'Lesefehler, künstlich in die zweite Lesung eingesetzt (Ziel: sicher oder möglich)',
  different: 'Verschiedene Bons (Ziel: none)',
  sameday: 'Zweiter Einkauf mit gleichem Inhalt am selben Tag (Ziel: none, im selben Upload nie angehängt)',
}

function isBad(c: Case, result: string): boolean {
  if (c.section === 'different') return result !== 'none'
  if (c.section === 'sameday') return result !== 'none'
  if (c.section === 'upload') return result === 'none' || (result.startsWith('angehängt') && result !== 'angehängt, Summe stimmt')
  return result === 'none'
}

function scoreCommand(args: ReturnType<typeof parseArgs>): void {
  const details = args.flags.has('details')
  const cases = buildCases(loadDefinitions(), loadSamples(loadDefinitions()))
  for (const section of Object.keys(SECTION_TITLE) as Array<Case['section']>) {
    const list = cases.filter((c) => c.section === section)
    console.log(`\n== ${SECTION_TITLE[section]}`)
    const counts = new Map<string, number>()
    for (const c of list) {
      // Zweiter Einkauf: auch prüfen, ob er im selben Upload angehängt würde.
      const result = evaluate(c, currentLogic)
      const upload = section === 'sameday' && currentLogic.belongs(c.a, c.b) ? ' + im selben Upload ANGEHÄNGT' : ''
      const shown = result + upload
      counts.set(shown, (counts.get(shown) ?? 0) + 1)
      if (details || isBad(c, result) || upload) console.log(`  ${isBad(c, result) || upload ? 'FALSCH ' : ''}${c.name}: ${shown}`)
    }
    console.log(`  ${list.length} Fälle: ${[...counts].map(([k, n]) => `${k} ${n}`).join(', ')}`)
  }
}

// ---- main -----------------------------------------------------------------------------------

if (import.meta.main) {
  const args = parseArgs(process.argv.slice(2))
  if (args.command === 'photos') await photosCommand()
  else if (args.command === 'read') await readCommand(args)
  else if (args.command === 'score') scoreCommand(args)
  else {
    console.log(`bun scripts/eval-duplicates.ts photos | read --max-calls <n> | score [--details]
Testdaten: ${dupDir} (EVAL_DIR)`)
    if (args.command) process.exit(1)
  }
}
