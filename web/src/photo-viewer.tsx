// Vollbild-Fotobetrachter für Bon-Fotos (PLAN.md Abschnitt 17, DESIGN.md „Fotobetrachter“).
//
// Aufruf: openPhotoViewer(fotos, startIndex, auslöser). Der Betrachter ist ein natives <dialog> mit
// showModal() in einer eigenen kleinen React-Wurzel am Ende von <body>, damit die Seiten nur einen
// onClick brauchen. Rechnen (Einpassen, Ränder, Zoom zum Punkt, Mausführung, Zwei-Finger-Zoom) steht
// in shared/zoom.ts; hier nur Ereignisse, Zustand und Zeichnen.
//
// Maus: Rad zoomt zum Zeiger, gezoomt folgt der Ausschnitt der Maus (sanft nachgezogen),
// Doppelklick wechselt eingepasst ↔ 2,5×. Tasten: Esc, + / −, 0, ← / →.
// Touch: zwei Finger zoomen, ein Finger verschiebt (gezoomt), Doppeltipp zoomt; ungezoomt blättert
// waagerechtes Wischen, nach unten Wischen schließt.

import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import {
  approach,
  clampView,
  fitView,
  followPointer,
  frameOf,
  isZoomed,
  MAX_ZOOM,
  panBy,
  pinchView,
  settleView,
  stepZoom,
  swipeOf,
  toggleZoom,
  wheelZoom,
  zoomAt,
  zoomPercent,
  type Frame,
  type Point,
  type Size,
  type View,
} from '../../shared/zoom.ts'
import { Icon } from './ui.tsx'

export interface ViewerPhoto {
  /** Bildadresse, z. B. /api/photos/12/image */
  src: string
  /** kurzer Name in der Leiste, z. B. „Dieser Bon“ oder der Händler */
  label?: string
  /** Bildbeschreibung für Bildschirmleser */
  alt?: string
}

let root: Root | null = null
let opened = 0

/** Womit der Betrachter zuletzt bedient wurde: Finger oder Maus bzw. Tastatur (null = noch gar nicht). */
type Input = 'pointer' | 'key' | null

/**
 * Öffnet den Betrachter mit `photos`, beginnend bei `start`. `from` bekommt beim Schließen den Fokus
 * zurück (sonst das Element, das beim Öffnen den Fokus hatte).
 *
 * Fokusring danach nur, wenn mit der Tastatur geschlossen wurde. Safari zeigt ihn sonst bei jedem Fokus
 * aus dem Skript, auch nach Tippen (am iPhone ein Rahmen um das Vorschaubild, obwohl niemand eine Taste
 * gedrückt hat). Der Fokus selbst geht trotzdem zurück, damit Tastatur und Bildschirmleser an derselben
 * Stelle weitermachen: Tab geht von dort aus weiter, dann wieder mit Ring.
 */
export function openPhotoViewer(photos: ViewerPhoto[], start = 0, from?: Element | null) {
  if (photos.length === 0) return
  const back = from instanceof HTMLElement ? from : document.activeElement instanceof HTMLElement ? document.activeElement : null
  if (!root) {
    const host = document.createElement('div')
    host.className = 'pv-host'
    document.body.append(host)
    root = createRoot(host)
  }
  const r = root
  const first = Math.min(photos.length - 1, Math.max(0, start))
  r.render(
    <PhotoViewer
      key={++opened}
      photos={photos}
      start={first}
      onClosed={(input) => {
        r.render(null)
        if (!back?.isConnected) return
        const ring = input ? input === 'key' : undefined
        // Chromium gibt den Fokus beim Schließen des <dialog> schon selbst zurück, mit dem Ring des
        // Dialogs; ein zweites focus() auf dasselbe Element ändert daran nichts. Deshalb erst lösen.
        if (ring !== undefined && document.activeElement === back) back.blur()
        back.focus({ preventScroll: true, focusVisible: ring })
      }}
    />,
  )
}

/** Ab dieser Breite eine Leiste oben, darunter oben Titel und unten die Knöpfe. */
const WIDE = 700
/** Zeitkonstante des Nachziehens in ms. */
const TAU = 90

type Gesture =
  | { kind: 'pinch'; view: View; mid: Point; dist: number }
  | { kind: 'pan'; view: View; start: Point; t0: number; moved: boolean; axis: 'x' | 'y' | null }

const ZERO = { x: 0, y: 0 }
const mid = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

function PhotoViewer({ photos, start, onClosed }: { photos: ViewerPhoto[]; start: number; onClosed: (input: Input) => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const [index, setIndex] = useState(start)
  const [loaded, setLoaded] = useState<{ src: string; size: Size } | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [stage, setStage] = useState<Size | null>(null)
  const [zoom, setZoom] = useState(1)

  const photo = photos[index] ?? photos[0]!
  const natural = loaded?.src === photo.src ? loaded.size : null
  const broken = failed === photo.src
  const count = photos.length
  const many = count > 1

  // Veränderlicher Zustand der Bedienung; ändert sich je Ereignis bzw. je Bild und löst kein Rendern aus.
  const s = useRef({
    frame: null as Frame | null,
    view: { zoom: 1, x: 0, y: 0 } as View,
    target: { zoom: 1, x: 0, y: 0 } as View,
    /** Vorschau beim Wischen ungezoomt (Bild folgt dem Finger) */
    drag: ZERO as Point,
    raf: 0,
    last: 0,
    mouse: null as Point | null,
    pointers: new Map<number, Point>(),
    gesture: null as Gesture | null,
    lastTap: null as { t: number; p: Point } | null,
    lastType: 'mouse',
    /** fürs Schließen: Fokusring am Auslöser nur nach Tastatur */
    input: null as Input,
    index: start,
    src: '',
  }).current
  s.index = index

  // ---- Zeichnen ------------------------------------------------------------------------------

  function apply() {
    const img = imgRef.current
    const f = s.frame
    const d = dialogRef.current
    if (d) d.style.setProperty('--pv-fade', String(s.drag.y > 0 ? Math.max(0.3, 1 - s.drag.y / 450) : 1))
    // Beim Ziehen nach unten nicht an der Bühnenkante abschneiden
    if (stageRef.current) stageRef.current.style.overflow = s.drag.y > 0 ? 'visible' : ''
    if (!img || !f) return
    const v = s.view
    img.style.width = `${f.image.w * f.fit * v.zoom}px`
    img.style.height = `${f.image.h * f.fit * v.zoom}px`
    img.style.transform = `translate3d(${v.x + s.drag.x}px, ${v.y + s.drag.y}px, 0)`
  }

  function tick(now: number) {
    const dt = Math.min(64, now - s.last)
    s.last = now
    const tau = reducedMotion() ? 0 : TAU
    s.view = approach(s.view, s.target, dt, tau)
    if (!s.gesture && (s.drag.x !== 0 || s.drag.y !== 0)) {
      // zurückfedern, wenn das Wischen nicht gereicht hat
      const k = tau ? Math.exp(-dt / tau) : 0
      const x = s.drag.x * k
      const y = s.drag.y * k
      s.drag = { x: Math.abs(x) < 0.5 ? 0 : x, y: Math.abs(y) < 0.5 ? 0 : y }
    }
    apply()
    const moving = s.view !== s.target || (!s.gesture && (s.drag.x !== 0 || s.drag.y !== 0))
    s.raf = moving ? requestAnimationFrame(tick) : 0
  }

  function run() {
    if (s.raf) return
    s.last = performance.now()
    s.raf = requestAnimationFrame(tick)
  }

  /** Neues Ziel; `now` = sofort (Finger), sonst sanft nachziehen (Maus, Tasten, Knöpfe). */
  function setTarget(v: View, now = false) {
    s.target = v
    setZoom(v.zoom)
    if (now || reducedMotion()) {
      s.view = v
      apply()
    } else run()
  }

  /** Bühne oder Bild haben sich geändert: neu einpassen bzw. gezoomt in den Grenzen halten. */
  function layout(size: Size | null, image: Size | null, src: string) {
    if (!size || !image) {
      s.frame = null
      return
    }
    const fresh = s.src !== src || !s.frame
    s.src = src
    s.frame = frameOf(size, image, size.w >= WIDE ? 16 : 0)
    const v = fresh || !isZoomed(s.target) ? fitView(s.frame) : clampView(s.target, s.frame)
    s.target = v
    s.view = v
    setZoom(v.zoom)
    apply()
  }

  // ---- Öffnen, Schließen, Seite festhalten ----------------------------------------------------

  // Vor dem ersten Zeichnen öffnen, damit die Bühne schon ihre Größe hat
  useLayoutEffect(() => {
    const d = dialogRef.current
    if (!d) return
    if (!d.open) d.showModal()
    d.focus()
    const html = document.documentElement
    html.classList.add('pv-open')
    // Safari färbt Statusleiste und Leisten nach theme-color: solange der Betrachter offen ist, schwarz.
    const metas = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')]
    const colors = metas.map((m) => m.content)
    for (const m of metas) m.content = '#000000'
    const closed = () => onClosed(s.input)
    // iOS Safari: eigener Seiten-Zoom mit zwei Fingern (zusätzlich zu touch-action: none)
    const noGesture = (e: Event) => e.preventDefault()
    const wheel = (e: WheelEvent) => onWheel(e)
    const pointer = () => {
      s.input = 'pointer'
    }
    // Tasten am Dokument: Wird ein fokussierter Knopf deaktiviert (Weiter am Ende), landet der Fokus
    // kurz auf <body> – die Tasten sollen trotzdem wirken.
    const keys = (e: globalThis.KeyboardEvent) => {
      s.input = 'key'
      onKeyDown(e)
    }
    d.addEventListener('close', closed)
    d.addEventListener('gesturestart', noGesture)
    d.addEventListener('wheel', wheel, { passive: false })
    d.addEventListener('pointerdown', pointer, true)
    document.addEventListener('keydown', keys)
    return () => {
      d.removeEventListener('close', closed)
      d.removeEventListener('gesturestart', noGesture)
      d.removeEventListener('wheel', wheel)
      d.removeEventListener('pointerdown', pointer, true)
      document.removeEventListener('keydown', keys)
      html.classList.remove('pv-open')
      metas.forEach((m, i) => (m.content = colors[i] ?? m.content))
      if (s.raf) cancelAnimationFrame(s.raf)
      s.raf = 0
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  function close() {
    dialogRef.current?.close()
  }

  // Größe der Bühne (Drehen des iPhones, Fenstergröße)
  useLayoutEffect(() => {
    const el = stageRef.current
    if (!el) return
    setStage({ w: el.clientWidth, h: el.clientHeight })
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setStage({ w: entry.contentRect.width, h: entry.contentRect.height })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Bild laden; Nachbarn vorladen, damit Blättern sofort geht
  useEffect(() => {
    let gone = false
    const im = new Image()
    im.decoding = 'async'
    im.onload = () => {
      if (!gone) setLoaded({ src: photo.src, size: { w: im.naturalWidth, h: im.naturalHeight } })
    }
    im.onerror = () => {
      if (!gone) setFailed(photo.src)
    }
    im.src = photo.src
    for (const n of [photos[index + 1], photos[index - 1]]) if (n) new Image().src = n.src
    return () => {
      gone = true
    }
  }, [photo.src]) // eslint-disable-line react-hooks/exhaustive-deps

  // Fokus im Betrachter halten, wenn der fokussierte Knopf gerade deaktiviert wurde
  useEffect(() => {
    const d = dialogRef.current
    if (d?.open && !d.contains(document.activeElement)) d.focus()
  }, [index, zoom])

  // Vor dem Zeichnen einpassen, damit das Bild nicht kurz in Originalgröße aufblitzt
  useLayoutEffect(() => {
    layout(stage, natural, photo.src)
  }, [stage?.w, stage?.h, natural?.w, natural?.h, photo.src]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Blättern und Zoomen --------------------------------------------------------------------

  function go(dir: 1 | -1) {
    const next = s.index + dir
    if (next < 0 || next >= count) return
    s.drag = ZERO
    s.gesture = null
    setIndex(next)
  }

  function center(): Point {
    const f = s.frame
    return f ? { x: f.stage.w / 2, y: f.stage.h / 2 } : ZERO
  }

  /** Zoompunkt für Tasten: der Mauszeiger, wenn er über dem Foto steht, sonst die Mitte. */
  function keyPoint(): Point {
    const f = s.frame
    const m = s.mouse
    if (f && m && s.lastType === 'mouse' && m.x >= 0 && m.y >= 0 && m.x <= f.stage.w && m.y <= f.stage.h) return m
    return center()
  }

  function zoomStep(dir: 1 | -1, point = center()) {
    if (!s.frame) return
    const z = stepZoom(s.target.zoom, dir)
    setTarget(z === 1 ? fitView(s.frame) : zoomAt(s.target, z, point, s.frame))
  }

  function fit() {
    if (s.frame) setTarget(fitView(s.frame))
  }

  function toStage(e: { clientX: number; clientY: number }): Point {
    const r = stageRef.current?.getBoundingClientRect()
    return r ? { x: e.clientX - r.left, y: e.clientY - r.top } : ZERO
  }

  // ---- Maus -----------------------------------------------------------------------------------

  function onWheel(e: WheelEvent) {
    e.preventDefault()
    const f = s.frame
    if (!f) return
    const p = toStage(e)
    s.mouse = p
    s.lastType = 'mouse'
    const z = wheelZoom(s.target.zoom, e.deltaY, e.deltaMode, e.ctrlKey)
    if (z === s.target.zoom) return
    // Zoompunkt in der Bühne halten (Rad über der Leiste zoomt zur nächsten Stelle des Fotos)
    const q = { x: Math.min(f.stage.w, Math.max(0, p.x)), y: Math.min(f.stage.h, Math.max(0, p.y)) }
    setTarget(z === 1 ? fitView(f) : zoomAt(s.target, z, q, f))
  }

  /** Gezoomt folgt der Ausschnitt der Maus – im ganzen Fenster, auch über der Leiste. */
  function onDialogPointerMove(e: PointerEvent<HTMLDialogElement>) {
    if (e.pointerType !== 'mouse') return
    s.lastType = 'mouse'
    const p = toStage(e)
    const f = s.frame
    if (s.mouse && f && isZoomed(s.target)) setTarget(followPointer(s.target, s.mouse, p, f))
    s.mouse = p
  }

  function onDoubleClick(e: { clientX: number; clientY: number }) {
    if (s.lastType !== 'mouse' || !s.frame) return
    const p = toStage(e)
    s.mouse = p
    setTarget(toggleZoom(s.target, p, s.frame))
  }

  // ---- Finger (Pointer Events) ----------------------------------------------------------------

  function beginGesture() {
    const pts = [...s.pointers.values()]
    const [a, b] = pts
    if (a && b) s.gesture = { kind: 'pinch', view: s.target, mid: mid(a, b), dist: dist(a, b) }
    else if (a) s.gesture = { kind: 'pan', view: s.target, start: a, t0: performance.now(), moved: false, axis: null }
    else s.gesture = null
  }

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    s.lastType = e.pointerType
    if (e.pointerType === 'mouse') return
    e.currentTarget.setPointerCapture(e.pointerId)
    s.pointers.set(e.pointerId, toStage(e))
    s.drag = ZERO
    beginGesture()
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    if (e.pointerType === 'mouse' || !s.pointers.has(e.pointerId)) return
    const p = toStage(e)
    s.pointers.set(e.pointerId, p)
    const g = s.gesture
    const f = s.frame
    if (!g || !f) return
    if (g.kind === 'pinch') {
      const [a, b] = [...s.pointers.values()]
      if (a && b) setTarget(pinchView(g.view, g.mid, g.dist, mid(a, b), dist(a, b), f), true)
      return
    }
    const d = { x: p.x - g.start.x, y: p.y - g.start.y }
    if (!g.moved && Math.hypot(d.x, d.y) > 8) g.moved = true
    if (!g.moved) return
    if (isZoomed(g.view)) {
      setTarget(panBy(g.view, d, f), true)
      return
    }
    // Ungezoomt: Bild folgt dem Finger als Vorschau aufs Blättern bzw. Schließen
    g.axis ??= Math.abs(d.x) >= Math.abs(d.y) ? 'x' : 'y'
    const atEnd = (d.x > 0 && s.index === 0) || (d.x < 0 && s.index === count - 1)
    s.drag = g.axis === 'x' ? { x: atEnd ? d.x * 0.3 : d.x, y: 0 } : { x: 0, y: Math.max(0, d.y) }
    apply()
  }

  function onPointerEnd(e: PointerEvent<HTMLDivElement>) {
    if (e.pointerType === 'mouse' || !s.pointers.has(e.pointerId)) return
    const p = toStage(e)
    s.pointers.delete(e.pointerId)
    const g = s.gesture
    const f = s.frame
    if (!g || !f) return
    if (g.kind === 'pinch') {
      // ein Finger bleibt liegen: damit weiter verschieben; knapp über eingepasst einrasten,
      // sonst in der Richtung, in der das Foto schmaler als der Bildschirm ist, mittig stellen
      beginGesture()
      if (s.target.zoom < 1.05) setTarget(fitView(f))
      else if (!s.gesture) setTarget(settleView(s.target, f))
      return
    }
    if (s.pointers.size > 0) return
    s.gesture = null
    const ms = performance.now() - g.t0
    if (!g.moved) {
      if (e.type === 'pointerup' && ms < 350) tap(p, f)
      return
    }
    if (isZoomed(g.view)) {
      setTarget(settleView(s.target, f))
      return
    }
    // Ungezoomt: Wischen blättert bzw. schließt, sonst federt das Bild zurück
    const swipe = e.type === 'pointerup' ? swipeOf({ x: p.x - g.start.x, y: p.y - g.start.y }, ms) : null
    if (swipe === 'close') return close()
    if (swipe === 'next' && s.index < count - 1) return go(1)
    if (swipe === 'prev' && s.index > 0) return go(-1)
    run()
  }

  function tap(p: Point, f: Frame) {
    const now = performance.now()
    const last = s.lastTap
    if (last && now - last.t < 320 && dist(p, last.p) < 40) {
      s.lastTap = null
      setTarget(toggleZoom(s.target, p, f))
    } else s.lastTap = { t: now, p }
  }

  // ---- Tastatur -------------------------------------------------------------------------------

  function onKeyDown(e: globalThis.KeyboardEvent) {
    if (e.altKey || e.metaKey || e.ctrlKey) return // Strg + / − bleibt der Zoom des Browsers
    switch (e.key) {
      case 'Escape':
        close()
        break
      case '+':
      case '=':
        zoomStep(1, keyPoint())
        break
      case '-':
      case '_':
        zoomStep(-1, keyPoint())
        break
      case '0':
        fit()
        break
      case 'ArrowLeft':
        go(-1)
        break
      case 'ArrowRight':
        go(1)
        break
      default:
        return
    }
    e.preventDefault()
  }

  // ---- Oberfläche -----------------------------------------------------------------------------

  const zoomed = zoom > 1.01
  const position = many ? `Foto ${index + 1} von ${count}` : 'Foto'
  const title = photo.label ? `${position} · ${photo.label}` : position

  return (
    <dialog
      ref={dialogRef}
      className="pv"
      aria-label={title}
      tabIndex={-1}
      onPointerMove={onDialogPointerMove}
    >
      <div className="pv-head">
        <p className="pv-title">
          <span className="pv-count">{position}</span>
          {photo.label && <span className="pv-label">{photo.label}</span>}
        </p>
        <p className="pv-hint" aria-hidden="true">
          Rad zoomt · Maus verschiebt · Doppelklick 2,5× · Esc schließt
        </p>
      </div>

      <div className="pv-tools">
        <div className="pv-zoombox">
          <div className="pv-zoomgroup" role="group" aria-label="Zoom">
            <button type="button" className="btn btn-icon" aria-label="Verkleinern" disabled={!zoomed} onClick={() => zoomStep(-1)}>
              <ViewerIcon d="M5 12h14" />
            </button>
            <output className="pv-zoom" aria-live="polite" aria-label={`Zoom ${zoomPercent(zoom)} Prozent`}>
              {zoomPercent(zoom)}&nbsp;%
            </output>
            <button type="button" className="btn btn-icon" aria-label="Vergrößern" disabled={zoom >= MAX_ZOOM - 0.001 || !natural} onClick={() => zoomStep(1)}>
              <Icon name="plus" size={22} strokeWidth={2.4} />
            </button>
          </div>
          <button type="button" className="btn btn-icon" aria-label="Einpassen" title="Einpassen (0)" disabled={!zoomed} onClick={fit}>
            <ViewerIcon d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
          </button>
        </div>
        {/* Am Handy stehen Zurück und Weiter links und rechts außen (.pv-nav ohne eigenen Kasten), ab 700 px als Paar */}
        {many && (
          <div className="pv-nav">
            <button type="button" className="btn btn-icon pv-prev" aria-label="Voriges Foto" disabled={index === 0} onClick={() => go(-1)}>
              <Icon name="chevLeft" size={22} strokeWidth={2.4} />
            </button>
            <button type="button" className="btn btn-icon pv-next" aria-label="Nächstes Foto" disabled={index === count - 1} onClick={() => go(1)}>
              <Icon name="chevRight" size={22} strokeWidth={2.4} />
            </button>
          </div>
        )}
      </div>

      <button type="button" className="btn btn-icon pv-close" aria-label="Schließen" title="Schließen (Esc)" onClick={close}>
        <Icon name="close" size={22} strokeWidth={2.4} />
      </button>

      <div
        ref={stageRef}
        className={'pv-stage' + (zoomed ? ' is-zoomed' : '')}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onDoubleClick={onDoubleClick}
      >
        {natural && !broken && (
          <img key={photo.src} ref={imgRef} className="pv-img" src={photo.src} alt={photo.alt ?? title} draggable={false} />
        )}
        {!natural && !broken && <p className="pv-msg">Lädt …</p>}
        {broken && (
          <p className="pv-msg">
            <Icon name="bang" size={16} strokeWidth={2.8} /> Foto konnte nicht geladen werden.
          </p>
        )}
      </div>
    </dialog>
  )
}

/** Strich-Icon wie `Icon` (viewBox 24, runde Enden) für die zwei Zeichen, die es nur hier gibt: Minus und Einpassen. */
function ViewerIcon({ d }: { d: string }) {
  return (
    <svg aria-hidden="true" width={22} height={22} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" className="icon">
      <path d={d} />
    </svg>
  )
}
