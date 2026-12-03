// Lange Bons aus mehreren Fotos (PLAN.md Abschnitt 19): Warteschlange „Aus mehreren Fotos“, Karte in
// „Prüfen“, im Bon die Sheets „Nahtstellen“ und „Trennen“, „Teil fehlt?“ und das Sheet „Mit anderem Bon
// zusammensetzen“. Gestaltung nach der abgenommenen Vorschau (data/eval/prototypen/zusammensetzen/
// ux-plan.md), Klassen in styles/bon.css (Warteschlange: hochladen.css, Prüfen: pruefen.css). Wörter:
// Fotos, Teile, doppelte Zeilen, zusammensetzen, trennen,
// Nahtstelle – die Fotos heißen nach ihrer Lage „Foto 1“ (oben), „Foto 2“ (darunter).
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { displayText } from '../../shared/text.ts'
import type {
  MergeCandidate,
  MergePreview,
  PartLink,
  PartLinkPair,
  PartLinkPhoto,
  PartLinkReason,
  PartLinkSumCheck,
  Photo,
  ReceiptDetail,
  ReceiptSummary,
} from '../../shared/types.ts'
import { api, errorText } from './api.ts'
import { dateLong, dateShort, eur, eurNum, plural } from './format.ts'
import { openPhotoViewer } from './photo-viewer.tsx'
import { Badge, ErrorBox, Icon, Loading, Mark, Sheet } from './ui.tsx'

// ---- Hilfen ----------------------------------------------------------------------------------------

/** Betrag eines Bons in Listen: gedruckte Summe, sonst die Zeilen. */
const bookOf = (p: { printedTotalCents: number | null; itemsTotalCents: number }) => p.printedTotalCents ?? p.itemsTotalCents
const merchantOf = (...xs: Array<{ merchant: string | null }>) => xs.find((x) => x.merchant)?.merchant ?? 'Unbekannter Händler'
/** „Netto Marken-Discount“ → „Netto“: kurz genug für einen Satz. */
const shortName = (m: string) => m.replace(/\s+Marken-Discount$/i, '')

/** Kleines Zeichen (20 px) in der Gegenüberstellung und in „Woran die App das erkennt“. */
function SmallMark({ tone }: { tone: 'ok' | 'uncertain' | 'hint' }) {
  const icon = tone === 'ok' ? 'ok' : tone === 'uncertain' ? 'question' : 'bang'
  return (
    <span aria-hidden="true" className={`mark mark-${tone} mark-sm`}>
      <Icon name={icon} size={11} strokeWidth={2.8} />
    </span>
  )
}

/** „Teil fehlt?“ als Satz für den Titel eines Kennzeichens. */
export function missingPartTitle(part: ReceiptSummary['missingPart']): string | null {
  if (part === 'top') return 'Oben fehlt der Kopf – vielleicht steht der Anfang auf einem anderen Foto'
  if (part === 'bottom') return 'Unten fehlt die Summe – vielleicht steht das Ende auf einem anderen Foto'
  if (part === 'both') return 'Kopf und Summe fehlen – vielleicht ein Mittelteil eines langen Bons'
  return null
}
const partText = (part: ReceiptSummary['missingPart']) =>
  part === 'top' ? 'ohne Kopf' : part === 'bottom' ? 'ohne Summe' : part === 'both' ? 'ohne Kopf und Summe' : 'vollständig'

/** Abstand zweier Aufnahmezeitpunkte als Text („24 Sekunden“). */
function gapText(a: string, b: string): string {
  const d = Math.round(Math.abs(Date.parse(b) - Date.parse(a)) / 1000)
  return d < 120 ? plural(d, 'Sekunde', 'Sekunden') : plural(Math.round(d / 60), 'Minute', 'Minuten')
}
/** Uhrzeit der Aufnahme: aus EXIF wie gespeichert, sonst Ortszeit des Browsers. */
function clock(p: { takenAt: string | null; capturedAt: string | null }): string | null {
  const exif = p.takenAt ? /T(\d{2}:\d{2}:\d{2})/.exec(p.takenAt)?.[1] : null
  if (exif) return exif
  return p.capturedAt ? new Date(p.capturedAt).toLocaleTimeString('de-DE') : null
}

/** Kennzeichen „2 Fotos“ in Listen (reine Info). */
export function PhotosChip({ n }: { n: number }) {
  return (
    <span className="badge badge-neutral">
      <i className="photos-icon" aria-hidden="true" />
      {n} Fotos
    </span>
  )
}

// ---- Bausteine: Zeilenleiste, Ausschnitte, Gegenüberstellung, Gründe, „Danach“ -----------------------

interface StripPhoto {
  lines: number
  hasHeader: boolean | null
  hasTotal: boolean | null
}

/**
 * Zeilenleiste: je Foto ein Balken in Zeilen, Foto 2 um die Zahl der neuen Zeilen versetzt; der doppelte
 * Teil ist ein leerer Rahmen. `ks[i]` = Zeilen oben auf Foto i, die auch auf Foto i − 1 stehen.
 */
export function PartStrip({ photos, ks }: { photos: StripPhoto[]; ks: number[] }) {
  let start = 0
  const rows = photos.map((p, i) => {
    const k = i === 0 ? 0 : Math.min(ks[i] ?? 0, p.lines)
    const from = i === 0 ? 0 : Math.max(0, start - k)
    const to = from + p.lines
    start = to
    return { p, i, from, to, k }
  })
  const total = Math.max(1, start)
  const role = (r: (typeof rows)[number]) => {
    const bits = [r.i === 0 ? 'oben' : r.i === photos.length - 1 ? 'unten' : 'Mitte']
    if (r.p.hasHeader) bits.push('Kopf')
    if (r.p.hasTotal) bits.push('Summe')
    return bits.join(' · ')
  }
  const label = rows.map((r) => `Foto ${r.i + 1}: ${r.p.lines} Zeilen${r.k ? `, davon ${r.k} auch auf Foto ${r.i}` : ''}`).join('; ')
  return (
    <div className="strip" style={{ '--total': total } as CSSProperties} role="img" aria-label={label}>
      {rows.map((r) => {
        const right = r.from / total > 0.45
        const vars = { '--from': r.from, '--to': r.to } as CSSProperties
        return (
          <div key={r.i} style={{ display: 'contents' }}>
            <div className="strip-row" style={vars}>
              <span className={'strip-cap' + (right ? ' is-right' : '')}>
                <b>Foto {r.i + 1}</b> {role(r)} · {r.p.lines} Zeilen
              </span>
              <span className="strip-bar">
                {r.k > 0 && <span className="seg-dup" style={{ flex: r.k }} />}
                {r.p.lines > r.k && <span className="seg-count" style={{ flex: r.p.lines - r.k }} />}
              </span>
            </div>
            {r.k > 0 && (
              <>
                <div className="strip-brace" style={{ '--from': r.from, '--to': r.from + r.k } as CSSProperties} />
                <div className={'strip-brace-text' + (right ? ' is-right' : '')} style={{ '--from': r.from, '--to': r.from + r.k } as CSSProperties}>
                  {plural(r.k, 'Zeile', 'Zeilen')} auf beiden Fotos
                </div>
              </>
            )}
          </div>
        )
      })}
      <div className="strip-legend">
        <span>
          <i className="seg-count" />
          zählt
        </span>
        {rows.some((r) => r.k > 0) && (
          <span>
            <i className="seg-dup" />
            auch auf dem Foto darüber, zählt nicht
          </span>
        )}
        <span>{start} Zeilen im Bon</span>
      </div>
    </div>
  )
}

/** Zwei Ausschnitte: unteres Ende von Foto i, oberes Ende von Foto i + 1 (nur angeschnitten, nichts darübergelegt). */
export function SeamCrops({ upper, lower, iTop, title }: { upper: string; lower: string; iTop: number; title: string }) {
  const open = (start: number, el: Element) =>
    openPhotoViewer(
      [
        { src: upper, label: title, alt: `Foto ${iTop + 1} des Bons` },
        { src: lower, label: title, alt: `Foto ${iTop + 2} des Bons` },
      ],
      start,
      el,
    )
  return (
    <>
      <div className="crops">
        <figure className="crop-fig">
          <figcaption className="crop-cap">Foto {iTop + 1} · unten</figcaption>
          <button type="button" className="crop crop-bottom" aria-label={`Foto ${iTop + 1} ganz ansehen`} onClick={(e) => open(0, e.currentTarget)}>
            <img src={upper} alt="" loading="lazy" />
          </button>
        </figure>
        <figure className="crop-fig">
          <figcaption className="crop-cap">Foto {iTop + 2} · oben</figcaption>
          <button type="button" className="crop crop-top" aria-label={`Foto ${iTop + 2} ganz ansehen`} onClick={(e) => open(1, e.currentTarget)}>
            <img src={lower} alt="" loading="lazy" />
          </button>
        </figure>
      </div>
      <p className="crops-note">Ausschnitte, nicht Zeile für Zeile ausgerichtet; Tippen öffnet das ganze Foto. Welche Zeilen gleich sind, steht darunter.</p>
    </>
  )
}

/** Text mit hervorgehobenen Zeichen, die in der anderen Lesung anders sind. */
function diffMark(a: string, b: string): [ReactNode, ReactNode] {
  a = displayText(a)
  b = displayText(b)
  if (a === b) return [a, b]
  if (a.length === b.length) {
    const m = (s: string, o: string) => [...s].map((c, i) => (c === o[i] ? c : <mark key={i}>{c}</mark>))
    return [m(a, b), m(b, a)]
  }
  let p = 0
  while (p < a.length && p < b.length && a[p] === b[p]) p++
  let s = 0
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++
  const m = (x: string) => (
    <>
      {x.slice(0, p)}
      <mark>{x.slice(p, x.length - s)}</mark>
      {x.slice(x.length - s)}
    </>
  )
  return [m(a), m(b)]
}

/** Gegenüberstellung der doppelten Zeilen; gekürzt auf Anfang, Abweichungen und Ende, aufklappbar. */
export function PairsTable({ pairs, iTop }: { pairs: PartLinkPair[]; iTop: number }) {
  const [open, setOpen] = useState(false)
  const n = pairs.length
  const same = (x: PartLinkPair) => x.sameText && x.samePrice
  const near = pairs.filter((x) => !same(x)).length
  const show = pairs.map((x, j) => open || n <= 8 || j < 3 || j >= n - 2 || !same(x))
  const rows: ReactNode[] = []
  let gap = 0
  const flushGap = (key: string) => {
    if (gap) rows.push(<div key={key} className="pair-gap" role="row">… {plural(gap, 'weitere gleiche Zeile', 'weitere gleiche Zeilen')}</div>)
    gap = 0
  }
  pairs.forEach((x, j) => {
    if (!show[j]) {
      gap++
      return
    }
    flushGap(`gap-${j}`)
    const [ta, tb] = diffMark(x.upper.rawText, x.lower.rawText)
    const price = (c: number) => (x.samePrice ? eurNum(c) : <mark>{eurNum(c)}</mark>)
    let note: ReactNode = null
    if (!x.sameText && x.samePrice)
      note = (
        <>
          Text leicht anders gelesen, <b>Preis gleich</b> – zählt als dieselbe Zeile.
        </>
      )
    else if (x.sameText && !x.samePrice)
      note = (
        <>
          Preis anders gelesen, <b>Text gleich</b> – zählt als dieselbe Zeile. Bitte Preis prüfen.
        </>
      )
    else if (!same(x)) note = 'Text und Preis leicht anders – zählt als dieselbe Zeile.'
    rows.push(
      <div key={j} className="pair" role="row">
        <span className="pair-mark" role="cell" aria-label={same(x) ? 'gleich' : 'fast gleich'}>
          <SmallMark tone={same(x) ? 'ok' : 'uncertain'} />
        </span>
        <span className="pair-cell pair-a" role="cell">
          <span className="pair-no" aria-hidden="true">
            {iTop + 1}
          </span>
          <span className="pair-text">{ta}</span>
          <span className="pair-price">{price(x.upper.priceCents)}</span>
        </span>
        <span className="pair-cell pair-b is-dup" role="cell">
          <span className="pair-no" aria-hidden="true">
            {iTop + 2}
          </span>
          <span className="pair-text">{tb}</span>
          <span className="pair-price">{price(x.lower.priceCents)}</span>
        </span>
        {note && <p className="pair-note">{note}</p>}
      </div>,
    )
  })
  flushGap('gap-end')
  return (
    <>
      <div className="pairs-box">
        <div className="pairs" role="table" aria-label="Zeilen auf beiden Fotos">
          <div className="pairs-head" role="row">
            <span role="columnheader">
              <span className="pair-no">{iTop + 1}</span>Unten auf Foto {iTop + 1} <small>zählt</small>
            </span>
            <span />
            <span role="columnheader">
              <span className="pair-no">{iTop + 2}</span>Oben auf Foto {iTop + 2} <small>doppelt, zählt nicht</small>
            </span>
          </div>
          {rows}
        </div>
      </div>
      <div className="pairs-foot">
        <span className="pairs-sum">
          {near ? (
            <>
              {n} Zeilen: <b>{n - near} genau gleich</b>, {near} fast gleich
            </>
          ) : (
            <b>Alle {n} Zeilen genau gleich</b>
          )}
          , gleiche Reihenfolge
        </span>
        {n > 8 && (
          <button type="button" className="link-button" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {open ? 'Weniger zeigen' : `Alle ${n} Zeilen zeigen`}
          </button>
        )}
      </div>
    </>
  )
}

/** Was eine Nahtstelle über ihre beiden Fotos weiß (aus PartLink, MergePreview oder dem Bon). */
interface SeamFacts {
  pairs: PartLinkPair[]
  reasons: PartLinkReason[]
  upper: { hasHeader: boolean | null; hasTotal: boolean | null; takenAt: string | null; capturedAt: string | null; merchant: string | null }
  lower: { hasHeader: boolean | null; hasTotal: boolean | null; takenAt: string | null; capturedAt: string | null; merchant: string | null }
}

/** Woran die App erkennt, dass die Fotos zusammengehören (Liste mit Haken). */
export function WhyList({ seam, iTop }: { seam: SeamFacts; iTop: number }) {
  const items: Array<[tone: 'ok' | 'hint', content: ReactNode]> = []
  const k = seam.pairs.length
  const nearText = seam.pairs.filter((x) => !x.sameText).length
  const nearPrice = seam.pairs.filter((x) => !x.samePrice).length
  if (k) {
    items.push([
      'ok',
      <>
        <b>{plural(k, 'Zeile steht', 'Zeilen stehen')} auf beiden Fotos</b> – {nearPrice ? `${nearPrice === k ? 'anderer' : 'sonst gleicher'} Preis` : 'gleicher Preis'}, gleiche
        Reihenfolge{nearText ? `; bei ${nearText} ist der Text leicht anders gelesen` : ', gleicher Text'}
        {nearPrice ? `; bei ${nearPrice} ist der Preis anders gelesen` : ''}
      </>,
    ])
  } else items.push(['hint', <b key="none">Keine Zeile steht auf beiden Fotos</b>])
  const { upper: u, lower: l } = seam
  if (u.hasHeader && !l.hasHeader && !u.hasTotal && l.hasTotal) {
    items.push([
      'ok',
      <>
        <b>
          Kopf nur auf Foto {iTop + 1}, Summe nur auf Foto {iTop + 2}
        </b>{' '}
        – also Foto {iTop + 1} oben
      </>,
    ])
  } else if (u.hasHeader && !l.hasHeader) {
    items.push([
      'ok',
      <>
        <b>Kopf nur auf Foto {iTop + 1}</b> – also oben
      </>,
    ])
  }
  if (seam.reasons.includes('same_merchant') && (u.merchant || l.merchant)) {
    items.push([
      'ok',
      <>
        <b>Gleicher Händler:</b> {u.merchant ?? l.merchant}
      </>,
    ])
  } else if (u.merchant && l.merchant && u.merchant !== l.merchant) {
    items.push([
      'hint',
      <>
        <b>Anderer Händler:</b> {u.merchant} und {l.merchant}
      </>,
    ])
  }
  if (u.capturedAt && l.capturedAt && Math.abs(Date.parse(l.capturedAt) - Date.parse(u.capturedAt)) < 600_000) {
    const a = clock(u)
    const b = clock(l)
    items.push([
      'ok',
      <>
        <b>{gapText(u.capturedAt, l.capturedAt)} nacheinander fotografiert</b>
        {a && b ? ` (${a} und ${b} Uhr)` : ''}
      </>,
    ])
  }
  return (
    <div className="why">
      <h4 className="section-title">Woran die App das erkennt</h4>
      <ul>
        {items.map(([tone, content], i) => (
          <li key={i}>
            <SmallMark tone={tone} />
            <span>{content}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** „Danach“: Summenprüfung des zusammengesetzten Bons im Kleinen. */
export function AfterSum({ sum }: { sum: PartLinkSumCheck }) {
  if (sum.printedCents == null) {
    return (
      <div className="after after-hint">
        <span className="after-cap">Danach</span>
        <span className="after-title">
          <SmallMark tone="hint" />
          Keine Summe
        </span>
        <span className="after-nums">
          Zeilen zusammen <b>{eur(sum.linesCents)}</b>
        </span>
      </div>
    )
  }
  if (sum.differenceCents === 0) {
    return (
      <div className="after inverse">
        <span className="after-cap">Danach</span>
        <span className="after-title">
          <span className="mark mark-ok mark-sm" aria-hidden="true">
            <Icon name="ok" size={11} strokeWidth={2.8} />
          </span>
          Summe stimmt
        </span>
        <span className="after-nums">
          <b>{eur(sum.printedCents)}</b> auf dem Bon = <b>{eur(sum.linesCents)}</b> aus den Zeilen
        </span>
      </div>
    )
  }
  return (
    <div className="after after-hint">
      <span className="after-cap">Danach</span>
      <span className="after-title">
        <SmallMark tone="hint" />
        Summe weicht um {eur(Math.abs(sum.differenceCents ?? 0))} ab
      </span>
      <span className="after-nums">
        <b>{eur(sum.printedCents)}</b> auf dem Bon ≠ <b>{eur(sum.linesCents)}</b> aus den Zeilen
      </span>
    </div>
  )
}

const seamFactsOf = (x: { pairs: PartLinkPair[]; reasons: PartLinkReason[]; upper: PartLinkPhoto; lower: PartLinkPhoto }): SeamFacts => ({
  pairs: x.pairs,
  reasons: x.reasons,
  upper: x.upper,
  lower: x.lower,
})

// ---- Prüfen: „Gehören diese Fotos zu einem Bon?“ (Bereich Prüfen) -----------------------------------
// Die Importe stehen hier statt oben, damit dieser Teil der Datei für sich bleibt (die übrigen Funktionen
// gehören zu Bon und Hochladen).
import { footCenter as rvFootCenter, lineCenter as rvLineCenter, linesCenter as rvLinesCenter } from '../../shared/review-crop.ts'
import { AnswerAlt as RvAnswerAlt, AnswerYes as RvAnswerYes, CROP_RATIO, PhotoCrop, Question, RawLine, type QuestionVariant } from './review-ui.tsx'
import { SectionHead as RvSectionHead } from './ui.tsx'

/**
 * Frage je Vorschlag: zwei Ausschnitte an der Nahtstelle (unten auf Foto 1, oben auf Foto 2), die Frage und
 * die zwei Antworten. Beleg (Zeilenleiste, Gegenüberstellung, „Woran die App das erkennt“, „Danach“) und was
 * nach jeder Antwort passiert, stehen hinter dem „i“. `hero` beim Prüfen in Karten, `list` in der Liste.
 */
export function JoinCard({
  link,
  busy,
  onAccept,
  onReject,
  variant = 'list',
  meta,
}: {
  link: PartLink
  busy: boolean
  onAccept: () => void
  onReject: () => void
  variant?: QuestionVariant
  /** Liste: Händler, Tag, Betrag oben in der Karte */
  meta?: ReactNode
}) {
  const k = link.pairs.length
  const merchant = merchantOf(link.upper, link.lower)
  const printed = link.sumCheck.printedCents
  const estimated = link.lower.dateEstimated && link.upper.dateEstimated
  const date = link.lower.date ?? link.upper.date
  const { upper, lower } = link
  // Ausschnitte: die Zeilen, die auf beiden Fotos stehen; ohne gemeinsame Zeile das Ende bzw. der Anfang
  const upperCenter =
    rvLinesCenter(upper, link.pairs.map((x) => x.upper.lineNo)) ?? (upper.hasTotal ? rvFootCenter(upper) : (rvLineCenter(upper, upper.lineCount - 1) ?? 0.85))
  const lowerCenter = rvLinesCenter(lower, link.pairs.map((x) => x.lower.lineNo)) ?? rvLineCenter(lower, 0) ?? 0.15
  const photos = [
    { src: upper.imageUrl, label: merchant, alt: 'Foto 1 des Bons' },
    { src: lower.imageUrl, label: merchant, alt: 'Foto 2 des Bons' },
  ]
  return (
    <Question
      variant={variant}
      id={`join-${link.id}`}
      kick="Gehören zusammen?"
      meta={meta}
      className="join-card"
      info={{
        title: 'Woran die App das erkennt',
        content: (
          <div className="rv-join-info">
            <PartStrip
              photos={[
                { lines: upper.lineCount, hasHeader: upper.hasHeader, hasTotal: upper.hasTotal },
                { lines: lower.lineCount, hasHeader: lower.hasHeader, hasTotal: lower.hasTotal },
              ]}
              ks={[0, k]}
            />
            <div className="seam">
              <div className="seam-head">
                <span className="seam-icon" aria-hidden="true">
                  <Icon name="join" size={18} strokeWidth={2.2} />
                </span>
                <h3>Nahtstelle: {plural(k, 'Zeile', 'Zeilen')} auf beiden Fotos</h3>
              </div>
              <p className="seam-text">
                Nach dem Zusammensetzen <b>{k === 1 ? 'zählt sie nur einmal' : 'zählen sie nur einmal'}</b>.
              </p>
              {k > 0 && <PairsTable pairs={link.pairs} iTop={0} />}
            </div>
            <WhyList seam={seamFactsOf(link)} iTop={0} />
            <AfterSum sum={link.sumCheck} />
            <p className="sh-p">
              <b>Ja, zusammensetzen:</b> Foto 2 kommt unter Foto 1. Ein Bon{printed != null ? ` über ${eur(printed)}` : ''}, die{' '}
              {plural(k, 'doppelte Zeile zählt', 'doppelten Zeilen zählen')} einmal. Rückgängig mit „Trennen“ im Bon.
            </p>
            <p className="sh-p">
              <b>Nein:</b> Beide Bons bleiben, wie sie sind, und zählen beide. Die App fragt bei diesen Fotos nicht wieder.
            </p>
            <p className="sh-p">Die Ausschnitte sind aus den Zeilennummern geschätzt, nicht Zeile für Zeile ausgerichtet; Tippen öffnet das ganze Foto.</p>
          </div>
        ),
      }}
      media={
        <div className="rv-pair">
          <PhotoCrop src={upper.imageUrl} center={upperCenter} ratio={CROP_RATIO.pair} visible={0.5} label="Foto 1, unteres Ende" photos={photos} start={0} caption="Foto 1 · unten" />
          <PhotoCrop src={lower.imageUrl} center={lowerCenter} ratio={CROP_RATIO.pair} visible={0.5} label="Foto 2, oberes Ende" photos={photos} start={1} caption="Foto 2 · oben" />
        </div>
      }
      raw={<RawLine label="Bon" text={`${merchant} · ${estimated || !date ? 'ohne Datum' : dateLong(date)}`} amount={printed != null ? eur(printed) : undefined} />}
      question="Gehören diese Fotos zu einem Bon?"
      sub={
        <>
          Bisher zwei Bons.{' '}
          {k > 0 ? (
            <>
              {plural(k, 'Zeile steht', 'Zeilen stehen')} auf beiden Fotos und {k === 1 ? 'zählt' : 'zählen'} doppelt –{' '}
              <b>{eur(link.sumCheck.hiddenSpendingCents)} zu viel</b>.
            </>
          ) : (
            'Keine Zeile steht auf beiden Fotos.'
          )}
        </>
      }
    >
      <RvAnswerYes
        title="Ja, zusammensetzen"
        sub={`Ein Bon${printed != null ? ` über ${eur(printed)}` : ''}${k > 0 ? `, ${k === 1 ? 'doppelte Zeile zählt' : 'doppelte Zeilen zählen'} einmal` : ''}`}
        disabled={busy}
        onClick={onAccept}
      />
      <RvAnswerAlt disabled={busy} onClick={onReject}>
        Nein, zwei Einkäufe
      </RvAnswerAlt>
    </Question>
  )
}

/** Liste in „Prüfen“: Abschnitt „Fotos zusammensetzen“ mit einer Karte je Vorschlag (Antworten macht die Seite). */
export function JoinsSection({
  joins,
  busy,
  onAccept,
  onReject,
  meta,
}: {
  joins: PartLink[]
  busy: boolean
  onAccept: (link: PartLink) => void
  onReject: (link: PartLink) => void
  meta?: (link: PartLink) => ReactNode
}) {
  if (joins.length === 0) return null
  return (
    <section className="sec" aria-labelledby="rv-join-title">
      <RvSectionHead id="rv-join-title" title="Fotos zusammensetzen" count={joins.length} />
      <div className="rv-grid">
        {joins.map((l) => (
          <JoinCard key={l.id} link={l} busy={busy} meta={meta?.(l)} onAccept={() => onAccept(l)} onReject={() => onReject(l)} />
        ))}
      </div>
    </section>
  )
}

// ---- Warteschlange: „Aus mehreren Fotos“ --------------------------------------------------------------

/** Zwei Fotos als kleiner Stapel (oberes vorn, das untere versetzt dahinter); Klassen in hochladen.css. */
function QueueStack({ top, bottom }: { top: string; bottom: string }) {
  return (
    <span className="qj-stack" aria-hidden="true">
      <span>
        <img src={top} alt="" loading="lazy" />
      </span>
      <span>
        <img src={bottom} alt="" loading="lazy" />
      </span>
    </span>
  )
}

/**
 * Ein Eintrag je Verbindung aus den Uploads der Warteschlange (Bereich Hochladen, Klassen `.qj-*` in
 * hochladen.css): zusammengesetzt („2 Fotos → 1 Bon“, Link zum Bon), Vorschlag (gestrichelt mit „?“ und
 * „! Prüfen“, Link zu „Prüfen“) oder leise „bleiben zwei Bons“ mit „Rückgängig“. Mehrere Nahtstellen eines
 * Bons sind ein Eintrag. Dass die Reihenfolge egal ist, steht im „i“ der Warteschlange.
 */
export function QueueJoins({ joins, onChanged }: { joins: PartLink[]; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (joins.length === 0) return null
  const joined = new Map<number, PartLink[]>()
  const rest: PartLink[] = []
  for (const l of joins) {
    if ((l.status === 'auto' || l.status === 'confirmed') && l.upper.receiptId !== null && l.upper.receiptId === l.lower.receiptId) {
      joined.set(l.upper.receiptId, [...(joined.get(l.upper.receiptId) ?? []), l])
    } else if (l.status === 'suggested' || l.status === 'rejected') rest.push(l)
  }
  const total = (p: PartLinkPhoto) => eur(bookOf(p))
  // Vorschlag (braucht dich, steht oben) oder abgelehnt (leise, unten)
  const restItem = (l: PartLink) =>
    l.status === 'suggested' ? (
      <li key={l.id}>
        <Link className="qj-item is-open" to="/pruefen">
          <QueueStack top={l.upper.previewUrl} bottom={l.lower.previewUrl} />
          <span className="qj-body">
            <span className="qj-title">2 Fotos – ein Bon?</span>
            <span className="qj-sub">
              {shortName(merchantOf(l.upper, l.lower))} ·{' '}
              <span className="num">{l.sumCheck.printedCents != null ? eur(l.sumCheck.printedCents) : total(l.lower)}</span>
            </span>
            <span className="qj-meta">
              <span>{plural(l.pairs.length, 'Zeile steht', 'Zeilen stehen')} auf beiden Fotos</span>
              <Badge tone="uncertain">Vorschlag</Badge>
            </span>
          </span>
          <span className="sigtag qj-go">
            <i className="bang" aria-hidden="true">
              !
            </i>
            Prüfen
          </span>
        </Link>
      </li>
    ) : (
      <li key={l.id} className="qj-item is-quiet">
        <span className="qj-body">
          <span className="qj-sub">
            {shortName(merchantOf(l.upper, l.lower))} {total(l.upper)} und {total(l.lower)} bleiben zwei Bons – von dir so entschieden.
          </span>
        </span>
        <button
          type="button"
          className="btn btn-small"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            setError(null)
            try {
              await api.reopenLink(l.id)
              onChanged()
            } catch (e) {
              setError(errorText(e))
            } finally {
              setBusy(false)
            }
          }}
        >
          Rückgängig
        </button>
      </li>
    )
  return (
    <section className={'sec qj' + (rest.some((l) => l.status === 'suggested') ? ' has-open' : '')} aria-labelledby="joins-title">
      <div className="sec-h">
        <h2 id="joins-title">Aus mehreren Fotos</h2>
      </div>
      <ErrorBox>{error}</ErrorBox>
      <ul className="qj-list">
        {rest.filter((l) => l.status === 'suggested').map(restItem)}
        {joined.size > 0 && (
          <li>
            <ul className="list qj-done">
              {[...joined.entries()].map(([receiptId, links]) => {
                const first = links[0]!
                const n = first.upper.photoCount
                const hidden = first.sumCheck.hiddenLines
                const ok = first.sumCheck.differenceCents === 0
                const confirmed = links.some((l) => l.status === 'confirmed')
                return (
                  <li key={'r' + receiptId}>
                    <Link className="qj-item" to={`/bons/${receiptId}`}>
                      <QueueStack top={first.upper.previewUrl} bottom={links.at(-1)!.lower.previewUrl} />
                      <span className="qj-body">
                        <span className="qj-title">{n} Fotos → 1 Bon</span>
                        <span className="qj-sub">
                          {shortName(merchantOf(first.upper))} · <span className="num">{total(first.upper)}</span>
                        </span>
                        <span className="qj-meta">
                          {first.sumCheck.printedCents == null ? null : ok ? <Badge tone="ok">Summe stimmt</Badge> : <Badge tone="hint">Summe weicht ab</Badge>}
                          <span>
                            {hidden ? `${plural(hidden, 'doppelte Zeile zählt', 'doppelte Zeilen zählen')} einmal` : 'keine doppelten Zeilen'}
                            {confirmed && ' · von dir bestätigt'}
                          </span>
                        </span>
                      </span>
                      <Icon name="chevRight" size={18} strokeWidth={2.2} />
                    </Link>
                  </li>
                )
              })}
            </ul>
          </li>
        )}
        {rest.filter((l) => l.status === 'rejected').map(restItem)}
      </ul>
    </section>
  )
}

/** Zusatz im Fortschritt der Warteschlange: „2 aus mehreren Fotos zusammengesetzt · 1 Vorschlag zum Zusammensetzen“. */
export function queueJoinSummary(joins: PartLink[]): string[] {
  const together = new Set(
    joins.filter((l) => (l.status === 'auto' || l.status === 'confirmed') && l.upper.receiptId !== null && l.upper.receiptId === l.lower.receiptId).map((l) => l.upper.receiptId),
  ).size
  const open = joins.filter((l) => l.status === 'suggested').length
  return [together ? `${together} aus mehreren Fotos zusammengesetzt` : '', open ? `${plural(open, 'Vorschlag', 'Vorschläge')} zum Zusammensetzen` : ''].filter(Boolean)
}

// ---- Bon-Liste --------------------------------------------------------------------------------------

/** Unterzeile der Signal-Aktion über der Bon-Liste, solange ein Vorschlag offen ist. */
export function joinSuggestionText(joins: PartLink[]): string | null {
  const first = joins[0]
  if (!first) return null
  const pair = `${shortName(merchantOf(first.upper, first.lower))} ${eur(bookOf(first.upper))} und ${eur(bookOf(first.lower))}`
  const lines = plural(first.pairs.length, 'Zeile steht', 'Zeilen stehen')
  return joins.length === 1 ? `${pair} – ${lines} auf beiden` : `z. B. ${pair} – ${lines} auf beiden`
}

// ---- Bon-Detail: Fotos, Nahtstellen, Trennen ------------------------------------------------------------

/** Herkunft eines zusammengesetzten Bons als Satzteil: „automatisch zusammengesetzt“, „von dir zusammengesetzt“ … */
export function compositionOrigin(r: ReceiptDetail): string {
  const seams = r.composition.seams
  if (seams.every((s) => s.origin === 'auto')) return 'automatisch zusammengesetzt'
  if (seams.some((s) => s.origin === 'user_no_overlap')) return 'von dir zusammengesetzt, ohne gemeinsame Zeilen'
  if (seams.some((s) => s.origin === 'auto')) return 'teils automatisch, teils von dir zusammengesetzt'
  return 'von dir zusammengesetzt'
}

/** Fotos eines Bons von oben nach unten. */
export function sortedPhotos(r: ReceiptDetail): Photo[] {
  return [...r.photos].sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
}

/** Lage eines Fotos im Bon als kurzer Text: „Anfang“, „Mitte“, „mit Summe“. */
export function photoRole(p: Photo, i: number, n: number): string {
  if (n === 1) return p.hasHeader === false ? 'ohne Kopf' : p.hasTotal === false ? 'ohne Summe' : 'ganzer Bon'
  if (i === 0) return 'Anfang'
  if (i === n - 1) return p.hasTotal ? 'mit Summe' : 'Ende'
  return 'Mitte'
}

/**
 * Sheet „Nahtstellen“: Zeilenleiste, je Nahtstelle die beiden Ausschnitte (Tippen öffnet den Fotobetrachter)
 * und die Gegenüberstellung der doppelten Zeilen, dazu „Woran die App das erkennt“.
 */
export function SeamsView({ r }: { r: ReceiptDetail }) {
  const photos = sortedPhotos(r)
  const n = photos.length
  const seams = r.composition.seams
  const title = r.merchant ?? 'Unbekannter Händler'
  const ks = photos.map((_, i) => (i === 0 ? 0 : (seams[i - 1]?.pairs.length ?? 0)))
  const dup = r.composition.sumCheck.hiddenLines
  const photoFacts = (p: Photo) => ({ hasHeader: p.hasHeader, hasTotal: p.hasTotal, takenAt: p.takenAt, capturedAt: p.capturedAt, merchant: r.merchant })
  return (
    <div className="join">
      <p className="join-lead">
        {dup ? (
          <>
            {plural(n, 'Foto', 'Fotos')}, {compositionOrigin(r)}.{' '}
            <b>
              {plural(dup, 'Zeile steht', 'Zeilen stehen')} auf {n === 2 ? 'beiden Fotos' : 'zwei Fotos'}
            </b>{' '}
            und {dup === 1 ? 'zählt' : 'zählen'} nur einmal.
          </>
        ) : (
          'Von dir zusammengesetzt. Keine Zeile steht auf beiden Fotos, also wird nichts ausgeblendet – prüfe die Summe.'
        )}
      </p>
      <PartStrip photos={photos.map((p) => ({ lines: p.lineCount, hasHeader: p.hasHeader, hasTotal: p.hasTotal }))} ks={ks} />
      {seams.map((seam, j) => {
        const i = j + 1
        const upper = photos[j]
        const lower = photos[i]
        if (!upper || !lower) return null
        return (
          <div key={j} className="join-seam">
            {seam.pairs.length > 0 ? (
              <div className="seam" aria-labelledby={`seam-${i}`}>
                <div className="seam-head">
                  <span className="seam-icon" aria-hidden="true">
                    <Icon name="join" size={18} strokeWidth={2.2} />
                  </span>
                  <h3 id={`seam-${i}`}>
                    {n > 2 ? `Foto ${i} und ${i + 1}: ` : ''}
                    {plural(seam.pairs.length, 'Zeile', 'Zeilen')} auf beiden Fotos
                  </h3>
                </div>
                <p className="seam-text">
                  Diese Zeilen stehen auf beiden Fotos und <b>zählen nur einmal</b>.
                </p>
                <SeamCrops upper={upper.imageUrl} lower={lower.imageUrl} iTop={j} title={title} />
                <PairsTable pairs={seam.pairs} iTop={j} />
              </div>
            ) : (
              <div className="seam">
                <div className="seam-head">
                  <Mark tone="hint" />
                  <h3>Keine gemeinsamen Zeilen</h3>
                </div>
                <p className="seam-none">
                  Foto {i + 1} schließt direkt an Foto {i} an. Steht dieselbe Zeile doch auf beiden, zählt sie doppelt.
                </p>
              </div>
            )}
            <WhyList seam={{ pairs: seam.pairs, reasons: seam.reasons, upper: photoFacts(upper), lower: photoFacts(lower) }} iTop={j} />
          </div>
        )
      })}
    </div>
  )
}

/**
 * Sheet „Trennen“: je Nahtstelle, was danach zwei Bons sind, und „Trennen“. Gefragt wird hier, nicht mit
 * confirm(). Die App schlägt getrennte Fotos nie wieder vor.
 */
export function SplitView({ r, busy, onSplit }: { r: ReceiptDetail; busy: boolean; onSplit: (photoId: number, index: number) => void }) {
  const photos = sortedPhotos(r)
  const n = photos.length
  const title = shortName(r.merchant ?? 'Unbekannter Händler')
  return (
    <div className="split-list">
      {photos.slice(1).map((p, j) => {
        const i = j + 1
        const k = r.composition.seams[j]?.pairs.length ?? 0
        return (
          <section key={p.id} className="split-item" aria-labelledby={`split-q-${p.id}`}>
            <h3 id={`split-q-${p.id}`} className="split-title">
              {n > 2 ? `Ab Foto ${i + 1} trennen` : 'Fotos wieder trennen?'}
            </h3>
            <p>
              Dann werden es zwei Bons: {title} mit Foto {i === 1 ? '1' : `1 bis ${i}`} und einer mit Foto {i + 1}
              {n > i + 1 ? ` bis ${n}` : ''}.{k ? ` Die ${plural(k, 'doppelte Zeile zählt', 'doppelten Zeilen zählen')} dann wieder doppelt.` : ''} Die App
              schlägt diese Fotos nicht wieder vor.
            </p>
            <button type="button" className="btn" disabled={busy} onClick={() => onSplit(p.id, i)}>
              <Icon name="scissors" size={18} strokeWidth={2} />
              {n > 2 ? `Ab Foto ${i + 1} trennen` : 'Trennen'}
            </button>
          </section>
        )
      })}
    </div>
  )
}

/** Zusatz in der Summenprüfung: Die doppelten Zeilen sind nicht mitgezählt – mit ihnen wären es … */
export function duplicateNote(r: ReceiptDetail): string | null {
  const s = r.composition.sumCheck
  if (!s.hiddenLines) return null
  const from = r.photoCount === 2 ? ' von Foto 2' : ''
  return ` Die ${plural(s.hiddenLines, 'doppelte Zeile', 'doppelten Zeilen')}${from} ${s.hiddenLines === 1 ? 'ist' : 'sind'} nicht mitgezählt – mit ihnen wären es ${eur(s.linesCents + s.hiddenCents)}.`
}

/**
 * Trenner in der Zeilenliste: „Ab hier stehen 19 Zeilen auch oben auf Foto 2 – dort nicht gezählt“ vor der
 * ersten Zeile, die sich auf dem nächsten Foto wiederholt, und „Ab hier nur auf Foto 2“ vor der ersten Zeile
 * des nächsten Fotos. `onBoth` sind die Positionen, die auch auf dem Foto darunter stehen.
 */
export function seamMarkers(r: ReceiptDetail): { onBoth: Set<number>; before: Map<number, ReactNode> } {
  const photos = [...r.photos].sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
  const onBoth = new Set<number>()
  const before = new Map<number, ReactNode>()
  if (photos.length < 2) return { onBoth, before }
  r.composition.seams.forEach((s, i) => {
    const ids = s.pairs.map((p) => p.upper.itemId).filter((id): id is number => id !== null)
    for (const id of ids) onBoth.add(id)
    const firstRepeated = r.items.find((it) => ids.includes(it.id))
    if (firstRepeated && !before.has(firstRepeated.id)) {
      before.set(
        firstRepeated.id,
        <li key={`both-${i}`} className="bn-seam">
          <Icon name="down" size={16} strokeWidth={2.4} />
          <span>
            <b>
              Ab hier {s.pairs.length === 1 ? 'steht 1 Zeile' : `stehen ${s.pairs.length} Zeilen`} auch oben auf Foto {i + 2}
            </b>{' '}
            – dort nicht gezählt
          </span>
        </li>,
      )
    }
    const lowerId = photos[i + 1]!.id
    const firstLower = r.items.find((it) => it.photoId === lowerId)
    if (firstLower && !before.has(firstLower.id)) {
      before.set(
        firstLower.id,
        <li key={`only-${i}`} className="bn-seam">
          <Icon name="down" size={16} strokeWidth={2.4} />
          <span>
            <b>Ab hier nur auf Foto {i + 2}</b>
            {s.pairs.length ? ` – die ${plural(s.pairs.length, 'doppelte Zeile', 'doppelten Zeilen')} oben auf Foto ${i + 2} ${s.pairs.length === 1 ? 'ist' : 'sind'} ausgeblendet` : ''}
          </span>
        </li>,
      )
    }
  })
  return { onBoth, before }
}

/** „Teil fehlt?“ im Bon (Sheet „Zu klären“): Hinweis, passender Vorschlag und „Mit anderem Bon zusammensetzen …“. */
export function PartMissingIssue({
  r,
  partner,
  onOpen,
  onComplete,
}: {
  r: ReceiptDetail
  partner: PartLink | null
  onOpen: (preselect?: number) => void
  onComplete: () => void
}) {
  if (!r.missingPart) return null
  const text =
    r.missingPart === 'top'
      ? 'Auf diesem Foto fehlt der Kopf mit dem Namen des Geschäfts. Vielleicht ist der Bon länger und der Anfang steht auf einem anderen Foto.'
      : r.missingPart === 'bottom'
        ? 'Auf diesem Foto steht keine Summe. Vielleicht ist der Bon länger und der Rest steht auf einem anderen Foto.'
        : 'Auf diesem Foto fehlen Kopf und Summe. Vielleicht ist es ein Teil aus der Mitte eines langen Bons.'
  const other = partner ? (partner.upper.receiptId === r.id ? partner.lower : partner.upper) : null
  return (
    <section className="issue issue-hint" aria-labelledby="part-title">
      <h3 id="part-title" className="issue-title">
        <Mark tone="hint" />
        Teil fehlt?
      </h3>
      <p className="issue-text">{text}</p>
      {other && other.receiptId !== null && (
        <div className="issue-match">
          <p>
            Passt dazu:{' '}
            <b>
              {merchantOf(other)} · {eur(bookOf(other))}
            </b>{' '}
            – {plural(partner!.pairs.length, 'Zeile steht', 'Zeilen stehen')} auf beiden Fotos.
          </p>
          <button type="button" className="btn btn-primary btn-small" onClick={() => onOpen(other.receiptId!)}>
            Ansehen und zusammensetzen
          </button>
        </div>
      )}
      <div className="issue-actions">
        <button type="button" className="btn btn-small" onClick={() => onOpen()}>
          Mit anderem Bon zusammensetzen …
        </button>
        {r.missingPart === 'bottom' && (
          <button type="button" className="link-button" onClick={onComplete}>
            Der Bon ist vollständig
          </button>
        )}
      </div>
    </section>
  )
}

// ---- Sheet „Mit anderem Bon zusammensetzen“ ----------------------------------------------------------

/**
 * Kandidaten (passende zuerst, der beste vorgewählt), Vorschau mit Reihenfolge, Zeilen und Summe danach,
 * bevor etwas passiert. Ohne gemeinsame Zeilen mit Rückfrage und „Reihenfolge tauschen“. Der geöffnete
 * Bon bleibt (es wird in ihn zusammengesetzt). Ein Sheet (`Sheet` aus ui.tsx, am Desktop breit mit zwei
 * Spalten): Esc, „Abbrechen“ oder Tippen daneben schließt; gezeichnet nur, solange es gebraucht wird.
 */
export function MergeDialog({
  r,
  preselect,
  onClose,
  onMerged,
}: {
  r: ReceiptDetail
  preselect?: number
  onClose: () => void
  onMerged: (receiptId: number, lines: number) => void
}) {
  const [candidates, setCandidates] = useState<MergeCandidate[] | null>(null)
  const [pick, setPick] = useState<number | null>(preselect ?? null)
  const [all, setAll] = useState(false)
  const [swap, setSwap] = useState(false)
  const [preview, setPreview] = useState<MergePreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    api.mergeCandidates(r.id).then(
      (list) => {
        if (!alive) return
        setCandidates(list)
        // Der beste Treffer ist vorgewählt – nur, wenn er gemeinsame Zeilen hat.
        if (preselect === undefined && list[0] && list[0].matchedLines > 0) setPick(list[0].receiptId)
      },
      (e: unknown) => alive && setError(errorText(e)),
    )
    return () => {
      alive = false
    }
  }, [r.id, preselect])

  const chosen = candidates?.find((c) => c.receiptId === pick) ?? null
  useEffect(() => {
    if (pick === null) {
      setPreview(null)
      return
    }
    let alive = true
    const forced = swap && chosen ? (chosen.placement === 'above' ? pick : r.id) : undefined
    api.mergePreview(r.id, pick, forced).then(
      (p) => alive && setPreview(p),
      (e: unknown) => alive && setError(errorText(e)),
    )
    return () => {
      alive = false
    }
  }, [r.id, pick, swap, chosen])

  async function merge() {
    if (!preview || pick === null) return
    setBusy(true)
    setError(null)
    try {
      await api.mergeReceipt(pick, r.id, preview.upperReceiptId)
      onMerged(r.id, preview.pairs.length)
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }

  const list = candidates ?? []
  const shown = all ? list : list.slice(0, 5)
  const self = r.merchant ?? 'Unbekannter Händler'
  const nameOf = (id: number) => {
    if (id === r.id) return 'diesen Bon'
    const c = list.find((x) => x.receiptId === id)
    return c ? `${shortName(c.merchant ?? 'Unbekannter Händler')} ${eur(bookOf(c))}` : 'den anderen Bon'
  }
  const matched = preview ? preview.pairs.length > 0 : false

  let body: ReactNode
  let foot: ReactNode
  if (!pick || !preview || !chosen) {
    body = pick ? <Loading /> : <p className="dlg-empty">Wähle einen Bon. Dann siehst du hier, welche Zeilen auf beiden stehen und wie die Summe danach aussieht.</p>
    foot = (
      <>
        <button type="button" className="btn" onClick={onClose}>
          Abbrechen
        </button>
        <button type="button" className="btn btn-primary" disabled>
          Zusammensetzen
        </button>
      </>
    )
  } else {
    const up = preview.upper
    const low = preview.lower
    const headTotal = up.hasHeader && !low.hasHeader ? (low.hasTotal && !up.hasTotal ? 'oben steht der Kopf, unten die Summe' : 'oben steht der Kopf') : null
    const reason =
      preview.basis === 'user'
        ? 'von dir getauscht'
        : preview.basis === 'overlap'
          ? (headTotal ?? 'so schließen die gleichen Zeilen aneinander an')
          : preview.basis === 'header'
            ? (headTotal ?? 'oben steht der Kopf')
            : preview.basis === 'total'
              ? 'unten steht die Summe'
              : 'beide haben Kopf und Summe – bitte prüfen'
    const order = (
      <div className="order">
        <p>
          Die App setzt <b>{nameOf(preview.upperReceiptId)}</b> oben hin und <b>{nameOf(preview.lowerReceiptId)}</b> darunter ({reason}).
        </p>
        {!matched && (
          <button type="button" className="link-button" style={{ alignSelf: 'flex-start' }} onClick={() => setSwap((s) => !s)}>
            Reihenfolge tauschen
          </button>
        )}
      </div>
    )
    const strip = (
      <PartStrip
        photos={[
          { lines: up.lineCount, hasHeader: up.hasHeader, hasTotal: up.hasTotal },
          { lines: low.lineCount, hasHeader: low.hasHeader, hasTotal: low.hasTotal },
        ]}
        ks={[0, preview.pairs.length]}
      />
    )
    if (matched) {
      body = (
        <>
          <p className="match-ok">
            <Mark tone="ok" />
            Passt: {plural(preview.pairs.length, 'Zeile steht', 'Zeilen stehen')} auf beiden Bons.
          </p>
          {order}
          {strip}
          <div className="seam">
            <SeamCrops upper={up.imageUrl} lower={low.imageUrl} iTop={0} title={self} />
            <PairsTable pairs={preview.pairs} iTop={0} />
          </div>
          <AfterSum sum={preview.sumCheck} />
          <p className="dlg-note">Die {plural(preview.pairs.length, 'doppelte Zeile zählt', 'doppelten Zeilen zählen')} danach nur einmal. Rückgängig mit „Trennen“ im Bon.</p>
        </>
      )
      foot = (
        <>
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={merge}>
            <Icon name="ok" size={14} strokeWidth={2.8} />
            Zusammensetzen
          </button>
        </>
      )
    } else {
      body = (
        <>
          <section className="issue issue-hint" aria-labelledby="none-title">
            <h3 id="none-title" className="issue-title">
              <Mark tone="hint" />
              Keine gemeinsamen Zeilen gefunden – trotzdem zusammensetzen?
            </h3>
            <p className="issue-text">
              Keine Zeile steht auf beiden Bons. Meist gehören sie dann nicht zusammen.
              {!chosen.sameMerchant && chosen.merchant && r.merchant && (
                <>
                  {' '}
                  Außerdem <strong>anderer Händler</strong>: {chosen.merchant} statt {self}.
                </>
              )}
              {low.hasHeader && (
                <>
                  {' '}
                  Und <strong>{nameOf(preview.lowerReceiptId)}</strong> hat einen eigenen Kopf – also eher ein eigener Einkauf.
                </>
              )}{' '}
              Wenn doch, wird nichts ausgeblendet.
            </p>
          </section>
          {order}
          {strip}
          <AfterSum sum={preview.sumCheck} />
          <p className="dlg-note">Erst zusammensetzen, wenn du sicher bist. Rückgängig mit „Trennen“ im Bon.</p>
        </>
      )
      foot = (
        <>
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={merge}>
            Trotzdem zusammensetzen
          </button>
        </>
      )
    }
  }

  return (
    <Sheet open onClose={onClose} title="Mit anderem Bon zusammensetzen" className="bon-sh-wide" doneLabel="Schließen" foot={foot}>
      <div className={'dlg-body' + (pick ? ' has-pick' : '')}>
        <p className="dlg-this">
          <span className="label">Dieser Bon</span>
          <b>{self}</b>
          <span>{eur(bookOf(r))}</span>
          <span>{partText(r.missingPart)}</span>
          <span>{plural(r.photoCount, 'Foto', 'Fotos')}</span>
        </p>
        <section className="dlg-col dlg-pick" aria-labelledby="dlg-pick-title">
          <h3 id="dlg-pick-title" className="section-title">
            Welcher Bon gehört dazu?
          </h3>
          <p className="small muted">Passende zuerst: gleiche Zeilen, dann gleicher Händler mit fehlendem Teil, dann zur selben Zeit fotografiert.</p>
          <ErrorBox>{error}</ErrorBox>
          {!candidates ? (
            !error && <Loading />
          ) : (
            <ul className="cands">
              {shown.map((c, i) => (
                <li key={c.receiptId}>
                  <button
                    type="button"
                    className="cand"
                    aria-pressed={pick === c.receiptId}
                    onClick={() => {
                      setPick(c.receiptId)
                      setSwap(false)
                    }}
                  >
                    <span className="cand-radio" aria-hidden="true" />
                    <span className="cand-main">
                      <span className="cand-name">{c.merchant ?? 'Unbekannter Händler'}</span>
                      <span className="cand-sub">
                        {c.date && !c.dateEstimated ? dateShort(c.date) : 'ohne Datum'} · {partText(c.missingPart)}
                        {c.photoCount > 1 ? ` · ${c.photoCount} Fotos` : ''}
                      </span>
                    </span>
                    <span className="cand-sum">{eur(bookOf(c))}</span>
                    <span className={'cand-match' + (c.matchedLines ? '' : ' is-none')}>
                      {c.matchedLines ? (
                        <>
                          <SmallMark tone="ok" />
                          <b>{plural(c.matchedLines, 'gleiche Zeile', 'gleiche Zeilen')}</b>
                          {c.rejected ? <span className="cand-best">· von dir getrennt</span> : i === 0 ? <span className="cand-best">· passt am besten</span> : null}
                        </>
                      ) : (
                        <>
                          keine gleichen Zeilen{c.sameMerchant || !c.merchant || !r.merchant ? '' : ' · anderer Händler'}
                          {c.rejected ? ' · von dir getrennt' : ''}
                        </>
                      )}
                    </span>
                  </button>
                </li>
              ))}
              {list.length === 0 && <li className="muted small">Keine anderen Bons.</li>}
            </ul>
          )}
          {list.length > 5 && (
            <button type="button" className="link-button" onClick={() => setAll((a) => !a)}>
              {all ? 'Weniger zeigen' : `Alle ${list.length} Bons zeigen`}
            </button>
          )}
        </section>
        <section className="dlg-col dlg-prev" aria-labelledby="dlg-prev-title" aria-live="polite">
          <h3 id="dlg-prev-title" className="section-title">
            So wird zusammengesetzt
          </h3>
          {body}
        </section>
      </div>
    </Sheet>
  )
}
