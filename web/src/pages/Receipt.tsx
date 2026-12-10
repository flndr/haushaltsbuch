// Bon-Detail in Richtung C (docs/DESIGN.md, Abschnitt „Bereich Bon“): oben der Held mit Händler, Datum,
// Betrag und Summenprüfung, darunter eine Signal-Aktion für alles, was der Bon von dir braucht (Sheet
// „Zu klären“), dann die Positionen als Zeilen mit Kategorie-Punkt (Tippen öffnet die Zeile im Sheet) und
// zuletzt „Details“ (Angaben, Fotos, API-Kosten). Seltene Bearbeitungen liegen hinter „Mehr“ in der
// Kopfzeile. Am Desktop stehen Held und Fotos links neben den Positionen.
import { Fragment, useEffect, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import type { Category, Item, ItemPatch, Photo, ReadingDifference, ReceiptDetail, ReceiptPatch, RereadReason } from '../../../shared/types.ts'
import { api, errorText, useLoad } from '../api.ts'
import { ReceiptApiCost, usd, useReceiptCost } from '../api-cost.tsx'
import {
  KIND_LABEL,
  MERCHANT_TYPE_LABEL,
  OTHER_CATEGORY_KEY,
  categoryLookup,
  centsToInput,
  dateLong,
  parseCents,
  plural,
  type CategoryLook,
  type CategoryLookup,
} from '../format.ts'
import { HealthSelect, HealthSuggestButton, HealthSwatch, HealthUnsureTag } from '../health-ui.tsx'
import {
  compositionOrigin,
  duplicateNote,
  MergeDialog,
  PartMissingIssue,
  photoRole,
  SeamsView,
  seamMarkers,
  sortedPhotos,
  SplitView,
} from '../parts-ui.tsx'
import { openPhotoViewer } from '../photo-viewer.tsx'
import {
  CurrencyIssue,
  DateIssue,
  DuplicateIssue,
  EuroForm,
  MoneyContext,
  NotCountedTag,
  moneyOf,
  receiptFactItems,
  useMoney,
  type Money,
} from '../receipt-checks.tsx'
import {
  Amount,
  Badge,
  CategorySelect,
  CategorySwatch,
  CategoryTag,
  Disclosure,
  Dot,
  ErrorBox,
  ExcludedTag,
  FilterChip,
  Hero,
  Icon,
  InfoButton,
  InfoList,
  Loading,
  Mark,
  MoreButton,
  ReadBadge,
  SectionHead,
  Sheet,
  SignalAction,
  SignalTag,
  SuggestButton,
  Tile,
  UnsureTag,
  splitAmount,
  useLayout,
} from '../ui.tsx'
import { useMediaQuery, weekdayDate } from './Receipts.tsx'
import { PageHeader } from '../nav.tsx'
import '../styles/bon.css'

/** Ab dieser Breite stehen Held und Fotos links neben den Positionen (und die Liste ist ganz offen). */
const WIDE = '(min-width: 1000px)'
/** So viele Zeilen zeigt die Liste am Handy, bevor „Alle … zeigen“ kommt (wie die Vorlage). */
const FIRST_ROWS = 10

function blurOnEnter(e: KeyboardEvent<HTMLInputElement>) {
  if (e.key === 'Enter') e.currentTarget.blur()
}

/**
 * Menge einer Zeile mit Preis je Einheit, wie auf dem Bon gedruckt: „2 × 0,65 €“ oder „1,214 × 2,39 €“. Die
 * Lesung kennt keine Einheit (kg, Liter …), deshalb steht keine da.
 */
export function quantityText(quantity: number | null, priceCents: number, amount: (c: number) => string): string | null {
  if (quantity == null || quantity === 1 || quantity <= 0) return null
  return `${quantity.toLocaleString('de-DE', { maximumFractionDigits: 3 })} × ${amount(Math.round(priceCents / quantity))}`
}

// ---- Lesen: Kennzeichen, Lesungen je Foto ------------------------------------------------------------

/** Kennzeichen zum Lesen einer Zeile: Name vermutet, Zeichen ergänzt, andere Lesung. */
function ReadFlags({ item, difference }: { item: Item; difference: ReadingDifference | undefined }) {
  const money = useMoney()
  const flags = [
    item.nameSource === 'guess' && (
      <Badge key="guess" tone="uncertain" title="Das Modell hat den Namen aus einem Kürzel erschlossen, er ist nicht sicher.">
        Name vermutet
      </Badge>
    ),
    item.textStatus === 'inferred' && (
      <Badge key="inferred" tone="neutral" title="Ein fehlendes oder verdrucktes Zeichen wurde eindeutig ergänzt.">
        Zeichen ergänzt
      </Badge>
    ),
    difference?.kind === 'price' && difference.otherCents != null && (
      <SignalTag key="diff" title="Die zweite Lesung desselben Fotos hat hier einen anderen Preis gelesen.">
        andere Lesung: {money.signed(difference.otherCents)}
      </SignalTag>
    ),
  ].filter(Boolean)
  return flags.length > 0 ? <span className="bn-flags">{flags}</span> : null
}

const REREAD_REASON: Record<RereadReason, string> = {
  sum_mismatch: 'Summe wich ab',
  price_uncertain: 'Preis unsicher',
  total_missing: 'Summe fehlte',
}

/** Welches Modell ein Foto gelesen hat, ob nachgelesen wurde und wo sich die Lesungen unterscheiden. */
function ReadingInfo({ photo, label }: { photo: Photo; label?: string }) {
  const { signed: eurSigned } = useMoney()
  const r = photo.reading
  if (!r.model) return null
  const c = r.catchUp
  // Bei einem nachgeholten Nachlesen steht die eine Zeile schon im Text darüber.
  const diffs = c?.itemId != null ? r.differences.filter((d) => d.itemId !== c.itemId) : r.differences
  if (c && r.rereadModel) {
    const line = c.rawText ? `„${c.rawText}“` : 'diese Zeile'
    return (
      <div className="reading">
        <p className="reading-line">
          {label && <b>{label}: </b>}
          Gelesen mit <span className="reading-model">{r.model}</span>, später nachgelesen mit{' '}
          <span className="reading-model">{r.rereadModel}</span>
        </p>
        <p className="reading-line muted">
          {c.edge === 'top'
            ? 'Die erste Zeile war angeschnitten und ihr Preis unsicher; kein Foto darüber hat sie übernommen. Deshalb wurde dieses Foto später noch einmal gelesen.'
            : 'Die letzte Zeile war angeschnitten und ihr Preis unsicher; kein Foto darunter hat sie übernommen. Deshalb wurde dieses Foto später noch einmal gelesen.'}
        </p>
        {r.rereadError ? (
          <p className="reading-line">
            <SignalTag>Nachlesen fehlgeschlagen</SignalTag> Es gilt die erste Lesung.
          </p>
        ) : (
          <p className="reading-line muted">
            {c.adopted && c.secondCents != null ? (
              <>
                Für <span className="reading-raw">{line}</span> gilt der Preis der zweiten Lesung: {eurSigned(c.secondCents)}
                {c.firstCents != null && c.firstCents !== c.secondCents && <> statt {eurSigned(c.firstCents)}</>}.
              </>
            ) : (
              <>
                Für <span className="reading-raw">{line}</span> bleibt der Preis der ersten Lesung
                {c.firstCents != null && <>: {eurSigned(c.firstCents)}</>}.
              </>
            )}{' '}
            Alle anderen Zeilen stammen aus der ersten Lesung ({r.model}){diffs.length === 0 ? '.' : '. Weitere Unterschiede der zweiten Lesung:'}
          </p>
        )}
        {!r.rereadError && diffs.length > 0 && <ReadingDiffs diffs={diffs} />}
      </div>
    )
  }
  return (
    <div className="reading">
      {r.rereadModel ? (
        <p className="reading-line">
          {label && <b>{label}: </b>}
          Nachgelesen mit <span className="reading-model">{r.rereadModel}</span>
          {r.rereadReasons.length > 0 && ` (${r.rereadReasons.map((x) => REREAD_REASON[x]).join(', ')})`}
        </p>
      ) : (
        <p className="reading-line">
          {label && <b>{label}: </b>}
          Gelesen mit <span className="reading-model">{r.model}</span>
        </p>
      )}
      {r.rereadModel && !r.rereadError && (
        <p className="reading-line muted">
          {r.winner === 'reread' ? 'Es gilt die zweite Lesung' : `Es gilt die erste Lesung (${r.model})`}
          {diffs.length === 0 ? ' – beide Lesungen stimmen überein.' : '. Unterschiede:'}
        </p>
      )}
      {r.rereadError && (
        <p className="reading-line">
          <SignalTag>Nachlesen fehlgeschlagen</SignalTag> Es gilt die erste Lesung.
        </p>
      )}
      {diffs.length > 0 && <ReadingDiffs diffs={diffs} />}
    </div>
  )
}

/** Preisunterschiede zwischen der gültigen und der anderen Lesung eines Fotos. */
function ReadingDiffs({ diffs }: { diffs: ReadingDifference[] }) {
  const { signed: eurSigned } = useMoney()
  return (
    <ul className="reading-diffs" aria-label="Unterschiede zwischen den Lesungen">
      {diffs.map((d, i) => (
        <li key={i}>
          {d.kind === 'price' && (
            <>
              <span className="reading-raw">{d.rawText}</span> {eurSigned(d.cents!)} <span className="muted">statt {eurSigned(d.otherCents!)}</span>
            </>
          )}
          {d.kind === 'missing' && (
            <>
              <span className="reading-raw">{d.rawText}</span> <span className="muted">{eurSigned(d.otherCents!)} nur in der anderen Lesung</span>
            </>
          )}
          {d.kind === 'extra' && (
            <>
              <span className="reading-raw">{d.rawText}</span> <span className="muted">{eurSigned(d.cents!)} nur in dieser Lesung</span>
            </>
          )}
          {d.kind === 'total' && (
            <>
              <span className="reading-raw">Summe</span> {d.cents == null ? '–' : eurSigned(d.cents)}{' '}
              <span className="muted">statt {d.otherCents == null ? '–' : eurSigned(d.otherCents)}</span>
            </>
          )}
        </li>
      ))}
    </ul>
  )
}

// ---- Summenprüfung ---------------------------------------------------------------------------------

/** „16 Artikel, 11 Rabatte und 1 Pfandzeile“ und „61,59 € Artikel − 7,78 € Rabatte + 0,25 € Pfand“ */
function lineSummary(r: ReceiptDetail, { amount: eur }: Money): { counts: string; amounts: string | null } {
  const of = (kind: Item['kind']) => r.items.filter((i) => i.kind === kind)
  const sum = (items: Item[]) => items.reduce((n, i) => n + i.priceCents, 0)
  const articles = of('item')
  const discounts = of('discount')
  const deposits = of('deposit')
  const returns = of('deposit_return')
  const parts = [
    plural(articles.length, 'Artikel', 'Artikel'),
    discounts.length > 0 && plural(discounts.length, 'Rabatt', 'Rabatte'),
    deposits.length > 0 && plural(deposits.length, 'Pfandzeile', 'Pfandzeilen'),
    returns.length > 0 && plural(returns.length, 'Leergutzeile', 'Leergutzeilen'),
  ].filter((p): p is string => Boolean(p))
  const counts = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} und ${parts.at(-1)}` : parts[0]!
  if (discounts.length + deposits.length + returns.length === 0) return { counts, amounts: null }
  const amounts = [
    `${eur(sum(articles))} Artikel`,
    discounts.length > 0 && `− ${eur(-sum(discounts))} Rabatte`,
    deposits.length > 0 && `+ ${eur(sum(deposits))} Pfand`,
    returns.length > 0 && `− ${eur(-sum(returns))} Leergut`,
  ]
    .filter(Boolean)
    .join(' ')
  return { counts, amounts }
}

/** Ergebnis der Summenprüfung: Zeilen gegen die gedruckte Summe. */
type SumState = { kind: 'ok' } | { kind: 'diff'; diff: number } | { kind: 'none' } | { kind: 'empty' } | { kind: 'manual' }

function sumState(r: ReceiptDetail): SumState {
  if (r.items.length === 0) return { kind: 'empty' }
  // Von Hand eingetragen (PLAN.md Abschnitt 27): Es gibt keine gedruckte Summe, mit der sich vergleichen ließe.
  if (r.origin === 'manual') return { kind: 'manual' }
  if (r.printedTotalCents == null) return { kind: 'none' }
  const diff = r.itemsTotalCents - r.printedTotalCents
  return diff === 0 ? { kind: 'ok' } : { kind: 'diff', diff }
}

/**
 * „davon ausgeschlossen x € · im Haushaltsbuch y €“ – die Summenprüfung selbst vergleicht weiter
 * alle Zeilen mit der gedruckten Summe (PLAN.md Abschnitt 14).
 */
function ExcludedPart({ r }: { r: ReceiptDetail }) {
  const money = useMoney()
  if (!r.fullyExcluded && r.excludedLines.length === 0) return null
  const byId = new Map(r.items.map((it) => [it.id, it]))
  const deposit = r.excludedLines
    .filter((l) => {
      const kind = byId.get(l.itemId)?.kind
      return kind === 'deposit' || kind === 'deposit_return'
    })
    .reduce((n, l) => n + l.cents, 0)
  return (
    <p className="bn-excluded-part">
      <ExcludedTag>{r.fullyExcluded ? 'ganzer Bon' : 'davon ausgeschlossen'}</ExcludedTag>
      <span>
        {r.fullyExcluded ? 'ausgeschlossen ' : ''}
        <strong>{money.amount(r.excludedCents)}</strong>
        {deposit !== 0 && ` (mit ${money.amount(deposit)} ${deposit > 0 ? 'Pfand' : 'Leergut'})`} · im Haushaltsbuch{' '}
        <strong>{money.amount(r.itemsTotalCents - r.excludedCents)}</strong>
      </span>
    </p>
  )
}

/** Was sich an einer abweichenden Summe mit einem Tipp klären lässt (`SumBody`). */
interface SumFix {
  busy: boolean
  /** „Die Zeilen stimmen so“: ihre Summe gilt als Summe laut Bon */
  onLinesRight: () => void
  /** „Rabatte sind schon abgezogen“ (`ReceiptDetail.discountsIncluded`) */
  onDiscountsIncluded: () => void
}

/**
 * Inhalt des Sheets „Summe“: Vergleich, woraus sie besteht, doppelte und ausgeschlossene Zeilen. Weicht die Summe
 * ab, stehen darunter die Antworten: „Rabatte sind schon abgezogen“ (nur wenn die Abweichung genau die Rabatte
 * sind), „Die Zeilen stimmen so“ und „Summe laut Bon ändern“.
 */
function SumBody({ r, onEdit, fix }: { r: ReceiptDetail; onEdit: () => void; fix: SumFix }) {
  const money = useMoney()
  const s = sumState(r)
  const summary = lineSummary(r, money)
  const hidden = r.composition.sumCheck
  const manual = r.origin === 'manual'
  if (manual)
    return (
      <div className="bn-sum-body">
        <InfoList items={[['Aus den Positionen', <span className="num">{money.amount(r.itemsTotalCents)}</span>], ...(summary.amounts ? [['Positionen', summary.amounts] as [ReactNode, ReactNode]] : [])]} />
        <p className="sh-p">
          {s.kind === 'empty'
            ? 'Es ist keine Position eingetragen. Füge eine hinzu oder lösche den Eintrag.'
            : 'Von Hand eingetragen, ohne Bon: Die Summe ist die der Positionen – es gibt keine gedruckte Summe zum Vergleichen.'}
          {duplicateNote(r)}
        </p>
        <ExcludedPart r={r} />
      </div>
    )
  const items: [ReactNode, ReactNode][] = [
    ['Auf dem Bon', <span className="num">{r.printedTotalCents == null ? 'nicht gelesen' : money.amount(r.printedTotalCents)}</span>],
    ['Aus den Zeilen', <span className="num">{money.amount(r.itemsTotalCents)}</span>],
  ]
  if (s.kind === 'diff') items.push(['Unterschied', <span className="num">{money.signed(s.diff)}</span>])
  if (summary.amounts) items.push(['Zeilen', summary.amounts])
  const read = { ok: 0, uncertain: 0, unreadable: 0 }
  for (const it of r.items) read[it.readStatus]++
  items.push(['Gelesen', `${read.ok} sicher, ${read.uncertain} unsicher, ${read.unreadable} nicht lesbar`])
  if (hidden.hiddenLines > 0)
    items.push([plural(hidden.hiddenLines, 'doppelte Zeile', 'doppelte Zeilen'), <>nicht gezählt ({money.amount(hidden.hiddenCents)})</>])
  return (
    <div className="bn-sum-body">
      <InfoList items={items} />
      <p className="sh-p">
        {s.kind === 'ok' && `${summary.counts} ergeben genau die gedruckte Summe.`}
        {s.kind === 'diff' && `Die Zeilen ergeben ${money.amount(Math.abs(s.diff))} ${s.diff < 0 ? 'weniger' : 'mehr'} als die Summe laut Bon.`}
        {s.kind === 'diff' && r.missingPart === 'top' && ' Wahrscheinlich fehlt der Anfang des Bons auf einem anderen Foto.'}
        {s.kind === 'none' &&
          (r.missingPart === 'bottom' || r.missingPart === 'both'
            ? 'Auf diesem Foto steht keine Summe – vielleicht fehlt das Ende des Bons. Sonst die Summe laut Bon eintragen.'
            : 'Die Summe laut Bon eintragen, dann wird verglichen.')}
        {s.kind === 'empty' && 'Auf dem Foto wurden keine Positionen erkannt.'}
        {r.problemCount > 0 &&
          (s.kind === 'ok'
            ? ` ${plural(r.problemCount, 'Zeile ist', 'Zeilen sind')} trotzdem unsicher gelesen.`
            : ' Meist liegt es an den unsicher gelesenen Zeilen.')}
        {duplicateNote(r)}
      </p>
      <ExcludedPart r={r} />
      {s.kind === 'diff' && r.discountsIncluded && (
        <div className="bn-sum-fix">
          <p className="sh-p">
            Ohne {r.discountsIncluded.count === 1 ? 'den Rabatt' : `die ${r.discountsIncluded.count} Rabatte`} (<b>{money.amount(r.discountsIncluded.cents)}</b>) ergeben die
            Zeilen genau die Summe laut Bon. Wahrscheinlich {r.discountsIncluded.count === 1 ? 'ist er' : 'sind sie'} in den gelesenen Preisen schon abgezogen und{' '}
            {r.discountsIncluded.count === 1 ? 'zählt' : 'zählen'} doppelt.
          </p>
          <button type="button" className="btn btn-primary" disabled={fix.busy} onClick={fix.onDiscountsIncluded}>
            <Icon name="check" size={18} strokeWidth={2.6} />
            Rabatte sind schon abgezogen
          </button>
          <p className="sh-p bn-sum-fix-note">
            Die Artikel bekommen den Preis vor dem Rabatt, {r.discountsIncluded.count === 1 ? 'der Rabatt bleibt' : 'die Rabatte bleiben'} stehen – dann zählt der Bon mit{' '}
            {money.amount(r.printedTotalCents!)}.
          </p>
        </div>
      )}
      {s.kind !== 'ok' && (
        <div className="bn-sum-actions">
          {s.kind === 'diff' && (
            <button type="button" className="btn" disabled={fix.busy} onClick={fix.onLinesRight}>
              Die Zeilen stimmen so ({money.amount(r.itemsTotalCents)})
            </button>
          )}
          <button type="button" className="btn" onClick={onEdit}>
            Summe laut Bon {r.printedTotalCents == null ? 'eintragen' : 'ändern'}
          </button>
        </div>
      )}
    </div>
  )
}

/** Fläche „Summe stimmt“ im Helden; Tippen öffnet die Rechnung im Sheet. */
function SumFill({ r, onClick }: { r: ReceiptDetail; onClick: () => void }) {
  const money = useMoney()
  const s = sumState(r)
  let mark: ReactNode
  let title: string
  let sub: string
  if (s.kind === 'manual') {
    // kein Zeichen für „geprüft“: ein Stift statt des Hakens
    mark = (
      <span className="bn-sumfill-pen" aria-hidden="true">
        <Icon name="pen" size={18} />
      </span>
    )
    title = 'Von Hand eingetragen'
    sub = `Ohne Bon · Summe aus ${plural(r.items.length, 'Position', 'Positionen')}`
  } else if (s.kind === 'ok') {
    mark = <Mark tone="ok" />
    title = 'Summe stimmt'
    sub = `Gelesen und gedruckt: ${money.amount(r.printedTotalCents!)}`
  } else if (r.missingPart) {
    mark = <Mark tone="hint" />
    title = 'Teil fehlt?'
    sub =
      s.kind === 'diff'
        ? `Auf dem Bon ${money.amount(r.printedTotalCents!)} · aus den Zeilen ${money.amount(r.itemsTotalCents)}`
        : `Keine Summe auf dem Foto · aus den Zeilen ${money.amount(r.itemsTotalCents)}`
  } else if (s.kind === 'diff') {
    mark = <Mark tone="hint" />
    title = `Summe weicht um ${money.amount(Math.abs(s.diff))} ab`
    sub = `Auf dem Bon ${money.amount(r.printedTotalCents!)} · aus den Zeilen ${money.amount(r.itemsTotalCents)}`
  } else if (s.kind === 'none') {
    mark = <Mark tone="hint" />
    title = 'Keine Summe gelesen'
    sub = `Aus den Zeilen ${money.amount(r.itemsTotalCents)}`
  } else {
    mark = <Mark tone="hint" />
    title = r.origin === 'manual' ? 'Keine Positionen eingetragen' : 'Keine Positionen erkannt'
    sub = r.origin === 'manual' ? 'Position hinzufügen oder Eintrag löschen' : 'Position von Hand hinzufügen oder Bon löschen'
  }
  return (
    <button type="button" className="hero-fill bn-sumfill" aria-haspopup="dialog" onClick={onClick}>
      {mark}
      <span className="bn-sumfill-t">
        {title}
        <small>{sub}</small>
      </span>
      <Icon name="chevRight" size={18} />
    </button>
  )
}

// ---- Held -------------------------------------------------------------------------------------------

/** Kleiner Stapel der Fotos oben rechts im Helden (wie die Vorlage); Tippen öffnet den Fotobetrachter. */
function ThumbStack({ photos, title }: { photos: Photo[]; title: string }) {
  if (photos.length === 0) return null
  return (
    <button
      type="button"
      className="bn-thumbs"
      aria-label={photos.length > 1 ? `${photos.length} Fotos ansehen` : 'Foto ansehen'}
      onClick={(e) =>
        openPhotoViewer(
          photos.map((p, k) => ({ src: p.imageUrl, label: title, alt: `Foto ${k + 1} des Bons` })),
          0,
          e.currentTarget,
        )
      }
    >
      {photos.slice(0, 2).map((p) => (
        <span key={p.id} className="bn-thumb">
          <img src={p.previewUrl} alt="" />
        </span>
      ))}
      {photos.length > 1 && (
        <span className="bn-thumb-n" aria-hidden="true">
          {photos.length}
        </span>
      )}
    </button>
  )
}

function BonHero({
  r,
  photos,
  busy,
  onSum,
  onInclude,
}: {
  r: ReceiptDetail
  photos: Photo[]
  busy: boolean
  onSum: () => void
  onInclude: () => void
}) {
  const money = useMoney()
  const title = r.merchant ?? 'Unbekannter Händler'
  const total = r.printedTotalCents ?? r.itemsTotalCents
  const whole = splitAmount(total)[0]
  const estimated = r.dateIssue === 'missing'
  const when = [
    r.date ? `${weekdayDate(r.date)}${estimated ? ' (geschätzt)' : ''}` : 'ohne Datum',
    r.time,
    plural(r.itemCount, 'Position', 'Positionen'),
  ]
    .filter(Boolean)
    .join(' · ')
  const partly = !r.fullyExcluded && r.excludedCents !== 0
  const converted = r.currency && r.currency !== 'EUR' && r.euroCents != null && r.originalTotalCents != null
  return (
    <Hero
      className="bn-hero"
      ariaLabel={`Bon ${title}`}
      top={
        <div className="bn-hero-head">
          <div className="bn-hero-name">
            <h1 className="bn-merchant">{title}</h1>
            <p className="bn-when">{when}</p>
          </div>
          <ThumbStack photos={photos} title={title} />
        </div>
      }
    >
      <p className="hero-big" style={{ '--n': whole.length + (money.euro ? 0 : 2) } as CSSProperties}>
        <Amount cents={total} unit={money.unit} />
      </p>
      {(r.fullyExcluded || partly || !r.counted || converted) && (
        <div className="bn-hero-notes">
          {r.fullyExcluded && (
            <p className="hero-sent bn-hero-line">
              <ExcludedTag size="md">Ganzer Bon ausgeschlossen</ExcludedTag>
              {r.excluded ? (
                <button type="button" className="btn btn-small" disabled={busy} onClick={onInclude}>
                  Wieder einbeziehen
                </button>
              ) : (
                <span>alle Artikel einzeln ausgeschlossen</span>
              )}
            </p>
          )}
          {partly && (
            <p className="hero-sent">
              davon <b>{money.amount(r.excludedCents)}</b> ausgeschlossen · im Haushaltsbuch <b>{money.amount(r.itemsTotalCents - r.excludedCents)}</b>
            </p>
          )}
          {!r.counted && (
            <p className="hero-sent bn-hero-line">
              <NotCountedTag r={r} size="md" />
              <span>{r.reasons.includes('duplicate') ? 'bis du entscheidest' : 'bis der Euro-Betrag eingetragen ist'}</span>
            </p>
          )}
          {converted && (
            <p className="hero-sent">
              Bezahlt in {r.currency}: <b>{`${splitAmount(r.originalTotalCents!).join(',')} ${r.currency}`}</b>
            </p>
          )}
        </div>
      )}
      <SumFill r={r} onClick={onSum} />
    </Hero>
  )
}

// ---- Was der Bon von dir braucht -----------------------------------------------------------------------

type TaskKey = 'duplicate' | 'currency' | 'date' | 'part' | 'sum' | 'lines' | 'open'
interface Task {
  key: TaskKey
  title: string
  sub: string
  count?: number
}

const PART_TEXT = { top: 'Oben fehlt der Kopf', bottom: 'Unten fehlt die Summe', both: 'Kopf und Summe fehlen' } as const

function bonTasks(r: ReceiptDetail, problems: Item[], open: Item[], money: Money): Task[] {
  const tasks: Task[] = []
  if (r.reasons.includes('duplicate') && r.duplicate)
    tasks.push({ key: 'duplicate', title: r.duplicate.match === 'sure' ? 'Doppelt' : 'Doppelt?', sub: 'Zählt nicht mit, bis du entscheidest' })
  if (r.reasons.includes('foreign_currency'))
    tasks.push({ key: 'currency', title: 'Nicht in Euro', sub: `Beträge in ${r.currency} – Euro-Betrag eintragen` })
  if (r.dateIssue === 'missing') tasks.push({ key: 'date', title: 'Datum fehlt', sub: `Gezählt am ${dateLong(r.date)} – geschätzt` })
  else if (r.dateIssue === 'uncertain') tasks.push({ key: 'date', title: 'Datum unsicher', sub: `Auf dem Bon: ${r.dateText ?? dateLong(r.date)}` })
  else if (r.dateIssue === 'implausible') tasks.push({ key: 'date', title: 'Datum unplausibel', sub: `Auf dem Bon: ${r.dateText ?? '–'}` })
  if (r.missingPart) tasks.push({ key: 'part', title: 'Teil fehlt?', sub: PART_TEXT[r.missingPart] })
  else {
    const s = sumState(r)
    if (s.kind === 'diff')
      tasks.push({ key: 'sum', title: 'Summe weicht ab', sub: `Auf dem Bon ${money.amount(r.printedTotalCents!)}, aus den Zeilen ${money.amount(r.itemsTotalCents)}` })
    else if (s.kind === 'none') tasks.push({ key: 'sum', title: 'Keine Summe gelesen', sub: 'Summe laut Bon eintragen' })
  }
  if (problems.length > 0) {
    const first = problems[0]!
    tasks.push({
      key: 'lines',
      count: problems.length,
      title: problems.length === 1 ? 'Zeile unsicher' : 'Zeilen unsicher',
      sub: `„${first.rawText || first.name}“${first.note ? ` – ${first.note}` : ''}${problems.length > 1 ? ` und ${problems.length - 1} weitere` : ''}`,
    })
  }
  if (open.length > 0) {
    tasks.push({
      key: 'open',
      count: open.length,
      title: open.length === 1 ? 'Position offen' : 'Positionen offen',
      sub: open
        .slice(0, 2)
        .map((it) => it.name || it.rawText)
        .join(', ') + (open.length > 2 ? ' …' : ''),
    })
  }
  return tasks
}

// ---- Positionen --------------------------------------------------------------------------------------

/** Wie eine Zeile zum Haushaltsbuch steht: zählt, ganz ausgeschlossen oder anteilig (Bon-Rabatt). */
interface LineExclusion {
  /** ganze Zeile zählt nicht */
  full: boolean
  /** ausgeschlossener Teil bei anteiligem Bon-Rabatt (sonst 0) */
  partCents: number
  /** Schalter „Ganzen Bon ausschließen“ ist an: einzelne Zeilen lassen sich dann nicht umschalten */
  receiptSwitch: boolean
}

/** Alles, was die Zeilen eines Bons übereinander wissen (Rabatte am Artikel, Nummern, Lesungen …). */
interface LineModel {
  cat: CategoryLookup
  byId: Map<number, Item>
  childrenOf: Map<number, Item[]>
  isChild: (it: Item) => boolean
  exclusionOf: (it: Item) => LineExclusion
  isOpen: (it: Item) => boolean
  differences: Map<number, ReadingDifference>
  /** der ganze Bon zählt nicht (Schalter oder alle Artikel ausgeschlossen) */
  bonExcluded: boolean
}

/** Unterzeile einer Zeile: Kategorie, Menge, Rabatt, Pfand, Gesundheit und was unsicher ist. */
function LineSub({ item, m }: { item: Item; m: LineModel }) {
  const money = useMoney()
  const bits: ReactNode[] = []
  const excl = m.exclusionOf(item)
  const kids = m.childrenOf.get(item.id) ?? []
  if (item.kind === 'item') {
    const look = m.cat(item.categoryId)
    // Ist der ganze Bon ausgeschlossen, sagt das der Held; die Zeilen sind nur leiser.
    if (excl.full && (look.excluded || !m.bonExcluded)) bits.push(<ExcludedTag key="x">{look.excluded ? 'Ausgeschlossen' : 'Bon ausgeschlossen'}</ExcludedTag>)
    else if (item.categoryId === null && item.suggestedCategoryId !== null) {
      const sug = m.cat(item.suggestedCategoryId)
      bits.push(
        <UnsureTag key="c" swatch={<CategorySwatch look={sug} size={10} />}>
          {sug.name}
        </UnsureTag>,
      )
    } else bits.push(<span key="c">{look.name}</span>)
    const q = quantityText(item.quantity, item.priceCents, money.amount)
    if (q) bits.push(<span key="q">{q}</span>)
    const disc = kids.filter((c) => c.kind === 'discount').reduce((n, c) => n + c.priceCents, 0)
    if (disc < 0) bits.push(<span key="d">Rabatt {money.signed(disc)}</span>)
    const dep = kids.filter((c) => c.kind === 'deposit').reduce((n, c) => n + c.priceCents, 0)
    if (dep > 0) bits.push(<span key="p">Pfand {money.amount(dep)}</span>)
    if (item.health === 'not_preferred')
      bits.push(
        <span key="h" className="bn-hn">
          <HealthSwatch health="not_preferred" size={9} />
          Nicht bevorzugt
        </span>,
      )
    else if (item.health === null && item.suggestedHealth !== null && !look.excluded) bits.push(<HealthUnsureTag key="h" suggested={item.suggestedHealth} confidence={item.healthConfidence} />)
  } else {
    bits.push(<span key="raw" className="bn-sub-raw">{item.rawText}</span>)
    if (item.kind === 'deposit' || item.kind === 'deposit_return') bits.push(<span key="e">zählt nicht als Ausgabe</span>)
    else if (item.linkScope === 'receipt')
      bits.push(<span key="e">{excl.full ? 'ausgeschlossen' : 'anteilig auf alle Artikel'}</span>)
    else if (item.linkScope === 'open' || item.parentId === null) bits.push(<Badge key="e" tone="uncertain">Zuordnung offen</Badge>)
  }
  if (item.nameSource === 'guess') bits.push(<Badge key="g" tone="uncertain">Name vermutet</Badge>)
  if (item.readStatus !== 'ok') bits.push(<ReadBadge key="r" status={item.readStatus} />)
  const kidProblem = kids.find((c) => c.readStatus !== 'ok')
  if (kidProblem) bits.push(<Badge key="kr" tone="uncertain">{KIND_LABEL[kidProblem.kind]} unsicher</Badge>)
  const diff = m.differences.get(item.id)
  if (diff?.kind === 'price' && diff.otherCents != null) bits.push(<SignalTag key="df">Preis prüfen</SignalTag>)
  return (
    <>
      {bits.flatMap((b, i) => (i ? [<span key={`s${i}`} className="bn-sep" aria-hidden="true">{' · '}</span>, b] : [b]))}
    </>
  )
}

/** Titel einer Rabatt-, Pfand- oder Leergutzeile, die nicht unter einem Artikel steht. */
function kindTitle(item: Item): string {
  if (item.kind === 'deposit_return') return 'Leergut'
  if (item.kind === 'deposit') return 'Pfand'
  if (item.linkScope === 'receipt') return 'Rabatt auf den Einkauf'
  return 'Rabatt'
}

/** Eine Zeile der Liste (Knopf): Farbpunkt, Name, Unterzeile, Preis wie auf dem Bon. */
function LineRow({ item, m, onOpen }: { item: Item; m: LineModel; onOpen: (id: number) => void }) {
  const money = useMoney()
  const excl = m.exclusionOf(item)
  const name = item.kind === 'item' ? item.name || item.rawText || 'Position' : kindTitle(item)
  const look: CategoryLook | null = item.kind === 'item' ? (excl.full ? { ...m.cat(item.categoryId), excluded: true, unclassified: false } : m.cat(item.categoryId)) : null
  return (
    <button
      type="button"
      className={'row bn-row' + (excl.full ? ' is-excluded' : '') + (item.kind !== 'item' ? ' is-kind' : '')}
      aria-haspopup="dialog"
      onClick={() => onOpen(item.id)}
    >
      {item.kind === 'item' ? <Dot look={look} /> : <span className="bn-nodot" aria-hidden="true" />}
      <span>
        <span className="r-name">{name}</span>
        <span className="r-sub">
          <LineSub item={item} m={m} />
        </span>
      </span>
      <span className="r-amt">{money.amount(item.priceCents)}</span>
    </button>
  )
}

type LineFilter = 'all' | 'problem' | 'open' | 'excluded'

/**
 * Kacheln der Kategorien dieses Bons wie in der Vorlage: die vier größten als Flächen in der Kategoriefarbe
 * (unklassifiziert gestrichelt), bezahlt nach Rabatten am Artikel. Alle Kategorien stehen in den Zeilen.
 */
function CategoryTiles({ r, m }: { r: ReceiptDetail; m: LineModel }) {
  const money = useMoney()
  const sums = new Map<number | null, number>()
  for (const it of r.items) {
    if (it.kind !== 'item' || m.exclusionOf(it).full) continue
    const disc = (m.childrenOf.get(it.id) ?? []).filter((c) => c.kind === 'discount').reduce((n, c) => n + c.priceCents, 0)
    sums.set(it.categoryId, (sums.get(it.categoryId) ?? 0) + it.priceCents + disc)
  }
  const list = [...sums.entries()]
    .map(([id, cents]) => ({ look: m.cat(id), cents }))
    .sort((a, b) => b.cents - a.cents)
    .slice(0, 4)
  if (list.length === 0) return null
  return (
    <div className="tiles tiles-s bn-tiles">
      {list.map((t) => (
        <Tile key={t.look.id ?? 'none'} look={t.look} name={t.look.name} value={<Amount cents={t.cents} unit={money.unit} />} />
      ))}
    </div>
  )
}

// ---- Eine Zeile bearbeiten (Sheet) -------------------------------------------------------------------

function PriceField({ item, label, onPatch }: { item: Item; label: string; onPatch: (patch: ItemPatch) => void }) {
  const money = useMoney()
  const [price, setPrice] = useState(centsToInput(item.priceCents))
  const [invalid, setInvalid] = useState(false)
  useEffect(() => {
    setPrice(centsToInput(item.priceCents))
    setInvalid(false)
  }, [item.priceCents])

  function save() {
    const cents = parseCents(price)
    if (cents == null) return setInvalid(true)
    setInvalid(false)
    if (cents !== item.priceCents) onPatch({ priceCents: cents })
    else setPrice(centsToInput(cents))
  }

  return (
    <label className="field bn-price-field">
      <span className="field-label">Preis ({money.unit})</span>
      <input
        className="input input-num"
        inputMode="decimal"
        aria-label={`Preis für ${label}`}
        aria-invalid={invalid || undefined}
        value={price}
        placeholder="0,00"
        onChange={(e) => setPrice(e.target.value)}
        onBlur={save}
        onKeyDown={blurOnEnter}
      />
      {invalid && (
        <span className="field-error">
          <Icon name="bang" size={12} strokeWidth={2.8} /> Betrag wie 2,99 eingeben
        </span>
      )}
    </label>
  )
}

function NameField({ item, onPatch }: { item: Item; onPatch: (patch: ItemPatch) => void }) {
  const [name, setName] = useState(item.name)
  useEffect(() => setName(item.name), [item.name])
  function save() {
    const v = name.trim()
    if (!v) return setName(item.name)
    if (v !== item.name) onPatch({ name: v })
  }
  return (
    <label className="field bn-name-field">
      <span className="field-label">Name</span>
      <input className="input" aria-label={`Name für ${item.rawText}`} value={name} onChange={(e) => setName(e.target.value)} onBlur={save} onKeyDown={blurOnEnter} />
    </label>
  )
}

/** „Auf dem Bon“: der Text wie gedruckt (Helix Mono), Hinweis des Modells, Lesestatus mit „passt so“. */
function PrintedLine({ item, m, busy, onPatch }: { item: Item; m: LineModel; busy: boolean; onPatch: (p: ItemPatch) => void }) {
  const problem = item.readStatus !== 'ok'
  return (
    <div className="bn-printed">
      <span className="bn-printed-cap">Auf dem Bon</span>
      <span className="bn-printed-raw">{item.rawText || '–'}</span>
      {item.note && <span className="bn-printed-note">„{item.note}“</span>}
      <span className="bn-printed-flags">
        <ReadBadge status={item.readStatus} />
        <ReadFlags item={item} difference={m.differences.get(item.id)} />
        {problem && (
          <button type="button" className="btn btn-small" disabled={busy} onClick={() => onPatch({ readStatus: 'ok' })}>
            <Icon name="ok" size={13} strokeWidth={2.8} />
            passt so
          </button>
        )}
      </span>
    </div>
  )
}

function DeleteLine({ label, busy, onDelete }: { label: string; busy: boolean; onDelete: () => void }) {
  const [ask, setAsk] = useState(false)
  if (!ask) {
    return (
      <button type="button" className="btn btn-quiet bn-danger" disabled={busy} onClick={() => setAsk(true)}>
        <Icon name="trash" size={18} strokeWidth={2} />
        Zeile löschen
      </button>
    )
  }
  return (
    <div className="bn-confirm" role="group" aria-label={`„${label}“ löschen?`}>
      <p>„{label}“ löschen? Die Summe der Zeilen ändert sich.</p>
      <div className="bn-confirm-btns">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={onDelete}>
          Löschen
        </button>
        <button type="button" className="btn" onClick={() => setAsk(false)}>
          Abbrechen
        </button>
      </div>
    </div>
  )
}

/** Artikel bearbeiten: Name, Preis, Kategorie und Gesundheit mit „merken“, Ausschließen, Löschen. */
function ArticleEdit({
  item,
  m,
  categories,
  busy,
  onPatch,
  onDelete,
  onOpen,
}: {
  item: Item
  m: LineModel
  categories: Category[]
  busy: boolean
  onPatch: (p: ItemPatch) => void
  onDelete: () => void
  onOpen: (id: number) => void
}) {
  const money = useMoney()
  const [rememberChoice, setRememberChoice] = useState<boolean | null>(null)
  const label = item.name || item.rawText || 'Position'
  const excl = m.exclusionOf(item)
  const look = m.cat(item.categoryId)
  const ownExclusion = look.excluded
  const kids = m.childrenOf.get(item.id) ?? []
  const disc = kids.filter((c) => c.kind === 'discount').reduce((n, c) => n + c.priceCents, 0)
  const canRemember = !ownExclusion
  const rememberFor = (target: number | null) => rememberChoice ?? m.cat(target).key !== OTHER_CATEGORY_KEY
  const setCategory = (categoryId: number | null) => {
    const t = m.cat(categoryId)
    // „Ausgeschlossen“ wird nie gemerkt, Unklassifiziert auch nicht (PLAN.md Abschnitt 14)
    onPatch(categoryId === null || t.excluded ? { categoryId } : { categoryId, remember: rememberFor(categoryId) })
  }
  return (
    <div className="bn-edit">
      <PrintedLine item={item} m={m} busy={busy} onPatch={onPatch} />
      <div className="bn-edit-fields">
        <NameField item={item} onPatch={onPatch} />
        <PriceField item={item} label={label} onPatch={onPatch} />
      </div>
      {kids.length > 0 && (
        <div className="bn-kids">
          {disc < 0 && (
            <p className="bn-paid">
              {money.amount(item.priceCents)} − {money.amount(-disc)} Rabatt = <strong>{money.amount(item.priceCents + disc)} bezahlt</strong>
            </p>
          )}
          <ul className="list bn-kid-list">
            {kids.map((k) => (
              <li key={k.id}>
                <button type="button" className="row row-plain bn-kid" onClick={() => onOpen(k.id)}>
                  <span>
                    <span className="r-name">
                      <Icon name="child" size={14} strokeWidth={2.2} /> {KIND_LABEL[k.kind]}
                    </span>
                    <span className="r-sub">
                      {k.rawText}
                      {k.readStatus !== 'ok' && (
                        <>
                          {' · '}
                          <ReadBadge status={k.readStatus} />
                        </>
                      )}
                    </span>
                  </span>
                  <span className="r-amt">{money.signed(k.priceCents)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="bn-edit-group">
        <span className="field-label">Kategorie</span>
        <div className="bn-pick-row">
          <CategorySelect
            value={item.categoryId}
            categories={categories}
            cat={m.cat}
            label={`Kategorie für ${label}`}
            disabled={busy}
            variant="field"
            onChange={setCategory}
          />
          {item.categoryId === null && item.suggestedCategoryId !== null && (
            <SuggestButton
              swatch={<CategorySwatch look={m.cat(item.suggestedCategoryId)} size={11} />}
              label={m.cat(item.suggestedCategoryId).name}
              confidence={item.confidence}
              disabled={busy}
              ariaLabel={`Vorschlag „${m.cat(item.suggestedCategoryId).name}“ für ${label} übernehmen`}
              onAccept={() => setCategory(item.suggestedCategoryId)}
            />
          )}
          {excl.full && !ownExclusion && <ExcludedTag>Bon ausgeschlossen</ExcludedTag>}
        </div>
      </div>
      <div className="bn-edit-group">
        <span className="field-label">Gesundheit</span>
        <div className="bn-pick-row">
          <HealthSelect
            value={item.health}
            uncertain={item.health === null && item.suggestedHealth !== null}
            label={`Gesundheit für ${label}`}
            disabled={busy}
            onChange={(health) => onPatch({ health, remember: rememberChoice ?? true })}
          />
          {item.health === null && item.suggestedHealth !== null && !ownExclusion && (
            <HealthSuggestButton
              suggested={item.suggestedHealth}
              confidence={item.healthConfidence}
              name={label}
              disabled={busy}
              onAccept={() => onPatch({ health: item.suggestedHealth, remember: rememberChoice ?? true })}
            />
          )}
        </div>
      </div>
      <label className="check bn-remember">
        <input
          type="checkbox"
          checked={canRemember && (rememberChoice ?? look.key !== OTHER_CATEGORY_KEY)}
          disabled={!canRemember}
          onChange={(e) => setRememberChoice(e.target.checked)}
        />
        <span>
          Für „{item.rawText || label}“ merken
          <small>Gilt dann auch für künftige Bons mit diesem Text („Sonstiges“ nur, wenn du es hier ankreuzt)</small>
        </span>
      </label>
      <div className="bn-edit-actions">
        {!excl.receiptSwitch && (
          <button type="button" className={'btn' + (ownExclusion ? ' btn-primary' : '')} disabled={busy} onClick={() => onPatch({ excluded: !ownExclusion })}>
            <Icon name="excluded" size={16} strokeWidth={2.4} />
            {ownExclusion ? 'Wieder einbeziehen' : 'Ausschließen'}
          </button>
        )}
        <Link className="btn" to={`/positionen/${item.id}`}>
          Frühere Käufe und mehr
          <Icon name="chevRight" size={16} strokeWidth={2.4} />
        </Link>
      </div>
      <DeleteLine label={label} busy={busy} onDelete={onDelete} />
    </div>
  )
}

/** Rabatt, Pfand oder Leergut bearbeiten: Betrag, Zuordnung zum Artikel, „passt so“, Löschen. */
function LinkedEdit({
  item,
  m,
  articles,
  busy,
  onPatch,
  onDelete,
  onOpen,
}: {
  item: Item
  m: LineModel
  articles: Item[]
  busy: boolean
  onPatch: (p: ItemPatch) => void
  onDelete: () => void
  onOpen: (id: number) => void
}) {
  const money = useMoney()
  const label = item.name || item.rawText || 'Zeile'
  const parent = item.parentId != null ? (m.byId.get(item.parentId) ?? null) : null
  const child = parent !== null && item.linkScope === 'item'
  const linkable = item.kind === 'discount' || item.kind === 'deposit'
  const choice = item.linkSource === 'user' ? (item.linkScope === 'receipt' ? 'receipt' : String(item.parentId)) : 'auto'
  const excl = m.exclusionOf(item)
  const parentLook = parent ? m.cat(parent.categoryId) : null

  let effect: ReactNode
  if (excl.full && (item.kind === 'deposit' || item.kind === 'deposit_return')) {
    effect = (
      <>
        <ExcludedTag /> {child && parentLook?.excluded ? 'mit dem Artikel, ' : ''}nicht im Pfand-Saldo
      </>
    )
  } else if (item.kind === 'deposit' || item.kind === 'deposit_return') effect = 'Zählt nicht als Ausgabe, sondern im Pfand-Saldo.'
  else if (child) {
    effect = (
      <>
        Zählt wie der Artikel: <CategoryTag look={parentLook!} />
        {excl.full && !parentLook!.excluded && <ExcludedTag />}
      </>
    )
  } else if (item.linkScope === 'receipt') {
    effect = (
      <>
        {excl.full ? <ExcludedTag /> : 'Anteilig auf alle Artikel verteilt.'}
        {excl.partCents !== 0 && ` Davon ${money.amount(-excl.partCents)} auf Ausgeschlossenes.`}
      </>
    )
  } else if (excl.full) effect = <ExcludedTag />
  else effect = <Badge tone="uncertain">Zuordnung offen – zählt bis zur Antwort als offen</Badge>

  return (
    <div className="bn-edit">
      <PrintedLine item={item} m={m} busy={busy} onPatch={onPatch} />
      <p className="bn-effect">{effect}</p>
      {child && (
        <button type="button" className="row row-plain bn-parent" onClick={() => onOpen(parent.id)}>
          <span>
            <span className="r-sub">Gehört zu</span>
            <span className="r-name">{parent.name || parent.rawText}</span>
          </span>
          <span className="r-amt">{money.amount(parent.priceCents)}</span>
        </button>
      )}
      <div className="bn-edit-fields">
        <PriceField item={item} label={label} onPatch={onPatch} />
        {linkable && (
          <label className="field">
            <span className="field-label">Zuordnung</span>
            <span className="link-pick">
              <span className="link-pick-face" aria-hidden="true">
                {choice === 'auto' ? 'Automatisch' : choice === 'receipt' ? 'Ganzer Einkauf' : `auf ${parent?.name || parent?.rawText || 'Artikel'}`}
                {item.linkSource === 'user' && <small>von dir</small>}
                <Icon name="chevDown" size={14} strokeWidth={2.6} />
              </span>
              <select
                className="link-pick-select"
                aria-label={`Zuordnung für ${label}`}
                value={choice}
                disabled={busy}
                onChange={(e) => {
                  const v = e.target.value
                  onPatch({ link: v === 'auto' ? { scope: 'auto' } : v === 'receipt' ? { scope: 'receipt' } : { scope: 'item', parentId: Number(v) } })
                }}
              >
                <option value="auto">Automatisch zuordnen</option>
                {articles.map((a) => (
                  <option key={a.id} value={a.id}>
                    auf {a.name || a.rawText} ({money.amount(a.priceCents)})
                  </option>
                ))}
                {item.kind === 'discount' && <option value="receipt">ganzer Einkauf</option>}
              </select>
            </span>
          </label>
        )}
      </div>
      <DeleteLine label={label} busy={busy} onDelete={onDelete} />
    </div>
  )
}

// ---- Formulare: Angaben, Position hinzufügen ------------------------------------------------------------

function MetaForm({ r, busy, focusTotal, onSave }: { r: ReceiptDetail; busy: boolean; focusTotal: boolean; onSave: (p: ReceiptPatch) => void }) {
  const money = useMoney()
  const [merchant, setMerchant] = useState(r.merchant ?? '')
  const [date, setDate] = useState(r.date ?? '')
  const [total, setTotal] = useState(centsToInput(r.printedTotalCents))
  const [invalid, setInvalid] = useState(false)
  const manual = r.origin === 'manual'
  const totalRef = useRef<HTMLInputElement>(null)
  // „Summe laut Bon ändern“ / „Der Bon ist vollständig“: Fokus ins Feld, nachdem das Sheet geöffnet ist
  useEffect(() => {
    if (!focusTotal) return
    const t = window.setTimeout(() => {
      totalRef.current?.focus()
      totalRef.current?.select()
    }, 60)
    return () => window.clearTimeout(t)
  }, [focusTotal])

  function submit(e: FormEvent) {
    e.preventDefault()
    const patch: ReceiptPatch = {}
    const m = merchant.trim() || null
    if (m !== r.merchant) patch.merchant = m
    const d = date || null
    if (d !== r.date) patch.date = d
    const t = total.trim() ? parseCents(total) : null
    if (total.trim() && t == null) return setInvalid(true)
    setInvalid(false)
    if (t !== r.printedTotalCents) patch.printedTotalCents = t
    if (Object.keys(patch).length) onSave(patch)
  }

  return (
    <form className="bn-form" onSubmit={submit}>
      <label className="field">
        <span className="field-label">Händler</span>
        <input className="input" value={merchant} onChange={(e) => setMerchant(e.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">
          Datum
          {r.dateIssue && <Badge tone="uncertain">{r.dateIssue === 'missing' ? 'geschätzt' : 'unsicher'}</Badge>}
        </span>
        {/* Ein Eintrag von Hand braucht ein Datum (kein Foto, aus dem es sich schätzen ließe) und hat keine Summe laut Bon. */}
        <input className="input" type="date" required={manual} value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      {!manual && (
        <label className="field">
          <span className="field-label">Summe laut Bon ({money.unit})</span>
          <input
            id={`meta-${r.id}-total`}
            className="input input-num"
            inputMode="decimal"
            placeholder="0,00"
            ref={totalRef}
            aria-invalid={invalid || undefined}
            value={total}
            onChange={(e) => setTotal(e.target.value)}
          />
          {invalid && (
            <span className="field-error">
              <Icon name="bang" size={12} strokeWidth={2.8} /> Betrag wie 23,91 eingeben
            </span>
          )}
        </label>
      )}
      <button type="submit" className="btn btn-primary btn-big" disabled={busy}>
        Angaben speichern
      </button>
    </form>
  )
}

function AddItemForm({
  categories,
  cat: lookup,
  busy,
  onAdd,
}: {
  categories: Category[]
  cat: CategoryLookup
  busy: boolean
  onAdd: (name: string, cents: number, cat: number | null) => Promise<boolean>
}) {
  const money = useMoney()
  const [name, setName] = useState('')
  const [price, setPrice] = useState('')
  const [cat, setCat] = useState<number | null>(null)
  const [invalid, setInvalid] = useState(false)
  const [added, setAdded] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const cents = parseCents(price)
    if (!name.trim() || cents == null) return setInvalid(true)
    setInvalid(false)
    if (await onAdd(name.trim(), cents, cat)) {
      setAdded(`${name.trim()} (${money.amount(cents)}) ist hinzugefügt.`)
      setName('')
      setPrice('')
      setCat(null)
    }
  }

  return (
    <form className="bn-form" onSubmit={submit}>
      <label className="field">
        <span className="field-label">Name</span>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">Preis ({money.unit})</span>
        <input className="input input-num" inputMode="decimal" placeholder="0,00" value={price} onChange={(e) => setPrice(e.target.value)} />
      </label>
      <div className="field">
        <span className="field-label">Kategorie</span>
        <CategorySelect value={cat} categories={categories} cat={lookup} onChange={setCat} label="Kategorie" variant="field" />
      </div>
      {invalid && (
        <p className="field-error">
          <Icon name="bang" size={12} strokeWidth={2.8} /> Bitte Name und Preis (z. B. 2,99) eingeben.
        </p>
      )}
      <button type="submit" className="btn btn-primary btn-big" disabled={busy}>
        <Icon name="plus" size={18} strokeWidth={2.4} />
        Hinzufügen
      </button>
      <p className="sh-p" role="status">
        {added}
      </p>
    </form>
  )
}

// ---- Seite ---------------------------------------------------------------------------------------------

type SheetKind =
  | { kind: 'more' }
  | { kind: 'tasks' }
  | { kind: 'sum' }
  | { kind: 'meta'; focusTotal?: boolean }
  | { kind: 'add' }
  | { kind: 'merge'; preselect?: number }
  | { kind: 'seams' }
  | { kind: 'split' }

export default function ReceiptPage() {
  const id = Number(useParams().id)
  const navigate = useNavigate()
  const { refreshOpen } = useLayout()
  const wide = useMediaQuery(WIDE)
  const load = useLoad(() => Promise.all([api.receipt(id), api.categories()]), [id])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [splitInto, setSplitInto] = useState<{ receiptId: number; photo: number } | null>(null)
  const [filter, setFilter] = useState<LineFilter>('all')
  const [allRows, setAllRows] = useState(false)
  const [sheet, setSheet] = useState<SheetKind | null>(null)
  // Zeile im Sheet; kann über „Zu klären“ liegen
  const [lineId, setLineId] = useState<number | null>(null)
  const [deleteAsk, setDeleteAsk] = useState(false)
  // Hinweis nach dem Zusammensetzen (aus „Prüfen“ über die Adresse, sonst aus dem Sheet)
  const location = useLocation()
  const [joined, setJoined] = useState<{ linkId?: number; lines: number } | null>(
    () => (location.state as { joined?: { linkId: number; lines: number } } | null)?.joined ?? null,
  )
  const suggestionKey = load.data?.[0].composition.suggestedLinkIds.join(',') ?? ''
  const partners = useLoad(() => (suggestionKey ? api.links('suggested') : Promise.resolve([])), [suggestionKey])

  useEffect(() => {
    setSplitInto(null)
    setFilter('all')
    setAllRows(false)
    setSheet(null)
    setLineId(null)
  }, [id])
  useEffect(() => {
    setJoined((location.state as { joined?: { linkId: number; lines: number } } | null)?.joined ?? null)
  }, [location.key, location.state])
  useEffect(() => setDeleteAsk(false), [sheet])

  async function act(fn: () => Promise<unknown>): Promise<boolean> {
    setBusy(true)
    setError(null)
    try {
      await fn()
      const fresh = await api.receipt(id)
      load.setData((d) => (d ? [fresh, d[1]] : d))
      refreshOpen()
      return true
    } catch (e) {
      setError(errorText(e))
      return false
    } finally {
      setBusy(false)
    }
  }

  // Weg zurück und „Mehr“ stehen im Kopf der App (nav.tsx)
  const appBar = (end?: ReactNode) => <PageHeader back={{ to: '/bons', label: 'Bons' }} end={end} />

  if (!load.data) {
    return (
      <div className="view bn">
        {appBar()}
        {load.error ? <ErrorBox onRetry={load.reload}>{load.error}</ErrorBox> : <Loading />}
      </div>
    )
  }

  const [r, categories] = load.data
  const cat = categoryLookup(categories)
  const money = moneyOf(r)
  const photos = sortedPhotos(r)
  const title = r.merchant ?? 'Unbekannter Händler'
  // Von Hand eingetragen (PLAN.md Abschnitt 27): keine Fotos, keine Summe laut Bon, kein Modellaufruf
  const manual = r.origin === 'manual'

  // Ausgeschlossenes muss nie eingeordnet werden: In einem ganz ausgeschlossenen Bon ist nichts offen.
  // Offen = Kategorie offen, Rabatt ohne Bezug oder Gesundheit offen (das Modell war unsicher).
  const isOpen = (it: Item) =>
    !r.fullyExcluded &&
    ((it.kind === 'item' && it.categoryId == null) ||
      (it.kind === 'discount' && it.linkScope === 'open') ||
      (it.kind === 'item' && it.health === null && it.suggestedHealth !== null && !cat(it.categoryId).excluded))
  const excludedCents = new Map(r.excludedLines.map((l) => [l.itemId, l.cents]))
  const exclusionOf = (it: Item): LineExclusion => {
    const cents = excludedCents.get(it.id)
    const full = r.fullyExcluded || (cents !== undefined && cents === it.priceCents)
    return { full, partCents: !full && cents !== undefined ? cents : 0, receiptSwitch: r.excluded }
  }
  const isExcluded = (it: Item) => exclusionOf(it).full || exclusionOf(it).partCents !== 0

  // Rabatte und Pfand stehen am Artikel (Unterzeile); alle anderen Zeilen an ihrer Stelle.
  const byId = new Map(r.items.map((it) => [it.id, it]))
  const articles = r.items.filter((it) => it.kind === 'item')
  const childrenOf = new Map<number, Item[]>()
  for (const it of r.items) {
    if (it.kind !== 'item' && it.linkScope === 'item' && it.parentId != null && byId.get(it.parentId)?.kind === 'item') {
      childrenOf.set(it.parentId, [...(childrenOf.get(it.parentId) ?? []), it])
    }
  }
  const isChild = (it: Item) => it.kind !== 'item' && it.linkScope === 'item' && it.parentId != null && childrenOf.has(it.parentId)
  const differences = new Map<number, ReadingDifference>()
  for (const p of r.photos) for (const d of p.reading.differences) if (d.itemId != null) differences.set(d.itemId, d)
  const m: LineModel = { cat, byId, childrenOf, isChild, exclusionOf, isOpen, differences, bonExcluded: r.fullyExcluded }

  const rows = r.items.filter((it) => !isChild(it))
  const problems = r.items.filter((it) => it.readStatus !== 'ok')
  const openItems = r.items.filter(isOpen)
  const excludedCount = r.fullyExcluded ? 0 : r.items.filter(isExcluded).length
  // Eine Zeile mit Problem am Rabatt zählt unter „Unsicher“ beim Artikel mit.
  const rowProblem = (it: Item) => it.readStatus !== 'ok' || (childrenOf.get(it.id) ?? []).some((c) => c.readStatus !== 'ok')
  const shownRows =
    filter === 'problem'
      ? rows.filter(rowProblem)
      : filter === 'open'
        ? rows.filter(isOpen)
        : filter === 'excluded'
          ? rows.filter(isExcluded)
          : rows
  const truncated = filter === 'all' && !wide && !allRows && shownRows.length > FIRST_ROWS + 2
  const listed = truncated ? shownRows.slice(0, FIRST_ROWS) : shownRows
  const markers = filter === 'all' ? seamMarkers(r) : null
  const tasks = bonTasks(r, problems, openItems, money)
  const line = lineId != null ? (byId.get(lineId) ?? null) : null

  /** Gefragt wird im Sheet „Trennen“, nicht mit confirm(). */
  async function split(photoId: number, index: number) {
    setBusy(true)
    setError(null)
    try {
      const res = await api.splitReceipt(r.id, photoId)
      const fresh = await api.receipt(id)
      load.setData((d) => (d ? [fresh, d[1]] : d))
      setJoined(null)
      setSheet(null)
      setSplitInto({ receiptId: res.receiptId, photo: index + 1 })
      refreshOpen()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  async function removeReceipt() {
    setBusy(true)
    try {
      await api.deleteReceipt(r.id)
      refreshOpen()
      navigate('/bons')
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }

  async function removeDuplicate() {
    if (!confirm('Diesen Bon als doppelt löschen? Der andere Bon bleibt.')) return
    setBusy(true)
    try {
      await api.deleteReceipt(r.id)
      refreshOpen()
      navigate(r.duplicate ? `/bons/${r.duplicate.receiptId}` : '/bons')
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }

  const patchReceipt = (patch: ReceiptPatch) => act(() => api.patchReceipt(r.id, patch))
  // Antworten auf „Summe weicht ab“: die Zeilen gelten (ihre Summe wird die Summe laut Bon) oder die Rabatte waren
  // in den Preisen schon abgezogen
  const sumFix: SumFix = {
    busy,
    onLinesRight: () => void patchReceipt({ printedTotalCents: r.itemsTotalCents }),
    onDiscountsIncluded: () => void act(() => api.discountsIncluded(r.id)),
  }
  const sheetError = error ? <ErrorBox>{error}</ErrorBox> : null
  const close = () => setSheet(null)
  const listRef = 'bn-positionen'
  const showFilter = (f: LineFilter) => {
    setSheet(null)
    setFilter(f)
    requestAnimationFrame(() => document.getElementById(listRef)?.scrollIntoView({ block: 'start' }))
  }

  const action =
    tasks.length === 0 ? null : tasks.length === 1 ? (
      <SignalAction count={tasks[0]!.count} title={tasks[0]!.title} sub={tasks[0]!.sub} onClick={() => setSheet({ kind: 'tasks' })} />
    ) : (
      <SignalAction
        count={tasks.length}
        title="Zu klären"
        sub={tasks.map((t) => (t.count ? `${t.count} ${t.title}` : t.title)).join(' · ')}
        onClick={() => setSheet({ kind: 'tasks' })}
      />
    )

  const notices = (
    <>
      {splitInto != null && (
        <div className="notice" role="status">
          <span className="notice-text">
            <Mark tone="ok" />
            <span>Getrennt: Foto {splitInto.photo} ist jetzt ein eigener Bon. Die App schlägt diese Fotos nicht wieder vor.</span>
          </span>
          <span className="notice-actions">
            <Link className="btn btn-small" to={`/bons/${splitInto.receiptId}`}>
              Neuen Bon öffnen
            </Link>
          </span>
        </div>
      )}
      {joined && (
        <div className="notice" role="status">
          <span className="notice-text">
            <Mark tone="ok" />
            <span>
              {joined.lines
                ? `Zusammengesetzt: Foto 2 steht jetzt unter Foto 1, die ${plural(joined.lines, 'doppelte Zeile zählt', 'doppelten Zeilen zählen')} einmal.`
                : 'Zusammengesetzt, ohne gemeinsame Zeilen. Bitte die Summe prüfen.'}
            </span>
          </span>
          {joined.linkId !== undefined && (
            <span className="notice-actions">
              <button
                type="button"
                className="btn btn-small"
                disabled={busy}
                onClick={() =>
                  act(async () => {
                    await api.reopenLink(joined.linkId!)
                    navigate('/pruefen')
                  })
                }
              >
                Rückgängig
              </button>
            </span>
          )}
        </div>
      )}
    </>
  )

  const filterChips = (problems.length > 0 || openItems.length > 0 || excludedCount > 0) && (
    <div className="chips bn-chips" role="group" aria-label="Zeilen filtern">
      {problems.length > 0 && (
        <FilterChip pressed={filter === 'problem'} count={rows.filter(rowProblem).length} onClick={() => setFilter((f) => (f === 'problem' ? 'all' : 'problem'))}>
          Unsicher
        </FilterChip>
      )}
      {openItems.length > 0 && (
        <FilterChip pressed={filter === 'open'} count={rows.filter(isOpen).length} onClick={() => setFilter((f) => (f === 'open' ? 'all' : 'open'))}>
          Offen
        </FilterChip>
      )}
      {excludedCount > 0 && (
        <FilterChip pressed={filter === 'excluded'} count={rows.filter(isExcluded).length} onClick={() => setFilter((f) => (f === 'excluded' ? 'all' : 'excluded'))}>
          Ausgeschlossen
        </FilterChip>
      )}
    </div>
  )

  const positions = (
    <section className="sec bn-pos" aria-labelledby={listRef}>
      <SectionHead
        id={listRef}
        title="Positionen"
        count={r.itemCount}
        action={
          <InfoButton title="Was die Zeichen heißen" label="Zeichen erklärt">
            <p className="sh-p">
              <b>Farbpunkt</b> – die Kategorie, ihr Name steht darunter. Gestrichelt mit „?“: noch offen, dahinter der Vorschlag.
            </p>
            <p className="sh-p">
              <b>
                <HealthSwatch health="not_preferred" size={10} /> Nicht bevorzugt
              </b>{' '}
              – eher ungesund. Bevorzugt und Ignoriert stehen nur in der Zeile selbst.
            </p>
            <p className="sh-p">
              <b>Preis</b> – so, wie er auf dem Bon steht. Rabatt und Pfand stehen in der Unterzeile; sie gehören zum Artikel darüber.
            </p>
            <p className="sh-p">
              <b>unsicher / nicht lesbar</b> (gestrichelt) – das Modell war sich beim Lesen nicht sicher. Schraffiert: ausgeschlossen, zählt nicht im
              Haushaltsbuch.
            </p>
            <p className="sh-p">Tippen auf eine Zeile öffnet sie: Name, Preis, Kategorie und Gesundheit ändern, ausschließen oder löschen.</p>
          </InfoButton>
        }
      />
      <CategoryTiles r={r} m={m} />
      {filterChips}
      {r.items.length === 0 ? (
        <div className="empty">
          <p className="empty-title">Keine Positionen erkannt.</p>
          <button type="button" className="btn" onClick={() => setSheet({ kind: 'add' })}>
            <Icon name="plus" size={18} strokeWidth={2.4} />
            Position hinzufügen
          </button>
        </div>
      ) : (
        <ul className="list bn-list">
          {listed.map((it) => (
            <Fragment key={it.id}>
              {markers?.before.get(it.id)}
              <li className={markers?.onBoth.has(it.id) ? 'is-both' : undefined}>
                <LineRow item={it} m={m} onOpen={setLineId} />
              </li>
            </Fragment>
          ))}
          {listed.length === 0 && <li className="bn-list-empty">Keine Zeilen für diesen Filter.</li>}
        </ul>
      )}
      {truncated && (
        <MoreButton onClick={() => setAllRows(true)}>
          Alle {shownRows.length} {shownRows.length === r.itemCount ? 'Positionen' : 'Zeilen'}
        </MoreButton>
      )}
      {filter === 'all' && !wide && allRows && shownRows.length > FIRST_ROWS + 2 && (
        <MoreButton expanded onClick={() => setAllRows(false)}>
          Weniger zeigen
        </MoreButton>
      )}
    </section>
  )

  const photoCaption = (p: Photo, i: number) => `Foto ${i + 1} · ${photoRole(p, i, photos.length)}`
  const viewer = (start: number, el: Element) =>
    openPhotoViewer(
      photos.map((q, k) => ({ src: q.imageUrl, label: title, alt: `Foto ${k + 1} des Bons` })),
      start,
      el,
    )
  const factItems: [ReactNode, ReactNode][] = [
    ...receiptFactItems(r),
    ...(r.merchantType ? [['Händlerart', MERCHANT_TYPE_LABEL[r.merchantType]] as [ReactNode, ReactNode]] : []),
    ...(manual
      ? ([
          ['Herkunft', 'Von Hand eingetragen, ohne Bon'],
          ['Summe der Positionen', <span className="num">{money.amount(r.itemsTotalCents)}</span>],
        ] as [ReactNode, ReactNode][])
      : ([
          ['Summe der Zeilen', <span className="num">{money.amount(r.itemsTotalCents)}</span>],
          ['Summe laut Bon', <span className="num">{r.printedTotalCents == null ? '–' : money.amount(r.printedTotalCents)}</span>],
        ] as [ReactNode, ReactNode][])),
  ]
  const summaryAmounts = lineSummary(r, money).amounts
  if (summaryAmounts) factItems.push(['Zeilen', summaryAmounts])
  if (r.composition.sumCheck.hiddenLines > 0)
    factItems.push([
      plural(r.composition.sumCheck.hiddenLines, 'doppelte Zeile', 'doppelte Zeilen'),
      <>nicht gezählt ({money.amount(r.composition.sumCheck.hiddenCents)})</>,
    ])
  const details = (
    <section className="sec bn-details" aria-label="Details">
      <div className="acc">
        <Disclosure title="Details" sub={manual ? 'Von Hand eingetragen · Datum, Summe' : r.merchantType ? `${MERCHANT_TYPE_LABEL[r.merchantType]} · Datum, Nummern` : 'Datum, Nummern, Summen'}>
          <InfoList items={factItems} />
          <button type="button" className="btn btn-small bn-acc-btn" onClick={() => setSheet({ kind: 'meta' })}>
            Angaben ändern
          </button>
        </Disclosure>
        {/* Ein Eintrag von Hand hat weder Fotos noch Modellaufrufe. */}
        {!manual && (
          <>
            <Disclosure title="Fotos" sub={photos.length > 1 ? `${photos.length} Fotos · zusammengesetzt` : plural(photos.length, 'Foto', 'Fotos')}>
              {photos.length > 1 && <h3 className="bn-acc-h">Aus {photos.length} Fotos zusammengesetzt</h3>}
              {photos.length === 0 ? (
                <p className="muted">Keine Fotos.</p>
              ) : (
                <div className={'bn-parts' + (photos.length === 1 ? ' is-one' : '')}>
                  {photos.map((p, i) => (
                    <figure key={p.id}>
                      <button type="button" className="bn-part" aria-label={`Foto ${i + 1} in voller Größe öffnen`} onClick={(e) => viewer(i, e.currentTarget)}>
                        <img src={p.imageUrl} alt={`Foto ${i + 1} des Bons`} loading="lazy" />
                      </button>
                      <figcaption>{photoCaption(p, i)}</figcaption>
                    </figure>
                  ))}
                </div>
              )}
              {photos.length > 1 && (
                <p className="bn-note">
                  {r.composition.sumCheck.hiddenLines > 0
                    ? `${plural(r.composition.sumCheck.hiddenLines, 'Zeile stand', 'Zeilen standen')} auf beiden Fotos und ${r.composition.sumCheck.hiddenLines === 1 ? 'zählt' : 'zählen'} nur einmal. `
                    : 'Keine Zeile stand auf beiden Fotos. '}
                  {compositionOrigin(r).replace(/^./, (c) => c.toUpperCase())}.
                </p>
              )}
              {photos.map((p, i) => (
                <ReadingInfo key={p.id} photo={p} label={photos.length > 1 ? `Foto ${i + 1}` : undefined} />
              ))}
              <div className="bn-btn-row">
                {photos.length > 1 && (
                  <>
                    <button type="button" className="btn btn-small" onClick={() => setSheet({ kind: 'seams' })}>
                      <Icon name="join" size={16} strokeWidth={2.2} />
                      Nahtstelle ansehen
                    </button>
                    <button type="button" className="btn btn-small" disabled={busy} onClick={() => setSheet({ kind: 'split' })}>
                      <Icon name="scissors" size={16} strokeWidth={2} />
                      Trennen
                    </button>
                  </>
                )}
                <button type="button" className="btn btn-small" disabled={busy} onClick={() => setSheet({ kind: 'merge' })}>
                  Mit anderem Bon zusammensetzen
                </button>
              </div>
            </Disclosure>
            <Disclosure title="API-Kosten" sub={<CostSub r={r} />}>
              <ReceiptApiCost r={r} />
            </Disclosure>
          </>
        )}
      </div>
    </section>
  )

  /** Fotos groß neben den Positionen (Desktop): ganz, untereinander, Tippen öffnet den Betrachter. */
  const deskPhotos = wide && photos.length > 0 && (
    <section className="bn-shots" aria-label="Fotos des Bons">
      {photos.map((p, i) => (
        <figure key={p.id}>
          <button type="button" className="bn-shot" aria-label={`Foto ${i + 1} in voller Größe öffnen`} onClick={(e) => viewer(i, e.currentTarget)}>
            <img src={p.imageUrl} alt={`Foto ${i + 1} des Bons`} />
            <span className="bn-shot-tag" aria-hidden="true">
              {photos.length > 1 ? `Foto ${i + 1} von ${photos.length}` : 'Foto'}
            </span>
          </button>
        </figure>
      ))}
    </section>
  )

  return (
    <MoneyContext.Provider value={money}>
      <div className="view bn">
        {appBar(
          <button type="button" className="icon-btn" aria-label="Mehr zum Bon" aria-haspopup="dialog" onClick={() => setSheet({ kind: 'more' })}>
            <Icon name="more" />
          </button>,
        )}
        <div className="bn-grid">
          <div className="bn-main">
            <BonHero r={r} photos={photos} busy={busy} onSum={() => setSheet({ kind: 'sum' })} onInclude={() => patchReceipt({ excluded: false })} />
            <ErrorBox>{!sheet && lineId == null ? error : null}</ErrorBox>
            {action}
            {notices}
            {deskPhotos}
          </div>
          <div className="bn-side">
            {positions}
            {details}
          </div>
        </div>

        {/* ---- Sheets ---- */}
        <Sheet open={sheet?.kind === 'tasks'} onClose={close} title={tasks.length === 1 ? tasks[0]!.title : 'Zu klären'}>
          {sheetError}
          <div className="bn-tasks">
            {tasks.length === 0 && <p className="sh-p">Alles erledigt – der Bon braucht dich nicht mehr.</p>}
            {tasks.map((t) => (
              <div key={t.key} className="bn-task">
                {t.key === 'duplicate' && <DuplicateIssue r={r} busy={busy} onPatch={patchReceipt} onDelete={removeDuplicate} idBase={`issue-${r.id}`} />}
                {t.key === 'currency' && <CurrencyIssue r={r} busy={busy} onPatch={patchReceipt} onDelete={removeDuplicate} idBase={`issue-${r.id}`} />}
                {t.key === 'date' && <DateIssue key={`${r.date}|${r.dateIssue}`} r={r} busy={busy} onPatch={patchReceipt} idBase={`issue-${r.id}`} />}
                {t.key === 'part' && (
                  <PartMissingIssue
                    r={r}
                    partner={(partners.data ?? []).find((l) => r.composition.suggestedLinkIds.includes(l.id)) ?? null}
                    onOpen={(preselect) => setSheet({ kind: 'merge', preselect })}
                    onComplete={() => setSheet({ kind: 'meta', focusTotal: true })}
                  />
                )}
                {t.key === 'sum' && (
                  <section className="issue issue-hint" aria-labelledby="task-sum">
                    <h3 id="task-sum" className="issue-title">
                      <Mark tone="hint" />
                      {(() => {
                        const st = sumState(r)
                        return st.kind === 'diff' ? `Summe weicht um ${money.amount(Math.abs(st.diff))} ab` : t.title
                      })()}
                    </h3>
                    <SumBody r={r} onEdit={() => setSheet({ kind: 'meta', focusTotal: true })} fix={sumFix} />
                    {problems.length > 0 && (
                      <button type="button" className="link-button" onClick={() => showFilter('problem')}>
                        Unsichere Zeilen zeigen
                      </button>
                    )}
                  </section>
                )}
                {(t.key === 'lines' || t.key === 'open') && (
                  <section className="issue issue-hint" aria-labelledby={`task-${t.key}`}>
                    <h3 id={`task-${t.key}`} className="issue-title">
                      <Mark tone="hint" />
                      {t.count} {t.title}
                    </h3>
                    <p className="issue-text">
                      {t.key === 'lines'
                        ? 'Tippe auf eine Zeile und vergleiche mit dem Foto: Preis oder Namen korrigieren, oder „passt so“.'
                        : 'Tippe auf eine Zeile: Vorschlag übernehmen oder selbst wählen.'}
                    </p>
                    <ul className="list bn-list bn-task-list">
                      {(t.key === 'lines' ? problems : openItems).map((it) => (
                        <li key={it.id}>
                          <LineRow item={it} m={m} onOpen={setLineId} />
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </div>
            ))}
          </div>
        </Sheet>

        <Sheet open={sheet?.kind === 'sum'} onClose={close} title={manual ? 'Von Hand eingetragen' : sumState(r).kind === 'ok' ? 'Summe stimmt' : 'Summe'}>
          <SumBody r={r} onEdit={() => setSheet({ kind: 'meta', focusTotal: true })} fix={sumFix} />
        </Sheet>

        <Sheet open={sheet?.kind === 'more'} onClose={close} title={title}>
          {sheetError}
          {deleteAsk ? (
            <div className="bn-confirm" role="group" aria-labelledby="bn-del-q">
              <p id="bn-del-q" className="bn-confirm-q">
                {manual ? 'Diesen Eintrag mit allen Positionen löschen?' : 'Diesen Bon mit allen Positionen und Fotos löschen?'}
              </p>
              <p>Das lässt sich nicht rückgängig machen.</p>
              <div className="bn-confirm-btns">
                <button type="button" className="btn btn-primary" disabled={busy} onClick={removeReceipt}>
                  <Icon name="trash" size={18} strokeWidth={2} />
                  {manual ? 'Eintrag löschen' : 'Bon löschen'}
                </button>
                <button type="button" className="btn" onClick={() => setDeleteAsk(false)}>
                  Abbrechen
                </button>
              </div>
            </div>
          ) : (
            <ul className="bn-menu">
              <MenuItem icon="receipts" title="Angaben ändern" sub={manual ? 'Händler, Datum' : 'Händler, Datum, Summe laut Bon'} onClick={() => setSheet({ kind: 'meta' })} />
              <MenuItem
                icon="plus"
                title="Position hinzufügen"
                sub={manual ? 'Noch etwas von diesem Einkauf' : 'Eine Zeile, die das Modell nicht gelesen hat'}
                onClick={() => setSheet({ kind: 'add' })}
              />
              {!manual && (
                <MenuItem icon="join" title="Mit anderem Bon zusammensetzen" sub="Für lange Bons auf mehreren Fotos" onClick={() => setSheet({ kind: 'merge' })} />
              )}
              {photos.length > 1 && <MenuItem icon="scissors" title="Fotos trennen" sub="Falsch zusammengesetzt? Wieder zwei Bons" onClick={() => setSheet({ kind: 'split' })} />}
              <MenuItem
                icon="excluded"
                title={r.excluded ? 'Wieder einbeziehen' : 'Ganzen Bon ausschließen'}
                sub={
                  r.excluded
                    ? 'Er zählt dann wieder im Haushaltsbuch'
                    : r.fullyExcluded
                      ? 'Alle Artikel sind schon einzeln ausgeschlossen'
                      : 'Für persönliche Einkäufe: zählt dann nicht im Haushaltsbuch'
                }
                disabled={busy}
                onClick={() => patchReceipt({ excluded: !r.excluded }).then((ok) => ok && close())}
              />
              <MenuItem
                icon="trash"
                title={manual ? 'Eintrag löschen' : 'Bon löschen'}
                sub={manual ? 'Mit allen Positionen' : 'Mit allen Positionen und Fotos'}
                onClick={() => setDeleteAsk(true)}
              />
            </ul>
          )}
        </Sheet>

        <Sheet open={sheet?.kind === 'meta'} onClose={close} title={manual ? 'Angaben zum Einkauf' : 'Angaben zum Bon'}>
          {sheetError}
          {sheet?.kind === 'meta' && (
            <MetaForm
              key={`${r.merchant}|${r.date}|${r.printedTotalCents}`}
              r={r}
              busy={busy}
              focusTotal={!!sheet.focusTotal}
              onSave={(patch) => patchReceipt(patch).then((ok) => ok && close())}
            />
          )}
          {r.currency && r.currency !== 'EUR' && r.euroCents != null && (
            <div className="bn-euro">
              <h3 className="bn-acc-h">Umrechnung</h3>
              <EuroForm key={r.euroCents} r={r} busy={busy} idBase={`meta-${r.id}`} submitLabel="Neu umrechnen" onPatch={patchReceipt} />
              <button type="button" className="link-button" disabled={busy} onClick={() => patchReceipt({ euroCents: null })}>
                Umrechnung zurücknehmen ({r.currency})
              </button>
            </div>
          )}
        </Sheet>

        <Sheet open={sheet?.kind === 'add'} onClose={close} title="Position hinzufügen">
          {sheetError}
          <AddItemForm
            categories={categories}
            cat={cat}
            busy={busy}
            onAdd={(name, priceCents, categoryId) => act(() => api.addItem(r.id, { name, priceCents, categoryId }))}
          />
        </Sheet>

        <Sheet open={sheet?.kind === 'seams'} onClose={close} title="Nahtstelle" className="bon-sh-wide">
          <SeamsView r={r} />
        </Sheet>

        <Sheet open={sheet?.kind === 'split'} onClose={close} title="Trennen">
          {sheetError}
          <SplitView r={r} busy={busy} onSplit={split} />
        </Sheet>

        {sheet?.kind === 'merge' && (
          <MergeDialog
            r={r}
            preselect={sheet.preselect}
            onClose={close}
            onMerged={async (receiptId, lines) => {
              setSheet(null)
              setSplitInto(null)
              const fresh = await api.receipt(receiptId)
              load.setData((d) => (d ? [fresh, d[1]] : d))
              setJoined({ lines })
              refreshOpen()
            }}
          />
        )}

        <Sheet
          open={line != null}
          onClose={() => setLineId(null)}
          side
          title={line ? (line.kind === 'item' ? line.name || line.rawText || 'Position' : kindTitle(line)) : ''}
        >
          {sheetError}
          {line &&
            (line.kind === 'item' ? (
              <ArticleEdit
                key={line.id}
                item={line}
                m={m}
                categories={categories}
                busy={busy}
                onOpen={setLineId}
                onPatch={(patch) => act(() => api.patchItem(line.id, patch))}
                onDelete={() => act(() => api.deleteItem(line.id)).then((ok) => ok && setLineId(null))}
              />
            ) : (
              <LinkedEdit
                key={line.id}
                item={line}
                m={m}
                articles={articles}
                busy={busy}
                onOpen={setLineId}
                onPatch={(patch) => act(() => api.patchItem(line.id, patch))}
                onDelete={() => act(() => api.deleteItem(line.id)).then((ok) => ok && setLineId(null))}
              />
            ))}
        </Sheet>
      </div>
    </MoneyContext.Provider>
  )
}

/** Angabe rechts im Aufklapper „API-Kosten“: „0,0132 $ · 3 Aufrufe“. */
function CostSub({ r }: { r: ReceiptDetail }) {
  const { data } = useReceiptCost(r)
  if (!data) return null
  if (data.calls.length === 0) return <>nicht erfasst</>
  return (
    <>
      {usd(data.totalMicroUsd)} · {plural(data.calls.length, 'Aufruf', 'Aufrufe')}
    </>
  )
}

/** Eintrag im Sheet „Mehr“: Zeichen, Titel und leise Unterzeile, ganze Breite tippbar. */
function MenuItem({
  icon,
  title,
  sub,
  onClick,
  disabled,
}: {
  icon: 'receipts' | 'plus' | 'join' | 'scissors' | 'excluded' | 'trash'
  title: string
  sub: string
  onClick: () => void
  disabled?: boolean
}) {
  return (
    <li>
      <button type="button" className={'bn-menu-item' + (icon === 'trash' ? ' is-danger' : '')} disabled={disabled} onClick={onClick}>
        <span className="bn-menu-icon" aria-hidden="true">
          <Icon name={icon} size={icon === 'excluded' ? 18 : 20} strokeWidth={icon === 'excluded' ? 2.2 : 2} />
        </span>
        <span className="bn-menu-t">
          {title}
          <small>{sub}</small>
        </span>
        <Icon name="chevRight" size={18} />
      </button>
    </li>
  )
}
