// Verlauf „Gesundheit“ (PLAN.md Abschnitt 15), Abschnitt auf der Seite „Gesundheit“: Anteil „nicht
// bevorzugt“ je Woche bzw. Monat als graue Säulen (wie „Nicht bevorzugt“ überall), die jüngste in Tinte, die
// zwei Vergleichszeiträume der Tendenz als Linien, darüber die Tendenz in einem Satz. Unsicher (wenig Betrag)
// ist heller getönt, nie gestrichelt. Die Übersicht zeigt davon nur kleine Säulen (`HealthSpark` in
// uebersicht-ui.tsx).
// Gerechnet auf dem Server (`GET /health/trend`, shared/health-trend.ts).
import { useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import type { HealthTrendPoint, HealthTrendResponse, HealthTrendUnit, HealthTrendVerdict } from '../../shared/types.ts'
import { api, useLoad } from './api.ts'
import { MONTHS_LONG, MONTHS_SHORT, eur, plural } from './format.ts'
import { HealthSwatch } from './health-ui.tsx'
import { ErrorBox, Icon, InfoButton, SectionHead } from './ui.tsx'

// ---- Texte -------------------------------------------------------------------------------------------

const day = (iso: string) => Number(iso.slice(8, 10))
const month = (iso: string) => Number(iso.slice(5, 7)) - 1

/** „9. November“ bzw. kurz „9. Nov“ */
function dayMonth(iso: string, short = false): string {
  return `${day(iso)}. ${(short ? MONTHS_SHORT : MONTHS_LONG)[month(iso)]}`
}

/** Anteil in ganzen Prozent; über 0, aber unter 1 als „<1“ */
export function sharePct(share: number): string {
  const p = share * 100
  return p > 0 && p < 1 ? '<1' : String(Math.round(p))
}

/** „12 %“ mit geschütztem Leerzeichen (kein Umbruch vor dem Prozentzeichen) */
const PCT = '\u00a0%'
export function pctText(share: number): string {
  return sharePct(share) + PCT
}

/** „23.–29. November“, „30. Nov – 6. Dez“ oder „November 2026“ */
export function pointName(p: Pick<HealthTrendPoint, 'from' | 'to'>, unit: HealthTrendUnit): string {
  if (unit === 'month') return `${MONTHS_LONG[month(p.from)]} ${p.from.slice(0, 4)}`
  if (month(p.from) === month(p.to)) return `${day(p.from)}.–${dayMonth(p.to)}`
  return `${dayMonth(p.from, true)} – ${dayMonth(p.to, true)}`
}

function windowWords(n: number, unit: HealthTrendUnit): { recent: string; previous: string } {
  if (unit === 'week') return { recent: `in den letzten ${n} Wochen`, previous: `in den ${n} davor` }
  return { recent: `in den letzten ${n} Monaten`, previous: `in den ${n} davor` }
}

/** Satz zur Tendenz: Überschrift und Erklärung. */
export function verdictText(v: HealthTrendVerdict, t: Pick<HealthTrendResponse, 'unit' | 'points' | 'firstRatedDay'>): { title: string; sub: string } {
  if (v.direction && v.recentShare !== null && v.previousShare !== null) {
    const title =
      v.direction === 'less' ? 'Tendenz: weniger nicht Bevorzugtes' : v.direction === 'more' ? 'Tendenz: mehr nicht Bevorzugtes' : 'Tendenz: gleichbleibend'
    const r = pctText(v.recentShare)
    const p = pctText(v.previousShare)
    if (t.unit === 'month' && v.window === 1) {
      const last = t.points.at(-1)!
      const prev = t.points.at(-2)!
      return { title, sub: `Nicht bevorzugt im ${MONTHS_LONG[month(last.from)]} ${r}, im ${MONTHS_LONG[month(prev.from)]} ${p}` }
    }
    const w = windowWords(v.window, t.unit)
    return { title, sub: `Nicht bevorzugt ${w.recent} ${r}, ${w.previous} ${p}` }
  }
  if (v.readyFrom && t.firstRatedDay) {
    const compare = t.unit === 'week' ? 'lassen sich die letzten 2 Wochen mit den 2 davor' : 'lässt sich der letzte Monat mit dem davor'
    return {
      title: 'Noch keine Tendenz',
      sub: `Eingestuft wird seit ${dayMonth(t.firstRatedDay)}. Ab ${dayMonth(v.readyFrom)} ${compare} vergleichen.`,
    }
  }
  const w = windowWords(v.window, t.unit)
  return { title: 'Noch keine Tendenz', sub: `Zu wenig eingestufte Ausgaben ${w.recent} und ${w.previous}.` }
}

// ---- Maßstab -----------------------------------------------------------------------------------------

const SCALES: Array<[max: number, step: number]> = [
  [20, 10],
  [30, 10],
  [40, 20],
  [50, 25],
  [60, 20],
  [80, 20],
  [100, 25],
]

/**
 * Oberkante der Achse in Prozent: die kleinste runde Marke über allen sicheren Punkten und den Schnitten
 * (mit etwas Luft). Unsichere Ausreißer bestimmen den Maßstab nicht; sie stoßen oben an.
 */
export function trendScale(points: HealthTrendPoint[], verdict: HealthTrendVerdict): { max: number; ticks: number[] } {
  const values = points.filter((p) => !p.uncertain && p.notPreferredShare !== null).map((p) => p.notPreferredShare! * 100)
  if (verdict.recentShare !== null) values.push(verdict.recentShare * 100)
  if (verdict.previousShare !== null) values.push(verdict.previousShare * 100)
  const top = Math.max(0, ...values) * 1.12
  const [max, step] = SCALES.find(([m]) => m >= top) ?? SCALES.at(-1)!
  const ticks: number[] = []
  for (let t = 0; t <= max; t += step) ticks.push(t)
  return { max, ticks }
}

// ---- Bausteine ---------------------------------------------------------------------------------------

/** Pfeil der Tendenz ohne Farbe: nach unten (weniger), nach oben (mehr), waagrecht; „?“ ohne Tendenz. */
function TrendArrow({ direction }: { direction: HealthTrendVerdict['direction'] }) {
  if (!direction) {
    return (
      <span className="ht-arrow ht-arrow-none" aria-hidden="true">
        <Icon name="question" size={18} strokeWidth={2.6} />
      </span>
    )
  }
  const d = direction === 'less' ? 'M5 7l12 10M17 9.5V17H9.5' : direction === 'more' ? 'M5 17L17 7M9.5 7H17v7.5' : 'M4 12h15M13 6l6 6-6 6'
  return (
    <span className="ht-arrow" aria-hidden="true">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="square">
        <path d={d} />
      </svg>
    </span>
  )
}

function gesundheitLink(p: Pick<HealthTrendPoint, 'from' | 'to'>): string {
  return '/gesundheit?' + new URLSearchParams({ von: p.from, bis: p.to }).toString()
}

function positionsLink(p: Pick<HealthTrendPoint, 'from' | 'to'>): string {
  return '/positionen?' + new URLSearchParams({ von: p.from, bis: p.to, gesund: 'nicht' }).toString()
}

function pointAria(p: HealthTrendPoint, unit: HealthTrendUnit): string {
  const name = (unit === 'week' ? 'Woche ' : '') + pointName(p, unit)
  if (p.notPreferredShare === null) return `${name}: nichts eingestuft`
  const base = p.preferredCents + p.notPreferredCents
  return (
    `${name}: ${sharePct(p.notPreferredShare)} Prozent nicht bevorzugt, ${eur(p.notPreferredCents)} von ${eur(base)}` +
    (p.uncertain ? ', unsicher (wenig Betrag)' : '') +
    (p.running ? ', läuft noch' : '')
  )
}

/** Angaben zum gewählten Punkt unter dem Graphen (Hover, Fokus, Antippen; sonst der letzte). */
function Readout({ p, unit }: { p: HealthTrendPoint; unit: HealthTrendUnit }) {
  const base = p.preferredCents + p.notPreferredCents
  const count = p.preferredCount + p.notPreferredCount
  return (
    <div className="ht-readout">
      <p className="ht-readout-head">
        <b>{pointName(p, unit)}</b>
        {p.running && <span className="ht-readout-tag">läuft noch</span>}
        {p.uncertain && (
          <span className="badge badge-uncertain">
            <Icon name="question" size={11} strokeWidth={2.8} />
            unsicher
          </span>
        )}
      </p>
      {p.notPreferredShare === null ? (
        <p className="ht-readout-line muted">Nichts eingestuft.</p>
      ) : (
        <p className="ht-readout-line">
          <b className="ht-readout-pct">{pctText(p.notPreferredShare)}</b> nicht bevorzugt · {eur(p.notPreferredCents)} von {eur(base)} ·{' '}
          {plural(count, 'Position', 'Positionen')}
          {p.uncertain && <span className="muted"> · wenig eingestuft, nur bedingt aussagekräftig</span>}
        </p>
      )}
      {p.notPreferredShare !== null && (
        <p className="ht-readout-links">
          <Link to={gesundheitLink(p)}>
            {unit === 'week' ? 'Woche' : 'Monat'} ansehen
            <Icon name="forward" size={14} strokeWidth={2.4} />
          </Link>
          {p.notPreferredCount > 0 && (
            <Link to={positionsLink(p)}>
              Nicht Bevorzugtes
              <Icon name="forward" size={14} strokeWidth={2.4} />
            </Link>
          )}
        </p>
      )}
    </div>
  )
}

/**
 * Beschriftung der x-Achse: Wochen mit dem Tag des Montags, darunter der Monat, wo er wechselt; Monate
 * mit Kurznamen, darunter das Jahr am Januar (zwölf Monate enthalten immer einen).
 */
function axisLabels(points: HealthTrendPoint[], unit: HealthTrendUnit): Array<{ top: string; bottom: string | null }> {
  return points.map((p, i) => {
    const prev = points[i - 1]
    if (unit === 'week') {
      const newMonth = !prev || month(prev.from) !== month(p.from)
      return { top: `${day(p.from)}.`, bottom: newMonth ? MONTHS_SHORT[month(p.from)]! : null }
    }
    return { top: MONTHS_SHORT[month(p.from)]!, bottom: month(p.from) === 0 ? p.from.slice(0, 4) : null }
  })
}

// ---- Graph ---------------------------------------------------------------------------------------------

function TrendChart({ t }: { t: HealthTrendResponse }) {
  const { points, verdict, unit } = t
  const [active, setActive] = useState<number | null>(null)
  const pointer = useRef<string>('mouse')
  const last = points.findLastIndex((p) => p.notPreferredShare !== null)
  const shown = active ?? last
  const { max, ticks } = trendScale(points, verdict)
  const height = (share: number) => Math.min(100, (share * 100 * 100) / max)
  const labels = axisLabels(points, unit)
  // Vor der ersten Einstufung: Hinweis über den leeren Säulen statt „0 %“
  const lead = t.firstRatedDay && t.firstRatedDay >= points[0]!.from ? points.findIndex((p) => p.to >= t.firstRatedDay!) : 0
  const windows =
    verdict.direction && verdict.recentStart !== null && verdict.previousStart !== null
      ? [
          { start: verdict.previousStart, share: verdict.previousShare!, kind: 'previous' },
          { start: verdict.recentStart, share: verdict.recentShare!, kind: 'recent' },
        ]
      : []

  function onClick(e: MouseEvent, i: number) {
    // Antippen am Handy: erst Angaben zeigen, ein zweites Antippen öffnet die Woche
    if (pointer.current !== 'mouse' && active !== i) {
      e.preventDefault()
      setActive(i)
    }
    pointer.current = 'mouse'
  }

  return (
    <div className="ht-figure">
      <div className="ht-chart" style={{ '--n': points.length } as CSSProperties} onPointerLeave={(e) => e.pointerType === 'mouse' && setActive(null)}>
        <div className="ht-yaxis" aria-hidden="true">
          {ticks.map((tick) => (
            <span key={tick} style={{ bottom: `${(tick / max) * 100}%` }}>
              {tick}
              {PCT}
            </span>
          ))}
        </div>
        <div className="ht-area">
          {ticks.slice(1).map((tick) => (
            <span key={tick} className="ht-grid" style={{ bottom: `${(tick / max) * 100}%` }} aria-hidden="true" />
          ))}
          <div className="ht-cols">
            {lead >= 3 && (
              <span className="ht-before" style={{ gridColumn: `1 / span ${lead}` }} aria-hidden="true">
                eingestuft ab {dayMonth(t.firstRatedDay!, true)}
              </span>
            )}
            {points.map((p, i) => {
              const col = { gridColumn: i + 1 }
              if (p.notPreferredShare === null) return <span key={p.from} className="ht-col is-empty" style={col} aria-hidden="true" />
              const h = height(p.notPreferredShare)
              const cls =
                'ht-col' +
                (p.uncertain ? ' is-uncertain' : '') +
                (i === last ? ' is-last' : '') +
                (i === shown ? ' is-active' : '') +
                (i === active ? ' is-picked' : '') +
                (i === 0 ? ' is-first' : i === points.length - 1 ? ' is-end' : '') +
                (p.notPreferredShare * 100 > max ? ' is-clipped' : '')
              return (
                <Link
                  key={p.from}
                  to={gesundheitLink(p)}
                  className={cls}
                  style={col}
                  aria-label={pointAria(p, unit) + '. Ansehen'}
                  onPointerDown={(e: PointerEvent) => (pointer.current = e.pointerType)}
                  onPointerEnter={(e: PointerEvent) => e.pointerType === 'mouse' && setActive(i)}
                  onFocus={(e) => e.currentTarget.matches(':focus-visible') && setActive(i)}
                  onClick={(e) => onClick(e, i)}
                >
                  <span className="ht-bar" style={{ height: `${h}%` }} />
                  <span className="ht-val" style={{ bottom: `${h}%` }} aria-hidden="true">
                    {pctText(p.notPreferredShare)}
                  </span>
                </Link>
              )
            })}
            {windows.map((w) => (
              <span
                key={w.kind}
                className={'ht-avg ht-avg-' + w.kind}
                style={{ gridColumn: `${w.start + 1} / span ${verdict.window}`, height: `${height(w.share)}%` }}
                aria-hidden="true"
              />
            ))}
          </div>
        </div>
        <div className="ht-x" aria-hidden="true">
          {labels.map((l, i) => (
            <span key={points[i]!.from} className={'ht-xlabel' + (i === last ? ' is-last' : '') + (i === shown ? ' is-active' : '')}>
              <span className="ht-xday">{l.top}</span>
              <span className="ht-xmonth">{l.bottom ?? ''}</span>
            </span>
          ))}
        </div>
        {windows.length > 0 && (
          <div className="ht-windows" aria-hidden="true">
            {windows.map((w) => (
              <span key={w.kind} className={'ht-window ht-window-' + w.kind} style={{ gridColumn: `${w.start + 1} / span ${verdict.window}` }}>
                <span className="ht-window-word">{w.kind === 'recent' ? 'zuletzt' : 'davor'}</span>
                <span className="ht-window-pct">{pctText(w.share)}</span>
              </span>
            ))}
          </div>
        )}
      </div>
      {shown >= 0 && <Readout p={points[shown]!} unit={unit} />}
    </div>
  )
}

/** So liest man den Verlauf (Info-Sheet am Abschnitt): Zeichen und was „unsicher“ heißt. */
function TrendLegend({ t }: { t: HealthTrendResponse }) {
  const v = t.verdict
  const windows = v.direction && v.recentStart !== null && v.previousStart !== null
  const unit = t.unit === 'week' ? 'Woche' : 'Monat'
  return (
    <>
      <p className="sh-p">
        Jede Säule ist der Anteil <b>nicht bevorzugt</b> an den eingestuften Ausgaben einer {unit} ({t.unit === 'week' ? 'letzte 12 Wochen' : 'letzte 12 Monate'}).
        Antippen zeigt die Zahlen, ein zweites Antippen öffnet die {unit}.
      </p>
      <ul className="ov-keys" aria-label="Zeichen">
        <li>
          <HealthSwatch health="not_preferred" size={14} /> Anteil nicht bevorzugt
        </li>
        <li>
          <span className="ht-key ht-key-last" aria-hidden="true" /> die jüngste {unit} mit Einstufungen, ihr Datum darunter hervorgehoben
        </li>
        {windows && (
          <li>
            <span className="ht-key-avg" aria-hidden="true" /> Schnitt der zwei Vergleichszeiträume („davor“ und „zuletzt“) – daraus die Tendenz
          </li>
        )}
        <li>
          <span className="ht-key ht-key-uncertain" aria-hidden="true" /> heller: unsicher, weniger als {eur(t.minCents)} eingestuft, nur bedingt
          aussagekräftig
        </li>
      </ul>
    </>
  )
}

/**
 * Abschnitt „Verlauf“ auf der Seite „Gesundheit“: Tendenz in einem Satz, darunter der Graph. Lädt selbst
 * (`GET /health/trend`); `reloadKey` lädt neu (z. B. nach dem Nachtragen). Ist im Verlauf nichts
 * eingestuft, fehlt der Abschnitt.
 */
export function HealthTrendSection({ from, to, reloadKey = 0 }: { from: string; to: string; reloadKey?: number }) {
  const load = useLoad(() => api.healthTrend(from, to), [from, to, reloadKey])
  const t = load.data
  const head = (action?: ReactNode, count?: string) => <SectionHead id="ht-h" title="Verlauf" count={count} action={action} />
  if (load.error && !t) {
    return (
      <section className="sec" aria-labelledby="ht-h">
        {head()}
        <ErrorBox onRetry={load.reload}>{load.error}</ErrorBox>
      </section>
    )
  }
  if (!t) {
    return (
      <section className="sec" aria-labelledby="ht-h">
        {head()}
        <div className="card ht-loading" aria-hidden="true" />
      </section>
    )
  }
  if (!t.points.some((p) => p.notPreferredShare !== null)) return null
  const stale = t.from !== from || t.to !== to
  const text = verdictText(t.verdict, t)
  return (
    <section className={'sec ht-sec' + (stale ? ' is-stale' : '')} aria-labelledby="ht-h">
      {head(
        <InfoButton title="Verlauf lesen">
          <TrendLegend t={t} />
        </InfoButton>,
        t.unit === 'week' ? '12 Wochen' : '12 Monate',
      )}
      <div className="card ht-card">
        <div className={'ht-verdict' + (t.verdict.direction ? '' : ' is-none')}>
          <TrendArrow direction={t.verdict.direction} />
          <p>
            <b>{text.title}</b>
            <span>{text.sub}</span>
          </p>
        </div>
        <TrendChart key={`${t.from}|${t.to}`} t={t} />
      </div>
    </section>
  )
}
