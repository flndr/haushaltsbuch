// Alles, was ein Modell anspricht: Bon lesen (Vision) und Positionen klassifizieren.
// Modell und Optionen kommen als Parameter (Standard: aus der .env), damit das Bewertungswerkzeug
// (scripts/eval-*.ts) dieselben Funktionen mit anderen Modellen aufrufen kann.
import fs from 'node:fs'
import path from 'node:path'
import { createOpenAI } from '@ai-sdk/openai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import {
  APICallError,
  experimental_decide,
  generateText,
  NoObjectGeneratedError,
  Output,
  RetryError,
  type FilePart,
  type LanguageModel,
  type LanguageModelUsage,
} from 'ai'
import { z } from 'zod'
import { POSITION_MAX } from '../shared/line-positions.ts'
import { displayText } from '../shared/text.ts'
import type { ApiCallKind, DateStatus, Health, LineKind, MerchantType, NameSource, PriceStatus, RereadReason, TextStatus } from '../shared/types.ts'
import { config, MOCK_LOCATE_MODEL, MOCK_REREAD_MODEL, type Provider, type ReasoningLevel } from './config.ts'
import type { CategoryRow } from './db.ts'
import { normalizeKind } from './lines.ts'
import {
  addDays,
  checkReading,
  dayInZone,
  decideCategory,
  deriveReadStatus,
  eurosToCents,
  preferReread,
  rereadReasons,
  type ClassifierMode,
  type Line,
  type ReadingCheck,
  type Vote,
} from './logic.ts'
import { EXCLUDED_AREA, OTHER_CATEGORY_KEY } from './migrations.ts'
import type { Usage } from './pricing.ts'

/**
 * Ein Modellaufruf mit den gemeldeten Tokens (null = unbekannt). Die Funktionen hier melden ihre
 * Aufrufe nur; gespeichert werden sie im Ablauf der App (server/usage.ts), damit die
 * Bewertungsskripte nie in der Datenbank landen.
 */
export interface ModelCall {
  kind: ApiCallKind
  model: string
  usage: Usage | null
  failed: boolean
}

/** Tokens eines gescheiterten Aufrufs, falls das Modell trotzdem geantwortet hat (z. B. Antwort passt nicht zum Schema). */
export function usageOfError(err: unknown): Usage | null {
  return NoObjectGeneratedError.isInstance(err) ? (err.usage ?? null) : null
}

/**
 * Kurze deutsche Meldung für einen gescheiterten Modellaufruf, zum Anzeigen in der Oberfläche
 * (Nachtragen). Der vollständige Fehler gehört ins Server-Log.
 */
export function modelErrorText(err: unknown): string {
  const e = RetryError.isInstance(err) ? err.lastError : err
  if (APICallError.isInstance(e)) {
    const status = e.statusCode
    if (status === undefined) return 'Modell nicht erreichbar'
    if (status === 401 || status === 403) return 'API-Schlüssel abgelehnt'
    if (status === 429) {
      // OpenAI meldet aufgebrauchtes Guthaben ebenfalls mit 429, aber mit eigenem Code.
      if (`${e.responseBody ?? ''}`.includes('insufficient_quota')) return 'Guthaben beim Anbieter aufgebraucht'
      return 'Zu viele Anfragen oder Guthaben aufgebraucht'
    }
    if (status >= 500) return 'Modell gerade gestört'
    return `Modell lehnt die Anfrage ab (HTTP ${status})`
  }
  if (NoObjectGeneratedError.isInstance(e)) return 'Antwort des Modells unbrauchbar'
  return 'Modell hat nicht geantwortet'
}

/**
 * Text für ein Foto, dessen Lesen gescheitert ist: bei einem Fehler des Modellaufrufs die kurze Meldung
 * aus `modelErrorText`, nach Wiederholungen mit der Zahl der Versuche; sonst der Fehlertext selbst.
 */
export function readFailureText(err: unknown): string {
  if (RetryError.isInstance(err)) return `${modelErrorText(err)} (${err.errors.length} Versuche)`
  if (APICallError.isInstance(err) || NoObjectGeneratedError.isInstance(err)) return modelErrorText(err)
  return err instanceof Error ? err.message.slice(0, 300) : String(err)
}

/** Ein gescheiterter Modellaufruf fürs Log: HTTP-Status und Meldung des Anbieters; null bei anderen Fehlern. */
export function modelErrorLog(err: unknown): string | null {
  const e = RetryError.isInstance(err) ? err.lastError : err
  if (!APICallError.isInstance(e)) return null
  return `${e.statusCode ? `HTTP ${e.statusCode}: ` : ''}${e.message.slice(0, 300)}`
}

/**
 * Wiederholungen je Modellaufruf. Das AI SDK wiederholt selbst (`maxRetries`, Standard 2), und zwar bei
 * HTTP 408, 409, 429 und 5xx und bei Netzfehlern (auch Zeitüberschreitung beim Verbinden), mit wachsender
 * Pause (2 s, 4 s, 8 s); nennt der Anbieter eine Wartezeit (`retry-after-ms`, `retry-after`) unter 60 s,
 * gilt diese. Siehe node_modules/ai/docs/03-ai-sdk-core/25-settings.mdx. Hier nur eine Wiederholung mehr,
 * weil die Warteschlange mehrere Fotos gleichzeitig liest (AI_PARALLEL) und dann eher an die Grenzen
 * des Kontos stößt. Erst danach scheitert der Aufruf.
 */
export const MODEL_RETRIES = 3

/** HTTP-Status, bei denen das AI SDK erneut versucht (wie `isRetryableStatusCode` im SDK). */
const retryableStatus = (status: number) => status === 408 || status === 409 || status === 429 || status >= 500

/**
 * fetch für die Modellaufrufe: schreibt vorübergehende Fehler ins Log, damit sichtbar wird, wenn das
 * Konto an seine Grenzen kommt. Wiederholt wird nicht hier, sondern im AI SDK (`MODEL_RETRIES`).
 */
function loggingFetch(base: typeof globalThis.fetch = globalThis.fetch): typeof globalThis.fetch {
  const wrapped = async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    try {
      const res = await base(input, init)
      if (retryableStatus(res.status)) {
        const wait = res.headers.get('retry-after-ms') ? `${res.headers.get('retry-after-ms')} ms` : res.headers.get('retry-after') ? `${res.headers.get('retry-after')} s` : null
        console.warn(`Modellaufruf: HTTP ${res.status}${res.status === 429 ? ' (zu viele Anfragen)' : ''}${wait ? `, Wartezeit laut Anbieter ${wait}` : ''}`)
      }
      return res
    } catch (err) {
      console.warn(`Modellaufruf: keine Antwort (${errorMessage(err)})`)
      throw err
    }
  }
  return Object.assign(wrapped, { preconnect: base.preconnect }) as typeof globalThis.fetch
}

export interface ProviderSettings {
  provider: Provider
  apiKey?: string
  baseUrl?: string
  /** Nur für Tests: eigener fetch statt des Netzes (Anfragen mitlesen, ohne Modell und Kosten). */
  fetch?: typeof globalThis.fetch
}

function providerFromConfig(): ProviderSettings {
  return { provider: config.ai.provider, apiKey: config.ai.apiKey, baseUrl: config.ai.baseUrl }
}

function languageModel(settings: ProviderSettings, modelId: string): LanguageModel {
  if (settings.provider === 'openai-compatible') {
    const provider = createOpenAICompatible({
      name: 'lokal',
      baseURL: settings.baseUrl!,
      apiKey: settings.apiKey ?? 'lokal',
      supportsStructuredOutputs: true,
      fetch: loggingFetch(settings.fetch),
    })
    return provider(modelId)
  }
  return createOpenAI({ apiKey: settings.apiKey, baseURL: settings.baseUrl, fetch: loggingFetch(settings.fetch) })(modelId)
}

// ---- Lesen (Schema v3) -------------------------------------------------------

const LINE_KINDS = ['item', 'discount', 'deposit', 'deposit_return'] as const satisfies readonly LineKind[]
const NAME_SOURCES = ['printed', 'expanded', 'guess', 'unknown'] as const satisfies readonly NameSource[]
const TEXT_STATUSES = ['ok', 'inferred', 'uncertain', 'unreadable'] as const satisfies readonly TextStatus[]
const PRICE_STATUSES = ['ok', 'uncertain', 'unreadable'] as const satisfies readonly PriceStatus[]
const DATE_STATUSES = ['ok', 'inferred', 'uncertain', 'missing'] as const satisfies readonly DateStatus[]
const MERCHANT_TYPES = [
  'supermarket',
  'drugstore',
  'bakery',
  'butcher',
  'gas_station',
  'beverage_store',
  'pharmacy',
  'other',
] as const satisfies readonly MerchantType[]

// Die Reihenfolge der Felder ist auch die Reihenfolge, in der das Modell sie erzeugt.
const lineSchema = z.object({
  kind: z
    .enum(LINE_KINDS)
    .describe(
      'item = gekaufter Artikel (auch Tragetasche, Tüte, Beutel); discount = Rabatt, Preisvorteil, Coupon, Aktions- oder Mengenrabatt (Preis negativ); deposit = Pfand für Flaschen, Dosen, Kästen, Becher (Preis positiv); deposit_return = Leergut, Pfandbon, Pfandrückgabe (Preis negativ)',
    ),
  rawText: z
    .string()
    .describe(
      'Text wie gedruckt, mit Packungsgröße, aber ohne Artikelnummer, ohne Mengenzeile und ohne Preis. Nicht korrigieren; ein fehlendes Zeichen als "?"',
    ),
  name: z.string().describe('Produktname für Menschen, siehe Regeln'),
  nameSource: z
    .enum(NAME_SOURCES)
    .describe(
      'printed = Bon-Text ist schon verständlich; expanded = Abkürzung oder Druckfehler eindeutig aufgelöst; guess = plausibel, aber nicht sicher; unknown = nicht auflösbar, name = rawText',
    ),
  quantity: z.number().nullable().describe('Stückzahl oder Gewicht, falls angegeben'),
  price: z.number().describe('Zeilenpreis ganz rechts in der Währung "currency"; Rabatte und Pfandrückgaben negativ'),
  textStatus: z
    .enum(TEXT_STATUSES)
    .describe(
      'ok = alle Zeichen sicher gelesen; inferred = einzelne Zeichen fehlen oder sind verdruckt, das Wort ist aber eindeutig; uncertain = Zeichen könnten auch anders lauten; unreadable = nicht lesbar',
    ),
  priceStatus: z.enum(PRICE_STATUSES).describe('ok = Preis sicher gelesen; uncertain = Ziffern könnten auch anders lauten; unreadable = nicht lesbar'),
  belongsTo: z
    .number()
    .int()
    .nullable()
    .describe(
      'nur bei discount und deposit: Index (ab 0, in "lines") der Artikelzeile, zu der die Zeile gehört; null, wenn unklar, bei Bezug auf den ganzen Einkauf und bei allen anderen Zeilenarten',
    ),
  appliesToReceipt: z.boolean().describe('true nur bei einem Rabatt, der für den ganzen Einkauf gilt (z. B. Coupon auf den Einkaufswert)'),
  note: z.string().nullable().describe('nur wenn textStatus oder priceStatus nicht ok ist oder nameSource = guess: kurz, was unklar ist'),
})

const extractionSchema = z.object({
  isReceipt: z.boolean().describe('false, wenn das Foto keinen Kassenzettel zeigt'),
  hasHeader: z.boolean().describe('true, wenn der Anfang des Bons (Händlername/Kopf) auf dem Foto zu sehen ist'),
  hasTotal: z.boolean().describe('true, wenn die Endsumme (SUMME/ZU ZAHLEN) auf dem Foto zu sehen ist'),
  merchant: z.string().nullable().describe('Name des Geschäfts, kurz, z. B. "REWE", "ALDI SÜD", "dm"'),
  merchantType: z
    .enum(MERCHANT_TYPES)
    .describe(
      'Art des Geschäfts: supermarket = Supermarkt oder Discounter; drugstore = Drogerie; bakery = Bäckerei; butcher = Metzgerei; gas_station = Tankstelle; beverage_store = Getränkemarkt; pharmacy = Apotheke; other = alles andere',
    ),
  dateText: z
    .string()
    .nullable()
    .describe('Kaufdatum Zeichen für Zeichen wie gedruckt, z. B. "21.11.26"; nicht gedruckte oder abgeschnittene Ziffern als "?". null, wenn kein Datum zu sehen ist'),
  date: z.string().nullable().describe('Kaufdatum als YYYY-MM-DD, nur wenn es auf dem Foto steht'),
  dateStatus: z
    .enum(DATE_STATUSES)
    .describe(
      'missing = kein Datum auf dem Foto (date = null); inferred = einzelne Zeichen fehlen, Datum trotzdem eindeutig; uncertain = Ziffern fehlen oder sind abgeschnitten, Datum ist die wahrscheinlichste Lesart',
    ),
  time: z.string().nullable().describe('Uhrzeit des Kaufs als HH:MM'),
  receiptNumber: z
    .string()
    .nullable()
    .describe('Bon-, Beleg- oder Rechnungsnummer, nur die Nummer (z. B. bei "Bon-Nr. 4711" → "4711"); null, wenn keine zu sehen ist'),
  tseTransactionNumber: z
    .string()
    .nullable()
    .describe('TSE-Transaktionsnummer ("TSE-Transaktion", "Transaktionsnummer", "TA-Nr."), nur die Nummer; null, wenn nicht zu sehen'),
  currency: z.string().describe('ISO-Code der Währung von "total" und allen "price", z. B. "EUR" oder "CZK"'),
  total: z.number().nullable().describe('Endsumme in der Währung "currency", z. B. 23.91'),
  lines: z.array(lineSchema),
})

export type Extraction = z.infer<typeof extractionSchema>
export type ExtractionLine = Extraction['lines'][number]

// Prompt v3 (gemessen in docs/PLAN.md Abschnitt 1) mit Zeilenart und Bezug per Index.
// Balance beachten (AGENTS.md): zu vorsichtig = Kürzel bleiben roh, zu forsch = erfundene Produkte.
const EXTRACTION_PROMPT = `Du liest ein Foto eines Kassenzettels aus (meist deutsch). Das Foto kann auch nur einen Teil eines langen Bons zeigen.

Zeilen:
- Gib jede Zeile mit Preis in der Reihenfolge von oben nach unten wieder, auch angeschnittene Zeilen am Bildrand.
- Mengen- und Gewichtszeilen ("2 x 0,99", "0,456 kg x 2,99 EUR/kg", "5x 0,95") gehören zum Artikel und sind keine eigene Zeile; die Menge kommt in "quantity". "price" ist immer der Zeilenpreis ganz rechts. Eine Mengenzeile wie "6 x 0,25" direkt über einer Pfandzeile gehört zur Pfandzeile.
- Rabatte, Preisvorteile und Coupons sind eigene Zeilen mit kind "discount" und negativem Preis. Pfand ist eine eigene Zeile mit kind "deposit"; Leergut, Pfandbon und Pfandrückgabe sind eigene Zeilen mit kind "deposit_return" und negativem Preis.
- Tragetaschen, Tüten und Beutel sind Artikel ("item"). Steht im Artikeltext nur ein Pfandbetrag (z. B. "Wasser 1L+0,25"), ist es trotzdem ein Artikel; das Pfand steht dann meist in einer eigenen Zeile.
- Keine Zeilen für Zwischensumme, Summe, Steuer, Zahlungsart, Rückgeld, Bonuspunkte oder Ersparnis-Zusammenfassungen wie "Aktionsersparnis", "Gesamter Preisvorteil" oder "Sie haben gespart".

Bezug von Rabatt und Pfand ("belongsTo"):
- Bei Rabatt- und Pfandzeilen gib in "belongsTo" den Index (ab 0, in deiner Liste "lines") der Artikelzeile an, zu der sie gehören. Der Artikel kann darüber oder darunter stehen. Achte auf Einrückung und darauf, wie die anderen Rabattzeilen auf diesem Bon angeordnet sind; bei Prozentrabatten passt der Betrag zum Preis des Artikels.
- Gilt ein Rabatt für den ganzen Einkauf, setze "appliesToReceipt" auf true und "belongsTo" auf null. Ist der Bezug nicht sicher erkennbar, setze "belongsTo" auf null – nicht raten.

Bon-Text und Lesestatus:
- "rawText" ist der Text, wie er gedruckt ist – mit Packungsgröße, aber ohne Artikelnummer, ohne Mengenzeile, ohne Preis und ohne Korrektur.
- textStatus und priceStatus betreffen nur das Entziffern der gedruckten Zeichen, nie die Bedeutung: Eine sicher gelesene, aber unverständliche Abkürzung ist "ok".
- Thermodrucker haben oft Fehler: Eine defekte Druckspalte lässt in vielen Zeilen an derselben Stelle ein Zeichen weg, manche Drucker drucken Umlaute falsch (z. B. "ll" statt "ü"). Ist das gemeinte Wort trotzdem eindeutig, ist textStatus "inferred".
- "uncertain" nur, wenn Zeichen auch anders lauten könnten (unscharf, verwischt, verdeckt). Bei unlesbarem Preis: price 0 und priceStatus "unreadable".

Produktname ("name"):
- Schreibe den Namen so, wie ihn ein Mensch auf einen Einkaufszettel schreiben würde: Abkürzungen ausgeschrieben, Druckfehler korrigiert, normale Groß- und Kleinschreibung, Marke behalten. Beispiele: "TK-PIZZA SAL." → "Tiefkühlpizza Salami", "Hä.Schenkel" → "Hähnchenschenkel", "Sonnenbl.Öl" → "Sonnenblumenöl", "Schlagsa." → "Schlagsahne", "Kart. festk." → "Kartoffeln festkochend". Fremdsprachige Namen auf Deutsch.
- Marken-, Siegel- oder Herkunftskürzel, die du nicht sicher kennst, lässt du unverändert im Namen stehen. Sie machen den Namen nicht unsicher, solange klar ist, welches Produkt es ist.
- nameSource "printed": der Bon-Text ist schon verständlich. "expanded": du hast Kürzel oder Druckfehler aufgelöst, und jeder Kundige würde sie genauso auflösen.
- Erfinde nichts. Wenn ein Kürzel für das Produkt mehrere Bedeutungen haben kann, schreibe die wahrscheinlichste und setze nameSource "guess" (mit kurzer note). Wenn du nicht weißt, was für ein Produkt es ist, oder es nur eine Artikelnummer ist: name = rawText und nameSource "unknown". Grund: Aus dem Namen wird die Kategorie bestimmt; nur sichere Namen werden ohne Rückfrage übernommen.

Kopf:
- "merchantType" ist die Art des Geschäfts, erkennbar an Name und Sortiment.
- "total" ist der Betrag bei SUMME, zu zahlen oder Gesamtsumme – nicht der gegebene Betrag (Bar, Gegeben, Karte) und nicht das Rückgeld. Kontrolle: gegebener Betrag minus Rückgeld ergibt die Summe.
- "date" nur, wenn ein Datum auf dem Foto steht; sonst null mit dateStatus "missing". Tag und Monat sind auf Bons immer zweistellig: Siehst du nur eine Ziffer, fehlt eine (nicht gedruckt oder abgeschnitten) – gib dann die wahrscheinlichste Lesart mit dateStatus "uncertain" an. Zweistellige Jahre sind 20xx.
- "dateText" ist das Datum Zeichen für Zeichen, wie es gedruckt ist; eine fehlende oder abgeschnittene Ziffer steht dort als "?".
- "receiptNumber" und "tseTransactionNumber" nur, wenn sie auf dem Foto stehen.
- Stehen Beträge in mehreren Währungen (z. B. EUR und Kč), nimm für "total" und "price" die Spalte in EUR, falls es sie gibt, sonst die Landeswährung, und gib sie in "currency" an. Rechne nie um.
- hasHeader und hasTotal beziehen sich nur auf das, was auf diesem Foto wirklich zu sehen ist.`

export interface ReadOptions extends ProviderSettings {
  model: string
  /** Wie viel das Modell nachdenkt; provider-default = Standard des Modells. */
  reasoning?: ReasoningLevel
}

export interface ReceiptReadOptions extends ReadOptions {
  /** Liest bei Auffälligkeiten unabhängig neu; null = aus. */
  rereadModel: string | null
}

export function readOptionsFromConfig(): ReceiptReadOptions {
  if (config.ai.provider === 'mock') {
    // Modellnamen aus der .env gelten im Mock nicht; Nachlesen wird nur nachgestellt.
    return { provider: 'mock', model: 'mock', rereadModel: config.ai.rereadModel ? MOCK_REREAD_MODEL : null }
  }
  return {
    ...providerFromConfig(),
    model: config.ai.visionModel!,
    reasoning: config.ai.visionReasoning,
    rereadModel: config.ai.rereadModel,
  }
}

/** Ein Modellaufruf zum Lesen, mit Messwerten für das Bewertungswerkzeug. */
export interface Reading {
  extraction: Extraction
  model: string
  ms: number
  /** null beim Mock */
  usage: LanguageModelUsage | null
  warnings: unknown[]
}

/**
 * GPT-5.6 und neuer schreiben jede Anfrage in den Prompt-Cache (+25 % auf die Eingabe). Jedes Foto
 * ist neu, ein Cache-Treffer ist nicht zu erwarten. Laut SDK-Doku nutzt eine Anfrage im Modus
 * "explicit" ohne Breakpoint keinen Prompt-Cache. Gilt fürs Lesen und fürs Einordnen mit dem
 * Sprachmodell (der Prompt beginnt je Bon mit dem Händler). Die Decisions API kennt diese Option
 * nicht (das SDK reicht dort nur promptCacheKey und safetyIdentifier durch).
 */
function writesPromptCache(model: string): boolean {
  const m = /^gpt-(\d+)(?:\.(\d+))?/.exec(model)
  if (!m) return false
  const major = Number(m[1])
  const minor = Number(m[2] ?? 0)
  return major > 5 || (major === 5 && minor >= 6)
}

function openaiReadOptions(model: string) {
  return {
    openai: {
      store: false,
      ...(writesPromptCache(model) ? { promptCacheOptions: { mode: 'explicit' as const } } : {}),
    },
  }
}

/**
 * Bekommt das Modell das Bilddetail `original` fest mitgeschickt? Nur, wo es heute schon ohne Angabe so liest: laut
 * SDK-Doku ab GPT-5.6 (`auto` und keine Angabe wie `original`), gemessen für gpt-6.1-terra und gpt-6.2-astra
 * (2026-12-02). Ältere Modelle nicht: gpt-5.2, gpt-5.1 und gpt-4.x kennen `original` laut OpenAI-Doku gar nicht, und
 * gpt-5.4 ist ohne diese Angabe gemessen (mit `original` las es schlechter, PLAN.md Abschnitt 1; Variante `gpt54`
 * der Bewertung) – dort änderte sie, was das Modell sieht. Unbekannte Namen (lokale Modelle) bekommen es nie.
 */
export function pinsOriginalDetail(model: string): boolean {
  const m = /^gpt-(\d+)(?:\.(\d+))?/.exec(model)
  if (!m) return false
  const major = Number(m[1])
  const minor = Number(m[2] ?? 0)
  return major > 5 || (major === 5 && minor >= 6)
}

/**
 * Das Foto als Teil einer Anfrage – immer die Modellfassung (höchstens 2000 × 4000 px, PLAN.md Abschnitt 24). Bei
 * OpenAI mit `imageDetail: 'original'` (`pinsOriginalDetail`): terra und astra sehen das Foto heute ohnehin in
 * voller Auflösung (Abrechnung genau ⌈Breite/32⌉ × ⌈Höhe/32⌉ × 1,2 Tokens); so kann ein geänderter Standard von
 * OpenAI es nie still verkleinern.
 */
export function imagePart(image: Buffer, options: Pick<ReadOptions, 'provider' | 'model'>): FilePart {
  return {
    type: 'file',
    mediaType: 'image/jpeg',
    data: image,
    ...(options.provider === 'openai' && pinsOriginalDetail(options.model) ? { providerOptions: { openai: { imageDetail: 'original' } } } : {}),
  }
}

/** Alle Texte eines Leseergebnisses, wie sie angezeigt werden (`displayText`). */
function displayTexts<T>(value: T): T {
  if (typeof value === 'string') return displayText(value) as T
  if (Array.isArray(value)) return value.map(displayTexts) as T
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, displayTexts(v)])) as T
}

/**
 * Ein einzelner Lesevorgang mit genau einem Modell. Hier – und nur hier – werden die Texte bereinigt (PLAN.md
 * Abschnitt 23): Jede Lesung kommt hier durch (erste, Nachlesen, Mock), bevor sie jemand vergleicht oder
 * speichert. `photos.extraction` und `items.raw_text` sind dadurch gleich; daran findet die Prüfliste die
 * Zeile auf dem Foto.
 */
export async function extractReceipt(image: Buffer, originalName: string, options: ReadOptions): Promise<Reading> {
  const reading = await requestReading(image, originalName, options)
  return { ...reading, extraction: displayTexts(reading.extraction) }
}

/** Die Antwort des Modells, unverändert. */
async function requestReading(image: Buffer, originalName: string, options: ReadOptions): Promise<Reading> {
  const started = performance.now()
  if (options.provider === 'mock') {
    const extraction = await mockExtraction(originalName, options.model === MOCK_REREAD_MODEL)
    return { extraction, model: options.model, ms: performance.now() - started, usage: null, warnings: [] }
  }
  const result = await generateText({
    model: languageModel(options, options.model),
    maxRetries: MODEL_RETRIES,
    output: Output.object({ schema: extractionSchema }),
    ...(options.reasoning && options.reasoning !== 'provider-default' ? { reasoning: options.reasoning } : {}),
    ...(options.provider === 'openai' ? { providerOptions: openaiReadOptions(options.model) } : {}),
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: EXTRACTION_PROMPT },
          imagePart(image, options),
        ],
      },
    ],
  })
  return {
    extraction: result.output,
    model: options.model,
    ms: performance.now() - started,
    usage: result.usage,
    warnings: result.warnings ?? [],
  }
}

export interface ReceiptReading {
  /** gültiges Ergebnis */
  extraction: Extraction
  model: string
  calls: Array<Reading & { role: 'first' | 'reread' }>
  /** null = nicht nachgelesen */
  reread: { model: string; reasons: RereadReason[]; winner: 'first' | 'reread'; error: string | null } | null
  /** die andere, nicht gültige Lesung */
  other: Extraction | null
  /**
   * Nicht nachgelesen, nur weil der einzige unsichere Preis in einer Randzeile auf das Nachbarfoto wartet (Regel 2,
   * PLAN.md Abschnitt 22). Der Worker holt das Nachlesen nach, wenn das Nachbarfoto die Zeile nicht übernimmt.
   */
  waited: boolean
}

/** Das Foto ist gelesen (und bezahlt), nur die Bewertung ist gescheitert; der eigentliche Fehler steht in `cause`. */
export class JudgeError extends Error {
  constructor(
    readonly reading: ReceiptReading,
    cause: unknown,
  ) {
    super('Bewertung der Lesung gescheitert', { cause })
  }
}

const usable = (e: Extraction) => e.isReceipt && e.lines.length > 0

/**
 * Zeilen eines Leseergebnisses in Cent, mit abgeleitetem Lesestatus und geprüfter Zeilenart:
 * `normalizeKind` korrigiert die Zeilenart, wenn Vorzeichen und Schlüsselwörter im Bon-Text dem
 * Modell widersprechen, und dreht ein beim Lesen verlorenes Minus um. So rechnen Summenprüfung,
 * Nachlesen und gespeicherte Positionen mit denselben Werten.
 */
export function extractionLines(extraction: Extraction): Array<Line & { priceStatus: PriceStatus; kind: LineKind }> {
  return extraction.lines.map((l) => {
    const cents = eurosToCents(l.price)
    const { kind, flipSign } = normalizeKind(l.kind, l.rawText, cents)
    return {
      rawText: l.rawText,
      priceCents: flipSign ? -cents : cents,
      readStatus: deriveReadStatus(l.textStatus, l.priceStatus),
      priceStatus: l.priceStatus,
      kind,
    }
  })
}

/** Bewertung eines Fotos, das allein einen ganzen Bon zeigt (Bewertungswerkzeug). */
export function judgeAlone(extraction: Extraction): ReadingCheck {
  return checkReading({
    lines: extractionLines(extraction),
    previousCents: 0,
    totalCents: extraction.hasTotal && extraction.total !== null ? eurosToCents(extraction.total) : null,
    totalExpected: true,
  })
}

/**
 * Liest ein Foto. Zeigt das Ergebnis eine Auffälligkeit (`rereadReasons`: Summe weicht ab, Preis
 * unsicher, Summe fehlt am Ende des Uploads), liest das Nachlese-Modell dasselbe Foto unabhängig neu –
 * ohne das erste Ergebnis zu kennen. Gewinner nach `preferReread`.
 *
 * `judge` bewertet ein Ergebnis im Zusammenhang des Bons (z. B. Positionen früherer Fotos); er darf
 * warten (der Worker wartet so, bis das vorige Foto zugeordnet ist). Scheitert er nach der ersten Lesung,
 * wirft die Funktion einen `JudgeError` mit der schon bezahlten Lesung. `mayReread` erlaubt dem Aufrufer,
 * das Nachlesen zu verbieten (Budget im Bewertungswerkzeug).
 */
export async function readReceipt(
  image: Buffer,
  originalName: string,
  options: ReceiptReadOptions,
  judge: (extraction: Extraction) => ReadingCheck | Promise<ReadingCheck>,
  mayReread: () => boolean = () => true,
): Promise<ReceiptReading> {
  const first = await extractReceipt(image, originalName, options)
  const result: ReceiptReading = {
    extraction: first.extraction,
    model: first.model,
    calls: [{ ...first, role: 'first' }],
    reread: null,
    other: null,
    waited: false,
  }
  if (!options.rereadModel || !usable(first.extraction)) return result
  let firstCheck: ReadingCheck
  try {
    firstCheck = await judge(first.extraction)
  } catch (err) {
    throw new JudgeError(result, err)
  }
  const reasons = rereadReasons(firstCheck)
  result.waited = reasons.length === 0 && firstCheck.waitsForNeighbor === true
  if (reasons.length === 0 || !mayReread()) return result

  const rereadModel = options.rereadModel
  try {
    // Eigene Einstellungen des Nachlese-Modells: Standard des Modells (so gemessen).
    const second = await extractReceipt(image, originalName, { ...options, model: rereadModel, reasoning: undefined })
    result.calls.push({ ...second, role: 'reread' })
    const wins = usable(second.extraction) && preferReread(firstCheck, await judge(second.extraction))
    result.reread = { model: rereadModel, reasons, winner: wins ? 'reread' : 'first', error: null }
    if (wins) {
      result.extraction = second.extraction
      result.model = second.model
      result.other = first.extraction
    } else {
      result.other = second.extraction
    }
  } catch (err) {
    const message = err instanceof Error ? err.message.slice(0, 300) : String(err)
    console.error(`Nachlesen mit ${rereadModel} fehlgeschlagen, es gilt die erste Lesung:`, message)
    result.reread = { model: rereadModel, reasons, winner: 'first', error: message }
  }
  return result
}

/**
 * Nachlesen nachholen (PLAN.md Abschnitt 22): dasselbe Foto mit dem Nachlese-Modell, mit dessen eigenen Einstellungen
 * wie in `readReceipt`. Die Kosten speichert der Aufrufer (`recordCalls`).
 */
export async function rereadPhoto(image: Buffer, originalName: string, options: ReceiptReadOptions & { rereadModel: string }): Promise<Reading> {
  return extractReceipt(image, originalName, { ...options, model: options.rereadModel, reasoning: undefined })
}

// ---- Zeilen auf dem Foto suchen (PLAN.md Abschnitt 21) -----------------------
//
// Eigener Aufruf nach dem Einordnen, nur für Fotos mit einer Frage beim Prüfen (worker.ts). Nicht im
// Leseaufruf: Mit Koordinaten in der Antwort waren Bon-Texte auf einem langen Bon öfter falsch (gemessen).
// Prompt und Modell sind gemessen (79 von 79 Zeilen auf zwei Fotos); ein anderes Modell erst messen,
// gpt-6-luna verrutscht um ganze Zeilen.

/** Optionen für `locateLines`; null = aus. */
export function locateOptionsFromConfig(): ReadOptions | null {
  const model = config.ai.locateModel
  if (!model) return null
  if (config.ai.provider === 'mock') return { provider: 'mock', model: MOCK_LOCATE_MODEL }
  return { ...providerFromConfig(), model, reasoning: config.ai.provider === 'openai' ? 'low' : undefined }
}

const locateSchema = z.object({ positions: z.array(z.array(z.number().int().min(0).max(POSITION_MAX)).length(5)) })

function locatePrompt(lines: Array<Pick<ExtractionLine, 'rawText' | 'price'>>): string {
  return `Auf dem Foto ist ein Kassenzettel. Er wurde schon gelesen. Finde für jede Zeile der Liste, wo sie auf dem Foto gedruckt ist. Die Zeilen stehen in der Reihenfolge von oben nach unten; gleiche Texte kommen mehrfach vor und stehen an verschiedenen Stellen. Zwischen den Zeilen können andere gedruckte Zeilen stehen (Mengen, Gewichte).

Für jede Zeile genau ein Eintrag [i, x1, y1, x2, y2] in "positions", in derselben Reihenfolge:
- i ist die Nummer der Zeile in der Liste.
- x1,y1,x2,y2 ist eine Strecke mitten durch die gedruckte Zeile: x1,y1 am Anfang des Artikeltexts, x2,y2 am Ende des Preises, beide auf halber Höhe der Zeichen an genau dieser Stelle. Liegt der Bon schräg oder gewölbt, sind y1 und y2 verschieden. Steht der Preis in einer anderen gedruckten Zeile als der Artikeltext, endet die Strecke am Ende des Artikeltexts.
- Ganze Zahlen von 0 bis ${POSITION_MAX}, bezogen auf das ganze Foto (auch auf den Hintergrund neben dem Bon): 0,0 ist oben links, ${POSITION_MAX},${POSITION_MAX} unten rechts.

Zeilen (Nummer: Text | Preis):
${lines.map((l, i) => `${i}: ${l.rawText} | ${l.price.toFixed(2).replace('.', ',')}`).join('\n')}`
}

/**
 * Sucht die gelesenen Zeilen auf dem Foto. Ergebnis wie vom Modell, Einträge [Zeilennummer, x1, y1, x2, y2]
 * – ungeprüft, dafür ist `checkPositions` da (shared/line-positions.ts). Wirft, wenn das Modell scheitert
 * (der Aufruf steht dann in `calls`).
 */
export async function locateLines(
  image: Buffer,
  originalName: string,
  lines: Array<Pick<ExtractionLine, 'rawText' | 'price'>>,
  options: ReadOptions,
  calls: ModelCall[] = [],
): Promise<number[][]> {
  if (options.provider === 'mock') return mockPositions(originalName, lines.length)
  try {
    const { output, usage } = await generateText({
      model: languageModel(options, options.model),
      maxRetries: MODEL_RETRIES,
      output: Output.object({ schema: locateSchema }),
      ...(options.reasoning && options.reasoning !== 'provider-default' ? { reasoning: options.reasoning } : {}),
      ...(options.provider === 'openai' ? { providerOptions: openaiReadOptions(options.model) } : {}),
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: locatePrompt(lines) },
            imagePart(image, options),
          ],
        },
      ],
    })
    calls.push({ kind: 'locate', model: options.model, usage, failed: false })
    return output.positions
  } catch (err) {
    calls.push({ kind: 'locate', model: options.model, usage: usageOfError(err), failed: true })
    throw err
  }
}

// ---- Klassifizieren -------------------------------------------------------
//
// Eingeordnet wird je Bon: Das Modell sieht Händler, Händlerart und alle Zeilen des Bons (auch
// Rabatt- und Pfandzeilen als Zusammenhang) und ordnet die gefragten Artikel zu. Gemessen in
// docs/PLAN.md Abschnitt 3; jede Änderung an Prompt oder Modell mit scripts/eval-classify.ts prüfen.

/** Eine Zeile des Bons als Zusammenhang fürs Einordnen. */
export interface ClassifyLine {
  rawText: string
  name: string
  priceCents: number
  kind: LineKind
  /** guess = Name ist nur vermutet; das Modell sieht das. */
  nameSource?: NameSource | null
  /** Kategorie der Zeile, wenn schon bekannt (nur beim Nachtragen der Gesundheit als Zusammenhang) */
  category?: string | null
}

export interface ClassifyRequest {
  merchant: string | null
  merchantType: MerchantType | null
  /** alle sichtbaren Zeilen des Bons in Bon-Reihenfolge */
  lines: ClassifyLine[]
  /** Indizes in `lines`, die eingeordnet werden sollen (nur Artikel) */
  ask: number[]
  /** schon verwendete Produktarten (die häufigsten), damit gleiche Produkte gleich heißen */
  productTypes?: string[]
}

/**
 * Gesundheit und Produktart einer Zeile (nur vom Sprachmodell; Decisions liefert sie nicht), mit der
 * Sicherheit der Gesundheit. Ob sie gilt oder offen bleibt, entscheidet `decideHealth` (logic.ts) beim
 * Speichern.
 */
export interface HealthGuess {
  health: Health | null
  /** 0..1, Sicherheit für `health`; null = keine Angabe (gilt als unsicher) */
  healthConfidence: number | null
  productType: string | null
}

export interface Classification extends HealthGuess {
  /** Vorschlag; null = keiner */
  categoryId: number | null
  /** 0..1, Sicherheit des Vorschlags */
  confidence: number
  /** true = ohne Rückfrage übernehmen (Schwelle, Modus, nie bei „Sonstiges“) */
  auto: boolean
  /** Stimmen der einzelnen Klassifizierer (null = nicht gefragt oder gescheitert) */
  llm: Vote | null
  decisions: Vote | null
}

/** Stimme des Sprachmodells: Kategorie und dazu Gesundheit und Produktart aus demselben Aufruf. */
type LlmVote = Vote & HealthGuess

export interface ClassifyOptions extends ProviderSettings {
  /** llm = Sprachmodell, decisions = OpenAI Decisions API, both = Sprachmodell mit Decisions als Gegenprobe */
  classifier: ClassifierMode
  /** Sprachmodell für llm und both */
  model: string
  /** Modell für decisions und both */
  decisionModel: string
  /** Ab dieser Sicherheit wird ohne Rückfrage zugeordnet. */
  minConfidence: number
  /** Ab dieser Sicherheit gilt die Gesundheit des Modells; darunter bleibt sie offen (`decideHealth`). */
  healthMinConfidence: number
}

export function classifyOptionsFromConfig(): ClassifyOptions {
  return {
    ...providerFromConfig(),
    // Lokale Modelle (openai-compatible): nur der Sprachmodell-Pfad, Decisions gibt es dort nicht.
    classifier: config.ai.provider === 'openai' ? config.ai.classifier : 'llm',
    model: config.ai.classifyModel ?? 'mock',
    decisionModel: config.ai.decisionModel,
    minConfidence: config.ai.minConfidence,
    healthMinConfidence: config.ai.healthMinConfidence,
  }
}

const UNCLEAR = 'unklar'

const MERCHANT_TYPE_LABEL: Record<MerchantType, string> = {
  supermarket: 'Supermarkt oder Discounter',
  drugstore: 'Drogerie',
  bakery: 'Bäckerei',
  butcher: 'Metzgerei',
  gas_station: 'Tankstelle',
  beverage_store: 'Getränkemarkt',
  pharmacy: 'Apotheke',
  other: 'sonstiges Geschäft',
}

const KIND_LABEL: Record<LineKind, string> = { item: '', discount: 'Rabatt', deposit: 'Pfand', deposit_return: 'Leergut' }

function euro(cents: number): string {
  return (cents / 100).toFixed(2).replace('.', ',') + ' €'
}

function lineName(line: ClassifyLine): string {
  return line.nameSource === 'guess' ? `${line.name} (Name nur vermutet)` : line.name
}

function merchantText(req: ClassifyRequest): string {
  const type = req.merchantType ? MERCHANT_TYPE_LABEL[req.merchantType] : null
  return [req.merchant ?? 'unbekannt', type && `(${type})`].filter(Boolean).join(' ')
}

/** Kategorien nach Bereich, wie im Prototyp gemessen. */
function categoryBlock(categories: CategoryRow[]): string {
  const list = (area: string) =>
    categories
      .filter((c) => (c.area ?? 'other') === area)
      .map((c) => `- ${c.name}: ${c.hint}`)
      .join('\n')
  return `Lebensmittel:\n${list('food')}\nWeitere Ausgaben:\n${list('other')}`
}

/**
 * Kategorien, die ein Modell zur Auswahl bekommt: alle außer dem Bereich „excluded“. „Ausgeschlossen“
 * vergibt nur der Nutzer (PLAN.md Abschnitt 14); das gilt für Sprachmodell, Decisions und Mock.
 */
export function modelCategories(categories: CategoryRow[]): CategoryRow[] {
  return categories.filter((c) => c.area !== EXCLUDED_AREA)
}

/**
 * Ordnet die gefragten Artikel eines Bons einer Kategorie zu und entscheidet, ob ohne Rückfrage
 * übernommen wird (`decideCategory`). Ergebnis in der Reihenfolge von `request.ask`.
 * Scheitert ein Klassifizierer im Modus both, gilt nur die Regel für den anderen; scheitern alle,
 * wirft die Funktion. Das Modell sieht nur `modelCategories`, kann also nie „Ausgeschlossen“ nennen.
 * `calls` sammelt die Modellaufrufe mit ihren Tokens (auch gescheiterte, bevor die Funktion
 * wirft); gespeichert werden sie vom Aufrufer, nicht hier.
 */
export async function classifyItems(
  request: ClassifyRequest,
  allCategories: CategoryRow[],
  options: ClassifyOptions = classifyOptionsFromConfig(),
  calls: ModelCall[] = [],
): Promise<Classification[]> {
  if (request.ask.length === 0) return []
  const categories = modelCategories(allCategories)
  const otherCategoryId = categories.find((c) => c.key === OTHER_CATEGORY_KEY)?.id ?? null
  // Decisions gibt es nur bei OpenAI; mit lokalen Modellen und im Mock gilt nur das Sprachmodell.
  const mode: ClassifierMode = options.provider === 'openai' ? options.classifier : 'llm'
  let llm: Array<LlmVote | null> | null = null
  let decisions: Array<Vote | null> | null = null
  if (options.provider === 'mock') {
    llm = await mockClassifications(request, categories)
  } else {
    const [l, d] = await Promise.allSettled([
      mode === 'decisions' ? Promise.resolve(null) : classifyWithLanguageModel(request, categories, options, calls),
      mode === 'llm' ? Promise.resolve(null) : classifyWithDecisions(request, categories, options, calls),
    ])
    if (l.status === 'fulfilled') llm = l.value
    else {
      console.error('Einordnen mit dem Sprachmodell fehlgeschlagen:', errorMessage(l.reason))
      calls.push({ kind: 'classify', model: options.model, usage: usageOfError(l.reason), failed: true })
    }
    if (d.status === 'fulfilled') decisions = d.value
    else {
      console.error('Einordnen mit Decisions fehlgeschlagen:', errorMessage(d.reason))
      calls.push({ kind: 'decide', model: options.decisionModel, usage: null, failed: true })
    }
    const llmFailed = l.status === 'rejected' ? l : null
    const decisionsFailed = d.status === 'rejected' ? d : null
    const allFailed = mode === 'both' ? llmFailed && decisionsFailed : (llmFailed ?? decisionsFailed)
    if (allFailed) throw (llmFailed ?? decisionsFailed)!.reason
  }
  return request.ask.map((_, k) => {
    const guess = llm?.[k] ?? null
    const lv: Vote | null = guess && { categoryId: guess.categoryId, confidence: guess.confidence }
    const dv = decisions?.[k] ?? null
    const decision = decideCategory(mode, lv, dv, { minConfidence: options.minConfidence, otherCategoryId })
    return {
      ...decision,
      llm: lv,
      decisions: dv,
      health: guess?.health ?? null,
      healthConfidence: guess?.healthConfidence ?? null,
      productType: guess?.productType ?? null,
    }
  })
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message.slice(0, 300) : String(err)
}

// ---- Gesundheit und Produktart (PLAN.md Abschnitte 15 und 16) ------------------------------------
// Kommen im selben Aufruf wie die Kategorie (Felder hinter der Kategorie, damit sie diese nicht
// beeinflussen) bzw. beim Nachtragen aus `rateItems`. Gemessen in PLAN.md Abschnitt 15.

/** Werte des Modells (deutsch wie die Kategorienamen) → Codes der App. */
const HEALTH_BY_WORD = { bevorzugt: 'preferred', 'nicht bevorzugt': 'not_preferred', ignorieren: 'ignored' } as const satisfies Record<string, Health>
const HEALTH_WORDS = Object.keys(HEALTH_BY_WORD) as [keyof typeof HEALTH_BY_WORD, ...Array<keyof typeof HEALTH_BY_WORD>]

const healthFields = {
  health: z.enum(HEALTH_WORDS).describe('siehe Regeln zu "health"'),
  healthConfidence: z.number().describe('Wahrscheinlichkeit 0 bis 1, dass "health" stimmt'),
  productType: z.string().describe('siehe Regeln zu "productType"'),
}

function healthRules(productTypes: string[] | undefined): string {
  const known =
    productTypes && productTypes.length > 0
      ? `\nSchon verwendete Produktarten – ist es dasselbe Produkt, nimm genau diesen Begriff: ${productTypes.join(', ')}.`
      : ''
  return `"health" – wie das Produkt für eine gesunde Ernährung zählt:
- "nicht bevorzugt": Süßigkeiten, Schokolade, Gummibärchen, Kekse, süßes Gebäck und Kuchen, Eis, Chips und salzige Knabbereien, gezuckerte Frühstücksflocken; Süßgetränke wie Limonade, Cola, Eistee, gesüßte Kaffeegetränke, Energydrinks, Fruchtsaftgetränke und Nektar; Alkohol (Bier, Wein, Sekt, Spirituosen).
- "bevorzugt": alle übrige Nahrung und alle übrigen Getränke, auch Brot, Brötchen, Toast, Knäckebrot, Käse, Wurst, Fleisch, Fisch, Joghurt, Fertiggerichte, Saucen, Gewürze, Kaffee, Tee, Wasser und Saft ohne Zuckerzusatz.
- "ignorieren": alles, was man nicht isst oder trinkt (Drogerie, Haushalt, Kleidung, Spielzeug, Tabak, Kraftstoff, Tüten, Tierfutter, Blumen), und Babynahrung (Säuglingsmilch, Babybrei, Babywasser).
Entscheidend ist das Produkt selbst. Erkennst du es nicht, gib die wahrscheinlichste Einstufung an.
"healthConfidence" ist die Wahrscheinlichkeit, dass "health" stimmt: über 0.9 nur, wenn das Produkt eindeutig ist und klar in eine Gruppe gehört; unter 0.7 bei echten Grenzfällen zwischen "bevorzugt" und "nicht bevorzugt" – etwa gezuckerte Milchprodukte wie Fruchtjoghurt oder Pudding, Gebäck, das süß sein kann, Müsli mit Zucker oder Schokolade – und wenn du das Produkt nicht erkennst. Unter 0.7 sieht ein Mensch nach.

"productType" – die Produktart, wie man sie auf einen Einkaufszettel schreibt: ein bis drei Wörter, Einzahl, ohne Marke, ohne Bio- oder andere Siegel, ohne Menge, Packungsgröße, Fettstufe und Geschmack. Gleiche Produkte bekommen immer denselben Begriff, egal bei welchem Händler. Beispiele: "Ja! H-Vollmilch 3,5% 1L" → "H-Milch", "Weidemilch 1,5%" → "Frischmilch", "Barilla Spaghetti n.5" → "Nudeln", "Milka Alpenmilch 100g" → "Schokolade", "Lay's Paprika 150g" → "Chips", "Coca-Cola 1,5L" → "Cola", "Kerrygold Butter 250g" → "Butter", "Kaiserbrötchen" → "Brötchen", "Aral Super E10" → "Benzin". Erkennst du das Produkt nicht: der Bon-Text ohne Menge.${known}`
}

function toHealthGuess(r: { health: keyof typeof HEALTH_BY_WORD; healthConfidence: number; productType: string }): HealthGuess {
  const productType = displayText(r.productType).slice(0, 60)
  const confidence = Number.isFinite(r.healthConfidence) ? Math.min(1, Math.max(0, r.healthConfidence)) : null
  return { health: HEALTH_BY_WORD[r.health] ?? null, healthConfidence: confidence, productType: productType || null }
}

function lineList(request: ClassifyRequest, withCategory = false): string {
  return request.lines
    .map((l, i) => {
      const extra = l.kind !== 'item' ? KIND_LABEL[l.kind] : withCategory && l.category ? l.category : ''
      return `${i}: ${l.rawText} | ${lineName(l)} | ${euro(l.priceCents)}${extra ? ` | ${extra}` : ''}`
    })
    .join('\n')
}

async function classifyWithLanguageModel(
  request: ClassifyRequest,
  categories: CategoryRow[],
  options: ClassifyOptions,
  calls: ModelCall[],
): Promise<Array<LlmVote | null>> {
  const names = categories.map((c) => c.name) as [string, ...string[]]
  const schema = z.object({
    results: z.array(
      z.object({
        nr: z.number().int().describe('Zeilennummer'),
        category: z.enum(names).describe('wahrscheinlichste Kategorie, auch wenn unsicher'),
        confidence: z.number().describe('Wahrscheinlichkeit 0 bis 1, dass die Kategorie stimmt'),
        ...healthFields,
      }),
    ),
  })
  // Prompt wie im gemessenen Prototyp (gpt-6-luna, ganzer Bon): Balance zwischen Deuten und Ehrlichkeit.
  // Gesundheit und Produktart stehen dahinter (PLAN.md Abschnitt 15, mit eval-classify gemessen).
  const prompt = `Du ordnest die Positionen eines Kassenzettels Ausgabenkategorien für ein Haushaltsbuch zu.

Händler: ${merchantText(request)}

Kategorien:
${categoryBlock(categories)}

Regeln:
- Entscheidend ist, was das Produkt ist, nicht wo es gekauft wurde: Kaffee von der Tankstelle ist ein Getränk.
- Händlerart und Nachbarzeilen helfen beim Deuten: In einer Bäckerei ist ein unbekannter Name meist Gebäck, in einer Drogerie meist Pflege oder Baby, an der Tankstelle Kraftstoff.
- Bon-Texte sind oft stark abgekürzt (Marke und Produkt zusammengezogen) und können Lesefehler einzelner Buchstaben enthalten. Deute sie, wenn das Produkt erkennbar ist.
- "Sonstiges" nur für Produkte, die du sicher erkennst und die in keine andere Kategorie passen – nie für Unklares.
- Gib immer die wahrscheinlichste Kategorie an. "confidence" ist die Wahrscheinlichkeit, dass sie stimmt: über 0.9 nur, wenn das Produkt eindeutig ist; wenn du das Produkt nicht erkennst, unter 0.5. Unter 0.7 sieht ein Mensch nach.

Zusätzlich für jede gefragte Zeile:

${healthRules(request.productTypes)}

Alle Zeilen des Bons (Nr: Text auf dem Bon | gelesener Name | Preis | Zeilenart, falls kein Artikel):
${lineList(request)}

Ordne genau diese Zeilen zu: ${request.ask.join(', ')}`
  const { output, usage } = await generateText({
    model: languageModel(options, options.model),
    maxRetries: MODEL_RETRIES,
    output: Output.object({ schema }),
    // wie beim Lesen: nichts aufbewahren, kein Cache-Schreiben bei GPT-5.6 und neuer
    ...(options.provider === 'openai' ? { providerOptions: openaiReadOptions(options.model) } : {}),
    prompt,
  })
  calls.push({ kind: 'classify', model: options.model, usage, failed: false })
  const byName = new Map(categories.map((c) => [c.name, c.id]))
  const byNr = new Map(output.results.map((r) => [r.nr, r]))
  return request.ask.map((nr) => {
    const r = byNr.get(nr)
    if (!r) return null
    return { categoryId: byName.get(r.category) ?? null, confidence: Math.min(1, Math.max(0, r.confidence)), ...toHealthGuess(r) }
  })
}

/**
 * Nur Gesundheit und Produktart, ohne Kategorie: zum Nachtragen für vorhandene Bons (ein Aufruf je
 * Bon mit dem Sprachmodell, auch im Modus decisions). Die Kategorien der Zeilen stehen als
 * Zusammenhang dabei (`ClassifyLine.category`). Ergebnis in der Reihenfolge von `request.ask`; wirft,
 * wenn das Modell scheitert (der Aufruf steht dann in `calls`).
 */
export async function rateItems(
  request: ClassifyRequest,
  options: ClassifyOptions = classifyOptionsFromConfig(),
  calls: ModelCall[] = [],
): Promise<Array<HealthGuess | null>> {
  if (request.ask.length === 0) return []
  if (options.provider === 'mock') {
    if (request.merchant === SLOW_MERCHANT) await sleep(MOCK_SLOW_MS)
    if (config.ai.mockRateDelayMs > 0) await sleep(config.ai.mockRateDelayMs)
    if (request.merchant?.includes(MOCK_FAILING_MERCHANT)) throw new Error('Mock: Das Modell antwortet nicht')
    return request.ask.map((nr) => mockHealth(request.lines[nr]!))
  }
  const schema = z.object({ results: z.array(z.object({ nr: z.number().int().describe('Zeilennummer'), ...healthFields })) })
  const prompt = `Du stufst die Positionen eines Kassenzettels für ein Haushaltsbuch ein.

Händler: ${merchantText(request)}

Für jede gefragte Zeile:

${healthRules(request.productTypes)}

Alle Zeilen des Bons (Nr: Text auf dem Bon | gelesener Name | Preis | Kategorie bzw. Zeilenart):
${lineList(request, true)}

Stufe genau diese Zeilen ein: ${request.ask.join(', ')}`
  try {
    const { output, usage } = await generateText({
      model: languageModel(options, options.model),
      maxRetries: MODEL_RETRIES,
      output: Output.object({ schema }),
      ...(options.provider === 'openai' ? { providerOptions: openaiReadOptions(options.model) } : {}),
      prompt,
    })
    calls.push({ kind: 'classify', model: options.model, usage, failed: false })
    const byNr = new Map(output.results.map((r) => [r.nr, r]))
    return request.ask.map((nr) => {
      const r = byNr.get(nr)
      return r ? toHealthGuess(r) : null
    })
  } catch (err) {
    calls.push({ kind: 'classify', model: options.model, usage: usageOfError(err), failed: true })
    throw err
  }
}

/**
 * OpenAI Decisions API: ein Aufruf je Bon, der ganze Bon als Zusammenhang, Kategorien beim Namen.
 * Liegt „unklar“ vorn, ist der Vorschlag die wahrscheinlichste echte Kategorie mit ihrer
 * (dann niedrigen) Wahrscheinlichkeit.
 */
async function classifyWithDecisions(
  request: ClassifyRequest,
  categories: CategoryRow[],
  options: ClassifyOptions,
  calls: ModelCall[],
): Promise<Array<Vote | null>> {
  const model = createOpenAI({ apiKey: options.apiKey, baseURL: options.baseUrl, fetch: loggingFetch(options.fetch) }).decisionModel(options.decisionModel)
  const criteria: Record<string, string> = {}
  for (const c of categories) criteria[c.name] = c.hint
  criteria[UNCLEAR] = 'nicht erkennbar, welches Produkt gemeint ist'
  const questions: Record<string, { type: 'choice'; instructions: string; criteria: Record<string, string> }> = {}
  for (const nr of request.ask) {
    const l = request.lines[nr]!
    questions[`z${nr}`] = {
      type: 'choice',
      instructions: `Zeile ${nr} des Bons: „${l.rawText}“ (gelesen als „${lineName(l)}“, ${euro(l.priceCents)}). In welche Ausgabenkategorie gehört dieses Produkt? Entscheidend ist das Produkt, nicht der Laden; Händlerart und Nachbarzeilen helfen beim Deuten abgekürzter Texte. „Sonstiges“ nur für sicher erkannte Produkte ohne passende Kategorie.`,
      criteria,
    }
  }
  const result = await experimental_decide({
    model,
    maxRetries: MODEL_RETRIES,
    state: [
      {
        type: 'text',
        text: 'Ein deutscher Kassenzettel. Die Positionen sollen Ausgabenkategorien eines Haushaltsbuchs zugeordnet werden. Bon-Texte sind oft stark abgekürzt und können Lesefehler einzelner Buchstaben enthalten.',
      },
      {
        type: 'json',
        value: {
          haendler: request.merchant ?? 'unbekannt',
          haendlerart: request.merchantType ? MERCHANT_TYPE_LABEL[request.merchantType] : 'unbekannt',
          zeilen: request.lines.map((l, nr) => ({
            nr,
            text: l.rawText,
            name: lineName(l),
            preis: euro(l.priceCents),
            ...(l.kind === 'item' ? {} : { art: KIND_LABEL[l.kind] }),
          })),
        },
      },
    ],
    questions,
  })
  calls.push({ kind: 'decide', model: options.decisionModel, usage: decisionUsage(result), failed: false })
  const byName = new Map(categories.map((c) => [c.name, c.id]))
  return request.ask.map((nr) => {
    const answer = result.answers[`z${nr}`] as { choice: string; probabilities?: Record<string, number> } | undefined
    if (!answer) return null
    const probs = answer.probabilities ?? {}
    const best = Object.entries(probs)
      .filter(([k]) => k !== UNCLEAR)
      .sort((a, b) => b[1] - a[1])[0]
    const category = answer.choice !== UNCLEAR ? answer.choice : (best?.[0] ?? null)
    if (category === null) return { categoryId: null, confidence: 0 }
    const confidence = probs[category] ?? (answer.choice === category ? 1 : 0)
    return { categoryId: byName.get(category) ?? null, confidence }
  })
}

/**
 * Tokens eines Decisions-Aufrufs. `usage` des SDK nennt nur Eingabe und Ausgabe; die volle Angabe
 * der API (Cache gelesen/geschrieben, Denk-Tokens) steht in `providerMetadata.openai.usage`.
 * Fehlt beides, null (Kosten unbekannt).
 */
export function decisionUsage(result: {
  usage?: { inputTokens?: number; outputTokens?: number }
  providerMetadata?: Record<string, Record<string, unknown> | undefined>
}): Usage | null {
  const raw = result.providerMetadata?.openai?.usage as
    | {
        input_tokens?: number | null
        input_tokens_details?: { cached_tokens?: number | null; cache_write_tokens?: number | null } | null
        output_tokens?: number | null
        output_tokens_details?: { reasoning_tokens?: number | null } | null
      }
    | undefined
  const inputTokens = raw?.input_tokens ?? result.usage?.inputTokens ?? undefined
  const outputTokens = raw?.output_tokens ?? result.usage?.outputTokens ?? undefined
  if (inputTokens === undefined && outputTokens === undefined) return null
  return {
    inputTokens,
    outputTokens,
    inputTokenDetails: {
      cacheReadTokens: raw?.input_tokens_details?.cached_tokens ?? undefined,
      cacheWriteTokens: raw?.input_tokens_details?.cache_write_tokens ?? undefined,
    },
    outputTokenDetails: { reasoningTokens: raw?.output_tokens_details?.reasoning_tokens ?? undefined },
  }
}

// ---- Mock (AI_PROVIDER=mock): Entwicklung und Tests ohne Modell und ohne Kosten ----
// Gesteuert über den Dateinamen des Fotos; die Tabelle steht in AGENTS.md.

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
/** So lange brauchen Lesen und Einordnen bei Dateinamen mit "langsam". */
export const MOCK_SLOW_MS = 4000
const SLOW_MERCHANT = 'Testmarkt (langsam)'
/** Steht das im Händlernamen, scheitert das Nachtragen für diesen Bon (in einer Kopie der Datenbank umbenennen). */
export const MOCK_FAILING_MERCHANT = '(scheitert)'

/** Datum der Mock-Bons: heute, mit DEMO_TODAY das feste „heute“ der Vorführdaten. */
function today(): string {
  return config.demoToday ?? dayInZone(new Date(), config.timeZone)
}

/**
 * Uhrzeit und Bon-Nummer der Mock-Bons ändern sich bei jedem Aufruf (7 Minuten später, über den
 * ganzen Tag verteilt). Sonst wären zwei Fotos mit demselben Inhalt (gleicher Händler, Tag, Minute,
 * Summe) Duplikate – das soll nur `doppelt` sein. Der Startwert hängt von der Startzeit ab, damit
 * sich nach einem Neustart nichts wiederholt.
 */
let mockClock = Math.floor(Date.now() / 1000) % 100_000

function mockHead(date: string | null, time: string | null = null, withTime = true): Omit<Extraction, 'lines' | 'total'> {
  const n = mockClock++
  const minutes = (n * 7) % (24 * 60)
  const clock = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
  const [y, m, d] = (date ?? '').split('-')
  return {
    isReceipt: true,
    hasHeader: true,
    hasTotal: true,
    merchant: 'Testmarkt',
    merchantType: 'supermarket',
    dateText: date ? `${d}.${m}.${y}` : null,
    date,
    dateStatus: date ? 'ok' : 'missing',
    time: withTime ? (time ?? clock) : null,
    // Auch die Bon-Nummer ändert sich mit jedem Aufruf (sonst: gleiche Nummer und Summe = sicher doppelt).
    receiptNumber: String(1000 + n),
    tseTransactionNumber: null,
    currency: 'EUR',
  }
}

type MockLine = Partial<ExtractionLine> & Pick<ExtractionLine, 'rawText' | 'name' | 'price'>

function mockLine(line: MockLine): ExtractionLine {
  const doubtful = line.textStatus === 'uncertain' || (line.priceStatus !== undefined && line.priceStatus !== 'ok')
  return {
    kind: 'item',
    nameSource: line.name === line.rawText ? 'printed' : 'expanded',
    quantity: null,
    textStatus: 'ok',
    priceStatus: 'ok',
    belongsTo: null,
    appliesToReceipt: false,
    note: doubtful ? 'Testdaten: schlecht lesbar' : null,
    ...line,
  }
}

/**
 * Gespeicherte Lesung für Dateinamen „lesung-<name>“ (bis zum ersten Punkt oder Unterstrich, also auch
 * „lesung-<name>_2.jpg“): `<DATA_DIR>/mock-lesungen/<name>.json`, entweder eine Lesung im Format
 * `Extraction` oder eine Datei der Bewertungswerkzeuge mit der Lesung in `output`. So lassen sich echte,
 * einmal bezahlte Lesungen (scripts/eval-duplicates.ts) beliebig oft durch die App schicken. Steht dort
 * zusätzlich `delayMs`, dauert das Lesen so lange (gleichzeitiges Lesen in worker.test.ts: welche Lesung
 * zuerst fertig wird); `positions` ist die Lage der Zeilen (`mockPositions`); `reread` ist die zweite Lesung
 * (Nachlesen), sonst liefert es dieselbe.
 */
async function storedMockReading(originalName: string, reread: boolean): Promise<Extraction | null> {
  const stored = storedMockFile(originalName)
  if (!stored) return null
  const { delayMs, positions: _positions, reread: second, ...json } = stored
  if (delayMs) await sleep(delayMs)
  if (reread && second) return second
  return 'output' in json ? json.output : (json as Extraction)
}

/** Inhalt von `<DATA_DIR>/mock-lesungen/<name>.json`; null bei allen anderen Dateinamen. */
function storedMockFile(
  originalName: string,
): ((Extraction | { output: Extraction }) & { delayMs?: number; positions?: number[][]; reread?: Extraction }) | null {
  const key = /lesung-([^._]+)/i.exec(originalName)?.[1]
  if (!key) return null
  const file = path.join(config.dataDir, 'mock-lesungen', `${key}.json`)
  if (!fs.existsSync(file)) throw new Error(`Mock: gespeicherte Lesung fehlt (${file})`)
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

/**
 * Lage der Zeilen im Mock: aus `positions` der gespeicherten Lesung („lesung-<name>“), sonst erfunden –
 * gleichmäßig untereinander, bei „schief“ schräg, bei „wirr“ von unten nach oben (unplausibel, wird
 * verworfen). Bei „ohnelage“ scheitert der Aufruf.
 */
function mockPositions(originalName: string, lineCount: number): number[][] {
  const stored = storedMockFile(originalName)?.positions
  if (stored) return stored
  const name = originalName.toLowerCase()
  if (name.includes('ohnelage')) throw new Error('Mock: Das Modell findet die Zeilen nicht')
  const tilt = name.includes('schief') ? 40 : 0
  const step = Math.min(30, 600 / Math.max(1, lineCount))
  const entries = Array.from({ length: lineCount }, (_, i) => {
    const y = Math.round(280 + i * step)
    return [i, 250, y, 750, y + tilt]
  })
  return name.includes('wirr') ? entries.map((e, i) => [i, ...entries[lineCount - 1 - i]!.slice(1)]) : entries
}

/** `reread`: zweite, unabhängige Lesung (Nachlesen); nur bei "nachlesen" fällt sie anders aus. */
async function mockExtraction(originalName: string, reread = false): Promise<Extraction> {
  const stored = await storedMockReading(originalName, reread)
  if (stored) return stored
  const l = mockLine
  const name = originalName.toLowerCase()
  const head = mockHead(today())
  if (name.includes('unscharf')) {
    return { ...head, isReceipt: false, hasHeader: false, hasTotal: false, merchant: null, merchantType: 'other', dateText: null, date: null, dateStatus: 'missing', time: null, receiptNumber: null, total: null, lines: [] }
  }
  if (name.includes('teil1')) {
    return {
      ...head,
      hasTotal: false,
      receiptNumber: null,
      total: null,
      lines: [l({ rawText: 'BIO BANANEN', name: 'Bio-Bananen', price: 1.79 }), l({ rawText: 'TOMATEN RISPE', name: 'Rispentomaten', price: 2.49 }), l({ rawText: 'VOLLKORNBROT', name: 'Vollkornbrot', price: 2.29 })],
    }
  }
  if (name.includes('teil2')) {
    return {
      ...head,
      merchant: null,
      hasHeader: false,
      total: 10.71,
      // Die ersten zwei Zeilen wiederholen das Ende von teil1: Ohne mindestens 2 gleiche Zeilen wird nicht
      // mehr automatisch angehängt (PLAN.md Abschnitt 19).
      lines: [
        l({ rawText: 'TOMATEN RISPE', name: 'Rispentomaten', price: 2.49 }),
        l({ rawText: 'VOLLKORNBROT', name: 'Vollkornbrot', price: 2.29 }),
        l({ rawText: 'H-MILCH 3,5%', name: 'H-Milch 3,5 %', price: 1.15 }),
        l({ rawText: 'GOUDA JUNG', name: 'Gouda jung', price: 2.99 }),
      ],
    }
  }
  if (name.includes('rabattfrage')) {
    // Rabatt ohne Prozent zwischen zwei Artikeln verschiedener Kategorie, Modell ohne Bezug: Die App
    // fragt in der Prüfliste nach. Dazu eine Tragetasche, die nur als „Sonstiges“ vorgeschlagen wird.
    return {
      ...head,
      total: 5.13,
      lines: [
        l({ rawText: 'VOLLKORNBROT', name: 'Vollkornbrot', price: 2.29 }),
        l({ kind: 'discount', rawText: 'Rabatt', name: 'Rabatt', price: -0.3 }),
        l({ rawText: 'MINERALW. 6X1,5', name: 'Mineralwasser', price: 2.94 }),
        l({ rawText: 'TRAGETASCHE', name: 'Tragetasche', price: 0.2 }),
      ],
    }
  }
  if (name.includes('gesund')) {
    // Alle drei Einstufungen der Gesundheit (PLAN.md Abschnitt 15): bevorzugt, nicht bevorzugt, ignoriert.
    return {
      ...head,
      total: 17.04,
      lines: [
        l({ rawText: 'BIO BANANEN', name: 'Bio-Bananen', price: 1.79 }),
        l({ rawText: 'H-MILCH 3,5%', name: 'H-Milch 3,5 %', price: 1.15 }),
        l({ rawText: 'SCHOKOLADE ZARTB.', name: 'Schokolade zartbitter', price: 1.49 }),
        l({ kind: 'discount', rawText: 'Rabatt Schoko', name: 'Rabatt', price: -0.34, belongsTo: 2 }),
        l({ rawText: 'CHIPS PAPRIKA', name: 'Chips Paprika', price: 1.99 }),
        l({ rawText: 'COLA 1,5L', name: 'Cola 1,5 l', price: 1.29 }),
        l({ kind: 'deposit', rawText: 'Pfand', name: 'Pfand', price: 0.25, belongsTo: 5 }),
        l({ rawText: 'BIER PILS 0,5L', name: 'Pils 0,5 l', price: 0.89 }),
        l({ rawText: 'BABYBREI APFEL', name: 'Babybrei Apfel', price: 2.29 }),
        l({ rawText: 'ZAHNCREME', name: 'Zahncreme', price: 3.95 }),
        l({ rawText: 'VOLLKORNBROT', name: 'Vollkornbrot', price: 2.29 }),
      ],
    }
  }
  if (name.includes('grenzfall')) {
    // Grenzfälle (PLAN.md Abschnitt 15): Gesundheit unsicher (Fruchtjoghurt, süßes Gebäck, Müsli), dazu eine
    // Zeile mit vermutetem Namen, bei der Kategorie und Gesundheit offen bleiben. Bananen und Milch sind sicher.
    return {
      ...head,
      total: 8.31,
      lines: [
        l({ rawText: 'FRUCHTJOGHURT ERDB.', name: 'Fruchtjoghurt Erdbeere', price: 0.49 }),
        l({ rawText: 'NUSSSCHNECKE', name: 'Nussschnecke', price: 1.29 }),
        l({ rawText: 'BACKW.MIX 4ST', name: 'Backwaren-Mix', nameSource: 'guess', price: 1.1, note: 'Testdaten: Kürzel vermutet' }),
        l({ rawText: 'KNUSPERMUESLI', name: 'Knuspermüsli', price: 2.49 }),
        l({ rawText: 'BIO BANANEN', name: 'Bio-Bananen', price: 1.79 }),
        l({ rawText: 'H-MILCH 3,5%', name: 'H-Milch 3,5 %', price: 1.15 }),
      ],
    }
  }
  if (name.includes('rabatt')) {
    // Rabatt unter dem Artikel, Pfand mit Rabatt darunter (gehört zum Getränk), Leergut, Coupon auf den Einkauf.
    return {
      ...head,
      total: 11.72,
      lines: [
        l({ rawText: 'HAEHNCHENBRUST 1KG', name: 'Hähnchenbrust 1 kg', price: 9.98 }),
        l({ kind: 'discount', rawText: 'Rabatt 20%', name: 'Rabatt 20%', price: -2.0, belongsTo: 0 }),
        l({ rawText: 'MINERALW. 6X1,5L', name: 'Mineralwasser 6 × 1,5 l', price: 2.94 }),
        l({ kind: 'deposit', rawText: 'EW-Pfand', name: 'Einwegpfand', price: 1.5, quantity: 6, belongsTo: 2 }),
        l({ kind: 'discount', rawText: 'Preisvorteil', name: 'Preisvorteil', price: -0.44, belongsTo: 2 }),
        l({ rawText: 'BIO-JOGHURT NATUR', name: 'Bio-Joghurt natur', price: 0.99 }),
        l({ kind: 'deposit_return', rawText: 'Leergut', name: 'Leergut', price: -0.75 }),
        l({ kind: 'discount', rawText: 'Coupon Einkauf', name: 'Coupon Einkauf', price: -0.5, appliesToReceipt: true }),
      ],
    }
  }
  const clean = [
    l({ rawText: 'BIO BANANEN', name: 'Bio-Bananen', price: 1.79 }),
    l({ rawText: 'VOLLKORNBROT', name: 'Vollkornbrot', price: 2.29 }),
    l({ rawText: 'GOUDA JUNG', name: 'Gouda jung', price: 2.99 }),
    l({ rawText: 'MINERALW. 6X1,5', name: 'Mineralwasser', price: 2.94 }),
  ]
  if (name.includes('doppelt')) {
    // Gleicher Inhalt bei jedem Foto mit "doppelt" im Namen: zum Prüfen der Duplikaterkennung.
    return { ...head, time: '12:05', receiptNumber: '0815', tseTransactionNumber: '123456', total: 10.01, lines: clean }
  }
  if (name.includes('ohnedatum')) return { ...mockHead(null, null, false), total: 10.01, lines: clean }
  if (name.includes('datum6')) {
    // Gedruckt war ein zweistelliger Tag, die erste Ziffer fehlt; das Modell merkt das nicht. Vormonat,
    // damit 06., 16. und 26. vor dem Aufnahmetag liegen (der Server bietet alle drei an).
    const date = `${addDays(`${today().slice(0, 8)}01`, -1).slice(0, 8)}06`
    return { ...mockHead(date), dateText: `6.${date.slice(5, 7)}.${date.slice(0, 4)}`, total: 10.01, lines: clean }
  }
  if (name.includes('czk')) {
    // Tankquittung nur in Kronen, mit Rabatt auf den Kaffee: zählt erst nach dem Euro-Betrag.
    return {
      ...head,
      merchant: 'Testtankstelle CZ',
      merchantType: 'gas_station',
      currency: 'CZK',
      receiptNumber: '7700123',
      total: 1588.0,
      lines: [
        l({ rawText: 'NAFTA DIESEL', name: 'Diesel', price: 1500.0, quantity: 33.4 }),
        l({ rawText: 'KAVA LATTE', name: 'Kaffee Latte', price: 98.0 }),
        l({ kind: 'discount', rawText: 'SLEVA 10%', name: 'Rabatt 10 %', price: -9.8, belongsTo: 1 }),
        l({ kind: 'deposit', rawText: 'ZALOHA', name: 'Pfand', price: 3.0 }),
        l({ kind: 'deposit_return', rawText: 'VRACENI ZALOHY', name: 'Leergut', price: -3.2 }),
      ],
    }
  }
  if (name.includes('langsam')) {
    await sleep(MOCK_SLOW_MS)
    return { ...head, merchant: SLOW_MERCHANT, total: 10.01, lines: clean }
  }
  if (name.includes('nachlesen')) {
    // Erste Lesung: ein Preis unsicher und falsch, Summe weicht ab. Das Nachlesen liest ihn richtig.
    return {
      ...head,
      total: 10.01,
      lines: [
        clean[0]!,
        clean[1]!,
        reread ? clean[2]! : l({ rawText: 'GOUDA JUNG', name: 'Gouda jung', price: 2.69, priceStatus: 'uncertain' }),
        clean[3]!,
      ],
    }
  }
  return {
    ...head,
    total: 9.7,
    lines: [
      l({ rawText: 'BIO BANANEN', name: 'Bio-Bananen', price: 1.79 }),
      l({ rawText: 'KNOBL.BAG 2ST', name: 'Knoblauchbaguette', nameSource: 'guess', price: 1.98, note: 'Testdaten: Kürzel vermutet' }),
      l({ rawText: 'GOUDA JUNG', name: 'Gouda jung', price: 2.69, textStatus: 'uncertain' }),
      l({ rawText: 'MINERALW. 6X1,5', name: 'Mineralwasser', price: 2.94 }),
    ],
  }
}

async function mockClassifications(request: ClassifyRequest, categories: CategoryRow[]): Promise<LlmVote[]> {
  if (request.merchant === SLOW_MERCHANT) await sleep(MOCK_SLOW_MS)
  return request.ask.map((nr) => ({ ...mockClassification(request.lines[nr]!, categories), ...mockHealth(request.lines[nr]!) }))
}

/** Eine Zeile der Einordnungstabelle des Mocks: Antwort für einen Bon-Text (alle Felder dürfen fehlen). */
interface MockRating {
  /** Schlüssel der Kategorie, z. B. "obst-gemuese"; fehlt = keine Kategorie */
  category?: string | null
  /** Sicherheit der Kategorie (Standard 0,95); unter CLASSIFY_MIN_CONFIDENCE bleibt es beim Vorschlag */
  confidence?: number
  health?: Health | null
  /** Sicherheit der Gesundheit (Standard 0,95); unter HEALTH_MIN_CONFIDENCE bleibt sie offen mit Vorschlag */
  healthConfidence?: number
  productType?: string | null
}

let mockTableCache: { mtimeMs: number; table: Record<string, MockRating> } | null = null

/**
 * Einordnungstabelle des Mocks: `<DATA_DIR>/mock-einordnung.json`, Bon-Text (Großschreibung egal) → `MockRating`.
 * Geht den festen Antworten vor; so ordnet der Mock auch erfundene Bons ein (scripts/demo-data.ts). Ohne Datei
 * oder ohne Eintrag null.
 */
function mockRating(rawText: string): MockRating | null {
  const file = path.join(config.dataDir, 'mock-einordnung.json')
  if (!fs.existsSync(file)) return null
  const { mtimeMs } = fs.statSync(file)
  if (mockTableCache?.mtimeMs !== mtimeMs) {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, MockRating>
    mockTableCache = { mtimeMs, table: Object.fromEntries(Object.entries(raw).map(([k, v]) => [k.trim().toUpperCase(), v])) }
  }
  return mockTableCache.table[rawText.trim().toUpperCase()] ?? null
}

/**
 * Gesundheit, Sicherheit und Produktart im Mock, nach dem Bon-Text der Testdaten (zuerst die Einordnungstabelle).
 * Unbekanntes bleibt ohne Antwort; Grenzfälle (Dateiname `grenzfall`) liegen unter der Schwelle.
 */
function mockHealth(line: ClassifyLine): HealthGuess {
  const rated = mockRating(line.rawText)
  if (rated) {
    const health = rated.health ?? null
    return { health, healthConfidence: health ? (rated.healthConfidence ?? 0.95) : null, productType: rated.productType ?? null }
  }
  const t = line.rawText.toUpperCase()
  const unsure: Array<[RegExp, Health, string, number]> = [
    [/FRUCHTJOGHURT/, 'preferred', 'Fruchtjoghurt', 0.55],
    [/SCHNECKE/, 'not_preferred', 'Nussschnecke', 0.62],
    [/BACKW/, 'preferred', 'Gebäck', 0.6],
    [/MUESLI/, 'preferred', 'Müsli', 0.58],
  ]
  const doubt = unsure.find(([re]) => re.test(t))
  if (doubt) return { health: doubt[1], healthConfidence: doubt[3], productType: doubt[2] }
  const table: Array<[RegExp, Health, string]> = [
    [/BANAN/, 'preferred', 'Bananen'],
    [/TOMAT/, 'preferred', 'Tomaten'],
    [/MILCH/, 'preferred', 'H-Milch'],
    [/GOUDA/, 'preferred', 'Gouda'],
    [/JOGHURT/, 'preferred', 'Joghurt'],
    [/HAEHNCHEN/, 'preferred', 'Hähnchenbrust'],
    [/BROT/, 'preferred', 'Brot'],
    [/BAG/, 'preferred', 'Baguette'],
    [/MINERALW/, 'preferred', 'Mineralwasser'],
    [/KAVA/, 'preferred', 'Kaffee'],
    [/SCHOKO/, 'not_preferred', 'Schokolade'],
    [/CHIPS/, 'not_preferred', 'Chips'],
    [/COLA/, 'not_preferred', 'Cola'],
    [/BIER/, 'not_preferred', 'Bier'],
    [/BABYBREI/, 'ignored', 'Babybrei'],
    [/ZAHNCREME/, 'ignored', 'Zahncreme'],
    [/DIESEL/, 'ignored', 'Diesel'],
    [/TRAGETASCHE/, 'ignored', 'Tragetasche'],
  ]
  const hit = table.find(([re]) => re.test(t))
  return hit ? { health: hit[1], healthConfidence: 0.95, productType: hit[2] } : { health: null, healthConfidence: null, productType: null }
}

function mockClassification(line: ClassifyLine, categories: CategoryRow[]): Vote {
  const guess = (key: string, confidence: number): Vote => ({
    categoryId: categories.find((c) => c.key === key)?.id ?? null,
    confidence,
  })
  const rated = mockRating(line.rawText)
  if (rated) return rated.category ? guess(rated.category, rated.confidence ?? 0.95) : { categoryId: null, confidence: 0 }
  const t = line.rawText.toUpperCase()
  if (/BACKW/.test(t)) return guess('backwaren', 0.62)
  if (/SCHNECKE/.test(t)) return guess('backwaren', 0.93)
  if (/MUESLI/.test(t)) return guess('vorraete-fertiges', 0.9)
  if (/BANAN|TOMAT/.test(t)) return guess('obst-gemuese', 0.97)
  if (/MILCH|GOUDA|JOGHURT/.test(t)) return guess('milch-eier', 0.95)
  if (/HAEHNCHEN|SALAMI/.test(t)) return guess('fleisch-fisch', 0.94)
  if (/BROT/.test(t)) return guess('backwaren', 0.96)
  if (/MINERALW|KAVA|COLA|BIER/.test(t)) return guess('getraenke', 0.93)
  if (/SCHOKO|CHIPS/.test(t)) return guess('suesses-snacks', 0.95)
  if (/BABYBREI/.test(t)) return guess('baby-kind', 0.94)
  if (/ZAHNCREME/.test(t)) return guess('haushalt-drogerie', 0.95)
  if (/DIESEL/.test(t)) return guess('tanken-auto', 0.96)
  if (/TRAGETASCHE/.test(t)) return guess('sonstiges', 0.95)
  if (/BAG/.test(t)) return guess('backwaren', 0.41)
  return { categoryId: null, confidence: 0 }
}
