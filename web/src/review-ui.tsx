// Bausteine des Bereichs Prüfen (Richtung C, docs/DESIGN.md „Bereich Prüfen“): Fragekarte als Held oder als
// Karte in der Liste, Ausschnitt vom Foto und große Antworten. Benutzt von pages/Review.tsx und JoinCard in
// parts-ui.tsx; Klassen `rv-*` in styles/pruefen.css.
import { useState, type CSSProperties, type FormEvent, type ReactNode } from 'react'
import { markPolygon, type LineMark } from '../../shared/line-positions.ts'
import { cropView, markView } from '../../shared/review-crop.ts'
import { openPhotoViewer, type ViewerPhoto } from './photo-viewer.tsx'
import { Icon, InfoButton, SignalTag } from './ui.tsx'

export type QuestionVariant = 'hero' | 'list'

/**
 * Eine Frage: oben die Marke „! Datum fehlt“ und das „i“, darunter Bild (Ausschnitt), die gelesene Zeile, die
 * Frage in einem Satz, ein Satz dazu und die Antworten. `hero` = der Held beim Prüfen in Karten (dunkel, groß),
 * `list` = Karte in der Liste (hell, kompakt, mit `meta` oben).
 */
export function Question({
  variant,
  id,
  kick,
  info,
  meta,
  media,
  raw,
  question,
  sub,
  children,
  after,
  className,
}: {
  variant: QuestionVariant
  /** Grundlage für die IDs (Überschrift) */
  id: string
  kick: string
  info?: { title: string; content: ReactNode }
  /** nur in der Liste: Händler, Datum, Link zum Bon */
  meta?: ReactNode
  media?: ReactNode
  raw?: ReactNode
  question: ReactNode
  sub?: ReactNode
  /** Antworten */
  children: ReactNode
  /** unter den Antworten, z. B. „merken“ */
  after?: ReactNode
  className?: string
}) {
  const hero = variant === 'hero'
  const H = hero ? 'h2' : 'h3'
  const titleId = `rv-q-${id}`
  const body = (
    <>
      <div className="rv-top">
        <SignalTag size={hero ? 'md' : 'sm'}>{kick}</SignalTag>
        {!hero && meta && <span className="rv-meta">{meta}</span>}
        {info && (
          <InfoButton title={info.title} label={`${info.title} (${kick})`}>
            {info.content}
          </InfoButton>
        )}
      </div>
      {media}
      {raw}
      <H id={titleId} className="rv-q" lang="de">
        {question}
      </H>
      {sub && <p className="rv-s">{sub}</p>}
      <div className="rv-ans">{children}</div>
      {after}
    </>
  )
  const cls = (hero ? 'hero-card rv-card rv-hero' : 'card rv-card rv-li') + (className ? ' ' + className : '')
  return hero ? (
    <section className={cls} aria-labelledby={titleId}>
      {body}
    </section>
  ) : (
    <article className={cls} aria-labelledby={titleId}>
      {body}
    </article>
  )
}

/** Die gelesene Zeile unter dem Bild: Bezeichnung, Text wie gedruckt (Helix Mono), Betrag rechts. */
export function RawLine({
  label,
  text,
  amount,
  unsure,
  plain,
}: {
  label: string
  text: ReactNode
  amount?: ReactNode
  unsure?: boolean
  /** kein Bon-Text, sondern eine Angabe der App (Händler · Artikel): Text in Geist, nur der Betrag in Helix Mono */
  plain?: boolean
}) {
  return (
    <p className={plain ? 'rv-raw rv-raw-plain' : 'rv-raw'}>
      <span className="rv-raw-text">
        <em className={unsure ? 'rv-raw-unsure' : undefined}>
          {unsure && <Icon name="question" size={10} strokeWidth={2.8} />}
          {label}
        </em>
        {text}
      </span>
      {amount != null && <span className="rv-raw-amt">{amount}</span>}
    </p>
  )
}

/** Seitenverhältnis (Höhe / Breite) der Ausschnitte; passend dazu `visible` der Fotohöhe. */
export const CROP_RATIO = { hero: 0.6, list: 0.8, pair: 0.95 } as const

/**
 * Ausschnitt vom Foto. Mit `mark` (Lage der Zeile bekannt, PLAN.md Abschnitt 21) eng um die Zeile und mit
 * Markierung, die schräg mitläuft. Sonst um die Stelle `center` (0 = oben, 1 = unten), geschätzt aus der
 * Zeilennummer und ohne Markierung (shared/review-crop.ts). Tippen öffnet den Fotobetrachter mit `photos`
 * ab `start`.
 */
export function PhotoCrop({
  src,
  center,
  mark = null,
  ratio,
  visible,
  label,
  photos,
  start = 0,
  caption,
}: {
  src: string
  center: number
  /** Lage der Zeile; null = unbekannt, dann gilt `center` */
  mark?: LineMark | null
  ratio: number
  visible?: number
  /** für Bildschirmleser: was das Foto zeigt */
  label: string
  photos?: ViewerPhoto[]
  start?: number
  caption?: ReactNode
}) {
  // Seitenverhältnis des Fotos erst nach dem Laden bekannt; vorbereitete Fotos sind meist 3 : 4.
  const [imageRatio, setImageRatio] = useState(4 / 3)
  // Die Markierung erst mit dem Foto: Allein auf der leeren Fläche sagt sie nichts.
  const [loaded, setLoaded] = useState(false)
  const view = mark ? markView(mark, imageRatio, ratio) : { ...cropView(center, imageRatio, ratio, visible), centerX: 0.5 }
  const style = { '--rv-ratio': String(ratio) } as CSSProperties
  const button = (
    <button
      type="button"
      className="rv-crop"
      style={style}
      aria-label={`${label}${mark ? ', Zeile markiert' : ''} – ganzes Foto öffnen`}
      onClick={(e) => openPhotoViewer(photos ?? [{ src, label }], start, e.currentTarget)}
    >
      <span className="rv-crop-view" style={{ width: `${view.zoom * 100}%`, transform: `translate(${-view.centerX * 100}%, ${-view.center * 100}%)` }}>
        <img
          src={src}
          alt=""
          loading="lazy"
          draggable={false}
          onLoad={(e) => {
            const img = e.currentTarget
            if (img.naturalWidth > 0) setImageRatio(img.naturalHeight / img.naturalWidth)
            setLoaded(true)
          }}
        />
        {mark && loaded && (
          <svg className="rv-crop-mark" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
            <polygon points={markPolygon(mark)} />
          </svg>
        )}
      </span>
      <span className="rv-crop-zoom" aria-hidden="true">
        <Icon name="expand" size={16} strokeWidth={2.4} />
      </span>
    </button>
  )
  if (!caption) return button
  return (
    <figure className="rv-fig">
      {button}
      <figcaption className="rv-fig-cap">{caption}</figcaption>
    </figure>
  )
}

/** Großer Knopf für den Vorschlag: vorn Haken (oder Farb-/Musterfeld), Titel groß, Unterzeile klein. */
export function AnswerYes({
  title,
  sub,
  lead,
  onClick,
  disabled,
  type = 'button',
  ariaLabel,
}: {
  title: ReactNode
  sub?: ReactNode
  /** statt des Hakens, z. B. das Farbfeld der Kategorie */
  lead?: ReactNode
  onClick?: () => void
  disabled?: boolean
  type?: 'button' | 'submit'
  ariaLabel?: string
}) {
  return (
    <button type={type} className="rv-yes" disabled={disabled} onClick={onClick} aria-label={ariaLabel}>
      {lead ?? (
        <span className="rv-ck" aria-hidden="true">
          <Icon name="check" size={19} strokeWidth={3} />
        </span>
      )}
      <span className="rv-yes-t">
        <b>{title}</b>
        {sub && <small>{sub}</small>}
      </span>
    </button>
  )
}

/** Zweite Antwort: Umriss, Text in der Mitte. */
export function AnswerAlt({
  children,
  onClick,
  disabled,
  pressed,
  expanded,
  ariaLabel,
}: {
  children: ReactNode
  onClick: () => void
  disabled?: boolean
  pressed?: boolean
  /** klappt etwas auf (z. B. alle Kategorien) */
  expanded?: boolean
  ariaLabel?: string
}) {
  return (
    <button
      type="button"
      className="rv-alt"
      disabled={disabled}
      aria-pressed={pressed}
      aria-expanded={expanded}
      aria-label={ariaLabel}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

/** Leise Antwort ohne Rahmen: „Alle Kategorien …“, „Anderes Datum“. */
export function AnswerLater({ children, onClick, expanded }: { children: ReactNode; onClick: () => void; expanded?: boolean }) {
  return (
    <button type="button" className="rv-later" aria-expanded={expanded} onClick={onClick}>
      {children}
    </button>
  )
}

/** „Für diesen Bon-Text merken“ (Häkchen, klein unter den Antworten). */
export function RememberCheck({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="rv-remember">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  )
}

/** Datum selbst eingeben (`Anderes Datum`): Feld und „Übernehmen“. */
export function DateForm({ initial, busy, onSubmit }: { initial: string; busy: boolean; onSubmit: (date: string) => void }) {
  const [value, setValue] = useState(initial)
  function submit(e: FormEvent) {
    e.preventDefault()
    if (value) onSubmit(value)
  }
  return (
    <form className="rv-form" onSubmit={submit}>
      <label className="field">
        <span className="field-label">Datum des Einkaufs</span>
        <input className="input" type="date" value={value} required onChange={(e) => setValue(e.target.value)} />
      </label>
      <button type="submit" className="btn btn-primary" disabled={busy || !value}>
        Übernehmen
      </button>
    </form>
  )
}
