// Datenbank öffnen und das Schema schrittweise auf den neuesten Stand bringen.
// Ohne Abhängigkeit von config, damit sich alles mit einer In-Memory-Datenbank testen lässt
// (migrations.test.ts).
//
// Regeln für neue Schritte:
// - Jeder Schritt bekommt die nächste Nummer und wird nie mehr geändert, sobald er eingecheckt ist.
// - Ein Schritt läuft in einer Transaktion. Schlägt er fehl, bleibt die Datenbank auf dem alten Stand.
// - Vor dem ersten ausstehenden Schritt wird eine Sicherung angelegt (nicht bei einer neuen Datenbank).
import fs from 'node:fs'
import path from 'node:path'
import { Database } from 'bun:sqlite'
import type { CategoryArea, DateStatus, Health, LineKind } from '../shared/types.ts'
import { printedDateOf, recheckAllDuplicates, refreshDuplicate, refreshDuplicatesAround, refreshReceiptDate } from './checks.ts'
import { normalizeKind, refHint } from './lines.ts'
import { normalizeCurrency } from './logic.ts'
import { recordExistingSeams, suggestExistingParts } from './parts.ts'
import { relinkReceipt } from './relink.ts'
// Nie der aktuelle `ruleKey` aus logic.ts: Schritt 4 (hier `ruleKey`) behält seine Fassung, und ein neuer
// Schritt friert seine eigene ein (siehe rule-keys.ts).
import { ruleKeyV13, ruleKeyV4 as ruleKey } from './rule-keys.ts'
import { timeZoneFromEnv } from './timezone.ts'

export interface Migration {
  version: number
  name: string
  up: (db: Database) => void
}

// ---- Kategorien -------------------------------------------------------------

export interface CategorySeed {
  /** Stabiler Schlüssel; Abgleich bestehender Datenbanken läuft darüber, nicht über die ID. */
  key: string
  name: string
  color: string
  hint: string
  /** Bereich; erst ab Schritt 4 (Spalte categories.area) */
  area?: CategoryArea
}

// Farben: validierte Diagramm-Palette, feste Reihenfolge. `hint` hilft dem Modell beim Zuordnen.
export const CATEGORIES_V1: CategorySeed[] = [
  { key: 'obst-gemuese', name: 'Obst & Gemüse', color: '#257DE0', hint: 'frisches Obst, Gemüse, Salat, Kräuter, Kartoffeln' },
  { key: 'fleisch-fisch', name: 'Fleisch & Fisch', color: '#F47230', hint: 'Fleisch, Wurst, Aufschnitt, Fisch, Meeresfrüchte' },
  { key: 'milch-eier', name: 'Milchprodukte & Eier', color: '#00B894', hint: 'Milch, Käse, Joghurt, Butter, Sahne, Eier, Milchersatz' },
  { key: 'backwaren', name: 'Backwaren', color: '#F2A600', hint: 'Brot, Brötchen, Kuchen, Gebäck' },
  { key: 'suesses-snacks', name: 'Süßes & Snacks', color: '#EE7FAC', hint: 'Schokolade, Süßigkeiten, Chips, Nüsse, Eis, Kekse' },
  { key: 'getraenke', name: 'Getränke', color: '#008A17', hint: 'Wasser, Saft, Limonade, Kaffee, Tee, Bier, Wein, Pfand' },
  { key: 'haushalt-drogerie', name: 'Haushalt & Drogerie', color: '#6A4CE2', hint: 'Putzmittel, Papierwaren, Körperpflege, Kosmetik, Waschmittel' },
  {
    key: 'vorraete-fertiges',
    name: 'Vorräte & Fertiges',
    color: '#EC4647',
    hint: 'Nudeln, Reis, Mehl, Konserven, Gewürze, Öl, Soßen, Tiefkühlkost, Fertiggerichte, Müsli',
  },
  {
    key: 'sonstiges',
    name: 'Sonstiges',
    color: '#4F5560',
    hint: 'eindeutig erkannt, passt aber in keine andere Kategorie, z. B. Zeitschrift, Tragetasche, Blumen',
  },
]

/**
 * Kategorien-Set ab Schritt 4 (PLAN.md Abschnitt 3): flach, mit Bereich. Hinweistexte aus dem
 * gemessenen Prototyp; „Pfand“ steht nicht mehr bei Getränke, weil Pfand ein eigener Saldo ist.
 * Farben = Flächen der hellen Palette in web/src/palette.ts (die Oberfläche nimmt die Palette per
 * `key`; die Datenbankfarbe ist nur der Rückfall).
 */
export const CATEGORIES_V2: CategorySeed[] = [
  { key: 'obst-gemuese', area: 'food', name: 'Obst & Gemüse', color: '#127A2A', hint: 'frisches Obst und Gemüse, Salat, frische Kräuter, Kartoffeln, Pilze' },
  { key: 'fleisch-fisch', area: 'food', name: 'Fleisch & Fisch', color: '#C8312F', hint: 'Fleisch, Geflügel, Wurst, Schinken, Aufschnitt, Fisch, Räucherfisch, Meeresfrüchte' },
  { key: 'milch-eier', area: 'food', name: 'Milchprodukte & Eier', color: '#2566C8', hint: 'Milch, Buttermilch, Käse, Joghurt, Quark, Frischkäse, Butter, Sahne, Eier, Milchersatz' },
  { key: 'backwaren', area: 'food', name: 'Backwaren', color: '#E9A600', hint: 'Brot, Brötchen, Toast, Knäckebrot, Kuchen, Gebäck' },
  { key: 'suesses-snacks', area: 'food', name: 'Süßes & Snacks', color: '#F08CB6', hint: 'Schokolade, Süßigkeiten, Kekse, Chips, Knabbergebäck, Nüsse, Eis' },
  { key: 'getraenke', area: 'food', name: 'Getränke', color: '#3CCBA5', hint: 'Wasser, Saft, Limonade, Energydrinks, Kaffee, Tee, Bier, Wein, Spirituosen' },
  {
    key: 'vorraete-fertiges',
    area: 'food',
    name: 'Vorräte & Fertiges',
    color: '#FF9442',
    hint: 'Nudeln, Reis, Mehl, Hülsenfrüchte, Konserven, Gewürze, Salz, Öl, Soßen, Tiefkühlkost, Fertiggerichte, Müsli',
  },
  {
    key: 'haushalt-drogerie',
    area: 'other',
    name: 'Haushalt & Drogerie',
    color: '#6B4BD8',
    hint: 'Körperpflege, Zahnpflege, Kosmetik, Putz- und Waschmittel, Papierwaren, Küchen- und Haushaltswaren wie Geschirr oder Töpfe',
  },
  {
    key: 'baby-kind',
    area: 'other',
    name: 'Baby & Kind',
    color: '#AD8DFD',
    hint: 'alles für Baby und Kind: Babynahrung, Säuglingsmilch, Babywasser, Windeln, Babypflege, Baby- und Kinderkleidung, Spielzeug',
  },
  { key: 'tanken-auto', area: 'other', name: 'Tanken & Auto', color: '#3A2278', hint: 'Kraftstoff (Benzin, Diesel), AdBlue, Autowäsche, Autozubehör' },
  { key: 'tabak', area: 'other', name: 'Tabak', color: '#833D74', hint: 'Zigaretten, Tabak, Zigarren, E-Zigaretten' },
  {
    key: 'sonstiges',
    area: 'other',
    name: 'Sonstiges',
    color: '#A3A3A3',
    hint: 'eindeutig erkanntes Produkt, das in keine andere Kategorie passt, z. B. Tragetasche, Zeitschrift, Blumen, Kleidung für Erwachsene, Elektrogeräte',
  },
]

/** Schlüssel der Sammelkategorie, die das Modell nur vorschlagen, nie selbst vergeben darf. */
export const OTHER_CATEGORY_KEY = 'sonstiges'

/**
 * „Ausgeschlossen“ (PLAN.md Abschnitt 14): persönliche Ausgaben, die nicht ins Haushaltsbuch
 * gehören. Eigener Bereich, den das Modell nie angeboten bekommt; wird nie gemerkt.
 */
export const EXCLUDED_CATEGORY_KEY = 'ausgeschlossen'
export const EXCLUDED_AREA = 'excluded' satisfies CategoryArea

/** Kategorien-Set ab Schritt 6: Set v2 und dahinter „Ausgeschlossen“ im eigenen Bereich. */
export const CATEGORIES_V3: CategorySeed[] = [
  ...CATEGORIES_V2,
  {
    key: EXCLUDED_CATEGORY_KEY,
    area: EXCLUDED_AREA,
    name: 'Ausgeschlossen',
    color: '#E3E3E3',
    hint: 'persönliche Ausgabe, die nicht ins Haushaltsbuch gehört; nur vom Nutzer, nie vom Modell',
  },
]

/**
 * Kategorien-Set ab Schritt 17 (PLAN.md Abschnitt 28): dazu „Essen auswärts“ und „Hausstand“ im Bereich „Weitere
 * Ausgaben“ – nicht „Lebensmittel“, sonst hielte die Prognose einen Restaurantbesuch für einen Wocheneinkauf.
 * „Sonstiges“ nennt statt Elektrogeräten nur noch Unterhaltungselektronik: Haushaltsgeräte gehören zum Hausstand.
 * Die Hinweise grenzen gegen die Nachbarn ab (Fertiggerichte aus dem Supermarkt, Geschirr, Putzmittel).
 */
const NEW_IN_V4: CategorySeed[] = [
  {
    key: 'essen-auswaerts',
    area: 'other',
    name: 'Essen auswärts',
    color: '#662609',
    hint: 'fertig zubereitete Speisen und Getränke aus Restaurant, Imbiss, Pizzeria, Dönerladen, Café, Kantine oder vom Lieferdienst, vor Ort oder zum Mitnehmen (Pizza, Döner, Burger, Pommes, Menü) – nicht Fertiggerichte, Tiefkühlpizza oder Backwaren aus dem Supermarkt',
  },
  {
    key: 'hausstand',
    area: 'other',
    name: 'Hausstand',
    color: '#0C473E',
    hint: 'Einrichtung und Anschaffungen für Wohnung, Haus und Garten: Möbel, Teppiche, Lampen, Vorhänge, Bettwäsche und andere Heimtextilien, Deko, Haushaltsgeräte, Werkzeug, Baumarkt- und Gartenartikel – nicht Putz- und Waschmittel und nicht Geschirr oder Töpfe',
  },
]
const OTHER_HINT_V4 = 'eindeutig erkanntes Produkt, das in keine andere Kategorie passt, z. B. Tragetasche, Zeitschrift, Blumen, Kleidung für Erwachsene, Unterhaltungselektronik'

export const CATEGORIES_V4: CategorySeed[] = CATEGORIES_V3.flatMap((c) =>
  c.key === 'haushalt-drogerie'
    ? [NEW_IN_V4[0]!, c, NEW_IN_V4[1]!]
    : c.key === OTHER_CATEGORY_KEY
      ? [{ ...c, hint: OTHER_HINT_V4 }]
      : [c],
)

/**
 * Gleicht die Kategorien mit einer Liste ab: Treffer per `key` (sonst einmalig per Name, für
 * Datenbanken aus der Zeit vor den Schlüsseln) bekommen Name, Farbe, Hinweis, Bereich und
 * Reihenfolge aus der Liste; fehlende werden angelegt. Es wird nie etwas gelöscht, IDs bleiben
 * erhalten.
 */
export function syncCategories(db: Database, seed: CategorySeed[]): void {
  const byKey = db.prepare('SELECT id FROM categories WHERE key = ?')
  const byName = db.prepare('SELECT id FROM categories WHERE key IS NULL AND name = ?')
  const update = db.prepare('UPDATE categories SET key = ?, name = ?, color = ?, hint = ?, sort = ? WHERE id = ?')
  const insert = db.prepare('INSERT INTO categories (key, name, color, hint, sort) VALUES (?, ?, ?, ?, ?)')
  // Die Spalte area gibt es erst ab Schritt 4; ältere Schritte gleichen ohne Bereich ab.
  const setArea = seed.some((c) => c.area) ? db.prepare('UPDATE categories SET area = ? WHERE key = ?') : null
  seed.forEach((c, sort) => {
    const row = (byKey.get(c.key) ?? byName.get(c.name)) as { id: number } | null
    if (row) update.run(c.key, c.name, c.color, c.hint, sort, row.id)
    else insert.run(c.key, c.name, c.color, c.hint, sort)
    if (c.area && setArea) setArea.run(c.area, c.key)
  })
}

/**
 * Daten an Schritt 4 anpassen: Zeilenart prüfen, Bezug laut Modell als Richtung speichern,
 * Rabatten und Pfand die Kategorie nehmen, Herkunft der Kategorie festhalten, Regelschlüssel neu
 * rechnen (ohne eine Regel zu verlieren) und alle Bons neu verknüpfen. Nichts wird neu eingeordnet;
 * „Sonstiges“ prüft der Nutzer über die Prüfliste neu.
 */
function migrateItemsToLineKinds(db: Database): void {
  type Row = {
    id: number
    photo_id: number | null
    line_no: number
    kind: LineKind
    raw_text: string
    rule_key: string
    price_cents: number
    category_id: number | null
    ref_line_no: number | null
    applies_to_receipt: number
    name_source: string | null
  }
  const rows = db
    .prepare(
      `SELECT id, photo_id, line_no, kind, raw_text, rule_key, price_cents, category_id, ref_line_no, applies_to_receipt, name_source
       FROM items ORDER BY photo_id, line_no`,
    )
    .all() as Row[]

  // 1. Zeilenart: dasselbe Sicherheitsnetz wie beim Lesen, aber ohne Beträge zu ändern.
  const setKind = db.prepare('UPDATE items SET kind = ? WHERE id = ?')
  for (const r of rows) {
    const n = normalizeKind(r.kind, r.raw_text, r.price_cents)
    if (!n.flipSign && n.kind !== r.kind) {
      setKind.run(n.kind, r.id)
      r.kind = n.kind
    }
  }

  // 2. Bezug laut Modell (nur Zeilen aus Schema v3): Zeilenindex → Richtung.
  const setHint = db.prepare('UPDATE items SET ref_hint = ? WHERE id = ?')
  const byPhoto = new Map<number, Row[]>()
  for (const r of rows) {
    if (r.photo_id === null || r.name_source === null) continue
    const list = byPhoto.get(r.photo_id)
    if (list) list.push(r)
    else byPhoto.set(r.photo_id, [r])
  }
  for (const list of byPhoto.values()) {
    const kinds: LineKind[] = []
    for (const r of list) kinds[r.line_no] = r.kind
    for (const r of list) {
      const { hint } = refHint(kinds, r.line_no, r.ref_line_no, r.applies_to_receipt === 1)
      if (hint) setHint.run(hint, r.id)
    }
  }

  // 3. Rabatte, Pfand und Leergut haben keine eigene Kategorie.
  db.exec("UPDATE items SET category_id = NULL, suggested_category_id = NULL, confidence = NULL WHERE kind <> 'item'")

  // 4. Herkunft der Kategorie: Regel, wenn eine gemerkte Regel genau diese Kategorie nennt, sonst Modell.
  //    (Zuordnungen des Nutzers ohne Merken lassen sich nicht mehr unterscheiden.)
  db.exec(`UPDATE items SET category_source = CASE
      WHEN EXISTS (SELECT 1 FROM rules ru WHERE ru.rule_key = items.rule_key AND ru.category_id = items.category_id) THEN 'rule'
      ELSE 'model' END
    WHERE category_id IS NOT NULL AND kind = 'item'`)

  // 5. Regelschlüssel neu rechnen. Eine Regel bekommt den neuen Schlüssel der Positionen, die sie
  //    bisher trafen (ohne Positionen: aus dem alten Schlüssel gerechnet). Treffen zwei Regeln danach
  //    denselben Schlüssel mit verschiedener Kategorie, gilt die zuletzt angelegte.
  const setKey = db.prepare('UPDATE items SET rule_key = ? WHERE id = ?')
  const newKeysByOld = new Map<string, Set<string>>()
  for (const r of rows) {
    const key = ruleKey(r.raw_text)
    if (key !== r.rule_key) setKey.run(key, r.id)
    const set = newKeysByOld.get(r.rule_key) ?? new Set<string>()
    set.add(key)
    newKeysByOld.set(r.rule_key, set)
  }
  const rules = db.prepare('SELECT rowid AS rid, rule_key, category_id FROM rules ORDER BY rowid').all() as Array<{
    rid: number
    rule_key: string
    category_id: number
  }>
  const rebuilt = new Map<string, number>()
  for (const rule of rules) {
    const keys = new Set([ruleKey(rule.rule_key), ...(newKeysByOld.get(rule.rule_key) ?? [])])
    for (const key of keys) if (key) rebuilt.set(key, rule.category_id)
  }
  db.exec('DELETE FROM rules')
  const insertRule = db.prepare('INSERT INTO rules (rule_key, category_id) VALUES (?, ?)')
  for (const [key, categoryId] of rebuilt) insertRule.run(key, categoryId)

  // 6. Bezüge aller Bons berechnen.
  for (const { id } of db.prepare('SELECT id FROM receipts').all() as Array<{ id: number }>) relinkReceipt(db, id)
}

/**
 * Daten an Schritt 5 anpassen: Serien über prev_photo_id, Währung als ISO-Code, Datum jedes Bons neu
 * entscheiden und Duplikate suchen. Ein Datum, das von der Lesung abweicht, hat der Nutzer gesetzt –
 * es bleibt und gilt als bestätigt. Dateien bekommen keinen Hash: Die Originale sind nicht
 * gespeichert, nur die verkleinerten Fotos.
 */
function migrateReceiptChecks(db: Database): void {
  db.exec(`UPDATE photos SET prev_photo_id = (
      SELECT p2.id FROM photos p2 WHERE p2.batch_id = photos.batch_id AND p2.seq = photos.seq - 1 ORDER BY p2.id LIMIT 1)`)

  const setCurrency = db.prepare('UPDATE receipts SET currency = ? WHERE id = ?')
  for (const r of db.prepare('SELECT id, currency FROM receipts WHERE currency IS NOT NULL').all() as Array<{ id: number; currency: string }>) {
    const code = normalizeCurrency(r.currency)
    if (code !== r.currency) setCurrency.run(code, r.id)
  }

  const timeZone = timeZoneFromEnv()
  const receipts = db.prepare('SELECT id, date FROM receipts ORDER BY id').all() as Array<{ id: number; date: string | null }>
  const extractionsOf = db.prepare('SELECT extraction FROM photos WHERE receipt_id = ? AND extraction IS NOT NULL ORDER BY position')
  const setUserDate = db.prepare("UPDATE receipts SET date_source = 'user', date_issue = NULL, date_candidates = NULL WHERE id = ?")
  for (const r of receipts) {
    const extractions = (extractionsOf.all(r.id) as Array<{ extraction: string }>).map(
      (p) => JSON.parse(p.extraction) as { date?: string | null; dateText?: string | null; dateStatus?: DateStatus | null },
    )
    const printed = printedDateOf(extractions)
    const read = printed.date && /^\d{4}-\d{2}-\d{2}$/.test(printed.date) ? printed.date : null
    if (r.date !== null && r.date !== read) setUserDate.run(r.id)
    else refreshReceiptDate(db, r.id, printed, timeZone)
  }
  for (const r of receipts) refreshDuplicate(db, r.id)
}

// ---- Schritte ---------------------------------------------------------------

/** Schema, wie es vor den Migrationen in db.ts und auth.ts angelegt wurde. */
function baseSchema(db: Database): void {
  db.exec(`
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  color TEXT NOT NULL,
  hint TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS receipts (
  id INTEGER PRIMARY KEY,
  merchant TEXT,
  date TEXT,
  time TEXT,
  printed_total_cents INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS photos (
  id INTEGER PRIMARY KEY,
  batch_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  hint TEXT NOT NULL DEFAULT 'auto',
  file TEXT NOT NULL,
  original_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'queued',
  error TEXT,
  receipt_id INTEGER REFERENCES receipts(id) ON DELETE SET NULL,
  position INTEGER,
  extraction TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY,
  receipt_id INTEGER NOT NULL REFERENCES receipts(id) ON DELETE CASCADE,
  photo_id INTEGER REFERENCES photos(id) ON DELETE SET NULL,
  line_no INTEGER NOT NULL,
  raw_text TEXT NOT NULL,
  rule_key TEXT NOT NULL,
  name TEXT NOT NULL,
  price_cents INTEGER NOT NULL,
  quantity REAL,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  suggested_category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  confidence REAL,
  read_status TEXT NOT NULL DEFAULT 'ok',
  note TEXT,
  -- 1 = Zeile ist schon auf dem vorherigen Foto desselben Bons enthalten und zählt nicht mit
  overlap INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS rules (
  rule_key TEXT PRIMARY KEY,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE
);

-- Anmeldesitzungen; gespeichert wird nur der Hash des Tokens.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS items_receipt ON items(receipt_id);
CREATE INDEX IF NOT EXISTS items_rule_key ON items(rule_key);
CREATE INDEX IF NOT EXISTS photos_receipt ON photos(receipt_id);
CREATE INDEX IF NOT EXISTS photos_status ON photos(status);
`)
}

export const migrations: Migration[] = [
  { version: 1, name: 'Basisschema', up: baseSchema },
  {
    version: 2,
    name: 'Kategorien mit festem Schlüssel',
    up(db) {
      db.exec('ALTER TABLE categories ADD COLUMN key TEXT')
      db.exec('CREATE UNIQUE INDEX categories_key ON categories(key)')
      syncCategories(db, CATEGORIES_V1)
    },
  },
  {
    version: 3,
    name: 'Felder des Lese-Schemas v3',
    up(db) {
      // Positionen: Zeilenart und Bezug laut Modell (ausgewertet erst mit linkLines), Herkunft des
      // Namens, Lesestatus getrennt für Text und Preis. Ältere Positionen: kind = item, Rest NULL.
      db.exec(`ALTER TABLE items ADD COLUMN kind TEXT NOT NULL DEFAULT 'item' CHECK (kind IN ('item', 'discount', 'deposit', 'deposit_return'))`)
      db.exec('ALTER TABLE items ADD COLUMN ref_line_no INTEGER') // line_no auf demselben Foto
      db.exec('ALTER TABLE items ADD COLUMN applies_to_receipt INTEGER NOT NULL DEFAULT 0')
      db.exec('ALTER TABLE items ADD COLUMN name_source TEXT')
      db.exec('ALTER TABLE items ADD COLUMN text_status TEXT')
      db.exec('ALTER TABLE items ADD COLUMN price_status TEXT')
      // Bons: Händlerart, Datum wie gedruckt, Nummern für die Duplikaterkennung, Währung.
      db.exec('ALTER TABLE receipts ADD COLUMN merchant_type TEXT')
      db.exec('ALTER TABLE receipts ADD COLUMN date_text TEXT')
      db.exec('ALTER TABLE receipts ADD COLUMN date_status TEXT')
      db.exec('ALTER TABLE receipts ADD COLUMN receipt_number TEXT')
      db.exec('ALTER TABLE receipts ADD COLUMN tse_number TEXT')
      db.exec('ALTER TABLE receipts ADD COLUMN currency TEXT')
      // Fotos: welches Modell gelesen hat und ob nachgelesen wurde (mit der anderen Lesung).
      db.exec('ALTER TABLE photos ADD COLUMN read_model TEXT')
      db.exec('ALTER TABLE photos ADD COLUMN reread_model TEXT')
      db.exec('ALTER TABLE photos ADD COLUMN reread TEXT')
    },
  },
  {
    version: 4,
    name: 'Zeilenarten und neues Kategorien-Set',
    up(db) {
      // Positionen: Bezug von Rabatt und Pfand (linkLines in lines.ts) und Herkunft der Kategorie.
      db.exec('ALTER TABLE items ADD COLUMN parent_id INTEGER REFERENCES items(id) ON DELETE SET NULL')
      db.exec("ALTER TABLE items ADD COLUMN ref_hint TEXT CHECK (ref_hint IN ('previous', 'next', 'line', 'receipt', 'unclear'))")
      db.exec("ALTER TABLE items ADD COLUMN link_scope TEXT CHECK (link_scope IN ('item', 'receipt', 'open'))")
      db.exec('ALTER TABLE items ADD COLUMN link_source TEXT')
      db.exec("ALTER TABLE items ADD COLUMN category_source TEXT CHECK (category_source IN ('rule', 'model', 'user'))")
      db.exec('CREATE INDEX items_parent ON items(parent_id)')
      // Kategorien: Bereich und neues Set (Abgleich per key, IDs bleiben).
      db.exec("ALTER TABLE categories ADD COLUMN area TEXT NOT NULL DEFAULT 'other' CHECK (area IN ('food', 'other'))")
      syncCategories(db, CATEGORIES_V2)
      migrateItemsToLineKinds(db)
    },
  },
  {
    version: 5,
    name: 'Datum, Duplikate und Fremdwährung',
    up(db) {
      // Fotos: Aufnahmedatum (EXIF), Dateidatum aus dem Browser, Hash der Originaldatei, Vorgänger in der Serie.
      db.exec('ALTER TABLE photos ADD COLUMN taken_at TEXT')
      db.exec('ALTER TABLE photos ADD COLUMN client_modified_at TEXT')
      db.exec('ALTER TABLE photos ADD COLUMN file_sha256 TEXT')
      db.exec('ALTER TABLE photos ADD COLUMN prev_photo_id INTEGER REFERENCES photos(id) ON DELETE SET NULL')
      db.exec('CREATE INDEX photos_sha256 ON photos(file_sha256)')
      // Bons: Herkunft und Problem des Datums, Lesarten zum Auswählen.
      db.exec("ALTER TABLE receipts ADD COLUMN date_source TEXT CHECK (date_source IN ('printed', 'user', 'photo', 'file', 'upload'))")
      db.exec("ALTER TABLE receipts ADD COLUMN date_issue TEXT CHECK (date_issue IN ('missing', 'uncertain', 'implausible'))")
      db.exec('ALTER TABLE receipts ADD COLUMN date_candidates TEXT') // JSON-Liste von YYYY-MM-DD
      // Bons: Duplikat (zählt nicht mit, wird nie automatisch gelöscht) und „Kein Duplikat“ des Nutzers.
      db.exec('ALTER TABLE receipts ADD COLUMN duplicate_of INTEGER REFERENCES receipts(id) ON DELETE SET NULL')
      db.exec("ALTER TABLE receipts ADD COLUMN duplicate_match TEXT CHECK (duplicate_match IN ('sure', 'possible'))")
      db.exec('ALTER TABLE receipts ADD COLUMN duplicate_dismissed INTEGER NOT NULL DEFAULT 0')
      db.exec('CREATE INDEX receipts_duplicate ON receipts(duplicate_of)')
      // Fremdwährung: abgebuchter Euro-Betrag; die Originalwerte bleiben beim Umrechnen erhalten.
      db.exec('ALTER TABLE receipts ADD COLUMN euro_cents INTEGER')
      db.exec('ALTER TABLE receipts ADD COLUMN printed_total_original_cents INTEGER')
      db.exec('ALTER TABLE items ADD COLUMN price_original_cents INTEGER')
      migrateReceiptChecks(db)
    },
  },
  {
    version: 6,
    name: 'Ausgeschlossene Positionen und Bons',
    up(db) {
      // Bereich „excluded“ erlauben. SQLite ändert keinen CHECK; die Spalte wird ersetzt (Werte
      // bleiben, Zeilen werden nicht gelöscht, Fremdschlüssel auf categories bleiben unberührt).
      db.exec(`ALTER TABLE categories ADD COLUMN area_v6 TEXT NOT NULL DEFAULT 'other' CHECK (area_v6 IN ('food', 'other', 'excluded'))`)
      db.exec('UPDATE categories SET area_v6 = area')
      db.exec('ALTER TABLE categories DROP COLUMN area')
      db.exec('ALTER TABLE categories RENAME COLUMN area_v6 TO area')
      syncCategories(db, CATEGORIES_V3)
      // Schalter „Ganzen Bon ausschließen“; die Kategorien der Positionen bleiben dabei erhalten.
      db.exec('ALTER TABLE receipts ADD COLUMN excluded INTEGER NOT NULL DEFAULT 0 CHECK (excluded IN (0, 1))')
      // Kategorie vor dem Ausschließen einer Position, für „Wieder einbeziehen“.
      db.exec('ALTER TABLE items ADD COLUMN category_before_exclusion INTEGER REFERENCES categories(id) ON DELETE SET NULL')
      db.exec("ALTER TABLE items ADD COLUMN source_before_exclusion TEXT CHECK (source_before_exclusion IN ('rule', 'model', 'user'))")
      // „Ausgeschlossen“ wird nie gemerkt: Die Regeltabelle nimmt die Kategorie nicht an.
      for (const event of ['INSERT', 'UPDATE OF category_id']) {
        const name = event === 'INSERT' ? 'rules_never_excluded_insert' : 'rules_never_excluded_update'
        db.exec(`CREATE TRIGGER ${name} BEFORE ${event} ON rules
          WHEN (SELECT area FROM categories WHERE id = NEW.category_id) = '${EXCLUDED_AREA}'
          BEGIN SELECT RAISE(ABORT, 'Ausgeschlossen wird nie gemerkt'); END`)
      }
    },
  },
  {
    version: 7,
    name: 'API-Kosten',
    up(db) {
      // Jeder echte Modellaufruf der App (server/usage.ts). Nur eine neue Tabelle; der Bestand bleibt
      // unverändert (ältere Bons haben keine Aufzeichnung). Wird ein Foto oder Bon gelöscht, bleibt
      // die Zeile und zählt weiter in der Gesamtsumme: SET NULL statt Kaskade – das verhindert auch,
      // dass eine wiederverwendete ID fremde Kosten erbt.
      db.exec(`
CREATE TABLE ai_usage (
  id INTEGER PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  kind TEXT NOT NULL CHECK (kind IN ('read', 'reread', 'classify', 'decide')),
  model TEXT NOT NULL,
  -- Anker: Foto (Lesen, Nachlesen, Einordnen nach dem Lesen) oder, ohne Foto, der Bon
  photo_id INTEGER REFERENCES photos(id) ON DELETE SET NULL,
  receipt_id INTEGER REFERENCES receipts(id) ON DELETE SET NULL,
  -- gemeldete Tokens; NULL = nicht gemeldet. input und output schließen Cache bzw. Denk-Tokens ein.
  input_tokens INTEGER,
  cache_read_tokens INTEGER,
  cache_write_tokens INTEGER,
  output_tokens INTEGER,
  reasoning_tokens INTEGER,
  -- Millionstel US-$ zum Zeitpunkt des Aufrufs (server/pricing.ts); NULL = Preis unbekannt
  cost_micro_usd INTEGER,
  failed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ai_usage_photo ON ai_usage(photo_id);
CREATE INDEX ai_usage_receipt ON ai_usage(receipt_id);
`)
    },
  },
  {
    version: 8,
    name: 'Duplikate nach den neuen Regeln prüfen',
    up(db) {
      // Ohne Schemaänderung: Teilfotos ohne Summe, verlesene Summe oder Uhrzeit, Bon-Nummer mit mehr
      // Ziffern und das Original mit Summe (PLAN.md Abschnitt 5). Markiert nur, löscht nichts; „Kein
      // Duplikat“ des Nutzers bleibt.
      recheckAllDuplicates(db)
    },
  },
  {
    version: 9,
    name: 'Gesundheit und Produktart',
    up(db) {
      // Positionen (PLAN.md Abschnitte 15 und 16): Gesundheit mit Herkunft und Produktart. Der Bestand
      // bleibt NULL (= noch nicht eingestuft); nachgetragen wird nur über den Knopf, nie beim Start.
      db.exec(`ALTER TABLE items ADD COLUMN health TEXT CHECK (health IN (${HEALTH_VALUES.map((h) => `'${h}'`).join(', ')}))`)
      db.exec("ALTER TABLE items ADD COLUMN health_source TEXT CHECK (health_source IN ('rule', 'model', 'user'))")
      db.exec('ALTER TABLE items ADD COLUMN product_type TEXT')
      // Regeln merken künftig auch Gesundheit und Produktart. Eine Regel darf dafür ohne Kategorie
      // bestehen (nur die Gesundheit gemerkt); SQLite ändert kein NOT NULL, die Tabelle wird neu angelegt.
      // Die Trigger gegen „Ausgeschlossen“ gehen mit der alten Tabelle und kommen gleich wieder.
      db.exec(`CREATE TABLE rules_v9 (
  rule_key TEXT PRIMARY KEY,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  health TEXT CHECK (health IN (${HEALTH_VALUES.map((h) => `'${h}'`).join(', ')})),
  product_type TEXT
)`)
      db.exec('INSERT INTO rules_v9 (rule_key, category_id) SELECT rule_key, category_id FROM rules')
      db.exec('DROP TABLE rules')
      db.exec('ALTER TABLE rules_v9 RENAME TO rules')
      createExcludedRuleTriggers(db)
    },
  },
  {
    version: 10,
    name: 'Unsichere Gesundheit',
    up(db) {
      // Ist das Modell bei der Gesundheit unsicher (unter HEALTH_MIN_CONFIDENCE oder Name nur vermutet),
      // bleibt `health` NULL (= offen) und sein Vorschlag steht hier, mit der Sicherheit (PLAN.md
      // Abschnitt 15). Der Bestand bleibt, wie er ist: Was das Modell schon eingestuft hat, gilt weiter.
      db.exec(`ALTER TABLE items ADD COLUMN suggested_health TEXT CHECK (suggested_health IN (${HEALTH_VALUES.map((h) => `'${h}'`).join(', ')}))`)
      db.exec('ALTER TABLE items ADD COLUMN health_confidence REAL')
    },
  },
  {
    version: 11,
    name: 'Teile langer Bons zusammensetzen',
    up(db) {
      // Verbindungen zwischen zwei Fotos eines langen Bons (PLAN.md Abschnitt 19, server/parts.ts): oberes
      // und unteres Foto, Zustand, passende Zeilenpaare und Gründe als JSON, Punktzahl. Wird ein Foto
      // gelöscht, verschwindet die Verbindung mit ihm.
      db.exec(`
CREATE TABLE part_links (
  id INTEGER PRIMARY KEY,
  upper_photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
  lower_photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('auto', 'suggested', 'confirmed', 'rejected')),
  strength TEXT CHECK (strength IN ('sure', 'weak')),
  -- JSON PartLinkPair[] (Zeilennummer, Text und Preis oben und unten, exact)
  pairs TEXT NOT NULL DEFAULT '[]',
  -- JSON PartLinkReason[]
  reasons TEXT NOT NULL DEFAULT '[]',
  score REAL NOT NULL DEFAULT 0,
  -- angeschnittene letzte Zeile oben, die beim Zusammensetzen ausgeblendet wurde (beim Trennen zurück)
  upper_dropped_line INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  decided_at TEXT,
  CHECK (upper_photo_id <> lower_photo_id),
  UNIQUE (upper_photo_id, lower_photo_id)
);
CREATE INDEX part_links_lower ON part_links(lower_photo_id);
CREATE INDEX part_links_status ON part_links(status);
`)
      fixBoxDeposits(db)
      // Bestand: vorhandene Nahtstellen festhalten, offene Teile nur vorschlagen – nichts zusammenführen.
      recordExistingSeams(db)
      suggestExistingParts(db)
    },
  },
  {
    version: 12,
    name: 'Zeile auf dem Foto markieren',
    up(db) {
      // Lage der gelesenen Zeilen auf dem Foto (PLAN.md Abschnitt 21): geprüftes JSON, je Zeile der Lesung
      // [x1, y1, x2, y2] (0–999) oder null. locate_status: NULL = nicht gefragt, queued = wartet auf den
      // Aufruf, done = Lage gefunden, error = gescheitert oder unplausibel (wird nie von selbst wiederholt).
      // Ältere Fotos bleiben NULL: Für sie gibt es keinen Aufruf, der Ausschnitt wird weiter geschätzt.
      db.exec('ALTER TABLE photos ADD COLUMN line_positions TEXT')
      db.exec("ALTER TABLE photos ADD COLUMN locate_status TEXT CHECK (locate_status IN ('queued', 'done', 'error'))")
      // API-Kosten: neue Art 'locate'. SQLite ändert kein CHECK, die Tabelle wird neu angelegt; alle Zeilen
      // behalten ihre ID. Die Indizes gehen mit der alten Tabelle und kommen gleich wieder.
      db.exec(`
CREATE TABLE ai_usage_v12 (
  id INTEGER PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  kind TEXT NOT NULL CHECK (kind IN ('read', 'reread', 'classify', 'decide', 'locate')),
  model TEXT NOT NULL,
  -- Anker: Foto (Lesen, Nachlesen, Einordnen nach dem Lesen, Zeilen suchen) oder, ohne Foto, der Bon
  photo_id INTEGER REFERENCES photos(id) ON DELETE SET NULL,
  receipt_id INTEGER REFERENCES receipts(id) ON DELETE SET NULL,
  -- gemeldete Tokens; NULL = nicht gemeldet. input und output schließen Cache bzw. Denk-Tokens ein.
  input_tokens INTEGER,
  cache_read_tokens INTEGER,
  cache_write_tokens INTEGER,
  output_tokens INTEGER,
  reasoning_tokens INTEGER,
  -- Millionstel US-$ zum Zeitpunkt des Aufrufs (server/pricing.ts); NULL = Preis unbekannt
  cost_micro_usd INTEGER,
  failed INTEGER NOT NULL DEFAULT 0
);
INSERT INTO ai_usage_v12 (id, created_at, kind, model, photo_id, receipt_id, input_tokens, cache_read_tokens,
    cache_write_tokens, output_tokens, reasoning_tokens, cost_micro_usd, failed)
  SELECT id, created_at, kind, model, photo_id, receipt_id, input_tokens, cache_read_tokens,
    cache_write_tokens, output_tokens, reasoning_tokens, cost_micro_usd, failed FROM ai_usage;
DROP TABLE ai_usage;
ALTER TABLE ai_usage_v12 RENAME TO ai_usage;
CREATE INDEX ai_usage_photo ON ai_usage(photo_id);
CREATE INDEX ai_usage_receipt ON ai_usage(receipt_id);
`)
    },
  },
  {
    version: 13,
    name: 'Regelschlüssel ohne unsichtbare Zeichen',
    up: rebuildRuleKeys,
  },
  {
    version: 14,
    name: 'Nachlesen nachholen',
    up(db) {
      // Regel 2 (PLAN.md Abschnitt 22): Ein Foto, dessen einziger unsicherer Preis in einer Randzeile steht, wartet
      // auf das Nachbarfoto. catch_up: waiting = wartet (catch_up_line = Zeile), queued = wird nachgelesen,
      // settled = das Nachbarfoto hat die Zeile übernommen, skipped = nicht nötig (Preis vom Nutzer bestätigt oder
      // geändert, Nachlesen aus), done = nachgelesen. NULL = hat nie gewartet; ältere Fotos bleiben so.
      db.exec("ALTER TABLE photos ADD COLUMN catch_up TEXT CHECK (catch_up IN ('waiting', 'queued', 'settled', 'skipped', 'done'))")
      db.exec('ALTER TABLE photos ADD COLUMN catch_up_line INTEGER')
    },
  },
  {
    version: 15,
    name: 'Ein Upload, drei Bilder',
    up(db) {
      // PLAN.md Abschnitt 24: `file` (in uploads/) bleibt die Modellfassung. Dazu kommen das Original, wie der
      // Browser es geschickt hat (in originals/), und eine Vorschau (in previews/) – je der Dateiname, NULL = gibt
      // es nicht. Ältere Fotos haben kein Original und bekommen ihre Vorschau beim ersten Abruf; Dateien werden
      // hier weder angelegt noch verschoben.
      db.exec('ALTER TABLE photos ADD COLUMN original_file TEXT')
      db.exec('ALTER TABLE photos ADD COLUMN preview_file TEXT')
    },
  },
  {
    version: 16,
    name: 'Einkauf ohne Bon von Hand eintragen',
    up(db) {
      // PLAN.md Abschnitt 27: Ein Einkauf ohne Bon ist ein Bon ohne Fotos. `origin` sagt es ausdrücklich, statt es
      // aus „keine Fotos“ zu schließen: Für ihn gibt es keine gedruckte Summe zu prüfen, und zwei Einträge von Hand
      // sind nie Duplikate voneinander. Alle vorhandenen Bons stammen von Fotos.
      db.exec("ALTER TABLE receipts ADD COLUMN origin TEXT NOT NULL DEFAULT 'photo' CHECK (origin IN ('photo', 'manual'))")
    },
  },
  {
    version: 17,
    name: 'Kategorien Essen auswärts und Hausstand',
    up(db) {
      // PLAN.md Abschnitt 28: zwei neue Kategorien per Schlüssel, alle IDs bleiben. Nichts wird neu eingeordnet –
      // was bisher woanders steht (meist „Sonstiges“), sortiert der Nutzer um oder lässt „Sonstiges neu prüfen“.
      syncCategories(db, CATEGORIES_V4)
    },
  },
]

/** Wert, auf den sich mehrere Regeln einigen: Wo er fehlt, gelten die anderen; widersprechen sie sich, null. */
function agreed<T>(values: Array<T | null>): T | null {
  const given = new Set(values.filter((v) => v !== null))
  return given.size === 1 ? [...given][0]! : null
}

/**
 * Regelschlüssel neu rechnen, jetzt ohne unsichtbare Zeichen (PLAN.md Abschnitt 23). An Positionen ändert
 * sich nur `rule_key`; Texte, Kategorien und Gesundheit bleiben, nichts wird neu eingeordnet.
 *
 * Aus dem alten Schlüssel einer Regel lässt sich der neue nicht rechnen, denn das unsichtbare Zeichen ist
 * dort schon ein Leerzeichen. Eine Regel folgt deshalb den Artikeln, für die sie bisher galt. Haben deren
 * Texte jetzt verschiedene Schlüssel, gilt sie für jeden davon. Ohne Artikel bleibt sie, wie sie ist.
 * Treffen sich mehrere Regeln, entscheidet `agreed` je Spalte; eine Regel ohne einen Wert entfällt.
 */
function rebuildRuleKeys(db: Database): void {
  type Rule = { rule_key: string; category_id: number | null; health: Health | null; product_type: string | null }
  const items = db.prepare('SELECT id, kind, raw_text, rule_key FROM items').all() as Array<{
    id: number
    kind: LineKind
    raw_text: string
    rule_key: string
  }>
  const setKey = db.prepare('UPDATE items SET rule_key = ? WHERE id = ?')
  const newKeysByOld = new Map<string, Set<string>>()
  for (const item of items) {
    const key = ruleKeyV13(item.raw_text)
    if (key !== item.rule_key) setKey.run(key, item.id)
    // Regeln gelten nur für Artikel.
    if (item.kind !== 'item' || !key) continue
    newKeysByOld.set(item.rule_key, (newKeysByOld.get(item.rule_key) ?? new Set<string>()).add(key))
  }

  const rules = db.prepare('SELECT rule_key, category_id, health, product_type FROM rules').all() as Rule[]
  const rulesByKey = new Map<string, Rule[]>()
  for (const rule of rules) {
    for (const key of newKeysByOld.get(rule.rule_key) ?? [rule.rule_key]) {
      rulesByKey.set(key, [...(rulesByKey.get(key) ?? []), rule])
    }
  }

  const remove = db.prepare('DELETE FROM rules WHERE rule_key = ?')
  const insert = db.prepare('INSERT INTO rules (rule_key, category_id, health, product_type) VALUES (?, ?, ?, ?)')
  for (const rule of rules) if (!rulesByKey.get(rule.rule_key)?.includes(rule)) remove.run(rule.rule_key)
  for (const [key, sources] of rulesByKey) {
    // Unverändert: nicht anfassen.
    if (sources.length === 1 && sources[0]!.rule_key === key) continue
    const category = agreed(sources.map((r) => r.category_id))
    const health = agreed(sources.map((r) => r.health))
    const productType = agreed(sources.map((r) => r.product_type))
    remove.run(key)
    if (category !== null || health !== null || productType !== null) insert.run(key, category, health, productType)
  }
}

/**
 * Pfand auf einen Kasten („Leergut 2,25 EUR EW“), das das Modell richtig als Pfand +2,25 gelesen hat, galt
 * bis Schritt 11 als Rückgabe −2,25 (`normalizeKind`, PLAN.md Abschnitt 19). Korrigiert werden nur
 * Positionen, die noch genau so in der Datenbank stehen (nicht von Hand geändert, nicht umgerechnet).
 */
function fixBoxDeposits(db: Database): void {
  const photos = db.prepare('SELECT id, receipt_id, extraction FROM photos WHERE extraction IS NOT NULL AND receipt_id IS NOT NULL').all() as Array<{
    id: number
    receipt_id: number
    extraction: string
  }>
  const find = db.prepare(
    "SELECT id FROM items WHERE photo_id = ? AND line_no = ? AND kind = 'deposit_return' AND price_cents = ? AND price_original_cents IS NULL AND link_source IS NOT 'user'",
  )
  const update = db.prepare("UPDATE items SET kind = 'deposit', price_cents = ?, ref_hint = ? WHERE id = ?")
  const changed = new Set<number>()
  for (const photo of photos) {
    const lines = (JSON.parse(photo.extraction) as { lines?: unknown }).lines
    if (!Array.isArray(lines)) continue
    const read = lines as Array<{ kind?: LineKind; rawText: string; price: number; belongsTo?: number | null; appliesToReceipt?: boolean }>
    // Nur Lesungen nach Schema v3 kennen die Zeilenart des Modells.
    if (!read.every((l) => typeof l.kind === 'string')) continue
    const kinds = read.map((l) => normalizeKind(l.kind, l.rawText, Math.round(l.price * 100)).kind)
    read.forEach((l, i) => {
      const cents = Math.round(l.price * 100)
      if (l.kind !== 'deposit' || cents <= 0 || kinds[i] !== 'deposit') return
      const item = find.get(photo.id, i, -cents) as { id: number } | null
      if (!item) return
      const ref = typeof l.belongsTo === 'number' && l.belongsTo >= 0 && l.belongsTo < read.length && l.belongsTo !== i ? l.belongsTo : null
      update.run(cents, refHint(kinds, i, ref, l.appliesToReceipt === true).hint, item.id)
      changed.add(photo.receipt_id)
    })
  }
  for (const id of changed) {
    relinkReceipt(db, id)
    refreshDuplicatesAround(db, id)
  }
}

/** Werte von `items.health` und `rules.health` (PLAN.md Abschnitt 15). */
export const HEALTH_VALUES = ['preferred', 'not_preferred', 'ignored'] as const satisfies readonly Health[]

/** „Ausgeschlossen“ wird nie gemerkt: Die Regeltabelle nimmt die Kategorie nicht an (seit Schritt 6). */
function createExcludedRuleTriggers(db: Database): void {
  for (const event of ['INSERT', 'UPDATE OF category_id']) {
    const name = event === 'INSERT' ? 'rules_never_excluded_insert' : 'rules_never_excluded_update'
    db.exec(`CREATE TRIGGER ${name} BEFORE ${event} ON rules
      WHEN (SELECT area FROM categories WHERE id = NEW.category_id) = '${EXCLUDED_AREA}'
      BEGIN SELECT RAISE(ABORT, 'Ausgeschlossen wird nie gemerkt'); END`)
  }
}

// ---- Ablauf -----------------------------------------------------------------

export class MigrationError extends Error {}

export interface MigrateOptions {
  /** Ordner für die Sicherung vor dem ersten ausstehenden Schritt. Pflicht, sobald gesichert werden muss. */
  backupDir?: string
  /** Standard: alle Schritte aus `migrations`. Tests geben eigene Schritte vor. */
  steps?: Migration[]
  log?: (message: string) => void
}

export interface MigrateResult {
  from: number
  to: number
  /** Pfad der Sicherung, falls eine angelegt wurde. */
  backup: string | null
}

export function userVersion(db: Database): number {
  return (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
}

function hasTable(db: Database, name: string): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== null
}

function timestamp(): string {
  // Ortszeit wie 2026-11-28T19-30-05 – ohne Doppelpunkte, damit der Dateiname überall gültig ist.
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`
}

/** Sichert die Datenbank mit VACUUM INTO (konsistente Kopie, auch bei WAL). */
export function backupDatabase(db: Database, dir: string, version: number): string {
  fs.mkdirSync(dir, { recursive: true })
  let file = path.join(dir, `haushaltsbuch-v${version}-${timestamp()}.sqlite`)
  for (let n = 2; fs.existsSync(file); n++) file = path.join(dir, `haushaltsbuch-v${version}-${timestamp()}-${n}.sqlite`)
  db.prepare('VACUUM INTO ?').run(file)
  return file
}

/**
 * Bringt die Datenbank auf den neuesten Stand. Der Stand steht in `PRAGMA user_version`.
 * Eine Datenbank ohne user_version, aber mit Tabellen stammt aus der Zeit vor den Migrationen
 * und gilt als Version 1.
 */
export function migrate(db: Database, options: MigrateOptions = {}): MigrateResult {
  const steps = [...(options.steps ?? migrations)].sort((a, b) => a.version - b.version)
  const log = options.log ?? (() => {})
  let current = userVersion(db)
  const legacy = current === 0 && hasTable(db, 'photos')
  if (legacy) current = 1
  const from = current
  const pending = steps.filter((m) => m.version > current)
  if (pending.length === 0) return { from, to: current, backup: null }

  let backup: string | null = null
  if (current > 0) {
    if (!options.backupDir) throw new MigrationError('Für die Sicherung vor der Migration fehlt ein Ordner')
    backup = backupDatabase(db, options.backupDir, current)
    log(`Datenbank gesichert: ${backup}`)
  }

  const run = (version: number, name: string, up: () => void) => {
    try {
      db.transaction(() => {
        up()
        db.exec(`PRAGMA user_version = ${version}`)
      })()
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      const saved = backup ? ` Sicherung von vorher: ${backup}` : ''
      throw new MigrationError(
        `Datenbank-Migration ${version} („${name}“) ist fehlgeschlagen: ${reason}. Die Datenbank bleibt auf Version ${userVersion(db)}.${saved}`,
      )
    }
  }

  // Sehr alte Datenbanken (vor der Anmeldung) haben noch keine Tabelle sessions; das
  // Basisschema ergänzt nur, was fehlt.
  if (legacy) run(1, 'Basisschema', () => baseSchema(db))
  for (const step of pending) {
    run(step.version, step.name, () => step.up(db))
    log(`Datenbank-Migration ${step.version}: ${step.name}`)
  }
  return { from, to: userVersion(db), backup }
}

export interface OpenOptions {
  /** Standard: Ordner `backups` neben der Datenbankdatei. */
  backupDir?: string
  log?: (message: string) => void
}

/**
 * Öffnet die Datenbank und migriert sie. `path` darf ":memory:" sein.
 * strict: fehlende Parameter sind ein Fehler statt stillschweigend NULL.
 * Achtung: `.get()` liefert `null`, wenn keine Zeile passt (nicht `undefined`).
 */
export function openDatabase(file: string, options: OpenOptions = {}): Database {
  const memory = file === ':memory:'
  const db = new Database(file, { create: true, strict: true })
  if (!memory) db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA foreign_keys = ON')
  migrate(db, {
    backupDir: options.backupDir ?? (memory ? undefined : path.join(path.dirname(file), 'backups')),
    log: options.log,
  })
  return db
}
