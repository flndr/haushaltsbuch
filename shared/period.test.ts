// Zeitraum der Auswertung (period.ts, PLAN.md Abschnitt 25): Schnellwahlen, Erkennen, Namen, Blättern mit Grenzen
// und die Monate des Panels. Stichtag ist der 03.12.2026, die ersten Bons sind vom Oktober 2025.
import { describe, expect, it } from 'bun:test'
import {
  addMonths,
  capitalize,
  monthKey,
  firstMonthOf,
  panelMonths,
  periodOf,
  periodPhrase,
  periodRange,
  periodTitle,
  quickOf,
  quickRange,
  quickSub,
  rangeText,
  stepPeriod,
  type PeriodContext,
} from './period.ts'

const ctx: PeriodContext = { today: '2026-12-03', firstMonth: '2025-10' }
const empty: PeriodContext = { today: '2026-12-03', firstMonth: null }

describe('Schnellwahlen', () => {
  it('liefern die Daten zum Stichtag', () => {
    expect(quickRange('thisMonth', ctx)).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(quickRange('thisYear', ctx)).toEqual({ from: '2026-01-01', to: '2026-12-31' })
    // zwölf ganze Monate vor dem laufenden – im Dezember nicht dasselbe wie „Dieses Jahr“
    expect(quickRange('last12', ctx)).toEqual({ from: '2025-12-01', to: '2026-11-30' })
    expect(quickRange('all', ctx)).toEqual({ from: '2025-10-01', to: '2026-12-31' })
  })

  it('„Letzte 12 Monate“ im Januar und „Alles“ ohne Bons', () => {
    expect(quickRange('last12', { today: '2027-01-15', firstMonth: null })).toEqual({ from: '2026-01-01', to: '2026-12-31' })
    expect(quickRange('all', empty)).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    // Bons mit einem Datum in der Zukunft verschieben den Anfang nicht hinter den laufenden Monat
    expect(quickRange('all', { today: '2026-12-03', firstMonth: '2027-02' })).toEqual({ from: '2026-12-01', to: '2026-12-31' })
  })

  it('werden an den Daten wiedererkannt – ein Name, ein Haken: der Kalender geht vor', () => {
    // „Dieser Monat“ und „Dieses Jahr“ sind Monat bzw. Jahr (Kachel bzw. „Ganzes Jahr“), keine eigene Wahl
    expect(quickOf({ from: '2026-12-01', to: '2026-12-31' }, ctx)).toBeNull()
    expect(quickOf({ from: '2026-01-01', to: '2026-12-31' }, ctx)).toBeNull()
    expect(quickOf({ from: '2025-12-01', to: '2026-11-30' }, ctx)).toBe('last12')
    expect(quickOf({ from: '2025-10-01', to: '2026-12-31' }, ctx)).toBe('all')
    expect(quickOf({ from: '2026-11-01', to: '2026-11-30' }, ctx)).toBeNull()
    // am nächsten Tag (neuer Monat) ist die alte Wahl nur noch ein eigener Zeitraum
    expect(quickOf({ from: '2025-12-01', to: '2026-11-30' }, { today: '2027-01-02', firstMonth: '2025-10' })).toBeNull()
  })

  it('stimmen mit dem Namen im Kopf überein, auch wo Schnellwahl und Kalender zusammenfallen', () => {
    // Januar: „Letzte 12 Monate“ = das ganze Vorjahr → heißt „2026“, kein Haken an „Letzte 12 Monate“
    const jan: PeriodContext = { today: '2027-01-15', firstMonth: '2025-10' }
    const last12 = quickRange('last12', jan)
    expect(periodTitle(periodOf(last12, jan))).toBe('2026')
    expect(quickOf(last12, jan)).toBeNull()
    // Bons erst ab Januar: „Alles“ im Dezember = das ganze Jahr → heißt „2026“
    const fromJan: PeriodContext = { today: '2026-12-03', firstMonth: '2026-01' }
    const all = quickRange('all', fromJan)
    expect(periodTitle(periodOf(all, fromJan))).toBe('2026')
    expect(quickOf(all, fromJan)).toBeNull()
    // sonst passen Name und Haken
    for (const id of ['last12', 'all'] as const) {
      const r = quickRange(id, ctx)
      expect(periodOf(r, ctx).mode).toBe(id)
      expect(quickOf(r, ctx)).toBe(id)
    }
  })
})

describe('Jahre unter 100 (ohne Date.UTC)', () => {
  it('bleiben vierstellig und werden nicht zu 19xx', () => {
    expect(monthKey(26, 10)).toBe('0026-11')
    expect(addMonths('0026-12', 1)).toBe('0027-01')
    expect(periodRange({ mode: 'month', year: 26, month: 10 })).toEqual({ from: '0026-11-01', to: '0026-11-30' })
    expect(periodRange({ mode: 'month', year: 2024, month: 1 })).toEqual({ from: '2024-02-01', to: '2024-02-29' })
    expect(periodRange({ mode: 'month', year: 2100, month: 1 })).toEqual({ from: '2100-02-01', to: '2100-02-28' })
    expect(periodRange({ mode: 'year', year: 26 })).toEqual({ from: '0026-01-01', to: '0026-12-31' })
  })

  it('ein Tippfehler „0026“ zählt nicht als erster Monat und bläht das Panel nicht auf', () => {
    const months = [
      { month: '0026-11', totalCents: 500 },
      { month: '2026-10', totalCents: 19830 },
      { month: '2026-11', totalCents: 103730 },
    ]
    expect(firstMonthOf(months, '2026-12-03')).toBe('2026-10')
    const years = panelMonths(months, { today: '2026-12-03', firstMonth: '2026-10' })
    expect(years.map((y) => y.year)).toEqual([2026])
    expect(years[0]!.months.map((m) => m.month)).toEqual(['2026-10', '2026-11', '2026-12'])
    // ebenso ein Datum weit in der Zukunft
    expect(firstMonthOf([{ month: '2999-01', totalCents: 1 }], '2026-12-03')).toBeNull()
  })
})

describe('Erkennen und Namen', () => {
  it('Monat, Jahr, letzte 12 Monate, alles, frei', () => {
    expect(periodOf({ from: '2026-11-01', to: '2026-11-30' }, ctx)).toEqual({ mode: 'month', year: 2026, month: 10 })
    expect(periodOf({ from: '2025-01-01', to: '2025-12-31' }, ctx)).toEqual({ mode: 'year', year: 2025 })
    expect(periodOf({ from: '2025-12-01', to: '2026-11-30' }, ctx)).toEqual({ mode: 'last12', from: '2025-12-01', to: '2026-11-30' })
    expect(periodOf({ from: '2025-10-01', to: '2026-12-31' }, ctx)).toEqual({ mode: 'all', from: '2025-10-01', to: '2026-12-31' })
    expect(periodOf({ from: '2026-11-15', to: '2026-12-02' }, ctx)).toEqual({ mode: 'custom', from: '2026-11-15', to: '2026-12-02' })
    // ohne Wissen über die Daten nur Monat, Jahr oder frei
    expect(periodOf({ from: '2025-12-01', to: '2026-11-30' }).mode).toBe('custom')
  })

  it('ein Monat bleibt ein Monat, auch wenn „Alles“ nur ihn umfasst', () => {
    expect(periodOf(quickRange('all', empty), empty).mode).toBe('month')
  })

  it('periodRange ist die Umkehrung', () => {
    for (const r of [
      { from: '2026-02-01', to: '2026-02-28' },
      { from: '2024-01-01', to: '2024-12-31' },
      { from: '2025-12-01', to: '2026-11-30' },
      { from: '2026-11-15', to: '2026-12-02' },
    ])
      expect(periodRange(periodOf(r, ctx))).toEqual(r)
  })

  it('Titel und Wendung im Satz', () => {
    const t = (from: string, to: string) => [periodTitle(periodOf({ from, to }, ctx)), periodPhrase(periodOf({ from, to }, ctx))]
    expect(t('2026-12-01', '2026-12-31')).toEqual(['Dezember 2026', 'im Dezember'])
    expect(t('2026-01-01', '2026-12-31')).toEqual(['2026', 'im Jahr 2026'])
    expect(t('2025-12-01', '2026-11-30')).toEqual(['Letzte 12 Monate', 'in den letzten 12 Monaten'])
    expect(t('2025-10-01', '2026-12-31')).toEqual(['Alles', 'seit Oktober 2025'])
    expect(t('2026-11-15', '2026-12-02')).toEqual(['15.11. – 02.12.2026', 'vom 15.11. bis 02.12.2026'])
    expect(t('2025-12-24', '2026-01-06')).toEqual(['24.12.2025 – 06.01.2026', 'vom 24.12.2025 bis 06.01.2026'])
    expect(capitalize(periodPhrase(periodOf({ from: '2025-10-01', to: '2026-12-31' }, ctx)))).toBe('Seit Oktober 2025')
  })

  it('Zeile „Gewählt“ und Angaben neben den Schnellwahlen', () => {
    expect(rangeText({ from: '2026-12-01', to: '2026-12-31' })).toBe('01.12. – 31.12.2026')
    expect(quickSub('thisMonth', ctx)).toBe('Dezember 2026')
    expect(quickSub('last12', ctx)).toBe('Dez 2025 – Nov 2026')
    expect(quickSub('thisYear', ctx)).toBe('2026')
    expect(quickSub('all', ctx)).toBe('seit Okt 2025')
  })
})

describe('Blättern', () => {
  const month = (key: string) => periodOf({ from: `${key}-01`, to: periodRange({ mode: 'month', year: Number(key.slice(0, 4)), month: Number(key.slice(5, 7)) - 1 }).to }, ctx)

  it('einen Monat vor und zurück, über den Jahreswechsel', () => {
    expect(stepPeriod(month('2026-01'), -1, ctx)).toEqual({ mode: 'month', year: 2025, month: 11 })
    expect(stepPeriod(month('2025-12'), 1, ctx)).toEqual({ mode: 'month', year: 2026, month: 0 })
  })

  it('› endet am laufenden Monat, ‹ am ersten Monat mit Bons', () => {
    expect(stepPeriod(month('2026-12'), 1, ctx)).toBeNull()
    expect(stepPeriod(month('2026-11'), 1, ctx)).toEqual({ mode: 'month', year: 2026, month: 11 })
    expect(stepPeriod(month('2025-10'), -1, ctx)).toBeNull()
    expect(stepPeriod(month('2025-11'), -1, ctx)).toEqual({ mode: 'month', year: 2025, month: 9 })
    // ohne Bons geht es nicht zurück
    expect(stepPeriod(month('2026-12'), -1, empty)).toBeNull()
  })

  it('Jahre: bis zum laufenden und ab dem ersten mit Bons', () => {
    expect(stepPeriod({ mode: 'year', year: 2026 }, 1, ctx)).toBeNull()
    expect(stepPeriod({ mode: 'year', year: 2026 }, -1, ctx)).toEqual({ mode: 'year', year: 2025 })
    expect(stepPeriod({ mode: 'year', year: 2025 }, -1, ctx)).toBeNull()
  })

  it('bei letzten 12 Monaten, allem und eigenem Zeitraum nicht', () => {
    for (const r of [quickRange('last12', ctx), quickRange('all', ctx), { from: '2026-11-15', to: '2026-12-02' }]) {
      const p = periodOf(r, ctx)
      expect(stepPeriod(p, -1, ctx)).toBeNull()
      expect(stepPeriod(p, 1, ctx)).toBeNull()
    }
  })

  it('aus einem Monat außerhalb der Grenzen kommt man zurück', () => {
    expect(stepPeriod(month('2027-03'), -1, ctx)).toEqual({ mode: 'month', year: 2027, month: 1 })
    expect(stepPeriod(month('2027-03'), 1, ctx)).toBeNull()
    expect(stepPeriod(month('2025-01'), 1, ctx)).toEqual({ mode: 'month', year: 2025, month: 1 })
  })
})

describe('Monate im Panel', () => {
  it('neueste Jahre zuerst, Lücken als Monat ohne Betrag, der laufende „läuft“', () => {
    const years = panelMonths(
      [
        { month: '2025-11', totalCents: 8000 },
        { month: '2026-01', totalCents: 9000 },
        { month: '2025-10', totalCents: 7000 },
      ],
      { today: '2026-02-10', firstMonth: '2025-10' },
    )
    expect(years.map((y) => y.year)).toEqual([2026, 2025])
    expect(years[0]!.months).toEqual([
      { month: '2026-01', totalCents: 9000, running: false },
      { month: '2026-02', totalCents: null, running: true },
    ])
    expect(years[1]!.months.map((m) => [m.month, m.totalCents])).toEqual([
      ['2025-10', 7000],
      ['2025-11', 8000],
      ['2025-12', null],
    ])
  })

  it('ohne Bons nur der laufende Monat', () => {
    expect(panelMonths([], empty)).toEqual([{ year: 2026, months: [{ month: '2026-12', totalCents: null, running: true }] }])
  })

  it('erster Monat aus der Liste', () => {
    expect(firstMonthOf([{ month: '2026-03', totalCents: 1 }, { month: '2025-10', totalCents: 2 }], '2026-12-03')).toBe('2025-10')
    expect(firstMonthOf([], '2026-12-03')).toBeNull()
    expect(addMonths('2026-12', 1)).toBe('2027-01')
  })
})
