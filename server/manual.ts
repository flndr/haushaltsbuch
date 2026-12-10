// Einkauf ohne Bon von Hand eintragen (PLAN.md Abschnitt 27): ein Bon ohne Fotos (`receipts.origin = manual`)
// mit Positionen wie jeder andere. Kein Modellaufruf – die Kategorie wählt der Nutzer, sonst gilt eine gemerkte
// Regel oder die Position bleibt offen. Datenbank als Parameter (wie checks.ts), Tests in manual.test.ts.
import type { Database } from 'bun:sqlite'
import { refreshDuplicate } from './checks.ts'
import { healthFromRules, healthFromSameText } from './health.ts'
import { excludedCategoryId, excludeItem } from './items.ts'
import { normalizeKind } from './lines.ts'
import { ruleKey } from './logic.ts'
import { relinkReceipt } from './relink.ts'

/** Höchstens so viele Positionen je Eintrag – wer mehr hat, hat einen Bon. */
export const MANUAL_MAX_ITEMS = 50

export interface ManualLine {
  /** Was gekauft wurde; null = nichts angegeben, dann steht die Kategorie als Text */
  name: string | null
  priceCents: number
  /** null = nicht gewählt: gemerkte Regel zum Namen, sonst offen (Prüfliste) */
  categoryId: number | null
}

export interface ManualInput {
  /** null = nicht angegeben */
  merchant: string | null
  /** YYYY-MM-DD, schon geprüft (`receiptDateProblem`) */
  date: string
  items: ManualLine[]
}

/** Eingabe passt nicht; `message` ist ein deutscher, direkt anzeigbarer Satz. */
export class ManualError extends Error {}

export interface ManualResult {
  receiptId: number
  /**
   * Vom Nutzer gewählte Kategorie zu einem eingegebenen Namen – der Aufrufer merkt sie sich wie jede Zuordnung von
   * Hand (`rememberRule`; ob gemerkt wird, entscheidet er wie bei `PATCH /items/:id`).
   */
  chosen: Array<{ ruleKey: string; categoryId: number }>
}

/**
 * Legt den Eintrag an. Das Datum gilt als vom Nutzer gesetzt, eine gedruckte Summe gibt es nicht (die Summe ist
 * die der Positionen). Je Position:
 * - Mit Namen: Zeilenart wie beim Hinzufügen am Bon („Pfand“ wird eine Pfandzeile, „Rabatt 1,00“ ein Abzug).
 *   Kategorie des Nutzers, sonst eine gemerkte Regel, sonst offen. Gesundheit und Produktart aus Regel oder
 *   jüngstem Kauf mit demselben Text, sonst „noch nicht eingestuft“ (Nachtragen).
 * - Ohne Namen: Die Kategorie ist Pflicht und steht als Text. Der Regelschlüssel bleibt leer – so lernt und erbt
 *   die Position nichts (ein „Backwaren“ beim Bäcker sagt nichts über das nächste).
 * Am Ende Bezüge (`relinkReceipt`) und Duplikate: Gibt es den Einkauf schon als fotografierten Bon, zählt der
 * Eintrag nicht mit, bis der Nutzer entscheidet.
 */
export function createManualReceipt(db: Database, input: ManualInput): ManualResult {
  if (input.items.length === 0) throw new ManualError('Bitte mindestens eine Position eintragen')
  if (input.items.length > MANUAL_MAX_ITEMS) throw new ManualError(`Höchstens ${MANUAL_MAX_ITEMS} Positionen je Eintrag`)
  const categoryName = db.prepare('SELECT name FROM categories WHERE id = ?')
  const lines = input.items.map((line, i) => {
    if (line.priceCents === 0) throw new ManualError(`Position ${i + 1}: Bitte einen Betrag eingeben`)
    const category = line.categoryId === null ? null : (categoryName.get(line.categoryId) as { name: string } | null)
    if (line.categoryId !== null && !category) throw new ManualError('Unbekannte Kategorie')
    const name = line.name?.trim() || null
    if (name === null && !category) throw new ManualError(`Position ${i + 1}: Bitte angeben, was es war, oder eine Kategorie wählen`)
    return { ...line, name, text: name ?? category!.name }
  })

  const excludedId = excludedCategoryId(db)
  const findRule = db.prepare('SELECT category_id FROM rules WHERE rule_key = ? AND category_id IS NOT NULL')
  const insert = db.prepare(
    `INSERT INTO items (receipt_id, line_no, raw_text, rule_key, name, price_cents, category_id, confidence, kind, category_source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  return db.transaction((): ManualResult => {
    const receiptId = Number(
      db.prepare("INSERT INTO receipts (merchant, date, date_source, origin) VALUES (?, ?, 'user', 'manual')").run(input.merchant?.trim() || null, input.date)
        .lastInsertRowid,
    )
    const chosen: ManualResult['chosen'] = []
    const ids: number[] = []
    lines.forEach((line, lineNo) => {
      const { kind, flipSign } = line.name === null ? { kind: 'item' as const, flipSign: false } : normalizeKind(null, line.name, line.priceCents)
      const key = line.name === null ? '' : ruleKey(line.name)
      // „Ausgeschlossen“ ist keine gewöhnliche Kategorie: erst anlegen, dann ausschließen (merkt sich nichts).
      const exclude = kind === 'item' && line.categoryId !== null && line.categoryId === excludedId
      let categoryId = kind === 'item' && !exclude ? line.categoryId : null
      let source: 'user' | 'rule' | null = categoryId === null ? null : 'user'
      if (kind === 'item' && !exclude && categoryId === null && key) {
        const rule = findRule.get(key) as { category_id: number } | null
        if (rule) [categoryId, source] = [rule.category_id, 'rule']
      }
      const id = Number(
        insert.run(receiptId, lineNo, line.text, key, line.text, flipSign ? -line.priceCents : line.priceCents, categoryId, categoryId === null ? null : 1, kind, source)
          .lastInsertRowid,
      )
      ids.push(id)
      if (exclude) excludeItem(db, id)
      if (source === 'user' && key) chosen.push({ ruleKey: key, categoryId: categoryId! })
    })
    healthFromRules(db, ids)
    healthFromSameText(db, ids)
    relinkReceipt(db, receiptId)
    refreshDuplicate(db, receiptId)
    return { receiptId, chosen }
  })()
}

/**
 * Bekannte Händlernamen als Vorschläge fürs Eintragen, die häufigsten zuerst (bei Gleichstand der zuletzt
 * besuchte) – damit „Bäckerei Korn“ nicht in drei Schreibweisen in der Auswertung steht.
 */
export function merchantNames(db: Database, limit = 200): string[] {
  const rows = db
    .prepare(
      `SELECT merchant, count(*) AS n, max(coalesce(date, date(created_at))) AS last FROM receipts
       WHERE merchant IS NOT NULL AND trim(merchant) <> '' GROUP BY merchant ORDER BY n DESC, last DESC, merchant LIMIT ?`,
    )
    .all(limit) as Array<{ merchant: string }>
  return rows.map((r) => r.merchant)
}
