// Prognosen (PLAN.md Abschnitt 16): Formate, das Diagramm des laufenden Monats (`ProjectionChart`), der Aufsatz
// der Hochrechnung im Monatsverlauf der Übersicht und die Einkaufsliste (Abhaken nur im Browser), die Seite und
// Übersicht teilen. Die Seite selbst steht in pages/Prognosen.tsx, die Klassen in styles/uebersicht.css (fc-*).
import { useMemo, useState, type ReactNode, type PointerEvent as ReactPointerEvent } from 'react'
import { dayNum, isoOf } from '../../shared/forecast.ts'
import type { ForecastResponse, MonthProjection, RestockItem } from '../../shared/types.ts'
import { MONTHS_LONG, MONTHS_SHORT, dateShort, eur, eurShort, type CategoryLookup } from './format.ts'
import { useWidth } from './uebersicht-ui.tsx'
import './styles/uebersicht.css'

export const WEEKDAYS_SHORT = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa']
export const WEEKDAYS_ADVERB = ['sonntags', 'montags', 'dienstags', 'mittwochs', 'donnerstags', 'freitags', 'samstags']

/** 70712 -> "707" (ganze Euro, ohne Zeichen) */
export function euros(cents: number): string {
  return Math.round(cents / 100).toLocaleString('de-DE')
}

/** „Sa 05.12.“ */
export function dayWithWeekday(iso: string): string {
  return `${WEEKDAYS_SHORT[new Date(iso + 'T00:00:00Z').getUTCDay()]} ${dateShort(iso)}`
}

/** Zeitfenster: „29.–30.11.“ im selben Monat, sonst „29.11.–02.12.“ */
export function dayRange(from: string, to: string): string {
  return from.slice(0, 7) === to.slice(0, 7) ? `${from.slice(8, 10)}.–${dateShort(to)}` : `${dateShort(from)}–${dateShort(to)}`
}

/** Rhythmus in Worten: „alle ~9 Tage“, „alle ~3 Wochen“ */
export function rhythm(days: number): string {
  if (days < 13) return `alle ~${Math.round(days)} Tage`
  const weeks = Math.round(days / 7)
  return weeks === 1 ? 'etwa wöchentlich' : `alle ~${weeks} Wochen`
}

/** „November“ aus „2026-11“ */
export function monthName(month: string): string {
  return MONTHS_LONG[Number(month.slice(5, 7)) - 1] ?? month
}

export function monthShortName(month: string): string {
  return MONTHS_SHORT[Number(month.slice(5, 7)) - 1] ?? month
}

/** Händlername kurz für enge Zeilen: lange Namen auf das erste Wort („Markt Discount GmbH“ → „Markt“). */
export function shortMerchant(name: string | null): string {
  if (!name) return 'Unbekannt'
  return name.length > 14 ? (name.split(/\s+/)[0] ?? name) : name
}

/** Gibt es eine Hochrechnung, die sich in der Übersicht zu zeigen lohnt? (nicht am letzten Tag) */
export function teaserProjection(m: MonthProjection | null | undefined, month: string | null): MonthProjection | null {
  return m && m.month === month && m.status !== 'none' && m.daysLeft > 0 ? m : null
}

/** Aufsatz in hellerer Tönung auf dem Balken des laufenden Monats bis zur Hochrechnung (Monatsverlauf der Übersicht). */
export function ProjectionCap({ m, totalCents, max, barHeight }: { m: MonthProjection; totalCents: number; max: number; barHeight: number }) {
  if (m.projectedCents <= totalCents) return null
  return (
    <span
      className="fc-mseg-proj"
      title={`Hochrechnung ${monthName(m.month)}: ~${eurShort(m.projectedCents)} (${euros(m.lowCents)}–${eurShort(m.highCents)})`}
      style={{ height: Math.max(3, Math.round(((m.projectedCents - totalCents) / max) * barHeight)) }}
    />
  )
}

// ---- Diagramm des laufenden Monats (Prognosen und Übersicht) ----------------------------------------------

/** 50 €, 100 €, … – Abstand der Hilfslinien für etwa vier Linien */
function niceStep(max: number): number {
  const steps = [500, 1000, 2000, 2500, 5000, 10000, 20000, 25000, 50000, 100000, 200000, 500000]
  return steps.find((s) => s >= max / 4) ?? 500000
}

/** kumulierte Linie als Treppe: Ausgaben eines Tages springen in seiner Mitte */
function stepPath(cum: number[], x: (d: number) => number, y: (c: number) => number): string {
  let p = `M${x(0)},${y(0)}`
  let prev = 0
  cum.forEach((c, i) => {
    if (c !== prev) p += `H${x(i + 0.5)}V${y(c)}`
    prev = c
  })
  return p + `H${x(cum.length)}`
}

/**
 * Monatsverlauf: Treppe bisher (schwarz), Hochrechnung gestrichelt, Spanne als graue Fläche, Vormonat als
 * graue Linie, Linie „heute“. Antippen oder Überfahren zeigt die Werte eines Tages. Steht auf der Seite
 * Prognosen und in der Übersicht (Karte „Dezember läuft“), solange es eine Hochrechnung gibt.
 */
export function ProjectionChart({ m }: { m: MonthProjection }) {
  const [ref, w] = useWidth<HTMLDivElement>()
  const [hoverDay, setHoverDay] = useState<number | null>(null)
  const narrow = w < 560
  const h = narrow ? 230 : 300
  const padR = narrow ? 64 : 84
  const padT = 34
  const padB = 24
  const prev = m.previous
  const days = Math.max(m.daysInMonth, prev?.days ?? 0)
  const top = Math.max(m.highCents, m.projectedCents, prev?.totalCents ?? 0, 1)
  const step = niceStep(top)
  const yMax = Math.ceil((top * 1.04) / step) * step
  const plotW = Math.max(1, w - padR)
  const x = (d: number) => (d / days) * plotW
  const y = (c: number) => padT + (1 - Math.max(0, c) / yMax) * (h - padT - padB)
  const base = y(0)

  const grid: number[] = []
  for (let v = step; v <= yMax; v += step) grid.push(v)
  const ticks = [1, 8, 15, 22, 29].filter((d) => d <= m.daysInMonth)
  const nowX = x(m.day)
  const nowAnchor = nowX > plotW - 40 ? 'end' : nowX < 30 ? 'start' : 'middle'
  const endX = plotW + 8
  const projY = y(m.projectedCents)
  let prevY = prev ? y(prev.totalCents) : 0
  if (prev && Math.abs(prevY - projY) < 30) prevY = prevY < projY ? projY - 30 : projY + 30

  // Maus: Werte beim Überfahren. Finger: Antippen zeigt sie und lässt sie stehen; derselbe Tag noch einmal
  // oder rechts neben das Diagramm getippt blendet sie aus.
  function dayAt(e: ReactPointerEvent<SVGSVGElement>): number | null {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left
    return px > plotW ? null : Math.min(m.daysInMonth, Math.max(1, Math.round((px / plotW) * days + 0.5)))
  }
  function onMove(e: ReactPointerEvent<SVGSVGElement>) {
    if (e.pointerType === 'mouse') setHoverDay(dayAt(e))
  }
  function onDown(e: ReactPointerEvent<SVGSVGElement>) {
    const d = dayAt(e)
    setHoverDay(e.pointerType === 'mouse' || d !== hoverDay ? d : null)
  }

  let tip: ReactNode = null
  if (hoverDay !== null && w > 0) {
    const d = hoverDay
    const iso = isoOf(dayNum(m.month + '-01') + d - 1)
    const rows: Array<[string, string, boolean]> = []
    let valueY: number
    if (d <= m.day) {
      const cum = m.cumulative[d - 1]!
      rows.push(['bis dahin', eur(cum), true], ['an dem Tag', eur(cum - (d > 1 ? m.cumulative[d - 2]! : 0)), false])
      valueY = y(cum)
    } else {
      const point = m.fan.find((p) => p.day === d)
      if (point) rows.push(['erwartet', `~${eurShort(point.mid)}`, true], ['Spanne', `${euros(point.low)}–${eurShort(point.high)}`, false])
      valueY = y(point?.mid ?? m.projectedCents)
    }
    if (prev && d <= prev.days) rows.push([`1.–${d}. ${monthShortName(prev.month)}`, eurShort(prev.cumulative[d - 1]!), false])
    const tipW = 196
    const left = Math.min(Math.max(0, x(d - 0.5) - tipW / 2), Math.max(0, w - tipW))
    const topPx = valueY > h / 2 ? Math.max(0, valueY - 96) : valueY + 14
    tip = (
      <div className="fc-tip inverse" style={{ left, top: topPx, width: tipW }}>
        <strong>{dayWithWeekday(iso)}</strong>
        {rows.map(([label, value, bold]) => (
          <span key={label} className="fc-tip-row">
            <span>{label}</span>
            {bold ? <b>{value}</b> : <span>{value}</span>}
          </span>
        ))}
      </div>
    )
  }

  return (
    <div className="fc-chart" ref={ref}>
      {w > 0 && (
        <svg
          viewBox={`0 0 ${w} ${h}`}
          height={h}
          role="img"
          aria-label={`Ausgaben ${monthName(m.month)}: bisher ${eurShort(m.spentCents)}, Hochrechnung etwa ${eurShort(m.projectedCents)}${m.daysLeft > 0 ? `, Spanne ${euros(m.lowCents)} bis ${eurShort(m.highCents)}` : ''}${prev ? `, ${monthName(prev.month)} ${eurShort(prev.totalCents)}` : ''}`}
          onPointerMove={onMove}
          onPointerDown={onDown}
          onPointerLeave={(e) => e.pointerType === 'mouse' && setHoverDay(null)}
        >
          {grid.map((v) => (
            <line key={v} className="fc-c-grid" x1={0} x2={plotW} y1={y(v)} y2={y(v)} />
          ))}
          <line className="fc-c-base" x1={0} x2={plotW} y1={base} y2={base} />
          {ticks.map((d) => (
            <text key={d} className="fc-c-axis" x={x(d - 0.5)} y={base + 15} textAnchor="middle">
              {d}.{narrow ? '' : `${m.month.slice(5, 7)}.`}
            </text>
          ))}
          {m.fan.length > 0 && (
            <polygon
              className="fc-c-band"
              points={[`${nowX},${y(m.spentCents)}`, ...m.fan.map((p) => `${x(p.day)},${y(p.high)}`), ...m.fan.slice().reverse().map((p) => `${x(p.day)},${y(p.low)}`)].join(' ')}
            />
          )}
          {prev && <path className="fc-c-prev" d={stepPath(prev.cumulative, x, y)} />}
          <line className="fc-c-now" x1={nowX} x2={nowX} y1={padT - 18} y2={base} />
          <text className="fc-c-now-label" x={nowX} y={padT - 22} textAnchor={nowAnchor}>
            heute
          </text>
          {m.fan.length > 0 && <polyline className="fc-c-proj" points={[`${nowX},${y(m.spentCents)}`, ...m.fan.map((p) => `${x(p.day)},${y(p.mid)}`)].join(' ')} />}
          <path className="fc-c-actual" d={stepPath(m.cumulative, x, y)} />
          <circle className="fc-c-dot" cx={nowX} cy={y(m.spentCents)} r={4.5} />
          {m.fan.length > 0 ? (
            <>
              <text className="fc-c-label" x={endX} y={projY + 4}>
                ~{eurShort(m.projectedCents)}
              </text>
              <text className="fc-c-label-quiet" x={endX} y={projY + 17}>
                {euros(m.lowCents)}–{euros(m.highCents)}
              </text>
            </>
          ) : (
            <text className="fc-c-label" x={endX} y={projY + 4}>
              {eurShort(m.spentCents)}
            </text>
          )}
          {prev && (
            <text className="fc-c-label-quiet" x={endX} y={Math.min(base - 2, Math.max(12, prevY + 4))}>
              {monthShortName(prev.month)} {eurShort(prev.totalCents)}
            </text>
          )}
          {grid.map((v) => (
            <text key={v} className="fc-c-axis fc-c-halo" x={0} y={y(v) - 4}>
              {euros(v)} €
            </text>
          ))}
          {hoverDay !== null && <line className="fc-c-hover" x1={x(hoverDay - 0.5)} x2={x(hoverDay - 0.5)} y1={padT - 6} y2={base} />}
        </svg>
      )}
      {tip}
    </div>
  )
}

// ---- Einkaufsliste (nur im Browser) -------------------------------------------------------------------

/**
 * Abgehakt, von Hand dazugenommen, von Hand entfernt – je Produkt mit dem Tag des letzten Kaufs. Kommt ein
 * neuer Kauf dazu, verfällt die Markierung: Das Produkt ist dann gekauft und kommt später wieder frisch auf
 * die Liste.
 */
interface ListMarks {
  checked: Record<string, string>
  added: Record<string, string>
  removed: Record<string, string>
}
const LIST_KEY = 'hb-prognosen-liste'
const emptyMarks = (): ListMarks => ({ checked: {}, added: {}, removed: {} })

function readMarks(): ListMarks {
  try {
    const raw = localStorage.getItem(LIST_KEY)
    if (!raw) return emptyMarks()
    const v = JSON.parse(raw) as Partial<ListMarks>
    const rec = (x: unknown): Record<string, string> =>
      x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).filter(([, d]) => typeof d === 'string')) : {}
    return { checked: rec(v.checked), added: rec(v.added), removed: rec(v.removed) }
  } catch {
    return emptyMarks()
  }
}

function writeMarks(marks: ListMarks): void {
  try {
    localStorage.setItem(LIST_KEY, JSON.stringify(marks))
  } catch {
    // ohne Speicher (privates Fenster): gilt nur bis zum Neuladen
  }
}

export interface ShoppingListState {
  items: RestockItem[]
  onList: (key: string) => boolean
  isChecked: (key: string) => boolean
  toggleCheck: (key: string) => void
  toggleOnList: (key: string) => void
  resetChecked: () => void
}

/** Einkaufsliste: Vorschlag des Servers plus von Hand dazugenommen, minus entfernt; sortiert nach Kategorie. */
export function useShoppingList(f: ForecastResponse, cat?: CategoryLookup): ShoppingListState {
  const [marks, setMarks] = useState<ListMarks>(readMarks)
  const byKey = useMemo(() => new Map([...f.restock, ...f.recurring].map((i) => [i.key, i])), [f])
  const suggested = useMemo(() => new Set(f.shopping), [f])
  const valid = (rec: Record<string, string>, key: string) => {
    const item = byKey.get(key)
    return item !== undefined && rec[key] === item.lastDate
  }
  const isOn = (m: ListMarks, key: string) => (suggested.has(key) && !valid(m.removed, key)) || valid(m.added, key)
  const onList = (key: string) => isOn(marks, key)
  const update = (change: (m: ListMarks) => void) =>
    setMarks((prev) => {
      // Nur gültige Markierungen behalten (Produkt bekannt, seitdem nicht gekauft)
      const keep = (rec: Record<string, string>) => Object.fromEntries(Object.entries(rec).filter(([k]) => valid(rec, k)))
      const next = { checked: keep(prev.checked), added: keep(prev.added), removed: keep(prev.removed) }
      change(next)
      writeMarks(next)
      return next
    })
  const rank = (i: RestockItem) => (cat ? cat(i.categoryId).rank : 0)
  const items = [...new Set([...f.shopping, ...Object.keys(marks.added)])]
    .filter(onList)
    .map((k) => byKey.get(k)!)
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'de'))
  return {
    items,
    onList,
    isChecked: (key) => valid(marks.checked, key),
    toggleCheck: (key) =>
      update((m) => {
        if (valid(m.checked, key)) delete m.checked[key]
        else m.checked[key] = byKey.get(key)!.lastDate
      }),
    toggleOnList: (key) =>
      update((m) => {
        const lastDate = byKey.get(key)!.lastDate
        if (isOn(m, key)) {
          delete m.added[key]
          delete m.checked[key]
          if (suggested.has(key)) m.removed[key] = lastDate
        } else {
          delete m.removed[key]
          if (!suggested.has(key)) m.added[key] = lastDate
        }
      }),
    resetChecked: () =>
      update((m) => {
        m.checked = {}
      }),
  }
}
