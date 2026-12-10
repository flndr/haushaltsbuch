// Datum, Duplikat und Fremdwährung eines Bons (PLAN.md Abschnitte 4–7): Kennzeichen für Listen,
// Hinweise mit Knöpfen (Bon-Detail im Sheet „Zu klären“ und Prüfliste) und die Angaben unter „Details“.
// Status ohne Farbe (docs/DESIGN.md): unsicher = gestrichelt mit „?“, braucht dich = Amber mit „!“.
import { createContext, useContext, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import type { DateSource, DuplicateInfo, ReceiptChecks, ReceiptPatch, ReceiptReason, ReceiptSummary } from '../../shared/types.ts'
import { centsToInput, dateLong, dateShort, eur, eurNum, eurSigned, parseCents } from './format.ts'
import { openPhotoViewer, type ViewerPhoto } from './photo-viewer.tsx'
import { Badge, Icon, Mark } from './ui.tsx'

// ---- Beträge in der Belegwährung ------------------------------------------------------------------

/** Formatierung von Beträgen: Euro oder – solange nicht umgerechnet – die Belegwährung. */
export interface Money {
  /** "Kč"-Bons: "6.343,00 CZK"; sonst "6,34 €" */
  amount: (cents: number) => string
  /** mit echtem Minus */
  signed: (cents: number) => string
  /** ohne Währung, für große Zahlen */
  num: (cents: number) => string
  /** "€" oder der ISO-Code */
  unit: string
  /** true = Euro */
  euro: boolean
}

export const EURO: Money = { amount: eur, signed: eurSigned, num: eurNum, unit: '€', euro: true }

export function moneyIn(currency: string | null): Money {
  if (!currency || currency === 'EUR') return EURO
  return {
    amount: (c) => `${eurNum(c)} ${currency}`,
    signed: (c) => `${eurNum(c)} ${currency}`,
    num: eurNum,
    unit: currency,
    euro: false,
  }
}

/** Währung, in der die Beträge eines Bons gerade stehen (Belegwährung bis zur Umrechnung). */
export function moneyOf(r: Pick<ReceiptSummary, 'reasons' | 'currency'>): Money {
  return r.reasons.includes('foreign_currency') ? moneyIn(r.currency) : EURO
}

export const MoneyContext = createContext<Money>(EURO)
export const useMoney = () => useContext(MoneyContext)

// ---- Kennzeichen in Listen ------------------------------------------------------------------------

export const DATE_SOURCE_LABEL: Record<DateSource, string> = {
  printed: 'vom Bon',
  user: 'von dir bestätigt',
  photo: 'geschätzt aus dem Aufnahmedatum des Fotos',
  file: 'geschätzt aus dem Dateidatum',
  upload: 'geschätzt aus dem Tag des Hochladens',
}

const ESTIMATED = new Set<DateSource | null>(['photo', 'file', 'upload'])

export function isEstimated(r: Pick<ReceiptSummary, 'dateSource'>): boolean {
  return ESTIMATED.has(r.dateSource)
}

/** „geschätzt“, „Datum?“, „doppelt?“, „nicht in Euro“ – je als Abzeichen mit Zeichen und Text. */
export function ReceiptFlags({ r }: { r: ReceiptSummary }) {
  return (
    <>
      {isEstimated(r) ? (
        <Badge tone="uncertain" title="Kein sicheres Datum auf dem Bon – bitte unter „Prüfen“ bestätigen">
          geschätzt
        </Badge>
      ) : (
        r.dateIssue && (
          <Badge tone="uncertain" title="Datum auf dem Bon unsicher – bitte unter „Prüfen“ bestätigen">
            Datum?
          </Badge>
        )
      )}
      {r.reasons.includes('duplicate') && (
        <Badge tone="hint" title="Möglicherweise doppelt – zählt nicht mit">
          doppelt?
        </Badge>
      )}
      {r.reasons.includes('foreign_currency') && (
        <Badge tone="hint" title={`Beträge in ${r.currency} – zählt erst mit dem Euro-Betrag`}>
          nicht in Euro
        </Badge>
      )}
    </>
  )
}

// ---- Hinweise mit Knöpfen ------------------------------------------------------------------------

export type Checked = ReceiptSummary & ReceiptChecks

/** Gründe, die sich mit diesen Hinweisen lösen lassen (Prüfliste). */
export const ISSUE_REASONS: ReceiptReason[] = ['duplicate', 'foreign_currency', 'date_missing', 'date_uncertain', 'date_implausible']

export function hasIssues(r: ReceiptSummary): boolean {
  return r.reasons.some((x) => ISSUE_REASONS.includes(x))
}

/** Warum das gedruckte Datum unsicher ist, in Worten. */
function dateDoubt(text: string): string {
  if (/(^|[^\d?])\?\d[./-]/.test(text)) return 'erste Ziffer nicht lesbar'
  if (text.includes('?')) return text.split('?').length === 2 ? 'eine Ziffer nicht lesbar' : 'Ziffern nicht lesbar'
  if (/(^|[^\d])\d[./-]\d{2}[./-]/.test(text)) return 'erste Ziffer evtl. abgeschnitten'
  return 'unsicher gelesen'
}

const SOURCE_SHORT: Record<'photo' | 'file' | 'upload', string> = {
  photo: 'Aufnahmedatum des Fotos',
  file: 'Dateidatum',
  upload: 'Tag des Hochladens',
}

function candidateLabel(day: string, reference: string | null): string {
  return reference && day.slice(0, 4) === reference.slice(0, 4) ? dateShort(day) : dateLong(day)
}

export function DateIssue({ r, busy, onPatch, idBase }: { r: Checked; busy: boolean; onPatch: (p: ReceiptPatch) => void; idBase: string }) {
  const [other, setOther] = useState(false)
  const [value, setValue] = useState(r.date ?? '')
  if (!r.dateIssue) return null
  const titleId = `${idBase}-date`
  const captured = r.capturedOn && r.capturedSource ? `${dateLong(r.capturedOn)} (${SOURCE_SHORT[r.capturedSource]})` : null

  let title: string
  let text: ReactNode
  if (r.dateIssue === 'missing') {
    title = 'Kein Datum auf dem Bon'
    text = (
      <>
        Gezählt am <strong>{dateLong(r.date)}</strong> – {r.dateSource && DATE_SOURCE_LABEL[r.dateSource]}.
      </>
    )
  } else if (r.dateIssue === 'uncertain') {
    title = 'Datum unsicher'
    text = (
      <>
        Auf dem Bon: <strong className="num">{r.dateText ?? dateLong(r.date)}</strong>
        {r.dateText && ` – ${dateDoubt(r.dateText)}`}. Gezählt am <strong>{dateLong(r.date)}</strong>.
      </>
    )
  } else {
    const after = r.capturedOn !== null && r.dateCandidates.length > 0 && r.dateCandidates[0]! > r.capturedOn
    title = 'Datum unplausibel'
    text = (
      <>
        Auf dem Bon: <strong className="num">{r.dateText ?? '–'}</strong> –{' '}
        {after ? 'liegt nach der Aufnahme' : 'mehr als 400 Tage vor der Aufnahme'}
        {captured && ` (${captured})`}. Gezählt am <strong>{dateLong(r.date)}</strong>.
      </>
    )
  }
  const candidates = r.dateCandidates.length > 1 || r.dateIssue === 'implausible' ? r.dateCandidates : []

  function submit(e: FormEvent) {
    e.preventDefault()
    if (value) onPatch({ date: value })
  }

  return (
    <section className={'issue ' + (r.dateIssue === 'implausible' ? 'issue-hint' : 'issue-uncertain')} aria-labelledby={titleId}>
      <h3 id={titleId} className="issue-title">
        <Mark tone={r.dateIssue === 'implausible' ? 'hint' : 'uncertain'} />
        {title}
      </h3>
      <p className="issue-text">{text}</p>
      {candidates.length > 0 && (
        <div className="issue-choices" role="group" aria-label="Datum wählen">
          {candidates.map((d) => (
            <button
              key={d}
              type="button"
              className="chip issue-choice num"
              aria-pressed={d === r.date}
              disabled={busy}
              aria-label={`Datum ${dateLong(d)} übernehmen`}
              onClick={() => onPatch({ date: d })}
            >
              {candidateLabel(d, r.capturedOn ?? r.date)}
            </button>
          ))}
        </div>
      )}
      <div className="issue-actions">
        <button type="button" className="btn btn-primary" disabled={busy || !r.date} onClick={() => onPatch({ date: r.date })}>
          <Icon name="ok" size={14} strokeWidth={2.8} />
          Stimmt so
        </button>
        <button type="button" className="btn" aria-expanded={other} onClick={() => setOther((o) => !o)}>
          Anderes Datum
        </button>
      </div>
      {other && (
        <form className="issue-form" onSubmit={submit}>
          <label className="field">
            <span className="field-label">Datum des Einkaufs</span>
            <input className="input" type="date" value={value} required onChange={(e) => setValue(e.target.value)} />
          </label>
          <button type="submit" className="btn" disabled={busy || !value}>
            Übernehmen
          </button>
        </form>
      )}
    </section>
  )
}

/** Beide Fotos nebeneinander (oben angeschnitten, Tippen öffnet den Betrachter mit beiden), damit die Entscheidung leicht fällt. */
function DuplicatePhotos({ d, manual = false }: { d: DuplicateInfo; manual?: boolean }) {
  if (!d.ownPhotoUrl && !d.photoUrl) return null
  const both: ViewerPhoto[] = []
  if (d.ownPhotoUrl) both.push({ src: d.ownPhotoUrl, label: 'Dieser Bon' })
  if (d.photoUrl) both.push({ src: d.photoUrl, label: 'Anderer Bon' })
  const frame = (url: string | null, label: string) => (
    <figure className="dup-photo">
      {url ? (
        <button
          type="button"
          className="photo-frame"
          aria-label={`Foto „${label}“ in voller Größe öffnen`}
          onClick={(e) => openPhotoViewer(both, both.findIndex((b) => b.label === label), e.currentTarget)}
        >
          <img src={url} alt="" loading="lazy" />
          <span className="photo-tag" aria-hidden="true">
            {label}
          </span>
          <span className="photo-expand" aria-hidden="true">
            <Icon name="expand" size={20} strokeWidth={2.4} />
          </span>
        </button>
      ) : (
        <div className="photo-frame dup-photo-none">{manual && label === 'Dieser Bon' ? 'Dein Eintrag: von Hand, ohne Foto' : `${label}: kein Foto`}</div>
      )}
    </figure>
  )
  return (
    <div className="dup-compare">
      {frame(d.ownPhotoUrl, 'Dieser Bon')}
      {frame(d.photoUrl, 'Anderer Bon')}
    </div>
  )
}

export function DuplicateIssue({ r, busy, onPatch, onDelete, idBase }: IssueProps & { idBase: string }) {
  const d = r.duplicate
  if (!r.reasons.includes('duplicate') || !d) return null
  const titleId = `${idBase}-dup`
  // Eintrag von Hand, den es auch als fotografierten Bon gibt (PLAN.md Abschnitt 27)
  const manual = r.origin === 'manual'
  return (
    <section className="issue issue-hint" aria-labelledby={titleId}>
      <h3 id={titleId} className="issue-title">
        <Mark tone="hint" />
        {d.match === 'sure' ? 'Doppelt' : 'Möglicherweise doppelt'}
      </h3>
      <p className="issue-text">
        {manual ? 'Diesen Einkauf gibt es vielleicht schon als Bon: ' : d.match === 'sure' ? 'Derselbe Bon wie ' : 'Sieht aus wie '}
        <Link to={`/bons/${d.receiptId}`} className="issue-link">
          {[d.merchant ?? 'Unbekannter Händler', d.date ? dateLong(d.date) : null, eur(d.totalCents)].filter(Boolean).join(' · ')}
        </Link>
        . {manual ? 'Dein Eintrag von Hand' : 'Dieser Bon'} zählt nicht mit, bis du entscheidest.
      </p>
      <DuplicatePhotos d={d} manual={manual} />
      <div className="issue-actions">
        <button type="button" className="btn" disabled={busy} onClick={onDelete}>
          <Icon name="trash" size={18} strokeWidth={2} />
          {manual ? 'Doppelt – meinen Eintrag löschen' : 'Doppelt – diesen Bon löschen'}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => onPatch({ notDuplicate: true })}>
          <Icon name="ok" size={14} strokeWidth={2.8} />
          Kein Duplikat – mitzählen
        </button>
      </div>
    </section>
  )
}

/** Eingabe des abgebuchten Euro-Betrags (Hinweis und weitere Angaben). */
export function EuroForm({
  r,
  busy,
  onPatch,
  idBase,
  submitLabel = 'Umrechnen',
}: {
  r: Checked
  busy: boolean
  onPatch: (p: ReceiptPatch) => void
  idBase: string
  submitLabel?: string
}) {
  const [value, setValue] = useState(centsToInput(r.euroCents))
  const [invalid, setInvalid] = useState(false)
  function submit(e: FormEvent) {
    e.preventDefault()
    const cents = parseCents(value)
    if (cents == null || cents <= 0) return setInvalid(true)
    setInvalid(false)
    onPatch({ euroCents: cents })
  }
  return (
    <form className="issue-form" onSubmit={submit}>
      <label className="field" htmlFor={`${idBase}-euro`}>
        <span className="field-label">Abgebucht (€)</span>
        <input
          id={`${idBase}-euro`}
          className="input input-num"
          inputMode="decimal"
          placeholder="0,00"
          aria-invalid={invalid || undefined}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        {invalid && (
          <span className="field-error">
            <Icon name="bang" size={12} strokeWidth={2.8} /> Betrag wie 63,52 eingeben
          </span>
        )}
      </label>
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {submitLabel}
      </button>
    </form>
  )
}

export function CurrencyIssue({ r, busy, onPatch, idBase }: IssueProps & { idBase: string }) {
  if (!r.reasons.includes('foreign_currency')) return null
  const titleId = `${idBase}-cur`
  const money = moneyIn(r.currency)
  return (
    <section className="issue issue-hint" aria-labelledby={titleId}>
      <h3 id={titleId} className="issue-title">
        <Mark tone="hint" />
        Nicht in Euro
      </h3>
      <p className="issue-text">
        Beträge in {r.currency} – bitte den abgebuchten Euro-Betrag eintragen
        {r.printedTotalCents != null && (
          <>
            {' '}
            (Summe laut Bon <strong className="num">{money.amount(r.printedTotalCents)}</strong>)
          </>
        )}
        . Die App rechnet alle Zeilen anteilig um; bis dahin zählt der Bon nicht mit.
      </p>
      <EuroForm r={r} busy={busy} onPatch={onPatch} idBase={idBase} />
    </section>
  )
}

export interface IssueProps {
  r: Checked
  busy: boolean
  onPatch: (p: ReceiptPatch) => void
  /** „Doppelt – diesen Bon löschen“ (fragt selbst nach) */
  onDelete: () => void
}

/** Alle Hinweise zu Duplikat, Währung und Datum eines Bons, mit Knöpfen zum Lösen. */
export function ReceiptIssues({ r, busy, onPatch, onDelete }: IssueProps) {
  if (!hasIssues(r)) return null
  const idBase = `issue-${r.id}`
  return (
    <div className="issues">
      <DuplicateIssue r={r} busy={busy} onPatch={onPatch} onDelete={onDelete} idBase={idBase} />
      <CurrencyIssue r={r} busy={busy} onPatch={onPatch} onDelete={onDelete} idBase={idBase} />
      {/* key: nach dem Speichern steht das neue Datum im Feld */}
      <DateIssue key={`${r.date}|${r.dateIssue}`} r={r} busy={busy} onPatch={onPatch} idBase={idBase} />
    </div>
  )
}

// ---- Angaben im Bon-Detail („Details“) und Status in Listen -----------------------------------------

/** Angaben unter „Details“ als Zeilen für `InfoList` (Bezeichnung, Wert). */
export function receiptFactItems(r: Checked & { time: string | null; receiptNumber: string | null; tseNumber: string | null }): [ReactNode, ReactNode][] {
  const converted = r.euroCents != null && r.currency && r.currency !== 'EUR'
  const rate = converted && r.originalTotalCents ? r.originalTotalCents / r.euroCents! : null
  // Von Hand eingetragen (PLAN.md Abschnitt 27): Es gibt nichts Gedrucktes – nur das Datum und ob es den Einkauf
  // auch als fotografierten Bon gibt.
  if (r.origin === 'manual') {
    return [
      [
        'Datum',
        <>
          <span className="num">{dateLong(r.date)}</span>
          <span className="facts-sub">von dir eingetragen</span>
        </>,
      ],
      [
        'Duplikat',
        r.duplicate ? (
          <>
            gibt es vielleicht schon als Bon –{' '}
            <Link to={`/bons/${r.duplicate.receiptId}`} className="issue-link">
              Bon öffnen
            </Link>
          </>
        ) : (
          'keins erkannt'
        ),
      ],
    ]
  }
  const items: [ReactNode, ReactNode][] = [
    [
      'Datum',
      <>
        <span className="num">{dateLong(r.date)}</span>
        {r.dateSource && (
          <span className="facts-sub">
            {DATE_SOURCE_LABEL[r.dateSource]}
            {r.dateIssue === 'uncertain' && ', unsicher'}
            {r.dateIssue === 'implausible' && ' (gedrucktes Datum unplausibel)'}
          </span>
        )}
      </>,
    ],
    ['Wie gedruckt', <span className="num">{r.dateText ?? 'nicht gedruckt oder nicht gelesen'}</span>],
  ]
  if (r.capturedOn && r.capturedSource) {
    items.push([
      'Aufgenommen',
      <>
        <span className="num">{dateLong(r.capturedOn)}</span>
        <span className="facts-sub">{SOURCE_SHORT[r.capturedSource]}</span>
      </>,
    ])
  }
  if (r.time) items.push(['Uhrzeit', <span className="num">{r.time}</span>])
  items.push(['Bon-Nr.', <span className="num facts-code">{r.receiptNumber ?? '–'}</span>])
  items.push(['TSE-Nr.', <span className="num facts-code">{r.tseNumber ?? '–'}</span>])
  items.push([
    'Währung',
    <>
      {r.currency ?? 'nicht gelesen (gilt als EUR)'}
      {converted && (
        <span className="facts-sub">
          umgerechnet: {r.originalTotalCents != null ? `${eurNum(r.originalTotalCents)} ${r.currency} = ` : ''}
          {eur(r.euroCents!)}
          {rate && ` (1 € = ${rate.toLocaleString('de-DE', { maximumFractionDigits: 3 })} ${r.currency})`}
        </span>
      )}
    </>,
  ])
  items.push([
    'Duplikat',
    r.duplicate ? (
      <>
        {r.duplicate.match === 'sure' ? 'doppelt' : 'möglicherweise doppelt'} –{' '}
        <Link to={`/bons/${r.duplicate.receiptId}`} className="issue-link">
          anderen Bon öffnen
        </Link>
      </>
    ) : (
      'keins erkannt'
    ),
  ])
  return items
}

/** Warum ein Bon nicht mitzählt (doppelt, Fremdwährung), kurz; null = zählt (Ausgeschlossenes sagt `ExcludedTag`). */
export function notCountedText(r: Pick<ReceiptSummary, 'reasons' | 'currency' | 'counted'>): string | null {
  if (r.counted) return null
  if (r.reasons.includes('duplicate')) return 'doppelt?'
  if (r.reasons.includes('foreign_currency')) return `in ${r.currency ?? 'Fremdwährung'}`
  return 'zählt nicht mit'
}

/**
 * „Zählt nicht mit“ ohne Amber (docs/DESIGN.md: leerer Rahmen wie „Ignoriert“ und „doppelt, zählt nicht“),
 * mit dem Grund: „zählt nicht · doppelt?“.
 */
export function NotCountedTag({ r, size = 'sm' }: { r: Pick<ReceiptSummary, 'reasons' | 'currency' | 'counted'>; size?: 'sm' | 'md' }) {
  const why = notCountedText(r)
  if (!why) return null
  return (
    <span className={'bon-off' + (size === 'md' ? ' bon-off-md' : '')} title={r.reasons.includes('duplicate') ? 'Möglicherweise doppelt – zählt nicht mit, bis du entscheidest' : 'Zählt erst mit dem Euro-Betrag'}>
      zählt nicht{why !== 'zählt nicht mit' ? ` · ${why}` : ''}
    </span>
  )
}

/**
 * Was ein Bon in einer Liste von dir braucht, als kurzer Text für die Signal-Marke (die zwei wichtigsten
 * Gründe, „+1“ für weitere); null = nichts. Doppelt und Fremdwährung stehen als „zählt nicht“ daneben und zählen hier
 * nicht mit (sie haben ihre eigene Marke ohne Amber).
 */
export function needsText(r: ReceiptSummary): string | null {
  const bits: string[] = []
  if (r.dateIssue === 'missing') bits.push('Datum fehlt')
  else if (r.dateIssue) bits.push('Datum prüfen')
  if (r.missingPart) bits.push('Teil fehlt?')
  else if (r.reasons.includes('sum_mismatch')) bits.push('Summe weicht ab')
  else if (r.reasons.includes('no_total')) bits.push('keine Summe')
  if (r.reasons.includes('no_items')) bits.push('keine Positionen')
  if (r.problemCount > 0) bits.push(`${r.problemCount} unsicher`)
  if (r.openCount > 0) bits.push(`${r.openCount} offen`)
  if (bits.length === 0) return null
  return bits.length <= 2 ? bits.join(' · ') : `${bits.slice(0, 2).join(' · ')} +${bits.length - 2}`
}

/** Braucht der Bon dich (Signal-Marke) oder eine Entscheidung (doppelt, Fremdwährung)? */
export function needsYou(r: ReceiptSummary): boolean {
  return needsText(r) !== null || r.reasons.includes('duplicate') || r.reasons.includes('foreign_currency')
}
