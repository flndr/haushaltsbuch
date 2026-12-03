import path from 'node:path'
import { timeZoneFromEnv } from './timezone.ts'

function env(name: string): string | undefined {
  const v = process.env[name]?.trim()
  return v ? v : undefined
}

function num(name: string, fallback: number): number {
  const v = env(name)
  if (v === undefined) return fallback
  const n = Number(v)
  if (!Number.isFinite(n)) throw new Error(`${name} muss eine Zahl sein, ist aber "${v}"`)
  return n
}

function oneOf<T extends string>(name: string, allowed: readonly T[], fallback: T): T {
  const v = env(name)
  if (v === undefined) return fallback
  if (!allowed.includes(v as T)) {
    throw new Error(`${name} muss eines von ${allowed.join(', ')} sein, ist aber "${v}"`)
  }
  return v as T
}

export const PROVIDERS = ['openai', 'openai-compatible', 'mock'] as const
export type Provider = (typeof PROVIDERS)[number]

const provider = oneOf('AI_PROVIDER', PROVIDERS, 'openai')

export const REASONING_LEVELS = ['provider-default', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const
export type ReasoningLevel = (typeof REASONING_LEVELS)[number]

/** Standard beim Lesen mit OpenAI: gpt-6.1-terra mit wenig Nachdenken (gemessen, docs/PLAN.md Abschnitt 1). */
const DEFAULT_VISION_MODEL = 'gpt-6.1-terra'
const DEFAULT_REREAD_MODEL = 'gpt-6.2-astra'
/** Standard beim Einordnen mit OpenAI: gpt-6-luna mit Decisions als Gegenprobe (gemessen, PLAN.md Abschnitt 3). */
const DEFAULT_CLASSIFY_MODEL = 'gpt-6-luna'
export const CLASSIFIERS = ['llm', 'decisions', 'both'] as const
/** Im Mock wird das Nachlesen nur nachgestellt (kostenlos). */
export const MOCK_REREAD_MODEL = 'mock-nachlesen'
/**
 * Sucht die Zeilen auf dem Foto (PLAN.md Abschnitt 21). Nur gemessene Modelle: gpt-6-luna verrutscht um
 * ganze Zeilen, und das fällt der Prüfung der Antwort nicht auf (shared/line-positions.ts).
 */
const DEFAULT_LOCATE_MODEL = 'gpt-6.1-terra'
export const MOCK_LOCATE_MODEL = 'mock-lage'

/** Nicht gesetzt = Standard des Anbieters; gesetzt, aber leer = Nachlesen aus. */
function rereadModel(): string | null {
  const raw = process.env.AI_REREAD_MODEL
  if (raw !== undefined) return raw.trim() || null
  if (provider === 'openai') return DEFAULT_REREAD_MODEL
  if (provider === 'mock') return MOCK_REREAD_MODEL
  return null
}

/** Wie `rereadModel`: nicht gesetzt = Standard des Anbieters (lokale Modelle: aus, nicht gemessen); leer = aus. */
function locateModel(): string | null {
  const raw = process.env.AI_LOCATE_MODEL
  if (raw !== undefined) return raw.trim() || null
  if (provider === 'openai') return DEFAULT_LOCATE_MODEL
  if (provider === 'mock') return MOCK_LOCATE_MODEL
  return null
}

const visionModel = env('AI_VISION_MODEL') ?? (provider === 'openai' ? DEFAULT_VISION_MODEL : undefined)

/** So viele Fotos verarbeitet die Warteschlange ohne AI_PARALLEL gleichzeitig. */
export const PARALLEL_DEFAULT = 3
/** Obergrenze für AI_PARALLEL: mehr bringt für einen Haushalt nichts, nur eher „zu viele Anfragen“. */
export const PARALLEL_MAX = 8

/**
 * AI_PARALLEL: ganze Zahl von 1 bis `PARALLEL_MAX`; nicht gesetzt oder leer = `PARALLEL_DEFAULT`. Ein
 * ungültiger Wert bricht den Start nicht ab: Es gilt der Standard, `warning` sagt warum (fürs Log).
 */
export function parallelSetting(raw: string | undefined): { value: number; warning: string | null } {
  const v = raw?.trim()
  if (!v) return { value: PARALLEL_DEFAULT, warning: null }
  const n = Number(v)
  if (Number.isInteger(n) && n >= 1 && n <= PARALLEL_MAX) return { value: n, warning: null }
  return {
    value: PARALLEL_DEFAULT,
    warning: `AI_PARALLEL="${v}" ist ungültig (erlaubt ist eine ganze Zahl von 1 bis ${PARALLEL_MAX}), es gilt ${PARALLEL_DEFAULT}.`,
  }
}

const parallel = parallelSetting(process.env.AI_PARALLEL)
if (parallel.warning) console.warn(parallel.warning)

/**
 * DEMO_TODAY=YYYY-MM-DD: festes „heute“ für Vorführdaten (scripts/demo-data.ts, scripts/landing-screens.ts), damit
 * Übersicht und Prognosen mitten im Monat stehen. Gilt nur im Mock (`provider` mock); sonst und bei einem
 * ungültigen Datum gilt das echte Datum, `warning` sagt warum (fürs Log).
 */
export function demoTodaySetting(raw: string | undefined, provider: Provider): { value: string | null; warning: string | null } {
  const v = raw?.trim()
  if (!v) return { value: null, warning: null }
  if (provider !== 'mock') return { value: null, warning: `DEMO_TODAY gilt nur mit AI_PROVIDER=mock und wird übergangen.` }
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v)
  const day = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null
  if (!day || day.toISOString().slice(0, 10) !== v) {
    return { value: null, warning: `DEMO_TODAY="${v}" ist kein Datum (JJJJ-MM-TT) und wird übergangen.` }
  }
  return { value: v, warning: null }
}

const demoToday = demoTodaySetting(process.env.DEMO_TODAY, provider)
if (demoToday.warning) console.warn(demoToday.warning)

export const config = {
  port: num('PORT', 3000),
  host: env('HOST') ?? '0.0.0.0',
  dataDir: path.resolve(env('DATA_DIR') ?? './data'),
  production: process.env.NODE_ENV === 'production',
  /** Zeitzone für „heute“ und den Tag des Hochladens (TZ, Standard Europe/Berlin). */
  timeZone: timeZoneFromEnv(),
  /** Nur im Mock: festes „heute“ (DEMO_TODAY) statt des echten Datums; null = echtes Datum. */
  demoToday: demoToday.value,
  ai: {
    provider,
    /** OpenAI: OPENAI_API_KEY. Kompatible Server (z. B. Ollama): AI_API_KEY, oft beliebig. */
    apiKey: env('OPENAI_API_KEY') ?? env('AI_API_KEY'),
    baseUrl: env('AI_BASE_URL'),
    visionModel,
    /** Wie viel das Lesemodell nachdenkt. Standard bei OpenAI: low; sonst Standard des Modells. */
    visionReasoning: oneOf('AI_VISION_REASONING', REASONING_LEVELS, provider === 'openai' ? 'low' : 'provider-default'),
    /** Liest ein Foto bei Auffälligkeiten (Summe, unsicherer Preis, fehlende Summe) unabhängig neu; null = aus. */
    rereadModel: rereadModel(),
    /** Sucht für Fotos mit offenen Fragen die Lage der Zeilen (Markierung beim Prüfen); null = aus. */
    locateModel: locateModel(),
    /** Sprachmodell fürs Einordnen. Standard bei OpenAI: gpt-6-luna; sonst dasselbe wie AI_VISION_MODEL. */
    classifyModel: env('AI_CLASSIFY_MODEL') ?? (provider === 'openai' ? DEFAULT_CLASSIFY_MODEL : visionModel),
    /**
     * llm = Sprachmodell, decisions = OpenAI Decisions API, both = Sprachmodell mit Decisions als
     * Gegenprobe (Standard). Ohne OpenAI gilt immer llm.
     */
    classifier: oneOf('CLASSIFIER', CLASSIFIERS, 'both'),
    decisionModel: env('DECISION_MODEL') ?? 'gpt-6-luna',
    /** Ab dieser Sicherheit wird ohne Rückfrage zugeordnet; darunter kommt die Position mit Vorschlag in die Prüfliste. */
    minConfidence: num('CLASSIFY_MIN_CONFIDENCE', 0.7),
    /**
     * Dasselbe für die Gesundheit (PLAN.md Abschnitt 15): darunter bleibt sie offen, mit Vorschlag in der
     * Prüfliste. Gemessen mit scripts/eval-classify.ts.
     */
    healthMinConfidence: num('HEALTH_MIN_CONFIDENCE', 0.7),
    /**
     * So viele Fotos liest und ordnet die Warteschlange gleichzeitig ein (AI_PARALLEL, Standard 3). Zugeordnet
     * wird trotzdem eins nach dem anderen in Upload-Reihenfolge (worker.ts).
     */
    parallel: parallel.value,
    /** Nur im Mock und nur zum Ausprobieren: so viele Millisekunden dauert das Nachtragen je Bon (Fortschritt ansehen). */
    mockRateDelayMs: num('MOCK_RATE_DELAY_MS', 0),
  },
}

/** Bricht mit einer verständlichen Meldung ab, wenn die KI-Einstellungen unvollständig sind. */
export function assertAiConfig(): void {
  const ai = config.ai
  if (ai.provider === 'mock') return
  const missing: string[] = []
  if (!ai.visionModel) missing.push('AI_VISION_MODEL')
  if (ai.provider === 'openai' && !ai.apiKey) missing.push('OPENAI_API_KEY')
  if (ai.provider === 'openai-compatible' && !ai.baseUrl) missing.push('AI_BASE_URL')
  if (ai.classifier === 'decisions' && ai.provider !== 'openai') {
    throw new Error('CLASSIFIER=decisions funktioniert nur mit AI_PROVIDER=openai')
  }
  if (missing.length > 0) {
    throw new Error(`In der .env fehlt: ${missing.join(', ')} (siehe .env.example)`)
  }
}
