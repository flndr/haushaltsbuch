// Kategorienfarben für Hell und Dunkel. Bunte Farben gibt es in der App NUR für Kategorien –
// alles andere ist schwarz, weiß oder grau (siehe docs/DESIGN.md).
//
// Jede Kategorie hat eine Fläche (`bg`) und eine Schriftfarbe für Text auf dieser Fläche (`fg`).
// Kontrast Text auf Fläche überall ≥ 5,2:1, nachgerechnet in docs/DESIGN.md.

import type { CSSProperties } from 'react'

export type CategoryKey =
  | 'obst-gemuese'
  | 'fleisch-fisch'
  | 'milch-eier'
  | 'backwaren'
  | 'suesses-snacks'
  | 'getraenke'
  | 'vorraete-fertiges'
  | 'haushalt-drogerie'
  | 'baby-kind'
  | 'tanken-auto'
  | 'tabak'
  | 'essen-auswaerts'
  | 'hausstand'
  | 'sonstiges'
  | 'ausgeschlossen'

/** Bereich laut PLAN.md Abschnitt 3 und 14: Lebensmittel, „Weitere Ausgaben“, „Nicht im Haushaltsbuch“. */
export type CategoryArea = 'food' | 'other' | 'excluded'

export interface CategoryColors {
  /** Fläche (Kachel, Balken, Chip) */
  bg: string
  /** Text auf der Fläche */
  fg: string
}

export interface PaletteEntry {
  key: CategoryKey
  name: string
  area: CategoryArea
  light: CategoryColors
  dark: CategoryColors
}

const entry = (
  key: CategoryKey,
  name: string,
  area: CategoryArea,
  light: [bg: string, fg: string],
  dark: [bg: string, fg: string],
): PaletteEntry => ({ key, name, area, light: { bg: light[0], fg: light[1] }, dark: { bg: dark[0], fg: dark[1] } })

/** Die verbindliche Palette. Die ersten neun stammen aus der Vorlage (V1), die übrigen kamen später dazu. */
export const PALETTE: Record<CategoryKey, PaletteEntry> = {
  'obst-gemuese': entry('obst-gemuese', 'Obst & Gemüse', 'food', ['#127A2A', '#FFFFFF'], ['#18772F', '#FFFFFF']),
  'fleisch-fisch': entry('fleisch-fisch', 'Fleisch & Fisch', 'food', ['#C8312F', '#FFFFFF'], ['#C23633', '#FFFFFF']),
  'milch-eier': entry('milch-eier', 'Milchprodukte & Eier', 'food', ['#2566C8', '#FFFFFF'], ['#2F69CB', '#FFFFFF']),
  backwaren: entry('backwaren', 'Backwaren', 'food', ['#E9A600', '#2A1C00'], ['#C69512', '#1E1500']),
  'suesses-snacks': entry('suesses-snacks', 'Süßes & Snacks', 'food', ['#F08CB6', '#3A0A22'], ['#DA729F', '#2E0618']),
  getraenke: entry('getraenke', 'Getränke', 'food', ['#3CCBA5', '#00261C'], ['#25AA88', '#00201A']),
  'vorraete-fertiges': entry('vorraete-fertiges', 'Vorräte & Fertiges', 'food', ['#FF9442', '#2A1100'], ['#E07B31', '#1E0B00']),
  // „Weitere Ausgaben“: eine Violett-Familie mit klar getrennter Helligkeit, Sonstiges bewusst grau.
  'haushalt-drogerie': entry('haushalt-drogerie', 'Haushalt & Drogerie', 'other', ['#6B4BD8', '#FFFFFF'], ['#6A4FDA', '#FFFFFF']),
  'baby-kind': entry('baby-kind', 'Baby & Kind', 'other', ['#AD8DFD', '#1C0B45'], ['#A188FF', '#170838']),
  'tanken-auto': entry('tanken-auto', 'Tanken & Auto', 'other', ['#3A2278', '#FFFFFF'], ['#4F3680', '#FFFFFF']),
  tabak: entry('tabak', 'Tabak', 'other', ['#833D74', '#FFFFFF'], ['#9D448F', '#FFFFFF']),
  // Seit Schritt 17 (PLAN.md Abschnitt 28): zwei dunkle Töne außerhalb der Violett-Familie – dort war kein Platz
  // mehr, der sich von allen anderen unterscheidet (Rotbraun und Petrol, geprüft wie die übrigen, docs/DESIGN.md).
  'essen-auswaerts': entry('essen-auswaerts', 'Essen auswärts', 'other', ['#662609', '#FFFFFF'], ['#733216', '#FFFFFF']),
  hausstand: entry('hausstand', 'Hausstand', 'other', ['#0C473E', '#FFFFFF'], ['#144D44', '#FFFFFF']),
  sonstiges: entry('sonstiges', 'Sonstiges', 'other', ['#A3A3A3', '#111111'], ['#9C9C9C', '#0E0E0E']),
  // „Nicht im Haushaltsbuch“ (PLAN.md Abschnitt 14): keine Farbe, sondern eine helle bzw. dunkle
  // graue Fläche, die das Stylesheet schraffiert (`.cat-excluded`, Streifen --hatch). Kontrast der
  // Schrift auf Fläche und Streifen in docs/DESIGN.md.
  ausgeschlossen: entry('ausgeschlossen', 'Ausgeschlossen', 'excluded', ['#E3E3E3', '#111111'], ['#2A2A2A', '#F2F2F2']),
}

/**
 * Reihenfolge in gestapelten Balken (unten → oben). Mit dem Palettenprüfer gewählt: benachbarte
 * Lebensmittel-Farben bleiben auch bei Farbsehschwäche unterscheidbar (schlechtester Nachbar
 * ΔE 14,2 in Hell und Dunkel), „Weitere Ausgaben“ liegen oben zusammen.
 */
export const CHART_ORDER: CategoryKey[] = [
  'obst-gemuese',
  'getraenke',
  'milch-eier',
  'backwaren',
  'suesses-snacks',
  'fleisch-fisch',
  'vorraete-fertiges',
  'haushalt-drogerie',
  'baby-kind',
  'tanken-auto',
  'hausstand',
  'tabak',
  'essen-auswaerts',
  'sonstiges',
  // kommt in keinem Diagramm vor; steht nur hier, damit der Rang definiert ist
  'ausgeschlossen',
]

const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, '').replace(/und/g, '&')

const BY_NAME = new Map<string, CategoryKey>(Object.values(PALETTE).map((p) => [normalize(p.name), p.key]))

function isKey(k: string | undefined): k is CategoryKey {
  return k != null && Object.hasOwn(PALETTE, k)
}

/** Schlüssel einer Kategorie: per `key`, sonst per Name; null, wenn sie nicht in der Palette steht. */
export function categoryKeyOf(cat: { key?: string | null; name: string }): CategoryKey | null {
  if (isKey(cat.key ?? undefined)) return cat.key as CategoryKey
  return BY_NAME.get(normalize(cat.name)) ?? null
}

// ---- Kontrast (WCAG 2) – für Kategorien, die nicht in der Palette stehen ------------------------

function luminance(hex: string): number {
  const h = hex.replace('#', '')
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(full.slice(i, i + 2), 16) / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}

/** Weiß oder fast Schwarz, je nachdem, was auf der Fläche besser lesbar ist. */
export function readableOn(bg: string): string {
  return contrastRatio(bg, '#FFFFFF') >= contrastRatio(bg, '#111111') ? '#FFFFFF' : '#111111'
}

/**
 * Farben einer Kategorie für Hell und Dunkel: per `key`, sonst per Name, sonst die Farbe aus der
 * Datenbank (dann in beiden Modi gleich, Schrift Weiß oder Schwarz nach Kontrast).
 */
export function categoryColors(cat: { key?: string | null; name: string; color: string }): {
  light: CategoryColors
  dark: CategoryColors
} {
  const key = categoryKeyOf(cat)
  if (key) return { light: PALETTE[key].light, dark: PALETTE[key].dark }
  const valid = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(cat.color)
  const bg = valid ? cat.color : PALETTE.sonstiges.light.bg
  const c = { bg, fg: readableOn(bg) }
  return { light: c, dark: c }
}

/**
 * Inline-Stil für ein Element mit der Klasse `cat`: setzt die vier Farbvariablen, das Stylesheet
 * wählt je nach Hell/Dunkel. Kinder lesen `var(--cat-bg)` und `var(--cat-fg)`.
 */
export function categoryStyle(cat: { key?: string | null; name: string; color: string }): CSSProperties {
  const { light, dark } = categoryColors(cat)
  return {
    '--cat-bg-l': light.bg,
    '--cat-fg-l': light.fg,
    '--cat-bg-d': dark.bg,
    '--cat-fg-d': dark.fg,
  } as CSSProperties
}

/** Sortierrang für gestapelte Balken; unbekannte Kategorien danach, Unklassifiziert ganz oben. */
export function chartRank(cat: { key?: string | null; name: string } | null, fallback: number): number {
  if (!cat) return 1000
  const key = categoryKeyOf(cat)
  return key ? CHART_ORDER.indexOf(key) : 100 + fallback
}
