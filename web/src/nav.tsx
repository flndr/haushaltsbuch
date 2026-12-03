// Navigation (PLAN.md Abschnitt 25, docs/DESIGN.md „Seitenaufbau“): Kopf auf jeder Seite (Menü, in der Mitte der
// Zeitraum, der Name der Seite oder der Weg zurück, rechts die Kamera), Menü und Zeitraum als Panel, das von links
// hereingleitet (bis 1023 px), ab 1024 px die Seitenleiste zum Ein- und Ausklappen und der Zeitraum als Panel unter
// dem Kopf. Klassen `hd-*` (Kopf), `pn-*` (Panel), `sp-*` (Zeitraum), `sb-*` (Seitenleiste) in styles/base.css.
import { createContext, useContext, useEffect, useId, useRef, useState, type FormEvent, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Link, useLocation } from 'react-router'
import type { QueueResponse } from '../../shared/types.ts'
import { isIsoDate } from '../../shared/positions.ts'
import {
  QUICK_IDS,
  QUICK_LABEL,
  panelMonths,
  periodOf,
  periodRange,
  periodTitle,
  quickOf,
  quickRange,
  quickSub,
  rangeText,
  stepPeriod,
  steppable,
  type Period,
  type Range,
} from '../../shared/period.ts'
import { MONTHS_LONG, MONTHS_SHORT, eur, eurShort, plural } from './format.ts'
import { loadMonths, useMonths, usePeriodContext, useRange } from './period.ts'
import { Icon, SignalTag, lockScroll, type IconName } from './ui.tsx'

// ---- Wer zuletzt bedient hat: Tastatur oder Zeiger ------------------------------------------------------
// Der Fokusring nach dem Öffnen und Schließen eines Panels erscheint nur nach der Tastatur (wie beim
// Fotobetrachter); Safari zeigt ihn sonst bei jedem Fokus aus dem Skript, auch nach Tippen.

let lastInput: 'key' | 'pointer' = 'pointer'
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', () => (lastInput = 'key'), true)
  window.addEventListener('pointerdown', () => (lastInput = 'pointer'), true)
}

/** Fokus setzen; der Ring nur, wenn zuletzt die Tastatur bedient wurde. */
function focusQuietly(el: HTMLElement | null | undefined) {
  if (!el?.isConnected) return
  const ring = lastInput === 'key'
  if (document.activeElement === el) el.blur()
  el.focus({ preventScroll: true, focusVisible: ring })
}

// ---- Verlaufseinträge der Panels ---------------------------------------------------------------------------
// Ein offenes Panel legt einen eigenen Eintrag (`hbPanel`) mit derselben Adresse an, damit Zurück es schließt.
// Nach dem Schließen bleibt er als Vorwärts-Eintrag stehen (der Browser kann ihn nicht löschen). Landet man per
// Vorwärts (am iPhone Wischen vom rechten Rand) wieder darauf, während kein Panel offen ist, geht es sofort einen
// Schritt zurück – bevor der Router den Eintrag sieht (eigener Hörer, vor dem Router angemeldet, hält ihn an). Sonst
// zeigte die Seite wieder die Adresse von vor der Wahl, etwa den alten Zeitraum.

let panelsOpen = 0
if (typeof window !== 'undefined') {
  window.addEventListener('popstate', (e) => {
    if ((history.state as { hbPanel?: boolean } | null)?.hbPanel !== true || panelsOpen > 0) return
    e.stopImmediatePropagation()
    history.back()
  })
}

// ---- Stand für Menü und Seitenleiste -------------------------------------------------------------------

export interface QueueStatus {
  /** gelesene Fotos der letzten 24 Stunden und alle */
  done: number
  total: number
  /** Fotos, die noch gelesen, eingeordnet oder zugeordnet werden (wartend eingeschlossen) */
  remaining: number
  /** nicht gelesene Fotos */
  errors: number
}

export function queueStatus(q: QueueResponse): QueueStatus {
  const errors = q.entries.filter((e) => e.kind === 'photo' && e.photo.status === 'error').length
  return { done: q.photosDone, total: q.photosTotal, remaining: Math.max(0, q.photosTotal - q.photosDone - errors), errors }
}

export interface NavStatus {
  /** offene Fragen der Prüfliste; null = noch unbekannt */
  openCount: number | null
  queue: QueueStatus | null
}

export type NavKey = 'upload' | 'pruefen' | 'queue' | 'uebersicht' | 'positionen' | 'bons' | 'gesundheit' | 'prognosen' | 'einstellungen'

interface NavItem {
  key: NavKey
  label: string
  icon: IconName
  to: string
}

/** Ziele von Menü und Seitenleiste; Seiten mit Zeitraum bekommen `?von&bis` mit. */
export function navItems(span: Range): { capture: NavItem[]; analyze: NavItem[]; settings: NavItem } {
  const q = `?von=${span.from}&bis=${span.to}`
  return {
    capture: [
      { key: 'pruefen', label: 'Prüfen', icon: 'review', to: '/pruefen' },
      { key: 'queue', label: 'Warteschlange', icon: 'queue', to: '/queue' },
    ],
    analyze: [
      { key: 'uebersicht', label: 'Übersicht', icon: 'home', to: '/auswertung' + q },
      { key: 'positionen', label: 'Positionen', icon: 'search', to: '/positionen' + q },
      { key: 'bons', label: 'Bons', icon: 'receipts', to: '/bons' + q },
      { key: 'gesundheit', label: 'Gesundheit', icon: 'health', to: '/gesundheit' + q },
      { key: 'prognosen', label: 'Prognosen', icon: 'forecast', to: '/prognosen' },
    ],
    settings: { key: 'einstellungen', label: 'Einstellungen', icon: 'gear', to: '/einstellungen' },
  }
}

interface RowState {
  /** Name für Bildschirmleser, wenn mehr als der Name dasteht */
  aria?: string
  /** Amber mit „!“ und diesem Text (aufgeklappt) */
  signal?: string
  /** drehender Bogen mit diesem Text („3 von 5“, aufgeklappt) */
  run?: string
  /** eingeklappte Seitenleiste: Zahl im Amber-Kreis (Prüfen), „!“ in Amber (Fehler) oder kleiner Bogen */
  badge?: { kind: 'count'; n: number } | { kind: 'bang' } | { kind: 'spin' }
}

/** Was rechts an einer Zeile steht (Prüfen: Amber mit „!“, Warteschlange: Bogen oder Amber) und der Name für Bildschirmleser. */
function rowState(key: NavKey, label: string, status: NavStatus): RowState {
  const n = status.openCount ?? 0
  const q = status.queue
  if (key === 'pruefen' && n > 0) return { aria: `${label}, ${n} offen`, signal: `${n} offen`, badge: { kind: 'count', n } }
  // Fehler brauchen dich und gehen dem Bogen vor; gelesen wird dann trotzdem weiter (steht im Namen).
  if (key === 'queue' && q && q.errors > 0) {
    const running = q.remaining > 0 ? `, läuft: ${q.done} von ${q.total} gelesen` : ''
    return { aria: `${label}, ${plural(q.errors, 'Foto', 'Fotos')} nicht gelesen${running}`, signal: `${q.errors} nicht gelesen`, badge: { kind: 'bang' } }
  }
  if (key === 'queue' && q && q.remaining > 0)
    return { aria: `${label}, läuft: ${q.done} von ${plural(q.total, 'Foto', 'Fotos')} gelesen`, run: `${q.done} von ${q.total}`, badge: { kind: 'spin' } }
  return {}
}

// ---- Menüknopf mit Zähler und drehendem Bogen --------------------------------------------------------------

/**
 * Menüknopf (drei Striche). Prüfen-Zähler als Zahl im Amber-Kreis oben rechts (die Zahl ist das Zeichen,
 * DESIGN.md Grundregel 2), solange Fotos gelesen werden ein drehender Bogen um den Knopf; beides zugleich geht.
 */
export function MenuButton({
  open,
  status,
  onClick,
  buttonRef,
  demo,
}: {
  open: boolean
  status: NavStatus
  onClick: () => void
  buttonRef?: RefObject<HTMLButtonElement | null>
  /** Musterseite: auch ab 1024 px zeigen */
  demo?: boolean
}) {
  const n = status.openCount ?? 0
  const reading = status.queue?.remaining ?? 0
  const label = ['Menü']
  if (n > 0) label.push(`${n} zu prüfen`)
  if (reading > 0) label.push(`${plural(reading, 'Foto wird', 'Fotos werden')} gelesen`)
  return (
    <button
      ref={buttonRef}
      type="button"
      className={'icon-btn hd-menu' + (demo ? ' is-demo' : '')}
      aria-label={label.join(', ')}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={onClick}
    >
      {reading > 0 && <ReadingRing />}
      <Icon name="menu" size={24} strokeWidth={2.2} />
      {n > 0 && (
        <span className="nav-count" aria-hidden="true">
          {n}
        </span>
      )}
    </button>
  )
}

/** Drehender Bogen um einen runden 44-px-Knopf (Fotos werden gelesen), auf einer feinen Spur. */
function ReadingRing() {
  return (
    <svg className="hd-ring" viewBox="0 0 44 44" aria-hidden="true">
      <circle className="hd-ring-track" cx="22" cy="22" r="20.5" />
      <circle className="hd-ring-arc icon-spin" cx="22" cy="22" r="20.5" />
    </svg>
  )
}

// ---- Kopf ------------------------------------------------------------------------------------------------

/** Was in der Mitte des Kopfs steht: der Zeitraum, der Name der Seite oder (Bon, Position) der Weg zurück. */
export type HeaderMode = { kind: 'span' } | { kind: 'title'; title: string } | { kind: 'back' }

export interface Slots {
  back: HTMLElement | null
  end: HTMLElement | null
}
const SlotContext = createContext<Slots>({ back: null, end: null })
/** Plätze im Kopf für `PageHeader` (das Layout setzt sie, sobald der Kopf gezeichnet ist). */
export const HeaderSlots = SlotContext.Provider

/**
 * Weg zurück und Knöpfe einer Unterseite (Bon, Position) im Kopf: links „‹ Bons“, rechts vor der Kamera
 * `end` (Mehr, Blättern). Die Seite zeichnet sie, der Kopf hält die Plätze frei.
 */
export function PageHeader({ back, end }: { back?: { to: string; label: string; aria?: string }; end?: ReactNode }) {
  const slots = useContext(SlotContext)
  return (
    <>
      {back &&
        slots.back &&
        createPortal(
          <Link className="hd-back" to={back.to} aria-label={back.aria ?? `Zurück zu ${back.label}`}>
            {/* Ohne Platz für den Namen ein Pfeil statt „‹“, damit er nicht wie das Blättern daneben aussieht */}
            <span className="hd-back-chev">
              <Icon name="chevLeft" size={22} />
            </span>
            <span className="hd-back-arrow">
              <Icon name="back" size={22} />
            </span>
            <span className="hd-back-t">{back.label}</span>
          </Link>,
          slots.back,
        )}
      {end && slots.end && createPortal(end, slots.end)}
    </>
  )
}

/**
 * Kopf über jeder Seite der App: klebt oben (Safe-Area oben). Links der Menüknopf (nur bis 1023 px, danach führt
 * die Seitenleiste), in der Mitte der Zeitraum mit ‹ › oder der Name der Seite bzw. Platz für den Weg zurück,
 * rechts Platz für Knöpfe der Seite und die Kamera (am Desktop „Bon fotografieren“).
 */
export function AppHeader({
  mode,
  current,
  status,
  menuOpen,
  onMenu,
  menuRef,
  spanOpen,
  onSpan,
  spanRef,
  backSlot,
  endSlot,
}: {
  mode: HeaderMode
  current: NavKey | null
  status: NavStatus
  menuOpen: boolean
  onMenu: () => void
  menuRef: RefObject<HTMLButtonElement | null>
  spanOpen: boolean
  onSpan: () => void
  spanRef: RefObject<HTMLDivElement | null>
  /** stabile Setter (useState), damit React sie nur beim Ein- und Aushängen aufruft */
  backSlot: (el: HTMLElement | null) => void
  endSlot: (el: HTMLElement | null) => void
}) {
  return (
    <header className="hd">
      <div className="hd-in">
        <MenuButton open={menuOpen} status={status} onClick={onMenu} buttonRef={menuRef} />
        {mode.kind === 'span' && <HeaderSpan open={spanOpen} onOpen={onSpan} spanRef={spanRef} />}
        {mode.kind === 'title' && <span className="hd-name">{mode.title}</span>}
        {mode.kind === 'back' && <div className="hd-back-slot" ref={backSlot} />}
        <span className="hd-fill" aria-hidden="true" />
        <div className="hd-end" ref={endSlot} />
        <Link to="/" className="hd-cam" aria-label="Bon fotografieren" aria-current={current === 'upload' ? 'page' : undefined}>
          <Icon name="camera" size={21} />
          <span className="hd-cam-t">Bon fotografieren</span>
        </Link>
      </div>
    </header>
  )
}

/** Zeitraum im Kopf: „‹ Dezember 2026 ⌄ ›“; der Name öffnet das Panel, ‹ › blättern (nur Monat und Jahr). */
function HeaderSpan({ open, onOpen, spanRef }: { open: boolean; onOpen: () => void; spanRef: RefObject<HTMLDivElement | null> }) {
  const { range, setRange } = useRange()
  const ctx = usePeriodContext()
  const p = periodOf(range, ctx)
  const title = periodTitle(p)
  const step = steppable(p)
  const prev = stepPeriod(p, -1, ctx)
  const next = stepPeriod(p, 1, ctx)
  const year = p.mode === 'year'
  const go = (to: Period | null) => to && setRange(periodRange(to))
  return (
    <div className={'hd-mid hd-span' + (p.mode === 'custom' ? ' hd-span-free' : '')} ref={spanRef}>
      {step && (
        <button type="button" className="icon-btn hd-step" aria-label={year ? 'Voriges Jahr' : 'Voriger Monat'} disabled={!prev} onClick={() => go(prev)}>
          <Icon name="chevLeft" size={20} strokeWidth={2.2} />
        </button>
      )}
      <button type="button" className="hd-pick" aria-haspopup="dialog" aria-expanded={open} aria-label={`Zeitraum: ${title}. Ändern`} onClick={onOpen}>
        <span className="hd-pick-t">
          <span className="hd-long">{title}</span>
          {/* schmale Handys: „Sep 2026“ (siehe @container hdmid in base.css) */}
          <span className="hd-short">{p.mode === 'month' ? `${MONTHS_SHORT[p.month]} ${p.year}` : title}</span>
        </span>
        <Icon name="chevDown" size={16} strokeWidth={2.4} />
      </button>
      {step && (
        <button type="button" className="icon-btn hd-step" aria-label={year ? 'Nächstes Jahr' : 'Nächster Monat'} disabled={!next} onClick={() => go(next)}>
          <Icon name="chevRight" size={20} strokeWidth={2.2} />
        </button>
      )}
    </div>
  )
}

// ---- Panel: gemeinsamer Rahmen von Menü und Zeitraum -------------------------------------------------------

const reducedMotion = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Läuft ein Panel gerade zu, damit eine Wahl erst danach die Adresse ändert (siehe `Panel`). */
type CloseThen = (action?: () => void) => void
const PanelClose = createContext<CloseThen>(() => {})

/**
 * Panel über den ganzen Bildschirm, gleitet von links herein (ab 600 px höchstens 420 px breit, daneben
 * abgedunkelt); mit `anchor` ab 1024 px ein Kasten unter dem Kopf. Natives `<dialog>` mit `showModal()` wie das
 * Sheet: Seite dahinter inert und fest (`lockScroll`), Fokus bleibt drin und geht beim Schließen an den Auslöser
 * zurück (Ring nur nach der Tastatur). Schließen: Kreuz an der Stelle des Menüknopfs, Esc, Tippen daneben, eine
 * Wahl oder das Zurück des Browsers – dafür legt das Panel beim Öffnen einen eigenen Verlaufseintrag mit derselben
 * Adresse an und nimmt ihn beim Schließen wieder weg. Eine Wahl, die die Adresse ersetzt (Zeitraum), wartet, bis
 * dieser Eintrag weg ist (`useClosePanel`); Links im Menü ersetzen ihn einfach (`replace`).
 */
function Panel({
  open,
  onClose,
  title,
  closeLabel,
  className,
  anchor,
  children,
}: {
  open: boolean
  onClose: () => void
  title: string
  closeLabel: string
  className?: string
  /** ab 1024 px: Kasten unter diesem Element statt Panel von links */
  anchor?: RefObject<HTMLElement | null>
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const pending = useRef<(() => void) | null>(null)
  // Läuft noch das Hinausgleiten, wenn das Panel wieder aufgeht: abbrechen, das Panel bleibt offen.
  const closing = useRef<{ timer: number; unlock: () => void; back: HTMLElement | null } | null>(null)
  const titleId = useId()

  useEffect(() => {
    const d = ref.current
    if (!d || !open) return
    const reopened = closing.current
    if (reopened) {
      window.clearTimeout(reopened.timer)
      reopened.unlock()
      closing.current = null
    }
    const back = reopened ? reopened.back : document.activeElement instanceof HTMLElement ? document.activeElement : null
    // Lage unter dem Zeitraum im Kopf (nur der Kasten am Desktop benutzt sie)
    const a = anchor?.current?.getBoundingClientRect()
    if (a) {
      d.style.setProperty('--pn-x', `${Math.max(12, Math.round(a.left))}px`)
      d.style.setProperty('--pn-y', `${Math.round(a.bottom + 8)}px`)
    }
    d.classList.remove('is-closing')
    if (!d.open) d.showModal()
    const unlock = lockScroll()
    panelsOpen++
    const pathAtOpen = window.location.pathname
    const first = [...d.querySelectorAll<HTMLElement>('[data-first]')].find((e) => e.getClientRects().length > 0)
    focusQuietly(first)

    // Zurück des Browsers schließt: eigener Eintrag mit derselben Adresse
    history.pushState({ ...(history.state as object | null), hbPanel: true }, '')
    let popped = false
    const onPop = () => {
      popped = true
      closeRef.current()
    }
    const cancel = (e: Event) => {
      e.preventDefault()
      closeRef.current()
    }
    // Schließt der Browser den Dialog selbst (z. B. ein zweites Esc), gilt das Panel als zu.
    const closedByBrowser = () => closeRef.current()
    window.addEventListener('popstate', onPop)
    d.addEventListener('cancel', cancel)
    d.addEventListener('close', closedByBrowser)

    return () => {
      panelsOpen = Math.max(0, panelsOpen - 1)
      window.removeEventListener('popstate', onPop)
      d.removeEventListener('cancel', cancel)
      d.removeEventListener('close', closedByBrowser)
      const action = pending.current
      pending.current = null
      const ownEntry = !popped && (history.state as { hbPanel?: boolean } | null)?.hbPanel === true
      if (ownEntry) {
        if (action) window.addEventListener('popstate', () => window.setTimeout(action, 0), { once: true })
        history.back()
      } else action?.()

      const finish = () => {
        closing.current = null
        d.classList.remove('is-closing')
        const moved = window.location.pathname !== pathAtOpen
        // Hat eine Wahl die Seite gewechselt, soll der Fokus nicht zurück an den Menüknopf: erst aus dem Dialog
        // nehmen (sonst gibt ihn der Browser beim Schließen dorthin zurück), dann an die Überschrift der neuen Seite,
        // die sich selbst fokussieren will – das ging nicht, solange das Panel die Seite inert machte.
        if (moved && document.activeElement instanceof HTMLElement && d.contains(document.activeElement)) document.activeElement.blur()
        if (d.open) d.close()
        unlock()
        if (!moved) focusQuietly(back)
        else document.querySelector<HTMLElement>('#main h1[tabindex="-1"]')?.focus({ preventScroll: true })
      }
      if (reducedMotion() || !d.open) finish()
      else {
        d.classList.add('is-closing')
        closing.current = { timer: window.setTimeout(finish, 180), unlock, back }
      }
    }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const closeThen: CloseThen = (action) => {
    pending.current = action ?? null
    closeRef.current()
  }

  return createPortal(
    <dialog
      ref={ref}
      className={'pn' + (anchor ? ' pn-anchored' : '') + (className ? ' ' + className : '')}
      aria-labelledby={titleId}
      onClick={(e) => {
        // Klicks bleiben im Panel (Portal); ein Tippen auf den abgedunkelten Grund landet auf dem <dialog>.
        e.stopPropagation()
        if (e.target === e.currentTarget) closeRef.current()
      }}
    >
      <div className="pn-head">
        <button type="button" className="icon-btn pn-x" aria-label={closeLabel} data-first onClick={() => closeRef.current()}>
          <Icon name="close" size={24} strokeWidth={2.2} />
        </button>
        <h2 className="pn-title" id={titleId}>
          {title}
        </h2>
        <span className="pn-sp" aria-hidden="true" />
        {anchor && (
          <button type="button" className="sh-done pn-done" data-first onClick={() => closeRef.current()}>
            Fertig
          </button>
        )}
      </div>
      <div className="pn-body">
        <PanelClose.Provider value={closeThen}>{children}</PanelClose.Provider>
      </div>
    </dialog>,
    document.body,
  )
}

/** Panel schließen und danach `action` ausführen (nachdem sein Verlaufseintrag weg ist). */
function useClosePanel(): CloseThen {
  return useContext(PanelClose)
}

// ---- Menü ------------------------------------------------------------------------------------------------

/**
 * Menü (Handy und Tablet): „Erfassen“ mit dem Hauptknopf „Bon fotografieren“, Prüfen (Amber „! 3 offen“) und
 * Warteschlange (Bogen und „3 von 5“, Fehler in Amber), „Auswerten“ mit den fünf Auswertungen, abgesetzt die
 * Einstellungen. Die aktuelle Seite ist in Tinte gefüllt. Die Links ersetzen den Verlaufseintrag des Panels.
 */
export function MenuPanel({
  open,
  onClose,
  current,
  status,
  span,
}: {
  open: boolean
  onClose: () => void
  current: NavKey | null
  status: NavStatus
  span: Range
}) {
  const items = navItems(span)
  const location = useLocation()
  // Führt ein Link genau zur offenen Adresse, schließt er nur das Menü: Ersetzen gäbe sonst einen zweiten Eintrag
  // mit derselben Adresse, und das nächste Zurück täte sichtbar nichts.
  const stay = (to: string) => (e: MouseEvent) => {
    if (to !== location.pathname + location.search) return
    e.preventDefault()
    onClose()
  }
  const row = (it: NavItem) => {
    const s = rowState(it.key, it.label, status)
    const on = current === it.key
    return (
      <li key={it.key}>
        <Link to={it.to} replace onClick={stay(it.to)} className="pn-row" aria-current={on ? 'page' : undefined} aria-label={s.aria}>
          <Icon name={it.icon} size={24} strokeWidth={on ? 2.4 : 2} />
          <span className="pn-row-t">{it.label}</span>
          {s.signal && <SignalTag>{s.signal}</SignalTag>}
          {s.run && (
            <span className="pn-run" aria-hidden="true">
              <Icon name="running" size={16} strokeWidth={2.4} />
              {s.run}
            </span>
          )}
        </Link>
      </li>
    )
  }
  return (
    <Panel open={open} onClose={onClose} title="Menü" closeLabel="Menü schließen" className="pn-menu">
      <nav className="pn-nav" aria-label="Hauptnavigation">
        <p className="pn-lbl">Erfassen</p>
        <Link to="/" replace onClick={stay('/')} className="btn btn-primary btn-big pn-cam" aria-current={current === 'upload' ? 'page' : undefined}>
          <Icon name="camera" size={22} />
          Bon fotografieren
        </Link>
        <ul className="pn-list">{items.capture.map(row)}</ul>
        <p className="pn-lbl">Auswerten</p>
        <ul className="pn-list">{items.analyze.map(row)}</ul>
        <ul className="pn-list pn-list-sep">{row(items.settings)}</ul>
      </nav>
    </Panel>
  )
}

// ---- Zeitraum ------------------------------------------------------------------------------------------

/**
 * Zeitraum-Panel: oben, was gewählt ist; „Schnell“ (Dieser Monat, Letzte 12 Monate, Dieses Jahr, Alles), die
 * Monate nach Jahr (neueste zuerst, „Ganzes Jahr“, Kacheln mit Betrag, der laufende mit „läuft“) und ein eigener
 * Zeitraum. Am Handy von links wie das Menü, ab 1024 px als Kasten unter dem Zeitraum im Kopf (zwei Spalten).
 * Wählen schließt; gespeichert wird `?von&bis` (ersetzt den Verlaufseintrag).
 */
export function PeriodPanel({ open, onClose, anchor }: { open: boolean; onClose: () => void; anchor: RefObject<HTMLElement | null> }) {
  useEffect(() => {
    if (open) void loadMonths()
  }, [open])
  return (
    <Panel open={open} onClose={onClose} title="Zeitraum" closeLabel="Zeitraum schließen" className="pn-span" anchor={anchor}>
      {open && <PeriodChoices />}
    </Panel>
  )
}

function PeriodChoices() {
  const { range, setRange } = useRange()
  const months = useMonths()
  const ctx = usePeriodContext()
  const closeThen = useClosePanel()
  const p = periodOf(range, ctx)
  const quick = quickOf(range, ctx)
  const pick = (r: Range) => closeThen(() => setRange(r))
  const years = panelMonths(months ?? [], ctx)
  const thisMonth = ctx.today.slice(0, 7)

  return (
    <>
      <p className="pn-now" aria-live="polite">
        Gewählt: <b>{periodTitle(p)}</b>
        {p.mode !== 'custom' && <> · {rangeText(range)}</>}
      </p>
      <div className="sp">
        <section className="sp-quick" aria-labelledby="sp-quick-h">
          <h3 className="pn-lbl" id="sp-quick-h">
            Schnell
          </h3>
          <div className="pn-list sp-box">
            {QUICK_IDS.map((id) => {
              const on = quick === id
              return (
                <button key={id} type="button" className="pn-row sp-q" aria-pressed={on} onClick={() => pick(quickRange(id, ctx))}>
                  <span className="pn-row-t">{QUICK_LABEL[id]}</span>
                  <span className="sp-q-sub">{quickSub(id, ctx)}</span>
                  {on && <Icon name="check" size={18} strokeWidth={2.6} />}
                </button>
              )
            })}
          </div>
        </section>

        <section className="sp-months" aria-label="Monate">
          {years.map((y) => {
            const yearOn = p.mode === 'year' && p.year === y.year
            return (
              <div key={y.year} className="sp-yblock">
                <div className="sp-year">
                  <h3 className="sp-year-t">{y.year}</h3>
                  <button type="button" className="sp-ybtn" aria-pressed={yearOn} onClick={() => pick(periodRange({ mode: 'year', year: y.year }))}>
                    Ganzes Jahr {y.year}
                    {yearOn && <Icon name="check" size={16} strokeWidth={2.6} />}
                  </button>
                </div>
                <div className="sp-grid" role="group" aria-label={`Monate ${y.year}`}>
                  {y.months.map((m) => {
                    const mi = Number(m.month.slice(5, 7)) - 1
                    const on = p.mode === 'month' && p.year === y.year && p.month === mi
                    const amount = m.totalCents == null ? 'keine Bons' : `${eur(m.totalCents)}${m.running ? ' bisher' : ''}`
                    return (
                      <button
                        key={m.month}
                        type="button"
                        className={'sp-m' + (m.month > thisMonth ? ' is-future' : '')}
                        aria-pressed={on}
                        aria-label={`${MONTHS_LONG[mi]} ${y.year}: ${amount}`}
                        onClick={() => pick(periodRange({ mode: 'month', year: y.year, month: mi }))}
                      >
                        <span className="sp-m-name">
                          {MONTHS_SHORT[mi]}
                          {m.running && <small>läuft</small>}
                        </span>
                        <span className="sp-m-amt">{m.totalCents == null ? '–' : eurShort(m.totalCents)}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </section>

        <CustomRange range={range} on={p.mode === 'custom'} onPick={pick} />
      </div>
    </>
  )
}

/** Eigener Zeitraum: zwei Datumsfelder (16 px, sonst zoomt Safari) und „15.11. – 02.12.2026 zeigen“. */
function CustomRange({ range, on, onPick }: { range: Range; on: boolean; onPick: (r: Range) => void }) {
  const [from, setFrom] = useState(range.from)
  const [to, setTo] = useState(range.to)
  const invalid = isIsoDate(from) && isIsoDate(to) && from > to
  const ok = isIsoDate(from) && isIsoDate(to) && !invalid
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (ok) onPick({ from, to })
  }
  return (
    <section className="sp-own" aria-labelledby="sp-own-h">
      <h3 className="pn-lbl" id="sp-own-h">
        Eigener Zeitraum
        {on && <Icon name="check" size={16} strokeWidth={2.6} />}
      </h3>
      <form className="sp-box sp-form" onSubmit={submit}>
        <div className="sp-dates">
          <label className="field">
            <span className="field-label">Von</span>
            <input className="input" type="date" value={from} aria-invalid={invalid || undefined} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">Bis</span>
            <input className="input" type="date" value={to} aria-invalid={invalid || undefined} onChange={(e) => setTo(e.target.value)} />
          </label>
        </div>
        {invalid && (
          <p className="field-error" role="alert">
            <Icon name="bang" size={14} strokeWidth={2.6} />
            Das Startdatum liegt nach dem Enddatum.
          </p>
        )}
        <button type="submit" className="btn" disabled={!ok}>
          {ok ? `${rangeText({ from, to })} zeigen` : 'Zeitraum zeigen'}
        </button>
      </form>
    </section>
  )
}

// ---- Seitenleiste (ab 1024 px) ---------------------------------------------------------------------------

const SIDEBAR_KEY = 'hb-sidebar'

/** Gemerkte Wahl der Seitenleiste ab 1280 px: aufgeklappt (Standard) oder eingeklappt. */
export function readSidebarOpen(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_KEY) !== 'closed'
  } catch {
    return true
  }
}

export function saveSidebarOpen(open: boolean): void {
  try {
    if (open) localStorage.removeItem(SIDEBAR_KEY)
    else localStorage.setItem(SIDEBAR_KEY, 'closed')
  } catch {
    // ohne localStorage gilt die Wahl nur bis zum Neuladen
  }
}

/**
 * Seitenleiste ab 1024 px: aufgeklappt (272 px) mit Marke, Knopf zum Einklappen, „Erfassen“ und „Auswerten“ wie
 * im Menü, Einstellungen unten; eingeklappt (76 px) nur Zeichen, der Prüfen-Zähler als Zahl im Amber-Kreis, die
 * Warteschlange mit kleinem drehendem Bogen, Namen als `title` und `aria-label`. `overlay`: aufgeklappt über dem
 * Inhalt (1024–1279 px).
 */
export function Sidebar({
  collapsed,
  overlay,
  onToggle,
  current,
  status,
  span,
}: {
  collapsed: boolean
  overlay: boolean
  onToggle: () => void
  current: NavKey | null
  status: NavStatus
  span: Range
}) {
  const items = navItems(span)
  const toggle = collapsed ? 'Seitenleiste ausklappen' : 'Seitenleiste einklappen'
  const toggleRef = useRef<HTMLButtonElement>(null)
  // Über dem Inhalt (1024–1279 px) ist der Rest der Seite inert (main.tsx); der Fokus geht in die Leiste und beim
  // Schließen zurück auf den Knopf – außer eine Wahl hat die Seite gewechselt (dann fokussiert die neue Seite selbst).
  useEffect(() => {
    if (!overlay) return
    const pathAtOpen = window.location.pathname
    focusQuietly(toggleRef.current)
    return () => {
      if (window.location.pathname === pathAtOpen) focusQuietly(toggleRef.current)
    }
  }, [overlay])
  const row = (it: NavItem) => {
    const s = rowState(it.key, it.label, status)
    const on = current === it.key
    return (
      <li key={it.key}>
        <Link
          to={it.to}
          className="sb-row"
          aria-current={on ? 'page' : undefined}
          aria-label={collapsed ? (s.aria ?? it.label) : s.aria}
          title={collapsed ? it.label : undefined}
        >
          <Icon name={it.icon} size={22} strokeWidth={on ? 2.4 : 2} />
          {!collapsed && <span className="sb-row-t">{it.label}</span>}
          {!collapsed && s.signal && <SignalTag>{s.signal}</SignalTag>}
          {!collapsed && s.run && (
            <span className="sb-run" aria-hidden="true">
              <Icon name="running" size={15} strokeWidth={2.4} />
              {s.run}
            </span>
          )}
          {collapsed && s.badge?.kind === 'count' && (
            <span className="nav-count sb-badge" aria-hidden="true">
              {s.badge.n}
            </span>
          )}
          {collapsed && s.badge?.kind === 'bang' && (
            <span className="sb-badge sb-bang" aria-hidden="true">
              <i className="bang">!</i>
            </span>
          )}
          {collapsed && s.badge?.kind === 'spin' && (
            <span className="sb-badge sb-spin" aria-hidden="true">
              <Icon name="running" size={14} strokeWidth={2.6} />
            </span>
          )}
        </Link>
      </li>
    )
  }
  return (
    <nav className={'sb' + (collapsed ? ' sb-closed' : '') + (overlay ? ' sb-over' : '')} aria-label="Hauptnavigation">
      <div className="sb-top">
        {!collapsed && <span className="sb-brand">Haushaltsbuch</span>}
        <button ref={toggleRef} type="button" className="icon-btn sb-toggle" aria-label={toggle} title={toggle} aria-expanded={!collapsed} onClick={onToggle}>
          <Icon name={collapsed ? 'sidebarOpen' : 'sidebar'} size={22} />
        </button>
      </div>
      {collapsed ? <span className="sb-rule" aria-hidden="true" /> : <p className="sb-lbl">Erfassen</p>}
      <ul className="sb-list">{items.capture.map(row)}</ul>
      {collapsed ? <span className="sb-rule" aria-hidden="true" /> : <p className="sb-lbl">Auswerten</p>}
      <ul className="sb-list">{items.analyze.map(row)}</ul>
      <div className="sb-foot">
        <span className="sb-rule" aria-hidden="true" />
        <ul className="sb-list">{row(items.settings)}</ul>
      </div>
    </nav>
  )
}
