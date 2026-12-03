// Erfundene Kassenzettel für die Vorführdaten (scripts/demo-data.ts): Händler, Artikel, Einkaufsrhythmus,
// Lesungen im Format des Lese-Schemas (wie sie der Mock aus `<DATA_DIR>/mock-lesungen/` liefert) und Fotos dazu
// (SVG → JPEG mit sharp). Alles ist erfunden: Händler, Adressen, Artikel, Preise, Nummern. Ohne Server und ohne
// Datenbank; der Zufall ist fest (gleicher Stichtag = gleiche Bons).
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { checkPositions } from '../shared/line-positions.ts'
import { fitOriginal, ORIGINAL_JPEG_QUALITY } from '../shared/photo.ts'
import type { Health, LineKind, MerchantType, NameSource } from '../shared/types.ts'

// ---- Zufall und Kalender ---------------------------------------------------------------------

/** Fester Zufall (mulberry32): gleicher Startwert, gleiche Folge. */
export function random(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** 0 = Sonntag … 6 = Samstag */
export function weekday(day: string): number {
  return new Date(`${day}T00:00:00Z`).getUTCDay()
}

/** Gleicher Tag `n` Monate später (früher), am Monatsende gekürzt. */
export function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  const first = new Date(Date.UTC(y, m - 1 + n, 1))
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  return `${first.toISOString().slice(0, 8)}${String(Math.min(d, last)).padStart(2, '0')}`
}

function monthOf(day: string): number {
  return Number(day.slice(5, 7))
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000)
}

const euro = (cents: number) => {
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(cents)
  return `${sign}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, '0')}`
}

// ---- Händler -----------------------------------------------------------------------------------

export type Shop = 'Discount Nord' | 'Frischmarkt Süd' | 'Bäckerei Korn' | 'Drogerie Lilie' | 'Getränke Ost' | 'Wochenmarkt Südplatz'

interface ShopInfo {
  merchantType: MerchantType
  /** Kopf des Bons: erste Zeile groß und fett */
  header: string[]
  /** Anteil Kartenzahlung */
  card: number
  footer: string
}

export const SHOPS: Record<Shop, ShopInfo> = {
  'Discount Nord': {
    merchantType: 'supermarket',
    header: ['DISCOUNT NORD', 'Filiale Musterstadt-Nord', 'Hafenstraße 12', '12345 Musterstadt'],
    card: 0.7,
    footer: 'Vielen Dank für Ihren Einkauf!',
  },
  'Frischmarkt Süd': {
    merchantType: 'supermarket',
    header: ['FRISCHMARKT SÜD', 'Lindenallee 48', '12347 Musterstadt', 'Tel. 0123 4567-20'],
    card: 0.8,
    footer: 'Schön, dass Sie da waren!',
  },
  'Bäckerei Korn': {
    merchantType: 'bakery',
    header: ['Bäckerei Korn', 'Meisterbäckerei seit 1962', 'Kirchgasse 3', '12345 Musterstadt'],
    card: 0.25,
    footer: 'Danke und bis morgen!',
  },
  'Drogerie Lilie': {
    merchantType: 'drugstore',
    header: ['DROGERIE LILIE', 'Marktplatz 7', '12345 Musterstadt'],
    card: 0.75,
    footer: 'Vielen Dank für Ihren Besuch!',
  },
  'Getränke Ost': {
    merchantType: 'beverage_store',
    header: ['GETRÄNKE OST', 'Getränkefachmarkt', 'Am Güterbahnhof 21', '12349 Musterstadt'],
    card: 0.6,
    footer: 'Prost und bis bald!',
  },
  'Wochenmarkt Südplatz': {
    merchantType: 'other',
    header: ['WOCHENMARKT SÜDPLATZ', 'Stand 12 · Obst & Gemüse', '12347 Musterstadt'],
    card: 0.1,
    footer: 'Frisch vom Feld – danke!',
  },
}

// ---- Artikel -----------------------------------------------------------------------------------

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
  | 'sonstiges'

/** Ein Artikel in einem Geschäft: Text wie gedruckt, ausgeschriebener Name, Grundpreis in Cent. */
type Variant = [raw: string, name: string, cents: number]

export interface Product {
  id: string
  /** Produktart (fasst gleiche Produkte über Händler zusammen, Prognosen) */
  pt: string
  /** richtige Kategorie (so ordnet der Nutzer ein, wenn das Modell unsicher war) */
  cat: CategoryKey
  /** richtige Gesundheit */
  health: Health
  /** Steuersatz auf dem Bon: A = 7 %, B = 19 % */
  tax: 'A' | 'B'
  at: Partial<Record<Shop, Variant>>
  /** Rhythmus in Tagen (regelmäßig nachgekauft) … */
  every?: number
  /** … oder Wahrscheinlichkeit je Einkauf im passenden Geschäft */
  p?: number
  qty?: [number, number]
  /** nur in diesen Monaten */
  months?: number[]
  /** Pfand je Stück: Text auf dem Bon und Betrag */
  deposit?: [raw: string, cents: number]
  /** Sicherheit des Modells für die Kategorie (Standard 0,95); darunter 0,7 bleibt es ein Vorschlag */
  conf?: number
  /** Vorschlag des Modells, wenn er nicht die richtige Kategorie ist; null = gar keiner */
  suggest?: CategoryKey | null
  /** Sicherheit des Modells für die Gesundheit (Standard 0,92) */
  hconf?: number
  /** Gesundheit, die das Modell vorschlägt, wenn sie nicht die richtige ist */
  hsuggest?: Health
  /** Name ist nur vermutet (nameSource guess) */
  guess?: boolean
  /** Preis bleibt über die ganze Zeit gleich */
  fixed?: boolean
  /** nie von selbst im Einkauf (nur in eigens gebauten Bons) */
  special?: boolean
}

const DN: Shop = 'Discount Nord'
const FS: Shop = 'Frischmarkt Süd'
const BK: Shop = 'Bäckerei Korn'
const DL: Shop = 'Drogerie Lilie'
const GO: Shop = 'Getränke Ost'
const WM: Shop = 'Wochenmarkt Südplatz'

const SUMMER = [5, 6, 7, 8, 9]
const WINTER = [11, 12, 1, 2]

export const PRODUCTS: Product[] = [
  // Obst & Gemüse
  { id: 'bananen', pt: 'Bananen', cat: 'obst-gemuese', health: 'preferred', tax: 'A', at: { [DN]: ['BANANEN', 'Bananen', 139], [FS]: ['BIO BANANEN', 'Bio-Bananen', 199] }, every: 7 },
  { id: 'aepfel', pt: 'Äpfel', cat: 'obst-gemuese', health: 'preferred', tax: 'A', at: { [DN]: ['AEPFEL BRAEBURN 1KG', 'Äpfel Braeburn 1 kg', 249], [FS]: ['AEPFEL ELSTAR 1KG', 'Äpfel Elstar 1 kg', 279], [WM]: ['AEPFEL REGIONAL 2KG', 'Äpfel aus der Region 2 kg', 480] }, every: 10 },
  { id: 'gurke', pt: 'Salatgurke', cat: 'obst-gemuese', health: 'preferred', tax: 'A', at: { [DN]: ['SALATGURKE', 'Salatgurke', 69], [FS]: ['GURKE', 'Salatgurke', 79] }, every: 8 },
  { id: 'tomaten', pt: 'Tomaten', cat: 'obst-gemuese', health: 'preferred', tax: 'A', at: { [DN]: ['TOMATEN RISPE 500G', 'Rispentomaten 500 g', 199], [FS]: ['CHERRYTOMATEN 250G', 'Cherrytomaten 250 g', 179], [WM]: ['TOMATEN LOSE', 'Tomaten', 320] }, every: 9 },
  { id: 'paprika', pt: 'Paprika', cat: 'obst-gemuese', health: 'preferred', tax: 'A', at: { [DN]: ['PAPRIKA MIX 3ST', 'Paprika gemischt, 3 Stück', 229], [FS]: ['PAPRIKA ROT', 'Paprika rot', 99] }, every: 11 },
  { id: 'karotten', pt: 'Karotten', cat: 'obst-gemuese', health: 'preferred', tax: 'A', at: { [DN]: ['KAROTTEN 1KG', 'Karotten 1 kg', 99], [WM]: ['MOEHREN BUND', 'Möhren im Bund', 190] }, every: 12 },
  { id: 'zwiebeln', pt: 'Zwiebeln', cat: 'obst-gemuese', health: 'preferred', tax: 'A', at: { [DN]: ['SPEISEZWIEBELN 1KG', 'Speisezwiebeln 1 kg', 129] }, every: 20 },
  { id: 'kartoffeln', pt: 'Kartoffeln', cat: 'obst-gemuese', health: 'preferred', tax: 'A', at: { [DN]: ['KARTOFFELN FK 2,5KG', 'Kartoffeln festkochend 2,5 kg', 299], [WM]: ['KARTOFFELN 2KG', 'Kartoffeln 2 kg', 380] }, every: 14 },
  { id: 'salat', pt: 'Salat', cat: 'obst-gemuese', health: 'preferred', tax: 'A', at: { [DN]: ['EISBERGSALAT', 'Eisbergsalat', 99], [FS]: ['RUCOLA 125G', 'Rucola 125 g', 149], [WM]: ['FELDSALAT 150G', 'Feldsalat 150 g', 260] }, p: 0.3 },
  { id: 'brokkoli', pt: 'Brokkoli', cat: 'obst-gemuese', health: 'preferred', tax: 'A', at: { [DN]: ['BROCCOLI 500G', 'Brokkoli 500 g', 129], [FS]: ['BROKKOLI', 'Brokkoli', 149] }, every: 14 },
  { id: 'zucchini', pt: 'Zucchini', cat: 'obst-gemuese', health: 'preferred', tax: 'A', at: { [FS]: ['ZUCCHINI', 'Zucchini', 99] }, p: 0.25 },
  { id: 'avocado', pt: 'Avocado', cat: 'obst-gemuese', health: 'preferred', tax: 'A', at: { [FS]: ['AVOCADO ESSREIF', 'Avocado essreif', 129] }, p: 0.3, qty: [1, 2] },
  { id: 'zitronen', pt: 'Zitronen', cat: 'obst-gemuese', health: 'preferred', tax: 'A', at: { [DN]: ['ZITRONEN 500G', 'Zitronen 500 g', 119] }, p: 0.12 },
  { id: 'champignons', pt: 'Champignons', cat: 'obst-gemuese', health: 'preferred', tax: 'A', at: { [DN]: ['CHAMPIGNONS 400G', 'Champignons 400 g', 179] }, p: 0.2 },
  { id: 'erdbeeren', pt: 'Erdbeeren', cat: 'obst-gemuese', health: 'preferred', tax: 'A', at: { [WM]: ['ERDBEEREN 500G', 'Erdbeeren 500 g', 450], [FS]: ['ERDBEEREN 500G', 'Erdbeeren 500 g', 349] }, p: 0.6, months: [5, 6, 7] },
  { id: 'heidelbeeren', pt: 'Heidelbeeren', cat: 'obst-gemuese', health: 'preferred', tax: 'A', at: { [FS]: ['HEIDELBEEREN 250G', 'Heidelbeeren 250 g', 299] }, p: 0.35, months: [6, 7, 8, 9] },
  { id: 'spargel', pt: 'Spargel', cat: 'obst-gemuese', health: 'preferred', tax: 'A', at: { [WM]: ['SPARGEL WEISS 1KG', 'Spargel weiß 1 kg', 1200] }, p: 0.6, months: [4, 5, 6] },
  { id: 'kuerbis', pt: 'Kürbis', cat: 'obst-gemuese', health: 'preferred', tax: 'A', at: { [WM]: ['KUERBIS HOKKAIDO', 'Hokkaido-Kürbis', 290] }, p: 0.6, months: [9, 10, 11] },
  { id: 'mandarinen', pt: 'Mandarinen', cat: 'obst-gemuese', health: 'preferred', tax: 'A', at: { [DN]: ['MANDARINEN 1KG', 'Mandarinen 1 kg', 199] }, p: 0.5, months: WINTER },
  { id: 'basilikum', pt: 'Kräuter', cat: 'obst-gemuese', health: 'preferred', tax: 'A', at: { [FS]: ['BASILIKUM TOPF', 'Basilikum im Topf', 149] }, p: 0.12, conf: 0.62 },

  // Fleisch & Fisch
  { id: 'haehnchen', pt: 'Hähnchenbrust', cat: 'fleisch-fisch', health: 'preferred', tax: 'A', at: { [DN]: ['H.-BRUSTFILET 600G', 'Hähnchenbrustfilet 600 g', 649], [FS]: ['HAEHNCHENBRUST 400G', 'Hähnchenbrust 400 g', 599] }, every: 14 },
  { id: 'hack', pt: 'Hackfleisch', cat: 'fleisch-fisch', health: 'not_preferred', tax: 'A', at: { [DN]: ['RINDERHACK 500G', 'Rinderhackfleisch 500 g', 499] }, every: 18 },
  { id: 'lachs', pt: 'Lachs', cat: 'fleisch-fisch', health: 'preferred', tax: 'A', at: { [DN]: ['LACHSFILET 250G', 'Lachsfilet 250 g', 449] }, every: 21 },
  { id: 'salami', pt: 'Salami', cat: 'fleisch-fisch', health: 'not_preferred', tax: 'A', at: { [DN]: ['SALAMI 100G', 'Salami in Scheiben 100 g', 139] }, every: 14 },
  { id: 'schinken', pt: 'Kochschinken', cat: 'fleisch-fisch', health: 'preferred', tax: 'A', at: { [DN]: ['KOCHSCHINKEN 200G', 'Kochschinken 200 g', 199], [FS]: ['SCHINKEN GEK. 150G', 'Kochschinken 150 g', 219] }, every: 10, hconf: 0.64, hsuggest: 'not_preferred' },
  { id: 'bratwurst', pt: 'Bratwurst', cat: 'fleisch-fisch', health: 'not_preferred', tax: 'A', at: { [FS]: ['BRATWURST GROB 4ST', 'Grobe Bratwurst, 4 Stück', 349] }, p: 0.3, months: SUMMER },
  { id: 'schnitzel', pt: 'Schnitzel', cat: 'fleisch-fisch', health: 'not_preferred', tax: 'A', at: { [FS]: ['SCHWEINESCHNITZEL', 'Schweineschnitzel', 529] }, p: 0.15 },

  // Milchprodukte & Eier
  { id: 'milch', pt: 'Milch', cat: 'milch-eier', health: 'preferred', tax: 'A', at: { [DN]: ['FR.MILCH 1,5% 1L', 'Frische Milch 1,5 % 1 l', 109], [FS]: ['BIO VOLLMILCH 3,8%', 'Bio-Vollmilch 3,8 % 1 l', 149] }, every: 6, qty: [2, 3] },
  { id: 'haferdrink', pt: 'Haferdrink', cat: 'milch-eier', health: 'preferred', tax: 'B', at: { [DN]: ['HAFERDRINK 1L', 'Haferdrink 1 l', 115] }, every: 10, conf: 0.66, suggest: 'getraenke' },
  { id: 'butter', pt: 'Butter', cat: 'milch-eier', health: 'not_preferred', tax: 'A', at: { [DN]: ['BUTTER 250G', 'Deutsche Markenbutter 250 g', 229], [FS]: ['IRISCHE BUTTER 250G', 'Irische Butter 250 g', 299] }, every: 14 },
  { id: 'eier', pt: 'Eier', cat: 'milch-eier', health: 'preferred', tax: 'A', at: { [DN]: ['EIER BH M 10ST', 'Eier Bodenhaltung M, 10 Stück', 249], [FS]: ['BIO-EIER M 6ST', 'Bio-Eier M, 6 Stück', 279], [WM]: ['FREILANDEIER 10ST', 'Freilandeier, 10 Stück', 420] }, every: 12 },
  { id: 'gouda', pt: 'Gouda', cat: 'milch-eier', health: 'preferred', tax: 'A', at: { [DN]: ['GOUDA JUNG 400G', 'Gouda jung in Scheiben 400 g', 329] }, every: 12 },
  { id: 'joghurt', pt: 'Naturjoghurt', cat: 'milch-eier', health: 'preferred', tax: 'A', at: { [DN]: ['JOGHURT 3,5% 500G', 'Naturjoghurt 3,5 % 500 g', 99], [FS]: ['BIO JOGHURT NATUR', 'Bio-Naturjoghurt 500 g', 139] }, every: 7, qty: [1, 2] },
  { id: 'skyr', pt: 'Skyr', cat: 'milch-eier', health: 'preferred', tax: 'A', at: { [DN]: ['SKYR NATUR 450G', 'Skyr natur 450 g', 149] }, every: 14 },
  { id: 'mozzarella', pt: 'Mozzarella', cat: 'milch-eier', health: 'preferred', tax: 'A', at: { [DN]: ['MOZZARELLA 125G', 'Mozzarella 125 g', 89] }, every: 14, qty: [1, 2] },
  { id: 'frischkaese', pt: 'Frischkäse', cat: 'milch-eier', health: 'preferred', tax: 'A', at: { [DN]: ['FRISCHKAESE NATUR', 'Frischkäse natur 200 g', 99] }, every: 14 },
  { id: 'sahne', pt: 'Sahne', cat: 'milch-eier', health: 'not_preferred', tax: 'A', at: { [DN]: ['SCHLAGSAHNE 200G', 'Schlagsahne 200 g', 99] }, p: 0.2 },
  { id: 'fruchtjoghurt', pt: 'Fruchtjoghurt', cat: 'milch-eier', health: 'not_preferred', tax: 'A', at: { [FS]: ['FRUCHTJOGH. ERDB.', 'Fruchtjoghurt Erdbeere 150 g', 59] }, p: 0.3, qty: [2, 4], hconf: 0.55, hsuggest: 'preferred' },
  { id: 'feta', pt: 'Feta', cat: 'milch-eier', health: 'preferred', tax: 'A', at: { [FS]: ['FETA 200G', 'Feta 200 g', 199] }, p: 0.2 },
  { id: 'bergkaese', pt: 'Bergkäse', cat: 'milch-eier', health: 'preferred', tax: 'A', at: { [FS]: ['BERGKAESE GEREIFT', 'Bergkäse gereift 200 g', 399] }, p: 0.2 },
  { id: 'ziegenkaese', pt: 'Ziegenkäse', cat: 'milch-eier', health: 'preferred', tax: 'A', at: { [WM]: ['ZIEGENKAESE 150G', 'Ziegenfrischkäse 150 g', 390] }, p: 0.5 },

  // Backwaren
  { id: 'brot', pt: 'Brot', cat: 'backwaren', health: 'preferred', tax: 'A', at: { [BK]: ['ROGGENMISCHBROT 1KG', 'Roggenmischbrot 1 kg', 380], [DN]: ['VOLLKORNBROT 500G', 'Vollkornbrot 500 g', 149] }, every: 7 },
  { id: 'broetchen', pt: 'Brötchen', cat: 'backwaren', health: 'preferred', tax: 'A', at: { [BK]: ['DINKELBROETCHEN', 'Dinkelbrötchen', 65] }, every: 7, qty: [4, 6] },
  { id: 'brezel', pt: 'Brezel', cat: 'backwaren', health: 'not_preferred', tax: 'A', at: { [BK]: ['LAUGENBREZEL', 'Laugenbrezel', 95] }, p: 0.5, qty: [1, 3] },
  { id: 'croissant', pt: 'Croissant', cat: 'backwaren', health: 'not_preferred', tax: 'A', at: { [BK]: ['BUTTERCROISSANT', 'Buttercroissant', 130], [FS]: ['CROISSANT 4ST', 'Croissants, 4 Stück', 199] }, p: 0.3 },
  { id: 'kuchen', pt: 'Kuchen', cat: 'backwaren', health: 'not_preferred', tax: 'A', at: { [BK]: ['APFELKUCHEN STK', 'Apfelkuchen, Stück', 240] }, p: 0.3, qty: [2, 3] },
  { id: 'toast', pt: 'Toastbrot', cat: 'backwaren', health: 'not_preferred', tax: 'A', at: { [DN]: ['BUTTERTOAST 500G', 'Buttertoast 500 g', 119] }, every: 14 },
  { id: 'knaecke', pt: 'Knäckebrot', cat: 'backwaren', health: 'preferred', tax: 'A', at: { [DN]: ['KNAECKEBROT ROGGEN', 'Roggen-Knäckebrot 250 g', 99] }, p: 0.15 },

  // Süßes & Snacks
  { id: 'schoko', pt: 'Schokolade', cat: 'suesses-snacks', health: 'not_preferred', tax: 'A', at: { [DN]: ['SCHOKOLADE VOLLM.', 'Vollmilchschokolade 100 g', 99], [FS]: ['ZARTBITTER 70%', 'Zartbitterschokolade 70 % 100 g', 179] }, every: 10 },
  { id: 'chips', pt: 'Chips', cat: 'suesses-snacks', health: 'not_preferred', tax: 'A', at: { [DN]: ['KARTOFFELCHIPS PAPR.', 'Kartoffelchips Paprika 175 g', 149] }, p: 0.3 },
  { id: 'gummi', pt: 'Fruchtgummi', cat: 'suesses-snacks', health: 'not_preferred', tax: 'A', at: { [DN]: ['FRUCHTGUMMI 200G', 'Fruchtgummi 200 g', 99] }, p: 0.25 },
  { id: 'kekse', pt: 'Kekse', cat: 'suesses-snacks', health: 'not_preferred', tax: 'A', at: { [DN]: ['BUTTERKEKSE 200G', 'Butterkekse 200 g', 89], [FS]: ['DINKELKEKSE 150G', 'Dinkelkekse 150 g', 229] }, p: 0.25 },
  { id: 'nuesse', pt: 'Nüsse', cat: 'suesses-snacks', health: 'preferred', tax: 'A', at: { [DL]: ['NUSSMIX 200G', 'Nussmischung 200 g', 295], [DN]: ['STUDENTENFUTTER', 'Studentenfutter 200 g', 179] }, p: 0.3 },
  { id: 'eis', pt: 'Eis', cat: 'suesses-snacks', health: 'not_preferred', tax: 'A', at: { [FS]: ['EIS VANILLE 1L', 'Vanilleeis 1 l', 299], [DN]: ['EIS STIEL 6ST', 'Stieleis, 6 Stück', 229] }, p: 0.35, months: SUMMER },
  { id: 'lebkuchen', pt: 'Lebkuchen', cat: 'suesses-snacks', health: 'not_preferred', tax: 'A', at: { [DN]: ['LEBKUCHEN 500G', 'Lebkuchen 500 g', 199] }, p: 0.5, months: [11, 12] },

  // Getränke
  { id: 'wasser', pt: 'Mineralwasser', cat: 'getraenke', health: 'preferred', tax: 'B', at: { [DN]: ['MINERALW. 6X1,5L', 'Mineralwasser 6 × 1,5 l', 174] }, every: 9, deposit: ['PFAND 6X0,25', 150] },
  { id: 'wasserkasten', pt: 'Mineralwasser', cat: 'getraenke', health: 'preferred', tax: 'B', at: { [GO]: ['MINERALW. MED. 12X0,7', 'Mineralwasser medium 12 × 0,7 l', 549] }, every: 26, qty: [1, 2], deposit: ['PFAND KASTEN', 330] },
  { id: 'apfelsaft', pt: 'Apfelsaft', cat: 'getraenke', health: 'not_preferred', tax: 'B', at: { [GO]: ['APFELSAFT NATURTR. 6X1L', 'Apfelsaft naturtrüb 6 × 1 l', 799] }, every: 35, deposit: ['PFAND KASTEN', 240], hconf: 0.62, hsuggest: 'preferred' },
  { id: 'schorle', pt: 'Apfelschorle', cat: 'getraenke', health: 'not_preferred', tax: 'B', at: { [DN]: ['APFELSCHORLE 1,5L', 'Apfelschorle 1,5 l', 99] }, p: 0.3, qty: [1, 2], deposit: ['PFAND 0,25', 25] },
  { id: 'cola', pt: 'Cola', cat: 'getraenke', health: 'not_preferred', tax: 'B', at: { [DN]: ['COLA 1,5L', 'Cola 1,5 l', 119] }, p: 0.15, deposit: ['PFAND 0,25', 25] },
  { id: 'bier', pt: 'Bier', cat: 'getraenke', health: 'not_preferred', tax: 'B', at: { [GO]: ['PILS 20X0,5L', 'Pils 20 × 0,5 l', 1599] }, every: 42, deposit: ['PFAND KASTEN', 310] },
  { id: 'bier6', pt: 'Bier', cat: 'getraenke', health: 'not_preferred', tax: 'B', at: { [DN]: ['PILS 6X0,33L', 'Pils 6 × 0,33 l', 399] }, p: 0.12, deposit: ['PFAND 6X0,08', 48] },
  { id: 'limo', pt: 'Limonade', cat: 'getraenke', health: 'not_preferred', tax: 'B', at: { [GO]: ['BIO-LIMO 12X0,33L', 'Bio-Limonade 12 × 0,33 l', 1188] }, p: 0.3, deposit: ['PFAND KASTEN', 330] },
  { id: 'wein', pt: 'Rotwein', cat: 'getraenke', health: 'not_preferred', tax: 'B', at: { [DN]: ['ROTWEIN TROCKEN 0,75', 'Rotwein trocken 0,75 l', 399], [FS]: ['RIOJA CRIANZA 0,75L', 'Rioja Crianza 0,75 l', 699] }, p: 0.15 },
  { id: 'kaffee', pt: 'Kaffee', cat: 'getraenke', health: 'preferred', tax: 'A', at: { [DN]: ['KAFFEE GEMAHLEN 500G', 'Röstkaffee gemahlen 500 g', 549], [FS]: ['ESPRESSO BOHNE 1KG', 'Espresso, ganze Bohne 1 kg', 1399] }, every: 21 },
  { id: 'tee', pt: 'Tee', cat: 'getraenke', health: 'preferred', tax: 'A', at: { [DN]: ['PFEFFERMINZTEE 20B', 'Pfefferminztee, 20 Beutel', 89] }, p: 0.12 },
  { id: 'osaft', pt: 'Orangensaft', cat: 'getraenke', health: 'not_preferred', tax: 'B', at: { [FS]: ['O-SAFT DIREKT 1L', 'Orangensaft Direktsaft 1 l', 219] }, p: 0.25 },

  // Vorräte & Fertiges
  { id: 'nudeln', pt: 'Nudeln', cat: 'vorraete-fertiges', health: 'preferred', tax: 'A', at: { [DN]: ['SPAGHETTI 500G', 'Spaghetti 500 g', 99], [FS]: ['BIO FUSILLI 500G', 'Bio-Fusilli 500 g', 149] }, every: 14, qty: [1, 2] },
  { id: 'reis', pt: 'Reis', cat: 'vorraete-fertiges', health: 'preferred', tax: 'A', at: { [DN]: ['REIS LANGKORN 1KG', 'Langkornreis 1 kg', 179] }, every: 30 },
  { id: 'haferflocken', pt: 'Haferflocken', cat: 'vorraete-fertiges', health: 'preferred', tax: 'A', at: { [DN]: ['HAFERFLOCKEN 500G', 'Haferflocken zart 500 g', 89] }, every: 14 },
  { id: 'passata', pt: 'Passata', cat: 'vorraete-fertiges', health: 'preferred', tax: 'A', at: { [DN]: ['PASSATA 500G', 'Passierte Tomaten 500 g', 79] }, every: 12, qty: [1, 2] },
  { id: 'bohnen', pt: 'Bohnen', cat: 'vorraete-fertiges', health: 'preferred', tax: 'A', at: { [DN]: ['KIDNEYBOHNEN 400G', 'Kidneybohnen 400 g', 69] }, p: 0.2 },
  { id: 'oel', pt: 'Olivenöl', cat: 'vorraete-fertiges', health: 'preferred', tax: 'A', at: { [DN]: ['OLIVENOEL NATIVE 0,5L', 'Natives Olivenöl extra 0,5 l', 599] }, every: 45 },
  { id: 'pizza', pt: 'Tiefkühlpizza', cat: 'vorraete-fertiges', health: 'not_preferred', tax: 'A', at: { [DN]: ['TK PIZZA SALAMI', 'Tiefkühlpizza Salami', 229] }, p: 0.3, qty: [1, 2] },
  { id: 'spinat', pt: 'Spinat', cat: 'vorraete-fertiges', health: 'preferred', tax: 'A', at: { [DN]: ['TK RAHMSPINAT 750G', 'Rahmspinat, tiefgekühlt 750 g', 149] }, p: 0.2, conf: 0.64, suggest: 'obst-gemuese' },
  { id: 'muesli', pt: 'Müsli', cat: 'vorraete-fertiges', health: 'not_preferred', tax: 'A', at: { [FS]: ['KNUSPERMUESLI 500G', 'Knuspermüsli 500 g', 299] }, every: 21, hconf: 0.58, hsuggest: 'preferred' },
  { id: 'pesto', pt: 'Pesto', cat: 'vorraete-fertiges', health: 'preferred', tax: 'A', at: { [FS]: ['PESTO GENOVESE', 'Pesto Genovese 190 g', 249] }, p: 0.2 },
  { id: 'ravioli', pt: 'Ravioli', cat: 'vorraete-fertiges', health: 'not_preferred', tax: 'A', at: { [FS]: ['RAVIOLI 800G', 'Ravioli in Tomatensoße 800 g', 249] }, p: 0.1 },
  { id: 'honig', pt: 'Honig', cat: 'vorraete-fertiges', health: 'not_preferred', tax: 'A', at: { [WM]: ['HONIG BLUETEN 500G', 'Blütenhonig 500 g', 650] }, p: 0.15 },
  { id: 'bruehe', pt: 'Gemüsebrühe', cat: 'vorraete-fertiges', health: 'preferred', tax: 'A', at: { [DN]: ['GEMUESEBRUEHE', 'Gemüsebrühe 500 g', 129] }, p: 0.08 },

  // Haushalt & Drogerie
  { id: 'klopapier', pt: 'Toilettenpapier', cat: 'haushalt-drogerie', health: 'ignored', tax: 'B', at: { [DN]: ['TOILETTENPAP. 8X200', 'Toilettenpapier 8 × 200 Blatt', 349], [DL]: ['TOIL.PAP. 3LG 10ER', 'Toilettenpapier 3-lagig, 10 Rollen', 395] }, every: 30 },
  { id: 'kuechenrolle', pt: 'Küchenrolle', cat: 'haushalt-drogerie', health: 'ignored', tax: 'B', at: { [DN]: ['KUECHENROLLE 4ST', 'Küchenrolle, 4 Rollen', 229] }, every: 35 },
  { id: 'spueli', pt: 'Spülmittel', cat: 'haushalt-drogerie', health: 'ignored', tax: 'B', at: { [DN]: ['SPUELMITTEL 500ML', 'Spülmittel 500 ml', 89] }, every: 40 },
  { id: 'tabs', pt: 'Spülmaschinentabs', cat: 'haushalt-drogerie', health: 'ignored', tax: 'B', at: { [DL]: ['SPUELMA.TABS 40ST', 'Spülmaschinentabs, 40 Stück', 495] }, every: 40 },
  { id: 'waschmittel', pt: 'Waschmittel', cat: 'haushalt-drogerie', health: 'ignored', tax: 'B', at: { [DN]: ['COLORWASCHM. 20WL', 'Colorwaschmittel, 20 Waschladungen', 449], [DL]: ['VOLLWASCHM. 25WL', 'Vollwaschmittel, 25 Waschladungen', 595] }, every: 28 },
  { id: 'muellbeutel', pt: 'Müllbeutel', cat: 'haushalt-drogerie', health: 'ignored', tax: 'B', at: { [DN]: ['MUELLBEUTEL 35L', 'Müllbeutel 35 l', 129] }, every: 45 },
  { id: 'zahnpasta', pt: 'Zahnpasta', cat: 'haushalt-drogerie', health: 'ignored', tax: 'B', at: { [DL]: ['ZAHNCREME SENSITIV', 'Zahncreme sensitiv 75 ml', 145] }, every: 30 },
  { id: 'duschgel', pt: 'Duschgel', cat: 'haushalt-drogerie', health: 'ignored', tax: 'B', at: { [DL]: ['DUSCHGEL 250ML', 'Duschgel 250 ml', 95] }, every: 25, qty: [1, 2] },
  { id: 'shampoo', pt: 'Shampoo', cat: 'haushalt-drogerie', health: 'ignored', tax: 'B', at: { [DL]: ['SHAMPOO 300ML', 'Shampoo 300 ml', 195] }, every: 40 },
  { id: 'deo', pt: 'Deo', cat: 'haushalt-drogerie', health: 'ignored', tax: 'B', at: { [DL]: ['DEO SPRAY 150ML', 'Deospray 150 ml', 175] }, every: 35 },
  { id: 'seife', pt: 'Flüssigseife', cat: 'haushalt-drogerie', health: 'ignored', tax: 'B', at: { [DL]: ['FLUESSIGSEIFE NF', 'Flüssigseife Nachfüllpack 500 ml', 125] }, p: 0.2 },
  { id: 'wattepads', pt: 'Wattepads', cat: 'haushalt-drogerie', health: 'ignored', tax: 'B', at: { [DL]: ['WATTEPADS 80ST', 'Wattepads, 80 Stück', 85] }, p: 0.2 },
  { id: 'sonnenmilch', pt: 'Sonnencreme', cat: 'haushalt-drogerie', health: 'ignored', tax: 'B', at: { [DL]: ['SONNENMILCH LSF30', 'Sonnenmilch LSF 30, 200 ml', 395] }, p: 0.3, months: [5, 6, 7, 8] },
  { id: 'handcreme', pt: 'Handcreme', cat: 'haushalt-drogerie', health: 'ignored', tax: 'B', at: { [DL]: ['HANDCREME 100ML', 'Handcreme 100 ml', 125] }, p: 0.2, months: [11, 12, 1, 2, 3] },

  // Baby & Kind
  { id: 'windeln', pt: 'Windeln', cat: 'baby-kind', health: 'ignored', tax: 'B', at: { [DL]: ['WINDELN GR.4 42ST', 'Windeln Größe 4, 42 Stück', 895] }, every: 18 },
  { id: 'feuchttuecher', pt: 'Feuchttücher', cat: 'baby-kind', health: 'ignored', tax: 'B', at: { [DL]: ['FEUCHTTUECHER 4X60', 'Feuchttücher 4 × 60 Stück', 380] }, every: 25 },
  { id: 'quetschie', pt: 'Quetschbeutel', cat: 'baby-kind', health: 'ignored', tax: 'A', at: { [DN]: ['QUETSCHIE APF-BAN', 'Quetschbeutel Apfel-Banane 100 g', 79] }, every: 10, qty: [3, 5], conf: 0.9 },
  { id: 'babybrei', pt: 'Babybrei', cat: 'baby-kind', health: 'ignored', tax: 'A', at: { [DL]: ['BABYBREI KAROTTE', 'Gläschen Karotte 190 g', 85] }, p: 0.3, qty: [2, 4] },
  { id: 'kinderzahn', pt: 'Kinderzahnpasta', cat: 'baby-kind', health: 'ignored', tax: 'B', at: { [DL]: ['KINDERZAHNCREME', 'Kinderzahncreme 50 ml', 115] }, p: 0.12, conf: 0.55, suggest: 'haushalt-drogerie' },

  // Tanken & Auto, Tabak, Sonstiges
  { id: 'frostschutz', pt: 'Scheibenfrostschutz', cat: 'tanken-auto', health: 'ignored', tax: 'B', at: { [DN]: ['SCHEIBENFROSTSCH. 3L', 'Scheibenfrostschutz 3 l', 399] }, p: 0.2, months: WINTER },
  { id: 'scheibenreiniger', pt: 'Scheibenreiniger', cat: 'tanken-auto', health: 'ignored', tax: 'B', at: { [DN]: ['SCHEIBENREINIGER 5L', 'Scheibenreiniger Sommer 5 l', 349] }, every: 60, months: [3, 4, 5, 6, 7, 8, 9, 10] },
  { id: 'tabak', pt: 'Drehtabak', cat: 'tabak', health: 'ignored', tax: 'B', at: { [GO]: ['DREHTABAK 30G', 'Drehtabak 30 g', 750] }, every: 50 },
  { id: 'tasche', pt: 'Tragetasche', cat: 'sonstiges', health: 'ignored', tax: 'B', at: { [DN]: ['TRAGETASCHE', 'Tragetasche', 25] }, p: 0.15, fixed: true, conf: 0.9 },
  { id: 'blumen', pt: 'Blumen', cat: 'sonstiges', health: 'ignored', tax: 'A', at: { [FS]: ['BLUMENSTRAUSS', 'Blumenstrauß', 499], [WM]: ['TULPEN 10ST', 'Tulpen, 10 Stück', 600] }, p: 0.1, conf: 0.85 },

  // nur in eigens gebauten Bons
  { id: 'geschenkkarte', pt: 'Geschenkkarte', cat: 'sonstiges', health: 'ignored', tax: 'B', at: { [DL]: ['GESCHENKKARTE 25,00', 'Geschenkkarte 25 €', 2500] }, special: true, fixed: true, conf: 0.5 },
  // die zwei Fragen, die am Ende offen bleiben: vermuteter Name (Kategorie und Gesundheit offen) und unsichere Gesundheit
  { id: 'kraeuterstange', pt: 'Kräuterstange', cat: 'backwaren', health: 'preferred', tax: 'A', at: { [BK]: ['DINKEL-KR.STG', 'Dinkel-Kräuterstange', 180] }, special: true, guess: true, conf: 0.62, hconf: 0.6 },
  { id: 'skyrfrucht', pt: 'Skyr', cat: 'milch-eier', health: 'preferred', tax: 'A', at: { [FS]: ['SKYR HEIDELB. 150G', 'Skyr Heidelbeere 150 g', 89] }, special: true, hconf: 0.57 },
]

const byId = new Map(PRODUCTS.map((p) => [p.id, p]))
const productById = (id: string): Product => {
  const p = byId.get(id)
  if (!p) throw new Error(`Unbekannter Artikel ${id}`)
  return p
}

/** Wer was am Ende entscheidet: Bon-Text → Artikel (Kategorie, Gesundheit). */
export function productByRaw(raw: string): Product | null {
  for (const p of PRODUCTS) for (const v of Object.values(p.at)) if (v[0] === raw) return p
  return null
}

/** Antworten des Mocks (`<DATA_DIR>/mock-einordnung.json`): so sicher bzw. unsicher wie im Artikel angegeben. */
export function mockRatings(): Record<string, { category: CategoryKey | null; confidence: number; health: Health; healthConfidence: number; productType: string }> {
  const out: ReturnType<typeof mockRatings> = {}
  for (const p of PRODUCTS) {
    const conf = p.conf ?? 0.95
    const category = p.suggest === null ? null : conf < 0.7 ? (p.suggest ?? p.cat) : p.cat
    const hconf = p.hconf ?? 0.92
    const health = hconf < 0.7 ? (p.hsuggest ?? p.health) : p.health
    for (const v of Object.values(p.at)) out[v[0]] = { category, confidence: conf, health, healthConfidence: hconf, productType: p.pt }
  }
  return out
}

// ---- Bons ----------------------------------------------------------------------------------------

export interface ReceiptLine {
  kind: LineKind
  rawText: string
  name: string
  nameSource: NameSource
  quantity: number | null
  /** Zeilenpreis in Cent */
  cents: number
  /** Stückpreis, wenn eine Mengenzeile darunter steht */
  unitCents: number | null
  tax: 'A' | 'B'
  /** Index der Artikelzeile, zu der Rabatt oder Pfand gehört */
  belongsTo: number | null
  appliesToReceipt: boolean
  note: string | null
}

export interface DemoReceipt {
  /** Schlüssel der Lesung (lesung-<key>), ohne Punkt und Unterstrich */
  key: string
  shop: Shop
  date: string
  /** HH:MM */
  time: string
  lines: ReceiptLine[]
  totalCents: number
  receiptNumber: string
  tse: string
  payment: 'card' | 'cash'
  /** Aufnahme des Fotos (Ortszeit der Kamera) */
  takenAt: string
  /** in zwei Fotos aufgenommen (langer Bon): Index der ersten Zeile, die nur auf dem zweiten Foto steht */
  splitAt?: number
  /** Rolle für die Bildschirmfotos */
  role?: 'long' | 'showcase' | 'duplicate-source' | 'question'
}

export interface Schedule {
  today: string
  start: string
  receipts: DemoReceipt[]
}

interface Trip {
  shop: Shop
  date: string
  time: string
  role?: DemoReceipt['role']
  /** Mindest- und Höchstzahl der Artikel */
  size: [number, number]
  extra?: string[]
}

function clock(rnd: () => number, from: number, to: number): string {
  const minutes = Math.floor(from * 60 + rnd() * (to - from) * 60)
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}

/** Preis am Tag: etwa 3 % Teuerung im Jahr, gerundet wie im Laden. */
function priceOn(p: Product, base: number, day: string, start: string): number {
  if (p.fixed) return base
  const f = 1 + 0.03 * (daysBetween(start, day) / 365)
  if (base % 10 === 9) return Math.max(base, Math.round((base * f) / 10) * 10 - 1)
  if (base % 10 === 0) return Math.round((base * f) / 10) * 10
  return Math.round(base * f)
}

/**
 * Einkäufe von 14 Monaten vor `today` bis `today`: samstags der Wocheneinkauf (Discount Nord, manchmal Frischmarkt
 * Süd), dazu Bäcker, Wochenmarkt, ein kleiner Einkauf unter der Woche, Drogerie etwa alle drei Wochen, Getränke etwa
 * monatlich; zwei Wochen Urlaub im August. Die letzte Woche ist fest gebaut (siehe `finalWeek`).
 */
export function buildSchedule(today: string, seed = 20261118): Schedule {
  const rnd = random(seed)
  const start = addMonths(today, -14)
  const trips: Trip[] = []
  const lastSaturday = (() => {
    for (let d = today; ; d = addDays(d, -1)) if (weekday(d) === 6 && d !== today) return d
  })()
  const finalFrom = addDays(lastSaturday, -7)
  let nextDrug = addDays(start, 3)
  let nextDrinks = addDays(start, 6)
  const vacation = (d: string) => monthOf(d) === 8 && Number(d.slice(8)) >= 4 && Number(d.slice(8)) <= 17

  for (let d = start; d < finalFrom; d = addDays(d, 1)) {
    if (vacation(d)) continue
    const wd = weekday(d)
    const m = monthOf(d)
    if (wd === 6) {
      if (rnd() < 0.92) trips.push({ shop: rnd() < 0.72 ? DN : FS, date: d, time: clock(rnd, 9.5, 12.5), size: [22, 32] })
      if (rnd() < 0.3) trips.push({ shop: BK, date: d, time: clock(rnd, 7.5, 9.2), size: [2, 4] })
      if (rnd() < (m >= 4 && m <= 10 ? 0.3 : 0.08)) trips.push({ shop: WM, date: d, time: clock(rnd, 9, 11.5), size: [2, 4] })
    }
    if (wd === 3 && rnd() < 0.4) trips.push({ shop: FS, date: d, time: clock(rnd, 17.5, 19.5), size: [4, 8] })
    if ((wd === 2 || wd === 4) && rnd() < 0.05) trips.push({ shop: BK, date: d, time: clock(rnd, 7, 8.5), size: [2, 3] })
    if (d >= nextDrug && (wd === 1 || wd === 5)) {
      trips.push({ shop: DL, date: d, time: clock(rnd, 16, 18.5), size: [3, 7] })
      nextDrug = addDays(d, 20 + Math.floor(rnd() * 9))
    }
    if (d >= nextDrinks && wd === 5) {
      trips.push({ shop: GO, date: d, time: clock(rnd, 16, 19), size: [1, 3] })
      nextDrinks = addDays(d, 24 + Math.floor(rnd() * 10))
    }
  }

  // Die letzten Tage fest: langer Bon auf zwei Fotos (Samstag vor einer Woche), der Wocheneinkauf mit Rabatt, Pfand
  // und Leergut (letzter Samstag), ein Getränkebon, den der Nutzer zweimal fotografiert, und die zwei offenen Fragen.
  const s0 = finalFrom
  trips.push({ shop: DN, date: s0, time: '10:14', size: [40, 42], role: 'long' })
  trips.push({ shop: BK, date: s0, time: '08:21', size: [2, 3] })
  trips.push({ shop: FS, date: addDays(s0, 4), time: '18:07', size: [4, 6] })
  trips.push({ shop: DL, date: addDays(s0, 5), time: '17:12', size: [4, 6] })
  trips.push({ shop: DN, date: lastSaturday, time: '10:42', size: [20, 22], role: 'showcase' })
  trips.push({ shop: BK, date: lastSaturday, time: '08:05', size: [3, 4] })
  // Sonntags hat alles zu
  const open = (d: string) => (weekday(d) === 0 ? addDays(d, -1) : d)
  const drinksDay = daysBetween(lastSaturday, today) >= 3 ? addDays(lastSaturday, 2) : addDays(lastSaturday, -1)
  trips.push({ shop: GO, date: drinksDay, time: '11:36', size: [2, 3], role: 'duplicate-source' })
  const bakeryDay = open(addDays(today, -1))
  if (bakeryDay !== lastSaturday) trips.push({ shop: BK, date: bakeryDay, time: '07:48', size: [2, 3], role: 'question', extra: ['kraeuterstange'] })
  else trips.find((t) => t.shop === BK && t.date === lastSaturday)!.extra = ['kraeuterstange']
  const freshDay = open(today)
  trips.push({ shop: FS, date: freshDay, time: freshDay === today ? '09:26' : '17:40', size: [4, 6], role: 'question', extra: ['skyrfrucht'] })
  // Gutschein und Geschenkkarte je einmal (Drogerie, vor einem halben Jahr bzw. vor drei Monaten)
  const drug = trips.filter((t) => t.shop === DL && t.date < finalFrom)
  const couponTrip = drug[Math.floor(drug.length * 0.55)]
  const giftTrip = drug[Math.floor(drug.length * 0.8)]
  if (giftTrip) giftTrip.extra = ['geschenkkarte']

  trips.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))

  const nextDue = new Map<string, string>()
  for (const p of PRODUCTS) if (p.every) nextDue.set(p.id, addDays(start, Math.floor(rnd() * p.every)))
  const counters = new Map<Shop, { bon: number; tse: number }>()
  const receipts: DemoReceipt[] = []
  let pendingEmpties = 0
  let pendingBottles = 0

  for (const [n, trip] of trips.entries()) {
    const m = monthOf(trip.date)
    const available = PRODUCTS.filter((p) => !p.special && p.at[trip.shop] && (!p.months || p.months.includes(m)))
    const due = available.filter((p) => p.every && (nextDue.get(p.id) ?? '') <= trip.date)
    const occasional = available.filter((p) => p.p && rnd() < p.p)
    // Größe begrenzen: Gelegentliches zuerst (selten), Fälliges wartet sonst bis zum nächsten Einkauf; zu wenig auffüllen
    let chosen = [...occasional, ...due]
    const [min, max] = trip.size
    if (chosen.length > max) chosen = chosen.slice(0, max)
    const rest = available.filter((p) => !chosen.includes(p))
    while (chosen.length < min && rest.length > 0) chosen.push(rest.splice(Math.floor(rnd() * rest.length), 1)[0]!)
    for (const id of trip.extra ?? []) chosen.push(productById(id))
    for (const p of chosen) if (p.every) nextDue.set(p.id, addDays(trip.date, Math.round(p.every * (0.8 + rnd() * 0.45))))
    // Reihenfolge an der Kasse: etwas gemischt, nicht nach Kategorie
    chosen = chosen.map((p) => ({ p, k: rnd() })).sort((a, b) => a.k - b.k).map((x) => x.p)
    if (trip.role === 'showcase') {
      // Oben auf dem Bon: Kaffee mit Rabatt und Wasser mit Pfand (stehen im Bildschirmfoto ganz oben)
      chosen = [productById('kaffee'), productById('wasser'), ...chosen.filter((p) => p.id !== 'kaffee' && p.id !== 'wasser')]
    }

    const lines: ReceiptLine[] = []
    if (trip.shop === GO && pendingEmpties > 0) {
      lines.push(line('deposit_return', 'LEERGUT', 'Leergut', -pendingEmpties, 'B'))
      pendingEmpties = 0
    }
    for (const p of chosen) {
      const [raw, name, base] = p.at[trip.shop]!
      const [qmin, qmax] = p.qty ?? [1, 1]
      // Im Supermarkt manches doppelt
      const qty = !p.qty && !p.special && !p.fixed && (trip.shop === DN || trip.shop === FS) && rnd() < 0.15 ? 2 : qmin + Math.floor(rnd() * (qmax - qmin + 1))
      const unit = priceOn(p, base, trip.date, start)
      const index = lines.length
      lines.push({
        kind: 'item',
        rawText: raw,
        name,
        nameSource: p.guess ? 'guess' : raw === name ? 'printed' : 'expanded',
        quantity: qty > 1 ? qty : null,
        cents: unit * qty,
        unitCents: qty > 1 ? unit : null,
        tax: p.tax,
        belongsTo: null,
        appliesToReceipt: false,
        note: p.guess ? 'Kürzel nicht eindeutig' : null,
      })
      if (p.deposit) {
        const [draw, dcents] = p.deposit
        lines.push({ ...line('deposit', qty > 1 ? `${draw} X${qty}` : draw, 'Pfand', dcents * qty, 'B'), quantity: qty > 1 ? qty : null, belongsTo: index })
        if (trip.shop === GO) pendingEmpties += dcents * qty
        else pendingBottles += dcents * qty
      }
      const sale = (trip.shop === DN || trip.shop === FS) && !p.deposit && !p.fixed && unit >= 99 && (rnd() < 0.07 || (trip.role === 'showcase' && p.id === 'kaffee'))
      if (sale) {
        if (trip.shop === FS) lines.push({ ...line('discount', 'RABATT 20%', 'Rabatt 20 %', -Math.round(unit * qty * 0.2), p.tax), belongsTo: index })
        else lines.push({ ...line('discount', 'PREISVORTEIL', 'Preisvorteil', -Math.max(10, Math.round((unit * qty * (rnd() < 0.5 ? 0.2 : 0.3)) / 10) * 10), p.tax), belongsTo: index })
      }
    }
    // Leergut am Pfandautomaten: Bon aus dem Laden, gilt beim Bezahlen
    if (trip.shop === DN && pendingBottles >= 100 && (rnd() < 0.35 || trip.role === 'showcase')) {
      const back = Math.min(pendingBottles, 25 * (4 + Math.floor(rnd() * 12)))
      lines.push(line('deposit_return', 'LEERGUT PFANDBON', 'Leergut', -back, 'B'))
      pendingBottles -= back
    }
    if (trip === couponTrip) {
      const sub = lines.filter((l) => l.kind === 'item').reduce((s, l) => s + l.cents, 0)
      lines.push({ ...line('discount', 'COUPON -10% EINKAUF', 'Coupon 10 % auf den Einkauf', -Math.round(sub * 0.1), 'B'), appliesToReceipt: true })
    }

    const shopInfo = SHOPS[trip.shop]
    const c = counters.get(trip.shop) ?? { bon: 1200 + Math.floor(rnd() * 3000), tse: 100_000 + Math.floor(rnd() * 400_000) }
    c.bon += 1 + Math.floor(rnd() * 40)
    c.tse += 300 + Math.floor(rnd() * 900)
    counters.set(trip.shop, c)
    const taken = addMinutes(trip.date, trip.time, 25 + Math.floor(rnd() * 120))
    receipts.push({
      key: `bon${String(n + 1).padStart(4, '0')}`,
      shop: trip.shop,
      date: trip.date,
      time: trip.time,
      lines,
      totalCents: lines.reduce((s, l) => s + l.cents, 0),
      receiptNumber: String(c.bon),
      tse: String(c.tse),
      payment: rnd() < shopInfo.card ? 'card' : 'cash',
      takenAt: taken,
      role: trip.role,
      splitAt: trip.role === 'long' ? splitPoint(lines) : undefined,
    })
  }
  return { today, start, receipts }
}

function line(kind: LineKind, rawText: string, name: string, cents: number, tax: 'A' | 'B'): ReceiptLine {
  return { kind, rawText, name, nameSource: rawText === name ? 'printed' : 'expanded', quantity: null, cents, unitCents: null, tax, belongsTo: null, appliesToReceipt: false, note: null }
}

/** „YYYY-MM-DDTHH:MM:SS“ einige Minuten nach dem Kauf, höchstens 23:59 desselben Tages. */
function addMinutes(date: string, time: string, minutes: number): string {
  const total = Math.min(23 * 60 + 59, Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)) + minutes)
  return `${date}T${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}:${String(total % 47).padStart(2, '0')}`
}

/**
 * Wo ein langer Bon auf das zweite Foto übergeht: etwa in der Mitte, so dass die letzten zwei Zeilen des ersten Fotos
 * zwei Artikel ohne Rabatt oder Pfand sind – sie stehen auf beiden Fotos (die App setzt bei 2 gleichen Zeilen sicher
 * zusammen).
 */
function splitPoint(lines: ReceiptLine[]): number {
  const mid = Math.floor(lines.length / 2)
  for (let d = 0; d < lines.length; d++) {
    for (const k of [mid + d, mid - d]) {
      const a = lines[k - 2]
      const b = lines[k - 1]
      const after = lines[k]
      if (a?.kind === 'item' && b?.kind === 'item' && after && after.kind === 'item' && k - 2 > 3) return k
    }
  }
  throw new Error('Langer Bon ohne passende Stelle für das zweite Foto')
}

/** Zeilen eines Fotos (bei langen Bons das obere bzw. untere Foto mit zwei gemeinsamen Zeilen). */
export function photoLines(r: DemoReceipt, part: 0 | 1 | null): { lines: ReceiptLine[]; offset: number } {
  if (part === null || r.splitAt === undefined) return { lines: r.lines, offset: 0 }
  return part === 0 ? { lines: r.lines.slice(0, r.splitAt), offset: 0 } : { lines: r.lines.slice(r.splitAt - 2), offset: r.splitAt - 2 }
}

/** Lesung im Lese-Schema v3, wie sie das Modell für dieses Foto liefern würde. */
export function reading(r: DemoReceipt, part: 0 | 1 | null) {
  const { lines, offset } = photoLines(r, part)
  const hasHeader = part !== 1
  const hasTotal = part !== 0
  const [y, m, d] = r.date.split('-')
  return {
    isReceipt: true,
    hasHeader,
    hasTotal,
    merchant: hasHeader ? r.shop : null,
    merchantType: SHOPS[r.shop].merchantType,
    dateText: hasTotal ? `${d}.${m}.${y}` : null,
    date: hasTotal ? r.date : null,
    dateStatus: hasTotal ? 'ok' : 'missing',
    time: hasTotal ? r.time : null,
    receiptNumber: hasTotal ? r.receiptNumber : null,
    tseTransactionNumber: hasTotal ? r.tse : null,
    currency: 'EUR',
    total: hasTotal ? r.totalCents / 100 : null,
    lines: lines.map((l) => ({
      kind: l.kind,
      rawText: l.rawText,
      name: l.name,
      nameSource: l.nameSource,
      quantity: l.quantity,
      price: l.cents / 100,
      textStatus: 'ok',
      priceStatus: 'ok',
      belongsTo: l.belongsTo === null ? null : l.belongsTo - offset,
      appliesToReceipt: l.appliesToReceipt,
      note: l.note,
    })),
  }
}

// ---- Layout und Foto -------------------------------------------------------------------------------

const COLS = 40
const FONT = 34
const CW = FONT * 0.6
const LH = 47
const PAD_X = 62
export const PAPER_W = Math.round(PAD_X * 2 + COLS * CW)
const RIGHT = PAD_X + (COLS - 2) * CW

interface Text {
  x: number
  text: string
  anchor?: 'start' | 'middle' | 'end'
  bold?: boolean
  size?: number
}

interface Row {
  /** Grundlinie (Papier-Koordinaten) */
  y: number
  texts: Text[]
  /** Index der Zeile in `DemoReceipt.lines` */
  line?: number
  x1?: number
}

interface Layout {
  rows: Row[]
  height: number
}

const padRight = (s: string, n: number) => (s.length >= n ? s : s + ' '.repeat(n - s.length))

function layout(r: DemoReceipt): Layout {
  const rows: Row[] = []
  let y = 96
  const center = (text: string, size = FONT, bold = false, lh = LH) => {
    rows.push({ y, texts: [{ x: PAPER_W / 2, text, anchor: 'middle', size, bold }] })
    y += lh
  }
  const pair = (left: string, right: string, opts: { indent?: number; bold?: boolean; size?: number; line?: number; tax?: string } = {}) => {
    const x = PAD_X + (opts.indent ?? 0) * CW
    const texts: Text[] = [
      { x, text: left, bold: opts.bold, size: opts.size },
      { x: RIGHT, text: right, anchor: 'end', bold: opts.bold, size: opts.size },
    ]
    if (opts.tax) texts.push({ x: RIGHT + CW, text: opts.tax })
    rows.push({ y, texts, line: opts.line, x1: x })
    y += opts.size ? Math.round((LH * opts.size) / FONT) : LH
  }
  const rule = (ch: string) => {
    rows.push({ y, texts: [{ x: PAD_X, text: ch.repeat(COLS) }] })
    y += LH
  }
  const info = SHOPS[r.shop]
  center(info.header[0]!, Math.round(FONT * 1.55), true, Math.round(LH * 1.6))
  for (const h of info.header.slice(1)) center(h)
  y += LH * 0.6
  pair('', 'EUR')
  for (const [i, l] of r.lines.entries()) {
    const indent = l.kind === 'item' ? 0 : 2
    pair(l.rawText, euro(l.cents), { indent, line: i, tax: l.tax })
    if (l.unitCents !== null && l.quantity !== null) pair(`  ${l.quantity} x ${padRight(euro(l.unitCents), 7)}`, '', {})
  }
  rule('-')
  const items = r.lines.filter((l) => l.kind === 'item').reduce((n, l) => n + (l.quantity ?? 1), 0)
  pair(`${items} Artikel`, '')
  pair('SUMME EUR', euro(r.totalCents), { bold: true, size: Math.round(FONT * 1.25) })
  rule('=')
  if (r.payment === 'card') {
    pair('Geg. EC-Karte', euro(r.totalCents))
    center('Kartenzahlung girocard', FONT * 0.9)
  } else {
    const given = Math.ceil(r.totalCents / 1000) * 1000 + (r.totalCents % 1000 > 800 ? 1000 : 0)
    pair('Gegeben BAR', euro(given))
    pair('Rückgeld', euro(given - r.totalCents))
  }
  y += LH * 0.5
  // Steuer je Satz aus den Zeilen (Rabatt und Pfand beim Satz ihrer Zeile)
  pair('MwSt     Netto   Steuer   Brutto', '')
  for (const [tax, rate] of [
    ['A', 7],
    ['B', 19],
  ] as const) {
    const brutto = r.lines.filter((l) => l.tax === tax).reduce((s, l) => s + l.cents, 0)
    if (brutto === 0) continue
    const steuer = Math.round((brutto * rate) / (100 + rate))
    pair(`${tax} ${String(rate).padStart(2)}%  ${euro(brutto - steuer).padStart(7)}  ${euro(steuer).padStart(7)}  ${euro(brutto).padStart(7)}`, '')
  }
  y += LH * 0.5
  const [yy, mm, dd] = r.date.split('-')
  pair(`${dd}.${mm}.${yy}  ${r.time}`, `Bon-Nr. ${r.receiptNumber}`)
  pair(`Kasse ${r.shop === 'Bäckerei Korn' || r.shop === 'Wochenmarkt Südplatz' ? '01' : '03'}   Bed. ${String(100 + (Number(r.receiptNumber) % 17)).padStart(3, '0')}`, '')
  pair(`TSE-Transaktion: ${r.tse}`, '')
  pair(`TSE-Start: ${r.date}T${r.time}:${String(Number(r.tse) % 60).padStart(2, '0')}`, '')
  y += LH * 0.5
  center(info.footer)
  return { rows, height: y + 40 }
}

const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Aufnahme: Ausschnitt des Papiers (Papier-Koordinaten, oben/unten) und wie schief das Handy war. */
export interface Shot {
  /** Papier-y oben und unten im Bild */
  top: number
  bottom: number
  /** Drehung in Grad, Verschiebung nach rechts in px */
  angle: number
  shift: number
  /** Helligkeit des Untergrunds (Abweichung) */
  tone: number
}

/** Breite des Fotos: hochkant wie vom Handy, aber nie schmaler als das Papier mit Rand. */
function photoWidth(height: number): number {
  return Math.min(1500, Math.max(1180, Math.round(height * 0.72)))
}

/** Ausschnitt für ein Foto: ganzer Bon, oberes oder unteres Foto eines langen Bons. */
export function shotFor(r: DemoReceipt, part: 0 | 1 | null, rnd: () => number): Shot {
  const lay = layout(r)
  const angle = (rnd() - 0.5) * 2.6
  const shift = Math.round((rnd() - 0.5) * 70)
  const tone = (rnd() - 0.5) * 16
  if (part === null) return { top: -150 - rnd() * 60, bottom: lay.height + 170 + rnd() * 60, angle, shift, tone }
  const seamRow = lay.rows.find((row) => row.line === r.splitAt! - 1)!
  const firstOfSecond = lay.rows.find((row) => row.line === r.splitAt! - 2)!
  // Schnittkanten mitten durch die Nachbarzeile: Sie ist angeschnitten und steht nicht in der Lesung
  if (part === 0) return { top: -150, bottom: seamRow.y + 30, angle, shift, tone }
  return { top: firstOfSecond.y - FONT - 18, bottom: lay.height + 180, angle, shift, tone }
}

/** Papierrand mit gezacktem Abriss oben und unten. */
function paperPath(height: number): string {
  const teeth = Math.ceil(PAPER_W / 18)
  const step = PAPER_W / teeth
  const pts: string[] = []
  for (let i = 0; i <= teeth; i++) pts.push(`${(i * step).toFixed(1)},${i % 2 === 0 ? 0 : 7}`)
  for (let i = teeth; i >= 0; i--) pts.push(`${(i * step).toFixed(1)},${height - (i % 2 === 0 ? 0 : 7)}`)
  return `M${pts.join(' L')} Z`
}

let noiseTile: Buffer | null = null

/** Feines Rauschen über dem ganzen Bild (Sensor, Papierstruktur), einmal gerechnet und gekachelt. */
async function noise(): Promise<Buffer> {
  if (noiseTile) return noiseTile
  const size = 256
  const rnd = random(7)
  const raw = Buffer.alloc(size * size * 4)
  for (let i = 0; i < size * size; i++) {
    const v = Math.floor(rnd() * 255)
    raw[i * 4] = v
    raw[i * 4 + 1] = v
    raw[i * 4 + 2] = v
    raw[i * 4 + 3] = 14
  }
  noiseTile = await sharp(raw, { raw: { width: size, height: size, channels: 4 } }).png().toBuffer()
  return noiseTile
}

export interface Photo {
  /** Datei „vom Handy“ (JPEG 95) */
  phone: Buffer
  /** wie der Browser sie vorbereitet: richtig herum, höchstens 12 MP, JPEG 90 */
  original: Buffer
  sha256: string
  width: number
  height: number
  /** Lage der Zeilen der Lesung dieses Fotos: [Nummer, x1, y1, x2, y2], 0–999 */
  positions: number[][]
}

/** Foto eines Bons (oder eines Teils davon) mit der Lage jeder gelesenen Zeile. */
export async function renderPhoto(r: DemoReceipt, part: 0 | 1 | null, shot: Shot): Promise<Photo> {
  const lay = layout(r)
  const height = Math.round(shot.bottom - shot.top)
  const width = photoWidth(height)
  const px = (width - PAPER_W) / 2 + shot.shift
  const cx = width / 2
  const cy = height / 2
  const rad = (shot.angle * Math.PI) / 180
  // Papier → Foto: verschieben, dann um die Bildmitte drehen (wie transform="rotate(a cx cy) translate(px py)")
  const toPhoto = (x: number, y: number): [number, number] => {
    const X = x + px - cx
    const Y = y - shot.top - cy
    return [cx + X * Math.cos(rad) - Y * Math.sin(rad), cy + X * Math.sin(rad) + Y * Math.cos(rad)]
  }
  const { lines, offset } = photoLines(r, part)
  const positions: number[][] = []
  for (const row of lay.rows) {
    if (row.line === undefined || row.line < offset || row.line >= offset + lines.length) continue
    const mid = row.y - FONT * 0.33
    const [x1, y1] = toPhoto(row.x1!, mid)
    const [x2, y2] = toPhoto(RIGHT, mid)
    positions.push([row.line - offset, ...[x1 / width, y1 / height, x2 / width, y2 / height].map((v) => Math.round(Math.min(1, Math.max(0, v)) * 999))])
  }
  const checked = checkPositions(positions, lines.length)
  if (!checked || checked.some((p) => p === null)) throw new Error(`${r.key}: Lage der Zeilen unplausibel`)

  const base = 178 + shot.tone
  const bg = (d: number) => `rgb(${Math.round(base + d + 8)},${Math.round(base + d + 2)},${Math.round(base + d - 8)})`
  const rowRnd = random(Number(r.receiptNumber) + (part ?? 2))
  const texts = lay.rows
    .map((row) => {
      const fade = (0.8 + rowRnd() * 0.14).toFixed(2)
      return row.texts
        .filter((t) => t.text.trim())
        .map(
          (t) =>
            `<text x="${t.x.toFixed(1)}" y="${row.y}" font-size="${t.size ?? FONT}"${t.bold ? ' font-weight="700"' : ''}${t.anchor && t.anchor !== 'start' ? ` text-anchor="${t.anchor}"` : ''} opacity="${fade}">${escapeXml(t.text)}</text>`,
        )
        .join('')
    })
    .join('\n')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${bg(14)}"/><stop offset="1" stop-color="${bg(-18)}"/></linearGradient>
    <radialGradient id="vig" cx="0.5" cy="0.45" r="0.75"><stop offset="0.55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.28"/></radialGradient>
    <linearGradient id="paper" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ebe9e3"/><stop offset="0.12" stop-color="#f7f6f2"/><stop offset="0.6" stop-color="#fbfaf7"/><stop offset="1" stop-color="#e6e3dc"/></linearGradient>
    <filter id="shadow" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="16"/></filter>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#bg)"/>
  <rect width="${width}" height="${height}" fill="url(#vig)"/>
  <g transform="rotate(${shot.angle.toFixed(3)} ${cx} ${cy}) translate(${px.toFixed(1)} ${(-shot.top).toFixed(1)})">
    <path d="${paperPath(lay.height)}" transform="translate(10 16)" fill="#000" opacity="0.34" filter="url(#shadow)"/>
    <path d="${paperPath(lay.height)}" fill="url(#paper)"/>
    <g font-family="Liberation Mono, DejaVu Sans Mono, monospace" fill="#232326" xml:space="preserve">
${texts}
    </g>
  </g>
</svg>`
  const phone = await sharp(Buffer.from(svg))
    .composite([{ input: await noise(), tile: true, blend: 'over' }])
    .jpeg({ quality: 95 })
    .toBuffer()
  // Wie web/src/photo-prep.ts: richtig herum, höchstens 12 MP, JPEG 90 (ohne EXIF)
  const meta = await sharp(phone).metadata()
  const fit = fitOriginal(meta.width!, meta.height!)
  const original = await sharp(phone).rotate().resize({ ...fit, fit: 'inside' }).jpeg({ quality: ORIGINAL_JPEG_QUALITY }).toBuffer()
  return { phone, original, sha256: createHash('sha256').update(phone).digest('hex'), width, height, positions }
}
