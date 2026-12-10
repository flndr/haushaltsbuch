// Bewertungswerkzeug für das Einordnen: Vorschläge des Klassifizierers gegen bestätigte
// Kategorien. Pflicht vor jedem Wechsel des Klassifizierers, seines Modells oder Prompts.
//
//   bun scripts/eval-classify.ts variants
//   bun scripts/eval-classify.ts run --variant <name> --max-calls <n> [--source truth|db] [--db <datei>]
//                                [--names <lesevariante>] [--run <n>] [--only <bons>]
//   bun scripts/eval-classify.ts score [--variant <name>] [--alle]   (--alle: jede Produktart einzeln)
//
// Quellen der Wahrheit:
//   truth (Standard): Artikelzeilen aus <EVAL_DIR>/wahrheit.json mit "category" (Namen aus dem
//                     aktuellen Kategorien-Set). Mit --names <lesevariante> kommen alle Zeilen des
//                     Bons (Bon-Text, Name, Herkunft des Namens, Zeilenart) und die Händlerart aus
//                     einem gespeicherten Leselauf (runs/<lesevariante>/r1) – so, wie die App sie
//                     hätte; sonst ist der gedruckte Bon-Text auch der Name.
//   db:               Bestätigungen des Nutzers in einer Datenbank (--db, nur lesend geöffnet):
//                     Artikel, für deren Bon-Text eine gemerkte Regel existiert.
// Wie die App wird je Bon eingeordnet: der ganze Bon als Zusammenhang, gefragt sind die Artikel.
// Seit PLAN.md Abschnitt 15 auch Gesundheit (gegen `health` in wahrheit.json), Einheitlichkeit der
// Produktart (`productGroup`: gleiches Produkt → gleicher Begriff) und Tokens und Kosten je Aufruf;
// mit Sicherheit der Gesundheit: je Schwelle, wie viele offen blieben und ob sicher Falsches übrig bleibt
// (wie die App mit `decideHealth`). Varianten „rate-…“ prüfen das Nachtragen (`rateItems`, Kategorie aus
// der Referenz als Zusammenhang) und haben keine Kategorie-Wertung.
// Ergebnisse: <EVAL_DIR>/runs-einordnen/<variante>/r<lauf>/<bon>.json
import fs from 'node:fs'
import path from 'node:path'
import { Database } from 'bun:sqlite'
import type { Health, LineKind, MerchantType, NameSource } from '../shared/types.ts'
import {
  classifyItems,
  classifyOptionsFromConfig,
  rateItems,
  type Classification,
  type ClassifyLine,
  type ClassifyOptions,
  type ModelCall,
} from '../server/ai.ts'
import { config } from '../server/config.ts'
import type { CategoryRow } from '../server/db.ts'
import { alignLines, type RunFile } from '../server/eval-score.ts'
import { normalizeKind } from '../server/lines.ts'
import { decideCategory, decideHealth, type ClassifierMode } from '../server/logic.ts'
import { CATEGORIES_V4, EXCLUDED_AREA, OTHER_CATEGORY_KEY } from '../server/migrations.ts'
import { costMicroUsd } from '../server/pricing.ts'
import { evalDir, fail, flag, intFlag, loadTruth, parseArgs, runDirs, selectReceipts } from './eval-common.ts'

interface Variant {
  description: string
  options: () => ClassifyOptions
  /** rate = nur Gesundheit und Produktart nachtragen (`rateItems`), ohne Kategorie */
  mode?: 'rate'
}

const openai = (classifier: ClassifierMode, model: string): ClassifyOptions => ({
  provider: 'openai',
  apiKey: config.ai.apiKey,
  classifier,
  model,
  decisionModel: 'gpt-6-luna',
  minConfidence: config.ai.minConfidence,
  healthMinConfidence: config.ai.healthMinConfidence,
})

const VARIANTS: Record<string, Variant> = {
  app: { description: 'Einstellungen aus der Umgebung (.env), genau wie die App', options: classifyOptionsFromConfig },
  mock: { description: 'Mock ohne Modell (prüft nur das Werkzeug)', options: () => ({ ...openai('llm', 'mock'), provider: 'mock' }) },
  'both-luna': { description: 'Standard: gpt-6-luna mit Decisions (gpt-6-luna) als Gegenprobe (r1, r2: vor Gesundheit und Produktart)', options: () => openai('both', 'gpt-6-luna') },
  'both-luna-gesund': { description: 'wie both-luna, mit Gesundheit und Produktart im selben Aufruf (seit 2026-11-29)', options: () => openai('both', 'gpt-6-luna') },
  'both-luna-sicher': { description: 'wie both-luna-gesund, mit Sicherheit der Gesundheit (seit 2026-11-29)', options: () => openai('both', 'gpt-6-luna') },
  'llm-luna-sicher': { description: 'nur Sprachmodell gpt-6-luna, mit Sicherheit der Gesundheit (r1 vorher als llm-luna-sicher-neutral: Prompt ohne Beispiele für Grenzfälle)', options: () => openai('llm', 'gpt-6-luna') },
  'rate-luna-sicher': {
    description: 'Nachtragen (rateItems) mit gpt-6-luna, Kategorie aus der Referenz als Zusammenhang, mit Sicherheit',
    options: () => openai('llm', 'gpt-6-luna'),
    mode: 'rate',
  },
  'llm-luna': { description: 'nur Sprachmodell gpt-6-luna', options: () => openai('llm', 'gpt-6-luna') },
  'decisions-luna': { description: 'nur OpenAI Decisions API mit gpt-6-luna', options: () => openai('decisions', 'gpt-6-luna') },
}

const THRESHOLDS = [0.5, 0.6, 0.7, 0.8, 0.9]
const HEALTH_THRESHOLDS = [0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9]
const outRoot = path.join(evalDir, 'runs-einordnen')

interface Case {
  /** Index der Zeile in `lines` */
  line: number
  rawText: string
  name: string
  nameSource: NameSource | null
  /** erlaubte Kategorien (IDs) */
  truth: number[]
  priceCents?: number
  /** zulässige Gesundheit (erste = beste); fehlt bei Läufen ohne Referenz */
  health?: Health[]
  productGroup?: string
}

interface ReceiptCases {
  key: string
  merchant: string | null
  merchantType: MerchantType | null
  lines: ClassifyLine[]
  cases: Case[]
}

interface ResultFile {
  variant: string
  run: number
  key: string
  source: string
  /** llm, decisions oder both; fehlt bei Läufen von vor Phase 2 */
  classifier?: ClassifierMode
  /** rate = Nachtragen ohne Kategorie (keine Kategorie-Wertung) */
  mode?: 'rate'
  ms: number
  categories: Array<{ id: number; key: string; name: string }>
  cases: Array<Case & { result: (Partial<Classification> & { categoryId: number | null; confidence: number }) | null }>
  /** Modellaufrufe mit Tokens und Kosten (Millionstel US-$); fehlt bei älteren Läufen */
  calls?: Array<ModelCall & { costMicroUsd: number | null }>
}

function seedCategories(): CategoryRow[] {
  // das aktuelle Set, wie das Modell es sieht (ohne „Ausgeschlossen“)
  return CATEGORIES_V4.filter((c) => c.area !== EXCLUDED_AREA).map((c, i) => ({ id: i + 1, key: c.key, name: c.name, color: c.color, hint: c.hint, area: c.area ?? 'other' }))
}

function casesFromTruth(namesVariant: string | undefined, categories: CategoryRow[], only: string | undefined): ReceiptCases[] {
  const byName = new Map(categories.map((c) => [c.name, c.id]))
  const out: ReceiptCases[] = []
  for (const t of selectReceipts(loadTruth(), only)) {
    let read: RunFile | null = null
    if (namesVariant) {
      const file = path.join(evalDir, 'runs', namesVariant, 'r1', `${t.key}.json`)
      if (fs.existsSync(file)) read = JSON.parse(fs.readFileSync(file, 'utf8')) as RunFile
      else console.warn(`${t.key}: kein Leselauf ${namesVariant}/r1, nehme den Bon-Text`)
    }
    // Zeilen, wie die App sie hätte: aus dem Leselauf, sonst aus der Referenz.
    const lines: ClassifyLine[] = read
      ? read.output.lines.map((l) => {
          // Zeilenart und Vorzeichen wie in der App (Sicherheitsnetz hinter dem Modell)
          const n = normalizeKind((l.kind ?? 'item') as LineKind, l.rawText, Math.round(l.price * 100))
          return {
            rawText: l.rawText,
            name: l.name || l.rawText,
            priceCents: Math.round(l.price * 100) * (n.flipSign ? -1 : 1),
            kind: n.kind,
            nameSource: (l.nameSource ?? null) as NameSource | null,
          }
        })
      : t.lines.map((l) => ({ rawText: l.printed.replace(/▯/g, '?'), name: l.printed.replace(/▯/g, '?'), priceCents: l.priceCents, kind: l.kind, nameSource: null }))
    const lineOfTruth = new Map<number, number>()
    if (read) {
      for (const [mi, ti] of alignLines(read.output.lines, t.lines)) if (mi !== null && ti !== null) lineOfTruth.set(ti, mi)
    } else {
      t.lines.forEach((_, i) => lineOfTruth.set(i, i))
    }
    const cases: Case[] = []
    t.lines.forEach((l, ti) => {
      if (l.kind !== 'item' || !l.category?.length) return
      const truth = l.category.map((n) => byName.get(n)).filter((id): id is number => id !== undefined)
      if (truth.length === 0) {
        console.warn(`${t.key}: unbekannte Kategorie ${l.category.join('/')} bei "${l.printed}", übersprungen`)
        return
      }
      const line = lineOfTruth.get(ti)
      if (line === undefined || lines[line]!.kind !== 'item') {
        console.warn(`${t.key}: "${l.printed}" fehlt im Leselauf oder ist dort kein Artikel, übersprungen`)
        return
      }
      // Für das Nachtragen steht die Kategorie als Zusammenhang dabei (wie in der App).
      lines[line] = { ...lines[line]!, category: l.category[0] }
      cases.push({
        line,
        rawText: lines[line]!.rawText,
        name: lines[line]!.name,
        nameSource: lines[line]!.nameSource ?? null,
        truth,
        priceCents: l.priceCents,
        ...(l.health ? { health: l.health as Health[] } : {}),
        ...(l.productGroup ? { productGroup: l.productGroup } : {}),
      })
    })
    const merchantType = ((read?.output as { merchantType?: MerchantType } | undefined)?.merchantType ?? null) as MerchantType | null
    out.push({ key: t.key, merchant: read?.output.merchant ?? t.key.replace(/^\S+\s+/, ''), merchantType, lines, cases })
  }
  return out
}

function casesFromDb(file: string): { receipts: ReceiptCases[]; categories: CategoryRow[] } {
  if (!fs.existsSync(file)) fail(`Datenbank nicht gefunden: ${file}`)
  const db = new Database(file, { readonly: true })
  const has = (table: string, col: string) =>
    (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).some((c) => c.name === col)
  const categories = db
    .prepare(
      `SELECT id, ${has('categories', 'key') ? 'key' : "'' AS key"}, name, color, hint, ${has('categories', 'area') ? 'area' : "'other' AS area"}
       FROM categories ORDER BY sort`,
    )
    .all() as CategoryRow[]
  const kind = has('items', 'kind') ? 'i.kind' : "'item'"
  const nameSource = has('items', 'name_source') ? 'i.name_source' : 'NULL'
  const merchantType = has('receipts', 'merchant_type') ? 'r.merchant_type' : 'NULL'
  const rows = db
    .prepare(
      `SELECT i.receipt_id AS receiptId, r.merchant, ${merchantType} AS merchantType, i.raw_text AS rawText, i.name, i.price_cents AS priceCents,
         ${kind} AS kind, ${nameSource} AS nameSource, ru.category_id AS truth
       FROM items i JOIN receipts r ON r.id = i.receipt_id LEFT JOIN rules ru ON ru.rule_key = i.rule_key
       WHERE i.overlap = 0 ORDER BY i.receipt_id, (SELECT position FROM photos p WHERE p.id = i.photo_id), i.line_no`,
    )
    .all() as Array<{
    receiptId: number
    merchant: string | null
    merchantType: MerchantType | null
    rawText: string
    name: string
    priceCents: number
    kind: LineKind
    nameSource: NameSource | null
    truth: number | null
  }>
  db.close()
  const byReceipt = new Map<number, ReceiptCases>()
  for (const r of rows) {
    const entry = byReceipt.get(r.receiptId) ?? { key: `bon-${r.receiptId}`, merchant: r.merchant, merchantType: r.merchantType, lines: [], cases: [] }
    entry.lines.push({ rawText: r.rawText, name: r.name, priceCents: r.priceCents, kind: r.kind, nameSource: r.nameSource })
    if (r.truth !== null && r.kind === 'item') {
      entry.cases.push({ line: entry.lines.length - 1, rawText: r.rawText, name: r.name, nameSource: r.nameSource, truth: [r.truth] })
    }
    byReceipt.set(r.receiptId, entry)
  }
  return { receipts: [...byReceipt.values()].filter((r) => r.cases.length > 0), categories }
}

async function runCommand(args: ReturnType<typeof parseArgs>): Promise<void> {
  const name = flag(args, 'variant') ?? fail('Bitte --variant angeben (Liste: variants)')
  const variant = VARIANTS[name] ?? fail(`Unbekannte Variante "${name}"`)
  const options = variant.options()
  const maxCalls = intFlag(args, 'max-calls')
  if (maxCalls === undefined && options.provider !== 'mock') fail('Bitte --max-calls angeben: höchstens so viele Modellaufrufe')
  const runNo = intFlag(args, 'run', 1)!
  const source = flag(args, 'source') ?? 'truth'
  let receipts: ReceiptCases[]
  let categories: CategoryRow[]
  if (source === 'db') {
    ;({ receipts, categories } = casesFromDb(flag(args, 'db') ?? fail('Bitte --db <datei> angeben')))
  } else if (source === 'truth') {
    categories = seedCategories()
    receipts = casesFromTruth(flag(args, 'names'), categories, flag(args, 'only'))
  } else fail('--source muss truth oder db sein')

  const outDir = path.join(outRoot, name, `r${runNo}`)
  fs.mkdirSync(outDir, { recursive: true })
  let callsLeft = maxCalls ?? Number.POSITIVE_INFINITY
  // Je Bon ein Aufruf; im Modus both zwei (Sprachmodell und Decisions), beim Nachtragen einer.
  const callsPerReceipt = options.provider === 'mock' ? 0 : options.classifier === 'both' && variant.mode !== 'rate' ? 2 : 1
  for (const r of receipts) {
    const target = path.join(outDir, `${r.key}.json`)
    if (fs.existsSync(target) || r.cases.length === 0) continue
    if (callsPerReceipt > callsLeft) {
      console.log(`${r.key}: übersprungen, --max-calls erreicht`)
      continue
    }
    callsLeft -= callsPerReceipt
    const started = performance.now()
    const calls: ModelCall[] = []
    const request = { merchant: r.merchant, merchantType: r.merchantType, lines: r.lines, ask: r.cases.map((c) => c.line) }
    const results: Array<ResultFile['cases'][number]['result']> =
      variant.mode === 'rate'
        ? (await rateItems(request, options, calls)).map((g) => (g ? { ...g, categoryId: null, confidence: 0 } : null))
        : await classifyItems(request, categories, options, calls)
    const file: ResultFile = {
      variant: name,
      run: runNo,
      key: r.key,
      source,
      ...(variant.mode ? { mode: variant.mode } : {}),
      classifier: options.provider === 'openai' ? options.classifier : 'llm',
      ms: performance.now() - started,
      categories: categories.map(({ id, key, name }) => ({ id, key, name })),
      cases: r.cases.map((c, i) => ({ ...c, result: results[i] ?? null })),
      calls: calls.map((c) => ({ ...c, costMicroUsd: costMicroUsd(c.model, c.usage) })),
    }
    fs.writeFileSync(target, JSON.stringify(file, null, 1))
    console.log(`${r.key}: ${r.cases.length} Artikel, ${(file.ms / 1000).toFixed(1)} s`)
  }
  scoreCommand(new Map([['variant', name]]))
}

type ScoredCase = ResultFile['cases'][number] & { categoryName: (id: number) => string; otherId: number | null; classifier: ClassifierMode | undefined }

function scoreCommand(flags: Map<string, string | true>): void {
  const only = flags.get('variant')
  const variants = typeof only === 'string' ? [only] : fs.existsSync(outRoot) ? fs.readdirSync(outRoot).sort() : []
  const min = config.ai.minConfidence
  console.log('Wie die App entscheidet (Modus, Schwelle %s, „Sonstiges“ nie automatisch):\n', min)
  console.log('| Variante | Quelle | Läufe | Artikel | Top-1 richtig | automatisch | davon falsch | offen | offen, Vorschlag richtig |')
  console.log('|---|---|---|---|---|---|---|---|---|')
  const wrongLines: string[] = []
  const detail: string[] = []
  for (const v of variants) {
    const bySource = new Map<string, { runs: Set<string>; cases: ScoredCase[] }>()
    for (const r of runDirs(path.join(outRoot, v))) {
      const dir = path.join(outRoot, v, r)
      for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) {
        const file = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as ResultFile
        if (file.mode === 'rate') continue
        const names = new Map(file.categories.map((c) => [c.id, c.name]))
        const otherId = file.categories.find((c) => c.key === OTHER_CATEGORY_KEY)?.id ?? null
        const entry = bySource.get(file.source) ?? { runs: new Set(), cases: [] }
        entry.runs.add(r)
        entry.cases.push(
          ...file.cases.map((c) => ({ ...c, categoryName: (id: number) => names.get(id) ?? `#${id}`, otherId, classifier: file.classifier })),
        )
        bySource.set(file.source, entry)
      }
    }
    for (const [source, { runs, cases }] of bySource) {
      const ok = (c: ScoredCase, id: number | null | undefined) => id != null && c.truth.includes(id)
      // Ältere Läufe ohne `auto`: wie die App heute entschieden hätte (nur eine Stimme, Schwelle).
      const auto = (c: ScoredCase) =>
        c.result?.auto ?? (c.result ? decideCategory('llm', c.result, null, { minConfidence: min, otherCategoryId: c.otherId }).auto : false)
      const top1 = cases.filter((c) => ok(c, c.result?.categoryId)).length
      const autoCases = cases.filter(auto)
      const wrong = autoCases.filter((c) => !ok(c, c.result!.categoryId))
      const open = cases.filter((c) => !auto(c))
      const openGood = open.filter((c) => ok(c, c.result?.categoryId)).length
      console.log(
        `| ${v} | ${source} | ${runs.size} | ${cases.length} | ${top1} | ${autoCases.length} | ${wrong.length} | ${open.length} | ${openGood} |`,
      )
      for (const c of wrong) {
        wrongLines.push(
          `${v} (${source}): "${c.rawText}" | ${c.name} → ${c.categoryName(c.result!.categoryId!)} (${c.result!.confidence.toFixed(2)}), richtig: ${c.truth.map(c.categoryName).join(' / ')}`,
        )
      }
      // Einzelne Stimmen je Schwelle (bei both: Sprachmodell und Decisions getrennt)
      const voters: Array<[string, (c: ScoredCase) => { categoryId: number | null; confidence: number } | null | undefined]> =
        cases.some((c) => c.result?.llm !== undefined)
          ? [
              ['Sprachmodell', (c) => c.result?.llm],
              ['Decisions', (c) => c.result?.decisions],
            ]
          : [['Vorschlag', (c) => c.result]]
      for (const [label, vote] of voters) {
        const voted = cases.filter((c) => vote(c))
        if (voted.length === 0) continue
        const parts = THRESHOLDS.map((th) => {
          const sure = voted.filter((c) => vote(c)!.categoryId != null && vote(c)!.confidence >= th)
          return `${th}: ${sure.length}/${sure.filter((c) => !ok(c, vote(c)!.categoryId)).length}`
        })
        detail.push(`${v} (${source}) ${label}: Top-1 ${voted.filter((c) => ok(c, vote(c)!.categoryId)).length}/${voted.length}; je Schwelle automatisch/falsch ${parts.join(', ')}`)
      }
      // Vermutete Namen: Die App ordnet sie nie automatisch zu. Was wäre ohne diese Regel passiert?
      const guesses = cases.filter((c) => c.nameSource === 'guess')
      if (guesses.length > 0) {
        const wouldAuto = guesses.filter(auto)
        detail.push(
          `${v} (${source}) vermutete Namen: ${guesses.length}, Vorschlag richtig ${guesses.filter((c) => ok(c, c.result?.categoryId)).length}, ` +
            `wären automatisch ${wouldAuto.length}, davon falsch ${wouldAuto.filter((c) => !ok(c, c.result!.categoryId)).length}` +
            ` (${guesses.map((c) => `"${c.rawText}" → ${c.result?.categoryId != null ? c.categoryName(c.result.categoryId) : '–'}${ok(c, c.result?.categoryId) ? '' : ' ✗'}`).join('; ')})`,
        )
      }
      for (const c of open) {
        detail.push(
          `${v} (${source}) offen: "${c.rawText}" | ${c.name} → ${c.result?.categoryId != null ? c.categoryName(c.result.categoryId) : '–'} ${c.result ? c.result.confidence.toFixed(2) : ''}${ok(c, c.result?.categoryId) ? ' (Vorschlag richtig)' : ` (richtig: ${c.truth.map(c.categoryName).join(' / ')})`}`,
        )
      }
    }
  }
  healthScore(variants)
  if (wrongLines.length) {
    console.log('\nFalsch und trotzdem automatisch zugeordnet:')
    for (const l of wrongLines) console.log('  ' + l)
  }
  if (detail.length) {
    console.log('\nEinzelheiten:')
    for (const l of detail) console.log('  ' + l)
  }
}

// ---- Gesundheit, Produktart und Kosten (PLAN.md Abschnitt 15) -------------------------------------

const HEALTH_LABEL: Record<string, string> = { preferred: 'bevorzugt', not_preferred: 'nicht bevorzugt', ignored: 'ignoriert', null: '–' }

/** Für die Einheitlichkeit: Groß-/Kleinschreibung, Bindestriche und Leerzeichen zählen nicht. */
const typeKey = (t: string | null | undefined) => (t ?? '').toLocaleLowerCase('de').replace(/[\s-]+/g, '')

function healthScore(variants: string[]): void {
  const out: string[] = []
  for (const v of variants) {
    for (const r of runDirs(path.join(outRoot, v))) {
      const dir = path.join(outRoot, v, r)
      const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as ResultFile)
      const cases = files.flatMap((f) => f.cases)
      const calls = files.flatMap((f) => f.calls ?? [])
      if (calls.length > 0) {
        const cost = calls.reduce((n, c) => n + (c.costMicroUsd ?? 0), 0)
        const byKind = (kind: string) => calls.filter((c) => c.kind === kind)
        const tokens = (list: typeof calls, k: 'inputTokens' | 'outputTokens') => list.reduce((n, c) => n + (c.usage?.[k] ?? 0), 0)
        const reasoning = (list: typeof calls) => list.reduce((n, c) => n + (c.usage?.outputTokenDetails?.reasoningTokens ?? 0), 0)
        const part = (kind: string) => {
          const list = byKind(kind)
          if (list.length === 0) return null
          const c = list.reduce((n, x) => n + (x.costMicroUsd ?? 0), 0)
          return `${kind} ${list.length}× ${tokens(list, 'inputTokens')} ein / ${tokens(list, 'outputTokens')} aus (davon ${reasoning(list)} Denken), ${(c / 10_000).toFixed(3)} ct`
        }
        out.push(
          `${v}/${r} Kosten: ${(cost / 10_000).toFixed(3)} ct für ${files.length} Bons (${(cost / 10_000 / files.length).toFixed(3)} ct/Bon); ${['classify', 'decide'].map(part).filter(Boolean).join('; ')}`,
        )
      }
      const rated = cases.filter((c) => c.health && c.result?.health !== undefined)
      if (rated.length === 0) continue
      const ok = rated.filter((c) => c.result!.health && c.health!.includes(c.result!.health))
      const best = rated.filter((c) => c.result!.health === c.health![0])
      const confusion = new Map<string, number>()
      for (const c of rated) {
        const k = `${HEALTH_LABEL[c.health![0]!]} → ${HEALTH_LABEL[String(c.result!.health)]}`
        confusion.set(k, (confusion.get(k) ?? 0) + 1)
      }
      // nicht bevorzugt an bevorzugt + nicht bevorzugt, nach Bon-Preis (ohne Rabatte)
      const shareOf = (pick: (c: (typeof rated)[number]) => string | null | undefined) => {
        let p = 0
        let n = 0
        for (const c of rated) {
          const h = pick(c)
          if (h === 'preferred') p += c.priceCents ?? 0
          else if (h === 'not_preferred') n += c.priceCents ?? 0
        }
        return p + n > 0 ? (n / (p + n)) * 100 : 0
      }
      out.push(
        `${v}/${r} Gesundheit: ${ok.length}/${rated.length} zulässig (${((ok.length / rated.length) * 100).toFixed(1)} %), ${best.length} = beste Einstufung; ` +
          `nicht bevorzugt ${shareOf((c) => c.result!.health).toFixed(1)} % (Referenz ${shareOf((c) => c.health![0]).toFixed(1)} %)`,
      )
      out.push(`${v}/${r} Gesundheit, Referenz → Modell: ${[...confusion].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ')}`)
      // Sicherheit der Gesundheit: Wie die App entscheidet (decideHealth), je Schwelle offen / sicher falsch.
      const withConf = rated.filter((c) => typeof c.result!.healthConfidence === 'number')
      if (withConf.length > 0) {
        const allowed = (c: (typeof rated)[number]) => c.result!.health != null && c.health!.includes(c.result!.health)
        const open = (c: (typeof rated)[number], th: number) =>
          decideHealth({ health: c.result!.health ?? null, healthConfidence: c.result!.healthConfidence ?? null }, { minConfidence: th, nameSource: c.nameSource })?.health == null
        const parts = HEALTH_THRESHOLDS.map((th) => {
          const o = withConf.filter((c) => open(c, th))
          const sureWrong = withConf.filter((c) => !open(c, th) && !allowed(c))
          return `${th}: offen ${o.length} (Grenzfall ${o.filter((c) => c.health!.length > 1).length}, Name vermutet ${o.filter((c) => c.nameSource === 'guess').length}, Vorschlag falsch ${o.filter((c) => !allowed(c)).length}), sicher falsch ${sureWrong.length}`
        })
        out.push(`${v}/${r} Gesundheit offen je Schwelle: ${parts.join('; ')}`)
        const grenz = withConf.filter((c) => c.health!.length > 1)
        out.push(`${v}/${r}   Grenzfälle der Referenz: ${grenz.map((c) => `"${c.rawText}" ${c.result!.healthConfidence!.toFixed(2)}`).join(', ')}`)
        const th = config.ai.healthMinConfidence
        for (const c of withConf.filter((c) => open(c, th) || c.result!.healthConfidence! < 0.9)) {
          out.push(
            `${v}/${r}   ${open(c, th) ? 'offen' : 'sicher'} bei ${th}: "${c.rawText}" | ${c.name}${c.nameSource === 'guess' ? ' (vermutet)' : ''} → ${HEALTH_LABEL[String(c.result!.health)]} ${c.result!.healthConfidence!.toFixed(2)}, zulässig: ${c.health!.map((h) => HEALTH_LABEL[h]).join(' / ')}`,
          )
        }
      }
      for (const c of rated.filter((c) => !(c.result!.health && c.health!.includes(c.result!.health)))) {
        out.push(`${v}/${r}   falsch: "${c.rawText}" | ${c.name} → ${HEALTH_LABEL[String(c.result!.health)]}, zulässig: ${c.health!.map((h) => HEALTH_LABEL[h]).join(' / ')}`)
      }
      // Produktart: vorhanden, ohne Ziffern, und gleiches Produkt → gleicher Begriff
      const typed = cases.filter((c) => c.result?.productType !== undefined)
      const missing = typed.filter((c) => !c.result!.productType)
      const digits = typed.filter((c) => /\d|%/.test(c.result!.productType ?? ''))
      const groups = new Map<string, typeof typed>()
      for (const c of typed) if (c.productGroup) groups.set(c.productGroup, [...(groups.get(c.productGroup) ?? []), c])
      const multi = [...groups].filter(([, list]) => list.length > 1)
      const same = multi.filter(([, list]) => new Set(list.map((c) => typeKey(c.result!.productType))).size === 1)
      out.push(
        `${v}/${r} Produktart: ${typed.length - missing.length}/${typed.length} gesetzt, ${digits.length} mit Ziffern; einheitlich ${same.length}/${multi.length} Produkte mit mehreren Käufen`,
      )
      for (const [g, list] of multi) {
        const terms = [...new Set(list.map((c) => c.result!.productType ?? '–'))]
        out.push(`${v}/${r}   ${terms.length === 1 ? '=' : '≠'} ${g}: ${terms.join(' | ')}`)
      }
      if (flagAll) for (const c of typed) out.push(`${v}/${r}   "${c.rawText}" → ${c.result!.productType ?? '–'} · ${HEALTH_LABEL[String(c.result!.health)]}`)
    }
  }
  if (out.length) {
    console.log('\nGesundheit, Produktart und Kosten:')
    for (const l of out) console.log('  ' + l)
  }
}

const args = parseArgs(process.argv.slice(2))
const flagAll = args.flags.has('alle')
switch (args.command) {
  case 'run':
    await runCommand(args)
    break
  case 'score':
    scoreCommand(args.flags)
    break
  case 'variants':
    for (const [name, v] of Object.entries(VARIANTS)) console.log(`${name.padEnd(18)} ${v.description}`)
    break
  default:
    console.log(`Aufruf:
  bun scripts/eval-classify.ts variants
  bun scripts/eval-classify.ts run --variant <name> --max-calls <n> [--source truth|db] [--db <datei>] [--names <lesevariante>] [--run <n>] [--only <bons>]
  bun scripts/eval-classify.ts score [--variant <name>] [--alle]
Testdaten: ${evalDir} (EVAL_DIR)`)
}
