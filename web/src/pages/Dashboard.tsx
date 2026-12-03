// Übersicht als Dashboard für den Zeitraum im Kopf (Richtung C „Ein Held pro Bildschirm“, docs/DESIGN.md „Bereich
// Übersicht“, PLAN.md Abschnitt 26): oben die Summe des Zeitraums als Held mit dem Schnitt je Monat bzw. der
// Hochrechnung und einem Vergleich, darunter die eine Aufgabe „Zu prüfen“, der Monatsverlauf über die Monate des
// Zeitraums (Antippen wählt den Monat), solange der Zeitraum heute enthält das Diagramm der Prognosen, die
// Kategorien als Kacheln, Gesundheit und Prognosen als kompakte Zeilen und zuletzt „Mehr“ (Händler, Produkte,
// Bons, Positionen, Drucken). Rechenwege und Nebenzahlen (Pfand, gespart, ausgeschlossen, nicht mitgezählt,
// Vorjahr, API-Kosten) stehen hinter dem „i“.
import { useLayoutEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router'
import { addMonths } from '../../../shared/period.ts'
import type { CategoryAmount, ForecastResponse, HealthTrendResponse, MonthProjection, MonthStats, ReceiptSummary, StatsResponse } from '../../../shared/types.ts'
import { api, useLoad } from '../api.ts'
import { ApiCostLine } from '../api-cost.tsx'
import { AREA_LABEL, MONTHS_LONG, MONTHS_SHORT, categoryLookup, dateLong, dateShort, eur, eurNum, eurShort, pad2, plural, type CategoryLookup } from '../format.ts'
import { healthPercents } from '../health-ui.tsx'
import { periodPhrase, periodTitle, today, usePeriod, type Period, type Range } from '../period.ts'
import { ProjectionCap, ProjectionChart, dayWithWeekday, euros, monthName, teaserProjection, useShoppingList } from '../forecast-ui.tsx'
import { HealthSpark, ProjectionMini, TeaserRow, positionsLink, useWide, useWidth, withRange } from '../uebersicht-ui.tsx'
import {
  Badge,
  Disclosure,
  Empty,
  ErrorBox,
  ExcludedTag,
  Hero,
  Icon,
  InfoList,
  Loading,
  MoreButton,
  Row,
  SectionHead,
  SignalAction,
  SignalTag,
  Tile,
  useLayout,
} from '../ui.tsx'
import '../styles/uebersicht.css'

function monthOf(key: string): { year: number; month: number } {
  const [y, m] = key.split('-')
  return { year: Number(y), month: Number(m) - 1 }
}

function monthLabel(key: string, long = false): string {
  const { year, month } = monthOf(key)
  return long ? `${MONTHS_LONG[month]} ${year}` : (MONTHS_SHORT[month] ?? key)
}

/** „Dez 2025 – Nov 2026“, „Okt – Dez 2026“, „Dez 2026“ */
function monthsSpanText(first: string, last: string): string {
  const year = (k: string) => k.slice(0, 4)
  if (first === last) return `${monthLabel(first)} ${year(first)}`
  if (year(first) === year(last)) return `${monthLabel(first)} – ${monthLabel(last)} ${year(last)}`
  return `${monthLabel(first)} ${year(first)} – ${monthLabel(last)} ${year(last)}`
}

/** Prozent für Kacheln: ganze Zahl, unter 1 % als „<1“; mit geschütztem Leerzeichen. */
function share(part: number, whole: number): string {
  if (!whole) return '0 %'
  const p = (part / whole) * 100
  return (p > 0 && p < 1 ? '<1' : String(Math.round(p))) + ' %'
}

/** 0,034 → „+3 %“, −0,12 → „−12 %“ */
function signedPercent(d: number): string {
  return `${d >= 0 ? '+' : '−'}${Math.abs(Math.round(d * 100))} %`
}

/** Letzter Tag des Monats „2026-11“ als „30.11.“ */
function monthEnd(month: string): string {
  const { year, month: m } = monthOf(month)
  return `${pad2(new Date(year, m + 1, 0).getDate())}.${pad2(m + 1)}.`
}

/**
 * Vergleich mit dem Vormonat (nur im Monatsmodus): Läuft der Monat noch, bis zum gleichen Tag
 * („+3 % ggü. 1.–28. Okt“); vor dem 7. ohne Prozentzahl, nur der Betrag (PLAN.md Abschnitt 16).
 */
function previousText(s: StatsResponse): string | null {
  const prev = s.previous
  if (!prev) return null
  const day = Number(prev.to.slice(8, 10))
  const name = monthLabel(prev.from.slice(0, 7))
  const label = prev.partial ? `1.–${day}. ${name}` : monthLabel(prev.from.slice(0, 7), true).split(' ')[0]!
  if (prev.totalCents <= 0) return prev.partial ? `${label}: nichts erfasst` : `im ${label} nichts erfasst`
  if (prev.partial && day < 7) return `${label}: ${eur(prev.totalCents)}`
  return `${signedPercent((s.totalCents - prev.totalCents) / prev.totalCents)} ggü. ${label}`
}

/**
 * Vergleich mit demselben Zeitraum ein Jahr früher (mehrere Monate): nur, wenn damals schon ganz erfasst wurde;
 * läuft der Zeitraum noch, bis zum gleichen Tag („+5 % ggü. Vorjahr bis 03.12.“).
 */
function yearBeforeText(s: StatsResponse): string | null {
  const y = s.yearBefore
  if (!y || !y.complete || y.totalCents <= 0) return null
  return `${signedPercent((s.totalCents - y.totalCents) / y.totalCents)} ggü. Vorjahr${y.partial ? ` bis ${dateShort(y.to)}` : ''}`
}

/**
 * Ab wann es einen Schnitt je Monat gibt (YYYY-MM): wenn der erste ganz erfasste Monat vorbei ist. null = schon
 * jetzt (der Zeitraum hat dann nur keinen solchen Monat) oder noch kein Bon.
 */
function averageFrom(recordedFrom: string | null, now: string): string | null {
  if (!recordedFrom) return null
  const firstWhole = recordedFrom.slice(8, 10) === '01' ? recordedFrom.slice(0, 7) : addMonths(recordedFrom.slice(0, 7), 1)
  const ready = addMonths(firstWhole, 1)
  return ready > now.slice(0, 7) ? ready : null
}

/**
 * „Schnitt ab Januar“ (im laufenden Jahr ohne Jahreszahl), solange es noch keinen ganz erfassten, vergangenen Monat
 * gibt; null, wenn es ihn gibt und nur dieser Zeitraum keinen enthält (z. B. 15.10.–20.11.) oder noch kein Bon da ist.
 */
function averageHint(s: StatsResponse, now: string): string | null {
  const from = averageFrom(s.recordedFrom, now)
  if (!from) return null
  return `Schnitt ab ${from.slice(0, 4) === now.slice(0, 4) ? monthLabel(from, true).split(' ')[0] : monthLabel(from, true)}`
}

/**
 * Satz unter der großen Zahl. Ein Monat: Hochrechnung (läuft er noch) bzw. die Bons, darunter der Vergleich mit
 * dem Vormonat. Mehrere Monate: Schnitt je Monat (sonst ab wann es einen gibt) und Bons, darunter der Vergleich
 * mit dem Vorjahr.
 */
function HeroText({ s, period, projection }: { s: StatsResponse; period: Period; projection: MonthProjection | null }) {
  if (s.receiptCount === 0 && s.excludedReceiptCount === 0) {
    return (
      <p className="hero-sent" aria-live="polite">
        Noch keine Bons {periodPhrase(period)}.
      </p>
    )
  }
  const bons = plural(s.receiptCount, 'Bon', 'Bons')
  let main: ReactNode
  let cmp: string | null
  if (period.mode === 'month') {
    main = projection ? (
      <>
        {/* „wenig Daten“ steht im Info-Sheet und auf der Seite Prognosen; hier sagt es das „etwa“ */}
        ausgegeben · bis {monthEnd(projection.month)} etwa <b>{eurShort(projection.projectedCents)}</b>
      </>
    ) : (
      `ausgegeben · ${bons}`
    )
    cmp = previousText(s)
  } else {
    main = s.average ? (
      <>
        im Schnitt <b>{eurShort(s.average.cents)}</b> je Monat · {bons}
      </>
    ) : (
      [bons, averageHint(s, today())].filter(Boolean).join(' · ')
    )
    cmp = yearBeforeText(s)
  }
  return (
    <p className="hero-sent" aria-live="polite">
      {main}
      {cmp && <span className="ov-hero-cmp">{cmp}</span>}
    </p>
  )
}

export default function DashboardPage() {
  // Der Zeitraum steht in der Adresse (?von&bis), gilt auch für Positionen, Bons und Gesundheit und wird im Kopf
  // geändert (nav.tsx); der Held nennt ihn nur. Antippen eines Monats im Verlauf wählt ihn über dieselbe Adresse.
  const { from, to, period, setRange } = usePeriod()
  const { openCount } = useLayout()
  const wide = useWide()
  const catsLoad = useLoad(() => api.categories(), [])
  const stats = useLoad(() => Promise.all([api.stats(from, to), api.receipts(from, to)]), [from, to])
  // Prognosen gelten immer für heute: Satz im Helden, Aufsatz im Verlauf, Diagramm und die Zeile „Prognosen“.
  const forecastLoad = useLoad(() => api.forecast(), [])
  const trendLoad = useLoad(() => api.healthTrend(from, to), [from, to])

  const cat = categoryLookup(catsLoad.data)
  const s = stats.data?.[0] ?? null
  const receipts = stats.data?.[1] ?? []
  const now = today()
  // Enthält der Zeitraum heute, läuft sein letzter Monat: Hochrechnung und Diagramm der Prognosen gehören dazu.
  const running = from <= now && now <= to
  const forecast = forecastLoad.data ?? null
  const projection = running ? teaserProjection(forecast?.month, now.slice(0, 7)) : null
  const selectedMonth = period.mode === 'month' ? `${period.year}-${pad2(period.month + 1)}` : null
  const periodName = periodPhrase(period)
  const empty = s !== null && s.receiptCount === 0 && s.excludedReceiptCount === 0
  const showForecast = running && forecast !== null && forecast.month.status !== 'none'

  return (
    <div className="view view-wide ov-page ov-dash">
      <div className="ov-top">
        <Hero
          className="ov-hero"
          ariaLabel={`Ausgaben ${periodTitle(period)}`}
          top={<span className="hero-label">Ausgaben {periodName}</span>}
          info={s ? { title: 'So wird gerechnet', content: <OverviewInfo s={s} receipts={receipts} period={period} projection={projection} forecast={forecast} cat={cat} /> } : undefined}
          amount={s?.totalCents ?? null}
        >
          {s ? (
            <HeroText s={s} period={period} projection={projection} />
          ) : (
            !stats.error && (
              <p className="hero-sent" role="status">
                Lädt …
              </p>
            )
          )}
        </Hero>
        <div className="ov-side">
          {s && <ToCheck s={s} receipts={receipts} openCount={openCount} />}
          {empty && (
            <Empty title={`Noch keine Bons ${periodName}.`}>
              <p className="muted">Fotografiere einen Kassenbon – die Übersicht füllt sich von selbst.</p>
              <Link to="/" className="btn btn-primary">
                <Icon name="camera" size={20} strokeWidth={2} />
                Bon fotografieren
              </Link>
            </Empty>
          )}
          {s && !empty && s.totalCents !== 0 && <HealthTeaser s={s} trend={trendLoad.data} from={from} to={to} />}
          {forecast && <ForecastTeaser f={forecast} from={from} to={to} />}
        </div>
      </div>

      <ErrorBox onRetry={stats.reload}>{stats.error ?? catsLoad.error}</ErrorBox>
      {!s && !stats.error && <Loading />}

      {s && (
        <div className="ov-charts">
          <MonthChart
            s={s}
            period={period}
            selected={selectedMonth}
            projection={projection}
            onPick={(r) => (r.from !== from || r.to !== to) && setRange(r)}
          />
          {showForecast && <ForecastCard m={forecast.month} />}
        </div>
      )}

      {s && <CategoryTiles s={s} cat={cat} from={from} to={to} wide={wide} />}

      {s && <More s={s} receipts={receipts} cat={cat} from={from} to={to} period={period} selectedMonth={selectedMonth} wide={wide} />}
    </div>
  )
}

// ---- Info-Sheet „So wird gerechnet“ -------------------------------------------------------------------

function OverviewInfo({
  s,
  receipts,
  period,
  projection,
  forecast,
  cat,
}: {
  s: StatsResponse
  receipts: ReceiptSummary[]
  period: Period
  projection: MonthProjection | null
  forecast: ForecastResponse | null
  cat: CategoryLookup
}) {
  const notCounted = receipts.filter((r) => !r.counted)
  const prev = previousText(s)
  const excluded = s.excludedCount > 0 || s.excludedReceiptCount > 0
  const areas = (['food', 'other'] as const)
    .map((area) => ({
      area,
      cents: s.byCategory.filter((r) => r.cents > 0 && !cat(r.categoryId).unclassified && cat(r.categoryId).area === area).reduce((n, r) => n + r.cents, 0),
    }))
    .filter((a) => a.cents > 0)
  const items: [ReactNode, ReactNode][] = [
    ['Zeitraum', `${dateLong(s.from)} – ${dateLong(s.to)}`],
    [
      'Bons',
      <>
        {plural(s.receiptCount, 'Bon', 'Bons')}, {plural(s.itemCount, 'Artikel', 'Artikel')}
        {s.receiptCount > 0 && (
          <>
            , im Schnitt <span className="num">{eur(Math.round(s.totalCents / s.receiptCount))}</span>
          </>
        )}
      </>,
    ],
  ]
  if (s.recordedFrom) items.push(['Erfasst ab', dateLong(s.recordedFrom)])
  if (period.mode !== 'month') {
    const avgMonths = s.months.filter((m) => m.inAverage)
    items.push([
      'Schnitt',
      s.average && avgMonths.length > 0 ? (
        <>
          <span className="num">{eur(s.average.cents)}</span> je Monat aus {plural(s.average.monthCount, 'ganzem Monat', 'ganzen Monaten')} (
          {monthsSpanText(avgMonths[0]!.month, avgMonths.at(-1)!.month)})
          <span className="ov-info-sub">
            Ohne den laufenden Monat, den Monat, in dem die Erfassung begann, angeschnittene Monate und Monate ohne Bon.
          </span>
        </>
      ) : (
        (averageHint(s, today()) ?? 'kein ganzer Monat im Zeitraum')
      ),
    ])
    const y = s.yearBefore
    if (y)
      items.push([
        'Vorjahr',
        <>
          {dateLong(y.from)} – {dateLong(y.to)}: <span className="num">{eur(y.totalCents)}</span>
          {y.complete ? (yearBeforeText(s) ? ` (${yearBeforeText(s)})` : '') : <span className="ov-info-sub">Damals noch nicht ganz erfasst – darum kein Vergleich im Helden.</span>}
        </>,
      ])
  }
  if (prev) items.push(['Vormonat', prev])
  if (areas.length > 0)
    items.push([
      'Bereiche',
      <>
        {areas.map((a) => (
          <span key={a.area} className="ov-info-line">
            {AREA_LABEL[a.area]} <span className="num">{eur(a.cents)}</span> · {share(a.cents, s.totalCents)}
          </span>
        ))}
      </>,
    ])
  if (s.savedCents > 0)
    items.push([
      'Rabatte',
      <>
        <span className="num">{eur(s.savedCents)}</span> gespart – schon beim Artikel abgezogen
      </>,
    ])
  if (s.depositPaidCents > 0 || s.depositReturnedCents > 0)
    items.push([
      'Pfand',
      <>
        <span className="num">{eur(s.depositPaidCents)}</span> bezahlt, <span className="num">{eur(s.depositReturnedCents)}</span> zurück – zählt nicht als
        Ausgabe
      </>,
    ])
  if (excluded)
    items.push([
      'Ausgeschlossen',
      <>
        <span className="ov-info-dt">
          <Icon name="excluded" size={13} strokeWidth={2.4} />
          <span className="num">{eur(s.excludedCents)}</span>
        </span>{' '}
        in{' '}
        {[plural(s.excludedCount, 'Position', 'Positionen'), s.excludedReceiptCount > 0 && plural(s.excludedReceiptCount, 'Bon', 'Bons')].filter(Boolean).join(' und ')} – in
        keiner Summe und keinem Diagramm.{' '}
        <Link to={positionsLink(s.from, s.to, { ausgeschlossen: '1' })}>Ansehen</Link>
      </>,
    ])
  if (notCounted.length > 0)
    items.push([
      'Nicht gezählt',
      <>
        {plural(notCounted.length, 'Bon zählt', 'Bons zählen')} nicht mit (doppelt? oder nicht in Euro). <Link to="/pruefen">Nachsehen</Link>
      </>,
    ])
  if (projection) {
    items.push([
      'Hochrechnung',
      <>
        {monthName(projection.month)} etwa <span className="num">{eurShort(projection.projectedCents)}</span> bis {monthEnd(projection.month)}, Spanne{' '}
        <span className="num">
          {euros(projection.lowCents)}–{eurShort(projection.highCents)}
        </span>
        {projection.basisFrom && ` – aus allen Einkäufen seit ${dateLong(projection.basisFrom)}`}
        {projection.status === 'little' && ' (wenig Daten, die Spanne ist selbst unsicher)'}. <Link to="/prognosen">Prognosen</Link>
      </>,
    ])
  } else if (forecast && s.from <= forecast.today && forecast.today <= s.to && forecast.month.status === 'none') {
    items.push(['Hochrechnung', forecast.month.availableFrom ? `ab ${dayWithWeekday(forecast.month.availableFrom)}` : 'in diesem Monat noch keine'])
  }
  items.push(['API-Kosten', <ApiCostLine from={s.from} to={s.to} phrase={periodPhrase(period)} />])
  return (
    <>
      <div className="ov-info">
        <InfoList items={items} />
      </div>
      <p className="sh-p ov-info-note">
        Ausgaben sind Artikel nach Rabatten. Pfand und Leergut zählen nicht als Ausgabe, Ausgeschlossenes und Bons, die nicht mitzählen, stehen in
        keiner Summe. Ein Tipp auf einen Monat im Verlauf zeigt diesen Monat.
      </p>
    </>
  )
}

// ---- Die eine Aufgabe -----------------------------------------------------------------------------------

/** Wörter für das, was an einem Bon offen ist: „Datum und 7 Zeilen“. */
function receiptTodo(r: ReceiptSummary): string[] {
  const parts: string[] = []
  if (r.reasons.includes('duplicate')) parts.push('doppelt?')
  if (r.reasons.includes('foreign_currency')) parts.push('Währung')
  if (r.dateIssue) parts.push('Datum')
  if (r.reasons.includes('sum_mismatch')) parts.push('Summe')
  if (r.openCount > 0) parts.push(plural(r.openCount, 'Zeile', 'Zeilen'))
  return parts
}

const joinWords = (w: string[]) => (w.length <= 1 ? (w[0] ?? '') : `${w.slice(0, -1).join(', ')} und ${w.at(-1)}`)

/**
 * Signal-Aktion unter dem Helden, nur wenn etwas offen ist: „8 Zu prüfen“ (Zahl wie am Menüknopf),
 * darunter der Bon dieses Zeitraums, um den es geht. Ist die Prüfliste leer, aber ein Bon zum Nachsehen
 * (z. B. Summe weicht ab), führt sie zu den Bons.
 */
function ToCheck({ s, receipts, openCount }: { s: StatsResponse; receipts: ReceiptSummary[]; openCount: number | null }) {
  const inBook = receipts.filter((r) => !r.fullyExcluded)
  const todo = inBook.filter((r) => receiptTodo(r).length > 0)
  const toCheck = inBook.filter((r) => r.status === 'check' || r.problemCount > 0)
  if (openCount && openCount > 0) {
    let sub: string
    if (todo.length === 1) {
      const r = todo[0]!
      sub = `${r.merchant ?? 'Bon'}, ${dateShort(r.date)}: ${joinWords(receiptTodo(r))}`
    } else if (todo.length > 1) {
      const r = todo[0]!
      sub = `${r.merchant ?? 'Bon'}, ${dateShort(r.date)} und ${plural(todo.length - 1, 'weiterer Bon', 'weitere Bons')}`
    } else if (s.unclassifiedCount > 0) {
      sub = `${plural(s.unclassifiedCount, 'Position', 'Positionen')} ohne Kategorie`
    } else {
      sub = 'Positionen und Bons aus anderen Zeiträumen'
    }
    return <SignalAction to="/pruefen" count={openCount} title="Zu prüfen" sub={sub} ariaLabel={`${openCount} zu prüfen: ${sub}`} />
  }
  if (toCheck.length > 0) {
    return (
      <SignalAction
        to="/bons"
        count={toCheck.length}
        title={toCheck.length === 1 ? 'Bon nachsehen' : 'Bons nachsehen'}
        sub="Summe, Datum oder Lesung prüfen"
      />
    )
  }
  return null
}

// ---- Monatsverlauf ------------------------------------------------------------------------------------------

/**
 * Schmalste Spalte im Verlauf (px; am Handy 12, ab 480 px Breite 8 – fünf Jahre passen dann ohne Scrollen); passen
 * nicht alle Monate in die Breite, scrollt der Verlauf seitlich und beginnt am neuesten Monat.
 */
const minCol = (width: number) => (width >= 480 ? 8 : 12)

/**
 * Tage eines Monats im Zeitraum: der ganze Monat, bei einem angeschnittenen (`span: 'part'`, eigener Zeitraum, der
 * nicht am 1. beginnt oder nicht am Monatsletzten endet) nur seine Tage im Zeitraum. Antippen wählt genau diese
 * Tage – so zeigt der Held danach denselben Betrag wie die Säule.
 */
function monthDays(m: MonthStats, s: StatsResponse): Range {
  const first = `${m.month}-01`
  const last = `${m.month}-${monthEnd(m.month).slice(0, 2)}`
  if (m.span !== 'part') return { from: first, to: last }
  return { from: s.from > first ? s.from : first, to: s.to < last ? s.to : last }
}

/** „15.–30.11.“ */
function daysText(r: Range): string {
  return `${r.from.slice(8, 10)}.–${dateShort(r.to)}`
}

/**
 * Monatsverlauf über die Monate des Zeitraums (ein einzelner Monat: er und die fünf davor, er selbst mit dem Namen
 * als Pille in Tinte). Säulen in Tinte, der laufende Monat mit der Hochrechnung als hellerer Tönung darüber (in
 * Balken nie gestrichelt), bei mehreren Monaten der Schnitt je Monat als Linie. Angeschnittene Monate eines eigenen
 * Zeitraums zählen nur ihre Tage im Zeitraum (mit Text dazu), damit die Säulen zusammen die Summe im Helden ergeben.
 * Monate vor dem ersten Bon fallen vorne weg, künftige Monate („Dieses Jahr“) stehen leer da. Antippen wählt den
 * Monat (bzw. seine Tage im Zeitraum) als Zeitraum.
 */
function MonthChart({
  s,
  period,
  selected,
  projection,
  onPick,
}: {
  s: StatsResponse
  period: Period
  selected: string | null
  projection: MonthProjection | null
  onPick: (r: Range) => void
}) {
  const single = period.mode === 'month'
  let months = single ? s.months : s.months.filter((m) => m.span !== 'outside')
  const firstRecorded = months.findIndex((m) => m.coverage !== 'before')
  months = firstRecorded < 0 ? [] : months.slice(firstRecorded)
  if (!months.some((m) => m.totalCents !== 0 || m.receiptCount > 0)) return null
  const first = months[0]!.month
  const last = months.at(-1)!.month
  const runningMonth = months.find((m) => m.coverage === 'running')
  const cap = projection && runningMonth && projection.month === runningMonth.month && projection.projectedCents > runningMonth.totalCents ? projection : null
  const average = single ? null : (s.average?.cents ?? null)
  const started = months.find((m) => m.coverage === 'started')
  const parts = months.filter((m) => m.span === 'part')
  const count = period.mode === 'custom' ? periodTitle(period) : monthsSpanText(first, last)
  return (
    <section className="sec ov-mc-sec" aria-labelledby="ov-mc-h">
      <SectionHead id="ov-mc-h" title="Monatsverlauf" count={count} />
      <div className="card ov-mc">
        {/* Nur mit etwas zu erklären (Schnitt, Hochrechnung, angeschnittene Monate); „ausgegeben“ allein sagt nichts */}
        {(average !== null || cap || parts.length > 0 || (started && s.recordedFrom)) && (
          <ul className="ov-legend ov-mc-keys" aria-label="Zeichen im Diagramm">
            <li>
              <span className="ov-key" aria-hidden="true" />
              ausgegeben
            </li>
            {average !== null && (
              <li>
                <span className="ov-key-line" aria-hidden="true" />
                Schnitt {eurShort(average)}
              </li>
            )}
            {cap && (
              <li>
                <span className="ov-key ov-key-proj" aria-hidden="true" />
                Hochrechnung {monthName(cap.month)} ~{eurShort(cap.projectedCents)}
              </li>
            )}
            {parts.length > 0 && <li className="ov-mc-note">{parts.map((m) => `${monthLabel(m.month)} nur ${daysText(monthDays(m, s))}`).join(', ')}</li>}
            {started && s.recordedFrom && (
              <li className="ov-mc-note">
                {monthLabel(started.month)} erst ab {dateShort(s.recordedFrom)} erfasst
              </li>
            )}
          </ul>
        )}
        <MonthBars
          s={s}
          months={months}
          single={single}
          selected={selected}
          cap={cap}
          average={average}
          onPick={onPick}
          label={`Ausgaben je Monat, ${count}`}
        />
      </div>
    </section>
  )
}

function MonthBars({
  s,
  months,
  single,
  selected,
  cap,
  average,
  onPick,
  label,
}: {
  s: StatsResponse
  months: MonthStats[]
  single: boolean
  selected: string | null
  cap: MonthProjection | null
  average: number | null
  onPick: (r: Range) => void
  label: string
}) {
  const [ref, w] = useWidth<HTMLDivElement>()
  const n = months.length
  const plotMin = n * minCol(w)
  const colW = w > 0 ? Math.max(w, plotMin) / n : 0
  const roomy = colW >= 44
  const H = w < 560 ? 132 : 172
  const max = Math.max(1, ...months.map((m) => m.totalCents), cap?.projectedCents ?? 0, average ?? 0)
  const px = (c: number) => Math.round((Math.max(0, c) / max) * H)
  const showValues = colW >= 42
  const letters = colW > 0 && colW < 24
  // Jahr unter dem ersten Monat nur, wenn es bis zum nächsten Januar Platz hat (sonst stoßen „2025“ und „2026“ an)
  const nextJan = months.findIndex((m, i) => i > 0 && m.month.endsWith('-01'))
  const firstYearFits = nextJan < 0 || nextJan * colW >= 34
  // Viele Monate am Handy: Verlauf scrollt seitlich und beginnt am neuesten Monat.
  useLayoutEffect(() => {
    const el = ref.current
    if (el && el.scrollWidth > el.clientWidth) el.scrollLeft = el.scrollWidth
  }, [ref, n, w])
  return (
    <div className="ov-mc-box" ref={ref}>
      {w > 0 && (
        <div className={'ov-mc-plot' + (roomy ? ' is-roomy' : '')} role="group" aria-label={label} style={{ '--n': n, '--h': `${H}px`, minWidth: plotMin } as CSSProperties}>
          {average !== null && <span className="ov-mc-avg" style={{ bottom: `calc(var(--lbl-h) + ${px(average)}px - 1px)` }} aria-hidden="true" />}
          {months.map((m, i) => {
            const isSel = single && m.month === selected
            const part = m.span === 'part'
            const days = monthDays(m, s)
            const proj = cap && cap.month === m.month ? cap : null
            const barH = m.totalCents > 0 ? Math.max(2, px(m.totalCents)) : 0
            // zweite Zeile unter dem Namen: bei angeschnittenen Monaten die Tage (wenn Platz ist), sonst das Jahr
            const sub = part && roomy ? daysText(days) : m.month.endsWith('-01') || (i === 0 && firstYearFits) ? m.month.slice(0, 4) : ''
            const value = proj ? `~${eurShort(proj.projectedCents)}` : m.totalCents > 0 ? eurShort(m.totalCents) : '–'
            const name = monthLabel(m.month)
            const body = (
              <>
                <span className="ov-mc-stack" aria-hidden="true">
                  {showValues && m.coverage !== 'future' && <span className="ov-mc-val">{value}</span>}
                  {proj && <ProjectionCap m={proj} totalCents={m.totalCents} max={max} barHeight={H} />}
                  {barH > 0 && <span className={'ov-mc-bar' + (proj ? ' is-capped' : '')} style={{ height: barH }} />}
                </span>
                <span className="ov-mc-lbl" aria-hidden="true">
                  <span className="ov-mc-m">{letters ? name.slice(0, 1) : name}</span>
                  {sub && <span className={part && roomy ? 'ov-mc-y ov-mc-days' : 'ov-mc-y'}>{sub}</span>}
                </span>
              </>
            )
            const cls = 'ov-mc-col' + (isSel ? ' is-sel' : '') + (m.coverage === 'running' ? ' is-now' : '')
            if (m.coverage === 'future')
              return (
                <span key={m.month} className={cls + ' is-future'} title={`${monthLabel(m.month, true)}: noch nicht`}>
                  {body}
                </span>
              )
            const when = `${monthLabel(m.month, true)}${part ? `, nur ${daysText(days)}` : ''}`
            const so = m.coverage === 'running' ? ' bisher' : ''
            const aria = `${when}: ${eur(m.totalCents)}${so}, ${plural(m.receiptCount, 'Bon', 'Bons')}${proj ? `, Hochrechnung etwa ${eurShort(proj.projectedCents)}` : ''}${isSel ? '' : part ? '. Diese Tage ansehen' : '. Monat ansehen'}`
            return (
              <button
                key={m.month}
                type="button"
                className={cls}
                aria-label={aria}
                aria-pressed={single ? isSel : undefined}
                title={`${when}: ${eur(m.totalCents)}${so}`}
                onClick={() => onPick(days)}
              >
                {body}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

// ---- Diagramm der Prognosen (Zeitraum enthält heute) -----------------------------------------------------

/** Dasselbe Diagramm wie auf der Seite Prognosen: bisher als Treppe, Hochrechnung gestrichelt, Spanne, Vormonat. */
function ForecastCard({ m }: { m: MonthProjection }) {
  return (
    <section className="sec ov-fc-sec" aria-labelledby="ov-fc-h">
      <SectionHead id="ov-fc-h" title={`${monthName(m.month)} läuft`} link={{ to: '/prognosen', label: 'Prognosen' }} />
      <div className="card fc-chart-card ov-fc">
        <ProjectionChart m={m} />
      </div>
    </section>
  )
}

// ---- Kategorien -----------------------------------------------------------------------------------------

/**
 * Kacheln der Kategorien: die größten (am Handy fünf, am Desktop elf) und eine Kachel „N weitere“ mit
 * Farbpunkten; „Alle“ zeigt alle. Unklassifiziert steht immer da (gestrichelt, führt zur Prüfliste).
 */
function CategoryTiles({ s, cat, from, to, wide }: { s: StatsResponse; cat: CategoryLookup; from: string; to: string; wide: boolean }) {
  const [all, setAll] = useState(false)
  const ranked = s.byCategory.filter((c) => c.cents > 0).sort((a, b) => b.cents - a.cents)
  if (ranked.length === 0) return null
  const limit = wide ? 11 : 5
  const folded = !all && ranked.length > limit + 1
  let shown = ranked
  let rest: CategoryAmount[] = []
  if (folded) {
    shown = ranked.slice(0, limit)
    rest = ranked.slice(limit)
    const none = rest.find((r) => cat(r.categoryId).unclassified)
    if (none) {
      shown = [...shown.slice(0, limit - 1), none]
      rest = [...ranked.slice(limit - 1, limit), ...rest.filter((r) => r !== none)]
    }
  }
  const restCents = rest.reduce((n, r) => n + r.cents, 0)
  const tile = (r: CategoryAmount) => {
    const c = cat(r.categoryId)
    const pct = share(r.cents, s.totalCents)
    return (
      <Tile
        key={r.categoryId ?? 'none'}
        look={c}
        name={c.name}
        cents={r.cents}
        side={pct}
        to={c.unclassified ? '/pruefen' : positionsLink(from, to, { kat: String(r.categoryId) })}
        ariaLabel={`${c.name}: ${eur(r.cents)}, ${pct} der Ausgaben. ${c.unclassified ? 'Jetzt zuordnen' : 'Positionen ansehen'}`}
      />
    )
  }
  return (
    <section className="sec ov-cats" aria-labelledby="ov-cats-h">
      <SectionHead
        id="ov-cats-h"
        title="Kategorien"
        action={
          ranked.length > limit + 1 && (
            <button type="button" className="lnk" aria-expanded={all} onClick={() => setAll((a) => !a)}>
              {all ? 'Weniger' : `Alle ${ranked.length}`}
              <Icon name={all ? 'chevDown' : 'chevRight'} size={17} />
            </button>
          )
        }
      />
      <div className="tiles">
        {shown.map(tile)}
        {folded && (
          <Tile
            name={`${rest.length} weitere`}
            cents={restCents}
            side={share(restCents, s.totalCents)}
            dots={rest.map((r) => cat(r.categoryId))}
            onClick={() => setAll(true)}
            ariaLabel={`${rest.length} weitere Kategorien: ${eur(restCents)}. Alle zeigen`}
          />
        )}
      </div>
    </section>
  )
}

// ---- Gesundheit und Prognosen als kompakte Zeilen -----------------------------------------------------------

function HealthTeaser({ s, trend, from, to }: { s: StatsResponse; trend: HealthTrendResponse | undefined; from: string; to: string }) {
  const h = s.health
  const pct = healthPercents(h.preferredCents, h.notPreferredCents)
  const rated = trend?.points.some((p) => p.notPreferredShare !== null) ?? false
  return (
    <TeaserRow
      to={withRange('/gesundheit', from, to)}
      label="Gesundheit"
      value={pct ? `${pct.preferred} %` : '–'}
      unit={pct ? 'bevorzugt' : 'noch nicht eingestuft'}
      figure={rated && trend ? <HealthSpark points={trend.points} /> : null}
      ariaLabel={pct ? `Gesundheit: ${pct.preferred} Prozent bevorzugt. Verlauf und Einzelheiten` : 'Gesundheit: noch nicht eingestuft. Ansehen und nachtragen'}
    />
  )
}

/** „2026-11“ → „2026-12“ */
function isoOfNextMonth(month: string): string {
  const { year, month: m } = monthOf(month)
  return `${m === 11 ? year + 1 : year}-${pad2(m === 11 ? 1 : m + 2)}`
}

function ForecastTeaser({ f, from, to }: { f: ForecastResponse; from: string; to: string }) {
  const list = useShoppingList(f)
  const open = list.items.filter((i) => !list.isChecked(i.key)).length
  const m = f.month
  const hasProjection = m.status !== 'none'
  const trip = f.trip ? `nächster Einkauf ${dayWithWeekday(f.trip.date)}` : null
  let label = 'Prognosen'
  let value: string
  let unit: string
  let sub: string | null
  if (open > 0) {
    value = String(open)
    unit = 'auf der Einkaufsliste'
    sub = trip ?? (hasProjection ? `${monthName(m.month)} etwa ${eurShort(m.projectedCents)}` : null)
  } else if (hasProjection) {
    value = `~${euros(m.projectedCents)}`
    unit = `€ im ${monthName(m.month)}`
    sub = trip ?? 'Einkaufsliste leer'
  } else if (m.reason === 'no_data') {
    value = '–'
    unit = 'noch keine Bons'
    sub = null
  } else {
    // Noch keine Hochrechnung: wann die erste kommt
    label = 'Prognosen · erste Hochrechnung'
    value = m.availableFrom ? `ab ${dayWithWeekday(m.availableFrom)}` : `im ${monthName(isoOfNextMonth(m.month))}`
    unit = ''
    sub = trip
  }
  return (
    <TeaserRow
      to={withRange('/prognosen', from, to)}
      label={label}
      value={value}
      unit={unit}
      sub={sub}
      figure={open === 0 && hasProjection ? <ProjectionMini m={m} /> : null}
      ariaLabel={`${label}: ${[value, unit].filter(Boolean).join(' ')}${sub ? `, ${sub}` : ''}. Ansehen`}
    />
  )
}

// ---- Mehr ----------------------------------------------------------------------------------------------------

function More({
  s,
  receipts,
  cat,
  from,
  to,
  period,
  selectedMonth,
  wide,
}: {
  s: StatsResponse
  receipts: ReceiptSummary[]
  cat: CategoryLookup
  from: string
  to: string
  period: Period
  selectedMonth: string | null
  wide: boolean
}) {
  const phrase = periodPhrase(period)
  const parts: Array<{ key: string; title: string; sub: string; body: ReactNode }> = []
  if (s.merchants.length > 0)
    parts.push({
      key: 'haendler',
      title: 'Händler',
      sub: plural(s.merchants.length, 'Händler', 'Händler'),
      body: <Merchants s={s} from={from} to={to} limit={wide ? MERCHANTS_WIDE : MERCHANTS} />,
    })
  if (s.topProducts.length > 0)
    parts.push({
      key: 'produkte',
      title: 'Häufigste Produkte',
      sub: `Top ${Math.min(s.topProducts.length, TOP_PRODUCTS)}`,
      body: <TopProducts s={s} cat={cat} from={from} to={to} />,
    })
  if (receipts.length > 0)
    parts.push({
      key: 'bons',
      title: 'Letzte Bons',
      sub: `${receipts.length} ${phrase}`,
      body: <RecentReceipts receipts={receipts} from={from} to={to} />,
    })
  // Ohne Bons gibt es keine Positionen; drucken lässt sich jeder Monat (auch ein leerer). Gedruckt wird ein Monat:
  // der gewählte, sonst der letzte des Zeitraums (höchstens der laufende).
  const showPositions = s.itemCount > 0 || s.excludedCount > 0
  const printMonth = selectedMonth ?? (to < today() ? to : today()).slice(0, 7)
  const links = (
    <div className="ov-links">
      {showPositions && (
        <Link to={positionsLink(from, to)} className="ov-link">
          <Icon name="search" size={20} />
          <span>
            Alle Positionen {phrase}
            <small>{plural(s.itemCount, 'Artikel', 'Artikel')}</small>
          </span>
          <Icon name="chevRight" size={18} />
        </Link>
      )}
      <Link to={`/druck?monat=${printMonth}`} className="ov-link">
        <Icon name="print" size={20} />
        <span>
          {monthLabel(printMonth, true)} drucken
          <small>Bons und Positionen auf A4</small>
        </span>
        <Icon name="chevRight" size={18} />
      </Link>
    </div>
  )

  if (wide) {
    return (
      <section className="sec ov-more ov-more-wide" aria-labelledby="ov-more-h">
        <SectionHead id="ov-more-h" title="Mehr" />
        <div className="ov-more-grid">
          {parts.map((p) => (
            <div key={p.key} className={'card ov-more-card ov-more-' + p.key}>
              <div className="ov-more-head">
                <h3>{p.title}</h3>
                <span>{p.sub}</span>
              </div>
              {p.body}
            </div>
          ))}
        </div>
        {links}
      </section>
    )
  }
  return (
    <section className="sec ov-more" aria-labelledby="ov-more-h">
      <SectionHead id="ov-more-h" title="Mehr" />
      {parts.length > 0 && (
        <div className="acc">
          {parts.map((p) => (
            <Disclosure key={p.key} title={p.title} sub={p.sub}>
              {p.body}
            </Disclosure>
          ))}
        </div>
      )}
      {links}
    </section>
  )
}

const MERCHANTS = 5
const MERCHANTS_WIDE = 6

/**
 * Händler im Zeitraum, größte zuerst: Bons, Ø je Bon, Betrag und Anteil an den Ausgaben. Antippen zeigt ihre
 * Positionen im Zeitraum (Filter `haendler` der Positionen-Seite, derselbe Name).
 */
function Merchants({ s, from, to, limit }: { s: StatsResponse; from: string; to: string; limit: number }) {
  const [all, setAll] = useState(false)
  const shown = all ? s.merchants : s.merchants.slice(0, limit)
  return (
    <>
      <ul className="list ov-list">
        {shown.map((m) => {
          const pct = share(m.cents, s.totalCents)
          const perBon = m.receiptCount > 0 ? ` · Ø ${eur(Math.round(m.cents / m.receiptCount))} je Bon` : ''
          return (
            <li key={m.merchant}>
              <Row
                to={positionsLink(from, to, { haendler: m.merchant })}
                name={m.merchant}
                sub={`${plural(m.receiptCount, 'Bon', 'Bons')}${perBon}`}
                amount={eur(m.cents)}
                amountSub={pct}
                ariaLabel={`${m.merchant}: ${eur(m.cents)}, ${pct} der Ausgaben, ${plural(m.receiptCount, 'Bon', 'Bons')}. Positionen ansehen`}
              />
            </li>
          )
        })}
      </ul>
      {s.merchants.length > limit && (
        <MoreButton expanded={all} onClick={() => setAll((a) => !a)}>
          {all ? 'Weniger zeigen' : `Alle ${s.merchants.length} Händler`}
        </MoreButton>
      )}
    </>
  )
}

const RECENT = 6

/** Betrag eines Bons in Listen: Bon-Summe ohne Ausgeschlossenes; nicht umgerechnet in seiner Währung. */
function receiptAmount(r: ReceiptSummary): string {
  const total = (r.printedTotalCents ?? r.itemsTotalCents) - (r.fullyExcluded ? 0 : r.excludedCents)
  return r.reasons.includes('foreign_currency') ? `${eurNum(total)} ${r.currency ?? ''}`.trim() : eur(total)
}

function RecentReceipts({ receipts, from, to }: { receipts: ReceiptSummary[]; from: string; to: string }) {
  return (
    <>
      <ul className="list ov-list">
        {receipts.slice(0, RECENT).map((r) => {
          // Kennzeichen wie in der Bon-Liste, knapp: braucht dich (Amber), unsicher (gestrichelt), ausgeschlossen
          const flags: ReactNode[] = []
          const estimated = r.dateSource === 'photo' || r.dateSource === 'file' || r.dateSource === 'upload'
          if (r.reasons.includes('duplicate')) flags.push(<SignalTag key="d">doppelt?</SignalTag>)
          if (r.reasons.includes('foreign_currency')) flags.push(<SignalTag key="w">nicht in Euro</SignalTag>)
          if (estimated)
            flags.push(
              <Badge key="t" tone="uncertain">
                geschätzt
              </Badge>,
            )
          else if (r.dateIssue) flags.push(<SignalTag key="t">Datum?</SignalTag>)
          if (r.missingPart)
            flags.push(
              <Badge key="p" tone="uncertain">
                Teil fehlt?
              </Badge>,
            )
          else if (r.reasons.includes('sum_mismatch')) flags.push(<SignalTag key="s">Summe weicht ab</SignalTag>)
          if (r.problemCount > 0)
            flags.push(
              <Badge key="u" tone="uncertain">
                {r.problemCount} unsicher
              </Badge>,
            )
          if (r.fullyExcluded) flags.push(<ExcludedTag key="x">ausgeschlossen</ExcludedTag>)
          else if (r.excludedCents !== 0) flags.push(<ExcludedTag key="x">teils ausgeschlossen</ExcludedTag>)
          if (r.openCount > 0) flags.push(<SignalTag key="o">{r.openCount} offen</SignalTag>)
          return (
            <li key={r.id}>
              <Row
                to={`/bons/${r.id}`}
                name={r.merchant ?? 'Unbekannter Händler'}
                sub={
                  <span className="ov-rsub">
                    <span>
                      {dateShort(r.date)} · {r.itemCount} Pos.{r.photoCount > 1 ? ` · ${r.photoCount} Fotos` : ''}
                    </span>
                    {flags}
                  </span>
                }
                amount={receiptAmount(r)}
              />
            </li>
          )
        })}
      </ul>
      {/* Mit dem Zeitraum in der Adresse: die Liste zeigt dieselben Bons wie hier, auch in einem neuen Tab */}
      <Link to={withRange('/bons', from, to)} className="more-btn ov-more-link">
        {receipts.length > RECENT ? `Alle ${receipts.length} Bons` : 'In der Bon-Liste'}
        <Icon name="chevRight" size={18} />
      </Link>
    </>
  )
}

const TOP_PRODUCTS = 6

function TopProducts({ s, cat, from, to }: { s: StatsResponse; cat: CategoryLookup; from: string; to: string }) {
  const [all, setAll] = useState(false)
  const shown = all ? s.topProducts : s.topProducts.slice(0, TOP_PRODUCTS)
  return (
    <>
      <ul className="list ov-list">
        {shown.map((p) => (
          <li key={p.key}>
            <Row
              look={cat(p.categoryId)}
              to={positionsLink(from, to, { produkt: p.key })}
              name={p.name}
              sub={`${cat(p.categoryId).name} · ${p.count}-mal gekauft${p.savedCents > 0 ? ` · ${eur(p.savedCents)} gespart` : ''}`}
              amount={eur(p.cents)}
            />
          </li>
        ))}
      </ul>
      {s.topProducts.length > TOP_PRODUCTS && (
        <MoreButton expanded={all} onClick={() => setAll((a) => !a)}>
          {all ? 'Weniger zeigen' : `Alle ${s.topProducts.length} Produkte`}
        </MoreButton>
      )}
    </>
  )
}
