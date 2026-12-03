import type { CSSProperties } from 'react'
import type { Category, CategoryArea, LineKind, MerchantType } from '../../shared/types.ts'
import { categoryKeyOf, categoryStyle, chartRank, PALETTE } from './palette.ts'

const eurFmt = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' })
const numFmt = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** 2391 -> "23,91 €" */
export function eur(cents: number): string {
  return eurFmt.format(cents / 100)
}

/** 2391 -> "23,91" (ohne Währungszeichen, für große Zahlen, bei denen „€“ eigens gesetzt wird) */
export function eurNum(cents: number): string {
  return numFmt.format(cents / 100).replace('-', '−')
}

/** -245 -> "−2,45 €" (echtes Minuszeichen) */
export function eurSigned(cents: number): string {
  return (cents < 0 ? '−' : '') + eur(Math.abs(cents))
}

/** 2391 -> "24 €" (für Balkenbeschriftungen) */
export function eurShort(cents: number): string {
  return Math.round(cents / 100).toLocaleString('de-DE') + ' €'
}

/** 299 -> "2,99" (für Eingabefelder) */
export function centsToInput(cents: number | null | undefined): string {
  return cents == null ? '' : numFmt.format(cents / 100).replace(/\./g, '').replace('-', '−')
}

/** "2,99" / "2.99" / "1.234,50" / "3" -> Cent; null wenn ungültig. */
export function parseCents(input: string): number | null {
  let s = input.replace(/[\s€]/g, '').replace(/−/g, '-')
  if (!s) return null
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.')
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return null
  return Math.round(parseFloat(s) * 100)
}

export function pct(part: number, whole: number): string {
  if (!whole) return '0 %'
  return Math.round((part / whole) * 100) + ' %'
}

/** "2026-11-24" -> "24.11.2026" */
export function dateLong(iso: string | null | undefined): string {
  if (!iso) return 'ohne Datum'
  const [y, m, d] = iso.slice(0, 10).split('-')
  return `${d}.${m}.${y}`
}

/** "2026-11-24" -> "24.11." */
export function dateShort(iso: string | null | undefined): string {
  if (!iso) return '–'
  const [, m, d] = iso.slice(0, 10).split('-')
  return `${d}.${m}.`
}

export { MONTHS_LONG, MONTHS_SHORT } from '../../shared/period.ts'

export function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** Date -> "YYYY-MM-DD" in lokaler Zeit */
export function isoDate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

/**
 * Dateigröße in MB (1 MB = 1024 × 1024 Bytes): ab 10 MB ganze Zahl („56 MB“), darunter eine
 * Nachkommastelle („2,8 MB“), unter 0,1 MB zwei. `unit = false` lässt „MB“ weg („2,8 → 0,5 MB“).
 */
export function megabytes(bytes: number, unit = true): string {
  const mb = bytes / 1024 / 1024
  const digits = mb >= 10 ? 0 : mb >= 0.1 ? 1 : 2
  const num = mb.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits })
  return unit ? `${num} MB` : num
}

export const UNCLASSIFIED = 'Unklassifiziert'

export interface CategoryLook {
  id: number | null
  /** Schlüssel, z. B. "sonstiges"; null bei Unklassifiziert */
  key: string | null
  name: string
  /** true = keine (bekannte) Kategorie: wird gestrichelt statt farbig gezeigt */
  unclassified: boolean
  /** Bereich: Lebensmittel, „Weitere Ausgaben“ oder „Nicht im Haushaltsbuch“; null bei Unklassifiziert */
  area: CategoryArea | null
  /** „Ausgeschlossen“ (Bereich excluded): graue, schraffierte Fläche mit Zeichen statt Farbe */
  excluded: boolean
  /** Inline-Stil mit den Farbvariablen für die Klasse `cat` (siehe palette.ts) */
  style?: CSSProperties
  /** Rang in gestapelten Balken (palette.ts CHART_ORDER) */
  rank: number
}

export const AREA_LABEL: Record<CategoryArea, string> = { food: 'Lebensmittel', other: 'Weitere Ausgaben', excluded: 'Nicht im Haushaltsbuch' }

/** Reihenfolge der Bereiche in jeder Kategorieauswahl; „Nicht im Haushaltsbuch“ zuletzt. */
export const AREAS: CategoryArea[] = ['food', 'other', 'excluded']

/** Kategorien nach Bereich, für Auswahllisten (leere Bereiche fehlen). */
export function categoriesByArea<C extends { id: number }>(categories: C[], cat: CategoryLookup): Array<{ area: CategoryArea; label: string; items: C[] }> {
  return AREAS.map((area) => ({ area, label: AREA_LABEL[area], items: categories.filter((c) => cat(c.id).area === area) })).filter(
    (g) => g.items.length > 0,
  )
}

/** ID von „Ausgeschlossen“; null, solange die Kategorien nicht geladen sind. */
export function excludedCategoryId(categories: Category[] | undefined): number | null {
  return categories?.find((c) => c.area === 'excluded')?.id ?? null
}

/** „Weitere Ausgaben“ als ein Block im Monatsdiagramm: Farbe von Haushalt & Drogerie (Violett). */
export const OTHER_AREA_LOOK: CategoryLook = {
  id: null,
  key: null,
  name: AREA_LABEL.other,
  unclassified: false,
  area: 'other',
  excluded: false,
  style: categoryStyle({ key: 'haushalt-drogerie', name: 'Haushalt & Drogerie', color: '' }),
  rank: 50,
}

export const OTHER_CATEGORY_KEY = 'sonstiges'

/**
 * Fläche von „Ausgeschlossen“ aus palette.ts – auch für Kennzeichen ohne Kategorie wie „Bon
 * ausgeschlossen“ (`ExcludedTag` in ui.tsx); das Stylesheet schraffiert sie (`.cat-excluded`).
 */
export const EXCLUDED_STYLE = categoryStyle({ key: 'ausgeschlossen', name: 'Ausgeschlossen', color: '' })

export const MERCHANT_TYPE_LABEL: Record<MerchantType, string> = {
  supermarket: 'Supermarkt',
  drugstore: 'Drogerie',
  bakery: 'Bäckerei',
  butcher: 'Metzgerei',
  gas_station: 'Tankstelle',
  beverage_store: 'Getränkemarkt',
  pharmacy: 'Apotheke',
  other: 'Sonstiges Geschäft',
}

export const KIND_LABEL: Record<LineKind, string> = { item: 'Artikel', discount: 'Rabatt', deposit: 'Pfand', deposit_return: 'Leergut' }

export type CategoryLookup = (id: number | null) => CategoryLook

export function categoryLookup(categories: Category[] | undefined): CategoryLookup {
  const list = categories ?? []
  const map = new Map(list.map((c, i) => [c.id, { c, i }]))
  return (id) => {
    const hit = id == null ? undefined : map.get(id)
    if (!hit) {
      return {
        id,
        key: null,
        name: id == null ? UNCLASSIFIED : 'Unbekannte Kategorie',
        unclassified: true,
        area: null,
        excluded: false,
        rank: chartRank(null, 0),
      }
    }
    const key = hit.c.key ?? categoryKeyOf(hit.c)
    const area = hit.c.area ?? (key && key in PALETTE ? PALETTE[key as keyof typeof PALETTE].area : 'other')
    return {
      id,
      key,
      name: hit.c.name,
      unclassified: false,
      area,
      excluded: area === 'excluded',
      style: categoryStyle(hit.c),
      rank: chartRank(hit.c, hit.i),
    }
  }
}
