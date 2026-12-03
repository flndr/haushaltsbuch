// Zeitraum der Auswertung (PLAN.md Abschnitt 25). Er steht in der Adresse (?von&bis), damit er beim Wechsel
// zwischen Übersicht, Positionen, Bons und Gesundheit erhalten bleibt und Zurück, Neuladen und Lesezeichen
// funktionieren. Geändert wird er nur im Kopf (Zeitraum-Panel, ‹ ›). Das Layout merkt sich den zuletzt gesehenen
// Zeitraum für diesen Tab (sessionStorage), damit Seiten ohne Zeitraum ihn weitergeben. Rechnen und Namen:
// shared/period.ts; die Monate mit Bons (`GET /months`) hält `useMonths` einmal für alle.
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { useSearchParams } from 'react-router'
import type { MonthTotal } from '../../shared/types.ts'
import { isIsoDate } from '../../shared/positions.ts'
import { firstMonthOf, periodOf, periodRange, quickRange, type Period, type PeriodContext, type Range } from '../../shared/period.ts'
import { api } from './api.ts'
import { isoDate } from './format.ts'

export type { Period, PeriodContext, QuickId, Range } from '../../shared/period.ts'
export { capitalize, periodOf, periodPhrase, periodRange, periodTitle } from '../../shared/period.ts'

/** Heute als YYYY-MM-DD in lokaler Zeit. */
export function today(): string {
  return isoDate(new Date())
}

/** Zeitraum aus der Adresse; null, wenn er fehlt oder ungültig ist. */
export function readRange(params: URLSearchParams): Range | null {
  const from = params.get('von')
  const to = params.get('bis')
  return isIsoDate(from) && isIsoDate(to) && from <= to ? { from, to } : null
}

/** "von=…&bis=…" */
export function rangeSearch(r: Range): string {
  return `von=${r.from}&bis=${r.to}`
}

// ---- Monate mit Bons (GET /months): einmal geladen, für Kopf, Panel und Seiten ------------------------

let months: MonthTotal[] | null = null
let monthsFailed = false
let loading: Promise<void> | null = null
const listeners = new Set<() => void>()

/** Lädt die Monate (neu); Fehler bleiben still – ohne Monate gibt es nur kein „Alles“ und kein Blättern zurück. */
export function loadMonths(): Promise<void> {
  if (loading) return loading
  loading = api.months().then(
    (m) => {
      months = m
      monthsFailed = false
      loading = null
      for (const l of listeners) l()
    },
    () => {
      monthsFailed = true
      loading = null
      for (const l of listeners) l()
    },
  )
  return loading
}

/** Sind die Monate da oder ging das Laden schief? (Wer auf sie wartet, wartet dann nicht weiter.) */
export function useMonthsSettled(): boolean {
  const m = useMonths()
  const failed = useSyncExternalStore(subscribe, () => monthsFailed)
  return m !== null || failed
}

/** Adresse der Bon-Liste mit allen Bons: `?zeitraum=alles`, die Liste setzt daraus den Zeitraum „Alles“. */
export const ALL_RECEIPTS = '/bons?zeitraum=alles'

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** Monate mit Bons und ihre Ausgaben; null, solange sie nicht geladen sind. */
export function useMonths(): MonthTotal[] | null {
  const m = useSyncExternalStore(subscribe, () => months)
  useEffect(() => {
    if (!months) void loadMonths()
  }, [])
  return m
}

/** Heute und der erste Monat mit Bons: damit erkennt die App „Letzte 12 Monate“ und „Alles“ und weiß, wie weit ‹ › gehen. */
export function usePeriodContext(): PeriodContext {
  const m = useMonths()
  const now = today()
  return { today: now, firstMonth: firstMonthOf(m, now) }
}

// ---- Gemerkt für diesen Tab ------------------------------------------------------------------------------

const KEY = 'hb-period'
let remembered: Range | null = null

/** Der laufende Monat. */
export function currentMonth(): Range {
  return quickRange('thisMonth', { today: today(), firstMonth: null })
}

/** Zuletzt gesehener Zeitraum (Links, Seiten ohne Zeitraum in der Adresse), sonst der laufende Monat. */
export function rememberedRange(): Range {
  if (!remembered) {
    try {
      const raw = sessionStorage.getItem(KEY)
      if (raw) remembered = readRange(new URLSearchParams(raw))
    } catch {
      // ohne sessionStorage (privates Fenster): nur im Speicher
    }
  }
  return remembered ?? currentMonth()
}

export function rememberRange(r: Range): void {
  if (remembered && remembered.from === r.from && remembered.to === r.to) return
  remembered = r
  try {
    sessionStorage.setItem(KEY, rangeSearch(r))
  } catch {
    // egal, dann nur für diesen Seitenaufruf
  }
}

// ---- In der Adresse ------------------------------------------------------------------------------------

/**
 * Zeitraum aus der Adresse (sonst der gemerkte) und `setRange`, das ihn ändert und dabei den Verlaufseintrag
 * ersetzt – die übrigen Parameter (Filter der Positionen, Suche der Bons) bleiben. Schreibt nichts von selbst.
 */
export function useRange() {
  const [params, setParams] = useSearchParams()
  const fromUrl = readRange(params)
  const range = fromUrl ?? rememberedRange()
  const setRange = useCallback(
    (r: Range) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          next.set('von', r.from)
          next.set('bis', r.to)
          return next
        },
        { replace: true },
      ),
    [setParams],
  )
  return { range, missing: fromUrl === null, setRange }
}

/**
 * Zeitraum der Seite aus der Adresse. Fehlt er, gilt der zuletzt gesehene (oder der laufende Monat) und wird
 * ohne neuen Verlaufseintrag in die Adresse geschrieben. `period` erkennt auch „Letzte 12 Monate“ und „Alles“.
 */
export function usePeriod() {
  const { range, missing, setRange } = useRange()
  const ctx = usePeriodContext()

  useEffect(() => {
    if (missing) setRange(range)
    else rememberRange(range)
  }, [missing, range.from, range.to, setRange]) // eslint-disable-line react-hooks/exhaustive-deps

  const period: Period = periodOf(range, ctx)
  return {
    from: range.from,
    to: range.to,
    period,
    setRange,
    setPeriod: (p: Period) => setRange(periodRange(p)),
  }
}
