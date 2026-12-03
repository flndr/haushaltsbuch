// Zeilenarten, Bezug von Rabatt und Pfand, Verteilung auf Kategorien. Alle Bon-Texte und Beträge
// sind erfunden; die Fälle bilden Muster echter Bons nach (Rabatt in der Zeile unter dem Artikel,
// eingerückter Preisvorteil ohne Prozent, Rabatt unter der Pfandzeile, Coupon am Bon-Ende).
import { describe, expect, it } from 'bun:test'
import type { LineKind } from '../shared/types.ts'
import {
  allocate,
  attribute,
  attributeAmounts,
  discountPercent,
  isStorno,
  linkLines,
  normalizeKind,
  percentFits,
  refHint,
  type AmountLine,
  type LinkLine,
  type RefHint,
} from './lines.ts'
import { findOverlap, sameLine, type Line } from './logic.ts'

const L = (rawText: string, priceCents: number, kind: LineKind = 'item', refersTo: RefHint | null = null, extra: Partial<LinkLine> = {}): LinkLine => ({
  rawText,
  priceCents,
  kind,
  refersTo,
  quantity: null,
  ...extra,
})
const D = (rawText: string, cents: number, refersTo: RefHint | null = 'previous', extra: Partial<LinkLine> = {}) => L(rawText, cents, 'discount', refersTo, extra)
const P = (rawText: string, cents: number, refersTo: RefHint | null = 'previous') => L(rawText, cents, 'deposit', refersTo)
const parents = (lines: LinkLine[], prior: 'previous' | 'next' | null = null) =>
  linkLines(lines, prior).map((r, i) => (lines[i]!.kind === 'item' ? '-' : r.scope === 'item' ? r.parentIndex : r.scope))

describe('normalizeKind', () => {
  const k = (raw: string, cents: number, model: LineKind | null = null) => normalizeKind(model, raw, cents)
  it('erkennt Pfand in den üblichen Schreibweisen', () => {
    for (const raw of ['EW-PFAND 0,25', 'Pfand 0,25 7% B', '12345678 Pfand', '6x 0,25 Einwegpfand', 'Pfand 3,30 B', 'PFAND 6X0,25']) {
      expect(k(raw, 25, 'item')).toEqual({ kind: 'deposit', flipSign: false })
    }
  })
  it('Leergut und Pfandbon sind Rückgaben, auch wenn das Minus fehlt', () => {
    expect(k('LEERGUT', -75).kind).toBe('deposit_return')
    expect(k('PFANDBON EINL.', -325).kind).toBe('deposit_return')
    expect(k('Pfand', -25).kind).toBe('deposit_return')
    expect(k('LEERGUT', 75)).toEqual({ kind: 'deposit_return', flipSign: true })
    expect(k('LEERGUT', 75, 'deposit_return')).toEqual({ kind: 'deposit_return', flipSign: true })
    expect(k('Einwegleergut 19%', -450, 'deposit_return')).toEqual({ kind: 'deposit_return', flipSign: false })
  })
  it('Pfand auf einen Kasten („Leergut … EW“) bleibt Pfand, wenn das Modell es so liest', () => {
    // So druckt ein Discounter das Pfand auf einen Kasten; das Modell liest richtig „Pfand +2,25“.
    expect(k('Leergut 2,25 EUR EW', 225, 'deposit')).toEqual({ kind: 'deposit', flipSign: false })
    expect(k('Leergut 1,50 EUR EW', 150, 'deposit')).toEqual({ kind: 'deposit', flipSign: false })
    // ohne Angabe des Modells oder als Artikel gelesen: wie bisher eine Rückgabe mit verlorenem Minus
    expect(k('Leergut 2,25 EUR EW', 225, 'item')).toEqual({ kind: 'deposit_return', flipSign: true })
  })
  it('ein Artikel mit Pfandbetrag im Text bleibt Artikel', () => {
    expect(k('4x 0,89 Testwasser still 1L+ 0,25', 356, 'item').kind).toBe('item')
    expect(k('Joghurt im Pfandglas', 199, 'item').kind).toBe('item')
  })
  it('jede andere negative Zeile ist ein Abzug', () => {
    expect(k('Preisvorteil', -100, 'item').kind).toBe('discount')
    expect(k('Kundenkarte Rabatt', -30, 'item').kind).toBe('discount')
    expect(k('Sleva', -50, 'item').kind).toBe('discount')
  })
  it('Rabatt ohne Minus: Vorzeichen umdrehen statt Artikel', () => {
    expect(k('Rabatt 15%', 302, 'discount')).toEqual({ kind: 'discount', flipSign: true })
  })
  it('Tragetasche und Geschenkgutschein bleiben Artikel', () => {
    expect(k('Tragetasche', 20, 'item').kind).toBe('item')
    expect(k('Geschenkgutschein', 2500, 'item').kind).toBe('item')
  })
  it('erkennt Schlüsselwörter und Prozente auch mit unsichtbaren Zeichen', () => {
    expect(k('Leer\u00ADgut', -75, 'item').kind).toBe('deposit_return')
    expect(k('PFA\u200BND 6X0,25', 150, 'item').kind).toBe('deposit')
    expect(k('Ra\u2060batt', 100, 'discount')).toEqual({ kind: 'discount', flipSign: true })
    expect(discountPercent('Ra\u00ADbatt 1\u200B5\u00A0%')).toBe(15)
  })
})

describe('Prozentrabatt', () => {
  it('liest den Prozentsatz', () => {
    expect(discountPercent('Rabatt 15%')).toBe(15)
    expect(discountPercent('-20 % MHD')).toBe(20)
    expect(discountPercent('Preisvorteil')).toBeNull()
    expect(discountPercent('TESTMILCH 1,5% 1L')).toBeNull()
  })
  it('verträgt die Rundung der Kasse (15 % von 20,07 € sind 3,01 €, gedruckt 3,02 €)', () => {
    expect(percentFits(2007, 15, -302)).toBe(true)
    expect(percentFits(2007, 15, -301)).toBe(true)
    expect(percentFits(199, 15, -302)).toBe(false)
  })
  it('rechnet bei Stückrabatt je Stück', () => {
    expect(percentFits(238, 10, -24, 2)).toBe(true)
  })
})

describe('linkLines: Rabatt auf den Artikel davor', () => {
  it('Rabatt in der Zeile darunter, auch über die Pfandzeile hinweg', () => {
    // Modell sagt überall "previous"
    const lines = [
      L('PUTENBRUST NATUR', 2007), D('Rabatt 15%', -302),
      L('KNAECKEBROT SESAM 200G', 199), D('Rabatt 5%', -10),
      L('KARTOFFELCHIPS PAPRIKA', 169), D('Rabatt 10%', -17),
      L('ORANGENSAFT 1L FL', 169), P('EW-PFAND 0,25', 25), D('Rabatt 5%', -8),
      L('KRAEUTERQUARK 300G', 169), D('Rabatt 5%', -8),
    ]
    expect(parents(lines)).toEqual(['-', 0, '-', 2, '-', 4, '-', 6, 6, '-', 9])
  })
  it('eingerückter Preisvorteil ohne Prozent folgt dem Modell, wenn nichts widerspricht', () => {
    const lines = [L('Testfisch Filet', 699), D('Preisvorteil', -100), L('Speck Wuerfel', 179), D('Kundenkarte Rabatt', -30), L('Cheddar Block', 219)]
    const r = linkLines(lines)
    expect([r[1]!.parentIndex, r[1]!.source, r[3]!.parentIndex]).toEqual([0, 'model', 2])
  })
  it('Rechnung schlägt Modell: 3,02 € passt nur zu 20,07 €, nicht zu 1,99 €', () => {
    const r = linkLines([L('Putenbrust', 2007), D('Rabatt 15%', -302, 'next'), L('Knaeckebrot', 199)])
    expect([r[1]!.parentIndex, r[1]!.source]).toEqual([0, 'math'])
  })
  it('Betrag größer als der Artikel danach: nur der Artikel davor kommt in Frage', () => {
    const r = linkLines([L('Testfisch', 699), D('Preisvorteil', -100, 'unclear'), L('Beutel', 2)])
    expect([r[1]!.parentIndex, r[1]!.source]).toEqual([0, 'math'])
  })
  it('Prüfreihenfolge: die Rechnung mit dem Nachbarn geht dem weiter entfernten Artikel des Modells vor', () => {
    const lines = [L('Testwurst', 300), L('Testbrot', 500), L('Testkaese', 300), D('Rabatt 10%', -30, 'line', { refTarget: 0 }), L('Testsalz', 99)]
    const r = linkLines(lines)
    expect([r[3]!.parentIndex, r[3]!.source]).toEqual([2, 'math'])
  })
})

describe('linkLines: Rabatt auf den Artikel danach', () => {
  it('Prozent passt nur zum Artikel danach', () => {
    const lines = [L('Milch', 115), D('Rabatt 10%', -40, null), L('Käse', 399)]
    expect(parents(lines)).toEqual(['-', 2, '-'])
  })
  it('Rabatt als erste Zeile des Bons gehört zum Artikel danach', () => {
    const r = linkLines([D('Rabatt', -50, 'unclear'), L('Butter', 249)])
    expect([r[0]!.parentIndex, r[0]!.source]).toEqual([1, 'position'])
  })
  it('Händler mit Rabatt-vor-Artikel: Modell und Aufbau einig -> danach', () => {
    const lines = [D('Rabatt 20%', -50, 'next'), L('Butter', 249), D('Aktion', -30, 'next'), L('Kaffee', 499), L('Brot', 199)]
    expect(parents(lines)).toEqual([1, '-', 3, '-', '-'])
  })
  it('bekannter Händleraufbau entscheidet, wenn das Modell unsicher ist', () => {
    const lines = [L('Brot', 199), D('Aktion', -30, 'unclear'), L('Kaffee', 499)]
    expect(parents(lines, 'next')).toEqual(['-', 2, '-'])
  })
})

describe('linkLines: mehrdeutig -> zum Nachsehen', () => {
  it('ohne Prozent, ohne Modellhinweis, ohne bekannten Aufbau', () => {
    const r = linkLines([L('Brot', 199, 'item', null, { categoryId: 4 }), D('Rabatt', -30, 'unclear'), L('Kaffee', 499, 'item', null, { categoryId: 6 })])
    expect(r[1]).toEqual({ parentIndex: null, scope: 'open', source: null, candidates: [0, 2], suggestion: null })
  })
  it('Modell sagt danach, alle sicheren Rabatte des Bons stehen davor -> nachfragen, Vorschlag davor', () => {
    const lines = [
      L('TESTMILCH 1,5% 1L', 115), D('Rabatt 5%', -6),
      L('RAEUCHERLACHS 200G', 699, 'item', null, { categoryId: 2 }), D('Rabatt 10%', -70),
      L('SCHOKOKUGELN 200G', 99, 'item', null, { categoryId: 5 }), D('Rabatt', -64, 'next'),
      L('KNOBLAUCH GRANULIERT', 229, 'item', null, { categoryId: 8 }),
    ]
    const r = linkLines(lines)
    expect(r[5]).toEqual({ parentIndex: null, scope: 'open', source: null, candidates: [4, 6], suggestion: 4 })
  })
  it('eine Antwort genügt pro Bon: widerspricht der Nutzer dem Modell, entscheidet für den Rest der Aufbau', () => {
    const lines = [
      L('H-Milch', 115), D('Rabatt 5%', -6),
      L('Schokokugeln', 99, 'item', null, { categoryId: 5 }), D('Rabatt', -64, 'next', { manual: { parentIndex: 2, scope: 'item' } }),
      L('Knoblauch', 229, 'item', null, { categoryId: 8 }), L('Fruchtjoghurt', 99, 'item', null, { categoryId: 3 }), D('Rabatt', -64, 'next'),
      L('Schalotten', 129, 'item', null, { categoryId: 1 }),
    ]
    const r = linkLines(lines)
    expect([r[6]!.parentIndex, r[6]!.source]).toEqual([5, 'layout'])
  })
  it('gleiche Kategorie davor und danach: keine Rückfrage, Auswertung stimmt so oder so', () => {
    const r = linkLines([L('Gouda', 229, 'item', null, { categoryId: 3 }), D('Rabatt', -30, 'unclear'), L('Butter', 249, 'item', null, { categoryId: 3 })])
    expect([r[1]!.scope, r[1]!.source]).toEqual(['item', 'same_category'])
  })
  it('Modell sagt „ganzer Einkauf“ mitten im Bon ohne Prozent: nachfragen, Vorschlag ganzer Einkauf', () => {
    const r = linkLines([L('Brot', 199), D('Coupon', -50, 'receipt'), L('Kaffee', 499)])
    expect(r[1]).toEqual({ parentIndex: null, scope: 'open', source: null, candidates: [0, 2], suggestion: 'receipt' })
  })
})

describe('linkLines: Bon-Rabatt, benannter Artikel, Pfand', () => {
  it('Coupon über den Einkauf: Prozent passt zur Summe aller Artikel', () => {
    const r = linkLines([L('Brot', 1000), L('Käse', 2000), D('Coupon 10%', -300, 'receipt')])
    expect(r[2]!.scope).toBe('receipt')
  })
  it('Coupon größer als der letzte Artikel am Bon-Ende gilt für den Einkauf', () => {
    const r = linkLines([L('Brot', 1000), L('Käse', 249), D('Coupon', -500, 'unclear')])
    expect([r[2]!.scope, r[2]!.source]).toEqual(['receipt', 'position'])
  })
  it('Coupon ohne Prozent am Ende, Modell sagt ganzer Einkauf', () => {
    const r = linkLines([L('Brot', 1000), L('Käse', 2000), D('Coupon', -200, 'receipt')])
    expect([r[2]!.scope, r[2]!.source]).toEqual(['receipt', 'model'])
  })
  it('RABATT 10% GOUDA am Bon-Ende findet den Gouda weiter oben', () => {
    const lines = [L('GOUDA JUNG SCHEIBEN', 229), L('VOLLMILCH 3,5% 1L', 238, 'item', null, { quantity: 2 }), L('ERDN.FL. 200G', 299), D('RABATT 10% GOUDA', -23)]
    expect(parents(lines)).toEqual(['-', '-', '-', 0])
  })
  it('Storno einer Zeile hebt den Artikel auf', () => {
    expect(parents([L('MILCH 1,5%', 115), L('BROT', 229), D('MILCH 1,5%', -115, 'unclear')])).toEqual(['-', '-', 0])
  })
  it('Pfand mit Mengenzeile gehört zum Getränk darüber', () => {
    expect(parents([L('Apfelschorle 6x0,75', 354), P('12345678 Pfand', 150), L('Kochtopf 24cm', 1499)])).toEqual(['-', 0, '-'])
  })
  it('Leergut hat keinen Artikel', () => {
    const r = linkLines([L('MINERALW. 6X1,5L', 294), P('PFAND 6X0,25', 150), L('LEERGUT', -75, 'deposit_return')])
    expect([r[1]!.parentIndex, r[2]!.scope]).toEqual([0, null])
  })
  it('Pfand ist nie offen, auch ohne Artikel davor', () => {
    const r = linkLines([P('PFAND', 25, 'unclear')])
    expect([r[0]!.scope, r[0]!.source]).toEqual(['receipt', 'position'])
  })
})

describe('refHint', () => {
  const kinds: LineKind[] = ['item', 'deposit', 'discount', 'item', 'item', 'discount']
  it('rechnet den Index des Modells in eine Richtung um', () => {
    expect(refHint(kinds, 2, 0, false)).toEqual({ hint: 'previous', target: null }) // über die Pfandzeile hinweg
    expect(refHint(kinds, 2, 3, false)).toEqual({ hint: 'next', target: null })
    expect(refHint(kinds, 5, 0, false)).toEqual({ hint: 'line', target: 0 })
    expect(refHint(kinds, 5, null, true)).toEqual({ hint: 'receipt', target: null })
    expect(refHint(kinds, 5, null, false)).toEqual({ hint: 'unclear', target: null })
    expect(refHint(kinds, 2, 1, false)).toEqual({ hint: 'unclear', target: null }) // zeigt auf Pfand statt Artikel
    expect(refHint(kinds, 0, null, false)).toEqual({ hint: null, target: null }) // Artikel haben keinen Bezug
  })
  it('ein vom Modell genannter Artikel weiter oben gilt, wenn der Betrag passt', () => {
    const lines = [L('Schafskäse', 229), L('Brot', 300), L('Wurst', 299), D('Rabatt 10%', -23, 'line', { refTarget: 0 })]
    expect(parents(lines)).toEqual(['-', '-', '-', 0])
    const wrong = [L('Schafskäse', 229), L('Brot', 300), L('Wurst', 299), D('Rabatt 10%', -50, 'line', { refTarget: 0 })]
    expect(linkLines(wrong)[3]!.scope).toBe('open')
  })
})

describe('allocate', () => {
  it('verteilt centgenau nach Anteil', () => {
    expect(allocate(-300, [1000, 2000])).toEqual([-100, -200])
    expect(allocate(-100, [1, 1, 1])).toEqual([-34, -33, -33])
    expect(allocate(-7, [2007, 199, 129]).reduce((a, b) => a + b, 0)).toBe(-7)
  })
})

describe('attributeAmounts', () => {
  const A = (id: number, kind: LineKind, cents: number, categoryId: number | null, parentId: number | null = null, linkScope: AmountLine['linkScope'] = null): AmountLine => ({
    id, receiptId: 1, kind, priceCents: cents, categoryId, parentId, linkScope,
  })
  const sum = (s: { cents: number }[]) => s.reduce((a, b) => a + b.cents, 0)
  it('Rabatt zählt in der Kategorie seines Artikels, Pfand getrennt', () => {
    const lines = [A(1, 'item', 2007, 2), A(2, 'discount', -302, null, 1, 'item'), A(3, 'item', 169, 6), A(4, 'deposit', 25, null, 3, 'item'), A(5, 'discount', -8, null, 3, 'item')]
    const s = attributeAmounts(lines, { deposits: 'separate', receiptDiscounts: 'allocate' })
    expect(s.filter((x) => x.bucket === 'spend').map((x) => [x.categoryId, x.cents])).toEqual([[2, 1705], [6, 161]])
    expect(s.find((x) => x.bucket === 'deposit')!.cents).toBe(25)
    expect(sum(s)).toBe(2007 - 302 + 169 + 25 - 8)
  })
  it('Pfand beim Getränk (Option, nicht Standard)', () => {
    const s = attributeAmounts([A(3, 'item', 169, 6), A(4, 'deposit', 25, null, 3, 'item')], { deposits: 'with_item', receiptDiscounts: 'allocate' })
    expect(s).toEqual([{ receiptId: 1, itemId: 3, categoryId: 6, bucket: 'spend', cents: 194, savedCents: 0, excluded: false }])
  })
  it('offener Rabatt zählt als unklassifiziert, Bon-Rabatt anteilig', () => {
    const lines = [A(1, 'item', 1000, 4), A(2, 'item', 2000, 3), A(3, 'discount', -300, null, null, 'receipt'), A(4, 'discount', -50, null, null, 'open')]
    const s = attributeAmounts(lines)
    expect(s.map((x) => [x.categoryId, x.cents])).toEqual([[null, -50], [4, 900], [3, 1800]])
    expect(sum(s)).toBe(2650)
  })
  it('Leergut ist Pfand-Saldo, keine Ausgabe', () => {
    const s = attributeAmounts([A(1, 'item', 500, 1), A(2, 'deposit_return', -75, null)])
    expect(s.map((x) => [x.bucket, x.cents])).toEqual([['deposit', -75], ['spend', 500]])
  })
  it('erkennt Stornozeilen, die nicht als Ersparnis zählen', () => {
    expect(isStorno(-115, 115)).toBe(true)
    expect(isStorno(-30, 115)).toBe(false)
    expect(isStorno(-30, null)).toBe(false)
  })
})

describe('Überlappung mit Zeilenarten', () => {
  const l = (rawText: string, priceCents: number, kind: LineKind = 'item'): Line => ({ rawText, priceCents, readStatus: 'ok', kind })
  it('"Rabatt 5%" und "Rabatt 10%" mit gleichem Betrag sind nicht dieselbe Zeile', () => {
    expect(sameLine(l('Rabatt 5%', -10, 'discount'), l('Rabatt 10%', -10, 'discount'))).toBe(false)
    expect(sameLine(l('Rabatt', -64, 'discount'), l('Rabatt 5%', -64, 'discount'))).toBe(false)
  })
  it('verschiedene Zeilenarten sind nie dieselbe Zeile', () => {
    expect(sameLine(l('PFAND', 25, 'deposit'), l('PFAND', 25, 'item'))).toBe(false)
  })
  it('gleiche Rabattzeile an der Schnittkante wird als Wiederholung erkannt, zählt aber nicht als Beleg', () => {
    const a = [l('KRAEUTERQUARK 300G', 169), l('Rabatt 5%', -8, 'discount')]
    const b = [l('Rabatt 5%', -8, 'discount'), l('TESTMILCH 1,5% 1L', 115)]
    expect(findOverlap(a, b)).toEqual({ skipNext: 1, dropPrevLast: false, matchedItems: 0 })
  })
  it('Artikel mit Pfand auf beiden Fotos: zwei Zeilen, ein Artikel als Beleg', () => {
    const a = [l('KARTOFFELCHIPS', 169), l('Rabatt 10%', -17, 'discount'), l('ORANGENSAFT 1L FL', 169), l('EW-PFAND 0,25', 25, 'deposit')]
    const b = [l('ORANGENSAFT 1L FL', 169), l('EW-PFAND 0,25', 25, 'deposit'), l('Rabatt 5%', -8, 'discount')]
    expect(findOverlap(a, b)).toEqual({ skipNext: 2, dropPrevLast: false, matchedItems: 1 })
  })
})

describe('Fotogrenze', () => {
  it('Rabatt oben auf Foto 2, Artikel nur als Überlappung dort: Bezug auf die sichtbare Zeile von Foto 1', () => {
    const photo1 = [L('KARTOFFELCHIPS PAPRIKA', 169), D('Rabatt 10%', -17), L('ORANGENSAFT 1L FL', 169)]
    const photo2 = [L('ORANGENSAFT 1L FL', 169), P('EW-PFAND 0,25', 25), D('Rabatt 5%', -8), L('KRAEUTERQUARK 300G', 169), D('Rabatt 5%', -8)]
    // Modell auf Foto 2: belongsTo = 0 (die Überlappungskopie) -> Richtung "previous"
    expect(refHint(photo2.map((l) => l.kind), 2, 0, false).hint).toBe('previous')
    const overlap = findOverlap(
      photo1.map((l) => ({ ...l, readStatus: 'ok' as const })),
      photo2.map((l) => ({ ...l, readStatus: 'ok' as const })),
    )
    expect([overlap.skipNext, overlap.matchedItems]).toEqual([1, 1])
    const visible = [...photo1, ...photo2.slice(overlap.skipNext)]
    expect(parents(visible)).toEqual(['-', 0, '-', 2, 2, '-', 5])
  })
  it('Schnitt genau zwischen Artikel und Rabatt, keine Überlappung', () => {
    const visible = [L('Testfisch Filet', 699), /* Foto 2: */ D('Preisvorteil', -100, 'unclear'), L('Speck Wuerfel', 179), D('Kundenkarte Rabatt', -30)]
    // Modell auf Foto 2 sieht keinen Artikel darüber (unclear); der letzte Rabatt ist eindeutig "davor" -> Aufbau
    expect(parents(visible)).toEqual(['-', 0, '-', 2])
  })
})

describe('Ausschließen (attribute)', () => {
  // Erfundener Bon: Hähnchen mit Rabatt, Wasser mit Pfand und Preisvorteil, Joghurt, Leergut, Coupon auf den Einkauf.
  const L = (id: number, kind: LineKind, cents: number, extra: Partial<AmountLine> = {}): AmountLine => ({
    id,
    receiptId: 1,
    kind,
    priceCents: cents,
    categoryId: kind === 'item' ? 1 : null,
    parentId: null,
    linkScope: null,
    ...extra,
  })
  const bon = (water: Partial<AmountLine> = {}, all: Partial<AmountLine> = {}): AmountLine[] =>
    [
      L(1, 'item', 998),
      L(2, 'discount', -200, { parentId: 1, linkScope: 'item' }),
      L(3, 'item', 294, water),
      L(4, 'deposit', 150, { parentId: 3, linkScope: 'item' }),
      L(5, 'discount', -44, { parentId: 3, linkScope: 'item' }),
      L(6, 'item', 99),
      L(7, 'deposit_return', -75),
      L(8, 'discount', -50, { linkScope: 'receipt' }),
    ].map((l) => ({ ...l, ...all }))
  const total = (lines: AmountLine[]) => lines.reduce((n, l) => n + l.priceCents, 0)

  it('lässt ohne Ausgeschlossenes alles zählen', () => {
    const a = attribute(bon())
    expect(a.shares.every((s) => !s.excluded)).toBe(true)
    expect(a.excludedCents.size).toBe(0)
    expect(a.fullyExcluded.size).toBe(0)
    // gespart: 2,00 + 0,44 + Coupon 0,50
    expect(a.shares.reduce((n, s) => n + s.savedCents, 0)).toBe(294)
  })

  it('schließt Rabatt, Pfand und den Coupon-Anteil mit dem Artikel aus', () => {
    const a = attribute(bon({ excluded: true }))
    const water = a.shares.find((s) => s.itemId === 3)!
    // 2,94 − 0,44 Preisvorteil − 0,11 Anteil am Coupon (nach 7,98 / 2,50 / 0,99, größte Reste)
    expect(water).toMatchObject({ cents: 239, excluded: true, savedCents: 55 })
    expect(a.shares.filter((s) => s.excluded && s.bucket === 'deposit').map((s) => s.cents)).toEqual([150])
    expect([...a.excludedCents]).toEqual([
      [3, 294],
      [4, 150],
      [5, -44],
      [8, -11],
    ])
    // Was zählt plus was ausgeschlossen ist, ergibt weiter genau die Zeilen-Summe.
    expect(a.shares.reduce((n, s) => n + s.cents, 0)).toBe(total(bon()))
    expect(a.shares.filter((s) => !s.excluded).reduce((n, s) => n + s.cents, 0)).toBe(total(bon()) - (294 + 150 - 44 - 11))
    expect(a.shares.filter((s) => !s.excluded).reduce((n, s) => n + s.savedCents, 0)).toBe(294 - 55)
    expect(a.fullyExcluded.size).toBe(0)
  })

  it('schließt mit dem Schalter am Bon alles aus, auch Leergut und offene Rabatte', () => {
    const lines = [...bon({}, { receiptExcluded: true }), L(9, 'discount', -30, { linkScope: 'open', receiptExcluded: true })]
    const a = attribute(lines)
    expect(a.fullyExcluded).toEqual(new Set([1]))
    expect(a.shares.every((s) => s.excluded)).toBe(true)
    expect([...a.excludedCents.values()].reduce((n, c) => n + c, 0)).toBe(total(lines))
    expect(a.excludedCents.size).toBe(lines.length)
  })

  it('schließt einen Bon ganz aus, wenn alle Artikel ausgeschlossen sind', () => {
    const lines = bon({}, { excluded: true })
    const a = attribute(lines)
    expect(a.fullyExcluded).toEqual(new Set([1]))
    expect(a.shares.every((s) => s.excluded)).toBe(true)
    // ohne Artikel (nur Leergut) ist ein Bon nie „ganz ausgeschlossen“
    expect(attribute([L(1, 'deposit_return', -75)]).fullyExcluded.size).toBe(0)
  })

  it('schließt einen Bon-Rabatt ohne Artikel mit positivem Betrag nur mit dem ganzen Bon aus', () => {
    const lines = [L(1, 'item', 0, { excluded: true }), L(2, 'item', 0), L(3, 'discount', -50, { linkScope: 'receipt' })]
    const a = attribute(lines)
    expect(a.shares.find((s) => s.bucket === 'receipt_discount')).toMatchObject({ cents: -50, excluded: false })
    expect(a.excludedCents.has(3)).toBe(false)
  })
})
