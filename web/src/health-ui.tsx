// Gesundheit (PLAN.md Abschnitt 15): Namen, Grautöne ohne Farbe, Auswahl an einer Zeile und der Knopf zum
// Nachtragen. Bunt bleiben nur Kategorien: Bevorzugt = in Tinte gefüllt, Nicht bevorzugt = mittleres Grau
// (`--hl-not`), Ignoriert = leerer Rahmen, noch nicht eingestuft = schraffiert mit „?“ (nur als Feld),
// offen (das Modell war unsicher) = gestrichelt mit „?“ und dem Vorschlag.
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import type { Health, HealthFillJob, HealthFillReceipt, HealthFillSummary, HealthMissing, HealthState } from '../../shared/types.ts'
import { api, errorText } from './api.ts'
import { usd } from './api-cost.tsx'
import { dateLong, pad2, plural } from './format.ts'
import { ErrorBox, Icon, Mark, StepMark, SuggestButton, UnsureTag, confidenceText, type StepState } from './ui.tsx'

export const HEALTH_LABEL: Record<Health, string> = {
  preferred: 'Bevorzugt',
  not_preferred: 'Nicht bevorzugt',
  ignored: 'Ignoriert',
}
export const HEALTH_OPEN_LABEL = 'Noch nicht eingestuft'
/** Offen: Das Modell war unsicher, ein Mensch sortiert ein (Prüfliste). */
export const HEALTH_UNCERTAIN_LABEL = 'Offen – bitte prüfen'
export const HEALTHS: Health[] = ['preferred', 'not_preferred', 'ignored']

/** Prüfliste mit Filter „Gesundheit offen“. */
export const REVIEW_HEALTH_LINK = '/pruefen?offen=gesundheit'

export function healthLabel(h: Health | null): string {
  return h ? HEALTH_LABEL[h] : HEALTH_OPEN_LABEL
}

/** CSS-Klasse der Einstufung (Fläche, Balken, Feld); offen = gestrichelter Rahmen. */
export function healthFill(h: HealthState): string {
  return h === 'preferred' ? 'hl-preferred' : h === 'not_preferred' ? 'hl-not' : h === 'ignored' ? 'hl-ignored' : h === 'uncertain' ? 'hl-uncertain' : 'hl-open'
}

/** Kleines Feld der Einstufung (nur neben Text). */
export function HealthSwatch({ health, size = 12 }: { health: HealthState; size?: number }) {
  return <span aria-hidden="true" className={'hl-swatch ' + healthFill(health)} style={{ width: size, height: size }} />
}

/** Offene Gesundheit als Kennzeichen: gestrichelt mit „?“, Muster und Name des Vorschlags. */
export function HealthUnsureTag({ suggested, confidence, size }: { suggested: Health; confidence: number | null; size?: 'sm' | 'md' }) {
  const conf = confidenceText(confidence)
  return (
    <UnsureTag
      size={size}
      swatch={<HealthSwatch health={suggested} size={size === 'md' ? 12 : 10} />}
      title={`Das Modell war unsicher${conf ? ` (${conf})` : ''}; bitte in „Prüfen“ einsortieren.`}
    >
      {HEALTH_LABEL[suggested]}
    </UnsureTag>
  )
}

/** Vorschlag der Gesundheit mit einem Tipp übernehmen (Bon-Zeile, Positions-Detail). */
export function HealthSuggestButton({
  suggested,
  confidence,
  name,
  disabled,
  onAccept,
}: {
  suggested: Health
  confidence: number | null
  name: string
  disabled?: boolean
  onAccept: () => void
}) {
  return (
    <SuggestButton
      swatch={<HealthSwatch health={suggested} size={11} />}
      label={HEALTH_LABEL[suggested]}
      confidence={confidence}
      disabled={disabled}
      ariaLabel={`Vorschlag „${HEALTH_LABEL[suggested]}“ für ${name} übernehmen`}
      onAccept={onAccept}
    />
  )
}

/** Einstufung als Kennzeichen: Muster und Name; offen mit Vorschlag gestrichelt (`HealthUnsureTag`). */
export function HealthTag({ health, suggested = null, confidence = null }: { health: Health | null; suggested?: Health | null; confidence?: number | null }) {
  if (health === null && suggested) return <HealthUnsureTag suggested={suggested} confidence={confidence} />
  return (
    <span className="hl-tag">
      <HealthSwatch health={health} size={11} />
      {health === null && <Icon name="question" size={11} strokeWidth={2.8} />}
      {healthLabel(health)}
    </span>
  )
}

/**
 * Einstufung ändern an einer Zeile (Bon-Detail, „am meisten nicht bevorzugt“): sichtbarer Chip mit Muster,
 * darüber ein unsichtbares natives <select> (16 px, kein Zoom in iOS Safari) wie bei der Kategorie.
 */
export function HealthSelect({
  value,
  onChange,
  label,
  disabled,
  uncertain,
}: {
  value: Health | null
  onChange: (h: Health) => void
  label: string
  disabled?: boolean
  /** offen, das Modell war unsicher (der Vorschlag steht daneben): „Gesundheit offen“ mit „?“ */
  uncertain?: boolean
}) {
  const openLabel = uncertain ? 'Gesundheit offen' : HEALTH_OPEN_LABEL
  return (
    <span className={'hl-pick' + (value === null ? ' hl-pick-open' : '')}>
      <span className="hl-pick-face" aria-hidden="true">
        {value === null && uncertain ? <Icon name="question" size={12} strokeWidth={2.8} /> : <HealthSwatch health={value} size={11} />}
        <span className="hl-pick-name">{value === null ? openLabel : healthLabel(value)}</span>
        <Icon name="chevDown" size={14} strokeWidth={2.6} />
      </span>
      <select
        className="hl-pick-select"
        aria-label={label}
        value={value ?? ''}
        disabled={disabled}
        onChange={(e) => e.target.value && onChange(e.target.value as Health)}
      >
        {value === null && (
          <option value="" disabled>
            {openLabel}
          </option>
        )}
        {HEALTHS.map((h) => (
          <option key={h} value={h}>
            {HEALTH_LABEL[h]}
          </option>
        ))}
      </select>
    </span>
  )
}

/** Ausgeblendeter fertiger Auftrag (Startzeit), je Gerät; jeder Zugriff in try/catch (privates Fenster, Safari). */
const HIDDEN_KEY = 'hb-health-fill-hidden'
function readHidden(): string | null {
  try {
    return localStorage.getItem(HIDDEN_KEY)
  } catch {
    return null
  }
}

/**
 * Zustand des Nachtragens (`GET /health/fill`): einmal beim Öffnen, danach jede Sekunde, solange der Auftrag
 * läuft. Wer die Seite verlässt und zurückkommt, sieht ihn so wieder. Endet ein Auftrag, den diese Seite laufen
 * gesehen hat, kommt `onFinished` (die Seite lädt ihre Zahlen neu).
 */
export function useHealthFill(onFinished: () => void) {
  const [job, setJob] = useState<HealthFillJob | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [hidden, setHidden] = useState(readHidden)
  const [tick, setTick] = useState(0)
  const seenRunning = useRef(false)
  const finished = useRef(onFinished)
  finished.current = onFinished

  useEffect(() => {
    let alive = true
    let timer = 0
    async function poll() {
      try {
        const { job } = await api.healthFill()
        if (!alive) return
        setJob(job)
        setError(null)
        const running = job?.running ?? false
        if (seenRunning.current && !running) finished.current()
        seenRunning.current = running
        if (running) timer = window.setTimeout(poll, 1000)
      } catch (e) {
        if (!alive) return
        setError(errorText(e))
        // Gesperrtes Handy, kurz kein Netz: weiter nachfragen, solange der Auftrag lief.
        if (seenRunning.current) timer = window.setTimeout(poll, 3000)
      }
    }
    poll()
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [tick])

  async function start() {
    setStarting(true)
    setError(null)
    try {
      const { job } = await api.startHealthFill()
      setJob(job)
      seenRunning.current = job?.running ?? false
      if (job && !job.running) finished.current()
      else setTick((t) => t + 1)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setStarting(false)
    }
  }

  function hide() {
    if (!job) return
    try {
      localStorage.setItem(HIDDEN_KEY, job.startedAt)
    } catch {
      // ohne Speicher bleibt er nur bis zum Neuladen ausgeblendet
    }
    setHidden(job.startedAt)
  }

  return { job: job && (job.running || job.startedAt !== hidden) ? job : null, error, starting, start, hide }
}

/** „14:05“ in Ortszeit des Browsers */
function clock(iso: string): string {
  const d = new Date(iso)
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** „45 s“, „3 min 20 s“ */
function duration(fromIso: string, toIso: string): string {
  const s = Math.max(0, Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 1000))
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`
}

const FILL_STEP: Record<HealthFillReceipt['state'], StepState> = { waiting: 'wait', running: 'run', done: 'ok', failed: 'err' }

/** Was bei einem Bon herauskam: „18 Artikel · 2 offen · 0,0004 $“, bei Fehler die Meldung. */
function fillResultText(r: HealthFillReceipt): string {
  if (r.state === 'waiting') return 'wartet'
  if (r.state === 'running') return `${plural(r.items, 'Artikel', 'Artikel')} · wird eingestuft …`
  if (r.state === 'failed') return r.error ?? 'Fehler'
  if (r.items === 0) return 'nichts mehr offen'
  const parts = [r.rated === r.items ? plural(r.rated, 'Artikel', 'Artikel') : `${r.rated} von ${r.items} Artikeln`]
  if (r.uncertain > 0) parts.push(`${r.uncertain} offen`)
  parts.push(r.costMicroUsd === null ? 'Preis unbekannt' : usd(r.costMicroUsd))
  return parts.join(' · ')
}

/** Fortschritt mit Balken und Kosten, am Ende die Zusammenfassung, darunter eine Zeile je Bon. */
function HealthFillProgress({ job, onHide }: { job: HealthFillJob; onHide: () => void }) {
  const pct = job.total > 0 ? Math.round((job.finished / job.total) * 100) : 100
  const cost = usd(job.costMicroUsd) + (job.costIncomplete ? ' + Preis unbekannt' : '')
  return (
    <div className="hl-fill-job">
      <div className="hl-fill-head">
        <span className="hl-fill-count">
          <span className="hl-fill-num">{job.finished}</span>
          <span>von {plural(job.total, 'Bon', 'Bons')}</span>
        </span>
        <span className="hl-fill-cost">
          <span>{job.running ? 'Kosten bisher' : 'Kosten'}</span>
          <b>{cost}</b>
        </span>
      </div>
      <div
        className="hl-fill-bar"
        role="progressbar"
        aria-label="Fortschritt beim Nachtragen"
        aria-valuemin={0}
        aria-valuemax={job.total}
        aria-valuenow={job.finished}
      >
        <div style={{ width: `${pct}%` }} />
      </div>
      <p className="hl-fill-sub">
        {job.running || !job.finishedAt
          ? `Läuft seit ${clock(job.startedAt)} · drei Bons gleichzeitig · du kannst die Seite verlassen`
          : `Fertig um ${clock(job.finishedAt)} · Dauer ${duration(job.startedAt, job.finishedAt)}`}
      </p>
      <div role="status" aria-live="polite">
        {!job.running && (
          <div className="hl-fill-done">
            <Mark tone={job.failed > 0 ? 'hint' : 'ok'} />
            <div className="hl-fill-done-text">
              <p>
                <b>
                  {plural(job.rated, 'Artikel', 'Artikel')} aus {plural(job.finished - job.failed, 'Bon', 'Bons')} eingestuft.
                </b>
                {job.uncertain > 0 &&
                  ` Bei ${job.uncertain} war das Modell unsicher – ${job.uncertain === 1 ? 'er liegt' : 'sie liegen'} mit Vorschlag in „Prüfen“.`}
                {job.failed > 0 && ` Bei ${plural(job.failed, 'Bon', 'Bons')} hat das Modell nicht geantwortet.`}
              </p>
              <div className="hl-fill-actions">
                {job.uncertain > 0 && (
                  <Link to={REVIEW_HEALTH_LINK} className="btn btn-small">
                    {job.uncertain} offene Artikel prüfen
                    <Icon name="forward" size={16} strokeWidth={2.4} />
                  </Link>
                )}
                <button type="button" className="link-button" onClick={onHide}>
                  Ausblenden
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
      <ol className="hl-fill-list" aria-label="Bons beim Nachtragen">
        {job.receipts.map((r) => (
          <li key={r.receiptId} className={'hl-fill-row is-' + r.state}>
            <StepMark state={FILL_STEP[r.state]} />
            <span className="hl-fill-name">{r.merchant ?? 'Unbekannter Händler'}</span>
            <span className="hl-fill-date num">{dateLong(r.date)}</span>
            <span className="hl-fill-result">{fillResultText(r)}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}

/**
 * „Gesundheit und Produktart nachtragen (N Bons)“ für Bons von vor der Einstufung: ein Modellaufruf je Bon im
 * Hintergrund, Kategorien bleiben. Vorher die geschätzten Kosten, während und nach dem Lauf eine Liste je Bon
 * (wartet, läuft, fertig, Fehler) mit Fortschritt und Kosten bisher.
 */
export function HealthFillCard({ missing, onFilled }: { missing: HealthMissing; onFilled: () => void }) {
  const fill = useHealthFill(onFilled)
  const job = fill.job
  if (!job && missing.receipts === 0) return null
  const canStart = !job?.running && missing.receipts > 0

  const cost =
    missing.estimateMicroUsd === null ? 'Kosten: ein Modellaufruf je Bon, wenige Hundertstel Cent.' : `Geschätzt ${usd(missing.estimateMicroUsd)} (ein Modellaufruf je Bon).`
  return (
    <section className="hl-fill" aria-labelledby="hl-fill-title">
      <h2 id="hl-fill-title" className="section-title">
        Gesundheit und Produktart nachtragen
      </h2>
      {job && <HealthFillProgress job={job} onHide={fill.hide} />}
      {canStart && (
        <>
          {job ? (
            <p className="muted small">
              Noch offen: Bei {plural(missing.items, 'Position', 'Positionen')} aus {plural(missing.receipts, 'Bon', 'Bons')} fehlt die Gesundheit
              oder die Produktart. {cost}
            </p>
          ) : (
            <p className="muted small">
              Bei {plural(missing.items, 'Position', 'Positionen')} aus {plural(missing.receipts, 'Bon', 'Bons')} fehlt die Gesundheit oder die
              Produktart – sie stammen von vor der Einstufung oder wurden von Hand angelegt. Das Modell trägt beides nach; Kategorien und deine
              eigenen Einstufungen bleiben, wie sie sind. Wo es unsicher ist, bleibt die Gesundheit offen und kommt mit Vorschlag in „Prüfen“. {cost}
            </p>
          )}
          <button type="button" className="btn btn-primary" disabled={fill.starting} onClick={fill.start}>
            <Icon name={fill.starting ? 'running' : 'review'} size={18} strokeWidth={2.2} />
            {fill.starting
              ? 'Wird gestartet …'
              : `${job ? 'Noch einmal nachtragen' : 'Gesundheit und Produktart nachtragen'} (${plural(missing.receipts, 'Bon', 'Bons')})`}
          </button>
        </>
      )}
      <ErrorBox>{fill.error}</ErrorBox>
    </section>
  )
}

/**
 * Karte in der Warteschlange (Bereich Hochladen): „Gesundheit nachtragen“ mit Zeichen (drehender Bogen, Haken
 * oder „!“), „3 von 7“, Unterzeile und Balken; Link auf die Seite „Gesundheit“. Klassen `.qf*` in hochladen.css.
 */
export function HealthFillQueueEntry({ s }: { s: HealthFillSummary }) {
  const state: StepState = s.running ? 'run' : s.failed > 0 ? 'err' : 'ok'
  // Teile der Unterzeile; „N Bons mit Fehler“ braucht dich (Amber mit „!“ wie SignalTag)
  const parts: { text: string; signal?: boolean }[] = s.running
    ? [{ text: `läuft seit ${clock(s.startedAt)}` }, { text: `${usd(s.costMicroUsd)} bisher` }]
    : [
        { text: `fertig · ${plural(s.rated, 'Artikel', 'Artikel')}` },
        ...(s.uncertain > 0 ? [{ text: `${s.uncertain} offen` }] : []),
        { text: usd(s.costMicroUsd) },
        ...(s.failed > 0 ? [{ text: `${plural(s.failed, 'Bon', 'Bons')} mit Fehler`, signal: true }] : []),
      ]
  const pct = s.total > 0 ? Math.round((s.finished / s.total) * 100) : 100
  return (
    <Link to="/gesundheit" className="qf">
      <StepMark state={state} />
      <span className="qf-text">
        <span className="qf-head">
          <span className="qf-title">Gesundheit nachtragen</span>
          <span className="qf-count">
            {s.finished}
            <small> von {s.total}</small>
          </span>
        </span>
        <span className="qf-sub">
          {parts.map((p, i) => (
            <span key={i}>
              {i > 0 && ' · '}
              {p.signal ? (
                <span className="sigtag">
                  <i className="bang" aria-hidden="true">
                    !
                  </i>
                  {p.text}
                </span>
              ) : (
                p.text
              )}
            </span>
          ))}
        </span>
        <span className="qf-bar" aria-hidden="true">
          <i style={{ width: `${pct}%` }} />
        </span>
      </span>
      <Icon name="chevRight" size={18} strokeWidth={2.4} />
    </Link>
  )
}

/**
 * Anteile „Bevorzugt“ und „Nicht bevorzugt“ in ganzen Prozent, zusammen genau 100 (größter Rest);
 * null, wenn nichts eingestuft ist. „Ignoriert“ und noch nicht Eingestuftes zählen nicht mit.
 */
export function healthPercents(preferredCents: number, notPreferredCents: number): { preferred: number; notPreferred: number } | null {
  const base = preferredCents + notPreferredCents
  if (base <= 0) return null
  const p = (preferredCents / base) * 100
  const preferred = Math.round(p)
  return { preferred, notPreferred: 100 - preferred }
}

/** Balken aus Bevorzugt (Tinte) und Nicht bevorzugt (Grau), Breite nach Betrag. */
export function HealthBar({ preferred, notPreferred, size = 'lg' }: { preferred: number; notPreferred: number; size?: 'lg' | 'sm' }) {
  return (
    <div className={'hl-bar' + (size === 'sm' ? ' hl-bar-sm' : '')} aria-hidden="true">
      {preferred > 0 && <span className={healthFill('preferred')} style={{ flexGrow: preferred }} />}
      {notPreferred > 0 && <span className={healthFill('not_preferred')} style={{ flexGrow: notPreferred }} />}
    </div>
  )
}

