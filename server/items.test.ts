// Abfragen der Positionen-Seite gegen eine eigene Datenbank im Speicher, mit erfundenen Bons.
import { beforeEach, describe, expect, it } from 'bun:test'
import type { Database } from 'bun:sqlite'
import type { LineKind, LinkScope } from '../shared/types.ts'
import { ruleKey } from './logic.ts'
import { applyCategoryToSameText, excludeItem, getItemDetail, includeItem, listItemRows } from './items.ts'
import { openDatabase } from './migrations.ts'

let db: Database

beforeEach(() => {
  db = openDatabase(':memory:')
})

const cat = (key: string) => (db.prepare('SELECT id FROM categories WHERE key = ?').get(key) as { id: number }).id

function receipt(merchant: string | null, date: string | null, createdAt = '2026-11-20 10:00:00'): number {
  return Number(
    db.prepare('INSERT INTO receipts (merchant, date, created_at) VALUES (?, ?, ?)').run(merchant, date, createdAt).lastInsertRowid,
  )
}

interface LineInput {
  text: string
  cents: number
  kind?: LineKind
  category?: string
  parent?: number
  scope?: LinkScope
  quantity?: number
  overlap?: boolean
  source?: 'rule' | 'model' | 'user'
  read?: 'ok' | 'uncertain'
}

/** Legt Zeilen an; Bezüge von Rabatt und Pfand werden wie vom Nutzer gewählt gespeichert. */
function lines(receiptId: number, input: LineInput[]): number[] {
  const insert = db.prepare(
    `INSERT INTO items (receipt_id, line_no, raw_text, rule_key, name, price_cents, quantity, category_id, confidence, read_status,
       overlap, kind, parent_id, link_scope, link_source, category_source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  const ids: number[] = []
  input.forEach((l, i) => {
    const kind = l.kind ?? 'item'
    const scope = l.scope ?? (l.parent !== undefined ? 'item' : null)
    const categoryId = l.category ? cat(l.category) : null
    ids.push(
      Number(
        insert.run(
          receiptId,
          i,
          l.text,
          ruleKey(l.text),
          l.text,
          l.cents,
          l.quantity ?? null,
          categoryId,
          categoryId === null ? null : 0.9,
          l.read ?? 'ok',
          l.overlap ? 1 : 0,
          kind,
          l.parent === undefined ? null : ids[l.parent]!,
          scope,
          scope ? 'user' : null,
          categoryId === null ? null : (l.source ?? 'model'),
        ).lastInsertRowid,
      ),
    )
  })
  return ids
}

/** Bon wie der Mock „rabatt“: Rabatt unter dem Artikel, Pfand mit Rabatt, Leergut, Coupon auf den Einkauf. */
function discountReceipt(): number[] {
  const r = receipt('Testmarkt', '2026-11-10')
  return lines(r, [
    { text: 'HAEHNCHENBRUST 1KG', cents: 998, category: 'fleisch-fisch' },
    { text: 'Rabatt 20%', cents: -200, kind: 'discount', parent: 0 },
    { text: 'MINERALW. 6X1,5L', cents: 294, category: 'getraenke' },
    { text: 'EW-Pfand', cents: 150, kind: 'deposit', parent: 2 },
    { text: 'Preisvorteil', cents: -44, kind: 'discount', parent: 2 },
    { text: 'BIO-JOGHURT NATUR', cents: 99, category: 'milch-eier' },
    { text: 'Leergut', cents: -75, kind: 'deposit_return' },
    { text: 'Coupon Einkauf', cents: -50, kind: 'discount', scope: 'receipt' },
  ])
}

describe('listItemRows', () => {
  it('rechnet Rabatte dem Artikel zu, verteilt den Coupon und lässt Pfand und Leergut weg', () => {
    const ids = discountReceipt()
    const rows = listItemRows(db, '2026-11-01', '2026-11-30')
    expect(rows.map((r) => r.name)).toEqual(['HAEHNCHENBRUST 1KG', 'MINERALW. 6X1,5L', 'BIO-JOGHURT NATUR'])
    const [chicken, water, yoghurt] = rows
    // Coupon −0,50 € nach den Beträgen nach Rabatt (7,98 / 2,50 / 0,99), größte Reste
    expect(chicken).toMatchObject({ id: ids[0], priceCents: 998, paidCents: 763, discountCents: -235, depositCents: 0, cancelled: false })
    expect(water).toMatchObject({ priceCents: 294, paidCents: 239, discountCents: -55, depositCents: 150 })
    expect(yoghurt).toMatchObject({ priceCents: 99, paidCents: 95, discountCents: -4 })
    // Summe = Ausgaben der Auswertung (10,97 €)
    expect(rows.reduce((s, r) => s + r.paidCents, 0)).toBe(1097)
    expect(chicken!.date).toBe('2026-11-10')
    expect(chicken!.dateFromUpload).toBe(false)
    expect(chicken!.ruleKey).toBe('HAEHNCHENBRUST 1KG')
  })

  it('zeigt einen Rabatt ohne Artikel als eigene, unklassifizierte Zeile', () => {
    const r = receipt('Bäcker', '2026-11-12')
    const ids = lines(r, [
      { text: 'VOLLKORNBROT', cents: 229, category: 'backwaren' },
      { text: 'Rabatt', cents: -30, kind: 'discount', scope: 'open' },
    ])
    const rows = listItemRows(db, '2026-11-01', '2026-11-30')
    expect(rows).toHaveLength(2)
    expect(rows[1]).toMatchObject({ id: ids[1], kind: 'discount', paidCents: -30, categoryId: null })
    expect(rows[0]).toMatchObject({ paidCents: 229, discountCents: 0 })
  })

  it('erkennt Stornos, lässt Überlappungen weg und nimmt ohne Datum den Tag des Uploads', () => {
    const storno = receipt('Testmarkt', '2026-11-14')
    lines(storno, [
      { text: 'H-MILCH 3,5%', cents: 115, category: 'milch-eier' },
      { text: 'Storno', cents: -115, kind: 'discount', parent: 0 },
      { text: 'H-MILCH 3,5%', cents: 115, category: 'milch-eier', overlap: true },
    ])
    const undated = receipt(null, null, '2026-10-05 08:00:00')
    lines(undated, [{ text: 'GOUDA JUNG', cents: 299 }])

    const november = listItemRows(db, '2026-11-01', '2026-11-30')
    expect(november).toHaveLength(1)
    expect(november[0]).toMatchObject({ paidCents: 0, discountCents: -115, cancelled: true })

    const october = listItemRows(db, '2026-10-01', '2026-10-31')
    expect(october).toHaveLength(1)
    expect(october[0]).toMatchObject({ date: '2026-10-05', dateFromUpload: true, merchant: null, categoryId: null })
  })

  it('lässt Duplikate und nicht umgerechnete Fremdwährung weg, wie die Auswertung', () => {
    const original = receipt('Testmarkt', '2026-11-24')
    lines(original, [{ text: 'GOUDA JUNG', cents: 299, category: 'milch-eier' }])
    const copy = receipt('Testmarkt', '2026-11-24')
    lines(copy, [{ text: 'GOUDA JUNG', cents: 299, category: 'milch-eier' }])
    db.prepare('UPDATE receipts SET duplicate_of = ? WHERE id = ?').run(original, copy)
    const abroad = receipt('Benzina', '2026-11-25')
    lines(abroad, [{ text: 'NAFTA', cents: 150000, category: 'tanken-auto' }])
    db.prepare("UPDATE receipts SET currency = 'CZK' WHERE id = ?").run(abroad)

    expect(listItemRows(db, '2026-11-01', '2026-11-30').map((r) => r.receiptId)).toEqual([original])

    db.prepare('UPDATE receipts SET euro_cents = 6000 WHERE id = ?').run(abroad)
    expect(listItemRows(db, '2026-11-01', '2026-11-30').map((r) => r.receiptId)).toEqual([original, abroad])
  })
})

describe('getItemDetail', () => {
  it('liefert Bon-Zeile, zugerechnete Rabatte und Pfand, Bon und die Zeilen zum Blättern', () => {
    const ids = discountReceipt()
    const water = getItemDetail(db, ids[2]!)!
    expect(water.paidCents).toBe(239)
    expect(water.attached.map((a) => [a.rawText, a.kind, a.priceCents, a.appliedCents, a.scope])).toEqual([
      ['EW-Pfand', 'deposit', 150, 0, 'item'],
      ['Preisvorteil', 'discount', -44, -44, 'item'],
      ['Coupon Einkauf', 'discount', -50, -11, 'receipt'],
    ])
    expect(water.receipt).toMatchObject({ merchant: 'Testmarkt', date: '2026-11-10' })
    expect(water.receiptItemIds).toEqual([ids[0]!, ids[2]!, ids[5]!])
    expect(water.photoId).toBeNull()
    expect(water.sameTextSummary).toMatchObject({ count: 1, othersByCategory: [] })
  })

  it('hat für zugeordnete Rabatte, Pfand und unbekannte IDs keine eigene Seite', () => {
    const ids = discountReceipt()
    expect(getItemDetail(db, ids[1]!)).toBeNull()
    expect(getItemDetail(db, ids[3]!)).toBeNull()
    expect(getItemDetail(db, ids[6]!)).toBeNull()
    expect(getItemDetail(db, 9999)).toBeNull()
  })

  it('fasst andere Käufe mit gleichem Bon-Text zusammen, neueste zuerst', () => {
    const a = receipt('Testmarkt', '2026-11-02')
    const [first] = lines(a, [{ text: 'HAFER-DRINK 1L', cents: 125, category: 'milch-eier', quantity: 1 }])
    const b = receipt('Testmarkt', '2026-11-09')
    const [second] = lines(b, [{ text: 'Hafer-Drink 1L', cents: 250, quantity: 2, category: 'getraenke' }])
    const c = receipt('Anderer Markt', '2026-11-16')
    const [third] = lines(c, [
      { text: 'HAFER-DRINK 1L', cents: 129 },
      { text: 'Rabatt', cents: -10, kind: 'discount', parent: 0 },
    ])
    db.prepare('INSERT INTO rules (rule_key, category_id) VALUES (?, ?)').run('HAFER DRINK 1L', cat('milch-eier'))

    const detail = getItemDetail(db, first!)!
    expect(detail.sameText.map((s) => s.id)).toEqual([third!, second!])
    expect(detail.sameText[0]).toMatchObject({ paidCents: 119, merchant: 'Anderer Markt', categoryId: null })
    expect(detail.sameTextSummary).toEqual({
      count: 3,
      minUnitCents: 119,
      maxUnitCents: 125,
      days: 3,
      othersByCategory: expect.arrayContaining([
        { categoryId: null, count: 1 },
        { categoryId: cat('getraenke'), count: 1 },
      ]),
      othersExcluded: 0,
      othersByHealth: [{ health: null, user: false, count: 2 }],
    })
    expect(detail.ruleCategoryId).toBe(cat('milch-eier'))
    expect(detail.ruleHealth).toBeNull()
  })
})

describe('applyCategoryToSameText', () => {
  it('stellt alle anderen Käufe mit gleichem Bon-Text um, auch vom Modell oder Nutzer zugeordnete', () => {
    const a = receipt('Testmarkt', '2026-11-02')
    const [mine] = lines(a, [{ text: 'KINDERSOCKEN 3ER', cents: 999, category: 'sonstiges' }])
    const b = receipt('Testmarkt', '2026-11-09')
    const other = lines(b, [
      { text: 'KINDERSOCKEN 3ER', cents: 999, category: 'sonstiges', source: 'user' },
      { text: 'KINDERSOCKEN 3ER', cents: 999 },
      { text: 'KINDERSOCKEN 3ER', cents: 999, category: 'baby-kind' },
      { text: 'KINDERSOCKEN 3ER', cents: 999, category: 'sonstiges', overlap: true },
      { text: 'KAFFEE', cents: 499, category: 'getraenke' },
    ])
    const baby = cat('baby-kind')
    // umgestellt: Nutzer-Sonstiges und unklassifiziert (sichtbar), die Überlappung zählt nicht mit
    expect(applyCategoryToSameText(db, 'KINDERSOCKEN 3ER', baby, mine!)).toBe(2)
    const rows = db.prepare('SELECT id, category_id AS c, category_source AS s FROM items ORDER BY id').all() as Array<{
      id: number
      c: number | null
      s: string | null
    }>
    const byId = new Map(rows.map((r) => [r.id, r]))
    expect(byId.get(mine!)!.c).toBe(cat('sonstiges'))
    expect(byId.get(other[0]!)).toMatchObject({ c: baby, s: 'rule' })
    expect(byId.get(other[1]!)).toMatchObject({ c: baby, s: 'rule' })
    expect(byId.get(other[2]!)).toMatchObject({ c: baby, s: 'model' })
    expect(byId.get(other[3]!)).toMatchObject({ c: baby, s: 'rule' })
    expect(byId.get(other[4]!)!.c).toBe(cat('getraenke'))
  })

  it('tut ohne Bon-Text nichts', () => {
    expect(applyCategoryToSameText(db, '', cat('backwaren'), 1)).toBe(0)
  })
})

describe('Ausschließen einzelner Positionen', () => {
  const state = (id: number) =>
    db.prepare('SELECT category_id AS c, category_source AS s, confidence AS conf, suggested_category_id AS sug FROM items WHERE id = ?').get(id)

  it('merkt sich die Kategorie davor und gibt sie beim Wieder-Einbeziehen samt Herkunft zurück', () => {
    const r = receipt('Testtankstelle', '2026-09-07')
    const [smokes, open] = lines(r, [{ text: 'ZIGARETTEN TESTMARKE', cents: 900, category: 'tabak', source: 'model' }, { text: 'KAUGUMMI', cents: 129 }])
    db.prepare('UPDATE items SET suggested_category_id = ?, confidence = 0.4 WHERE id = ?').run(cat('suesses-snacks'), open!)
    expect(excludeItem(db, smokes!)).toBe(true)
    expect(state(smokes!)).toMatchObject({ c: cat('ausgeschlossen'), s: 'user', conf: 0.9 })
    // zweimal ausschließen ändert nichts an der aufbewahrten Kategorie
    excludeItem(db, smokes!)
    includeItem(db, smokes!)
    expect(state(smokes!)).toEqual({ c: cat('tabak'), s: 'model', conf: 0.9, sug: null })
    // ohne Kategorie davor: wieder offen, mit dem alten Vorschlag
    excludeItem(db, open!)
    includeItem(db, open!)
    expect(state(open!)).toEqual({ c: null, s: null, conf: 0.4, sug: cat('suesses-snacks') })
  })

  it('schließt nur Artikel aus', () => {
    const ids = discountReceipt()
    expect(excludeItem(db, ids[1]!)).toBe(false)
    expect(state(ids[1]!)).toMatchObject({ c: null })
  })

  it('überträgt beim „Merken“ nie auf ausgeschlossene Käufe und nie „Ausgeschlossen“ selbst', () => {
    const a = receipt('Testmarkt', '2026-11-02')
    const [mine] = lines(a, [{ text: 'KINDERSOCKEN 3ER', cents: 999, category: 'sonstiges' }])
    const b = receipt('Testmarkt', '2026-11-09')
    const [other, private_] = lines(b, [
      { text: 'KINDERSOCKEN 3ER', cents: 999, category: 'sonstiges' },
      { text: 'KINDERSOCKEN 3ER', cents: 999, category: 'sonstiges' },
    ])
    excludeItem(db, private_!)
    expect(applyCategoryToSameText(db, 'KINDERSOCKEN 3ER', cat('baby-kind'), mine!)).toBe(1)
    expect(state(other!)).toMatchObject({ c: cat('baby-kind') })
    expect(state(private_!)).toMatchObject({ c: cat('ausgeschlossen'), s: 'user' })
    expect(() => applyCategoryToSameText(db, 'KINDERSOCKEN 3ER', cat('ausgeschlossen'), mine!)).toThrow()
    expect(getItemDetail(db, mine!)!.sameTextSummary.othersExcluded).toBe(1)
  })
})
