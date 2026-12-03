import { StrictMode, useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, Outlet, Route, Routes, useLocation } from 'react-router'
// Stylesheets vor allen Seiten: zuerst die Grundlage, dann die Bereiche in fester Reihenfolge. Die Seiten
// importieren ihren Bereich noch einmal (zeigt, wem er gehört); maßgeblich für die Reihenfolge ist diese Liste.
import './styles/base.css'
import './styles/uebersicht.css'
import './styles/bon.css'
import './styles/pruefen.css'
import './styles/hochladen.css'
import './styles/positionen.css'
import { api, errorText, type Me } from './api.ts'
import { Empty, ErrorBox, PageHead, ThemeSwitch, type LayoutContext } from './ui.tsx'
import { AppHeader, HeaderSlots, MenuPanel, PeriodPanel, Sidebar, queueStatus, readSidebarOpen, saveSidebarOpen, type HeaderMode, type NavKey, type QueueStatus } from './nav.tsx'
import UploadPage from './pages/Upload.tsx'
import QueuePage from './pages/Queue.tsx'
import ReviewPage from './pages/Review.tsx'
import DashboardPage from './pages/Dashboard.tsx'
import ReceiptsPage from './pages/Receipts.tsx'
import ReceiptPage from './pages/Receipt.tsx'
import PositionenPage from './pages/Positionen.tsx'
import PositionDetailPage from './pages/PositionDetail.tsx'
import HealthPage from './pages/Gesundheit.tsx'
import ForecastPage from './pages/Prognosen.tsx'
import PrintPage from './pages/Druck.tsx'
import BausteinePage from './pages/Bausteine.tsx'
import SettingsPage from './pages/Einstellungen.tsx'
import { loadMonths, readRange, rememberRange, rememberedRange } from './period.ts'

function Layout() {
  const location = useLocation()
  const path = location.pathname
  const [openCount, setOpenCount] = useState<number | null>(null)
  const [queue, setQueue] = useState<QueueStatus | null>(null)
  const [panel, setPanel] = useState<'menu' | 'span' | null>(null)
  const [backSlot, setBackSlot] = useState<HTMLElement | null>(null)
  const [endSlot, setEndSlot] = useState<HTMLElement | null>(null)
  const menuRef = useRef<HTMLButtonElement>(null)
  const spanRef = useRef<HTMLDivElement>(null)

  // Antworten, die von einer neueren Anfrage überholt wurden, zählen nicht (sonst stünde ein alter Zähler da).
  const openSeq = useRef(0)
  const refreshOpen = useCallback(() => {
    const seq = ++openSeq.current
    api.review().then(
      (review) => {
        if (seq === openSeq.current) setOpenCount(review.openCount)
      },
      () => {},
    )
  }, [])
  const queueSeq = useRef(0)
  const refreshQueue = useCallback(() => {
    const seq = ++queueSeq.current
    api.queue().then(
      (q) => {
        if (seq === queueSeq.current) setQueue(queueStatus(q))
      },
      () => {},
    )
  }, [])

  // Beim Seitenwechsel und beim Zurückkommen in den Tab frisch holen; im Hintergrund wird nicht abgefragt.
  const visible = usePageVisible()
  useEffect(() => {
    if (!visible) return
    refreshOpen()
    refreshQueue()
  }, [path, visible, refreshOpen, refreshQueue])

  useEffect(() => {
    if (!visible) return
    const id = window.setInterval(refreshOpen, 30000)
    return () => window.clearInterval(id)
  }, [visible, refreshOpen])

  // Jedes fertig gelesene Foto kann neue Fragen bringen: Zähler gleich nachziehen, nicht erst nach 30 s.
  const done = queue?.done
  useEffect(() => {
    if (done !== undefined) refreshOpen()
  }, [done, refreshOpen])

  // Warteschlange: alle 5 s, solange Fotos gelesen werden, sonst alle 30 s. Ist das Lesen fertig, gibt es
  // neue Fragen und vielleicht einen neuen Monat.
  const reading = (queue?.remaining ?? 0) > 0
  const wasReading = useRef(false)
  useEffect(() => {
    if (wasReading.current && !reading) {
      refreshOpen()
      void loadMonths()
    }
    wasReading.current = reading
  }, [reading, refreshOpen])
  useEffect(() => {
    if (!visible) return
    const id = window.setInterval(refreshQueue, reading ? 5000 : 30000)
    return () => window.clearInterval(id)
  }, [visible, reading, refreshQueue])

  // Seitenleiste ab 1024 px: ab 1280 px gemerkt (aufgeklappt schiebt den Inhalt), darunter erst eingeklappt und
  // aufgeklappt über dem Inhalt.
  const wide = useMedia('(min-width: 1024px)')
  const full = useMedia('(min-width: 1280px)')
  const [sidebarOpen, setSidebarOpen] = useState(readSidebarOpen)
  const [overlay, setOverlay] = useState(false)
  const collapsed = full ? !sidebarOpen : !overlay
  const toggleSidebar = () => {
    if (full) {
      saveSidebarOpen(!sidebarOpen)
      setSidebarOpen(!sidebarOpen)
    } else setOverlay(!overlay)
  }

  // Seitenwechsel schließt Panels und die Seitenleiste über dem Inhalt; das Menü gibt es ab 1024 px nicht.
  useEffect(() => {
    setPanel(null)
    setOverlay(false)
  }, [location.key])
  useEffect(() => {
    if (wide) setPanel((p) => (p === 'menu' ? null : p))
    if (full) setOverlay(false)
  }, [wide, full])
  useEffect(() => {
    if (!overlay || full) return
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOverlay(false)
    }
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [overlay, full])

  const mode = headerOf(path)
  const current = navKeyOf(path)
  // Übersicht, Positionen, Bons und Gesundheit teilen sich einen Zeitraum (in der Adresse); gemerkt für Seiten ohne.
  const shownRange = mode.kind === 'span' ? readRange(new URLSearchParams(location.search)) : null
  useEffect(() => {
    if (shownRange) rememberRange(shownRange)
  }, [shownRange?.from, shownRange?.to]) // eslint-disable-line react-hooks/exhaustive-deps
  const span = shownRange ?? rememberedRange()
  const status = { openCount, queue }

  return (
    <div className="app">
      <a className="skip-link" href="#main" inert={overlay && !full}>
        Zum Inhalt springen
      </a>
      {/* Über dem Inhalt (1024–1279 px) behält der Platz die eingeklappte Breite, der Inhalt bleibt stehen */}
      <div className={'sb-slot' + (collapsed || (overlay && !full) ? ' is-closed' : '')}>
        <Sidebar collapsed={collapsed} overlay={overlay && !full} onToggle={toggleSidebar} current={current} status={status} span={span} />
        {overlay && !full && <button type="button" className="sb-scrim" aria-label="Seitenleiste schließen" tabIndex={-1} onClick={() => setOverlay(false)} />}
      </div>
      {/* Liegt die Seitenleiste über dem Inhalt, ist der Rest inert: Tab bleibt in der Leiste */}
      <div className="app-body" inert={overlay && !full}>
        <AppHeader
          mode={mode}
          current={current}
          status={status}
          menuOpen={panel === 'menu'}
          onMenu={() => {
            refreshQueue()
            setPanel('menu')
          }}
          menuRef={menuRef}
          spanOpen={panel === 'span'}
          onSpan={() => setPanel('span')}
          spanRef={spanRef}
          backSlot={setBackSlot}
          endSlot={setEndSlot}
        />
        <main id="main" className="main">
          <HeaderSlots value={{ back: backSlot, end: endSlot }}>
            <Outlet context={{ openCount, refreshOpen } satisfies LayoutContext} />
          </HeaderSlots>
        </main>
      </div>
      <MenuPanel open={panel === 'menu'} onClose={() => setPanel(null)} current={current} status={status} span={span} />
      {mode.kind === 'span' && <PeriodPanel open={panel === 'span'} onClose={() => setPanel(null)} anchor={spanRef} />}
      <ScrollTop path={path} />
    </div>
  )
}

/** Mitte des Kopfs je Seite: Zeitraum, Name der Seite oder (Bon, Position) Platz für den Weg zurück. */
function headerOf(path: string): HeaderMode {
  if (/^\/(bons|positionen)\/[^/]+/.test(path)) return { kind: 'back' }
  if (['/auswertung', '/positionen', '/bons', '/gesundheit'].some((p) => path === p || path === p + '/')) return { kind: 'span' }
  if (path === '/') return { kind: 'title', title: 'Hochladen' }
  if (path.startsWith('/queue')) return { kind: 'title', title: 'Warteschlange' }
  if (path.startsWith('/pruefen')) return { kind: 'title', title: 'Prüfen' }
  if (path.startsWith('/prognosen')) return { kind: 'title', title: 'Prognosen' }
  if (path.startsWith('/einstellungen')) return { kind: 'title', title: 'Einstellungen' }
  return { kind: 'title', title: 'Nicht gefunden' }
}

/** Welcher Eintrag in Menü und Seitenleiste zur Seite gehört (Bon zu Bons, Position zu Positionen). */
function navKeyOf(path: string): NavKey | null {
  if (path === '/') return 'upload'
  const first = path.split('/')[1]
  const keys: Record<string, NavKey> = {
    queue: 'queue',
    pruefen: 'pruefen',
    auswertung: 'uebersicht',
    positionen: 'positionen',
    bons: 'bons',
    gesundheit: 'gesundheit',
    prognosen: 'prognosen',
    einstellungen: 'einstellungen',
  }
  return keys[first ?? ''] ?? null
}

/** Ist der Tab sichtbar? (Im Hintergrund fragt das Layout nichts ab.) */
function usePageVisible(): boolean {
  const [visible, setVisible] = useState(() => document.visibilityState !== 'hidden')
  useEffect(() => {
    const on = () => setVisible(document.visibilityState !== 'hidden')
    document.addEventListener('visibilitychange', on)
    return () => document.removeEventListener('visibilitychange', on)
  }, [])
  return visible
}

/** Passt die Media-Abfrage? Folgt Änderungen der Fensterbreite. */
function useMedia(query: string): boolean {
  const [match, setMatch] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const mq = window.matchMedia(query)
    const on = () => setMatch(mq.matches)
    on()
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [query])
  return match
}

function ScrollTop({ path }: { path: string }) {
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [path])
  return null
}

function NotFound() {
  return (
    <div className="page page-narrow">
      <PageHead title="Nicht gefunden" label="Fehler 404" />
      <Empty title="Diese Seite gibt es nicht.">
        <Link to="/" className="btn btn-primary">
          Zum Hochladen
        </Link>
      </Empty>
    </div>
  )
}

function LoginPage({ onLogin }: { onLogin: (me: Me) => void }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      onLogin(await api.login(username, password))
    } catch (err) {
      setError(errorText(err))
      setBusy(false)
    }
  }

  return (
    <main className="login">
      <form onSubmit={submit} className="login-form">
        <div className="login-head">
          <span className="label">Anmelden</span>
          <h1 className="login-title">Haushalts&shy;buch</h1>
        </div>
        <label className="field">
          <span className="field-label">Name</span>
          <input
            className="input"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            required
          />
        </label>
        <label className="field">
          <span className="field-label">Passwort</span>
          <input
            className="input"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
        </label>
        <ErrorBox>{error}</ErrorBox>
        <button type="submit" className="btn btn-primary btn-big" disabled={busy}>
          {busy ? 'Wird angemeldet …' : 'Anmelden'}
        </button>
      </form>
      <footer className="app-foot">
        <ThemeSwitch />
      </footer>
    </main>
  )
}

function App() {
  const [me, setMe] = useState<Me | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api.me().then(setMe, (e: unknown) => setError(errorText(e)))
    // Läuft die Sitzung ab, meldet der API-Client das – dann zurück zur Anmeldung.
    const loggedOut = () => setMe((m) => (m ? { ...m, user: null } : m))
    window.addEventListener('hb:logged-out', loggedOut)
    return () => window.removeEventListener('hb:logged-out', loggedOut)
  }, [])

  if (error) {
    return (
      <main className="login">
        <div className="login-form">
          <h1 className="login-title">Haushalts&shy;buch</h1>
          <ErrorBox onRetry={() => window.location.reload()}>{error}</ErrorBox>
        </div>
      </main>
    )
  }
  if (!me) return null
  if (me.authEnabled && !me.user) return <LoginPage onLogin={setMe} />

  const logout = () => {
    api.logout().then(
      () => setMe({ ...me, user: null }),
      (e: unknown) => setError(errorText(e)),
    )
  }

  return (
    <BrowserRouter>
      <Routes>
        {/* Druckausgabe ohne Navigation der App: eigene Leiste, darunter die A4-Blätter */}
        <Route path="druck" element={<PrintPage />} />
        {/* Musterseite der Bausteine (nicht verlinkt, docs/DESIGN.md), ohne Navigation der App */}
        <Route path="bausteine" element={<BausteinePage />} />
        <Route element={<Layout />}>
          <Route index element={<UploadPage />} />
          <Route path="queue" element={<QueuePage />} />
          <Route path="pruefen" element={<ReviewPage />} />
          <Route path="auswertung" element={<DashboardPage />} />
          <Route path="positionen" element={<PositionenPage />} />
          <Route path="positionen/:id" element={<PositionDetailPage />} />
          <Route path="gesundheit" element={<HealthPage />} />
          <Route path="prognosen" element={<ForecastPage />} />
          <Route path="bons" element={<ReceiptsPage />} />
          <Route path="bons/:id" element={<ReceiptPage />} />
          {/* Darstellung und Konto; die Anmeldeseite hat ihren eigenen Umschalter */}
          <Route path="einstellungen" element={<SettingsPage me={me} onLogout={logout} />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
