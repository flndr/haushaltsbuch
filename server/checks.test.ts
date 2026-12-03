// Duplikate über die Datenbank (checks.ts): Reihenfolge der Originale, Teilfotos, Löschen, Neuprüfung.
// Eigene Datenbank im Speicher mit erfundenen Bons.
import { beforeEach, describe, expect, it } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { deleteReceiptRow, dependentsOf, recheckAllDuplicates, refreshDuplicate } from './checks.ts'
import { ruleKey } from './logic.ts'
import { openDatabase } from './migrations.ts'

let db: Database

beforeEach(() => {
  db = openDatabase(':memory:')
})

interface ReceiptInput {
  /** null = Summe nicht gelesen (Teilfoto) */
  total: number | null
  lines: string[]
  merchant?: string
  time?: string | null
  number?: string | null
  dismissed?: boolean
}

/** Legt einen Bon mit sicherem Datum an; Zeile i kostet (i + 1) × 1,11 €. */
function receipt(r: ReceiptInput): number {
  const id = Number(
    db
      .prepare(
        `INSERT INTO receipts (merchant, date, date_source, time, printed_total_cents, receipt_number, duplicate_dismissed)
         VALUES (?, '2026-11-20', 'printed', ?, ?, ?, ?)`,
      )
      .run(r.merchant ?? 'Testladen', r.time ?? null, r.total, r.number ?? null, r.dismissed ? 1 : 0).lastInsertRowid,
  )
  const insert = db.prepare(
    `INSERT INTO items (receipt_id, line_no, raw_text, rule_key, name, price_cents, read_status, overlap, kind)
     VALUES (?, ?, ?, ?, ?, ?, 'ok', 0, 'item')`,
  )
  r.lines.forEach((text, i) => insert.run(id, i, text, ruleKey(text), text, (i + 1) * 111))
  return id
}

const total = (n: number) => Array.from({ length: n }, (_, i) => (i + 1) * 111).reduce((a, b) => a + b, 0)
const WORDS = ['APFEL', 'BIRNE', 'BUTTER', 'KAFFEE', 'MEHL', 'NUDELN', 'REIS', 'SALZ', 'ZUCKER', 'TEE']
const texts = (n: number) => WORDS.slice(0, n)
const state = (id: number) =>
  db.prepare('SELECT duplicate_of AS of, duplicate_match AS match FROM receipts WHERE id = ?').get(id) as { of: number | null; match: string | null }

describe('refreshDuplicate', () => {
  it('nimmt den Bon mit Summe als Original, auch wenn das Teilfoto älter ist', () => {
    const partial = receipt({ total: null, lines: texts(6) })
    refreshDuplicate(db, partial)
    expect(state(partial).of).toBeNull()
    const whole = receipt({ total: total(9), lines: texts(9) })
    refreshDuplicate(db, whole)
    expect(state(whole).of).toBeNull()
    expect(state(partial)).toEqual({ of: whole, match: 'possible' })
  })

  it('lässt ein Teilfoto, das der Nutzer als „kein Duplikat“ bestätigt hat, in Ruhe', () => {
    const partial = receipt({ total: null, lines: texts(6), dismissed: true })
    const whole = receipt({ total: total(9), lines: texts(9) })
    refreshDuplicate(db, whole)
    expect(state(partial).of).toBeNull()
  })

  it('lässt Bons, die auf ein Teilfoto zeigten, ein neues Original suchen', () => {
    const partial = receipt({ total: null, lines: texts(6) })
    const partialCopy = receipt({ total: null, lines: texts(6) })
    refreshDuplicate(db, partialCopy)
    expect(state(partialCopy).of).toBe(partial)
    const whole = receipt({ total: total(9), lines: texts(9) })
    refreshDuplicate(db, whole)
    expect(state(partial).of).toBe(whole)
    // Ein Duplikat ist nie selbst Original.
    expect(state(partialCopy).of).toBe(whole)
    expect(dependentsOf(db, partial)).toEqual([])
  })

  it('verbindet keine verschiedenen Teile eines langen Bons', () => {
    const top = receipt({ total: null, lines: texts(6) })
    const bottom = receipt({ total: total(3), lines: ['NUDELN', 'ESSIG', 'SENF'] })
    refreshDuplicate(db, bottom)
    expect(state(top).of).toBeNull()
    expect(state(bottom).of).toBeNull()
  })
})

describe('deleteReceiptRow', () => {
  it('lässt nach dem Löschen des Originals genau eine von zwei Kopien mitzählen', () => {
    const input = { total: total(3), lines: texts(3), number: '7730001', time: '11:02' }
    const [a, b, c] = [receipt(input), receipt(input), receipt(input)]
    refreshDuplicate(db, b)
    refreshDuplicate(db, c)
    expect([state(b).of, state(c).of]).toEqual([a, a])
    deleteReceiptRow(db, a)
    expect(state(b).of).toBeNull()
    expect(state(c)).toEqual({ of: b, match: 'sure' })
  })
})

describe('recheckAllDuplicates', () => {
  it('prüft alle Bons neu, als kämen sie nacheinander an, und lässt „Kein Duplikat“ stehen', () => {
    const partial = receipt({ total: null, lines: texts(6) })
    const whole = receipt({ total: total(9), lines: texts(9), time: '16:20' })
    const copy = receipt({ total: total(9), lines: texts(9), time: '16:20' })
    const kept = receipt({ total: total(9), lines: texts(9), time: '16:20', dismissed: true })
    const other = receipt({ total: total(4), lines: ['ANDERES A', 'ANDERES B', 'ANDERES C', 'ANDERES D'] })
    // alter Stand: das Teilfoto als Original des ganzen Bons
    db.prepare("UPDATE receipts SET duplicate_of = ?, duplicate_match = 'possible' WHERE id = ?").run(partial, whole)
    recheckAllDuplicates(db)
    expect(state(whole).of).toBeNull()
    expect(state(partial)).toEqual({ of: whole, match: 'possible' })
    expect(state(copy)).toEqual({ of: whole, match: 'sure' })
    expect(state(kept).of).toBeNull()
    expect(state(other).of).toBeNull()
  })
})
