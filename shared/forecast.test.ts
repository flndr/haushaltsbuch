// Prognosen ohne Modell (forecast.ts) mit erfundenen Käufen: die 24 Fälle des Prototyps
// (data/eval/prototypen/prognosen/proto) und die Ergänzungen für die App.
import { describe, expect, test } from 'bun:test'
import {
  allocate,
  dayNum,
  forecast,
  isoOf,
  nextTrip,
  projectMonth,
  quantile,
  restock,
  shoppingSuggestions,
  tripDays,
  type ForecastLine,
} from './forecast.ts'

/** Erfundene Kategorien: Schlüssel wie in palette.ts, IDs beliebig */
const CATS: Record<string, { id: number; area: 'food' | 'other' }> = {
  'obst-gemuese': { id: 1, area: 'food' },
  'milch-eier': { id: 3, area: 'food' },
  backwaren: { id: 4, area: 'food' },
  'tanken-auto': { id: 10, area: 'other' },
  tabak: { id: 11, area: 'other' },
}
const catId = (key: string) => CATS[key]!.id

let seq = 0
function line(date: string, cents: number, extra: Partial<ForecastLine> & { cat?: string } = {}): ForecastLine {
  const { cat = 'milch-eier', ...rest } = extra
  return {
    itemId: ++seq,
    date,
    kind: 'item',
    merchant: 'Markt A',
    ruleKey: 'X',
    productType: null,
    name: 'X',
    categoryId: CATS[cat]!.id,
    categoryKey: cat,
    area: CATS[cat]!.area,
    units: 1,
    paidCents: cents,
    excluded: false,
    ...rest,
  }
}

/** jeden Tag von `from` bis `to` (einschließlich) */
function everyDay(from: string, to: string, f: (iso: string) => ForecastLine[]): ForecastLine[] {
  const out: ForecastLine[] = []
  for (let d = dayNum(from); d <= dayNum(to); d++) out.push(...f(isoOf(d)))
  return out
}

const isSaturday = (d: string) => new Date(d + 'T00:00:00Z').getUTCDay() === 6

describe('Hilfen', () => {
  test('quantile interpoliert', () => {
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5)
    expect(quantile([10], 0.9)).toBe(10)
  })
  test('allocate verteilt centgenau', () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33])
    expect(allocate(7, [0, 0])).toEqual([0, 0])
  })
})

describe('projectMonth', () => {
  test('gleichmäßige Ausgaben: Hochrechnung = Tagesbetrag × Monatstage, ohne Spanne', () => {
    const lines = everyDay('2026-08-01', '2026-11-20', (d) => [line(d, 1000)])
    const p = projectMonth(lines, '2026-11-20')
    expect(p.status).toBe('ok')
    expect(p.spentCents).toBe(20_000)
    expect(p.daysLeft).toBe(10)
    expect(p.projectedCents).toBe(30_000)
    expect(p.lowCents).toBe(30_000)
    expect(p.highCents).toBe(30_000)
    expect(p.fan).toHaveLength(10)
    expect(p.fan.at(-1)!.mid).toBe(30_000)
  })

  test('klumpig: ein Wocheneinkauf je Woche – 7 Tage Rest enthalten genau einen', () => {
    const lines = everyDay('2026-06-01', '2026-11-23', (d) => (isSaturday(d) ? [line(d, 7000)] : []))
    const p = projectMonth(lines, '2026-11-23')
    expect(p.daysLeft).toBe(7)
    expect(p.projectedCents - p.spentCents).toBe(7000)
    expect(p.highCents - p.lowCents).toBe(0)
  })

  test('klumpig: 2 Tage Rest – meist nichts, manchmal ein Einkauf', () => {
    const lines = everyDay('2026-06-01', '2026-11-28', (d) => (isSaturday(d) ? [line(d, 7000)] : []))
    const p = projectMonth(lines, '2026-11-28')
    expect(p.daysLeft).toBe(2)
    expect(p.projectedCents - p.spentCents).toBe(0) // Median: kein Einkauf
    expect(p.highCents - p.spentCents).toBe(7000) // 90 %: einer
  })

  test('Monatsende: kein Rest, keine Spanne', () => {
    const lines = everyDay('2026-08-01', '2026-11-30', (d) => [line(d, 500)])
    const p = projectMonth(lines, '2026-11-30')
    expect(p.daysLeft).toBe(0)
    expect(p.projectedCents).toBe(p.spentCents)
    expect(p.fan).toHaveLength(0)
  })

  test('zu wenig Daten: unter 14 Tagen keine Hochrechnung, unter 56 „wenig Daten“', () => {
    const few = everyDay('2026-11-20', '2026-11-28', (d) => [line(d, 500)])
    expect(projectMonth(few, '2026-11-28').status).toBe('none')
    const some = everyDay('2026-11-01', '2026-11-20', (d) => [line(d, 500)])
    expect(projectMonth(some, '2026-11-20').status).toBe('little')
  })

  test('Ausgeschlossenes zählt nie, auch nicht im Vergleichszeitraum', () => {
    const lines = everyDay('2026-08-01', '2026-11-20', (d) => [line(d, 1000), line(d, 9999, { excluded: true })])
    const p = projectMonth(lines, '2026-11-20')
    expect(p.spentCents).toBe(20_000)
    expect(p.projectedCents).toBe(30_000)
  })

  test('Vormonat zum gleichen Zeitpunkt und je Kategorie', () => {
    const lines = everyDay('2026-08-01', '2026-11-15', (d) => [line(d, 1000), line(d, 500, { cat: 'tanken-auto' })])
    const p = projectMonth(lines, '2026-11-15')
    expect(p.previous!.month).toBe('2026-10')
    expect(p.previous!.sameDayCents).toBe(15 * 1500)
    expect(p.previous!.totalCents).toBe(31 * 1500)
    expect(p.previous!.complete).toBe(true)
    const milk = p.byCategory.find((c) => c.categoryId === catId('milch-eier'))!
    const fuel = p.byCategory.find((c) => c.categoryId === catId('tanken-auto'))!
    expect(milk.restCents + fuel.restCents).toBe(p.projectedCents - p.spentCents)
    expect(milk.restCents).toBe(15_000)
    expect(fuel.previousCents).toBe(31 * 500)
    expect(fuel.area).toBe('other')
  })

  test('Vormonat unvollständig, wenn die Daten mitten darin beginnen', () => {
    const lines = everyDay('2026-10-10', '2026-11-15', (d) => [line(d, 1000)])
    const p = projectMonth(lines, '2026-11-15')
    expect(p.previous!.complete).toBe(false)
    expect(p.byCategory[0]!.previousCents).toBe(0)
  })

  // ---- Ergänzungen für die App ----

  test('ohne Bons: Grund „no_data“, bisher 0', () => {
    const p = projectMonth([], '2026-11-29')
    expect(p.status).toBe('none')
    expect(p.reason).toBe('no_data')
    expect(p.spentCents).toBe(0)
    expect(p.availableFrom).toBeNull()
  })

  test('unter 14 Tagen: Grund „few_days“ und der Tag, ab dem es eine Hochrechnung gibt', () => {
    const lines = everyDay('2026-11-09', '2026-11-18', (d) => [line(d, 500)])
    const p = projectMonth(lines, '2026-11-18') // 10 Tage seit dem ersten Bon
    expect(p.reason).toBe('few_days')
    expect(p.basisDays).toBe(10)
    // ab dem 14. Tag (22.11.): 14 Tage Daten, 8 Tage Rest → 7 Fenster
    expect(p.availableFrom).toBe('2026-11-22')
    expect(p.spentCents).toBe(10 * 500)
  })

  test('am Monatsanfang zu wenige Vergleichszeiträume: Grund „few_windows“', () => {
    const lines = everyDay('2026-10-15', '2026-11-02', (d) => [line(d, 500)])
    const p = projectMonth(lines, '2026-11-02') // 19 Tage Daten, 28 Tage Rest
    expect(p.status).toBe('none')
    expect(p.reason).toBe('few_windows')
    // Tag k: 19 + k Tage Daten, 28 − k Rest; ab 19 + k − (28 − k) + 1 ≥ 5, also k = 7 → 9.11.
    expect(p.availableFrom).toBe('2026-11-09')
  })

  test('Rabatte ohne Artikel zählen als Ausgabe (wie in der Auswertung)', () => {
    const lines = [...everyDay('2026-08-01', '2026-11-20', (d) => [line(d, 1000)]), line('2026-11-10', -300, { kind: 'discount', categoryId: null, categoryKey: null, area: null })]
    const p = projectMonth(lines, '2026-11-20')
    expect(p.spentCents).toBe(20_000 - 300)
    expect(p.byCategory.find((c) => c.categoryId === null)!.spentCents).toBe(-300)
  })
})

describe('projectMonth mit wiederkehrenden Posten', () => {
  const fuel = (d: string) => line(d, 8000, { ruleKey: 'DIESEL', productType: 'Diesel', cat: 'tanken-auto', merchant: 'Tankstelle' })
  // täglich 10 € Lebensmittel, alle 20 Tage 80 € Diesel
  const series = (start: string) => [
    ...everyDay('2026-06-01', '2026-11-30', (d) => [line(d, 1000)]),
    ...Array.from({ length: 9 }, (_, k) => fuel(isoOf(dayNum(start) + 20 * k))),
  ]
  test('Termin im Rest des Monats: Betrag eingeplant, nicht anteilig verteilt', () => {
    const f = forecast(series('2026-05-28'), '2026-11-20') // Diesel zuletzt 4.11., nächster 24.11.
    const fuelCat = f.month.byCategory.find((c) => c.categoryId === catId('tanken-auto'))!
    expect(f.month.planned).toEqual([{ key: 'pt:diesel', name: 'Diesel', categoryId: catId('tanken-auto'), date: '2026-11-24', cents: 8000 }])
    expect(fuelCat.restCents).toBe(8000)
    expect(f.month.projectedCents).toBe(f.month.spentCents + 10 * 1000 + 8000)
    expect(f.month.fan.find((p) => p.day === 23)!.mid).toBe(f.month.spentCents + 3 * 1000)
    expect(f.month.fan.find((p) => p.day === 24)!.mid).toBe(f.month.spentCents + 4 * 1000 + 8000)
  })
  test('Termin erst im nächsten Monat: kein Diesel im Rest', () => {
    const f = forecast(series('2026-06-05'), '2026-11-20') // zuletzt 12.11., nächster 2.12.
    expect(f.month.planned).toEqual([])
    expect(f.month.byCategory.find((c) => c.categoryId === catId('tanken-auto'))!.restCents).toBe(0)
    expect(f.month.projectedCents - f.month.spentCents).toBe(10 * 1000)
  })
})

describe('restock', () => {
  const milk = (date: string, units: number, extra: Partial<ForecastLine> = {}) =>
    line(date, 115 * units, { ruleKey: 'BIO H MILCH', productType: 'H-Milch', name: 'Bio-H-Milch', units, ...extra })

  test('Menge zählt: 2 Stück alle 7 Tage, zuletzt 3 Stück → reicht etwa 10–11 Tage', () => {
    const lines = [milk('2026-11-01', 2), milk('2026-11-08', 2), milk('2026-11-15', 2), milk('2026-11-22', 3)]
    const [item] = restock(lines, '2026-11-24')
    expect(item!.daysPerUnit).toBe(3.5)
    expect(item!.expectedGapDays).toBe(10.5)
    expect(item!.nextDate).toBe('2026-12-03')
    expect(item!.state).toBe('later')
    expect(item!.medianGapDays).toBe(7)
    expect(item!.typicalUnits).toBe(2)
  })

  test('Zustände: bald fällig, überfällig?, ruht', () => {
    const lines = [milk('2026-11-01', 1), milk('2026-11-08', 1), milk('2026-11-15', 1), milk('2026-11-22', 1)]
    expect(restock(lines, '2026-11-26')[0]!.state).toBe('due')
    expect(restock(lines, '2026-12-04')[0]!.state).toBe('overdue')
    expect(restock(lines, '2027-01-20')[0]!.state).toBe('dormant')
  })

  test('zu wenig Daten unter drei Kauftagen; unregelmäßig bei großer Streuung', () => {
    expect(restock([milk('2026-11-01', 1), milk('2026-11-08', 1)], '2026-11-10')[0]!.state).toBe('few')
    // Viel gekauft und bald wieder, wenig gekauft und lange nicht: Zeitpunkt passt nicht zum Vorrat
    const wild = ['2026-09-01', '2026-09-03', '2026-09-19', '2026-09-21', '2026-10-07', '2026-10-09', '2026-10-25'].map((d, i) =>
      milk(d, i % 2 === 0 ? 4 : 1),
    )
    expect(restock(wild, '2026-10-26')[0]!.state).toBe('irregular')
  })

  test('Zwischeneinkäufe: samstags 4, dienstags 1 Stück – trotzdem regelmäßig', () => {
    const lines: ForecastLine[] = []
    for (let w = 0; w < 8; w++) {
      lines.push(milk(isoOf(dayNum('2026-09-05') + 7 * w), 4), milk(isoOf(dayNum('2026-09-08') + 7 * w), 1))
    }
    const [item] = restock(lines, '2026-10-28') // zuletzt Dienstag, 27.10.
    expect(item!.daysPerUnit).toBeCloseTo(1.4, 1)
    expect(item!.state).not.toBe('irregular')
    // nächster Samstag liegt im erwarteten Zeitfenster
    expect(item!.nextFrom! <= '2026-10-31' && item!.nextTo! >= '2026-10-31').toBe(true)
  })

  test('Lücke: ein Abstand über 2,5 × Median zählt nicht für den Verbrauch', () => {
    const lines = ['2026-10-01', '2026-10-08', '2026-10-15', '2026-10-22', '2026-11-12', '2026-11-19'].map((d) => milk(d, 2))
    const [item] = restock(lines, '2026-11-20')
    expect(item!.purchases[4]!.gapOutlier).toBe(true)
    expect(item!.daysPerUnit).toBe(3.5)
    expect(item!.nextDate).toBe('2026-11-26')
    expect(item!.state).toBe('due')
  })

  test('mehrere Bons am selben Tag sind ein Kauf, die Mengen zählen zusammen', () => {
    const lines = [milk('2026-11-01', 2), milk('2026-11-08', 2, { merchant: 'Markt B', ruleKey: 'BB H MILCH' }), milk('2026-11-08', 2), milk('2026-11-22', 2)]
    const [item] = restock(lines, '2026-11-23')
    expect(item!.purchases).toHaveLength(3)
    expect(item!.purchases[1]!.units).toBe(4)
    expect(item!.purchases[1]!.merchants).toEqual(['Markt B', 'Markt A'])
  })

  test('Produktart fasst verschiedene Bon-Texte zusammen, Bon-Text allein nicht', () => {
    const lines = [
      milk('2026-11-01', 2, { ruleKey: 'BIO H VOLLMILCH', merchant: 'Markt C' }),
      milk('2026-11-08', 2, { ruleKey: 'BB H MILCH', merchant: 'Markt B' }),
      milk('2026-11-15', 2),
    ]
    const byType = restock(lines, '2026-11-16', { group: 'productType' })
    expect(byType).toHaveLength(1)
    expect(byType[0]!.byProductType).toBe(true)
    expect(byType[0]!.ruleKeys).toHaveLength(3)
    const byText = restock(lines, '2026-11-16', { group: 'ruleKey' })
    expect(byText).toHaveLength(3)
    expect(byText.every((i) => i.state === 'few' && !i.byProductType)).toBe(true)
  })

  test('günstigster Händler, Tüten und Ausgeschlossenes', () => {
    const lines = [
      milk('2026-11-01', 1, { merchant: 'Markt C', paidCents: 125 }),
      milk('2026-11-08', 1, { merchant: 'Markt B', paidCents: 109 }),
      milk('2026-11-15', 1),
      line('2026-11-15', 2, { ruleKey: 'BEUTEL' }),
      line('2026-11-16', 999, { ruleKey: 'BABY BODY', excluded: true }),
    ]
    const items = restock(lines, '2026-11-16')
    expect(items.map((i) => i.key)).toEqual(['pt:h-milch'])
    expect(items[0]!.cheapest).toEqual({ merchant: 'Markt B', unitCents: 109 })
  })

  test('Einkaufsliste: Überfälliges nur bis eine Reichweite über dem Termin', () => {
    const lines = [milk('2026-11-01', 1), milk('2026-11-08', 1), milk('2026-11-15', 1), milk('2026-11-22', 1)]
    expect(shoppingSuggestions(restock(lines, '2026-12-04')).length).toBe(1) // 5 Tage drüber
    expect(restock(lines, '2026-12-12')[0]!.state).toBe('overdue')
    expect(shoppingSuggestions(restock(lines, '2026-12-12')).length).toBe(0) // 13 Tage drüber
  })

  test('Tanken und große Beträge sind wiederkehrende Ausgaben, nicht auf der Einkaufsliste', () => {
    const fuel = (d: string) => line(d, 8000, { ruleKey: 'DIESEL', productType: 'Diesel', cat: 'tanken-auto', merchant: 'Tankstelle' })
    const lines = [fuel('2026-10-01'), fuel('2026-10-21'), fuel('2026-11-10'), milk('2026-11-01', 1), milk('2026-11-08', 1), milk('2026-11-15', 1)]
    const items = restock(lines, '2026-11-28')
    expect(items.find((i) => i.key === 'pt:diesel')!.recurring).toBe(true)
    expect(shoppingSuggestions(items).map((i) => i.key)).toEqual(['pt:h-milch'])
  })

  // ---- Ergänzungen für die App ----

  test('Produktart: Groß- und Kleinschreibung und Leerzeichen trennen nicht; Name = jüngste Schreibweise', () => {
    const lines = [milk('2026-11-01', 1, { productType: 'h-milch ' }), milk('2026-11-08', 1), milk('2026-11-15', 1, { productType: 'H-MILCH' })]
    const items = restock(lines, '2026-11-16')
    expect(items).toHaveLength(1)
    expect(items[0]!.name).toBe('H-MILCH')
  })

  test('ohne Produktart nach Bon-Text; Rabatte ohne Artikel sind kein Kauf', () => {
    const lines = [
      line('2026-11-01', 250, { ruleKey: 'BROT', name: 'Brot', cat: 'backwaren' }),
      line('2026-11-02', -50, { kind: 'discount', ruleKey: 'RABATT', categoryId: null, categoryKey: null, area: null }),
    ]
    const items = restock(lines, '2026-11-03')
    expect(items.map((i) => i.key)).toEqual(['rk:BROT'])
    expect(items[0]!.categoryId).toBe(catId('backwaren'))
  })

  test('Reihenfolge der Eingabe egal: Kauftage nach Datum, jüngste Position für die Detailseite', () => {
    const a = milk('2026-11-15', 1)
    const lines = [a, milk('2026-11-01', 1), milk('2026-11-08', 1)]
    const [item] = restock(lines, '2026-11-16')
    expect(item!.purchases.map((p) => p.date)).toEqual(['2026-11-01', '2026-11-08', '2026-11-15'])
    expect(item!.latestItemId).toBe(a.itemId)
    expect(item!.lastDate).toBe('2026-11-15')
  })
})

describe('nextTrip', () => {
  test('samstags Wocheneinkauf → nächster Samstag', () => {
    const lines = everyDay('2026-09-01', '2026-11-28', (d) => {
      const wd = new Date(d + 'T00:00:00Z').getUTCDay()
      if (wd === 6) return [line(d, 9000)]
      if (wd === 3) return [line(d, 600, { merchant: 'Bäckerei' })]
      return []
    })
    const trip = nextTrip(lines, '2026-11-28')!
    expect(trip.date).toBe('2026-12-05')
    expect(trip.weekday).toBe(6)
    expect(trip.medianGapDays).toBe(7)
    expect(trip.lowCents).toBe(9000)
  })

  test('unter vier Einkäufen keine Prognose', () => {
    expect(nextTrip([line('2026-11-21', 9000), line('2026-11-28', 9000)], '2026-11-28')).toBeNull()
    expect(tripDays([line('2026-11-21', 9000), line('2026-11-28', 9000)], '2026-11-28').days).toHaveLength(2)
  })
})

describe('forecast', () => {
  test('Einkaufsliste als Schlüssel, wiederkehrende Ausgaben getrennt, höchstens neun Kauftage in der Antwort', () => {
    const milk = (d: string) => line(d, 115, { ruleKey: 'H MILCH', productType: 'H-Milch' })
    const fuel = (d: string) => line(d, 8000, { ruleKey: 'DIESEL', productType: 'Diesel', cat: 'tanken-auto' })
    const lines = [
      ...Array.from({ length: 12 }, (_, k) => milk(isoOf(dayNum('2026-09-01') + 7 * k))), // bis 17.11.
      fuel('2026-10-01'),
      fuel('2026-10-21'),
      fuel('2026-11-10'),
      line('2026-11-20', 300, { ruleKey: 'BROT', cat: 'backwaren' }),
    ]
    const f = forecast(lines, '2026-11-22')
    expect(f.shopping).toEqual(['pt:h-milch'])
    expect(f.restock.map((i) => i.key)).toEqual(['pt:h-milch', 'rk:BROT'])
    expect(f.recurring.map((i) => i.key)).toEqual(['pt:diesel'])
    const milkItem = f.restock[0]!
    expect(milkItem.purchaseCount).toBe(12)
    expect(milkItem.purchases).toHaveLength(9)
    expect(milkItem.purchases.at(-1)!.date).toBe('2026-11-17')
    expect(f.items).toBe(16)
    expect(f.itemsWithoutProductType).toBe(1)
  })

  test('Ausgeschlossenes ist weder Ausgabe noch Kauf noch wiederkehrend', () => {
    const smokes = (d: string, excluded: boolean) => line(d, 9000, { ruleKey: 'ZIGARETTEN', productType: 'Zigaretten', cat: 'tabak', excluded })
    const lines = [smokes('2026-09-01', true), smokes('2026-10-01', true), smokes('2026-11-01', true), line('2026-11-02', 500)]
    const f = forecast(lines, '2026-11-03')
    expect(f.recurring).toEqual([])
    expect(f.restock.map((i) => i.key)).toEqual(['rk:X'])
    expect(f.month.spentCents).toBe(500)
    expect(f.month.dataFrom).toBe('2026-11-02')
  })

  test('Käufe nach heute zählen nicht', () => {
    const f = forecast([line('2026-11-02', 500), line('2026-11-30', 700)], '2026-11-03')
    expect(f.month.spentCents).toBe(500)
    expect(f.month.lastDataDay).toBe('2026-11-02')
    expect(f.items).toBe(1)
  })
})
