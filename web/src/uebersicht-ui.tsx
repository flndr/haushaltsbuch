// Kleine Bausteine des Bereichs Übersicht (Übersicht, Gesundheit, Prognosen) im Stil Richtung C. Klassen
// `ov-*` in styles/uebersicht.css. Was sich bewährt, gehört später nach ui.tsx (siehe docs/DESIGN.md
// „Bereich Übersicht“).
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router'
import type { HealthTrendPoint, MonthProjection } from '../../shared/types.ts'
import { eur, eurShort } from './format.ts'
import { Icon } from './ui.tsx'
import './styles/uebersicht.css'

/** Breites Fenster (Desktop mit Platz für Spalten); folgt Größenänderungen. */
export function useWide(query = '(min-width: 1000px)'): boolean {
  const get = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches
  const [wide, setWide] = useState(get)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia(query)
    const on = () => setWide(mq.matches)
    on()
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [query])
  return wide
}

/**
 * Breite eines Elements (für Diagramme), folgt Größenänderungen. Eine kurz gemeldete Breite 0 (beim Umbau der
 * Seite, in ganzseitigen Aufnahmen von Chromium beobachtet) wird übergangen, damit das Diagramm nicht verschwindet.
 */
export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => {
      if (el.clientWidth > 0) setWidth(el.clientWidth)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return [ref, width] as const
}

/** Positionen-Seite mit Zeitraum und weiteren Parametern (z. B. kat, gesund, produkt). */
export function positionsLink(from: string, to: string, extra: Record<string, string> = {}): string {
  return '/positionen?' + new URLSearchParams({ von: from, bis: to, ...extra }).toString()
}

/** Link mit Zeitraum, z. B. „/gesundheit?von=…&bis=…“. */
export function withRange(path: string, from: string, to: string): string {
  return path + '?' + new URLSearchParams({ von: from, bis: to }).toString()
}

/**
 * Kompakte Zeile, die zu einer eigenen Seite führt (Übersicht: „Gesundheit 85 % bevorzugt“): leise
 * Bezeichnung, große Zahl mit kleinem Zusatz, rechts eine kleine Grafik und der Pfeil.
 */
export function TeaserRow({
  to,
  label,
  value,
  unit,
  sub,
  figure,
  ariaLabel,
}: {
  to: string
  label: ReactNode
  value: ReactNode
  unit?: ReactNode
  sub?: ReactNode
  figure?: ReactNode
  ariaLabel?: string
}) {
  return (
    <Link to={to} className="card ov-teaser" aria-label={ariaLabel}>
      <span className="ov-teaser-txt">
        <span className="ov-teaser-lbl">{label}</span>
        <span className="ov-teaser-val">
          {value}
          {unit && <small>{unit}</small>}
        </span>
        {sub && <span className="ov-teaser-sub">{sub}</span>}
      </span>
      {figure && (
        <span className="ov-teaser-fig" aria-hidden="true">
          {figure}
        </span>
      )}
      <Icon name="chevRight" size={20} />
    </Link>
  )
}

/**
 * Kleiner Verlauf „bevorzugt“ je Woche bzw. Monat (Säulen in Grau, die laufende in Tinte; unsicher
 * heller getönt, nichts eingestuft als flacher Strich). Nur Schmuck neben der Zahl – die Werte stehen auf
 * der Seite „Gesundheit“.
 */
export function HealthSpark({ points }: { points: HealthTrendPoint[] }) {
  const shown = points.slice(-8)
  const last = shown.findLastIndex((p) => p.notPreferredShare !== null)
  return (
    <span className="ov-spark">
      {shown.map((p, i) => {
        if (p.notPreferredShare === null) return <i key={p.from} className="is-none" />
        const share = 1 - p.notPreferredShare
        return (
          <i
            key={p.from}
            className={(i === last ? 'is-now' : '') + (p.uncertain ? ' is-uncertain' : '')}
            style={{ '--h': `${Math.max(10, Math.round(share * 100))}%` } as CSSProperties}
          />
        )
      })}
    </span>
  )
}

/**
 * Hochrechnung als schmaler Balken: bisher in Tinte, bis zur Hochrechnung eine hellere Tönung der Tinte
 * (in Balken nie gestrichelt), Spanne grau. Die Zahl steht daneben.
 */
export function ProjectionMini({ m }: { m: MonthProjection }) {
  const max = Math.max(m.highCents, m.projectedCents, m.spentCents, 1)
  const pct = (v: number) => `${((Math.max(0, v) / max) * 100).toFixed(2)}%`
  return (
    <span className="ov-pbar" title={`bisher ${eur(m.spentCents)}, Hochrechnung etwa ${eurShort(m.projectedCents)}`}>
      {m.highCents > m.lowCents && <span className="ov-pbar-band" style={{ left: pct(m.lowCents), width: pct(m.highCents - m.lowCents) }} />}
      <span className="ov-pbar-proj" style={{ width: pct(m.projectedCents) }} />
      <span className="ov-pbar-spent" style={{ width: pct(m.spentCents) }} />
    </span>
  )
}
