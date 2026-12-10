// Wiederverwendbare Bausteine im Stil Richtung C „Ein Held pro Bildschirm“ (siehe docs/DESIGN.md).
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode, type SelectHTMLAttributes } from 'react'
import { createPortal } from 'react-dom'
import { Link, useOutletContext } from 'react-router'
import type { LineKind, ReadStatus } from '../../shared/types.ts'
import { AREAS, AREA_LABEL, EXCLUDED_STYLE, KIND_LABEL, type CategoryLook } from './format.ts'
import { readTheme, saveTheme, type ThemeChoice } from './theme.ts'

// ---- Icons ---------------------------------------------------------------------------------------

/** Strich-Icons mit runden Enden: viewBox 24 (Navigation, Aktionen) bzw. 16 (Status-Zeichen und Sortierpfeile). */
export const ICONS = {
  upload: 'M12 16V4M7 9l5-5 5 5M4 20h16',
  queue: 'M4 6h16M4 12h16M4 18h10',
  // Prüfen: Liste mit Haken (Tab-Leiste)
  review: 'M4 6.5h11M4 12h8M4 17.5h6M14 17l2.5 2.5L21 15',
  home: 'M4 10.5L12 4l8 6.5V20h-5v-6H9v6H4z',
  chart: 'M4 20V11M10 20V5M16 20v-6M21 20H3',
  list: 'M9 6h11M9 12h11M9 18h11M4 6h1M4 12h1M4 18h1',
  receipts: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9.5 8h5M9.5 12h5',
  camera: 'M3.5 8.5H7l2-3h6l2 3h3.5V19h-17zM8.5 13.5a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0',
  gallery: 'M5.5 5.5h13a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2zM3.5 16l5-5 4 4 2.5-2.5 5.5 5M14.2 9.5a1.3 1.3 0 1 0 2.6 0a1.3 1.3 0 1 0-2.6 0',
  filter: 'M4 7h9M18 7h2M4 17h3M11 17h9M13.2 7a2.3 2.3 0 1 0 4.6 0a2.3 2.3 0 1 0-4.6 0M6.2 17a2.3 2.3 0 1 0 4.6 0a2.3 2.3 0 1 0-4.6 0',
  more: 'M4.2 12a1.3 1.3 0 1 0 2.6 0a1.3 1.3 0 1 0-2.6 0M10.7 12a1.3 1.3 0 1 0 2.6 0a1.3 1.3 0 1 0-2.6 0M17.2 12a1.3 1.3 0 1 0 2.6 0a1.3 1.3 0 1 0-2.6 0',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  chevLeft: 'M15 5.5L8.5 12l6.5 6.5',
  chevRight: 'M9 5.5l6.5 6.5L9 18.5',
  chevDown: 'M6 9.5l6 6 6-6',
  back: 'M19 12H6M12 6l-6 6 6 6',
  forward: 'M5 12h13M12 6l6 6-6 6',
  close: 'M6.5 6.5l11 11M17.5 6.5l-11 11',
  trash: 'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7',
  plus: 'M12 5v14M5 12h14',
  expand: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  search: 'M17 10.5a6.5 6.5 0 1 0-13 0a6.5 6.5 0 1 0 13 0M20 20l-4.8-4.8',
  print: 'M7 9V3h10v6M7 17H3V9h18v8h-4M7 13h10v8H7z',
  scissors: 'M8.2 8.2L20 18M8.2 15.8L20 6M3.5 6a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0M3.5 18a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0',
  // Teile eines langen Bons: zwei versetzte Fotos (Nahtstelle), Pfeil nach unten (Trenner in der Zeilenliste)
  join: 'M4 3h11v11H4zM9 10h11v11H9z',
  down: 'M12 4v15M6 13l6 6 6-6',
  // Navigation (PLAN.md Abschnitt 25): Menü (drei Striche), Gesundheit (Blatt), Prognosen (Kurve mit Pfeil),
  // Seitenleiste einklappen bzw. ausklappen (Rahmen mit Leiste und Pfeil)
  menu: 'M4 7h16M4 12h16M4 17h16',
  health: 'M5 19c0-7.5 5-13 14-14 0 8.5-5.5 14-14 14zM5 19l8-8',
  forecast: 'M4 18l5.5-5.5 4 3L20 8M15 8h5v5',
  sidebar: 'M4 5.5h16v13H4zM9.5 5.5v13M16 10l-2 2 2 2',
  sidebarOpen: 'M4 5.5h16v13H4zM9.5 5.5v13M13.5 10l2 2-2 2',
  // Einstellungen: Zahnrad mit sechs Zähnen und Loch
  gear: 'M9.98 5.4L10.17 2.58h3.66l.19 2.82A6.9 6.9 0 0 1 16.71 6.95L19.25 5.7l1.83 3.17-2.36 1.58A6.9 6.9 0 0 1 18.72 13.55l2.36 1.58-1.83 3.17-2.54-1.25A6.9 6.9 0 0 1 14.02 18.6l-.19 2.82h-3.66l-.19-2.82A6.9 6.9 0 0 1 7.29 17.05L4.75 18.3l-1.83-3.17 2.36-1.58A6.9 6.9 0 0 1 5.28 10.45L2.92 8.87 4.75 5.7l2.54 1.25A6.9 6.9 0 0 1 9.98 5.4zM9.1 12a2.9 2.9 0 1 0 5.8 0a2.9 2.9 0 1 0-5.8 0',
  // Von Hand eingetragen (Einkauf ohne Bon): Stift
  pen: 'M4 20l1-4.5L16.5 4l3.5 3.5L8.5 19zM14 6.5l3.5 3.5',
  // 16er: Status und Sortierung
  ok: 'M3.5 8.5l3 3 6-7',
  question: 'M5.6 5.8a2.4 2.4 0 1 1 3.4 2.2c-.6.3-1 .8-1 1.5v.7M8 12.6v.3',
  bang: 'M8 3v6.4M8 12.6v.3',
  cross: 'M4.5 4.5l7 7M11.5 4.5l-7 7',
  running: 'M8 2.5a5.5 5.5 0 1 0 5.5 5.5',
  waiting: 'M4 8h.01M8 8h.01M12 8h.01',
  sortUp: 'M8 13V3M4 7l4-4 4 4',
  sortDown: 'M8 3v10M4 9l4 4 4-4',
  sortNone: 'M5 6l3-3 3 3M5 10l3 3 3-3',
  // Rabatt/Pfand unter seinem Artikel
  child: 'M4 2.5v6.5h8.5M10 6.5l2.5 2.5-2.5 2.5',
  // „Ausgeschlossen“: nicht im Haushaltsbuch (Kreis mit Schrägstrich)
  excluded: 'M8 2.5a5.5 5.5 0 1 0 0 11a5.5 5.5 0 1 0 0-11M4.2 4.2l7.6 7.6',
} as const

export type IconName = keyof typeof ICONS
const SMALL = new Set<IconName>(['ok', 'question', 'bang', 'cross', 'running', 'waiting', 'sortUp', 'sortDown', 'sortNone', 'child', 'excluded'])

/** „running“ (Bogen) dreht sich überall, wo es steht: Knopf, Zeile, Zeichen (`.icon-spin` in styles/base.css). */
export function Icon({ name, size, strokeWidth }: { name: IconName; size?: number; strokeWidth?: number }) {
  const vb = SMALL.has(name) ? 16 : 24
  return (
    <svg
      aria-hidden="true"
      width={size ?? vb}
      height={size ?? vb}
      viewBox={`0 0 ${vb} ${vb}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth ?? (vb === 16 ? 2.6 : 2)}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={name === 'running' ? 'icon icon-spin' : 'icon'}
    >
      <path d={ICONS[name]} />
    </svg>
  )
}

// ---- Status: nie nur Farbe – immer Form, Zeichen und Text --------------------------------------
//
//   ok         schwarzer Block mit Haken       („Summe stimmt“, „sicher gelesen“)
//   uncertain  gestrichelter Rahmen mit „?“    (gestrichelt heißt in der ganzen App „unsicher“)
//   unreadable gestrichelter Rahmen mit „✕“    (nicht lesbar)
//   hint       Umriss mit „!“                  („Datum fehlt“, Summe weicht ab, Fehler)
//   neutral    graue Fläche ohne Zeichen       (reine Info, z. B. „16 Artikel“)

export type Tone = 'ok' | 'uncertain' | 'unreadable' | 'hint' | 'neutral'

const TONE_ICON: Record<Tone, IconName | null> = {
  ok: 'ok',
  uncertain: 'question',
  unreadable: 'cross',
  hint: 'bang',
  neutral: null,
}

export function Badge({ tone, children, title, size = 'sm' }: { tone: Tone; children: ReactNode; title?: string; size?: 'sm' | 'md' }) {
  const icon = TONE_ICON[tone]
  return (
    <span className={`badge badge-${tone}` + (size === 'md' ? ' badge-md' : '')} title={title}>
      {icon && <Icon name={icon} size={size === 'md' ? 13 : 11} strokeWidth={2.8} />}
      {children}
    </span>
  )
}

/** Quadratisches Zeichen vor einer Zeile (26 px). `label` ersetzt das Zeichen, z. B. eine Nummer. */
export function Mark({ tone, label }: { tone: Exclude<Tone, 'neutral'>; label?: ReactNode }) {
  const icon = TONE_ICON[tone]
  return (
    <span aria-hidden="true" className={`mark mark-${tone}`}>
      {label ?? (icon && <Icon name={icon} size={15} strokeWidth={2.8} />)}
    </span>
  )
}

/** Zustand in einer Warteschlange ohne Farbe: Punkte = wartet, drehender Bogen = läuft, Haken = fertig, „!“ = Fehler. */
export type StepState = 'wait' | 'run' | 'ok' | 'err'

export function StepMark({ state }: { state: StepState }) {
  if (state === 'ok') return <Mark tone="ok" />
  if (state === 'err') return <Mark tone="hint" />
  return (
    <span aria-hidden="true" className={`mark mark-${state}`}>
      <Icon name={state === 'run' ? 'running' : 'waiting'} size={15} strokeWidth={2.6} />
    </span>
  )
}

export const READ_STATUS: Record<ReadStatus, { label: string; tone: Tone }> = {
  ok: { label: 'sicher', tone: 'ok' },
  uncertain: { label: 'unsicher', tone: 'uncertain' },
  unreadable: { label: 'nicht lesbar', tone: 'unreadable' },
}

export function ReadBadge({ status }: { status: ReadStatus }) {
  const s = READ_STATUS[status]
  if (status === 'ok') {
    // sicher: kein Rahmen, nur Haken und Text – Hervorhebung bleibt den Problemen vorbehalten
    return (
      <span className="read-ok">
        <Icon name="ok" size={12} strokeWidth={2.6} />
        {s.label}
        <span className="visually-hidden"> gelesen</span>
      </span>
    )
  }
  return (
    <Badge tone={s.tone}>
      {s.label}
      {status === 'uncertain' && <span className="visually-hidden"> gelesen</span>}
    </Badge>
  )
}

/** Zeilenart als reine Info (graue Fläche, ohne Zeichen): „Rabatt“, „Pfand“, „Leergut“. */
export function KindBadge({ kind }: { kind: LineKind }) {
  if (kind === 'item') return null
  return <Badge tone="neutral">{KIND_LABEL[kind]}</Badge>
}

// ---- Seitenkopf, Hinweise, Leerzustände --------------------------------------------------------

/** Große Überschrift; die Schriftgröße schrumpft bei langen Titeln, damit nichts überläuft. */
export function PageHead({
  title,
  label,
  children,
  size = 'l',
}: {
  title: string
  label?: ReactNode
  children?: ReactNode
  size?: 'l' | 'xl'
}) {
  return (
    <header className="page-head">
      <div className="page-head-text">
        {label ? <span className="label">{label}</span> : <span className="label mobile-only">Haushaltsbuch</span>}
        <h1 className={'h1' + (size === 'xl' ? ' h1-xl' : '')} style={{ '--n': Math.max(4, title.length) } as CSSProperties}>
          {title}
        </h1>
      </div>
      {children}
    </header>
  )
}

export function ErrorBox({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  if (!children) return null
  return (
    <div className="alert" role="alert">
      <Mark tone="hint" />
      <span className="alert-text">{children}</span>
      {onRetry && (
        <button type="button" className="btn btn-small" onClick={onRetry}>
          Erneut versuchen
        </button>
      )}
    </div>
  )
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <p className="empty-title">{title}</p>
      {children}
    </div>
  )
}

export function Loading() {
  return (
    <p className="loading" role="status">
      <span className="loading-bar" aria-hidden="true" />
      Lädt …
    </p>
  )
}

// ---- Zahlen ----------------------------------------------------------------------------------------

/** Riesige Summe: Zahl und „€“ getrennt gesetzt; schrumpft mit der Stellenzahl. */
export function HeroAmount({ value, className }: { value: string; className?: string }) {
  return (
    <p className={'hero-amount' + (className ? ' ' + className : '')} style={{ '--n': value.length } as CSSProperties}>
      <span className="hero-num">{value}</span>
      <span className="hero-eur">€</span>
    </p>
  )
}

// ---- Kategorien ---------------------------------------------------------------------------------

/**
 * „Nicht im Haushaltsbuch“: graue, schraffierte Fläche mit Zeichen und Text (dieselbe Form wie die
 * Kategorie „Ausgeschlossen“), z. B. „Ausgeschlossen“ an einer Bon-Zeile oder „ausgeschlossen“ in der
 * Bon-Liste. Nie nur Farbe.
 */
export function ExcludedTag({ children = 'Ausgeschlossen', size = 'sm', title }: { children?: ReactNode; size?: 'sm' | 'md'; title?: string }) {
  return (
    <span className={'cat cat-tag cat-excluded' + (size === 'md' ? ' cat-tag-md' : '')} style={EXCLUDED_STYLE} title={title}>
      <Icon name="excluded" size={size === 'md' ? 13 : 11} strokeWidth={2.4} />
      {children}
    </span>
  )
}

/** Kategorie als Farbfläche mit Namen; Unklassifiziert gestrichelt mit „?“, Ausgeschlossen schraffiert mit Zeichen. */
export function CategoryTag({ look, size = 'sm' }: { look: CategoryLook; size?: 'sm' | 'md' }) {
  if (look.excluded) return <ExcludedTag size={size}>{look.name}</ExcludedTag>
  if (look.unclassified) {
    return (
      <span className={'cat-tag cat-tag-none' + (size === 'md' ? ' cat-tag-md' : '')}>
        <Icon name="question" size={11} strokeWidth={2.8} />
        {look.name}
      </span>
    )
  }
  return (
    <span className={'cat cat-tag' + (size === 'md' ? ' cat-tag-md' : '')} style={look.style}>
      {look.name}
    </span>
  )
}

export function CategorySwatch({ look, size = 14 }: { look: CategoryLook; size?: number }) {
  return (
    <span
      aria-hidden="true"
      className={look.unclassified ? 'cat-swatch cat-swatch-none' : 'cat cat-swatch' + (look.excluded ? ' cat-excluded' : '')}
      style={{ ...look.style, width: size, height: size }}
    />
  )
}

// ---- Unsicher: Vorschläge des Modells (Kategorie und Gesundheit) ----------------------------------

/** Sicherheit 0..1 als „62 %“; null ohne Angabe. */
export function confidenceText(confidence: number | null | undefined): string | null {
  return confidence == null ? null : `${Math.round(confidence * 100)} %`
}

/**
 * Unsicher eingestuft: der Vorschlag des Modells als Kennzeichen, gestrichelt mit „?“ (wie überall
 * „unsicher“), dazu „Vorschlag“. `swatch` = Farb- bzw. Musterfeld des Vorschlags (nur neben Text).
 */
export function UnsureTag({ swatch, children, title, size = 'sm' }: { swatch?: ReactNode; children: ReactNode; title?: string; size?: 'sm' | 'md' }) {
  return (
    <span className={'unsure-tag' + (size === 'md' ? ' unsure-tag-md' : '')} title={title}>
      <Icon name="question" size={size === 'md' ? 13 : 11} strokeWidth={2.8} />
      {swatch}
      <span className="unsure-name">{children}</span>
      <span className="unsure-sub">Vorschlag</span>
    </span>
  )
}

/**
 * Vorschlag mit einem Tipp übernehmen: gestrichelter Knopf (bedienbar, deshalb in Bedienfarbe) mit „?“,
 * Vorschlag und Sicherheit, rechts „Übernehmen“.
 */
export function SuggestButton({
  swatch,
  label,
  confidence,
  onAccept,
  disabled,
  ariaLabel,
}: {
  swatch?: ReactNode
  label: string
  confidence: number | null
  onAccept: () => void
  disabled?: boolean
  ariaLabel: string
}) {
  const conf = confidenceText(confidence)
  return (
    <button type="button" className="suggest" disabled={disabled} aria-label={ariaLabel} onClick={onAccept}>
      <Icon name="question" size={13} strokeWidth={2.8} />
      <span className="suggest-text">
        <span className="suggest-label">Vorschlag</span>
        <span className="suggest-value">
          {swatch}
          <strong>{label}</strong>
        </span>
        {conf && (
          <span className="suggest-conf" title="So sicher war sich das Modell">
            {conf}
          </span>
        )}
      </span>
      <span className="suggest-take" aria-hidden="true">
        <Icon name="ok" size={13} strokeWidth={3} />
        Übernehmen
      </span>
    </button>
  )
}

/**
 * Kategorie-Auswahl. Sichtbar ist ein Chip in der Farbe der gewählten Kategorie (Unklassifiziert
 * gestrichelt, Ausgeschlossen schraffiert); darüber liegt unsichtbar ein echtes <select> mit 16 px
 * Schrift (kein Zoom in iOS Safari, natives Auswahlmenü, Tastatur und Screenreader wie gewohnt).
 * Die Kategorien stehen nach Bereich in Gruppen, „Nicht im Haushaltsbuch“ zuletzt. `field` = volle Breite.
 */
export function CategorySelect({
  value,
  categories,
  cat,
  onChange,
  label,
  disabled,
  variant = 'chip',
}: {
  value: number | null
  categories: { id: number; name: string }[]
  cat: (id: number | null) => CategoryLook
  onChange: (id: number | null) => void
  label: string
  disabled?: boolean
  variant?: 'chip' | 'field'
}) {
  const look = cat(value)
  const groups = AREAS.map((area) => ({ area, items: categories.filter((c) => cat(c.id).area === area) })).filter((g) => g.items.length > 0)
  const ungrouped = categories.filter((c) => !AREAS.includes(cat(c.id).area!))
  return (
    <span
      className={
        'cat-pick' +
        (look.unclassified ? ' cat-pick-none' : ' cat') +
        (look.excluded ? ' cat-excluded' : '') +
        (variant === 'field' ? ' cat-pick-field' : '')
      }
      style={look.style}
    >
      <span className="cat-pick-face" aria-hidden="true">
        {look.unclassified && <Icon name="question" size={12} strokeWidth={2.8} />}
        {look.excluded && <Icon name="excluded" size={12} strokeWidth={2.4} />}
        <span className="cat-pick-name">{look.name}</span>
        <Icon name="chevDown" size={14} strokeWidth={2.6} />
      </span>
      <select
        className="cat-pick-select"
        aria-label={label}
        value={value == null ? '' : String(value)}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
      >
        <option value="">Unklassifiziert</option>
        {groups.map((g) => (
          <optgroup key={g.area} label={AREA_LABEL[g.area]}>
            {g.items.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </optgroup>
        ))}
        {ungrouped.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
    </span>
  )
}

// ---- Bedienelemente ------------------------------------------------------------------------------

/** Auswahlliste mit eigenem Pfeil (der Pfeil folgt der Schriftfarbe, auch auf Kategorieflächen). */
export function Select({
  wrapClassName,
  wrapStyle,
  className,
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { wrapClassName?: string; wrapStyle?: CSSProperties }) {
  return (
    <span className={'select-wrap' + (wrapClassName ? ' ' + wrapClassName : '')} style={wrapStyle}>
      <select className={'select' + (className ? ' ' + className : '')} {...props}>
        {children}
      </select>
      <Icon name="chevDown" size={16} strokeWidth={2.4} />
    </span>
  )
}

/** Segment-Umschalter: eine Gruppe von Knöpfen mit aria-pressed, der gewählte ist schwarz gefüllt. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  className,
  size = 'md',
}: {
  label: string
  options: readonly (readonly [T, ReactNode])[]
  value: T
  onChange: (v: T) => void
  className?: string
  size?: 'sm' | 'md'
}) {
  return (
    <div className={'segmented' + (size === 'sm' ? ' segmented-sm' : '') + (className ? ' ' + className : '')} role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  )
}

/**
 * Filter-Chip zum An- und Abwählen. Mit `category` zeigt er ein Farbfeld und wird gewählt in der
 * Kategoriefarbe gefüllt; ohne Kategorie wird er gewählt schwarz.
 */
export function FilterChip({
  pressed,
  onClick,
  children,
  count,
  category,
}: {
  pressed: boolean
  onClick: () => void
  children: ReactNode
  count?: number
  category?: CategoryLook
}) {
  const colored = category && !category.unclassified
  return (
    <button
      type="button"
      className={'chip' + (colored ? ' cat chip-cat' : '') + (category?.excluded ? ' cat-excluded' : '')}
      aria-pressed={pressed}
      style={colored ? category.style : undefined}
      onClick={onClick}
    >
      {category ? (
        <span className={'chip-box' + (category.unclassified ? ' chip-box-none' : '')} aria-hidden="true">
          {pressed && <Icon name="ok" size={13} strokeWidth={3} />}
        </span>
      ) : (
        pressed && <Icon name="ok" size={13} strokeWidth={3} />
      )}
      <span>{children}</span>
      {count != null && <span className="chip-count">{count}</span>}
    </button>
  )
}

/** Aktiver Filter als entfernbarer Chip. */
export function RemovableChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <button type="button" className="chip chip-remove" aria-label={`Filter „${label}“ entfernen`} onClick={onRemove}>
      <span>{label}</span>
      <Icon name="close" size={14} strokeWidth={2.6} />
    </button>
  )
}

export type SortDir = 'asc' | 'desc'

/** Sortierbarer Tabellenkopf; gehört in eine `<table className="data-table">`. */
export function SortHeader({
  label,
  active,
  dir,
  onSort,
  align = 'left',
  className,
}: {
  label: string
  active: boolean
  dir: SortDir
  onSort: () => void
  align?: 'left' | 'right'
  className?: string
}) {
  const sort = active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'
  return (
    <th aria-sort={sort} className={[align === 'right' ? 'num' : '', className ?? ''].join(' ').trim() || undefined}>
      <button type="button" className="sort-btn" onClick={onSort}>
        {label}
        <span className={'sort-box' + (active ? ' sort-box-active' : '')} aria-hidden="true">
          <Icon name={active ? (dir === 'asc' ? 'sortUp' : 'sortDown') : 'sortNone'} size={12} />
        </span>
      </button>
    </th>
  )
}

/** Die drei Möglichkeiten der Darstellung für einen `Segmented`. */
export const THEME_OPTIONS = [
  ['system', 'System'],
  ['light', 'Hell'],
  ['dark', 'Dunkel'],
] as const satisfies readonly (readonly [ThemeChoice, string])[]

/** Gewählte Darstellung; eine neue Wahl gilt sofort und bleibt gespeichert (`theme.ts`). */
export function useThemeChoice(): [ThemeChoice, (choice: ThemeChoice) => void] {
  const [choice, setChoice] = useState<ThemeChoice>(readTheme)
  const choose = (v: ThemeChoice) => {
    setChoice(v)
    saveTheme(v)
  }
  return [choice, choose]
}

/**
 * Unauffälliger Umschalter für die Darstellung, nur noch auf der Anmeldeseite: Wer nicht angemeldet ist,
 * erreicht die Seite „Einstellungen“ nicht.
 */
export function ThemeSwitch() {
  const [choice, choose] = useThemeChoice()
  return (
    <div className="theme-switch">
      <span className="field-label" id="theme-label">
        Darstellung
      </span>
      <Segmented label="Darstellung" size="sm" value={choice} options={THEME_OPTIONS} onChange={choose} />
    </div>
  )
}

// ---- Bausteine Richtung C (docs/DESIGN.md „Bausteine“) -------------------------------------------

/**
 * Betrag mit kleinen Cents: „1.037“ groß, „,30 €“ klein (`<small>`). Die Größe kommt vom Umfeld
 * (`.hero-big`, `.tile-amt`, `.act-n` …). Negative Beträge mit echtem Minuszeichen.
 */
export function Amount({ cents, unit = '€' }: { cents: number; unit?: string }) {
  const [whole, frac] = splitAmount(cents)
  return (
    <span className="amount">
      {whole}
      <small>
        ,{frac}
        {unit && ` ${unit}`}
      </small>
    </span>
  )
}

const intFmt = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 })
/** 103730 -> ["1.037", "30"], -127 -> ["−1", "27"] */
export function splitAmount(cents: number): [string, string] {
  const abs = Math.abs(Math.round(cents))
  const whole = intFmt.format(Math.floor(abs / 100))
  return [(cents < 0 ? '−' : '') + whole, String(abs % 100).padStart(2, '0')]
}

/**
 * Held: die eine dunkle Karte pro Bildschirm. Oben links `top` (ein `.hero-label` wie „Ausgaben im Dezember“
 * oder ein `.hero-pick`, der ein Sheet öffnet), oben rechts das „i“ (`info` öffnet ein Sheet mit der
 * Erklärung), darunter die große Zahl (`amount` in Cent) und als `children` der Satz (`<p className="hero-sent">`)
 * oder mehr. `end` steht oben rechts vor dem „i“ (runde `.icon-btn`, leise wie das „i“).
 * Im Helden kehren sich Rollen und Knöpfe von selbst um (`.hero-card`).
 */
export function Hero({
  top,
  info,
  end,
  amount,
  children,
  className,
  ariaLabel,
  labelledBy,
}: {
  top?: ReactNode
  info?: { title: string; content: ReactNode; label?: string }
  end?: ReactNode
  amount?: number | null
  children?: ReactNode
  className?: string
  /** Name der Region für Bildschirmleser, z. B. „Ausgaben im November“ */
  ariaLabel?: string
  labelledBy?: string
}) {
  const whole = amount == null ? '' : splitAmount(amount)[0]
  const infoButton = info && (
    <InfoButton title={info.title} label={info.label}>
      {info.content}
    </InfoButton>
  )
  return (
    <section className={'hero-card' + (className ? ' ' + className : '')} aria-label={ariaLabel} aria-labelledby={labelledBy}>
      {(top || info || end) && (
        <div className="hero-top">
          {top ?? <span />}
          {end ? (
            <span className="hero-end">
              {end}
              {infoButton}
            </span>
          ) : (
            infoButton
          )}
        </div>
      )}
      {amount != null && (
        <p className="hero-big" style={{ '--n': whole.length } as CSSProperties}>
          <Amount cents={amount} />
        </p>
      )}
      {children}
    </section>
  )
}

/** „i“-Knopf: Erklärungen, Legenden und Rechenwege liegen dahinter in einem Sheet, nicht auf der Seite. */
export function InfoButton({ title, label, children }: { title: string; label?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="ibtn" aria-label={label ?? title} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span aria-hidden="true">i</span>
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={title}>
        {children}
      </Sheet>
    </>
  )
}

/** „!“ im Kreis: gehört in jedes Amber-Element (Amber heißt „braucht dich“, nie ohne Zeichen und Text). */
export function Bang() {
  return (
    <i className="bang" aria-hidden="true">
      !
    </i>
  )
}

/** Signal-Marke: Amber mit „!“ und Text. `sm` in Listen (`.sigtag`), `md` im Helden (`.kick`). */
export function SignalTag({ children, size = 'sm', title }: { children: ReactNode; size?: 'sm' | 'md'; title?: string }) {
  return (
    <span className={size === 'md' ? 'kick' : 'sigtag'} title={title}>
      <Bang />
      {children}
    </span>
  )
}

/**
 * Signal-Aktion: die eine Aufgabe direkt unter dem Helden, z. B. „8 Zu prüfen“. Link (`to`) oder Knopf
 * (`onClick`). Ohne `count` steht nur das „!“ vor dem Titel.
 */
export function SignalAction({
  to,
  onClick,
  count,
  title,
  sub,
  ariaLabel,
}: {
  to?: string
  onClick?: () => void
  count?: number | null
  title: string
  sub?: ReactNode
  ariaLabel?: string
}) {
  const body = (
    <>
      {count != null && <span className="act-n">{count}</span>}
      <span className="act-t">
        <span className="act-title">
          <Bang />
          {title}
        </span>
        {sub && <span className="act-sub">{sub}</span>}
      </span>
      <span className="act-go" aria-hidden="true">
        <Icon name="chevRight" size={20} strokeWidth={2.6} />
      </span>
    </>
  )
  if (to)
    return (
      <Link className="act" to={to} aria-label={ariaLabel}>
        {body}
      </Link>
    )
  return (
    <button type="button" className="act" onClick={onClick} aria-label={ariaLabel}>
      {body}
    </button>
  )
}

/** Abschnittskopf: Überschrift (Barlow), optional mit leiser Zahl, rechts ein Link oder eine Aktion. */
export function SectionHead({
  title,
  count,
  link,
  action,
  id,
  level = 2,
}: {
  title: ReactNode
  count?: ReactNode
  link?: { to: string; label: ReactNode }
  action?: ReactNode
  id?: string
  level?: 2 | 3
}) {
  const H = level === 3 ? 'h3' : 'h2'
  return (
    <div className="sec-h">
      <H id={id}>
        {title}
        {count != null && <em>{count}</em>}
      </H>
      {link && (
        <Link className="lnk" to={link.to}>
          {link.label}
          <Icon name="chevRight" size={17} />
        </Link>
      )}
      {action}
    </div>
  )
}

/**
 * Kachel: Name oben, Betrag unten (große Zahl, kleine Cents), rechts daneben z. B. der Anteil. Mit `look`
 * in der Kategoriefarbe (unklassifiziert gestrichelt mit „?“), mit `signal` in Amber mit „!“, sonst
 * Karte. `dots` zeigt Farbpunkte (Kachel „5 weitere“). In `<div className="tiles">` (klein: `tiles tiles-s`).
 */
export function Tile({
  name,
  cents,
  value,
  side,
  look,
  signal,
  dots,
  to,
  onClick,
  ariaLabel,
}: {
  name: ReactNode
  cents?: number
  /** statt `cents`: eigener Inhalt der großen Zeile, z. B. „12 <small>aus 14 Fotos</small>“ */
  value?: ReactNode
  side?: ReactNode
  look?: CategoryLook
  signal?: boolean
  dots?: CategoryLook[]
  to?: string
  onClick?: () => void
  ariaLabel?: string
}) {
  const colored = look && !look.unclassified
  const cls =
    'tile' +
    (colored ? ' cat' : '') +
    (look?.unclassified ? ' tile-none' : '') +
    (look?.excluded ? ' cat-excluded' : '') +
    (signal ? ' tile-sig' : '')
  const body = (
    <>
      <span>
        <span className="tile-name">
          {signal && <Bang />}
          {look?.unclassified && <Icon name="question" size={12} strokeWidth={2.8} />}
          {name}
        </span>
        {dots && dots.length > 0 && (
          <span className="tile-dots" aria-hidden="true">
            {dots.map((d, i) => (
              <Dot key={d.id ?? `n${i}`} look={d} />
            ))}
          </span>
        )}
      </span>
      <span className="tile-foot">
        <span className="tile-amt">{value ?? (cents != null ? <Amount cents={cents} /> : null)}</span>
        {side != null && <span className="tile-pct">{side}</span>}
      </span>
    </>
  )
  const style = colored ? look.style : undefined
  if (to)
    return (
      <Link className={cls} style={style} to={to} aria-label={ariaLabel}>
        {body}
      </Link>
    )
  if (onClick)
    return (
      <button type="button" className={cls} style={style} onClick={onClick} aria-label={ariaLabel}>
        {body}
      </button>
    )
  return (
    <div className={cls} style={style} aria-label={ariaLabel}>
      {body}
    </div>
  )
}

/** Farbpunkt einer Kategorie (nur neben ihrem Namen); unklassifiziert gestrichelt, ausgeschlossen schraffiert. */
export function Dot({ look }: { look?: CategoryLook | null }) {
  if (!look || look.unclassified) return <span className="dot dot-none" aria-hidden="true" />
  if (look.excluded) return <span className="dot dot-excluded" aria-hidden="true" />
  return <span className="cat dot" style={look.style} aria-hidden="true" />
}

/**
 * Zeile einer Liste: Farbpunkt (wenn `look` angegeben, auch `null` = unklassifiziert), Name, Unterzeile,
 * Betrag in Helix Mono (`amount`, darunter klein `amountSub`). Mit `to` ein Link, mit `onClick` ein Knopf.
 * Steht in `<ul className="list">` als `<li>` oder direkt in `<div className="list">`.
 */
export function Row({
  look,
  name,
  sub,
  amount,
  amountSub,
  to,
  onClick,
  ariaLabel,
}: {
  look?: CategoryLook | null
  name: ReactNode
  sub?: ReactNode
  amount?: ReactNode
  amountSub?: ReactNode
  to?: string
  onClick?: () => void
  ariaLabel?: string
}) {
  const cls = 'row' + (look === undefined ? ' row-plain' : '')
  const body = (
    <>
      {look !== undefined && <Dot look={look} />}
      <span>
        <span className="r-name">{name}</span>
        {sub && <span className="r-sub">{sub}</span>}
      </span>
      {(amount != null || amountSub != null) && (
        <span className="r-amt">
          {amount}
          {amountSub != null && <small>{amountSub}</small>}
        </span>
      )}
    </>
  )
  if (to)
    return (
      <Link className={cls} to={to} aria-label={ariaLabel}>
        {body}
      </Link>
    )
  if (onClick)
    return (
      <button type="button" className={cls} onClick={onClick} aria-label={ariaLabel}>
        {body}
      </button>
    )
  return <div className={cls}>{body}</div>
}

/** Aufklapper für Details (eingeklappt). Mehrere untereinander in `<div className="acc">`. */
export function Disclosure({ title, sub, children, open }: { title: ReactNode; sub?: ReactNode; children: ReactNode; open?: boolean }) {
  return (
    <details open={open}>
      <summary>
        <span className="acc-t">{title}</span>
        {sub && <span className="acc-s">{sub}</span>}
        <Icon name="chevRight" size={18} />
      </summary>
      <div className="acc-body">{children}</div>
    </details>
  )
}

/** „Mehr zeigen“ unter einer Liste; `expanded` dreht den Pfeil. */
export function MoreButton({ children, onClick, expanded }: { children: ReactNode; onClick: () => void; expanded?: boolean }) {
  return (
    <button type="button" className="more-btn" aria-expanded={expanded} onClick={onClick}>
      {children}
      <Icon name="chevDown" size={18} />
    </button>
  )
}

/**
 * Suchfeld (16 px, kein Zoom in iOS Safari) mit Lupe und „leeren“. `onChange` bei jeder Eingabe;
 * wer erst beim Absenden suchen will, nimmt `onSubmit`.
 */
export function SearchField({
  value,
  onChange,
  onSubmit,
  placeholder,
  label,
}: {
  value: string
  onChange: (v: string) => void
  onSubmit?: (v: string) => void
  placeholder?: string
  label: string
}) {
  return (
    <form
      className="search"
      role="search"
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit?.(value)
      }}
    >
      <Icon name="search" size={19} />
      <input
        type="search"
        value={value}
        placeholder={placeholder}
        aria-label={label}
        autoComplete="off"
        enterKeyHint="search"
        onChange={(e) => onChange(e.target.value)}
      />
      {value && (
        <button
          type="button"
          className="search-clear"
          aria-label="Suche leeren"
          onClick={() => {
            onChange('')
            onSubmit?.('')
          }}
        >
          <Icon name="close" size={18} />
        </button>
      )}
    </form>
  )
}

/** Filterknopf neben dem Suchfeld (öffnet ein Sheet); `count` = Zahl aktiver Filter. */
export function FilterButton({ count, onClick, label = 'Filter' }: { count?: number; onClick: () => void; label?: string }) {
  return (
    <button type="button" className="fbtn" aria-haspopup="dialog" aria-label={count ? `${label}, ${count} aktiv` : label} onClick={onClick}>
      <Icon name="filter" size={22} />
      {count ? (
        <span className="fbtn-n" aria-hidden="true">
          {count}
        </span>
      ) : null}
    </button>
  )
}

/** Fortschritt in Stücken: `done` erledigt (Tinte), das nächste ist „jetzt“, der Rest offen. */
export function Steps({ total, done, label }: { total: number; done: number; label?: string }) {
  return (
    <div className="steps" style={{ '--n': total } as CSSProperties} role="img" aria-label={label ?? `${Math.min(done + 1, total)} von ${total}`}>
      {Array.from({ length: total }, (_, i) => (
        <i key={i} className={i < done ? 'done' : i === done ? 'now' : undefined} />
      ))}
    </div>
  )
}

/** Angaben als Liste (Bezeichnung leise links, Wert rechts), z. B. in einem Info-Sheet oder unter „Details“. */
export function InfoList({ items }: { items: [ReactNode, ReactNode][] }) {
  return (
    <dl className="info-list">
      {items.map(([dt, dd], i) => (
        <div key={i}>
          <dt>{dt}</dt>
          <dd>{dd}</dd>
        </div>
      ))}
    </dl>
  )
}

let scrollLocks = 0

/**
 * Seite dahinter festhalten (`html.sh-open`), solange ein Sheet oder Panel offen ist; gibt die Freigabe zurück.
 * Mehrere gleichzeitig zählen mit.
 */
export function lockScroll(): () => void {
  if (++scrollLocks === 1) document.documentElement.classList.add('sh-open')
  let released = false
  return () => {
    if (released) return
    released = true
    if (--scrollLocks <= 0) {
      scrollLocks = 0
      document.documentElement.classList.remove('sh-open')
    }
  }
}

/**
 * Sheet: am Handy von unten (Griff, Titel, „Fertig“, Inhalt, optional Fuß mit Hauptknopf), ab 761 px
 * als Dialog in der Mitte oder mit `side` als Seitenleiste rechts. Natives `<dialog>` mit `showModal()`:
 * Fokus bleibt im Sheet, Esc und Tippen daneben schließen, der Fokus geht danach zurück, die Seite
 * dahinter scrollt nicht. Liegt per Portal in `<body>` (erbt nie die Farben eines Helden). Der Inhalt
 * wird nur gezeichnet, solange das Sheet offen ist.
 */
export function Sheet({
  open,
  onClose,
  title,
  children,
  foot,
  side,
  doneLabel = 'Fertig',
  className,
}: {
  open: boolean
  onClose: () => void
  title: ReactNode
  children?: ReactNode
  /** Fuß, z. B. `<button className="btn btn-primary">286 Positionen zeigen</button>` */
  foot?: ReactNode
  /** am Desktop als Seitenleiste rechts statt in der Mitte */
  side?: boolean
  doneLabel?: string
  className?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const titleId = useId()

  // Öffnen, solange `open` gilt; Schließen (Fertig, Esc, Tippen daneben) meldet `onClose`, der Aufrufer
  // setzt `open` zurück, und das Aufräumen gibt Scrollen und Fokus zurück – auch beim Aushängen.
  useEffect(() => {
    const d = ref.current
    if (!d || !open) return
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (!d.open) d.showModal()
    const unlock = lockScroll()
    let released = false
    // Seite und Fokus sofort freigeben, sobald das Sheet zu ist (nicht erst nach dem Neuzeichnen)
    const release = () => {
      if (released) return
      released = true
      unlock()
      if (back?.isConnected) back.focus({ preventScroll: true })
    }
    const closed = () => {
      release()
      closeRef.current()
    }
    const cancel = (e: Event) => {
      e.preventDefault()
      d.close()
    }
    d.addEventListener('close', closed)
    d.addEventListener('cancel', cancel)
    return () => {
      d.removeEventListener('close', closed)
      d.removeEventListener('cancel', cancel)
      if (d.open) d.close()
      release()
    }
  }, [open])

  return createPortal(
    <dialog
      ref={ref}
      className={'sh' + (side ? ' sh-side' : '') + (className ? ' ' + className : '')}
      aria-labelledby={titleId}
      onClick={(e) => {
        // Klicks bleiben im Sheet (Portal: sonst liefen sie im React-Baum zum Auslöser weiter);
        // ein Tippen auf den abgedunkelten Grund landet auf dem <dialog> selbst und schließt.
        e.stopPropagation()
        if (e.target === e.currentTarget) ref.current?.close()
      }}
    >
      <div className="sh-grab" aria-hidden="true" />
      <div className="sh-head">
        <h2 className="sh-title" id={titleId}>
          {title}
        </h2>
        <button type="button" className="sh-done" onClick={() => ref.current?.close()}>
          {doneLabel}
        </button>
      </div>
      <div className="sh-body">{open && children}</div>
      {foot && open && <div className="sh-foot">{foot}</div>}
    </dialog>,
    document.body,
  )
}

// ---- Layout-Kontext ----------------------------------------------------------------------------

export interface LayoutContext {
  /** Anzahl offener Einträge der Prüfliste (Positionen ohne Kategorie, Rabattfragen); null solange unbekannt. */
  openCount: number | null
  refreshOpen: () => void
}

export function useLayout() {
  return useOutletContext<LayoutContext>()
}
