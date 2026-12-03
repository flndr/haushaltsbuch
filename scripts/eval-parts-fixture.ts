// Erzeugt die anonymisierte Testdatei server/fixtures/teile-upload.json aus den gespeicherten Lesungen
// eines echten Uploads mit langen Bons (PLAN.md Abschnitt 19). Keine Modellaufrufe, schreibt nie in die
// App-Datenbank. Die Quelldaten liegen außerhalb des Repositorys in data/eval/ (EVAL_DIR):
//
//   bun scripts/eval-parts-fixture.ts
//
// Ersetzt werden alle Bon-Texte (erfundene Wörter; Pfand, Leergut und Rabatt behalten ihr Schlüsselwort),
// Preise (jeder Betrag einheitlich durch einen anderen), Summen (aus den ersetzten Preisen neu gerechnet),
// Händler (Wort für Wort), Datum, Uhrzeit, Bon- und TSE-Nummern, Aufnahmezeit und Dateinummer (bei jedem Lauf
// um einen neuen, nicht gespeicherten Zufallswert verschoben). Erhalten bleibt die Struktur: Zahl und Art der
// Zeilen, Lesestatus, Bezüge, Kopf und Summe, welche Zeilen auf zwei Fotos dieselben sind (auch kleine Lesefehler
// darin), gleiche Händler und gleiche Zeilen über Bons hinweg, Reihenfolge und Abstände der Aufnahmen.
import { Database } from 'bun:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import { normalizeKind } from '../server/lines.ts'
import { ruleKey } from '../server/logic.ts'
import type { LineKind } from '../shared/types.ts'

const EVAL = path.resolve(process.env.EVAL_DIR ?? 'data/eval')
const DB_COPY = path.join(EVAL, 'neu-2026-11-29/haushaltsbuch-kopie.sqlite')
const TRUTH = path.join(EVAL, 'neu-2026-11-29/wahrheit.json')
const EXTRA = [path.join(EVAL, 'runs/terra-nachlesen/r1'), path.join(EVAL, 'duplikate/lesungen')]
const OUT = path.resolve(import.meta.dir, '../server/fixtures/teile-upload.json')

interface RawLine {
  kind: LineKind
  rawText: string
  name: string
  nameSource: string
  quantity: number | null
  price: number
  textStatus: string
  priceStatus: string
  belongsTo: number | null
  appliesToReceipt: boolean
  note: string | null
}
interface Raw {
  isReceipt: boolean
  hasHeader: boolean
  hasTotal: boolean
  merchant: string | null
  merchantType: string | null
  dateText: string | null
  date: string | null
  dateStatus: string | null
  time: string | null
  receiptNumber: string | null
  tseTransactionNumber: string | null
  currency: string | null
  total: number | null
  lines: RawLine[]
}

// ---- Zufall mit festem Startwert, damit die Datei reproduzierbar ist ----
let seed = 20261129
const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0), seed / 2 ** 32)
const pick = <T>(xs: readonly T[]) => xs[Math.floor(random() * xs.length)]!

// ---- Quellen ----
const db = new Database(DB_COPY, { readonly: true })
const rows = db
  .prepare('SELECT id, original_name, batch_id, taken_at, client_modified_at, extraction FROM photos WHERE extraction IS NOT NULL ORDER BY id')
  .all() as Array<{ id: number; original_name: string; batch_id: string; taken_at: string | null; client_modified_at: string | null; extraction: string }>
db.close()
const truth = JSON.parse(fs.readFileSync(TRUTH, 'utf8')) as {
  upload: { batch: string }
  bons: Array<{ fotos: Array<{ id: number }>; ueberlappung?: { zeilen: number } }>
}

interface Source {
  key: string
  upload: string
  file: string
  takenAt: string | null
  modifiedAt: string | null
  raw: Raw
}
const sources: Source[] = []
for (const r of rows) {
  const fresh = r.batch_id === truth.upload.batch
  sources.push({
    key: fresh ? `u${String(r.id).padStart(2, '0')}` : `a${String(r.id).padStart(2, '0')}`,
    upload: fresh ? 'upload' : 'aelter',
    file: r.original_name,
    takenAt: r.taken_at,
    modifiedAt: r.client_modified_at,
    raw: JSON.parse(r.extraction) as Raw,
  })
}
let g = 1
for (const dir of EXTRA) {
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as { output?: Raw }
    if (!j.output?.isReceipt) continue
    const key = `g${String(g++).padStart(2, '0')}`
    sources.push({ key, upload: `gegenprobe-${key}`, file: 'image.jpg', takenAt: null, modifiedAt: null, raw: j.output })
  }
}

// ---- Texte: gleiche und fast gleiche Zeilen bleiben gleich bzw. fast gleich ----
function levenshtein(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = cur
  }
  return prev[b.length]!
}
const similar = (a: string, b: string) => a === b || (Math.max(a.length, b.length) > 0 && levenshtein(a, b) / Math.max(a.length, b.length) <= 0.25)

const keyKinds = new Map<string, { kind: LineKind; returnWord: boolean }>()
for (const s of sources) {
  for (const l of s.raw.lines) {
    const k = `${l.kind}|${ruleKey(l.rawText)}`
    if (!keyKinds.has(k)) keyKinds.set(k, { kind: l.kind, returnWord: /LEERGUT|PFANDBON|RUECKGABE|RÜCKGABE/i.test(l.rawText) })
  }
}
// Artikel mit ähnlichem Schlüssel bilden eine Gruppe (Union-Find), Pfand/Rabatt nur bei gleichem Schlüssel.
const keys = [...keyKinds.keys()]
const parent = new Map(keys.map((k) => [k, k]))
const find = (k: string): string => (parent.get(k) === k ? k : find(parent.get(k)!))
for (let i = 0; i < keys.length; i++) {
  for (let j = i + 1; j < keys.length; j++) {
    const [ka, ta] = keys[i]!.split('|') as [string, string]
    const [kb, tb] = keys[j]!.split('|') as [string, string]
    if (ka !== 'item' || kb !== 'item') continue
    if (similar(ta, tb)) parent.set(find(keys[i]!), find(keys[j]!))
  }
}

const SYL = ['ba', 'ko', 'ri', 'mu', 'te', 'lo', 'sa', 'ne', 'fi', 'du', 'ra', 've', 'po', 'li', 'ga', 'mo', 'ze', 'tu', 'hi', 'ka', 'no', 'be', 'sur', 'wan', 'tol', 'mek', 'dor', 'fen']
const SIZES = ['', '', ' 250g', ' 500g', ' 1L', ' 6x1,5L', ' 400g', ' 200ml', ' 10St']
const used: string[] = []
function inventName(): string {
  for (;;) {
    const word = () => {
      const w = Array.from({ length: 2 + Math.floor(random() * 2) }, () => pick(SYL)).join('')
      return w[0]!.toUpperCase() + w.slice(1)
    }
    const name = `${word()} ${word()}${pick(SIZES)}`
    const k = ruleKey(name)
    if (/PFAND|LEERGUT|RABATT|COUPON|NACHLASS|GUTSCHEIN|SLEVA/.test(k)) continue
    if (used.some((u) => similar(u, k))) continue
    used.push(k)
    return name
  }
}
/** Ein Zeichen ändern: bleibt für sameLine dieselbe Zeile (wie ein kleiner Lesefehler). */
function variant(text: string, n: number): string {
  const chars = [...text]
  const letters = chars.map((c, i) => (/[a-z]/i.test(c) ? i : -1)).filter((i) => i >= 0)
  const at = letters[(n * 3) % letters.length]!
  chars[at] = chars[at] === 'x' ? 'y' : 'x'
  return chars.join('')
}

const groupName = new Map<string, string>()
const textOf = new Map<string, string>()
let deposits = 0
let returns = 0
let discounts = 0
const variantsInGroup = new Map<string, number>()
for (const k of keys) {
  const { kind, returnWord } = keyKinds.get(k)!
  if (kind === 'deposit') textOf.set(k, returnWord ? `Leergut Kasten ${++deposits} EW` : `Pfand Sorte ${++deposits}`)
  else if (kind === 'deposit_return') textOf.set(k, `Leergut Sorte ${++returns}`)
  else if (kind === 'discount') textOf.set(k, `Rabatt Aktion ${++discounts}`)
  else {
    const root = find(k)
    if (!groupName.has(root)) groupName.set(root, inventName())
    const n = variantsInGroup.get(root) ?? 0
    variantsInGroup.set(root, n + 1)
    textOf.set(k, n === 0 ? groupName.get(root)! : variant(groupName.get(root)!, n))
  }
}

// ---- Beträge: jeder Betrag einheitlich durch einen anderen ----
const magnitudes = [...new Set(sources.flatMap((s) => s.raw.lines.map((l) => Math.abs(Math.round(l.price * 100)))))].sort((a, b) => a - b)
const takenCents = new Set<number>()
const centsMap = new Map<number, number>()
for (const m of magnitudes) {
  let c = Math.max(1, Math.round(m * (0.6 + random() * 0.8)) + Math.floor(random() * 40) - 20)
  while (takenCents.has(c)) c++
  takenCents.add(c)
  centsMap.set(m, c)
}
const fakeCents = (euros: number) => {
  const c = Math.round(euros * 100)
  return Math.sign(c) * centsMap.get(Math.abs(c))!
}

// ---- Händler Wort für Wort, Daten, Uhrzeiten, Nummern ----
const WORDS = ['Kornfeld', 'Brava', 'Lindau', 'Mertens', 'Sonnhof', 'Frisch', 'Tanne', 'Ostwind', 'Grünhain', 'Wiesel', 'Bergmann', 'Haldenau', 'Kessel', 'Marktplatz', 'Nordlicht', 'Quelle']
const wordMap = new Map<string, string>()
const fakeWord = (w: string) => {
  const k = w.toUpperCase()
  if (!wordMap.has(k)) wordMap.set(k, WORDS[wordMap.size % WORDS.length]! + (wordMap.size >= WORDS.length ? String(wordMap.size) : ''))
  return wordMap.get(k)!
}
const fakeMerchant = (m: string | null) => (m === null ? null : m.split(/\s+/).filter(Boolean).map(fakeWord).join(' '))

const dates = [...new Set(sources.map((s) => s.raw.date).filter((d): d is string => !!d))].sort()
const dateMap = new Map(dates.map((d, i) => [d, new Date(Date.UTC(2026, 7, 3 + Math.floor((i * 70) / Math.max(1, dates.length)))).toISOString().slice(0, 10)]))
const fakeDateText = (text: string | null, date: string | null) => {
  if (!text) return null
  const fake = date ? dateMap.get(date) : null
  if (!fake) return text.replace(/\d/g, () => String(Math.floor(random() * 10)))
  const [y, m, d] = fake.split('-')
  const plain = `${d}.${m}.${text.match(/\d{4}/) ? y : y!.slice(2)}`
  // fehlende Ziffern („?“) an derselben Stelle lassen
  return text.includes('?') ? [...plain].map((c, i) => (text[i] === '?' ? '?' : c)).join('') : plain
}
const timeMap = new Map<string, string>()
const fakeTime = (t: string | null) => {
  if (!t) return null
  if (!timeMap.has(t)) timeMap.set(t, `${String(8 + Math.floor(random() * 11)).padStart(2, '0')}:${String(Math.floor(random() * 60)).padStart(2, '0')}`)
  return timeMap.get(t)!
}
const numberMap = new Map<string, string>()
const fakeNumber = (n: string | null) => {
  if (!n) return null
  if (!numberMap.has(n)) numberMap.set(n, n.replace(/\d/g, () => String(Math.floor(random() * 10))).replace(/[A-Z]/gi, 'X'))
  return numberMap.get(n)!
}
// Aufnahmezeit und Dateinummer: Verschiebung und neue Nummernbasis zieht jeder Lauf neu, mit echtem Zufall statt des
// festen Startwerts oben. Sie werden nirgends gespeichert oder ausgegeben, sonst ließen sich die echten Werte
// zurückrechnen. Erhalten bleiben nur Reihenfolge und Abstände (Sekunden zwischen den Aufnahmen, Nummernabstände).
const secretInt = (n: number) => crypto.getRandomValues(new Uint32Array(1))[0]! % n
const isoMs = (iso: string) => Date.parse(/([+-]\d{2}:\d{2}|Z)$/.test(iso) ? iso : `${iso}Z`)
const captured = sources.flatMap((s) => [s.takenAt, s.modifiedAt]).filter((t): t is string => !!t).map(isoMs)
// Ziel: ein Tag 2 bis 30 Tage nach dem spätesten erfundenen Bon-Datum (höchstens gestern), Beginn zwischen 08 und 19 Uhr
// UTC – so liegt keine Aufnahme vor ihrem Bon oder in der Zukunft, und ein Upload reicht nicht über Mitternacht.
const latestFakeDay = Math.max(...[...dateMap.values()].map((d) => Date.parse(`${d}T00:00:00Z`)), 0)
const yesterday = Math.floor(Date.now() / 86_400_000) * 86_400_000 - 86_400_000
const targetDay = Math.min(latestFakeDay + (2 + secretInt(29)) * 86_400_000, yesterday)
const SHIFT_MS = captured.length > 0 ? targetDay + (8 * 3600 + secretInt(11 * 3600)) * 1000 - Math.min(...captured) : 0
const shiftIso = (iso: string | null) => {
  if (!iso) return null
  const m = /^(.*?)([+-]\d{2}:\d{2}|Z)?$/.exec(iso)!
  const zone = m[2] ?? ''
  const ms = isoMs(iso) + SHIFT_MS
  if (zone === 'Z') return new Date(ms).toISOString()
  const offsetMin = zone ? (zone[0] === '-' ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(4))) : 0
  return new Date(ms + offsetMin * 60_000).toISOString().slice(0, 19) + zone
}
const fileNumbers = sources.map((s) => /(\d{3,})/.exec(s.file)?.[1]).filter((d): d is string => !!d).map(Number)
const FILE_SHIFT = 1000 + secretInt(8000) - (fileNumbers.length > 0 ? Math.min(...fileNumbers) : 0)
const fakeFile = (name: string) => name.replace(/(\d{3,})/, (d) => String(Number(d) + FILE_SHIFT).padStart(d.length, '0'))

// ---- Lesungen ersetzen ----
const out = new Map<string, Raw>()
for (const s of sources) {
  const lines = s.raw.lines.map((l) => {
    const text = textOf.get(`${l.kind}|${ruleKey(l.rawText)}`)!
    return {
      kind: l.kind,
      rawText: text,
      name: text,
      nameSource: l.nameSource === 'printed' || l.nameSource === 'expanded' || l.nameSource === 'guess' || l.nameSource === 'unknown' ? l.nameSource : 'printed',
      quantity: null,
      price: fakeCents(l.price) / 100,
      textStatus: l.textStatus,
      priceStatus: l.priceStatus,
      belongsTo: l.belongsTo,
      appliesToReceipt: l.appliesToReceipt,
      note: null,
    }
  })
  out.set(s.key, {
    isReceipt: s.raw.isReceipt,
    hasHeader: s.raw.hasHeader,
    hasTotal: s.raw.hasTotal,
    merchant: fakeMerchant(s.raw.merchant),
    merchantType: s.raw.merchantType ?? null,
    dateText: fakeDateText(s.raw.dateText ?? null, s.raw.date ?? null),
    date: s.raw.date ? dateMap.get(s.raw.date)! : null,
    dateStatus: s.raw.dateStatus ?? (s.raw.date ? 'ok' : 'missing'),
    time: fakeTime(s.raw.time ?? null),
    receiptNumber: fakeNumber(s.raw.receiptNumber ?? null),
    tseTransactionNumber: fakeNumber(s.raw.tseTransactionNumber ?? null),
    currency: s.raw.currency ?? 'EUR',
    total: null,
    lines,
  })
}

// ---- Summen aus den ersetzten Preisen (Zeilenart wie in der App, Pfand des Modells bleibt Pfand) ----
const cents = (l: Raw['lines'][number]) => {
  const c = Math.round(l.price * 100)
  return normalizeKind(l.kind, l.rawText, c).flipSign ? -c : c
}
const sum = (lines: Raw['lines']) => lines.reduce((a, l) => a + cents(l), 0)
const origSum = (lines: RawLine[]) =>
  lines.reduce((a, l) => {
    const c = Math.round(l.price * 100)
    const n = normalizeKind(l.kind, l.rawText, c)
    return a + (n.flipSign ? -c : c)
  }, 0)
const bonOf = new Map<string, { photos: string[]; overlap: number }>()
for (const b of truth.bons) {
  const photos = b.fotos.map((f) => `u${String(f.id).padStart(2, '0')}`)
  for (const p of photos) bonOf.set(p, { photos, overlap: b.ueberlappung?.zeilen ?? 0 })
}
for (const s of sources) {
  const e = out.get(s.key)!
  if (!s.raw.hasTotal || s.raw.total === null) continue
  const bon = bonOf.get(s.key)
  if (bon && bon.photos.length > 1) {
    // langer Bon: alle Fotos von oben nach unten, die Überlappung nur einmal
    const [top, bottom] = bon.photos.map((k) => out.get(k)!)
    e.total = (sum(top!.lines) + sum(bottom!.lines.slice(bon.overlap))) / 100
  } else {
    // Unterschied zur gedruckten Summe (abgeschnittene Zeilen, Lesefehler) bleibt in der Größenordnung
    const delta = Math.round(s.raw.total * 100) - origSum(s.raw.lines)
    const fakeDelta = delta === 0 ? 0 : Math.sign(delta) * Math.max(1, Math.round(Math.abs(delta) * (0.7 + random() * 0.6)))
    e.total = (sum(e.lines) + fakeDelta) / 100
  }
}

const fixture = {
  beschreibung:
    'Erfundene, anonymisierte Lesungen nach der Struktur eines echten Uploads mit zwei langen Bons auf je zwei Fotos (PLAN.md Abschnitt 19). Erzeugt mit scripts/eval-parts-fixture.ts; Texte, Preise, Summen, Händler, Daten, Uhrzeiten und Nummern ersetzt, Aufnahmezeiten und Dateinummern zufällig verschoben (Reihenfolge und Abstände bleiben), Struktur erhalten. Schlüssel u.. = der Upload (in Upload-Reihenfolge), a.. = ältere Bons, g.. = Gegenproben aus früheren Messungen (je ein eigener Upload).',
  uploads: [...new Set(sources.map((s) => s.upload))].map((name) => ({
    name,
    photos: sources
      .filter((s) => s.upload === name)
      .map((s) => ({ key: s.key, file: fakeFile(s.file), takenAt: shiftIso(s.takenAt), modifiedAt: shiftIso(s.modifiedAt) })),
  })),
  bons: truth.bons.map((b) => ({ photos: b.fotos.map((f) => `u${String(f.id).padStart(2, '0')}`), overlapLines: b.ueberlappung?.zeilen ?? 0 })),
  readings: Object.fromEntries(out),
}

// Gegenprobe: Kein Wort eines echten Bon-Texts oder Händlers (ab 4 Buchstaben) darf in der Datei stehen.
// Geprüft werden alle freien Texte der Datei (Zeilen, Händler, Dateinamen), nicht die festen Werte des Schemas.
const json = [...out.values()].flatMap((e) => [e.merchant ?? '', ...e.lines.flatMap((l) => [l.rawText, l.name])]).concat(fixture.uploads.flatMap((u) => u.photos.map((p) => p.file))).join('\n')
const realWords = new Set(
  sources.flatMap((s) => [...s.raw.lines.map((l) => l.rawText), s.raw.merchant ?? '']).flatMap((t) => t.toUpperCase().match(/[A-ZÄÖÜ]{4,}/g) ?? []),
)
const allowed = new Set(['PFAND', 'LEERGUT', 'RABATT', 'EINWEG', 'KASTEN', 'SORTE', 'AKTION', 'EINWEGPFAND'])
const leaks = [...realWords].filter((w) => !allowed.has(w) && new RegExp(`\\b${w}\\b`, 'i').test(json))
if (leaks.length > 0) throw new Error(`Echte Wörter in der Testdatei: ${leaks.slice(0, 20).join(', ')}`)

fs.mkdirSync(path.dirname(OUT), { recursive: true })
// Kompakt, aber zeilenweise lesbar: je Foto und je Bon-Zeile eine Zeile.
const J = JSON.stringify
const text = [
  '{',
  ` "beschreibung": ${J(fixture.beschreibung)},`,
  ' "uploads": [',
  fixture.uploads.map((u) => `  {"name": ${J(u.name)}, "photos": [\n${u.photos.map((p) => `   ${J(p)}`).join(',\n')}]}`).join(',\n'),
  ' ],',
  ` "bons": [\n${fixture.bons.map((b) => `  ${J(b)}`).join(',\n')}\n ],`,
  ' "readings": {',
  Object.entries(fixture.readings)
    // name = rawText, quantity und note = null ergänzt der Test (server/worker.test.ts)
    .map(([key, { lines, ...head }]) => `  ${J(key)}: {${J(head).slice(1, -1)}, "lines": [\n${lines.map(({ name: _n, quantity: _q, note: _no, ...l }) => `   ${J(l)}`).join(',\n')}]}`)
    .join(',\n'),
  ' }',
  '}',
].join('\n')
JSON.parse(text)
fs.writeFileSync(OUT, text + '\n')
console.log(`${OUT}: ${sources.length} Lesungen, ${truth.bons.length} Bons im Upload, ${keys.length} Bon-Texte ersetzt`)
