// Hochladen (Bereich Hochladen, docs/DESIGN.md „Bereich Hochladen“): Held „Bon fotografieren“ mit Kamera und
// Aus Fotos; mit Auswahl wird er zum Knopf „N Fotos hochladen“, nach einer Aufnahme zur Kamera-Ansicht, beim
// Senden zum Fortschritt. Darunter die ausgewählten Fotos, daneben (Desktop) bzw. darunter (Handy), was gerade
// passiert und was heute dazukam. Vorbereiten (photo-prep.ts: richtig herum, höchstens 12 MP) und Senden (api.upload).
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import type { GroupHint, ReceiptDetail, UploadSkipped } from '../../../shared/types.ts'
import { api, errorText } from '../api.ts'
import { MAX_UPLOAD_BYTES } from '../../../shared/photo.ts'
import { megabytes, plural } from '../format.ts'
import { ManualEntrySheet, ManualSavedNote } from '../manual-entry.tsx'
import { ALL_RECEIPTS } from '../period.ts'
import { preparePhoto, type PrepareResult } from '../photo-prep.ts'
import { Bang, Empty, ErrorBox, Hero, Icon, Mark, SectionHead, SignalAction, StepMark, Tile } from '../ui.tsx'
import {
  EntryList,
  joinDots,
  queueCounts,
  QueueSteps,
  runningParts,
  SkippedSection,
  TransferDone,
  useQueue,
  type TransferInfo,
} from './Queue.tsx'
import '../styles/hochladen.css'

interface Picked {
  key: number
  file: File
  url: string
  hint: GroupHint
  fromCamera: boolean
  /** vorbereitet (richtig herum, höchstens 12 MP), mit Hash und Aufnahmezeit der Datei vom Handy – oder warum es nicht ging */
  prepared?: PrepareResult
}

/** Fortschritt beim Hochladen: erst Fotos vorbereiten (Schritt 1), dann senden (Schritt 2). */
type Busy = { step: 'prepare'; done: number; total: number } | { step: 'upload'; loaded: number; total: number }

const ACCEPT = 'image/jpeg,image/png,image/webp'
let nextKey = 1

/** Nummeriert Bons/Fotos so, wie der Server sie anhand der Hinweise gruppieren würde. */
function groupLabels(list: Picked[]): { bon: number; photo: number }[] {
  let bon = 0
  let photo = 0
  return list.map((p, i) => {
    if (i === 0 || p.hint !== 'continue') {
      bon++
      photo = 1
    } else {
      photo++
    }
    return { bon, photo }
  })
}

/** Größe auf der Kachel: vorher die Datei vom Handy, nach dem Vorbereiten das, was gesendet wird. */
function sizeLabel(p: Picked): string {
  const r = p.prepared
  return megabytes(r?.ok ? r.photo.file.size : p.file.size)
}

/** Tipps hinter dem „i“ im Helden (statt Erklärtexten auf der Seite). */
function UploadInfo() {
  return (
    <>
      <p className="sh-p">
        <b>Ganzer Bon im Bild</b>, gerade von oben, ohne Knick.
      </p>
      <p className="sh-p">
        <b>Langer Bon?</b> Mehrere Fotos von oben nach unten, die sich um 2–3 Zeilen überlappen. Die App setzt sie selbst zusammen.
      </p>
      <p className="sh-p">Mehrere Bons auf einmal hochladen geht auch – die App sortiert sie.</p>
      <p className="sh-p">
        <b>Nicht lesbar?</b> Manche Fotos (z. B. HEIC außerhalb von Safari) kann der Browser nicht öffnen. Dann als JPEG speichern oder den
        Bon noch einmal fotografieren.
      </p>
      <p className="sh-p">Die Fotos gehen in voller Größe an den Server (höchstens 12 Megapixel) und bleiben dort aufbewahrt.</p>
      <p className="sh-p">Nach dem Hochladen kannst du die Seite schließen – gelesen wird auf dem Server.</p>
    </>
  )
}

const INFO = { title: 'Gute Fotos', label: 'Tipps zum Fotografieren', content: <UploadInfo /> }

/** Kamerazeichen oben links im Helden. */
function CamIcon() {
  return (
    <span className="up-icon" aria-hidden="true">
      <Icon name="camera" size={32} />
    </span>
  )
}

/** Held beim Senden: Schritt 1 (vorbereiten, je Foto ein Stück) und Schritt 2 (hochladen, Balken in MB). */
function ProgressHero({ busy }: { busy: Busy }) {
  const prepare = busy.step === 'prepare'
  return (
    <Hero className="up-hero" ariaLabel="Fortschritt beim Hochladen" top={<span className="hero-label">{prepare ? 'Schritt 1 von 2' : 'Schritt 2 von 2'}</span>}>
      <p className="q-big" role="status">
        {prepare ? (
          <>
            {busy.done}
            <small> von {plural(busy.total, 'Foto', 'Fotos')}</small>
          </>
        ) : (
          <>
            {megabytes(busy.loaded, false)}
            <small> von {megabytes(busy.total)}</small>
          </>
        )}
      </p>
      {prepare ? (
        <QueueSteps total={busy.total} done={busy.done} active={busy.done < busy.total ? 1 : 0} label="Vorbereiten" />
      ) : (
        <div
          className="q-bar"
          role="progressbar"
          aria-label="Hochladen"
          aria-valuemin={0}
          aria-valuemax={Math.max(1, busy.total)}
          aria-valuenow={Math.min(busy.loaded, busy.total)}
          aria-valuetext={`${megabytes(busy.loaded)} von ${megabytes(busy.total)}`}
        >
          <i style={{ width: `${Math.round((Math.min(busy.loaded, busy.total) / Math.max(1, busy.total)) * 100)}%` }} />
        </div>
      )}
      <p className="hero-sent">
        <b>{prepare ? 'Fotos werden vorbereitet' : 'Wird hochgeladen'}</b> · bitte die Seite offen lassen
      </p>
    </Hero>
  )
}

/** Rechts (Desktop) bzw. unten (Handy): was die Warteschlange gerade liest und was heute dazukam. */
function TodaySide({ q }: { q: ReturnType<typeof useQueue> }) {
  const { data, error, refresh } = q
  if (!data) return error ? <ErrorBox onRetry={refresh}>{error}</ErrorBox> : null
  const c = queueCounts(data)
  const n = data.entries.length
  return (
    <>
      <ErrorBox onRetry={refresh}>{error}</ErrorBox>
      {c.running && (
        <Link className="up-live" to="/queue">
          <StepMark state="run" />
          <span className="up-live-text">
            <span className="up-live-title">{joinDots(runningParts(c))}</span>
            <span className="up-live-sub">Warteschlange{data.photosActive > 1 ? ` · ${data.photosActive} gleichzeitig` : ''}</span>
            <QueueSteps total={data.photosTotal} done={data.photosDone} active={data.photosActive} label="Fotos gelesen" />
          </span>
          <Icon name="chevRight" size={20} strokeWidth={2.4} />
        </Link>
      )}
      {c.errors > 0 && <SignalAction to="/queue" count={c.errors} title="Nicht gelesen" sub="In der Warteschlange erneut versuchen" />}
      <section className="sec up-today" aria-labelledby="up-today-title">
        <SectionHead id="up-today-title" title="Heute" link={{ to: '/queue', label: 'Warteschlange' }} />
        {n === 0 ? (
          <Empty title="Heute noch nichts hochgeladen.">
            <Link className="lnk up-empty-link" to={ALL_RECEIPTS}>
              Alle Bons ansehen
              <Icon name="chevRight" size={17} />
            </Link>
          </Empty>
        ) : (
          <>
            <div className="tiles up-tiles">
              <Tile
                name="Bons gelesen"
                value={
                  <>
                    {c.receipts} <small>aus {plural(data.photosTotal, 'Foto', 'Fotos')}</small>
                  </>
                }
                to="/queue"
              />
              {c.review.length > 0 ? (
                <Tile
                  name="Zu prüfen"
                  signal
                  value={
                    <>
                      {c.review.length} <small>{c.review.length === 1 ? 'Bon' : 'Bons'}</small>
                    </>
                  }
                  to="/pruefen"
                />
              ) : (
                <Tile
                  name="Zu prüfen"
                  value={
                    <>
                      0 <small>Bons</small>
                    </>
                  }
                />
              )}
            </div>
            <EntryList entries={data.entries} onAction={refresh} limit={5} />
            {n > 5 && (
              <Link className="more-btn" to="/queue">
                Alle {n} in der Warteschlange
                <Icon name="chevRight" size={18} />
              </Link>
            )}
          </>
        )}
      </section>
    </>
  )
}

export default function UploadPage() {
  const navigate = useNavigate()
  const galleryRef = useRef<HTMLInputElement>(null)
  const cameraRef = useRef<HTMLInputElement>(null)
  const [picked, setPicked] = useState<Picked[]>([])
  const nextCameraHint = useRef<GroupHint>('new')
  const [cameraActive, setCameraActive] = useState(false)
  const [busy, setBusy] = useState<Busy | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [skipped, setSkipped] = useState<UploadSkipped[]>([])
  const [transfer, setTransfer] = useState<TransferInfo | null>(null)
  // Nach dem Hochladen stehen geblieben (alles schon bekannt oder einige Fotos nicht lesbar): so viele kamen neu dazu
  const [added, setAdded] = useState(0)
  // Ohne Bon eintragen (PLAN.md Abschnitt 27): Sheet offen, und was zuletzt eingetragen wurde
  const [manualOpen, setManualOpen] = useState(false)
  const [manualSaved, setManualSaved] = useState<ReceiptDetail | null>(null)
  const uploading = busy !== null
  const queue = useQueue()

  // Objekt-URLs beim Verlassen der Seite freigeben; ein laufendes Vorbereiten hört dann auf.
  const pickedRef = useRef(picked)
  pickedRef.current = picked
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      pickedRef.current.forEach((p) => URL.revokeObjectURL(p.url))
    }
  }, [])

  function add(files: FileList | null, fromCamera: boolean) {
    if (!files || files.length === 0) return
    setError(null)
    setSkipped([])
    setTransfer(null)
    setAdded(0)
    setManualSaved(null)
    const before = pickedRef.current.length
    const list: Picked[] = Array.from(files).map((file, i) => ({
      key: nextKey++,
      file,
      url: URL.createObjectURL(file),
      hint: fromCamera ? (before === 0 && i === 0 ? 'new' : nextCameraHint.current) : 'auto',
      fromCamera,
    }))
    setPicked((prev) => [...prev, ...list])
  }

  function onGallery(e: ChangeEvent<HTMLInputElement>) {
    add(e.target.files, false)
    e.target.value = ''
    setCameraActive(false)
  }

  function onCamera(e: ChangeEvent<HTMLInputElement>) {
    if (e.target.files && e.target.files.length > 0) {
      add(e.target.files, true)
      setCameraActive(true)
    }
    e.target.value = ''
  }

  /** Öffnet die Kamera für die nächste Aufnahme mit dem gewählten Hinweis. */
  function shoot(hint: GroupHint) {
    nextCameraHint.current = hint
    cameraRef.current?.click()
  }

  function remove(key: number) {
    setPicked((prev) => {
      const gone = prev.find((p) => p.key === key)
      if (gone) URL.revokeObjectURL(gone.url)
      const rest = prev.filter((p) => p.key !== key)
      // Das erste Foto kann keinen Bon fortsetzen.
      const first = rest[0]
      if (first && first.hint === 'continue') rest[0] = { ...first, hint: 'new' }
      return rest
    })
  }

  function clear() {
    picked.forEach((p) => URL.revokeObjectURL(p.url))
    setPicked([])
    setCameraActive(false)
  }

  async function upload() {
    const list = pickedRef.current
    if (list.length === 0 || uploading) return
    setError(null)
    setSkipped([])
    setTransfer(null)
    setAdded(0)
    setCameraActive(false)

    // Schritt 1: nacheinander vorbereiten, nicht alle auf einmal (Speicher am iPhone). Schon
    // Vorbereitetes (nach einem Fehler beim Senden) wird nicht noch einmal gerechnet.
    const total = list.length
    const results: PrepareResult[] = []
    setBusy({ step: 'prepare', done: 0, total })
    // Mehr, als der Server auf einmal annimmt, gar nicht erst schicken: aufhören, sobald die vorbereiteten Fotos
    // zusammen zu groß sind. Sie bleiben an den Kacheln, zum Weglassen einiger.
    let bytes = 0
    for (const p of list) {
      let r = p.prepared
      if (!r) {
        r = await preparePhoto(p.file)
        if (!alive.current) return
        const done = r
        setPicked((prev) => prev.map((x) => (x.key === p.key ? { ...x, prepared: done } : x)))
      }
      results.push(r)
      if (r.ok) bytes += r.photo.file.size
      if (bytes > MAX_UPLOAD_BYTES) {
        setError(`Zusammen ${megabytes(bytes)} – auf einmal gehen höchstens ${megabytes(MAX_UPLOAD_BYTES)}. Bitte weniger Fotos auf einmal hochladen.`)
        setBusy(null)
        return
      }
      setBusy({ step: 'prepare', done: results.length, total })
    }

    // Was sich nicht lesen ließ, bleibt mit Fehler an der Kachel stehen und geht nicht mit.
    const send = list.flatMap((p, i) => {
      const r = results[i]!
      return r.ok ? [{ key: p.key, hint: p.hint, photo: r.photo }] : []
    })
    if (send.length === 0) {
      setBusy(null)
      return
    }
    // Ein Foto, dessen Vorgänger nicht mitgeht, kann keinen Bon fortsetzen.
    const hints = send.map((x, i) => (i === 0 && x.hint === 'continue' ? 'new' : x.hint))

    // Schritt 2: senden, mit Fortschritt in Bytes
    const photos = send.map((x) => x.photo)
    setBusy({ step: 'upload', loaded: 0, total: bytes })
    let shown = 0
    try {
      const result = await api.upload(photos, hints, (loaded, sum) => {
        // nicht bei jedem Ereignis neu zeichnen: etwa alle 1 %
        if (loaded < sum && loaded - shown < sum / 100) return
        shown = loaded
        if (alive.current) setBusy({ step: 'upload', loaded, total: sum })
      })
      const info: TransferInfo = { count: photos.length, bytes }
      const sent = new Set(send.map((x) => x.key))
      const failed = list.flatMap((p, i) => (sent.has(p.key) ? [] : [{ ...p, prepared: results[i] }]))
      list.forEach((p) => sent.has(p.key) && URL.revokeObjectURL(p.url))
      pickedRef.current = failed
      if (!alive.current) return
      if (result.photoIds.length === 0 || failed.length > 0) {
        // Hier bleiben: Alles war schon bekannt (sagen, wo die Bons sind), oder einige Fotos
        // ließen sich nicht lesen (die bleiben mit Fehler stehen).
        setPicked(failed)
        setSkipped(result.skipped)
        setTransfer(info)
        setAdded(result.photoIds.length)
        setBusy(null)
        queue.refresh()
        return
      }
      navigate('/queue', { state: { skipped: result.skipped, transfer: info } })
    } catch (e) {
      if (!alive.current) return
      setError(errorText(e))
      setBusy(null)
    }
  }

  const labels = groupLabels(picked)
  const last = picked[picked.length - 1]
  const lastLabel = labels[labels.length - 1]
  const n = picked.length
  const failedCount = picked.filter((p) => p.prepared && !p.prepared.ok).length
  const todo = n - failedCount
  // Beim Vorbereiten ist das erste noch nicht vorbereitete Foto dran, die danach warten.
  const preparing = busy?.step === 'prepare' ? picked.findIndex((p) => !p.prepared) : -1
  const uploadLabel = todo === 0 ? 'Fotos hochladen' : `${plural(todo, 'Foto', 'Fotos')} hochladen`

  // Kamera und Aus Fotos; mit Auswahl beide als Zweitknopf unter „N Fotos hochladen“
  const pickButtons = (
    <div className="up-btns">
      <button type="button" className={'btn btn-big' + (todo > 0 ? '' : ' btn-primary')} onClick={() => shoot('new')}>
        <Icon name="camera" size={20} />
        Kamera
      </button>
      <button type="button" className="btn btn-big" onClick={() => galleryRef.current?.click()}>
        <Icon name="gallery" size={20} />
        Aus Fotos
      </button>
    </div>
  )

  let hero
  if (busy) {
    hero = <ProgressHero busy={busy} />
  } else if (cameraActive && last && lastLabel) {
    hero = (
      <Hero
        className="up-hero up-cam"
        ariaLabel="Kamera-Aufnahme"
        top={
          <>
            <span className="hero-label up-cam-title">
              Bon {lastLabel.bon} · Foto {lastLabel.photo}
            </span>
            <span className="hero-label">{plural(n, 'Foto', 'Fotos')} gesamt</span>
          </>
        }
      >
        <div className="up-cam-preview">
          <img src={last.url} alt={`Zuletzt aufgenommen: Bon ${lastLabel.bon}, Foto ${lastLabel.photo}`} />
        </div>
        <p className="hero-sent">
          <b>Foto aufgenommen.</b> Bei langen Bons 2–3 Zeilen Überlappung lassen.
        </p>
        <div className="up-btns">
          <button type="button" className="btn btn-primary btn-big" onClick={() => shoot('continue')}>
            Bon geht weiter
          </button>
          <button type="button" className="btn btn-big" onClick={() => shoot('new')}>
            Nächster Bon
          </button>
        </div>
        <button type="button" className="link-button up-cam-done" onClick={() => setCameraActive(false)}>
          Fertig mit der Kamera
        </button>
      </Hero>
    )
  } else if (todo > 0) {
    const size = picked.reduce((s, p) => s + p.file.size, 0)
    hero = (
      <Hero className="up-hero" ariaLabel="Ausgewählte Fotos" top={<CamIcon />} info={INFO}>
        <h2 className="up-t">{plural(n, 'Foto', 'Fotos')} ausgewählt</h2>
        <p className="hero-sent">Zusammen {megabytes(size)}.</p>
        <button type="button" className="btn btn-primary btn-big up-send" onClick={upload}>
          <Icon name="upload" size={20} strokeWidth={2.2} />
          {uploadLabel}
        </button>
        {pickButtons}
      </Hero>
    )
  } else {
    hero = (
      <Hero className="up-hero" ariaLabel="Bon fotografieren" top={<CamIcon />} info={INFO}>
        <h2 className="up-t">Bon fotografieren</h2>
        <p className="hero-sent">Lange Bons in mehreren Fotos – die App setzt sie selbst zusammen.</p>
        {pickButtons}
        <button type="button" className="link-button up-manual" aria-haspopup="dialog" onClick={() => setManualOpen(true)}>
          <Icon name="pen" size={17} />
          Ohne Bon eintragen
        </button>
      </Hero>
    )
  }

  return (
    <div className="view up-page">
      <h1 className="visually-hidden">Hochladen</h1>
      <input ref={galleryRef} type="file" multiple accept={ACCEPT} onChange={onGallery} className="visually-hidden" tabIndex={-1} aria-hidden="true" />
      <input ref={cameraRef} type="file" accept={ACCEPT} capture="environment" onChange={onCamera} className="visually-hidden" tabIndex={-1} aria-hidden="true" />

      <div className="up-grid">
        <div className="up-main">
          {hero}
          <ErrorBox onRetry={todo > 0 && !uploading ? upload : undefined}>{error}</ErrorBox>
          <TransferDone info={transfer} added={added} queueLink={added > 0} />
          <ManualSavedNote receipt={manualSaved} />
          {failedCount > 0 && (
            <div className="up-note" role="status">
              <Mark tone="hint" />
              <span className="up-note-text">
                <b>{failedCount === 1 ? '1 Foto ist nicht lesbar' : `${failedCount} Fotos sind nicht lesbar`}</b>
                <span>
                  {failedCount === 1 ? 'Es wird' : 'Sie werden'} nicht hochgeladen. Am besten als JPEG speichern oder den Bon noch einmal fotografieren.
                </span>
              </span>
            </div>
          )}
          <SkippedSection skipped={skipped} />

          {n > 0 && (
            <section className="sec" aria-labelledby="up-picked-title">
              <SectionHead
                id="up-picked-title"
                title="Ausgewählt"
                count={n}
                action={
                  !uploading && (
                    <button type="button" className="lnk" onClick={clear}>
                      Alle entfernen
                    </button>
                  )
                }
              />
              <ul className="up-tiles-grid">
                {picked.map((p, i) => {
                  const l = labels[i]!
                  const failure = p.prepared && !p.prepared.ok ? p.prepared.error : null
                  const ready = p.prepared?.ok === true
                  const running = i === preparing
                  const waiting = preparing >= 0 && i > preparing && !p.prepared
                  const label = p.hint === 'auto' ? sizeLabel(p) : `Bon ${l.bon} · ${l.photo}`
                  const state = failure ? failure : running ? 'wird vorbereitet' : ready ? 'bereit' : waiting ? 'wartet' : null
                  return (
                    <li key={p.key} className={'up-tile' + (failure ? ' is-failed' : '') + (running ? ' is-running' : '')}>
                      {/* Was der Browser nicht anzeigen kann (z. B. HEIC in Chrome), bleibt eine graue Fläche */}
                      <img
                        src={p.url}
                        alt={`Foto ${i + 1}` + (state ? `: ${state}` : '')}
                        onError={(e) => e.currentTarget.classList.add('up-tile-broken')}
                      />
                      {running && (
                        <span className="up-tile-run" aria-hidden="true">
                          <span className="mark mark-run">
                            <Icon name="running" size={15} strokeWidth={2.6} />
                          </span>
                          wird vorbereitet
                        </span>
                      )}
                      {failure ? (
                        <span className="up-tile-err">
                          <Bang />
                          {failure}
                        </span>
                      ) : (
                        !running && (
                          <span className="up-tile-chip">
                            {ready ? (
                              <span className="up-tile-state">
                                <Icon name="check" size={13} strokeWidth={3} />
                                bereit
                              </span>
                            ) : waiting ? (
                              <span className="up-tile-state">
                                <Icon name="waiting" size={13} strokeWidth={3} />
                                wartet
                              </span>
                            ) : null}
                            <span className="up-tile-label">{label}</span>
                          </span>
                        )
                      )}
                      {!uploading && (
                        <button type="button" className="up-tile-x" onClick={() => remove(p.key)} aria-label={`Foto ${i + 1} entfernen`}>
                          <span>
                            <Icon name="close" size={16} strokeWidth={2.6} />
                          </span>
                        </button>
                      )}
                    </li>
                  )
                })}
              </ul>
              {cameraActive && !busy && todo > 0 && (
                <button type="button" className="btn btn-primary btn-big" onClick={upload}>
                  <Icon name="upload" size={20} strokeWidth={2.2} />
                  {uploadLabel}
                </button>
              )}
            </section>
          )}
        </div>
        <aside className="up-side" aria-label="Was gerade passiert und was heute dazukam">
          <TodaySide q={queue} />
        </aside>
      </div>
      <ManualEntrySheet
        open={manualOpen}
        onClose={() => setManualOpen(false)}
        onSaved={(r) => {
          setManualSaved(r)
          setManualOpen(false)
        }}
      />
    </div>
  )
}
