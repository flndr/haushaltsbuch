// Positionen-Seite: Zustand in der Adresse, Filtern, Sortieren, Gruppieren und Schnellabfragen.
// Reine Logik ohne Browser und ohne Datenbank; die Web-App benutzt sie, getestet in positions.test.ts.
// Aufbau und Begriffe: docs/PLAN.md Abschnitt 10 und data/eval/prototypen/oberflaeche/plan.md.
import { stripInvisible } from './text.ts'
import type { Health, HealthState, ItemRow } from './types.ts'

/**
 * Stand der Gesundheit aus Einstufung und Vorschlag (PLAN.md Abschnitt 15): eine Einstufung, `uncertain` =
 * offen, das Modell war unsicher (Vorschlag zum Prüfen), null = noch nicht eingestuft.
 */
export function healthState(health: Health | null, suggested: Health | null): HealthState {
  return health ?? (suggested ? 'uncertain' : null)
}

// ---- Zustand ------------------------------------------------------------------------------------

/**
 * Besonderheiten (Parameter `nur`), untereinander ODER-verknüpft. offen = Kategorie offen
 * (unklassifiziert, mit oder ohne Vorschlag); gesundheit = Gesundheit offen (das Modell war unsicher,
 * Vorschlag zum Prüfen, wie `gesund=pruefen`). Beide liegen in der Prüfliste.
 */
export type Special = 'offen' | 'gesundheit' | 'unsicher' | 'rabatt' | 'ohnedatum'
export const SPECIALS: Record<Special, string> = {
  offen: 'Kategorie offen',
  gesundheit: 'Gesundheit offen',
  unsicher: 'Unsicher gelesen',
  rabatt: 'Mit Rabatt',
  ohnedatum: 'Bon ohne Datum',
}
const SPECIAL_KEYS = Object.keys(SPECIALS) as Special[]

/**
 * Gesundheit (Parameter `gesund`, PLAN.md Abschnitt 15), untereinander ODER-verknüpft. pruefen = offen, das
 * Modell war unsicher (Vorschlag in der Prüfliste); offen = noch nicht eingestuft, ohne Vorschlag (dazu
 * Rabatte ohne Artikel). Jede Position hat genau einen Wert.
 */
export type HealthFilter = 'bevorzugt' | 'nicht' | 'ignoriert' | 'pruefen' | 'offen'
export const HEALTH_FILTERS: Record<HealthFilter, string> = {
  bevorzugt: 'Bevorzugt',
  nicht: 'Nicht bevorzugt',
  ignoriert: 'Ignoriert',
  pruefen: 'Offen – bitte prüfen',
  offen: 'Noch nicht eingestuft',
}
export const HEALTH_FILTER_KEYS = Object.keys(HEALTH_FILTERS) as HealthFilter[]

/** Wert von `gesund` zum Stand der Gesundheit (`healthState`). */
export function healthFilterOf(state: HealthState): HealthFilter {
  return state === 'preferred'
    ? 'bevorzugt'
    : state === 'not_preferred'
      ? 'nicht'
      : state === 'ignored'
        ? 'ignoriert'
        : state === 'uncertain'
          ? 'pruefen'
          : 'offen'
}

/** Stand der Gesundheit einer Zeile der Positionen-Seite. */
export function rowHealth(row: Pick<ItemRow, 'health' | 'suggestedHealth'>): HealthState {
  return healthState(row.health, row.suggestedHealth)
}

/** Ansicht: einzelne Positionen oder gruppiert. */
export type Grouping = '' | 'produkt' | 'haendler'
export const GROUPINGS: Record<Grouping, string> = { '': 'Einzeln', produkt: 'Produkte', haendler: 'Händler' }

/** Wert von `kat` für „Unklassifiziert“. */
export const NO_CATEGORY = 'ohne'

/** Der ganze Zustand der Seite; wird 1:1 in die Adresse geschrieben. */
export interface PositionsQuery {
  von: string
  bis: string
  /** Kategorie-IDs als Text oder NO_CATEGORY; ODER-verknüpft */
  kat: string[]
  haendler: string[]
  suche: string
  /** Betrag pro Position in Euro, wie eingegeben ("5", "20,50"); auf den bezahlten Betrag */
  min: string
  max: string
  nur: Special[]
  /** Gesundheit (`gesund`), ODER-verknüpft */
  gesund: HealthFilter[]
  /** Regelschlüssel eines Produkts (Drill-down aus der Produktgruppe) */
  produkt: string
  gruppe: Grouping
  /** z. B. "-betrag"; leer = Standard der Ansicht */
  sort: string
  /**
   * Filter „Ausgeschlossen“ (Parameter `ausgeschlossen=1`, PLAN.md Abschnitt 14): an = nur, was nicht im
   * Haushaltsbuch zählt; aus (Standard) = Ausgeschlossenes ist unsichtbar, auch in Zählern und
   * Schnellabfragen.
   */
  ausgeschlossen: boolean
}

/** Gehört eine Position zur gewählten Sicht (Haushaltsbuch oder „Ausgeschlossen“)? */
export function inScope(row: Pick<ItemRow, 'excluded'>, q: Pick<PositionsQuery, 'ausgeschlossen'>): boolean {
  return (row.excluded !== null) === q.ausgeschlossen
}

/** Sortierschlüssel je Ansicht; der erste Klick sortiert in der angegebenen Richtung. */
export const SORT_KEYS: Record<Grouping, Record<string, 'asc' | 'desc'>> = {
  '': { datum: 'desc', haendler: 'asc', name: 'asc', kategorie: 'asc', lesung: 'desc', rabatt: 'desc', betrag: 'desc' },
  produkt: { name: 'asc', anzahl: 'desc', preis: 'desc', summe: 'desc' },
  haendler: { name: 'asc', anzahl: 'desc', summe: 'desc' },
}

export const SORT_LABELS: Record<string, string> = {
  '-datum': 'Neueste zuerst',
  datum: 'Älteste zuerst',
  '-betrag': 'Teuerste zuerst',
  betrag: 'Günstigste zuerst',
  '-rabatt': 'Größter Rabatt zuerst',
  rabatt: 'Kleinster Rabatt zuerst',
  name: 'Name A–Z',
  '-name': 'Name Z–A',
  kategorie: 'Kategorie',
  '-kategorie': 'Kategorie, umgekehrt',
  haendler: 'Händler A–Z',
  '-haendler': 'Händler Z–A',
  '-lesung': 'Unsichere zuerst',
  lesung: 'Sichere zuerst',
  '-summe': 'Höchste Summe zuerst',
  summe: 'Niedrigste Summe zuerst',
  '-anzahl': 'Am häufigsten zuerst',
  anzahl: 'Am seltensten zuerst',
  '-preis': 'Höchster Ø-Preis zuerst',
  preis: 'Niedrigster Ø-Preis zuerst',
}

/** Einträge der Sortier-Auswahl (Handy) je Ansicht. */
export const SORT_MENU: Record<Grouping, string[]> = {
  '': ['-datum', 'datum', '-betrag', 'betrag', '-rabatt', 'name', 'kategorie', 'haendler', '-lesung'],
  produkt: ['-summe', '-anzahl', '-preis', 'preis', 'name'],
  haendler: ['-summe', '-anzahl', 'name'],
}

/** Standard: neueste zuerst (auch beim Einstieg über eine Kategorie), gruppiert die höchste Summe. */
export function defaultSort(gruppe: Grouping): string {
  return gruppe ? '-summe' : '-datum'
}

export function effectiveSort(q: Pick<PositionsQuery, 'sort' | 'gruppe'>): string {
  const base = q.sort.replace(/^-/, '')
  return q.sort && base in SORT_KEYS[q.gruppe] ? q.sort : defaultSort(q.gruppe)
}

/** Nächste Sortierung beim Klick auf einen Spaltenkopf: erst die sinnvolle Richtung, dann umgedreht. */
export function toggleSort(q: Pick<PositionsQuery, 'sort' | 'gruppe'>, key: string): string {
  const current = effectiveSort(q)
  if (current.replace(/^-/, '') === key) return current.startsWith('-') ? key : '-' + key
  return SORT_KEYS[q.gruppe][key] === 'desc' ? '-' + key : key
}

const ISO = /^\d{4}-\d{2}-\d{2}$/

/** Gültiges Datum YYYY-MM-DD (kein 30. Februar). */
export function isIsoDate(s: string | null | undefined): s is string {
  if (!s || !ISO.test(s)) return false
  const d = new Date(s + 'T00:00:00Z')
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

export function emptyQuery(period: { von: string; bis: string }): PositionsQuery {
  return { ...period, kat: [], haendler: [], suche: '', min: '', max: '', nur: [], gesund: [], produkt: '', gruppe: '', sort: '', ausgeschlossen: false }
}

/**
 * Liest den Zustand aus der Adresse. Ungültiges wird still ignoriert (und verschwindet beim nächsten
 * Schreiben); ohne gültigen Zeitraum gilt `fallback`.
 */
export function parseQuery(
  search: string | URLSearchParams,
  fallback: { von: string; bis: string },
  categoryIds?: ReadonlySet<number>,
): PositionsQuery {
  const p = typeof search === 'string' ? new URLSearchParams(search) : search
  const q = emptyQuery(fallback)
  const von = p.get('von')
  const bis = p.get('bis')
  if (isIsoDate(von) && isIsoDate(bis) && von <= bis) {
    q.von = von
    q.bis = bis
  }
  const unique = <T,>(xs: T[]) => [...new Set(xs)]
  q.kat = unique(
    p.getAll('kat').filter((k) => k === NO_CATEGORY || (/^\d+$/.test(k) && (!categoryIds || categoryIds.has(Number(k))))),
  )
  q.haendler = unique(p.getAll('haendler').map((h) => h.trim()).filter(Boolean))
  q.suche = (p.get('suche') ?? '').trim()
  q.min = parseAmount(p.get('min') ?? '') === null ? '' : (p.get('min') ?? '').trim()
  q.max = parseAmount(p.get('max') ?? '') === null ? '' : (p.get('max') ?? '').trim()
  q.nur = unique(p.getAll('nur').filter((n): n is Special => (SPECIAL_KEYS as string[]).includes(n)))
  q.gesund = unique(p.getAll('gesund').filter((g): g is HealthFilter => (HEALTH_FILTER_KEYS as string[]).includes(g)))
  q.produkt = (p.get('produkt') ?? '').trim()
  const g = p.get('gruppe') ?? ''
  q.gruppe = g in GROUPINGS ? (g as Grouping) : ''
  q.sort = p.get('sort') ?? ''
  q.sort = effectiveSort(q) === q.sort ? q.sort : ''
  q.ausgeschlossen = p.get('ausgeschlossen') === '1'
  return q
}

/** Schreibt den Zustand als Adressteil (ohne „?“); Standardwerte bleiben weg. */
export function toSearch(q: PositionsQuery, periodOnly = false): string {
  const p = new URLSearchParams()
  p.set('von', q.von)
  p.set('bis', q.bis)
  if (!periodOnly) {
    for (const k of q.kat) p.append('kat', k)
    for (const h of q.haendler) p.append('haendler', h)
    if (q.suche) p.set('suche', q.suche)
    if (q.min) p.set('min', q.min)
    if (q.max) p.set('max', q.max)
    for (const n of q.nur) p.append('nur', n)
    for (const g of q.gesund) p.append('gesund', g)
    if (q.produkt) p.set('produkt', q.produkt)
    if (q.gruppe) p.set('gruppe', q.gruppe)
    const sort = effectiveSort(q)
    if (sort !== defaultSort(q.gruppe)) p.set('sort', sort)
    if (q.ausgeschlossen) p.set('ausgeschlossen', '1')
  }
  return p.toString()
}

/** Ändert den Zustand; eine Sortierung, die zur neuen Ansicht nicht passt, fällt auf den Standard zurück. */
export function withQuery(q: PositionsQuery, patch: Partial<PositionsQuery>): PositionsQuery {
  const next = { ...q, ...patch }
  next.sort = effectiveSort(next) === next.sort ? next.sort : ''
  return next
}

/** Zahl aktiver Filter (ohne Zeitraum, Suche, Ansicht und Sortierung) – für „Filter (2)“. */
export function activeFilterCount(q: PositionsQuery): number {
  return (
    q.kat.length + q.haendler.length + q.nur.length + q.gesund.length + (q.min ? 1 : 0) + (q.max ? 1 : 0) + (q.produkt ? 1 : 0) + (q.ausgeschlossen ? 1 : 0)
  )
}

export function hasFilter(q: PositionsQuery): boolean {
  return activeFilterCount(q) > 0 || q.suche !== ''
}

/** Alle Filter und die Suche zurücksetzen (auch „Ausgeschlossen“); Zeitraum, Ansicht und Sortierung bleiben. */
export function clearFilters(q: PositionsQuery): PositionsQuery {
  return { ...q, kat: [], haendler: [], suche: '', min: '', max: '', nur: [], gesund: [], produkt: '', ausgeschlossen: false }
}

// ---- Beträge und Text ---------------------------------------------------------------------------

/** "2,99" / "2.99" / "1.234,50" / "3" / "3 €" -> Cent; null wenn leer oder ungültig. */
export function parseAmount(input: string): number | null {
  let s = input.replace(/[\s€]/g, '').replace(/−/g, '-')
  if (!s) return null
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.')
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null
  return Math.round(parseFloat(s) * 100)
}

/** Für die Suche: klein, ohne unsichtbare Zeichen und Akzente (ä = a), Satzzeichen als Leerzeichen. */
export function normalizeSearch(s: string): string {
  return stripInvisible(s)
    .toLocaleLowerCase('de')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9ß]+/g, ' ')
    .trim()
}

export const UNKNOWN_MERCHANT = 'Unbekannter Händler'

export function merchantOf(row: Pick<ItemRow, 'merchant'>): string {
  return row.merchant?.trim() || UNKNOWN_MERCHANT
}

/** Stück laut Bon, wenn ganzzahlig; sonst 1 (Gewichtsware). Wie `units` in server/lines.ts. */
export function pieces(quantity: number | null): number {
  return quantity !== null && Number.isInteger(quantity) && quantity > 1 ? quantity : 1
}

/** Durch Rabatte gespart (positiv). Stornos zählen nicht; ein Rabatt ohne Artikel schon (wie /stats). */
export function savedOf(row: ItemRow): number {
  if (row.kind === 'discount') return -row.paidCents
  return row.cancelled ? 0 : -row.discountCents
}

// ---- Filtern ------------------------------------------------------------------------------------

export type FacetGroup = 'kat' | 'haendler' | 'nur' | 'gesund' | 'ausgeschlossen'

function specialHit(row: ItemRow, n: Special): boolean {
  if (n === 'offen') return row.categoryId === null
  if (n === 'gesundheit') return rowHealth(row) === 'uncertain'
  if (n === 'unsicher') return row.readStatus !== 'ok'
  if (n === 'rabatt') return savedOf(row) > 0
  return row.dateFromUpload
}

/**
 * Passt eine Zeile? UND zwischen den Gruppen, ODER innerhalb. `skip` lässt eine Gruppe aus (Zähler).
 * Die Sicht (Haushaltsbuch oder „Ausgeschlossen“) gilt immer, außer beim Zähler des Filters selbst.
 */
export function matches(row: ItemRow, q: PositionsQuery, skip?: FacetGroup, needle = normalizeSearch(q.suche)): boolean {
  if (row.date < q.von || row.date > q.bis) return false
  if (skip === 'ausgeschlossen' ? row.excluded === null : !inScope(row, q)) return false
  if (skip !== 'kat' && q.kat.length > 0 && !q.kat.includes(row.categoryId === null ? NO_CATEGORY : String(row.categoryId))) return false
  if (skip !== 'haendler' && q.haendler.length > 0 && !q.haendler.includes(merchantOf(row))) return false
  if (skip !== 'nur' && q.nur.length > 0 && !q.nur.some((n) => specialHit(row, n))) return false
  if (skip !== 'gesund' && q.gesund.length > 0 && !q.gesund.includes(healthFilterOf(rowHealth(row)))) return false
  if (q.produkt && row.ruleKey !== q.produkt) return false
  const min = parseAmount(q.min)
  const max = parseAmount(q.max)
  if (min !== null && row.paidCents < min) return false
  if (max !== null && row.paidCents > max) return false
  if (needle) {
    const hay = normalizeSearch(`${row.name} ${row.rawText} ${merchantOf(row)}`)
    if (!needle.split(' ').every((w) => hay.includes(w))) return false
  }
  return true
}

export function filterRows(rows: ItemRow[], q: PositionsQuery, skip?: FacetGroup): ItemRow[] {
  const needle = normalizeSearch(q.suche)
  return rows.filter((r) => matches(r, q, skip, needle))
}

export interface Facets {
  /** je Kategorie (ID als Text oder NO_CATEGORY): Positionen bei sonst gleichen Filtern */
  kat: Map<string, number>
  haendler: Map<string, number>
  nur: Record<Special, number>
  gesund: Record<HealthFilter, number>
  /** ausgeschlossene Positionen bei sonst gleichen Filtern */
  ausgeschlossen: number
}

/** Zähler der Filter: wie viele Positionen dieser Eintrag zeigt, wenn alle anderen Filter bleiben. */
export function facets(rows: ItemRow[], q: PositionsQuery): Facets {
  const kat = new Map<string, number>()
  for (const r of filterRows(rows, q, 'kat')) {
    const k = r.categoryId === null ? NO_CATEGORY : String(r.categoryId)
    kat.set(k, (kat.get(k) ?? 0) + 1)
  }
  const haendler = new Map<string, number>()
  for (const r of filterRows(rows, q, 'haendler')) haendler.set(merchantOf(r), (haendler.get(merchantOf(r)) ?? 0) + 1)
  const nurRows = filterRows(rows, q, 'nur')
  const nur = Object.fromEntries(SPECIAL_KEYS.map((n) => [n, nurRows.filter((r) => specialHit(r, n)).length])) as Record<Special, number>
  const gesund = Object.fromEntries(HEALTH_FILTER_KEYS.map((g) => [g, 0])) as Record<HealthFilter, number>
  for (const r of filterRows(rows, q, 'gesund')) gesund[healthFilterOf(rowHealth(r))]++
  return { kat, haendler, nur, gesund, ausgeschlossen: filterRows(rows, q, 'ausgeschlossen').length }
}

// ---- Sortieren ----------------------------------------------------------------------------------

const collator = new Intl.Collator('de', { sensitivity: 'base', numeric: true })

export interface SortOptions {
  /** Reihenfolge der Kategorien (wie in der Datenbank); Unklassifiziert zuletzt */
  categoryRank?: (id: number | null) => number
}

/** Gleichstand: neuere Bons zuerst, innerhalb eines Bons in Bon-Reihenfolge. */
function tiebreak(a: ItemRow, b: ItemRow): number {
  return b.date.localeCompare(a.date) || b.receiptId - a.receiptId || a.id - b.id
}

export function sortRows(rows: ItemRow[], sort: string, opts: SortOptions = {}): ItemRow[] {
  const rank = opts.categoryRank ?? ((id: number | null) => (id === null ? Number.MAX_SAFE_INTEGER : id))
  const desc = sort.startsWith('-')
  const key = sort.replace(/^-/, '')
  const base: Record<string, (a: ItemRow, b: ItemRow) => number> = {
    datum: (a, b) => a.date.localeCompare(b.date) || a.receiptId - b.receiptId || (desc ? b.id - a.id : a.id - b.id),
    betrag: (a, b) => a.paidCents - b.paidCents,
    rabatt: (a, b) => savedOf(a) - savedOf(b),
    name: (a, b) => collator.compare(a.name, b.name),
    kategorie: (a, b) => rank(a.categoryId) - rank(b.categoryId),
    haendler: (a, b) => collator.compare(merchantOf(a), merchantOf(b)),
    lesung: (a, b) => Number(a.readStatus !== 'ok') - Number(b.readStatus !== 'ok'),
  }
  const cmp = base[key] ?? base.datum!
  return rows.slice().sort((a, b) => (desc ? -cmp(a, b) : cmp(a, b)) || tiebreak(a, b))
}

// ---- Gruppieren ---------------------------------------------------------------------------------

export interface RowGroup {
  /** Regelschlüssel bzw. Händlername */
  key: string
  /** Produkt: Name des jüngsten Kaufs; Händler: Name */
  label: string
  rows: ItemRow[]
  /** Produkt: Stück (Menge laut Bon, wenn ganzzahlig); Händler: Positionen */
  count: number
  receipts: number
  sumCents: number
  savedCents: number
  /** Ø Preis pro Stück */
  avgCents: number
  /** Spanne der Preise pro Stück (nach Rabatt) */
  minUnitCents: number
  maxUnitCents: number
  /** häufigste Kategorie */
  categoryId: number | null
  /** true = Käufe in verschiedenen Kategorien (Hinweis auf eine falsche Zuordnung) */
  mixedCategories: boolean
  lastDate: string
}

export function groupRows(rows: ItemRow[], by: 'produkt' | 'haendler'): RowGroup[] {
  const map = new Map<string, { rows: ItemRow[]; cats: Map<number | null, number> }>()
  for (const r of rows) {
    const key = by === 'produkt' ? r.ruleKey || `#${r.id}` : merchantOf(r)
    let g = map.get(key)
    if (!g) map.set(key, (g = { rows: [], cats: new Map() }))
    g.rows.push(r)
    g.cats.set(r.categoryId, (g.cats.get(r.categoryId) ?? 0) + 1)
  }
  return [...map].map(([key, g]) => {
    const newest = g.rows.slice().sort(tiebreak)[0]!
    const count = by === 'produkt' ? g.rows.reduce((n, r) => n + pieces(r.quantity), 0) : g.rows.length
    const units = g.rows.map((r) => Math.round(r.paidCents / pieces(r.quantity)))
    const sumCents = g.rows.reduce((s, r) => s + r.paidCents, 0)
    return {
      key,
      label: by === 'produkt' ? newest.name : key,
      rows: g.rows,
      count,
      receipts: new Set(g.rows.map((r) => r.receiptId)).size,
      sumCents,
      savedCents: g.rows.reduce((s, r) => s + savedOf(r), 0),
      avgCents: Math.round(sumCents / count),
      minUnitCents: Math.min(...units),
      maxUnitCents: Math.max(...units),
      categoryId: [...g.cats].sort((a, b) => b[1] - a[1])[0]![0],
      mixedCategories: g.cats.size > 1,
      lastDate: newest.date,
    }
  })
}

export function sortGroups(groups: RowGroup[], sort: string): RowGroup[] {
  const desc = sort.startsWith('-')
  const key = sort.replace(/^-/, '')
  const base: Record<string, (a: RowGroup, b: RowGroup) => number> = {
    summe: (a, b) => a.sumCents - b.sumCents,
    anzahl: (a, b) => a.count - b.count,
    preis: (a, b) => a.avgCents - b.avgCents,
    name: (a, b) => collator.compare(a.label, b.label),
  }
  const cmp = base[key] ?? base.summe!
  return groups.slice().sort((a, b) => (desc ? -cmp(a, b) : cmp(a, b)) || b.sumCents - a.sumCents || collator.compare(a.label, b.label))
}

// ---- Kennzahlen ---------------------------------------------------------------------------------

export interface Summary {
  count: number
  receipts: number
  /** bezahlt, nach Rabatten */
  paidCents: number
  /** vor Rabatten (Preis laut Bon; Rabatte ohne Artikel zählen als Rabatt) */
  grossCents: number
  /** zugerechnete Rabatte, negativ */
  discountCents: number
  /** durch Rabatte gespart (positiv, ohne Stornos) */
  savedCents: number
}

export function summarize(rows: ItemRow[]): Summary {
  let paidCents = 0
  let grossCents = 0
  let savedCents = 0
  for (const r of rows) {
    paidCents += r.paidCents
    grossCents += r.kind === 'discount' ? 0 : r.priceCents
    savedCents += savedOf(r)
  }
  return {
    count: rows.length,
    receipts: new Set(rows.map((r) => r.receiptId)).size,
    paidCents,
    grossCents,
    discountCents: paidCents - grossCents,
    savedCents,
  }
}

// ---- Zeitraum -----------------------------------------------------------------------------------

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** Jahr mit vier Stellen ("0026" bleibt 0026, nicht 1926). */
function year4(year: number): string {
  return String(year).padStart(4, '0')
}

/** Tage im Monat (month 0..11), gregorianisch; ohne `Date`, das Jahre 0–99 auf 1900–1999 abbildet. */
function daysInMonth(year: number, month: number): number {
  if (month === 1) return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28
  return [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month]!
}

/** Erster und letzter Tag eines Monats (month 0..11, darf über- oder unterlaufen: 12 = Januar des Folgejahres). */
export function monthRange(year: number, month: number): { von: string; bis: string } {
  const total = year * 12 + month
  const y = Math.floor(total / 12)
  const m = total - y * 12
  return { von: `${year4(y)}-${pad2(m + 1)}-01`, bis: `${year4(y)}-${pad2(m + 1)}-${pad2(daysInMonth(y, m))}` }
}

export function yearRange(year: number): { von: string; bis: string } {
  return { von: `${year4(year)}-01-01`, bis: `${year4(year)}-12-31` }
}

/** Ist der Zeitraum genau ein Monat? Dann der Vormonat, sonst null (Vergleich nur im Monatsmodus). */
export function previousMonth(q: { von: string; bis: string }): { von: string; bis: string } | null {
  const y = Number(q.von.slice(0, 4))
  const m = Number(q.von.slice(5, 7)) - 1
  const cur = monthRange(y, m)
  if (cur.von !== q.von || cur.bis !== q.bis) return null
  return monthRange(y, m - 1)
}

// ---- Schnellabfragen ----------------------------------------------------------------------------

export type QuickId = 'teuerste' | 'haeufigste' | 'ersparnis' | 'offen'

export const QUICKS: Array<{ id: QuickId; label: string; description: string }> = [
  { id: 'teuerste', label: 'Teuerste dieses Jahr', description: 'Alle Positionen des Jahres, teuerste zuerst' },
  { id: 'haeufigste', label: 'Häufigste Produkte', description: 'Gleiche Produkte zusammengefasst' },
  { id: 'ersparnis', label: 'Größte Ersparnis', description: 'Positionen mit Rabatt, größter zuerst' },
  { id: 'offen', label: 'Offen oder unsicher', description: 'Kategorie oder Gesundheit offen, unsicher gelesen' },
]

function sameSet(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x))
}

/** Ist die Schnellabfrage gerade aktiv? `today` = heutiges Datum (YYYY-MM-DD). */
export function quickActive(id: QuickId, q: PositionsQuery, today: string): boolean {
  const sort = effectiveSort(q)
  if (id === 'teuerste') {
    const y = yearRange(Number(today.slice(0, 4)))
    return q.von === y.von && q.bis === y.bis && q.gruppe === '' && sort === '-betrag'
  }
  if (id === 'haeufigste') return q.gruppe === 'produkt' && sort === '-anzahl'
  if (id === 'ersparnis') return q.gruppe === '' && sameSet(q.nur, ['rabatt']) && sort === '-rabatt'
  return q.gruppe === '' && sameSet(q.nur, OPEN_QUICK)
}

/** Schnellabfrage „Offen oder unsicher“: offene Kategorie, offene Gesundheit oder unsicher gelesen. */
const OPEN_QUICK: Special[] = ['offen', 'gesundheit', 'unsicher']

/**
 * Schnellabfrage antippen: setzt nur ihre eigenen Parameter (eine gefilterte Kategorie bleibt);
 * ist sie schon aktiv, nimmt sie sie zurück.
 */
export function applyQuick(id: QuickId, q: PositionsQuery, today: string): PositionsQuery {
  const on = quickActive(id, q, today)
  const year = Number(today.slice(0, 4))
  const month = Number(today.slice(5, 7)) - 1
  let patch: Partial<PositionsQuery>
  if (id === 'teuerste') patch = on ? { ...monthRange(year, month), sort: '' } : { ...yearRange(year), gruppe: '', sort: '-betrag' }
  else if (id === 'haeufigste') patch = on ? { gruppe: '', sort: '' } : { gruppe: 'produkt', sort: '-anzahl' }
  else if (id === 'ersparnis') patch = on ? { nur: [], sort: '' } : { gruppe: '', nur: ['rabatt'], sort: '-rabatt' }
  else patch = on ? { nur: [] } : { gruppe: '', nur: [...OPEN_QUICK] }
  return withQuery(q, patch)
}

// ---- Liste, Sortier-Auswahl und Auswahl in Worten (Richtung C) --------------------------------------

/** Einträge der Sortier-Auswahl; eine Sortierung, die nicht im Menü steht (Spaltenkopf), kommt vorn dazu. */
export function sortChoices(q: Pick<PositionsQuery, 'sort' | 'gruppe'>): string[] {
  const sort = effectiveSort(q)
  const menu = SORT_MENU[q.gruppe]
  return menu.includes(sort) ? menu : [sort, ...menu]
}

/** Gruppiert die Liste nach Tagen? Nur bei einzelnen Positionen, nach Datum sortiert (neueste oder älteste zuerst). */
export function byDay(q: Pick<PositionsQuery, 'sort' | 'gruppe'>): boolean {
  return q.gruppe === '' && effectiveSort(q).replace(/^-/, '') === 'datum'
}

export interface DayGroup {
  /** YYYY-MM-DD */
  date: string
  /** gezeigte Positionen des Tages, in Listenreihenfolge */
  rows: ItemRow[]
  /** Summe aller Positionen des Tages in der Auswahl – auch der noch nicht gezeigten */
  sumCents: number
}

/**
 * Tagesgruppen für die Liste: aufeinanderfolgende Zeilen von `shown` mit demselben Datum (die Liste ist
 * nach Datum sortiert). Die Tagessumme zählt alle Positionen der Auswahl `all` an diesem Tag, damit sie
 * beim Nachladen nicht springt.
 */
export function dayGroups(shown: ItemRow[], all: ItemRow[]): DayGroup[] {
  const sums = new Map<string, number>()
  for (const r of all) sums.set(r.date, (sums.get(r.date) ?? 0) + r.paidCents)
  const groups: DayGroup[] = []
  for (const r of shown) {
    const last = groups[groups.length - 1]
    if (last && last.date === r.date) last.rows.push(r)
    else groups.push({ date: r.date, rows: [r], sumCents: sums.get(r.date) ?? r.paidCents })
  }
  return groups
}

function both(a: string[]): string {
  return a.length === 2 ? `${a[0]} und ${a[1]}` : a[0]!
}

/**
 * Die Auswahl in Worten für die Zeile im Helden („Milchprodukte & Eier · Rewe · „milch““), ohne Zeitraum.
 * Ohne Filter und Suche: „alle Positionen“. Die Schnellabfrage „Offen oder unsicher“ steht als ein Teil da.
 */
export function selectionParts(
  q: PositionsQuery,
  categoryName: (kat: string) => string,
  productName: (key: string) => string | null,
): string[] {
  const parts: string[] = []
  if (q.ausgeschlossen) parts.push('Nicht im Haushaltsbuch')
  if (q.produkt) parts.push(productName(q.produkt) ?? q.produkt)
  if (q.kat.length > 0) parts.push(q.kat.length <= 2 ? both(q.kat.map(categoryName)) : `${q.kat.length} Kategorien`)
  if (q.haendler.length > 0) parts.push(q.haendler.length <= 2 ? both(q.haendler) : `${q.haendler.length} Händler`)
  if (q.gesund.length > 0) parts.push(q.gesund.map((g) => HEALTH_FILTERS[g]).join(' oder '))
  if (q.nur.length > 0) parts.push(sameSet(q.nur, OPEN_QUICK) ? 'offen oder unsicher' : q.nur.map((n) => SPECIALS[n]).join(' oder '))
  if (q.min && q.max) parts.push(`${q.min} bis ${q.max} €`)
  else if (q.min) parts.push(`ab ${q.min} €`)
  else if (q.max) parts.push(`bis ${q.max} €`)
  if (q.suche) parts.push(`„${q.suche}“`)
  if (parts.length === 0) parts.push('alle Positionen')
  return parts
}

// ---- Titel ----------------------------------------------------------------------------------------

/**
 * Titel der Liste: Produktname, eine Kategorie, „A und B“, „3 Kategorien“, „Ausgeschlossen“ oder
 * „Alle Positionen“; `kind` ist die Art für die Zeile darüber.
 */
export function listTitle(
  q: PositionsQuery,
  categoryName: (kat: string) => string,
  productName: (key: string) => string | null,
): { kind: 'Produkt' | 'Kategorie' | 'Kategorien' | 'Gesundheit' | 'Positionen'; title: string } {
  if (q.produkt) return { kind: 'Produkt', title: productName(q.produkt) ?? q.produkt }
  if (q.gesund.length === 1 && q.kat.length === 0 && !q.ausgeschlossen) return { kind: 'Gesundheit', title: HEALTH_FILTERS[q.gesund[0]!] }
  if (q.kat.length === 1) return { kind: 'Kategorie', title: categoryName(q.kat[0]!) }
  if (q.kat.length === 2) return { kind: 'Kategorien', title: q.kat.map(categoryName).join(' und ') }
  if (q.kat.length > 2) return { kind: 'Kategorien', title: `${q.kat.length} Kategorien` }
  if (q.ausgeschlossen) return { kind: 'Positionen', title: 'Ausgeschlossen' }
  return { kind: 'Positionen', title: 'Alle Positionen' }
}
