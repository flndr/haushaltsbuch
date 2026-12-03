// Gemeinsame Teile der Bewertungsskripte: Ordner, Referenzdaten, Aufrufparameter.
// Die Testdaten liegen außerhalb des Repositorys in EVAL_DIR (Standard data/eval/), siehe docs/BEWERTUNG.md.
import fs from 'node:fs'
import path from 'node:path'
import type { TruthReceipt } from '../server/eval-score.ts'

export const evalDir = path.resolve(process.env.EVAL_DIR?.trim() || 'data/eval')

export function loadTruth(): TruthReceipt[] {
  const file = path.join(evalDir, 'wahrheit.json')
  if (!fs.existsSync(file)) fail(`Referenzdaten fehlen: ${file} (EVAL_DIR setzen, siehe docs/BEWERTUNG.md)`)
  const receipts = (JSON.parse(fs.readFileSync(file, 'utf8')) as { receipts: TruthReceipt[] }).receipts
  for (const r of receipts) {
    if (!r.foto) fail(`In wahrheit.json fehlt "foto" bei "${r.key}"`)
  }
  return receipts
}

/** Geprüfte Summen und Preise (erwartet.json), falls vorhanden – zum Abgleich mit wahrheit.json. */
export function loadExpected(): Record<string, { total: number; date: string | null; prices: number[] }> {
  const file = path.join(evalDir, 'erwartet.json')
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}
}

/** Warnt, wenn wahrheit.json und erwartet.json bei Summe oder Preisen nicht übereinstimmen. */
export function checkTruthConsistency(truth: TruthReceipt[]): void {
  const expected = loadExpected()
  for (const r of truth) {
    const e = expected[r.key]
    if (!e) continue
    const prices = r.lines.map((l) => l.priceCents)
    if (e.total !== r.total || JSON.stringify(e.prices) !== JSON.stringify(prices)) {
      console.warn(`Achtung: "${r.key}" weicht zwischen wahrheit.json und erwartet.json ab`)
    }
  }
}

export interface Args {
  command: string | undefined
  flags: Map<string, string | true>
}

export function parseArgs(argv: string[]): Args {
  const flags = new Map<string, string | true>()
  let command: string | undefined
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (a.startsWith('--')) {
      const next = argv[i + 1]
      if (next !== undefined && !next.startsWith('--')) {
        flags.set(a.slice(2), next)
        i++
      } else flags.set(a.slice(2), true)
    } else if (!command) command = a
  }
  return { command, flags }
}

export function flag(args: Args, name: string): string | undefined {
  const v = args.flags.get(name)
  return typeof v === 'string' ? v : undefined
}

export function intFlag(args: Args, name: string, fallback?: number): number | undefined {
  const v = flag(args, name)
  if (v === undefined) return fallback
  const n = Number(v)
  if (!Number.isInteger(n) || n < 0) fail(`--${name} muss eine ganze Zahl sein`)
  return n
}

export function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

/** Läufe eines Verzeichnisses: r1, r2, … aufsteigend. */
export function runDirs(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir)
    .filter((d) => /^r\d+$/.test(d))
    .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))
}

export function selectReceipts<T extends { key: string }>(receipts: T[], only: string | undefined): T[] {
  if (!only) return receipts
  const wanted = only.split(',').map((s) => s.trim())
  return receipts.filter((r) => wanted.some((w) => r.key.startsWith(w)))
}

export const usd = (n: number) => (Number.isNaN(n) ? '?' : n.toFixed(4))
