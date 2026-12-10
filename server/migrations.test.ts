import { afterEach, describe, expect, it } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Database } from 'bun:sqlite'
import { displayText } from '../shared/text.ts'
import type { Health, LineKind } from '../shared/types.ts'
import {
  CATEGORIES_V1,
  CATEGORIES_V2,
  CATEGORIES_V3,
  CATEGORIES_V4,
  MigrationError,
  migrate,
  migrations,
  openDatabase,
  syncCategories,
  userVersion,
} from './migrations.ts'
import { ruleKeyV4 } from './rule-keys.ts'

const latest = Math.max(...migrations.map((m) => m.version))
const tempDirs: string[] = []

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-migrations-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function columns(db: Database, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name)
}

/** Datenbank im Zustand vor den Migrationen (Schema aus db.ts/auth.ts, user_version 0), mit erfundenen Daten. */
function legacyDatabase(): Database {
  const db = new Database(':memory:', { strict: true })
  db.exec(`
CREATE TABLE categories (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, color TEXT NOT NULL, hint TEXT NOT NULL DEFAULT '', sort INTEGER NOT NULL);
CREATE TABLE receipts (id INTEGER PRIMARY KEY, merchant TEXT, date TEXT, time TEXT, printed_total_cents INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE photos (id INTEGER PRIMARY KEY, batch_id TEXT NOT NULL, seq INTEGER NOT NULL, hint TEXT NOT NULL DEFAULT 'auto', file TEXT NOT NULL,
  original_name TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'queued', error TEXT, receipt_id INTEGER REFERENCES receipts(id) ON DELETE SET NULL,
  position INTEGER, extraction TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE items (id INTEGER PRIMARY KEY, receipt_id INTEGER NOT NULL REFERENCES receipts(id) ON DELETE CASCADE, photo_id INTEGER REFERENCES photos(id) ON DELETE SET NULL,
  line_no INTEGER NOT NULL, raw_text TEXT NOT NULL, rule_key TEXT NOT NULL, name TEXT NOT NULL, price_cents INTEGER NOT NULL, quantity REAL,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL, suggested_category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  confidence REAL, read_status TEXT NOT NULL DEFAULT 'ok', note TEXT, overlap INTEGER NOT NULL DEFAULT 0);
CREATE TABLE rules (rule_key TEXT PRIMARY KEY, category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE);
CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, username TEXT NOT NULL, expires_at TEXT NOT NULL);
`)
  const insert = db.prepare('INSERT INTO categories (name, color, hint, sort) VALUES (?, ?, ?, ?)')
  CATEGORIES_V1.forEach((c, i) => insert.run(c.name, c.color, 'alter Hinweis', i))
  db.exec(`
INSERT INTO receipts (id, merchant, date, printed_total_cents) VALUES (1, 'Testmarkt', '2026-01-15', 448);
INSERT INTO photos (id, batch_id, seq, file, status, receipt_id, position, extraction) VALUES (1, 'b1', 0, 'a.jpg', 'done', 1, 0, '{"lines":[]}');
INSERT INTO items (receipt_id, photo_id, line_no, raw_text, rule_key, name, price_cents, category_id) VALUES
  (1, 1, 0, 'TESTBROT', 'TESTBROT', 'Testbrot', 229, 4),
  (1, 1, 1, 'TESTKAESE', 'TESTKAESE', 'Testkäse', 219, NULL);
INSERT INTO rules (rule_key, category_id) VALUES ('TESTBROT', 4);
`)
  return db
}

describe('migrate', () => {
  it('legt eine neue Datenbank vollständig an, ohne Sicherung', () => {
    const db = new Database(':memory:', { strict: true })
    const result = migrate(db)
    expect(result).toEqual({ from: 0, to: latest, backup: null })
    expect(userVersion(db)).toBe(latest)
    for (const table of ['categories', 'receipts', 'photos', 'items', 'rules', 'sessions', 'ai_usage']) {
      expect(columns(db, table).length).toBeGreaterThan(0)
    }
    const cats = db.prepare('SELECT key, name, sort FROM categories ORDER BY sort').all() as Array<{ key: string; name: string }>
    expect(cats.map((c) => c.key)).toEqual(CATEGORIES_V4.map((c) => c.key))
  })

  it('erkennt eine Datenbank ohne user_version als Version 1 und behält alle Daten', () => {
    const db = legacyDatabase()
    const dir = tempDir()
    const result = migrate(db, { backupDir: dir })
    expect(result.from).toBe(1)
    expect(result.to).toBe(latest)
    expect(db.prepare('SELECT count(*) AS n FROM items').get()).toEqual({ n: 2 })
    expect(db.prepare('SELECT category_id FROM rules').get()).toEqual({ category_id: 4 })
    // Kategorien per Name gefunden: gleiche IDs, Schlüssel gesetzt, Hinweis aus der Liste.
    const bread = db.prepare("SELECT id, key, hint FROM categories WHERE name = 'Backwaren'").get() as { id: number; key: string; hint: string }
    expect(bread).toEqual({ id: 4, key: 'backwaren', hint: CATEGORIES_V2.find((c) => c.key === 'backwaren')!.hint })
    expect(db.prepare('SELECT count(*) AS n FROM categories').get()).toEqual({ n: CATEGORIES_V4.length })
  })

  it('sichert eine bestehende Datenbank vor dem ersten ausstehenden Schritt', () => {
    const db = legacyDatabase()
    const dir = tempDir()
    const { backup } = migrate(db, { backupDir: dir })
    expect(backup).not.toBeNull()
    expect(path.basename(backup!)).toMatch(/^haushaltsbuch-v1-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.sqlite$/)
    const copy = new Database(backup!, { readonly: true })
    expect(userVersion(copy)).toBe(0)
    expect(copy.prepare('SELECT count(*) AS n FROM items').get()).toEqual({ n: 2 })
    expect(columns(copy, 'categories')).not.toContain('key')
    copy.close()
  })

  it('tut nichts und sichert nichts, wenn nichts aussteht', () => {
    const db = new Database(':memory:', { strict: true })
    migrate(db)
    const dir = tempDir()
    expect(migrate(db, { backupDir: dir })).toEqual({ from: latest, to: latest, backup: null })
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('ergänzt bei sehr alten Datenbanken die fehlende Tabelle sessions', () => {
    const db = legacyDatabase()
    db.exec('DROP TABLE sessions')
    migrate(db, { backupDir: tempDir() })
    expect(columns(db, 'sessions')).toContain('token_hash')
  })

  it('rollt einen fehlerhaften Schritt zurück und nennt die Sicherung', () => {
    const db = new Database(':memory:', { strict: true })
    migrate(db)
    const dir = tempDir()
    const steps = [
      ...migrations,
      {
        version: latest + 1,
        name: 'kaputt',
        up(d: Database) {
          d.exec('ALTER TABLE items ADD COLUMN halb_fertig TEXT')
          d.exec('SELECT * FROM gibt_es_nicht')
        },
      },
    ]
    let error: unknown
    try {
      migrate(db, { backupDir: dir, steps })
    } catch (err) {
      error = err
    }
    expect(error).toBeInstanceOf(MigrationError)
    const message = (error as Error).message
    expect(message).toContain('kaputt')
    expect(message).toContain(`bleibt auf Version ${latest}`)
    expect(message).toContain(path.join(dir, `haushaltsbuch-v${latest}-`))
    expect(userVersion(db)).toBe(latest)
    expect(columns(db, 'items')).not.toContain('halb_fertig')
  })

  it('verlangt einen Ordner für die Sicherung, wenn eine nötig ist', () => {
    expect(() => migrate(legacyDatabase())).toThrow(MigrationError)
  })
})

describe('Schritt 3: Felder des Lese-Schemas v3', () => {
  it('ergänzt die Spalten und belässt alte Positionen als Artikel ohne neue Angaben', () => {
    const db = legacyDatabase()
    migrate(db, { backupDir: tempDir() })
    for (const col of ['kind', 'ref_line_no', 'applies_to_receipt', 'name_source', 'text_status', 'price_status']) {
      expect(columns(db, 'items')).toContain(col)
    }
    for (const col of ['merchant_type', 'date_text', 'date_status', 'receipt_number', 'tse_number', 'currency']) {
      expect(columns(db, 'receipts')).toContain(col)
    }
    for (const col of ['read_model', 'reread_model', 'reread']) expect(columns(db, 'photos')).toContain(col)
    const items = db.prepare('SELECT kind, applies_to_receipt, name_source FROM items').all()
    expect(items).toEqual([
      { kind: 'item', applies_to_receipt: 0, name_source: null },
      { kind: 'item', applies_to_receipt: 0, name_source: null },
    ])
  })

  it('lässt nur bekannte Zeilenarten zu', () => {
    const db = legacyDatabase()
    migrate(db, { backupDir: tempDir() })
    expect(() => db.exec("UPDATE items SET kind = 'rabatt'")).toThrow()
  })
})

describe('syncCategories', () => {
  it('legt neue Kategorien per Schlüssel an und lässt IDs bestehender unverändert', () => {
    const db = new Database(':memory:', { strict: true })
    migrate(db)
    const before = db.prepare("SELECT id FROM categories WHERE key = 'sonstiges'").get()
    syncCategories(db, [
      ...CATEGORIES_V4.slice(0, -2),
      { key: 'test-neu', area: 'other', name: 'Testkategorie', color: '#000000', hint: 'nur für den Test' },
      ...CATEGORIES_V4.slice(-2),
    ])
    expect(db.prepare("SELECT id FROM categories WHERE key = 'sonstiges'").get()).toEqual(before)
    const keys = (db.prepare('SELECT key FROM categories ORDER BY sort').all() as Array<{ key: string }>).map((c) => c.key)
    expect(keys.slice(-3)).toEqual(['test-neu', 'sonstiges', 'ausgeschlossen'])
    expect(db.prepare("SELECT area FROM categories WHERE key = 'test-neu'").get()).toEqual({ area: 'other' })
  })
})

describe('Schritt 4: Zeilenarten und neues Kategorien-Set', () => {
  /** Datenbank auf Stand 3 mit erfundenen Daten: alte Lesung (ohne Zeilenart) und eine Lesung nach Schema v3. */
  function version3(): Database {
    const db = legacyDatabase()
    migrate(db, { backupDir: tempDir(), steps: migrations.filter((m) => m.version <= 3) })
    db.exec(`
INSERT INTO receipts (id, merchant, date, printed_total_cents) VALUES (2, 'Testmarkt', '2026-01-16', 0);
INSERT INTO photos (id, batch_id, seq, file, status, receipt_id, position, extraction) VALUES (2, 'b2', 0, 'b.jpg', 'done', 2, 0, '{"lines":[]}');
-- alte Lesung: Rabatt und Pfand als Artikel, mit Kategorie; Artikelnummer im Bon-Text
INSERT INTO items (id, receipt_id, photo_id, line_no, raw_text, rule_key, name, price_cents, category_id) VALUES
  (10, 2, 2, 0, '123456 TESTSCHORLE 6X0,75', '123456 TESTSCHORLE 6X0 75', 'Testschorle', 354, 6),
  (11, 2, 2, 1, 'PFAND 6X0,25', 'PFAND 6X0 25', 'Pfand', 150, 6),
  (12, 2, 2, 2, 'TESTWURST', 'TESTWURST', 'Testwurst', 299, 9),
  (13, 2, 2, 3, 'Rabatt 10%', 'RABATT 10', 'Rabatt 10%', -30, 9);
INSERT INTO rules (rule_key, category_id) VALUES ('123456 TESTSCHORLE 6X0 75', 6), ('TESTWURST', 9), ('ÄLTERE REGEL OHNE POSITION', 3);
-- Lesung nach Schema v3: Rabatt zeigt laut Modell auf den Artikel danach
INSERT INTO receipts (id, merchant, date, printed_total_cents) VALUES (3, 'Testmarkt', '2026-01-17', 0);
INSERT INTO photos (id, batch_id, seq, file, status, receipt_id, position, extraction) VALUES (3, 'b3', 0, 'c.jpg', 'done', 3, 0, '{"lines":[]}');
INSERT INTO items (id, receipt_id, photo_id, line_no, raw_text, rule_key, name, price_cents, kind, ref_line_no, name_source) VALUES
  (20, 3, 3, 0, 'TESTBROT', 'TESTBROT', 'Testbrot', 199, 'item', NULL, 'printed'),
  (21, 3, 3, 1, 'Aktion', 'AKTION', 'Aktion', -30, 'discount', 2, 'printed'),
  (22, 3, 3, 2, 'TESTKAFFEE', 'TESTKAFFEE', 'Testkaffee', 499, 'item', NULL, 'printed');
`)
    return db
  }

  it('ergänzt Spalten und Bereiche und gleicht die Kategorien per Schlüssel ab', () => {
    const db = version3()
    const ids = db.prepare('SELECT id, key FROM categories ORDER BY id').all()
    migrate(db, { backupDir: tempDir(), steps: migrations.filter((m) => m.version <= 4) })
    for (const col of ['parent_id', 'ref_hint', 'link_scope', 'link_source', 'category_source']) expect(columns(db, 'items')).toContain(col)
    // bestehende IDs bleiben, neue Kategorien kommen dazu
    const after = db.prepare('SELECT id, key FROM categories ORDER BY id').all() as Array<{ id: number; key: string }>
    expect(after.slice(0, ids.length)).toEqual(ids as typeof after)
    expect(after.slice(ids.length).map((c) => c.key)).toEqual(['baby-kind', 'tanken-auto', 'tabak'])
    const drinks = db.prepare("SELECT area, hint FROM categories WHERE key = 'getraenke'").get() as { area: string; hint: string }
    expect(drinks.area).toBe('food')
    expect(drinks.hint).not.toContain('Pfand')
    expect(db.prepare("SELECT area FROM categories WHERE key = 'tabak'").get()).toEqual({ area: 'other' })
  })

  it('erkennt Rabatt und Pfand in alten Lesungen, nimmt ihnen die Kategorie und verknüpft sie', () => {
    const db = version3()
    migrate(db, { backupDir: tempDir() })
    const rows = db.prepare('SELECT id, kind, category_id, category_source, parent_id, link_scope FROM items WHERE receipt_id = 2 ORDER BY id').all()
    expect(rows).toEqual([
      { id: 10, kind: 'item', category_id: 6, category_source: 'rule', parent_id: null, link_scope: null },
      { id: 11, kind: 'deposit', category_id: null, category_source: null, parent_id: 10, link_scope: 'item' },
      { id: 12, kind: 'item', category_id: 9, category_source: 'rule', parent_id: null, link_scope: null },
      { id: 13, kind: 'discount', category_id: null, category_source: null, parent_id: 12, link_scope: 'item' },
    ])
    // Position aus der alten Lesung mit passender Regel
    expect(db.prepare('SELECT category_source FROM items WHERE id = 1').get()).toEqual({ category_source: 'rule' })
  })

  it('speichert den Bezug laut Modell als Richtung', () => {
    const db = version3()
    migrate(db, { backupDir: tempDir() })
    expect(db.prepare('SELECT ref_hint, parent_id, link_source FROM items WHERE id = 21').get()).toEqual({
      ref_hint: 'next',
      parent_id: 22,
      link_source: 'model',
    })
  })

  it('rechnet Regelschlüssel neu, ohne eine Regel zu verlieren', () => {
    const db = version3()
    const before = (db.prepare('SELECT count(*) AS n FROM rules').get() as { n: number }).n
    migrate(db, { backupDir: tempDir() })
    const rules = db.prepare('SELECT rule_key, category_id FROM rules ORDER BY rule_key').all()
    expect(rules).toEqual([
      { rule_key: 'AELTERE REGEL OHNE POSITION', category_id: 3 },
      { rule_key: 'TESTBROT', category_id: 4 },
      { rule_key: 'TESTSCHORLE 6X0 75', category_id: 6 },
      { rule_key: 'TESTWURST', category_id: 9 },
    ])
    expect(rules.length).toBe(before)
    // Die Regel greift jetzt auch für den Bon-Text ohne Artikelnummer, wie Schema v3 ihn liest.
    expect(db.prepare('SELECT rule_key FROM items WHERE id = 10').get()).toEqual({ rule_key: 'TESTSCHORLE 6X0 75' })
  })
})

describe('Schritt 5: Datum, Duplikate und Fremdwährung', () => {
  /** Datenbank auf Stand 4 mit erfundenen Daten. Hochgeladen am 28.11.2026 um 23:30 UTC (Berlin: 29.11.). */
  function version4(): Database {
    const db = legacyDatabase()
    migrate(db, { backupDir: tempDir(), steps: migrations.filter((m) => m.version <= 4) })
    const extraction = (e: object) => JSON.stringify({ lines: [], ...e }).replaceAll("'", "''")
    db.exec(`
DELETE FROM items; DELETE FROM photos; DELETE FROM receipts;
INSERT INTO receipts (id, merchant, date, time, printed_total_cents, currency, receipt_number, created_at) VALUES
  (1, 'Testmarkt', '2026-09-04', '10:15', 1001, 'EUR', '4711', '2026-11-28 23:30:00'),
  (2, 'Testmarkt', '2026-11-20', '09:00', 500, 'eur', NULL, '2026-11-28 23:30:00'),
  (3, 'Testbäcker', NULL, NULL, 250, NULL, NULL, '2026-11-28 23:30:00'),
  (4, 'Testmarkt', '2026-09-04', '10:15', 1001, 'Kč', '4711', '2026-11-28 23:30:00');
INSERT INTO photos (id, batch_id, seq, file, status, receipt_id, position, extraction, created_at) VALUES
  (1, 'b1', 0, 'a.jpg', 'done', 1, 0, '${extraction({ dateText: '4.09.2026', date: '2026-09-04', dateStatus: 'ok' })}', '2026-11-28 23:30:00'),
  (2, 'b1', 1, 'b.jpg', 'done', 2, 0, '${extraction({ dateText: '21.11.2026', date: '2026-11-21', dateStatus: 'ok' })}', '2026-11-28 23:30:00'),
  (3, 'b1', 2, 'c.jpg', 'done', 3, 0, '${extraction({ dateText: null, date: null, dateStatus: 'missing' })}', '2026-11-28 23:30:00'),
  (4, 'b2', 0, 'd.jpg', 'done', 4, 0, '${extraction({ dateText: '4.09.2026', date: '2026-09-04', dateStatus: 'ok' })}', '2026-11-28 23:30:00');
`)
    return db
  }

  it('ergänzt die Spalten', () => {
    const db = version4()
    migrate(db, { backupDir: tempDir() })
    for (const col of ['taken_at', 'client_modified_at', 'file_sha256', 'prev_photo_id']) expect(columns(db, 'photos')).toContain(col)
    for (const col of ['date_source', 'date_issue', 'date_candidates', 'duplicate_of', 'duplicate_match', 'duplicate_dismissed', 'euro_cents', 'printed_total_original_cents']) {
      expect(columns(db, 'receipts')).toContain(col)
    }
    expect(columns(db, 'items')).toContain('price_original_cents')
  })

  it('verbindet Serien über prev_photo_id', () => {
    const db = version4()
    migrate(db, { backupDir: tempDir() })
    expect(db.prepare('SELECT id, prev_photo_id FROM photos ORDER BY id').all()).toEqual([
      { id: 1, prev_photo_id: null },
      { id: 2, prev_photo_id: 1 },
      { id: 3, prev_photo_id: 2 },
      { id: 4, prev_photo_id: null },
    ])
  })

  it('entscheidet das Datum neu; ein abweichendes Datum hat der Nutzer gesetzt', () => {
    const db = version4()
    migrate(db, { backupDir: tempDir() })
    const rows = db.prepare('SELECT id, date, date_source, date_issue, date_candidates FROM receipts ORDER BY id').all()
    expect(rows).toEqual([
      // einstelliger Tag: drei Lesarten bis zum Upload-Tag
      { id: 1, date: '2026-09-04', date_source: 'printed', date_issue: 'uncertain', date_candidates: '["2026-09-04","2026-09-14","2026-09-24"]' },
      // gelesen 21.11., gespeichert 20.11. → vom Nutzer
      { id: 2, date: '2026-11-20', date_source: 'user', date_issue: null, date_candidates: null },
      // ohne Datum: Upload-Tag in Berliner Zeit (23:30 UTC = 29.11.)
      { id: 3, date: '2026-11-29', date_source: 'upload', date_issue: 'missing', date_candidates: null },
      { id: 4, date: '2026-09-04', date_source: 'printed', date_issue: 'uncertain', date_candidates: '["2026-09-04","2026-09-14","2026-09-24"]' },
    ])
  })

  it('schreibt Währungen als ISO-Code und sucht Duplikate im Bestand', () => {
    const db = version4()
    migrate(db, { backupDir: tempDir() })
    expect(db.prepare('SELECT id, currency FROM receipts ORDER BY id').all()).toEqual([
      { id: 1, currency: 'EUR' },
      { id: 2, currency: 'EUR' },
      { id: 3, currency: null },
      { id: 4, currency: 'CZK' },
    ])
    // gleiche Bon-Nummer und Summe: sicher doppelt; nichts wird gelöscht
    expect(db.prepare('SELECT id, duplicate_of, duplicate_match FROM receipts WHERE duplicate_of IS NOT NULL').all()).toEqual([
      { id: 4, duplicate_of: 1, duplicate_match: 'sure' },
    ])
    expect((db.prepare('SELECT count(*) AS n FROM receipts').get() as { n: number }).n).toBe(4)
  })
})

describe('Schritt 6: Ausgeschlossene Positionen und Bons', () => {
  /** Datenbank auf Stand 5 mit erfundenen Daten: ein Bon mit Artikel und Rabatt, eine gemerkte Regel. */
  function version5(): Database {
    const db = legacyDatabase()
    migrate(db, { backupDir: tempDir(), steps: migrations.filter((m) => m.version <= 5) })
    db.exec(`
INSERT INTO items (id, receipt_id, photo_id, line_no, raw_text, rule_key, name, price_cents, kind, parent_id, link_scope) VALUES
  (30, 1, 1, 2, 'Rabatt', 'RABATT', 'Rabatt', -20, 'discount', 1, 'item');
`)
    return db
  }

  it('legt „Ausgeschlossen“ im eigenen Bereich an und lässt IDs, Bereiche und Regeln der anderen unverändert', () => {
    const db = version5()
    const before = db.prepare('SELECT id, key, area FROM categories ORDER BY id').all()
    const rules = db.prepare('SELECT rule_key, category_id FROM rules').all()
    const items = db.prepare('SELECT id, category_id, kind, parent_id FROM items ORDER BY id').all()
    const result = migrate(db, { backupDir: tempDir() })
    expect(result).toMatchObject({ from: 5, to: migrations.at(-1)!.version })
    expect(result.backup).not.toBeNull()
    const after = db.prepare('SELECT id, key, area FROM categories ORDER BY id').all() as Array<{ id: number; key: string; area: string }>
    expect(after.slice(0, before.length)).toEqual(before as typeof after)
    // Schritt 6 legt „Ausgeschlossen“ an, Schritt 17 dahinter die zwei neuen Kategorien.
    expect(after.slice(before.length)).toEqual([
      { id: before.length + 1, key: 'ausgeschlossen', area: 'excluded' },
      { id: before.length + 2, key: 'essen-auswaerts', area: 'other' },
      { id: before.length + 3, key: 'hausstand', area: 'other' },
    ])
    expect(db.prepare("SELECT name, sort FROM categories WHERE key = 'ausgeschlossen'").get()).toEqual({
      name: 'Ausgeschlossen',
      sort: CATEGORIES_V4.length - 1,
    })
    // Spalte ersetzt, ohne Zeilen zu löschen: Regeln (ON DELETE CASCADE) und Kategorien der Positionen bleiben.
    expect(db.prepare('SELECT rule_key, category_id FROM rules').all()).toEqual(rules)
    expect(db.prepare('SELECT id, category_id, kind, parent_id FROM items ORDER BY id').all()).toEqual(items)
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    expect(db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' })
  })

  it('ergänzt den Schalter am Bon und die Kategorie vor dem Ausschließen', () => {
    const db = version5()
    migrate(db, { backupDir: tempDir() })
    expect(columns(db, 'receipts')).toContain('excluded')
    expect(columns(db, 'items')).toEqual(expect.arrayContaining(['category_before_exclusion', 'source_before_exclusion']))
    expect(db.prepare('SELECT id, excluded FROM receipts').all()).toEqual([{ id: 1, excluded: 0 }])
    expect(() => db.exec('UPDATE receipts SET excluded = 2')).toThrow()
    expect(() => db.exec("UPDATE categories SET area = 'privat' WHERE id = 1")).toThrow()
  })

  it('nimmt „Ausgeschlossen“ nie als Regel an', () => {
    const db = version5()
    migrate(db, { backupDir: tempDir() })
    const excluded = (db.prepare("SELECT id FROM categories WHERE key = 'ausgeschlossen'").get() as { id: number }).id
    expect(() => db.prepare('INSERT INTO rules (rule_key, category_id) VALUES (?, ?)').run('ZIGARETTEN TESTMARKE', excluded)).toThrow(
      'Ausgeschlossen wird nie gemerkt',
    )
    expect(() => db.prepare('UPDATE rules SET category_id = ? WHERE rule_key = ?').run(excluded, 'TESTBROT')).toThrow(
      'Ausgeschlossen wird nie gemerkt',
    )
    expect(db.prepare('SELECT category_id FROM rules WHERE rule_key = ?').get('TESTBROT')).toEqual({ category_id: 4 })
  })

  it('läuft auch auf einer neuen, leeren Datenbank', () => {
    const db = new Database(':memory:', { strict: true })
    migrate(db)
    expect(db.prepare("SELECT area FROM categories WHERE key = 'ausgeschlossen'").get()).toEqual({ area: 'excluded' })
  })
})

describe('Schritt API-Kosten', () => {
  // Per Name gesucht: Beim Zusammenführen mit anderen Schritten kann sich die Nummer ändern.
  const step = migrations.find((m) => m.name === 'API-Kosten')!

  /** Datenbank auf dem Stand direkt davor, mit erfundenen Daten. */
  function before(): Database {
    const db = legacyDatabase()
    migrate(db, { backupDir: tempDir(), steps: migrations.filter((m) => m.version < step.version) })
    return db
  }

  it('legt nur die Tabelle ai_usage an und lässt den Bestand unverändert', () => {
    const db = before()
    const snapshot = (d: Database) => ['receipts', 'photos', 'items', 'rules', 'categories'].map((t) => d.prepare(`SELECT * FROM ${t} ORDER BY 1`).all())
    const old = snapshot(db)
    // nur bis zu diesem Schritt: spätere Schritte ergänzen Spalten an items und rules
    migrate(db, { backupDir: tempDir(), steps: migrations.filter((m) => m.version <= step.version) })
    expect(userVersion(db)).toBe(step.version)
    expect(columns(db, 'ai_usage')).toEqual([
      'id',
      'created_at',
      'kind',
      'model',
      'photo_id',
      'receipt_id',
      'input_tokens',
      'cache_read_tokens',
      'cache_write_tokens',
      'output_tokens',
      'reasoning_tokens',
      'cost_micro_usd',
      'failed',
    ])
    expect(db.prepare('SELECT count(*) AS n FROM ai_usage').get()).toEqual({ n: 0 })
    expect(snapshot(db)).toEqual(old)
  })

  it('lässt nur bekannte Arten zu und behält Zeilen, wenn Foto oder Bon gelöscht werden', () => {
    const db = before()
    migrate(db, { backupDir: tempDir() })
    db.exec('PRAGMA foreign_keys = ON')
    expect(() => db.exec("INSERT INTO ai_usage (kind, model) VALUES ('sonstwas', 'x')")).toThrow()
    db.exec("INSERT INTO ai_usage (kind, model, photo_id, cost_micro_usd) VALUES ('read', 'gpt-6.1-terra', 1, 7500)")
    db.exec("INSERT INTO ai_usage (kind, model, receipt_id, cost_micro_usd) VALUES ('classify', 'gpt-6-luna', 1, 210)")
    db.exec('DELETE FROM receipts WHERE id = 1')
    db.exec('DELETE FROM photos WHERE id = 1')
    expect(db.prepare('SELECT photo_id, receipt_id, cost_micro_usd FROM ai_usage ORDER BY id').all()).toEqual([
      { photo_id: null, receipt_id: null, cost_micro_usd: 7500 },
      { photo_id: null, receipt_id: null, cost_micro_usd: 210 },
    ])
  })
})

describe('Schritt Gesundheit und Produktart', () => {
  const step = migrations.find((m) => m.name === 'Gesundheit und Produktart')!

  function before(): Database {
    const db = legacyDatabase()
    migrate(db, { backupDir: tempDir(), steps: migrations.filter((m) => m.version < step.version) })
    return db
  }

  it('ergänzt Gesundheit, Herkunft und Produktart; der Bestand bleibt „noch nicht eingestuft“', () => {
    const db = before()
    const items = db.prepare('SELECT id, category_id, category_source FROM items ORDER BY id').all()
    migrate(db, { backupDir: tempDir() })
    expect(columns(db, 'items')).toEqual(expect.arrayContaining(['health', 'health_source', 'product_type']))
    expect(db.prepare('SELECT id, category_id, category_source FROM items ORDER BY id').all()).toEqual(items)
    expect(db.prepare('SELECT DISTINCT health, health_source, product_type FROM items').all()).toEqual([
      { health: null, health_source: null, product_type: null },
    ])
    expect(() => db.exec("UPDATE items SET health = 'unrated'")).toThrow()
    expect(() => db.exec("UPDATE items SET health_source = 'sonstwas'")).toThrow()
    db.exec("UPDATE items SET health = 'ignored', health_source = 'user', product_type = 'Brot' WHERE id = 1")
  })

  it('behält die Regeln, erlaubt Regeln nur für die Gesundheit und lehnt „Ausgeschlossen“ weiter ab', () => {
    const db = before()
    const rules = db.prepare('SELECT rule_key, category_id FROM rules').all()
    migrate(db, { backupDir: tempDir() })
    db.exec('PRAGMA foreign_keys = ON')
    expect(columns(db, 'rules')).toEqual(['rule_key', 'category_id', 'health', 'product_type'])
    expect(db.prepare('SELECT rule_key, category_id, health, product_type FROM rules').all()).toEqual(
      (rules as Array<{ rule_key: string; category_id: number }>).map((r) => ({ ...r, health: null, product_type: null })),
    )
    db.exec("INSERT INTO rules (rule_key, health, product_type) VALUES ('TESTCHIPS', 'not_preferred', 'Chips')")
    expect(() => db.exec("INSERT INTO rules (rule_key, health) VALUES ('X', 'gesund')")).toThrow()
    const excluded = (db.prepare("SELECT id FROM categories WHERE key = 'ausgeschlossen'").get() as { id: number }).id
    expect(() => db.prepare('INSERT INTO rules (rule_key, category_id) VALUES (?, ?)').run('ZIGARETTEN', excluded)).toThrow('Ausgeschlossen wird nie gemerkt')
    expect(() => db.prepare('UPDATE rules SET category_id = ? WHERE rule_key = ?').run(excluded, 'TESTCHIPS')).toThrow('Ausgeschlossen wird nie gemerkt')
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    expect(db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' })
  })
})

describe('Schritt Teile langer Bons zusammensetzen', () => {
  const step = migrations.find((m) => m.name === 'Teile langer Bons zusammensetzen')!

  type L = { kind: LineKind; rawText: string; price: number }
  const item = (rawText: string, price: number): L => ({ kind: 'item', rawText, price })
  /** Lesung nach Schema v3 (nur die Felder, die der Schritt braucht). */
  const read = (lines: L[], head: { hasHeader: boolean; total: number | null; merchant?: string | null }) =>
    JSON.stringify({
      isReceipt: true,
      hasHeader: head.hasHeader,
      hasTotal: head.total !== null,
      total: head.total,
      merchant: head.merchant ?? 'Testmarkt',
      lines: lines.map((l) => ({ ...l, belongsTo: null, appliesToReceipt: false, textStatus: 'ok', priceStatus: 'ok' })),
    }).replaceAll("'", "''")

  /**
   * Erfundener Bestand auf Stand 10: Bon 1 = oberer Teil (Kopf, keine Summe), Bon 2 = unterer Teil (kein Kopf,
   * Summe; die ersten 2 Zeilen wiederholen das Ende von Bon 1, dazu Pfand auf einen Kasten, früher als
   * Rückgabe −2,25 gespeichert), Bon 3 = von Hand zusammengeführt aus zwei Fotos, Bon 4 = fremder Bon ohne Kopf.
   */
  function before(): Database {
    const db = new Database(':memory:', { strict: true })
    migrate(db, { steps: migrations.filter((m) => m.version < step.version) })
    const top = [item('TESTBROT HELL', 2.29), item('TESTKAESE ALT', 3.49), item('TESTMILCH 1L', 1.15)]
    const bottom: L[] = [item('TESTKAESE ALT', 3.49), item('TESTMILCH 1L', 1.15), item('TESTBIER KASTEN', 12.99), { kind: 'deposit', rawText: 'Leergut 2,25 EUR EW', price: 2.25 }]
    db.exec(`
INSERT INTO receipts (id, merchant, printed_total_cents) VALUES (1, 'Testmarkt', NULL), (2, 'Testmarkt', 2217), (3, 'Testladen', 600), (4, 'Anderer Laden', 100);
INSERT INTO photos (id, batch_id, seq, file, status, receipt_id, position, extraction, prev_photo_id) VALUES
  (1, 'b1', 0, 'a.jpg', 'done', 2, 0, '${read(bottom, { hasHeader: false, total: 22.17 })}', NULL),
  (2, 'b1', 1, 'b.jpg', 'done', 1, 0, '${read(top, { hasHeader: true, total: null })}', 1),
  (3, 'b2', 0, 'c.jpg', 'done', 3, 0, '${read([item('TESTAPFEL', 2), item('TESTBIRNE', 1)], { hasHeader: true, total: null, merchant: 'Testladen' })}', NULL),
  (4, 'b3', 0, 'd.jpg', 'done', 3, 1, '${read([item('TESTBIRNE', 1), item('TESTPFLAUME', 3)], { hasHeader: false, total: 6, merchant: null })}', NULL),
  (5, 'b4', 0, 'e.jpg', 'done', 4, 0, '${read([item('TESTMILCH 1L', 1.15), item('TESTSAFT', -0.15)], { hasHeader: false, total: 1, merchant: 'Anderer Laden' })}', NULL);
INSERT INTO items (receipt_id, photo_id, line_no, raw_text, rule_key, name, price_cents, kind, overlap) VALUES
  (1, 2, 0, 'TESTBROT HELL', 'TESTBROT HELL', 'Testbrot', 229, 'item', 0),
  (1, 2, 1, 'TESTKAESE ALT', 'TESTKAESE ALT', 'Testkäse', 349, 'item', 0),
  (1, 2, 2, 'TESTMILCH 1L', 'TESTMILCH 1L', 'Testmilch', 115, 'item', 0),
  (2, 1, 0, 'TESTKAESE ALT', 'TESTKAESE ALT', 'Testkäse', 349, 'item', 0),
  (2, 1, 1, 'TESTMILCH 1L', 'TESTMILCH 1L', 'Testmilch', 115, 'item', 0),
  (2, 1, 2, 'TESTBIER KASTEN', 'TESTBIER KASTEN', 'Testbier', 1299, 'item', 0),
  (2, 1, 3, 'Leergut 2,25 EUR EW', 'LEERGUT 2 25 EUR EW', 'Leergut', -225, 'deposit_return', 0),
  (3, 3, 0, 'TESTAPFEL', 'TESTAPFEL', 'Testapfel', 200, 'item', 0),
  (3, 3, 1, 'TESTBIRNE', 'TESTBIRNE', 'Testbirne', 100, 'item', 0),
  (3, 4, 0, 'TESTBIRNE', 'TESTBIRNE', 'Testbirne', 100, 'item', 1),
  (3, 4, 1, 'TESTPFLAUME', 'TESTPFLAUME', 'Testpflaume', 300, 'item', 0),
  (4, 5, 0, 'TESTMILCH 1L', 'TESTMILCH 1L', 'Testmilch', 115, 'item', 0),
  (4, 5, 1, 'TESTSAFT', 'TESTSAFT', 'Testsaft', -15, 'discount', 0);
`)
    return db
  }

  it('legt die Tabelle an, korrigiert das Kasten-Pfand und legt passende Teile nur als Vorschlag an', () => {
    const db = before()
    const receipts = db.prepare('SELECT id FROM receipts ORDER BY id').all()
    migrate(db, { backupDir: tempDir() })
    db.exec('PRAGMA foreign_keys = ON')
    expect(columns(db, 'part_links')).toEqual([
      'id',
      'upper_photo_id',
      'lower_photo_id',
      'status',
      'strength',
      'pairs',
      'reasons',
      'score',
      'upper_dropped_line',
      'created_at',
      'decided_at',
    ])
    // Pfand bleibt Pfand: +2,25 statt −2,25, die Summe des unteren Teils stimmt jetzt mit dem oberen zusammen.
    expect(db.prepare("SELECT kind, price_cents FROM items WHERE raw_text LIKE 'Leergut%'").get()).toEqual({ kind: 'deposit', price_cents: 225 })
    // nichts zusammengeführt, nichts gelöscht
    expect(db.prepare('SELECT id FROM receipts ORDER BY id').all()).toEqual(receipts)
    expect(db.prepare('SELECT receipt_id FROM photos ORDER BY id').all()).toEqual([{ receipt_id: 2 }, { receipt_id: 1 }, { receipt_id: 3 }, { receipt_id: 3 }, { receipt_id: 4 }])
    expect(db.prepare('SELECT count(*) AS n FROM items WHERE overlap = 1').get()).toEqual({ n: 1 })
    const links = db.prepare('SELECT upper_photo_id AS upper, lower_photo_id AS lower, status, strength, pairs, reasons FROM part_links ORDER BY id').all() as Array<{
      upper: number
      lower: number
      status: string
      strength: string
      pairs: string
      reasons: string
    }>
    // von Hand zusammengeführt: festgehalten als vom Nutzer; der obere Teil passt nur zum unteren Teil, nicht zum fremden Bon
    expect(links.map((l) => [l.upper, l.lower, l.status, l.strength])).toEqual([
      [3, 4, 'confirmed', 'weak'],
      [2, 1, 'suggested', 'sure'],
    ])
    expect((JSON.parse(links[1]!.pairs) as Array<{ upper: { lineNo: number }; lower: { lineNo: number }; exact: boolean }>).map((p) => [p.upper.lineNo, p.lower.lineNo, p.exact])).toEqual([
      [1, 0, true],
      [2, 1, true],
    ])
    expect(JSON.parse(links[1]!.reasons)).toEqual(['header_top', 'total_bottom', 'same_merchant', 'same_upload'])
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    expect(db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' })
  })

  it('läuft auch auf einer neuen, leeren Datenbank; Verbindungen verschwinden mit ihrem Foto', () => {
    const db = openDatabase(':memory:')
    expect(db.prepare('SELECT count(*) AS n FROM part_links').get()).toEqual({ n: 0 })
    const migrated = before()
    migrate(migrated, { backupDir: tempDir() })
    migrated.exec('PRAGMA foreign_keys = ON')
    migrated.exec('DELETE FROM photos WHERE id = 1')
    expect(migrated.prepare('SELECT upper_photo_id AS upper, lower_photo_id AS lower FROM part_links').all()).toEqual([{ upper: 3, lower: 4 }])
    expect(() => migrated.exec("INSERT INTO part_links (upper_photo_id, lower_photo_id, status) VALUES (3, 5, 'vielleicht')")).toThrow()
    expect(() => migrated.exec("INSERT INTO part_links (upper_photo_id, lower_photo_id, status) VALUES (3, 3, 'auto')")).toThrow()
  })
})

describe('Schritt Zeile auf dem Foto markieren', () => {
  const step = migrations.find((m) => m.name === 'Zeile auf dem Foto markieren')!

  function before(): Database {
    const db = legacyDatabase()
    migrate(db, { backupDir: tempDir(), steps: migrations.filter((m) => m.version < step.version) })
    db.exec(`
INSERT INTO ai_usage (id, created_at, kind, model, photo_id, receipt_id, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, reasoning_tokens, cost_micro_usd, failed) VALUES
  (3, '2026-01-15 10:00:00', 'read', 'gpt-6.1-terra', 1, NULL, 3000, 0, 0, 900, 400, 7500, 0),
  (7, '2026-01-15 10:01:00', 'decide', 'gpt-6-luna', NULL, 1, NULL, NULL, NULL, NULL, NULL, NULL, 1);`)
    return db
  }

  it('behält alle API-Kosten mit ihrer ID und erlaubt die neue Art', () => {
    const db = before()
    const old = db.prepare('SELECT * FROM ai_usage ORDER BY id').all()
    migrate(db, { backupDir: tempDir() })
    db.exec('PRAGMA foreign_keys = ON')
    expect(db.prepare('SELECT * FROM ai_usage ORDER BY id').all()).toEqual(old)
    db.exec("INSERT INTO ai_usage (kind, model, photo_id, cost_micro_usd) VALUES ('locate', 'gpt-6.1-terra', 1, 8000)")
    expect(() => db.exec("INSERT INTO ai_usage (kind, model) VALUES ('sonstwas', 'x')")).toThrow()
    // Indizes und Fremdschlüssel (SET NULL) gibt es auch an der neuen Tabelle.
    const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'ai_usage' AND name LIKE 'ai_usage%' ORDER BY name").all()
    expect(indexes).toEqual([{ name: 'ai_usage_photo' }, { name: 'ai_usage_receipt' }])
    db.exec('DELETE FROM photos WHERE id = 1')
    expect(db.prepare('SELECT count(*) AS n FROM ai_usage WHERE photo_id IS NULL').get()).toEqual({ n: 3 })
    expect(db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' })
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  })

  it('sucht für vorhandene Fotos nichts', () => {
    const db = before()
    migrate(db, { backupDir: tempDir() })
    expect(db.prepare('SELECT line_positions, locate_status FROM photos').all()).toEqual([{ line_positions: null, locate_status: null }])
    expect(() => db.exec("UPDATE photos SET locate_status = 'vielleicht'")).toThrow()
  })
})

describe('Schritt Nachlesen nachholen', () => {
  const step = migrations.find((m) => m.name === 'Nachlesen nachholen')!

  it('ergänzt den Zustand am Foto; vorhandene Fotos haben nie gewartet', () => {
    const db = legacyDatabase()
    migrate(db, { backupDir: tempDir(), steps: migrations.filter((m) => m.version < step.version) })
    const before = db.prepare('SELECT * FROM photos ORDER BY id').all() as Array<Record<string, unknown>>
    migrate(db, { backupDir: tempDir(), steps: migrations.filter((m) => m.version <= step.version) })
    expect(userVersion(db)).toBe(step.version)
    const after = db.prepare('SELECT * FROM photos ORDER BY id').all() as Array<Record<string, unknown>>
    expect(after).toEqual(before.map((p) => ({ ...p, catch_up: null, catch_up_line: null })))
    for (const state of ['waiting', 'queued', 'settled', 'skipped', 'done']) {
      db.prepare('UPDATE photos SET catch_up = ?, catch_up_line = 3').run(state)
    }
    expect(() => db.exec("UPDATE photos SET catch_up = 'vielleicht'")).toThrow()
    expect(db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' })
  })
})

describe('Schritt Ein Upload, drei Bilder', () => {
  const step = migrations.find((m) => m.name === 'Ein Upload, drei Bilder')!

  it('ergänzt Original und Vorschau am Foto; vorhandene Fotos haben beides nicht, sonst ändert sich nichts', () => {
    expect(step.version).toBe(15)
    const db = legacyDatabase()
    migrate(db, { backupDir: tempDir(), steps: migrations.filter((m) => m.version < step.version) })
    const before = db.prepare('SELECT * FROM photos ORDER BY id').all() as Array<Record<string, unknown>>
    expect(before.length).toBeGreaterThan(0)
    migrate(db, { backupDir: tempDir(), steps: migrations.filter((m) => m.version <= step.version) })
    expect(userVersion(db)).toBe(step.version)
    const after = db.prepare('SELECT * FROM photos ORDER BY id').all() as Array<Record<string, unknown>>
    expect(after).toEqual(before.map((p) => ({ ...p, original_file: null, preview_file: null })))
    db.prepare("UPDATE photos SET original_file = 'a.jpg', preview_file = 'a.jpg'").run()
    expect(db.prepare('SELECT file, original_file, preview_file FROM photos ORDER BY id LIMIT 1').get()).toMatchObject({
      original_file: 'a.jpg',
      preview_file: 'a.jpg',
    })
    expect(db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' })
  })
})

describe('Schritt Einkauf ohne Bon von Hand eintragen', () => {
  const step = migrations.find((m) => m.name === 'Einkauf ohne Bon von Hand eintragen')!

  it('ergänzt die Herkunft am Bon; alle vorhandenen Bons stammen von Fotos, sonst ändert sich nichts', () => {
    expect(step.version).toBe(16)
    const db = legacyDatabase()
    migrate(db, { backupDir: tempDir(), steps: migrations.filter((m) => m.version < step.version) })
    const before = db.prepare('SELECT * FROM receipts ORDER BY id').all() as Array<Record<string, unknown>>
    const items = db.prepare('SELECT * FROM items ORDER BY id').all()
    expect(before.length).toBeGreaterThan(0)
    migrate(db, { backupDir: tempDir(), steps: migrations.filter((m) => m.version <= step.version) })
    expect(userVersion(db)).toBe(step.version)
    expect(db.prepare('SELECT * FROM receipts ORDER BY id').all()).toEqual(before.map((r) => ({ ...r, origin: 'photo' })))
    expect(db.prepare('SELECT * FROM items ORDER BY id').all()).toEqual(items)
    db.prepare("INSERT INTO receipts (merchant, date, date_source, origin) VALUES ('Bäckerei Korn', '2026-11-20', 'user', 'manual')").run()
    expect(() => db.exec("UPDATE receipts SET origin = 'geraten'")).toThrow()
    expect(db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' })
  })

  it('ältere Schritte prüfen Duplikate, bevor es die Spalte gibt', () => {
    // Die Schritte 5, 8 und 11 rufen checks.ts auf (`refreshDuplicate`, `recheckAllDuplicates`) – auf einer alten
    // Datenbank, also ohne `origin`. Der ganze Weg von ganz vorn muss durchlaufen.
    const db = legacyDatabase()
    migrate(db, { backupDir: tempDir() })
    expect(userVersion(db)).toBe(latest)
    expect(columns(db, 'receipts')).toContain('origin')
  })
})

describe('Schritt Kategorien Essen auswärts und Hausstand', () => {
  const step = migrations.find((m) => m.name === 'Kategorien Essen auswärts und Hausstand')!

  it('legt beide unter „Weitere Ausgaben“ an; IDs, Positionen und Regeln bleiben, „Sonstiges“ und „Ausgeschlossen“ stehen weiter am Ende', () => {
    expect(step.version).toBe(17)
    const db = legacyDatabase()
    migrate(db, { backupDir: tempDir(), steps: migrations.filter((m) => m.version < step.version) })
    const before = db.prepare('SELECT id, key, name, area FROM categories ORDER BY id').all() as Array<{ id: number; key: string; name: string; area: string }>
    const items = db.prepare('SELECT * FROM items ORDER BY id').all()
    const rules = db.prepare('SELECT * FROM rules ORDER BY rule_key').all()
    migrate(db, { backupDir: tempDir(), steps: migrations.filter((m) => m.version <= step.version) })
    expect(userVersion(db)).toBe(step.version)
    const after = db.prepare('SELECT id, key, name, area FROM categories ORDER BY id').all() as typeof before
    expect(after.slice(0, before.length)).toEqual(before)
    expect(after.slice(before.length)).toEqual([
      { id: before.length + 1, key: 'essen-auswaerts', name: 'Essen auswärts', area: 'other' },
      { id: before.length + 2, key: 'hausstand', name: 'Hausstand', area: 'other' },
    ])
    expect(db.prepare('SELECT * FROM items ORDER BY id').all()).toEqual(items)
    expect(db.prepare('SELECT * FROM rules ORDER BY rule_key').all()).toEqual(rules)
    const order = (db.prepare('SELECT key FROM categories ORDER BY sort').all() as Array<{ key: string }>).map((c) => c.key)
    expect(order).toEqual(CATEGORIES_V4.map((c) => c.key))
    expect(order.slice(-2)).toEqual(['sonstiges', 'ausgeschlossen'])
    expect(order.slice(order.indexOf('essen-auswaerts'), order.indexOf('hausstand') + 1)).toEqual(['essen-auswaerts', 'haushalt-drogerie', 'hausstand'])
    // „Sonstiges“ behält alles außer dem Hinweis (Haushaltsgeräte gehören jetzt zum Hausstand).
    expect((db.prepare("SELECT hint FROM categories WHERE key = 'sonstiges'").get() as { hint: string }).hint).not.toContain('Elektrogeräte')
    expect(CATEGORIES_V4.length).toBe(CATEGORIES_V3.length + 2)
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  })

  it('lässt sich wiederholen und nimmt beide als Regel und als Kategorie einer Position an', () => {
    const db = openDatabase(':memory:')
    step.up(db)
    expect(db.prepare('SELECT count(*) AS n FROM categories').get()).toEqual({ n: CATEGORIES_V4.length })
    const id = (key: string) => (db.prepare('SELECT id FROM categories WHERE key = ?').get(key) as { id: number }).id
    db.prepare("INSERT INTO rules (rule_key, category_id) VALUES ('DOENER', ?), ('TEPPICH', ?)").run(id('essen-auswaerts'), id('hausstand'))
    expect(db.prepare('SELECT count(*) AS n FROM rules').get()).toEqual({ n: 2 })
  })
})

describe('Schritt Regelschlüssel ohne unsichtbare Zeichen', () => {
  const step = migrations.find((m) => m.name === 'Regelschlüssel ohne unsichtbare Zeichen')!
  // Derselbe gedruckte Text, dreimal gelesen; die alten Schlüssel sind verschieden.
  const PLAIN = 'Mustersaft 0,5L'
  const SHY = 'Muster\u00ADsaft 0,5L'
  const ZERO_WIDTH = 'Mus\u200Btersaft 0,5L'
  const KEY = 'MUSTERSAFT 0 5L'

  type Rule = { rule_key: string; category_id: number | null; health: Health | null; product_type: string | null }

  /** Stand davor: ein Bon mit zwei Artikeln und der Regel TESTBROT → Kategorie 4. */
  function before(): Database {
    const db = legacyDatabase()
    migrate(db, { backupDir: tempDir(), steps: migrations.filter((m) => m.version < step.version) })
    db.exec('PRAGMA foreign_keys = ON')
    return db
  }

  /** Position mit dem Schlüssel, den die App bis dahin gespeichert hat. */
  function addItem(db: Database, rawText: string, kind: LineKind = 'item'): string {
    const key = ruleKeyV4(rawText)
    db.prepare(
      `INSERT INTO items (receipt_id, photo_id, line_no, raw_text, rule_key, name, price_cents, kind)
       VALUES (1, 1, (SELECT count(*) FROM items), ?, ?, 'Testartikel', 100, ?)`,
    ).run(rawText, key, kind)
    return key
  }

  /** Artikel und dazu die Regel, die der Nutzer für ihn gemerkt hat. */
  function remember(db: Database, rawText: string, category: number | null, health: Health | null, productType: string | null): void {
    db.prepare('INSERT INTO rules (rule_key, category_id, health, product_type) VALUES (?, ?, ?, ?)').run(addItem(db, rawText), category, health, productType)
  }

  const allRules = (db: Database) => db.prepare('SELECT rule_key, category_id, health, product_type FROM rules ORDER BY rule_key').all() as Rule[]
  /** Regeln nach dem Schritt, ohne die immer gleiche Regel TESTBROT. */
  function rulesAfter(db: Database): Rule[] {
    migrate(db, { backupDir: tempDir(), steps: migrations.filter((m) => m.version <= step.version) })
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    expect(db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' })
    const rules = allRules(db)
    expect(rules).toContainEqual({ rule_key: 'TESTBROT', category_id: 4, health: null, product_type: null })
    return rules.filter((r) => r.rule_key !== 'TESTBROT')
  }

  /** Alle Tabellen mit allen Spalten (und rowid), um Unterschiede zu finden. */
  function dump(db: Database): Record<string, unknown[]> {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>
    return Object.fromEntries(tables.map((t) => [t.name, db.prepare(`SELECT rowid AS _rowid, * FROM ${t.name} ORDER BY rowid`).all()]))
  }

  it('die Testtexte sehen gleich aus und hatten verschiedene Schlüssel', () => {
    expect([PLAIN, SHY, ZERO_WIDTH].map(ruleKeyV4)).toEqual([KEY, 'MUSTER SAFT 0 5L', 'MUS TERSAFT 0 5L'])
    expect(new Set([PLAIN, SHY, ZERO_WIDTH].map(displayText))).toEqual(new Set([PLAIN]))
  })

  it('führt Regeln ohne Widerspruch zusammen; fehlt ein Wert, gilt der andere', () => {
    const same = before()
    remember(same, PLAIN, 6, 'preferred', 'Saft')
    remember(same, SHY, 6, 'preferred', 'Saft')
    expect(rulesAfter(same)).toEqual([{ rule_key: KEY, category_id: 6, health: 'preferred', product_type: 'Saft' }])

    const oneSided = before()
    remember(oneSided, PLAIN, null, 'ignored', null)
    remember(oneSided, SHY, 6, null, 'Saft')
    expect(rulesAfter(oneSided)).toEqual([{ rule_key: KEY, category_id: 6, health: 'ignored', product_type: 'Saft' }])
  })

  it('leert bei einem Widerspruch nur diesen Wert, egal welche Regel älter ist', () => {
    const values = { category_id: 6, health: 'preferred', product_type: 'Saft' } as const
    const conflicts = [{ category_id: 9 }, { health: 'not_preferred' }, { product_type: 'Schorle' }] as const
    for (const conflict of conflicts) {
      const other = { ...values, ...conflict }
      const expected = { rule_key: KEY, ...values, ...Object.fromEntries(Object.keys(conflict).map((c) => [c, null])) }
      for (const [first, second] of [[PLAIN, SHY], [SHY, PLAIN]] as const) {
        const db = before()
        remember(db, first, values.category_id, values.health, values.product_type)
        remember(db, second, other.category_id, other.health, other.product_type)
        expect(rulesAfter(db)).toEqual([expected] as Rule[])
      }
    }
  })

  it('lässt eine Regel ohne verbleibenden Wert wegfallen', () => {
    const db = before()
    remember(db, PLAIN, null, 'preferred', null)
    remember(db, SHY, null, 'not_preferred', null)
    expect(rulesAfter(db)).toEqual([])
  })

  it('entscheidet bei drei Regeln je Spalte über alle drei', () => {
    const db = before()
    remember(db, PLAIN, 6, 'preferred', null)
    remember(db, SHY, null, 'not_preferred', 'Saft')
    remember(db, ZERO_WIDTH, 6, 'preferred', null)
    // Zwei gegen eins ist trotzdem ein Widerspruch.
    expect(rulesAfter(db)).toEqual([{ rule_key: KEY, category_id: 6, health: null, product_type: 'Saft' }])
  })

  it('zieht eine einzelne Regel mit um und behält Regeln ohne Artikel', () => {
    const db = before()
    remember(db, SHY, 6, 'preferred', 'Saft')
    db.exec(`INSERT INTO rules (rule_key, category_id) VALUES ('REGEL OHNE ARTIKEL', 3)`)
    // Eine Rabattzeile sagt nichts über eine Regel: Regeln gelten nur für Artikel.
    const discount = addItem(db, SHY.replace('Muster', 'Coupon'), 'discount')
    db.prepare('INSERT INTO rules (rule_key, category_id) VALUES (?, 3)').run(discount)
    expect(rulesAfter(db)).toEqual([
      { rule_key: 'COUPON SAFT 0 5L', category_id: 3, health: null, product_type: null },
      { rule_key: KEY, category_id: 6, health: 'preferred', product_type: 'Saft' },
      { rule_key: 'REGEL OHNE ARTIKEL', category_id: 3, health: null, product_type: null },
    ])
    expect(db.prepare("SELECT rule_key FROM items WHERE kind = 'discount'").get()).toEqual({ rule_key: 'COUPONSAFT 0 5L' })
  })

  it('behält eine Regel für beide Texte, wenn sie bisher für beide galt', () => {
    const db = before()
    // „Muster saft“ ist wirklich mit Leerzeichen gedruckt und hatte denselben Schlüssel wie SHY.
    remember(db, 'Muster saft 0,5L', 6, 'preferred', 'Saft')
    addItem(db, SHY)
    remember(db, PLAIN, 6, 'not_preferred', null)
    expect(rulesAfter(db)).toEqual([
      { rule_key: 'MUSTER SAFT 0 5L', category_id: 6, health: 'preferred', product_type: 'Saft' },
      { rule_key: KEY, category_id: 6, health: null, product_type: 'Saft' },
    ])
  })

  it('ändert an Positionen nur den Schlüssel und sonst nichts', () => {
    const db = before()
    remember(db, PLAIN, 6, 'preferred', 'Saft')
    remember(db, SHY, 6, 'not_preferred', 'Saft')
    db.prepare("UPDATE items SET category_id = 6, category_source = 'user', health = 'not_preferred', health_source = 'rule' WHERE raw_text = ?").run(SHY)
    db.prepare("UPDATE items SET suggested_health = 'ignored', health_confidence = 0.6, name = ? WHERE raw_text = ?").run(SHY, PLAIN)
    db.prepare('UPDATE photos SET extraction = ?').run(JSON.stringify({ lines: [{ rawText: SHY }] }))
    const old = dump(db)
    migrate(db, { backupDir: tempDir(), steps: migrations.filter((m) => m.version <= step.version) })
    const now = dump(db)

    const items = old.items as Array<{ raw_text: string; rule_key: string }>
    const changed = items.map((i) => (i.raw_text === SHY ? { ...i, rule_key: KEY } : i))
    expect(changed).not.toEqual(items)
    expect(now).toEqual({ ...old, items: changed, rules: expect.any(Array) })
    // Die andere Regel steht noch an derselben Stelle, wurde also nicht neu angelegt.
    expect(now.rules).toContainEqual(old.rules!.find((r) => (r as Rule).rule_key === 'TESTBROT'))
    expect(now.rules).toHaveLength(2)
  })

  it('lässt sich wiederholen, ohne noch etwas zu ändern', () => {
    const db = before()
    remember(db, PLAIN, 6, 'preferred', 'Saft')
    remember(db, SHY, 6, 'not_preferred', 'Saft')
    remember(db, 'Muster saft 1L', 6, 'preferred', 'Saft')
    addItem(db, SHY.replace('0,5L', '1L'))
    rulesAfter(db)
    const once = dump(db)
    db.exec(`PRAGMA user_version = ${step.version - 1}`)
    rulesAfter(db)
    expect(dump(db)).toEqual(once)
  })

  it('nimmt „Ausgeschlossen“ danach weiter nie als Regel an', () => {
    const db = before()
    const triggers = () => db.prepare("SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY name").all()
    const old = triggers()
    expect(old).toHaveLength(2)
    remember(db, SHY, null, 'preferred', null)
    rulesAfter(db)
    expect(triggers()).toEqual(old)
    const excluded = (db.prepare("SELECT id FROM categories WHERE key = 'ausgeschlossen'").get() as { id: number }).id
    expect(() => db.prepare('INSERT INTO rules (rule_key, category_id) VALUES (?, ?)').run('ZIGARETTEN', excluded)).toThrow('Ausgeschlossen wird nie gemerkt')
    expect(() => db.prepare('UPDATE rules SET category_id = ? WHERE rule_key = ?').run(excluded, KEY)).toThrow('Ausgeschlossen wird nie gemerkt')
  })

  it('läuft auf einer leeren Datenbank', () => {
    const db = new Database(':memory:', { strict: true })
    migrate(db, { steps: migrations.filter((m) => m.version <= step.version) })
    expect(userVersion(db)).toBe(step.version)
    expect(allRules(db)).toEqual([])
  })

  it('entscheidet auch bei einer sehr alten Datenbank erst hier, nicht schon in Schritt 4', () => {
    // Schritt 4 rechnet die Schlüssel auch neu, dort gilt bei einem Widerspruch aber die jüngste Regel.
    const db = legacyDatabase()
    migrate(db, { backupDir: tempDir(), steps: migrations.filter((m) => m.version <= 3) })
    for (const [text, category] of [[PLAIN, 6], [SHY, 9]] as const) {
      db.prepare('INSERT INTO rules (rule_key, category_id) VALUES (?, ?)').run(addItem(db, text), category)
    }
    migrate(db, { backupDir: tempDir(), steps: migrations.filter((m) => m.version <= 4) })
    expect(db.prepare('SELECT rule_key, category_id FROM rules ORDER BY rule_key').all()).toEqual([
      { rule_key: 'MUSTER SAFT 0 5L', category_id: 9 },
      { rule_key: KEY, category_id: 6 },
      { rule_key: 'TESTBROT', category_id: 4 },
    ])
    expect(rulesAfter(db)).toEqual([])
  })
})

describe('openDatabase', () => {
  it('öffnet eine Datei, migriert sie und sichert beim nächsten ausstehenden Schritt daneben', () => {
    const dir = tempDir()
    const file = path.join(dir, 'haushaltsbuch.sqlite')
    const db = openDatabase(file)
    expect(userVersion(db)).toBe(latest)
    expect(fs.existsSync(path.join(dir, 'backups'))).toBe(false)
    db.close()
  })

  it('funktioniert mit einer In-Memory-Datenbank', () => {
    const db = openDatabase(':memory:')
    expect(userVersion(db)).toBe(latest)
    expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 })
  })
})
