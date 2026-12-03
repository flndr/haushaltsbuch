// Logik der Positionen-Seite, mit erfundenen Positionen.
import { describe, expect, it } from 'bun:test'
import {
  activeFilterCount,
  applyQuick,
  clearFilters,
  effectiveSort,
  emptyQuery,
  facets,
  filterRows,
  groupRows,
  listTitle,
  monthRange,
  normalizeSearch,
  parseAmount,
  parseQuery,
  previousMonth,
  quickActive,
  sortGroups,
  sortRows,
  summarize,
  toggleSort,
  toSearch,
  withQuery,
  healthFilterOf,
  rowHealth,
  byDay,
  dayGroups,
  selectionParts,
  sortChoices,
} from './positions.ts'
import type { ItemRow } from './types.ts'

const NOV = { von: '2026-11-01', bis: '2026-11-30' }
const TODAY = '2026-11-28'

let nextId = 1
function row(p: Partial<ItemRow> & { name: string; paidCents: number }): ItemRow {
  const price = p.priceCents ?? p.paidCents - (p.discountCents ?? 0)
  return {
    id: p.id ?? nextId++,
    receiptId: 1,
    kind: 'item',
    date: '2026-11-10',
    dateFromUpload: false,
    merchant: 'Testmarkt',
    rawText: p.name.toUpperCase(),
    ruleKey: p.name.toUpperCase(),
    quantity: null,
    priceCents: price,
    discountCents: 0,
    cancelled: false,
    depositCents: 0,
    categoryId: 1,
    readStatus: 'ok',
    nameSource: 'printed',
    health: null,
    suggestedHealth: null,
    healthConfidence: null,
    suggestedCategoryId: null,
    confidence: null,
    productType: null,
    excluded: null,
    ...p,
  } as ItemRow
}

const rows: ItemRow[] = [
  row({ id: 1, receiptId: 1, name: 'Seelachsfilet', paidCents: 449, discountCents: -50, categoryId: 2, merchant: 'Markt Nord' }),
  row({ id: 2, receiptId: 1, name: 'Hafer-Drink', paidCents: 139, categoryId: 3, merchant: 'Markt Nord', ruleKey: 'HAFER DRINK' }),
  row({ id: 3, receiptId: 2, name: 'Hafer-Drink', paidCents: 278, quantity: 2, categoryId: 3, merchant: 'Laden Süd', date: '2026-11-20', ruleKey: 'HAFER DRINK' }),
  row({ id: 4, receiptId: 2, name: 'Crème fraîche', paidCents: 89, categoryId: null, merchant: 'Laden Süd', date: '2026-11-20' }),
  row({ id: 5, receiptId: 3, name: 'Rinderbraten', paidCents: 2450, discountCents: -350, categoryId: 2, merchant: null, date: '2026-11-28', dateFromUpload: true, readStatus: 'uncertain' }),
  row({ id: 6, receiptId: 4, name: 'Rabatt', kind: 'discount', priceCents: -30, paidCents: -30, categoryId: null, date: '2026-11-05' }),
  row({ id: 7, receiptId: 5, name: 'Superbenzin', paidCents: 6120, categoryId: 10, merchant: 'Tankstelle', date: '2026-10-30' }),
]

describe('Adresse', () => {
  it('liest und schreibt den Zustand, Standardwerte bleiben weg', () => {
    const q = parseQuery('von=2026-11-01&bis=2026-11-30&kat=2&kat=ohne&haendler=Markt+Nord&suche=fisch&min=5&max=20,50&nur=rabatt&gruppe=produkt&sort=-anzahl', NOV)
    expect(q).toMatchObject({ kat: ['2', 'ohne'], haendler: ['Markt Nord'], suche: 'fisch', min: '5', max: '20,50', nur: ['rabatt'], gruppe: 'produkt', sort: '-anzahl' })
    expect(toSearch(q)).toBe('von=2026-11-01&bis=2026-11-30&kat=2&kat=ohne&haendler=Markt+Nord&suche=fisch&min=5&max=20%2C50&nur=rabatt&gruppe=produkt&sort=-anzahl')
    expect(parseQuery(toSearch(q), NOV)).toEqual(q)
    expect(toSearch(emptyQuery(NOV))).toBe('von=2026-11-01&bis=2026-11-30')
    expect(toSearch(withQuery(emptyQuery(NOV), { sort: '-datum' }))).toBe('von=2026-11-01&bis=2026-11-30')
    expect(toSearch(q, true)).toBe('von=2026-11-01&bis=2026-11-30')
  })

  it('ignoriert Ungültiges still', () => {
    const q = parseQuery('von=2026-12-01&bis=2026-11-01&kat=abc&kat=99&kat=2&nur=quatsch&min=fünf&gruppe=monat&sort=-summe', NOV, new Set([2]))
    expect(q).toEqual({ ...emptyQuery(NOV), kat: ['2'] })
    expect(parseQuery('von=2026-02-30&bis=2026-03-01', NOV)).toMatchObject(NOV)
  })

  it('setzt eine unpassende Sortierung beim Wechsel der Ansicht zurück', () => {
    const q = withQuery(emptyQuery(NOV), { sort: '-betrag' })
    expect(effectiveSort(q)).toBe('-betrag')
    const grouped = withQuery(q, { gruppe: 'produkt' })
    expect(grouped.sort).toBe('')
    expect(effectiveSort(grouped)).toBe('-summe')
  })

  it('sortiert per Spaltenkopf erst in der sinnvollen Richtung, dann umgekehrt', () => {
    const q = emptyQuery(NOV)
    expect(toggleSort(q, 'betrag')).toBe('-betrag')
    expect(toggleSort(q, 'name')).toBe('name')
    expect(toggleSort(q, 'datum')).toBe('datum')
    expect(toggleSort({ ...q, sort: '-betrag' }, 'betrag')).toBe('betrag')
    expect(toggleSort({ ...q, gruppe: 'produkt' }, 'summe')).toBe('summe')
  })

  it('zählt aktive Filter und setzt sie zurück, ohne Zeitraum und Ansicht anzufassen', () => {
    const q = parseQuery('von=2026-11-01&bis=2026-11-30&kat=2&haendler=Markt+Nord&min=1&nur=offen&gruppe=produkt&suche=x', NOV)
    expect(activeFilterCount(q)).toBe(4)
    expect(clearFilters(q)).toEqual({ ...emptyQuery(NOV), gruppe: 'produkt' })
  })
})

describe('Betrag und Suche', () => {
  it('liest Euro-Beträge', () => {
    expect(parseAmount('5')).toBe(500)
    expect(parseAmount('20,5')).toBe(2050)
    expect(parseAmount('1.234,50 €')).toBe(123450)
    expect(parseAmount('2.99')).toBe(299)
    expect(parseAmount('')).toBeNull()
    expect(parseAmount('-3')).toBeNull()
    expect(parseAmount('abc')).toBeNull()
  })

  it('vergleicht ohne Groß-/Kleinschreibung, Akzente und Satzzeichen', () => {
    expect(normalizeSearch('Crème-Fraîche  ')).toBe('creme fraiche')
    expect(normalizeSearch('Süß')).toBe('suß')
    expect(normalizeSearch('Muster\u00ADsa\u200Bft')).toBe('mustersaft')
  })
})

describe('Filtern', () => {
  const q = (s: string) => parseQuery(s, NOV)

  it('filtert nach Zeitraum, Kategorie (ODER), Händler, Betrag nach Rabatt, Produkt und Suche (UND)', () => {
    expect(filterRows(rows, q('')).map((r) => r.id)).toEqual([1, 2, 3, 4, 5, 6])
    expect(filterRows(rows, q('kat=2&kat=ohne')).map((r) => r.id)).toEqual([1, 4, 5, 6])
    expect(filterRows(rows, q('haendler=Unbekannter+Händler')).map((r) => r.id)).toEqual([5])
    expect(filterRows(rows, q('min=4,49&max=24,50')).map((r) => r.id)).toEqual([1, 5])
    expect(filterRows(rows, q('produkt=HAFER+DRINK')).map((r) => r.id)).toEqual([2, 3])
    expect(filterRows(rows, q('suche=creme')).map((r) => r.id)).toEqual([4])
    expect(filterRows(rows, q('suche=hafer+s%C3%BCd')).map((r) => r.id)).toEqual([3])
    expect(filterRows(rows, q('kat=3&haendler=Markt+Nord')).map((r) => r.id)).toEqual([2])
  })

  it('kennt die Besonderheiten', () => {
    expect(filterRows(rows, q('nur=offen')).map((r) => r.id)).toEqual([4, 6])
    expect(filterRows(rows, q('nur=unsicher')).map((r) => r.id)).toEqual([5])
    expect(filterRows(rows, q('nur=rabatt')).map((r) => r.id)).toEqual([1, 5, 6])
    expect(filterRows(rows, q('nur=ohnedatum')).map((r) => r.id)).toEqual([5])
    expect(filterRows(rows, q('nur=offen&nur=unsicher')).map((r) => r.id)).toEqual([4, 5, 6])
  })

  it('zählt je Filtereintrag bei sonst gleichen Filtern', () => {
    const f = facets(rows, q('kat=2&haendler=Markt+Nord'))
    // Kategorien: nur der Händler-Filter wirkt
    expect(Object.fromEntries(f.kat)).toEqual({ '2': 1, '3': 1 })
    // Händler: nur der Kategorie-Filter wirkt
    expect(Object.fromEntries(f.haendler)).toEqual({ 'Markt Nord': 1, 'Unbekannter Händler': 1 })
    expect(f.nur).toEqual({ offen: 0, gesundheit: 0, unsicher: 0, rabatt: 1, ohnedatum: 0 })
  })
})

describe('Gesundheit (PLAN.md Abschnitt 15)', () => {
  const healthRows = [
    row({ id: 11, name: 'Brokkoli', paidCents: 199, health: 'preferred' }),
    row({ id: 12, name: 'Chips', paidCents: 249, health: 'not_preferred' }),
    row({ id: 13, name: 'Babybrei', paidCents: 229, health: 'ignored', categoryId: 9 }),
    row({ id: 14, name: 'Neu', paidCents: 100, health: null }),
    row({ id: 15, name: 'Cola', paidCents: 129, health: 'not_preferred', categoryId: 6 }),
    // offen: das Modell war unsicher, Vorschlag „nicht bevorzugt“
    row({ id: 16, name: 'Fruchtjoghurt', paidCents: 49, health: null, suggestedHealth: 'not_preferred', healthConfidence: 0.6 }),
  ]
  const q = (s: string) => parseQuery(s, NOV)

  it('liest und schreibt gesund=… und filtert (ODER), offen = noch nicht eingestuft', () => {
    const query = q('gesund=nicht&gesund=ignoriert&gesund=quatsch')
    expect(query.gesund).toEqual(['nicht', 'ignoriert'])
    expect(toSearch(query)).toBe('von=2026-11-01&bis=2026-11-30&gesund=nicht&gesund=ignoriert')
    expect(filterRows(healthRows, query).map((r) => r.id)).toEqual([12, 13, 15])
    expect(filterRows(healthRows, q('gesund=offen')).map((r) => r.id)).toEqual([14])
    expect(filterRows(healthRows, q('gesund=bevorzugt&kat=1')).map((r) => r.id)).toEqual([11])
    expect(activeFilterCount(query)).toBe(2)
    expect(clearFilters(query).gesund).toEqual([])
  })

  it('zählt je Einstufung bei sonst gleichen Filtern und nennt die Liste danach', () => {
    expect(facets(healthRows, q('gesund=bevorzugt&kat=1')).gesund).toEqual({ bevorzugt: 1, nicht: 1, ignoriert: 0, pruefen: 1, offen: 1 })
    expect(listTitle(q('gesund=nicht'), String, () => null)).toEqual({ kind: 'Gesundheit', title: 'Nicht bevorzugt' })
    expect(healthFilterOf(null)).toBe('offen')
    expect(healthFilterOf('uncertain')).toBe('pruefen')
  })

  it('offen (Vorschlag, bitte prüfen) ist nicht „noch nicht eingestuft“; auch als Besonderheit', () => {
    expect(filterRows(healthRows, q('gesund=pruefen')).map((r) => r.id)).toEqual([16])
    expect(filterRows(healthRows, q('gesund=offen')).map((r) => r.id)).toEqual([14])
    expect(filterRows(healthRows, q('nur=gesundheit')).map((r) => r.id)).toEqual([16])
    const both = [...healthRows, row({ id: 17, name: 'Unklar', paidCents: 99, categoryId: null, suggestedCategoryId: 4, confidence: 0.5 })]
    expect(filterRows(both, q('nur=offen&nur=gesundheit')).map((r) => r.id)).toEqual([16, 17])
    expect(toSearch(q('nur=gesundheit&gesund=pruefen'))).toBe('von=2026-11-01&bis=2026-11-30&nur=gesundheit&gesund=pruefen')
    expect(rowHealth(healthRows[5]!)).toBe('uncertain')
  })
})

describe('Sortieren und Gruppieren', () => {
  const nov = rows.filter((r) => r.date >= NOV.von)

  it('sortiert nach Datum, Betrag, Rabatt, Name, Kategorie, Händler und Lesung', () => {
    expect(sortRows(nov, '-datum').map((r) => r.id)).toEqual([5, 3, 4, 1, 2, 6])
    expect(sortRows(nov, 'datum').map((r) => r.id)).toEqual([6, 1, 2, 3, 4, 5])
    expect(sortRows(nov, '-betrag').map((r) => r.id)).toEqual([5, 1, 3, 2, 4, 6])
    expect(sortRows(nov, '-rabatt').map((r) => r.id).slice(0, 3)).toEqual([5, 1, 6])
    expect(sortRows(nov, 'name').map((r) => r.name)).toEqual(['Crème fraîche', 'Hafer-Drink', 'Hafer-Drink', 'Rabatt', 'Rinderbraten', 'Seelachsfilet'])
    const rank = (id: number | null) => (id === null ? 99 : [3, 2].indexOf(id))
    expect(sortRows(nov, 'kategorie', { categoryRank: rank }).map((r) => r.id)).toEqual([3, 2, 5, 1, 4, 6])
    expect(sortRows(nov, 'haendler').map((r) => r.id)).toEqual([3, 4, 1, 2, 6, 5])
    expect(sortRows(nov, '-lesung')[0]!.id).toBe(5)
  })

  it('fasst gleiche Bon-Texte zusammen: Stück, Ø-Preis, Spanne, Summe, häufigste Kategorie', () => {
    const groups = groupRows(nov, 'produkt')
    const drink = groups.find((g) => g.key === 'HAFER DRINK')!
    expect(drink).toMatchObject({ label: 'Hafer-Drink', count: 3, receipts: 2, sumCents: 417, avgCents: 139, minUnitCents: 139, maxUnitCents: 139, categoryId: 3, mixedCategories: false, lastDate: '2026-11-20' })
    expect(sortGroups(groups, '-anzahl')[0]!.key).toBe('HAFER DRINK')
    expect(sortGroups(groups, '-summe')[0]!.label).toBe('Rinderbraten')
  })

  it('gruppiert nach Händler', () => {
    const groups = sortGroups(groupRows(nov, 'haendler'), 'name')
    expect(groups.map((g) => [g.label, g.count, g.receipts])).toEqual([
      ['Laden Süd', 2, 1],
      ['Markt Nord', 2, 1],
      ['Testmarkt', 1, 1],
      ['Unbekannter Händler', 1, 1],
    ])
  })

  it('rechnet die Kennzahlen: bezahlt, vor Rabatt, gespart ohne Stornos', () => {
    const storno = row({ name: 'Milch', paidCents: 0, discountCents: -115, cancelled: true })
    expect(summarize([...nov, storno])).toEqual({
      count: 7,
      receipts: 4,
      paidCents: 449 + 139 + 278 + 89 + 2450 - 30,
      grossCents: 499 + 139 + 278 + 89 + 2800 + 115,
      discountCents: -50 - 350 - 30 - 115,
      savedCents: 50 + 350 + 30,
    })
  })
})

describe('Zeitraum, Schnellabfragen und Titel', () => {
  it('kennt Monate und den Vormonat', () => {
    expect(monthRange(2026, 1)).toEqual({ von: '2026-02-01', bis: '2026-02-28' })
    expect(monthRange(2026, -1)).toEqual({ von: '2025-12-01', bis: '2025-12-31' })
    expect(previousMonth(NOV)).toEqual({ von: '2026-10-01', bis: '2026-10-31' })
    expect(previousMonth({ von: '2026-11-01', bis: '2026-11-15' })).toBeNull()
  })

  it('setzt Schnellabfragen und nimmt sie beim zweiten Antippen zurück', () => {
    const base = parseQuery('kat=2', NOV)
    const expensive = applyQuick('teuerste', base, TODAY)
    expect(expensive).toMatchObject({ von: '2026-01-01', bis: '2026-12-31', sort: '-betrag', kat: ['2'] })
    expect(quickActive('teuerste', expensive, TODAY)).toBe(true)
    expect(applyQuick('teuerste', expensive, TODAY)).toMatchObject({ ...NOV, sort: '', kat: ['2'] })

    const frequent = applyQuick('haeufigste', base, TODAY)
    expect(frequent).toMatchObject({ gruppe: 'produkt', sort: '-anzahl' })
    expect(applyQuick('haeufigste', frequent, TODAY)).toMatchObject({ gruppe: '', sort: '' })

    const saved = applyQuick('ersparnis', frequent, TODAY)
    expect(saved).toMatchObject({ gruppe: '', nur: ['rabatt'], sort: '-rabatt' })
    expect(quickActive('haeufigste', saved, TODAY)).toBe(false)

    const open = applyQuick('offen', base, TODAY)
    expect(open.nur).toEqual(['offen', 'gesundheit', 'unsicher'])
    expect(quickActive('offen', open, TODAY)).toBe(true)
    expect(applyQuick('offen', open, TODAY).nur).toEqual([])
  })

  it('benennt die Liste', () => {
    const name = (k: string) => (k === 'ohne' ? 'Unklassifiziert' : `Kategorie ${k}`)
    const product = (k: string) => (k === 'HAFER DRINK' ? 'Hafer-Drink' : null)
    const t = (s: string) => listTitle(parseQuery(s, NOV), name, product)
    expect(t('')).toEqual({ kind: 'Positionen', title: 'Alle Positionen' })
    expect(t('kat=2')).toEqual({ kind: 'Kategorie', title: 'Kategorie 2' })
    expect(t('kat=2&kat=ohne')).toEqual({ kind: 'Kategorien', title: 'Kategorie 2 und Unklassifiziert' })
    expect(t('kat=1&kat=2&kat=3')).toEqual({ kind: 'Kategorien', title: '3 Kategorien' })
    expect(t('produkt=HAFER+DRINK&kat=2')).toEqual({ kind: 'Produkt', title: 'Hafer-Drink' })
    expect(t('produkt=UNBEKANNT')).toEqual({ kind: 'Produkt', title: 'UNBEKANNT' })
  })
})

describe('Ausgeschlossen (PLAN.md Abschnitt 14)', () => {
  const withExcluded: ItemRow[] = [
    ...rows,
    row({ id: 8, receiptId: 6, name: 'Zigaretten', paidCents: 900, categoryId: 13, merchant: 'Markt Nord', excluded: 'item' }),
    row({ id: 9, receiptId: 7, name: 'Bürobedarf', paidCents: 1200, categoryId: 9, merchant: 'Laden Süd', excluded: 'receipt', readStatus: 'uncertain' }),
  ]
  const q = (s: string) => parseQuery(`von=2026-11-01&bis=2026-11-30&${s}`, NOV)

  it('steht in der Adresse, zählt als Filter und wird mit „Alle zurücksetzen“ zurückgesetzt', () => {
    const on = q('ausgeschlossen=1&kat=2')
    expect(on.ausgeschlossen).toBe(true)
    expect(toSearch(on)).toBe('von=2026-11-01&bis=2026-11-30&kat=2&ausgeschlossen=1')
    expect(parseQuery(toSearch(on), NOV)).toEqual(on)
    expect(q('ausgeschlossen=ja').ausgeschlossen).toBe(false)
    expect(activeFilterCount(on)).toBe(2)
    expect(clearFilters(on).ausgeschlossen).toBe(false)
    expect(listTitle(q('ausgeschlossen=1'), () => '', () => null).title).toBe('Ausgeschlossen')
  })

  it('ist ohne Filter unsichtbar, auch in Zählern; mit Filter gibt es nur Ausgeschlossenes', () => {
    expect(filterRows(withExcluded, q('')).map((r) => r.id)).toEqual([1, 2, 3, 4, 5, 6])
    expect(summarize(filterRows(withExcluded, q(''))).paidCents).toBe(summarize(filterRows(rows, q(''))).paidCents)
    const off = facets(withExcluded, q(''))
    expect(off.haendler.get('Markt Nord')).toBe(2)
    expect(off.nur.unsicher).toBe(1)
    expect(off.ausgeschlossen).toBe(2)
    expect(filterRows(withExcluded, q('ausgeschlossen=1')).map((r) => r.id)).toEqual([8, 9])
    expect(summarize(filterRows(withExcluded, q('ausgeschlossen=1'))).paidCents).toBe(2100)
    const on = facets(withExcluded, q('ausgeschlossen=1&haendler=Markt+Nord'))
    expect(on.ausgeschlossen).toBe(1)
    expect(Object.fromEntries(on.haendler)).toEqual({ 'Markt Nord': 1, 'Laden Süd': 1 })
    expect(on.nur.unsicher).toBe(0)
  })
})

describe('Liste in Richtung C: Tage, Sortier-Auswahl, Auswahl in Worten', () => {
  const q = (s: string) => parseQuery(`von=2026-11-01&bis=2026-11-30&${s}`, NOV)

  it('gruppiert nur einzelne, nach Datum sortierte Positionen nach Tagen', () => {
    expect(byDay(q(''))).toBe(true)
    expect(byDay(q('sort=datum'))).toBe(true)
    expect(byDay(q('sort=-betrag'))).toBe(false)
    expect(byDay(q('gruppe=produkt'))).toBe(false)
  })

  it('fasst aufeinanderfolgende Tage zusammen; die Tagessumme zählt auch noch nicht gezeigte Positionen', () => {
    const all = [
      row({ id: 31, name: 'A', paidCents: 100, date: '2026-11-29' }),
      row({ id: 32, name: 'B', paidCents: 250, date: '2026-11-29' }),
      row({ id: 33, name: 'C', paidCents: -40, date: '2026-11-29', kind: 'discount' }),
      row({ id: 34, name: 'D', paidCents: 999, date: '2026-11-27' }),
    ]
    const groups = dayGroups(all.slice(0, 2), all)
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ date: '2026-11-29', sumCents: 310 })
    expect(groups[0]!.rows.map((r) => r.id)).toEqual([31, 32])
    const full = dayGroups(all, all)
    expect(full.map((g) => [g.date, g.rows.length, g.sumCents])).toEqual([
      ['2026-11-29', 3, 310],
      ['2026-11-27', 1, 999],
    ])
    expect(dayGroups([], all)).toEqual([])
  })

  it('bietet die Sortierungen der Ansicht an, eine aus dem Spaltenkopf vorn dazu', () => {
    expect(sortChoices(q(''))[0]).toBe('-datum')
    expect(sortChoices(q('gruppe=haendler'))).toEqual(['-summe', '-anzahl', 'name'])
    expect(sortChoices(q('sort=-haendler'))[0]).toBe('-haendler')
    expect(sortChoices(q('sort=-haendler')).filter((s) => s === '-haendler')).toHaveLength(1)
  })

  it('beschreibt die Auswahl in Worten', () => {
    const name = (k: string) => (k === 'ohne' ? 'Unklassifiziert' : `Kategorie ${k}`)
    const product = (k: string) => (k === 'HAFER DRINK' ? 'Hafer-Drink' : null)
    const parts = (s: string) => selectionParts(q(s), name, product)
    expect(parts('')).toEqual(['alle Positionen'])
    expect(parts('gruppe=produkt&sort=-anzahl')).toEqual(['alle Positionen'])
    expect(parts('kat=2')).toEqual(['Kategorie 2'])
    expect(parts('kat=2&kat=ohne&haendler=Rewe')).toEqual(['Kategorie 2 und Unklassifiziert', 'Rewe'])
    expect(parts('kat=1&kat=2&kat=3&haendler=A&haendler=B&haendler=C')).toEqual(['3 Kategorien', '3 Händler'])
    expect(parts('produkt=HAFER+DRINK&gesund=nicht&gesund=ignoriert')).toEqual(['Hafer-Drink', 'Nicht bevorzugt oder Ignoriert'])
    expect(parts('nur=offen&nur=gesundheit&nur=unsicher')).toEqual(['offen oder unsicher'])
    expect(parts('nur=rabatt&min=2&max=5,50&suche=milch')).toEqual(['Mit Rabatt', '2 bis 5,50 €', '„milch“'])
    expect(parts('max=3')).toEqual(['bis 3 €'])
    expect(parts('ausgeschlossen=1')).toEqual(['Nicht im Haushaltsbuch'])
  })
})
