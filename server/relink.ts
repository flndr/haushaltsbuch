// Bezug der Rabatt- und Pfandzeilen eines Bons neu berechnen und speichern. Läuft nach Anhängen,
// Trennen, Zusammenführen, Einordnen und jeder Änderung an einer Position (store.ts, api.ts).
// Bekommt die Datenbank als Parameter, damit auch eine Migration es benutzen kann.
import type { Database } from 'bun:sqlite'
import type { LineKind, LinkScope, LinkSource } from '../shared/types.ts'
import { linkLines, type LinkLine, type LinkResult, type RefHint } from './lines.ts'

export interface LinkRow {
  id: number
  photo_id: number | null
  line_no: number
  kind: LineKind
  raw_text: string
  name: string
  price_cents: number
  quantity: number | null
  category_id: number | null
  ref_hint: RefHint | null
  ref_line_no: number | null
  parent_id: number | null
  link_scope: LinkScope | null
  link_source: LinkSource | null
}

export interface ReceiptLinks {
  /** sichtbare Zeilen des Bons in Bon-Reihenfolge */
  rows: LinkRow[]
  /** Ergebnis von linkLines, gleiche Reihenfolge */
  results: LinkResult[]
}

/** Sichtbare Zeilen eines Bons in Bon-Reihenfolge (Fotos nach Position, dann Zeilennummer). */
export function receiptRows(db: Database, receiptId: number): LinkRow[] {
  return db
    .prepare(
      `SELECT i.id, i.photo_id, i.line_no, i.kind, i.raw_text, i.name, i.price_cents, i.quantity, i.category_id,
         i.ref_hint, i.ref_line_no, i.parent_id, i.link_scope, i.link_source
       FROM items i LEFT JOIN photos p ON p.id = i.photo_id
       WHERE i.receipt_id = ? AND i.overlap = 0 ORDER BY p.position, i.line_no, i.id`,
    )
    .all(receiptId) as LinkRow[]
}

/** Rechnet die Bezüge eines Bons aus, ohne etwas zu speichern. */
export function computeLinks(db: Database, receiptId: number): ReceiptLinks {
  const rows = receiptRows(db, receiptId)
  const index = new Map(rows.map((r, i) => [r.id, i]))
  const byPhotoLine = new Map(rows.map((r, i) => [`${r.photo_id}:${r.line_no}`, i]))
  const lines: LinkLine[] = rows.map((r) => {
    let manual: LinkLine['manual'] = null
    if (r.link_source === 'user' && (r.kind === 'discount' || r.kind === 'deposit')) {
      if (r.link_scope === 'receipt') manual = { parentIndex: null, scope: 'receipt' }
      else if (r.link_scope === 'item' && r.parent_id !== null) {
        // Gilt nur, solange der gewählte Artikel noch sichtbar auf diesem Bon steht.
        const p = index.get(r.parent_id)
        if (p !== undefined && rows[p]!.kind === 'item') manual = { parentIndex: p, scope: 'item' }
      }
    }
    const refTarget = r.ref_hint === 'line' && r.ref_line_no !== null ? (byPhotoLine.get(`${r.photo_id}:${r.ref_line_no}`) ?? null) : null
    return {
      kind: r.kind,
      rawText: r.raw_text,
      priceCents: r.price_cents,
      quantity: r.quantity,
      refersTo: r.ref_hint,
      refTarget,
      categoryId: r.kind === 'item' ? r.category_id : null,
      manual,
    }
  })
  return { rows, results: linkLines(lines) }
}

/** Berechnet die Bezüge eines Bons neu und speichert geänderte. */
export function relinkReceipt(db: Database, receiptId: number): void {
  const { rows, results } = computeLinks(db, receiptId)
  const update = db.prepare('UPDATE items SET parent_id = ?, link_scope = ?, link_source = ? WHERE id = ?')
  rows.forEach((r, i) => {
    const res = results[i]!
    const parentId = res.parentIndex === null ? null : rows[res.parentIndex]!.id
    if (parentId !== r.parent_id || res.scope !== r.link_scope || res.source !== r.link_source) {
      update.run(parentId, res.scope, res.source, r.id)
    }
  })
}
