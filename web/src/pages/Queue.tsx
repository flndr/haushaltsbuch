// Warteschlange (Bereich Hochladen, docs/DESIGN.md „Bereich Hochladen“): Held mit dem Stand, darunter was dich
// braucht (Fehler, Prüfen), „Aus mehreren Fotos“, „Gesundheit nachtragen“ und je Foto bzw. Bon eine Zeile.
// Die Bausteine für „Heute“ (Abfrage, Zeilen, Vorschaubilder) benutzt auch die Seite „Hochladen“.
import { Fragment, useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import type { Photo, QueueEntry, QueueResponse, ReceiptSummary, UploadSkipped } from '../../../shared/types.ts'
import { api, errorText } from '../api.ts'
import { dateShort, megabytes, plural } from '../format.ts'
import { ALL_RECEIPTS } from '../period.ts'
import { HealthFillQueueEntry } from '../health-ui.tsx'
import { QueueJoins, queueJoinSummary } from '../parts-ui.tsx'
import { openPhotoViewer } from '../photo-viewer.tsx'
import { hasIssues, moneyOf } from '../receipt-checks.tsx'
import {
  Badge,
  ErrorBox,
  ExcludedTag,
  Hero,
  Icon,
  Loading,
  Mark,
  SectionHead,
  SignalAction,
  SignalTag,
  StepMark,
  type StepState,
} from '../ui.tsx'
import '../styles/hochladen.css'

// ---- Abfrage und Zahlen ------------------------------------------------------------------------------

/** Was übertragen wurde, für den Hinweis danach (Hochladen oder Warteschlange). */
export interface TransferInfo {
  count: number
  /** Bytes der vorbereiteten Fotos, die geschickt wurden */
  bytes: number
}

/** Stand der Warteschlange: alle 2 s, solange etwas läuft, sonst alle 10 s. */
export function useQueue() {
  const [data, setData] = useState<QueueResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let alive = true
    let timer = 0
    async function poll() {
      let busy = false
      try {
        const q = await api.queue()
        if (!alive) return
        setData(q)
        setError(null)
        busy = q.busy
      } catch (e) {
        if (alive) setError(errorText(e))
      }
      if (alive) timer = window.setTimeout(poll, busy ? 2000 : 10000)
    }
    poll()
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [tick])

  return { data, error, refresh: () => setTick((t) => t + 1) }
}

/** Wie viele Fotos in welchem Schritt sind und welche Bons dich brauchen. */
export function queueCounts(q: QueueResponse) {
  const photos = q.entries.flatMap((e) => (e.kind === 'photo' ? [e.photo] : []))
  const receipts = q.entries.flatMap((e) => (e.kind === 'receipt' ? [e] : []))
  const count = (s: Photo['status']) => photos.filter((p) => p.status === s).length
  const reading = count('processing')
  const waiting = count('queued')
  const errors = count('error')
  // gelesen, wartet aufs Zuordnen; Fotos beim Einordnen hängen schon an ihrem Bon
  const assigning = count('done') + count('classifying')
  const sorting = receipts.filter((e) => e.classifying).length
  const review = receipts.filter((e) => !e.classifying && needsReview(e.receipt)).map((e) => e.receipt)
  return { reading, waiting, errors, assigning, sorting, receipts: receipts.length, review, running: reading + waiting + assigning + sorting > 0 }
}

/** Bon mit etwas, das sich in „Prüfen“ lösen lässt: offene Positionen, Datum, Duplikat, Währung. */
function needsReview(r: ReceiptSummary): boolean {
  return !r.fullyExcluded && (r.openCount > 0 || hasIssues(r))
}

/** „3 werden gelesen · 1 Bon wird eingeordnet · 5 warten“ – nur Schritte, in denen etwas ist. */
export function runningParts(c: ReturnType<typeof queueCounts>): ReactNode[] {
  const parts: ReactNode[] = []
  const n = (x: number) => <b key="n">{x}</b>
  if (c.reading) parts.push(<>{n(c.reading)} {c.reading === 1 ? 'wird' : 'werden'} gelesen</>)
  if (c.sorting) parts.push(<>{n(c.sorting)} {c.sorting === 1 ? 'Bon wird' : 'Bons werden'} eingeordnet</>)
  if (c.assigning) parts.push(<>{n(c.assigning)} {c.assigning === 1 ? 'wird' : 'werden'} zugeordnet</>)
  if (c.waiting) parts.push(<>{n(c.waiting)} {c.waiting === 1 ? 'wartet' : 'warten'}</>)
  return parts
}

/** Teile mit „ · “ verbinden (React-Knoten). */
export function joinDots(parts: ReactNode[]): ReactNode {
  return parts.map((p, i) => (
    <span key={i}>
      {i > 0 && ' · '}
      {p}
    </span>
  ))
}

/** Fortschritt in Stücken je Foto: gelesen (Tinte), gerade dran (mittel), offen (hell). Ab 40 Fotos ein Balken. */
export function QueueSteps({ total, done, active, label }: { total: number; done: number; active: number; label: string }) {
  if (total <= 0) return null
  if (total > 40) {
    return (
      <div className="q-bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
        <i style={{ width: `${(done / total) * 100}%` }} />
        <i className="now" style={{ width: `${(Math.min(active, total - done) / total) * 100}%` }} />
      </div>
    )
  }
  return (
    <div className="q-steps" style={{ '--n': total } as CSSProperties} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
      {Array.from({ length: total }, (_, i) => (
        <i key={i} className={i < done ? 'done' : i < done + active ? 'now' : undefined} />
      ))}
    </div>
  )
}

// ---- Vorschaubilder der Bons ------------------------------------------------------------------------

/** Erstes Foto je Bon (aus dem Bon geholt, die Warteschlange liefert es nicht mit); gilt, bis sich die Zahl der Fotos ändert. */
const thumbCache = new Map<number, { photos: number; url: string | null }>()
const thumbLoading = new Set<number>()

function useReceiptThumbs(receipts: ReceiptSummary[]): (id: number) => string | null {
  const [, redraw] = useState(0)
  const key = receipts.map((r) => `${r.id}:${r.photoCount}`).join(',')
  useEffect(() => {
    let alive = true
    const todo = receipts.filter((r) => thumbCache.get(r.id)?.photos !== r.photoCount && !thumbLoading.has(r.id))
    todo.forEach((r) => thumbLoading.add(r.id))
    // höchstens drei Anfragen gleichzeitig
    const next = async (): Promise<void> => {
      const r = todo.shift()
      if (!r) return
      try {
        const d = await api.receipt(r.id)
        const first = [...d.photos].sort((a, b) => (a.position ?? 0) - (b.position ?? 0))[0]
        thumbCache.set(r.id, { photos: r.photoCount, url: first?.previewUrl ?? null })
      } catch {
        thumbCache.set(r.id, { photos: r.photoCount, url: null })
      } finally {
        thumbLoading.delete(r.id)
      }
      if (alive) redraw((n) => n + 1)
      return next()
    }
    void Promise.all([next(), next(), next()])
    return () => {
      alive = false
    }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return (id) => thumbCache.get(id)?.url ?? null
}

/** Vorschaubild in Zeilen: oberer Teil des Bons, etwas vergrößert (Kopf mit Händler). */
function Thumb({ url }: { url: string | null }) {
  return <span className="up-th">{url && <img src={url} alt="" loading="lazy" />}</span>
}

// ---- Zeilen ----------------------------------------------------------------------------------------

/** Kurzer Grund für die Summenprüfung (wie in der Bon-Liste). */
function sumIssue(r: ReceiptSummary): string | null {
  if (r.reasons.includes('sum_mismatch')) return 'Summe weicht ab'
  if (r.reasons.includes('no_total')) return 'keine Summe'
  if (r.reasons.includes('no_items')) return 'keine Positionen'
  return null
}

function dateIssue(r: ReceiptSummary): string | null {
  if (r.dateIssue === 'missing') return 'Datum fehlt'
  if (r.dateIssue) return 'Datum prüfen'
  return null
}

/**
 * Ein Bon in „Heute“ und in der Warteschlange: Vorschaubild, Händler, darunter Datum, Positionen und Fotos,
 * dann was dich braucht (Amber mit „!“), was unsicher ist (gestrichelt) oder „Summe stimmt“; rechts der
 * Betrag. Bons, die nicht mitzählen (doppelt?, nicht in Euro, ausgeschlossen), stehen leiser.
 */
export function ReceiptLine({ r, classifying = false, thumb }: { r: ReceiptSummary; classifying?: boolean; thumb: string | null }) {
  const money = moneyOf(r)
  const total = r.printedTotalCents ?? r.itemsTotalCents
  const partly = !r.fullyExcluded && r.excludedCents !== 0
  const sum = sumIssue(r)
  const date = dateIssue(r)
  const tags: ReactNode[] = []
  if (r.reasons.includes('duplicate')) tags.push(<SignalTag title="Möglicherweise doppelt – zählt nicht mit">doppelt?</SignalTag>)
  if (r.reasons.includes('foreign_currency')) tags.push(<SignalTag title={`Beträge in ${r.currency} – zählt erst mit dem Euro-Betrag`}>nicht in Euro</SignalTag>)
  if (date) tags.push(<SignalTag>{date}</SignalTag>)
  // beim Einordnen ist noch alles offen – erst danach braucht es dich
  if (r.openCount > 0 && !classifying) tags.push(<SignalTag>{r.openCount} offen</SignalTag>)
  if (r.problemCount > 0) tags.push(<Badge tone="uncertain">{r.problemCount} unsicher</Badge>)
  if (r.missingPart) tags.push(<Badge tone="uncertain">Teil fehlt?</Badge>)
  else if (sum) tags.push(<SignalTag title={r.statusReason ?? undefined}>{sum}</SignalTag>)
  if (r.fullyExcluded) tags.push(<ExcludedTag>ausgeschlossen</ExcludedTag>)
  if (partly) tags.push(<ExcludedTag>{money.amount(r.excludedCents)} ausgeschlossen</ExcludedTag>)
  const fine = !classifying && !sum && !r.missingPart && r.problemCount === 0
  // Teile der Unterzeile; umbrochen wird nur zwischen den Teilen
  const parts: ReactNode[] = [plural(r.itemCount, 'Position', 'Positionen')]
  if (r.photoCount > 1) parts.push(`aus ${r.photoCount} Fotos`)
  if (classifying)
    parts.push(
      <span className="up-busy">
        <Icon name="running" size={13} strokeWidth={2.6} />
        wird eingeordnet …
      </span>,
    )
  else if (fine && tags.length === 0) parts.push('Summe stimmt')
  return (
    <Link
      to={`/bons/${r.id}`}
      className={'up-row' + (r.counted && !r.fullyExcluded ? '' : ' up-row-off')}
      title={partly ? `Bon-Summe ${money.amount(total)}, davon ${money.amount(r.excludedCents)} ausgeschlossen` : undefined}
    >
      <Thumb url={thumb} />
      <span className="up-row-text">
        <span className="r-name">{shortMerchant(r.merchant)}</span>
        <span className="r-sub">
          {[...parts, ...tags].map((t, i, all) => (
            <Fragment key={i}>
              <span className="up-part">
                {t}
                {i < parts.length && i < all.length - 1 ? ' ·' : ''}
              </span>{' '}
            </Fragment>
          ))}
        </span>
      </span>
      <span className="r-amt">
        {money.num(partly ? total - r.excludedCents : total)} {money.unit}
        {r.date && <small>{dateShort(r.date)}</small>}
      </span>
    </Link>
  )
}

/** Was an einem Bon zu prüfen ist, kurz: „Datum fehlt“, „3 offen“, „doppelt?“ … */
function reviewReason(r: ReceiptSummary): string {
  if (r.reasons.includes('duplicate')) return 'doppelt?'
  if (r.reasons.includes('foreign_currency')) return 'nicht in Euro'
  return [dateIssue(r), r.openCount > 0 ? `${r.openCount} offen` : null].filter(Boolean).join(', ') || 'prüfen'
}

/** „Netto Marken-Discount“ → „Netto“: kurz genug für eine Zeile (wie in „Aus mehreren Fotos“). */
function shortMerchant(m: string | null): string {
  return m ? m.replace(/\s+Marken-Discount$/i, '') : 'Unbekannter Händler'
}

const PHOTO_STATE: Record<Photo['status'], { label: string; kind: StepState }> = {
  queued: { label: 'Wartet', kind: 'wait' },
  processing: { label: 'Wird gelesen …', kind: 'run' },
  classifying: { label: 'Wird eingeordnet …', kind: 'run' },
  done: { label: 'Gelesen, wird zugeordnet …', kind: 'ok' },
  error: { label: 'Nicht gelesen', kind: 'err' },
}

/** Ein Foto, das noch keinem Bon gehört: wartet, wird gelesen, Fehler (mit „Erneut versuchen“ und Löschen). */
function PhotoLine({ p, onAction }: { p: Photo; onAction: () => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  async function run(fn: () => Promise<unknown>) {
    setBusy(true)
    setErr(null)
    try {
      await fn()
      onAction()
    } catch (e) {
      setErr(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const st = PHOTO_STATE[p.status]
  const failed = p.status === 'error'
  return (
    <div className={'up-row q-photo' + (failed ? ' is-error' : '')} id={failed ? `foto-${p.id}` : undefined}>
      <button
        type="button"
        className="up-th up-th-btn"
        aria-label={`Foto ${p.id} in voller Größe öffnen`}
        onClick={(e) => openPhotoViewer([{ src: p.imageUrl, label: `Nr. ${p.id}` }], 0, e.currentTarget)}
      >
        <img src={p.previewUrl} alt="" loading="lazy" />
      </button>
      <span className="up-row-text">
        <span className="r-name">Foto {p.id}</span>
        <span className="r-sub">
          {failed ? (
            <>
              <SignalTag>Nicht gelesen</SignalTag> {p.error}
            </>
          ) : (
            <span className="q-step">
              {st.kind === 'run' && <Icon name="running" size={13} strokeWidth={2.6} />}
              {st.label}
            </span>
          )}
        </span>
        {err && (
          <span className="field-error">
            <Icon name="bang" size={12} strokeWidth={2.8} /> {err}
          </span>
        )}
        {failed && (
          <span className="q-actions">
            <button type="button" className="btn btn-small" disabled={busy} onClick={() => run(() => api.retryPhoto(p.id))}>
              Erneut versuchen
            </button>
            <button
              type="button"
              className="btn btn-small btn-quiet"
              disabled={busy}
              aria-label={`Foto ${p.id} löschen`}
              onClick={() => {
                if (confirm('Foto löschen?')) run(() => api.deletePhoto(p.id))
              }}
            >
              <Icon name="trash" size={18} strokeWidth={2} />
              Löschen
            </button>
          </span>
        )}
      </span>
      {!failed && <StepMark state={st.kind} />}
    </div>
  )
}

/** Zeilen der Warteschlange (Bons und noch nicht zugeordnete Fotos), neueste zuerst. */
export function EntryList({ entries, onAction, limit }: { entries: QueueEntry[]; onAction: () => void; limit?: number }) {
  const shown = limit ? entries.slice(0, limit) : entries
  const thumb = useReceiptThumbs(shown.flatMap((e) => (e.kind === 'receipt' ? [e.receipt] : [])))
  return (
    <ul className="list up-list">
      {shown.map((e) => (
        <li key={e.kind === 'receipt' ? 'r' + e.receipt.id : 'p' + e.photo.id}>
          {e.kind === 'receipt' ? (
            <ReceiptLine r={e.receipt} classifying={e.classifying} thumb={thumb(e.receipt.id)} />
          ) : (
            <PhotoLine p={e.photo} onAction={onAction} />
          )}
        </li>
      ))}
    </ul>
  )
}

// ---- Hinweise nach dem Hochladen --------------------------------------------------------------------

/** „3 Fotos hochgeladen · 56 MB → 9,6 MB übertragen“ (Haken), auf Wunsch mit Weg zur Warteschlange. */
export function TransferDone({ info, added, queueLink = false }: { info: TransferInfo | null | undefined; added: number; queueLink?: boolean }) {
  if (!info || info.count === 0 || typeof info.bytes !== 'number') return null
  const body = (
    <>
      <Mark tone="ok" />
      <span className="up-note-text">
        <b>{added > 0 ? `${plural(added, 'Foto', 'Fotos')} hochgeladen` : 'Nichts Neues hochgeladen'}</b>
        <span>{megabytes(info.bytes)} übertragen</span>
      </span>
    </>
  )
  if (queueLink)
    return (
      <Link className="up-note up-note-link" to="/queue" role="status">
        {body}
        <span className="up-note-go">
          Warteschlange
          <Icon name="chevRight" size={17} />
        </span>
      </Link>
    )
  return (
    <div className="up-note" role="status">
      {body}
    </div>
  )
}

/**
 * Übersprungene Dateien: Genau diese Datei war schon hochgeladen (Duplikate Stufe 1). Je Datei das schon
 * gespeicherte Foto und ein Link zum Bon, solange es noch nicht gelesen ist zur Warteschlange.
 */
export function SkippedSection({ skipped }: { skipped: UploadSkipped[] }) {
  if (skipped.length === 0) return null
  return (
    <section className="sec" aria-labelledby="skipped-title" role="status">
      <SectionHead id="skipped-title" title="Schon hochgeladen" count={skipped.length} />
      <ul className="list up-list">
        {skipped.map((s, i) => (
          <li key={i}>
            <Link className="up-row" to={s.receiptId != null ? `/bons/${s.receiptId}` : '/queue'}>
              <Thumb url={s.previewUrl} />
              <span className="up-row-text">
                <span className="r-name">{s.name}</span>
                <span className="r-sub">übersprungen – genau diese Datei liegt schon vor</span>
              </span>
              <span className="up-go">
                {s.receiptId != null ? 'Zum Bon' : 'In der Warteschlange'}
                <Icon name="chevRight" size={17} />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

// ---- Seite --------------------------------------------------------------------------------------------

function QueueInfo({ parallel }: { parallel: number }) {
  return (
    <>
      <p className="sh-p">
        <b>Bis zu {parallel} Fotos gleichzeitig</b> liest die App und ordnet die Positionen ein. Zugeordnet wird eins nach dem anderen.
      </p>
      <p className="sh-p">
        <b>Lange Bons</b> setzt sie aus mehreren Fotos selbst zusammen. Die Reihenfolge beim Hochladen ist egal – die App erkennt, welches
        Foto oben ist.
      </p>
      <p className="sh-p">Du kannst die Seite schließen – gelesen wird auf dem Server.</p>
      <p className="sh-p">Hier steht, was in den letzten 24 Stunden hochgeladen wurde, und alles, was noch nicht fertig ist.</p>
    </>
  )
}

export default function QueuePage() {
  // Vom Hochladen: Dateien, die schon hochgeladen waren, und wie viel übertragen wurde
  const fromUpload = useLocation().state as { skipped?: UploadSkipped[]; transfer?: TransferInfo } | null
  const skipped = fromUpload?.skipped ?? []
  const { data, error, refresh } = useQueue()

  if (!data) {
    return (
      <div className="view q-page">
        {error ? <ErrorBox onRetry={refresh}>{error}</ErrorBox> : <Loading />}
      </div>
    )
  }

  const c = queueCounts(data)
  const joinsText = queueJoinSummary(data.joins)
  const empty = data.entries.length === 0
  const info = { title: 'So läuft es', label: 'So läuft die Warteschlange', content: <QueueInfo parallel={data.parallel} /> }
  const firstError = data.entries.find((e) => e.kind === 'photo' && e.photo.status === 'error')
  const firstReview = c.review[0]

  const hero = empty ? (
    <Hero className="q-hero" ariaLabel="Warteschlange" top={<span className="hero-label">Warteschlange</span>} info={info}>
      <h1 className="up-t">Nichts in Arbeit</h1>
      <p className="hero-sent">Keine Uploads in den letzten 24 Stunden.</p>
      <div className="up-btns up-btns-one">
        <Link to="/" className="btn btn-primary btn-big">
          <Icon name="camera" size={20} />
          Bon fotografieren
        </Link>
      </div>
    </Hero>
  ) : (
    <Hero
      className="q-hero"
      ariaLabel="Stand der Warteschlange"
      top={
        <span className="hero-label q-label">
          {c.running ? <Icon name="running" size={16} strokeWidth={2.6} /> : <Icon name="check" size={16} strokeWidth={2.6} />}
          {c.running ? 'Läuft' : 'Fertig'}
        </span>
      }
      info={info}
    >
      <h1 className="visually-hidden">Warteschlange</h1>
      <p className="q-big" aria-live="polite">
        {data.photosDone}
        <small>{data.photosDone < data.photosTotal ? ` von ${plural(data.photosTotal, 'Foto', 'Fotos')}` : ` ${data.photosTotal === 1 ? 'Foto' : 'Fotos'}`} gelesen</small>
      </p>
      {data.photosDone < data.photosTotal && <QueueSteps total={data.photosTotal} done={data.photosDone} active={data.photosActive} label="Fotos gelesen" />}
      {c.running && (
        <p className="hero-sent">
          {joinDots([...runningParts(c), ...(data.photosActive > 1 ? [`${data.photosActive} gleichzeitig`] : [])])}
        </p>
      )}
      <p className={c.running ? 'q-sub' : 'hero-sent'}>
        {joinDots([
          <>
            {c.running ? 'Daraus bisher' : 'Daraus'} <b>{plural(c.receipts, 'Bon', 'Bons')}</b> erkannt
          </>,
          ...joinsText,
        ])}
      </p>
      <div className="q-hero-foot">
        <Link to="/" className="btn">
          <Icon name="camera" size={18} />
          Weitere Bons
        </Link>
      </div>
    </Hero>
  )

  return (
    <div className="view q-page">
      <div className="q-grid">
        <div className="q-side">
          {hero}
          <ErrorBox onRetry={refresh}>{error}</ErrorBox>
          {c.errors > 0 && firstError?.kind === 'photo' && (
            <SignalAction
              count={c.errors}
              title="Nicht gelesen"
              sub="Erneut versuchen oder löschen"
              onClick={() => {
                const row = document.getElementById(`foto-${firstError.photo.id}`)
                row?.scrollIntoView({ behavior: 'smooth', block: 'center' })
                row?.querySelector<HTMLButtonElement>('.q-actions .btn')?.focus({ preventScroll: true })
              }}
            />
          )}
          {firstReview && (
            <SignalAction
              to="/pruefen"
              count={c.review.length}
              title="Zu prüfen"
              sub={`${shortMerchant(firstReview.merchant)}: ${reviewReason(firstReview)}${c.review.length > 1 ? ` und ${plural(c.review.length - 1, 'weiterer Bon', 'weitere Bons')}` : ''}`}
            />
          )}
          <TransferDone info={fromUpload?.transfer} added={(fromUpload?.transfer?.count ?? 0) - skipped.length} />
          <SkippedSection skipped={skipped} />
          {data.healthFill && <HealthFillQueueEntry s={data.healthFill} />}
          <QueueJoins joins={data.joins} onChanged={refresh} />
        </div>
        <div className="q-main">
          {empty ? (
            <p className="q-all">
              <Link className="lnk" to={ALL_RECEIPTS}>
                Alle Bons ansehen
                <Icon name="chevRight" size={17} />
              </Link>
            </p>
          ) : (
            <section className="sec q-list" aria-labelledby="q-list-title">
              <SectionHead id="q-list-title" title="Heute" count={data.entries.length} link={{ to: ALL_RECEIPTS, label: 'Alle Bons' }} />
              <EntryList entries={data.entries} onAction={refresh} />
            </section>
          )}
        </div>
      </div>
    </div>
  )
}
