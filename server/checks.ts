// Datum und Duplikate eines Bons entscheiden und speichern (PLAN.md Abschnitte 4 und 5). Bekommt die
// Datenbank als Parameter, damit auch eine Migration es benutzen kann (wie relink.ts).
import type { Database } from 'bun:sqlite'
import type { DateIssue, DateSource, DateStatus, DuplicateMatch, ReadStatus } from '../shared/types.ts'
import {
  captureDay,
  duplicateExcluded,
  duplicateMatch,
  ranksBefore,
  resolveReceiptDate,
  type Capture,
  type DuplicateFacts,
  type Line,
} from './logic.ts'

/**
 * SQL-Bedingung für Bons, die in Summen zählen: keine Duplikate und Euro (oder schon umgerechnet).
 * `r` ist der Tabellenalias von `receipts`.
 */
export const COUNTED_SQL = (r: string) =>
  `(${r}.duplicate_of IS NULL AND (${r}.currency IS NULL OR ${r}.currency = 'EUR' OR ${r}.euro_cents IS NOT NULL))`

/** Datum, wie es die Lesungen der Fotos eines Bons nennen. */
export interface PrintedDate {
  /** wie gedruckt, fehlende Ziffern als "?" */
  dateText: string | null
  /** Lesart des Modells (YYYY-MM-DD) */
  date: string | null
  dateStatus: DateStatus | null
}

/** Aus den Lesungen (in Foto-Reihenfolge, auch im Format vor Schema v3): das erste genannte Datum. */
export function printedDateOf(extractions: Array<{ date?: string | null; dateText?: string | null; dateStatus?: DateStatus | null }>): PrintedDate {
  const dated = extractions.find((e) => e.date) ?? extractions.find((e) => e.dateText)
  const dateStatus = dated?.dateStatus ?? (extractions.some((e) => e.dateStatus) ? 'missing' : null)
  return { dateText: dated?.dateText ?? null, date: dated?.date ?? null, dateStatus }
}

/** Aufnahmetag des ersten Fotos eines Bons; null bei einem Bon ohne Fotos. */
export function captureOf(db: Database, receiptId: number, timeZone: string): Capture | null {
  const photo = db
    .prepare(
      `SELECT taken_at AS takenAt, client_modified_at AS clientModifiedAt, created_at AS uploadedAt
       FROM photos WHERE receipt_id = ? ORDER BY position, id LIMIT 1`,
    )
    .get(receiptId) as { takenAt: string | null; clientModifiedAt: string | null; uploadedAt: string } | null
  return photo ? captureDay(photo, timeZone) : null
}

/**
 * Entscheidet das Datum eines Bons neu (`resolveReceiptDate`) und speichert Datum, Quelle, Problem
 * und Lesarten. Ein vom Nutzer gesetztes Datum (date_source = user) bleibt unangetastet.
 */
export function refreshReceiptDate(db: Database, receiptId: number, printed: PrintedDate, timeZone: string): void {
  const row = db.prepare('SELECT date_source FROM receipts WHERE id = ?').get(receiptId) as { date_source: DateSource | null } | null
  if (!row || row.date_source === 'user') return
  const capture = captureOf(db, receiptId, timeZone)
  if (!capture) return
  const r = resolveReceiptDate({ dateText: printed.dateText, modelDate: printed.date, modelStatus: printed.dateStatus, capture })
  db.prepare('UPDATE receipts SET date = ?, date_source = ?, date_issue = ?, date_candidates = ? WHERE id = ?').run(
    r.date,
    r.source,
    r.issue,
    r.candidates.length > 0 ? JSON.stringify(r.candidates) : null,
    receiptId,
  )
}

// ---- Duplikate ------------------------------------------------------------------------------

interface FactsRow {
  id: number
  merchant: string | null
  date: string | null
  date_source: DateSource | null
  date_issue: DateIssue | null
  time: string | null
  /** gedruckte Summe in der Belegwährung (bei umgerechneten Bons die Originalsumme); null = nicht gelesen */
  total: number | null
  /** Summe der sichtbaren Zeilen in der Belegwährung */
  line_total: number | null
  receipt_number: string | null
  tse_number: string | null
  duplicate_of: number | null
  duplicate_dismissed: number
  /** manual = von Hand eingetragen, ohne Bon (PLAN.md Abschnitt 27) */
  origin: 'photo' | 'manual'
}

const WITH_ORIGIN = new WeakSet<Database>()

/**
 * Gibt es `receipts.origin` schon? Die Spalte kommt mit Schritt 16, und ältere Schritte der Migration rufen
 * diese Datei vorher auf. Gemerkt wird nur ein Ja – die Spalte kann im selben Lauf noch dazukommen.
 */
function hasOrigin(db: Database): boolean {
  if (WITH_ORIGIN.has(db)) return true
  const found = (db.prepare('PRAGMA table_info(receipts)').all() as Array<{ name: string }>).some((c) => c.name === 'origin')
  if (found) WITH_ORIGIN.add(db)
  return found
}

const factsSql = (db: Database) => `
SELECT r.id, r.merchant, r.date, r.date_source, r.date_issue, r.time,
  coalesce(r.printed_total_original_cents, r.printed_total_cents) AS total,
  (SELECT sum(coalesce(i.price_original_cents, i.price_cents)) FROM items i WHERE i.receipt_id = r.id AND i.overlap = 0) AS line_total,
  r.receipt_number, r.tse_number, r.duplicate_of, r.duplicate_dismissed, ${hasOrigin(db) ? 'r.origin' : "'photo'"} AS origin
FROM receipts r`

function linesOf(db: Database, receiptId: number): Line[] {
  return db
    .prepare(
      `SELECT i.raw_text AS rawText, coalesce(i.price_original_cents, i.price_cents) AS priceCents, i.read_status AS readStatus, i.kind
       FROM items i LEFT JOIN photos p ON p.id = i.photo_id
       WHERE i.receipt_id = ? AND i.overlap = 0 ORDER BY p.position, i.line_no, i.id`,
    )
    .all(receiptId) as Array<Line & { readStatus: ReadStatus }>
}

/** Angaben eines Bons für `duplicateMatch`; ohne `lines` nur für den Vorfilter `duplicateExcluded`. */
function facts(row: FactsRow, lines: Line[] = []): DuplicateFacts {
  return {
    merchant: row.merchant,
    date: row.date,
    dateSure: row.date_issue === null && (row.date_source === 'printed' || row.date_source === 'user'),
    time: row.time,
    printedTotalCents: row.total,
    lineTotalCents: row.line_total ?? 0,
    receiptNumber: row.receipt_number,
    tseNumber: row.tse_number,
    lines,
  }
}

const rankOf = (row: FactsRow) => ({ id: row.id, printedTotalCents: row.total })

/** Vergleicht zwei Bons; Zeilen werden nur geladen, wenn die Kopfangaben nichts ausschließen. */
function compare(db: Database, a: FactsRow, b: FactsRow, bFacts: DuplicateFacts): DuplicateMatch | null {
  if (duplicateExcluded(facts(a), bFacts)) return null
  return duplicateMatch(facts(a, linesOf(db, a.id)), bFacts)
}

/**
 * Sucht das Original zu einem Bon unter allen Bons, die selbst kein Duplikat sind und vor ihm stehen
 * (`ranksBefore`: Bons mit Summe vor Teilfotos ohne Summe, sonst der ältere). Ohne Zeitfenster:
 * Ein Bon kann Tage später noch einmal fotografiert werden. Ein sicherer Treffer geht vor einem
 * möglichen; sonst gilt der erste in dieser Reihenfolge.
 *
 * Ein Eintrag von Hand (PLAN.md Abschnitt 27) ist nie das Original: Zwei Einträge von Hand hat der Nutzer beide
 * gewollt (zweimal beim Bäcker am selben Tag), und neben einem fotografierten Bon gilt der Bon. Für einen Eintrag
 * von Hand steht deshalb jeder fotografierte Bon vor ihm, auch ein später hochgeladener.
 */
export function findDuplicate(db: Database, receiptId: number): { of: number; match: DuplicateMatch } | null {
  const self = db.prepare(`${factsSql(db)} WHERE r.id = ?`).get(receiptId) as FactsRow | null
  if (!self) return null
  const selfFacts = facts(self, linesOf(db, receiptId))
  const others = (db.prepare(`${factsSql(db)} WHERE r.id <> ? AND r.duplicate_of IS NULL ORDER BY r.id`).all(receiptId) as FactsRow[])
    .filter((o) => o.origin !== 'manual' && (self.origin === 'manual' || ranksBefore(rankOf(o), rankOf(self))))
    .sort((x, y) => (ranksBefore(rankOf(x), rankOf(y)) ? -1 : 1))
  let possible: { of: number; match: DuplicateMatch } | null = null
  for (const other of others) {
    const match = compare(db, other, self, selfFacts)
    if (match === 'sure') return { of: other.id, match }
    if (match === 'possible' && !possible) possible = { of: other.id, match }
  }
  return possible
}

/** Bons, die als Duplikat dieses Bons gelten. */
export const dependentsOf = (db: Database, receiptId: number): number[] =>
  (db.prepare('SELECT id FROM receipts WHERE duplicate_of = ? ORDER BY id').all(receiptId) as Array<{ id: number }>).map((r) => r.id)

function setDuplicate(db: Database, receiptId: number, found: { of: number; match: DuplicateMatch } | null): void {
  db.prepare('UPDATE receipts SET duplicate_of = ?, duplicate_match = ? WHERE id = ?').run(found?.of ?? null, found?.match ?? null, receiptId)
}

/**
 * Teilfotos ohne Summe, die noch als eigener Bon zählen, mit einem Bon mit Summe vergleichen: Kam das
 * Teilfoto zuerst, ist es das Duplikat des später hochgeladenen vollständigen Bons, nicht umgekehrt.
 * Genauso Einträge von Hand (sie haben nie eine gedruckte Summe): Wird der Bon später doch fotografiert, ist
 * der Eintrag das Duplikat – auch neben einem fotografierten Bon ohne Summe.
 */
function adoptPartials(db: Database, receiptId: number): void {
  const self = db.prepare(`${factsSql(db)} WHERE r.id = ?`).get(receiptId) as FactsRow | null
  if (!self || self.origin === 'manual' || self.duplicate_of !== null) return
  const partials = (
    db
      .prepare(`${factsSql(db)} WHERE r.id <> ? AND r.duplicate_of IS NULL AND r.duplicate_dismissed = 0
      AND coalesce(r.printed_total_original_cents, r.printed_total_cents) IS NULL ORDER BY r.id`)
      .all(receiptId) as FactsRow[]
  ).filter((p) => self.total !== null || p.origin === 'manual')
  if (partials.length === 0) return
  const selfFacts = facts(self, linesOf(db, receiptId))
  for (const partial of partials) {
    const match = compare(db, partial, self, selfFacts)
    if (!match) continue
    setDuplicate(db, partial.id, { of: receiptId, match })
    // Wer bisher auf das Teilfoto zeigte, sucht neu (ein Duplikat ist nie selbst Original).
    for (const d of dependentsOf(db, partial.id)) refreshDuplicate(db, d)
  }
}

/**
 * Prüft einen Bon auf Duplikate und speichert das Ergebnis (`duplicate_of`, `duplicate_match`).
 * Hat der Nutzer „Kein Duplikat“ gesagt (duplicate_dismissed), bleibt es dabei. Gelöscht wird nie.
 * Wird der Bon selbst ein Duplikat, suchen die Bons, die bisher auf ihn zeigten, ein neues Original;
 * bleibt er Original, prüft er Teilfotos ohne Summe (nur mit eigener Summe) und Einträge von Hand (`adoptPartials`).
 */
export function refreshDuplicate(db: Database, receiptId: number): void {
  const row = db.prepare('SELECT duplicate_dismissed FROM receipts WHERE id = ?').get(receiptId) as { duplicate_dismissed: number } | null
  if (!row) return
  const found = row.duplicate_dismissed ? null : findDuplicate(db, receiptId)
  setDuplicate(db, receiptId, found)
  if (found) {
    for (const d of dependentsOf(db, receiptId)) refreshDuplicate(db, d)
  } else {
    adoptPartials(db, receiptId)
  }
}

/** Prüft einen Bon und alle, die bisher als sein Duplikat gelten (nach Änderungen an Händler, Datum, Summe). */
export function refreshDuplicatesAround(db: Database, receiptId: number): void {
  const dependents = dependentsOf(db, receiptId)
  refreshDuplicate(db, receiptId)
  for (const d of dependents) refreshDuplicate(db, d)
}

/**
 * Löscht einen Bon und lässt seine Duplikate ein neues Original suchen. Ohne das zählten bei drei
 * Fotos desselben Bons nach dem Löschen des Originals beide übrigen mit (`ON DELETE SET NULL`).
 */
export function deleteReceiptRow(db: Database, receiptId: number): void {
  const dependents = dependentsOf(db, receiptId)
  db.prepare('DELETE FROM receipts WHERE id = ?').run(receiptId)
  for (const d of dependents) refreshDuplicate(db, d)
}

/**
 * Alle Bons neu prüfen (Migration): Markierungen zurücksetzen und in der Reihenfolge von `ranksBefore`
 * neu suchen – so, als kämen die Bons nacheinander an. „Kein Duplikat“ des Nutzers bleibt.
 */
export function recheckAllDuplicates(db: Database): void {
  db.exec('UPDATE receipts SET duplicate_of = NULL, duplicate_match = NULL')
  const rows = (db.prepare(`${factsSql(db)} ORDER BY r.id`).all() as FactsRow[]).sort((x, y) => (ranksBefore(rankOf(x), rankOf(y)) ? -1 : 1))
  for (const row of rows) {
    if (row.duplicate_dismissed) continue
    setDuplicate(db, row.id, findDuplicate(db, row.id))
  }
}
