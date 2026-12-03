// Bewertungswerkzeug für das Lesen der Bons. Ruft dieselbe Funktion wie die App auf und misst
// gegen die Referenzdaten in EVAL_DIR (Standard data/eval/, Format in docs/BEWERTUNG.md).
//
//   bun scripts/eval-extraction.ts variants
//   bun scripts/eval-extraction.ts run --variant <name> --max-calls <n> [--run <n>] [--only "1,3"] [--par 2]
//   bun scripts/eval-extraction.ts score [--variant <name>] [--run <n>] [--details] [--json]
//
// "run" speichert jedes Ergebnis unter runs/<variante>/r<lauf>/<schlüssel>.json und überspringt
// vorhandene Dateien; "score" wertet nur gespeicherte Läufe aus und ruft kein Modell auf.
// Der API-Key kommt wie in der App aus der Umgebung (.env) und wird nie ausgegeben.
import fs from 'node:fs'
import path from 'node:path'
import { judgeAlone, readOptionsFromConfig, readReceipt, type ReceiptReading, type ReceiptReadOptions } from '../server/ai.ts'
import { config } from '../server/config.ts'
import { aggregate, scoreReceipt, type ReceiptScore, type RunCall, type RunFile } from '../server/eval-score.ts'
import { normalizePhoto } from '../server/image.ts'
import {
  checkTruthConsistency,
  evalDir,
  fail,
  flag,
  intFlag,
  loadTruth,
  parseArgs,
  runDirs,
  selectReceipts,
  usd,
} from './eval-common.ts'

interface Variant {
  description: string
  options: () => ReceiptReadOptions
}

const openai = (model: string, extra: Partial<ReceiptReadOptions> = {}): ReceiptReadOptions => ({
  provider: 'openai',
  apiKey: config.ai.apiKey,
  model,
  rereadModel: null,
  ...extra,
})

// Alle Varianten lesen mit Schema und Prompt v3 aus server/ai.ts.
const VARIANTS: Record<string, Variant> = {
  app: { description: 'Einstellungen aus der .env, genau wie die App', options: readOptionsFromConfig },
  mock: {
    description: 'Mock ohne Modell (prüft nur das Werkzeug)',
    options: () => ({ provider: 'mock', model: 'mock', rereadModel: 'mock-nachlesen' }),
  },
  'terra-nachlesen': {
    description: 'Standard: gpt-6.1-terra (low), bei Auffälligkeiten liest gpt-6.2-astra nach',
    options: () => openai('gpt-6.1-terra', { reasoning: 'low', rereadModel: 'gpt-6.2-astra' }),
  },
  terra: { description: 'gpt-6.1-terra (low) ohne Nachlesen', options: () => openai('gpt-6.1-terra', { reasoning: 'low' }) },
  astra: { description: 'gpt-6.2-astra ohne Nachlesen', options: () => openai('gpt-6.2-astra') },
  gpt54: { description: 'gpt-5.4 ohne Nachlesen', options: () => openai('gpt-5.4') },
}

const runsDir = path.join(evalDir, 'runs')

async function runCommand(args: ReturnType<typeof parseArgs>): Promise<void> {
  const name = flag(args, 'variant') ?? fail('Bitte --variant angeben (Liste: variants)')
  const variant = VARIANTS[name] ?? fail(`Unbekannte Variante "${name}" (Liste: variants)`)
  const options = variant.options()
  const maxCalls = intFlag(args, 'max-calls')
  if (maxCalls === undefined && options.provider !== 'mock') fail('Bitte --max-calls angeben: höchstens so viele Modellaufrufe')
  const runNo = intFlag(args, 'run', 1)!
  const par = Math.max(1, intFlag(args, 'par', 2)!)
  const truth = selectReceipts(loadTruth(), flag(args, 'only'))
  checkTruthConsistency(truth)
  const outDir = path.join(runsDir, name, `r${runNo}`)
  fs.mkdirSync(outDir, { recursive: true })

  let callsLeft = maxCalls ?? Number.POSITIVE_INFINITY
  let spent = 0
  const queue = [...truth]
  async function worker() {
    for (let r = queue.shift(); r; r = queue.shift()) {
      const target = path.join(outDir, `${r.key}.json`)
      if (fs.existsSync(target)) {
        console.log(`${r.key}: schon vorhanden`)
        continue
      }
      if (callsLeft < 1) {
        console.log(`${r.key}: übersprungen, --max-calls erreicht`)
        continue
      }
      callsLeft--
      const image = await normalizePhoto(fs.readFileSync(path.join(evalDir, 'fotos', r.foto)))
      try {
        // Ein Foto ist hier ein ganzer Bon; das Nachlesen zählt gegen --max-calls.
        const mayReread = () => {
          if (callsLeft < 1) return false
          callsLeft--
          return true
        }
        const reading = await readReceipt(image, r.foto, options, judgeAlone, mayReread)
        const calls: RunCall[] = reading.calls.map((c) => ({ role: c.role, model: c.model, ms: c.ms, usage: c.usage }))
        const file: RunFile & Record<string, unknown> = {
          variant: name,
          run: runNo,
          key: r.key,
          foto: r.foto,
          createdAt: new Date().toISOString(),
          model: reading.model,
          ms: calls.reduce((a, c) => a + c.ms, 0),
          calls,
          reread: reading.reread,
          output: reading.extraction,
          other: reading.other,
          warnings: reading.calls.flatMap((c) => c.warnings),
        }
        fs.writeFileSync(target, JSON.stringify(file, null, 1))
        const s = scoreReceipt(r, file)
        spent += s.cost
        console.log(
          `${r.key}: ${(s.ms / 1000).toFixed(1)} s, ${s.calls} Aufruf(e), $${usd(s.cost)}, Preise ${s.pricesExact ? 'exakt' : 'ABWEICHUNG'}, Summe ${s.totalOk ? 'ok' : 'FALSCH'}${rereadNote(reading.reread)}${cacheNote(calls)}`,
        )
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        console.log(`${r.key}: FEHLER ${message.slice(0, 300)}`)
        fs.writeFileSync(path.join(outDir, `${r.key}.error.txt`), message)
      }
    }
  }
  await Promise.all(Array.from({ length: par }, worker))
  console.log(`\nKosten dieses Aufrufs: $${usd(spent)}`)
  printTable([name], runNo)
}

function rereadNote(reread: ReceiptReading['reread']): string {
  if (!reread) return ''
  return `, nachgelesen (${reread.reasons.join(', ')}; gilt: ${reread.winner}${reread.error ? '; FEHLER beim Nachlesen' : ''})`
}

/** Zeigt geschriebene oder gelesene Cache-Tokens, damit die Wirkung von promptCacheOptions sichtbar ist. */
function cacheNote(calls: RunCall[]): string {
  const write = calls.reduce((a, c) => a + (c.usage?.inputTokenDetails?.cacheWriteTokens ?? 0), 0)
  const read = calls.reduce((a, c) => a + (c.usage?.inputTokenDetails?.cacheReadTokens ?? 0), 0)
  return `, Cache geschrieben ${write} / gelesen ${read} Tokens`
}

function scoresFor(variant: string, run?: number): ReceiptScore[] {
  const truth = loadTruth()
  const dir = path.join(runsDir, variant)
  const scores: ReceiptScore[] = []
  for (const r of runDirs(dir)) {
    if (run !== undefined && r !== `r${run}`) continue
    for (const t of truth) {
      const file = path.join(dir, r, `${t.key}.json`)
      if (fs.existsSync(file)) scores.push(scoreReceipt(t, JSON.parse(fs.readFileSync(file, 'utf8')) as RunFile))
    }
  }
  return scores
}

function printTable(variants: string[], run?: number): Array<Record<string, unknown>> {
  const rows: Array<Record<string, unknown>> = []
  console.log(
    '| Variante | Läufe | Bons | Preise exakt | Summe | Datum richtig/markiert/falsch | Lesefehler | Kürzel verpasst | Namen falsch (davon unmarkiert) | unnötig unsicher | Zeilenart | nachgelesen (gewonnen) | Ø s / max s | $/Bon |',
  )
  console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|')
  for (const v of variants) {
    const scores = scoresFor(v, run)
    if (scores.length === 0) continue
    const a = aggregate(scores)
    const runs = run !== undefined ? 1 : runDirs(path.join(runsDir, v)).length
    rows.push({ variant: v, runs, ...a })
    console.log(
      `| ${v} | ${runs} | ${a.receipts} | ${a.pricesExact}/${a.receipts} | ${a.totalOk}/${a.receipts} | ${a.dateOk}/${a.dateMarked}/${a.dateBad} | ${a.rawMisread} | ${a.names.V} | ${a.names.F} (${a.wrongUnflagged}) | ${a.flagsUseless} | ${a.kindTotal ? `${a.kindOk}/${a.kindTotal}` : '–'} | ${a.rereads} (${a.rereadWins}) | ${(a.msAvg / 1000).toFixed(1)} / ${(a.msMax / 1000).toFixed(1)} | ${usd(a.costPerReceipt)} |`,
    )
  }
  return rows
}

function scoreCommand(args: ReturnType<typeof parseArgs>): void {
  const only = flag(args, 'variant')
  const run = intFlag(args, 'run')
  const variants = only ? [only] : fs.existsSync(runsDir) ? fs.readdirSync(runsDir).filter((d) => fs.statSync(path.join(runsDir, d)).isDirectory()).sort() : []
  const rows = printTable(variants, run)
  if (args.flags.has('details')) {
    for (const v of variants) {
      for (const s of scoresFor(v, run)) {
        console.log(`\n== ${v} · ${s.key}: Preise ${s.pricesExact ? 'exakt' : 'ABWEICHUNG'}, Summe ${s.totalOk ? 'ok' : 'FALSCH'}, Datum ${s.date}, Namen ${JSON.stringify(s.names)}, $${usd(s.cost)}`)
        for (const d of s.details) console.log('   ' + d)
      }
    }
  }
  if (args.flags.has('json')) {
    fs.writeFileSync(path.join(runsDir, 'summary.json'), JSON.stringify(rows, null, 1))
    console.log(`\nGeschrieben: ${path.join(runsDir, 'summary.json')}`)
  }
}

const args = parseArgs(process.argv.slice(2))
switch (args.command) {
  case 'run':
    await runCommand(args)
    break
  case 'score':
    scoreCommand(args)
    break
  case 'variants':
    for (const [name, v] of Object.entries(VARIANTS)) console.log(`${name.padEnd(22)} ${v.description}`)
    break
  default:
    console.log(`Aufruf:
  bun scripts/eval-extraction.ts variants
  bun scripts/eval-extraction.ts run --variant <name> --max-calls <n> [--run <n>] [--only "1,3"] [--par 2]
  bun scripts/eval-extraction.ts score [--variant <name>] [--run <n>] [--details] [--json]
Testdaten: ${evalDir} (EVAL_DIR)`)
}
