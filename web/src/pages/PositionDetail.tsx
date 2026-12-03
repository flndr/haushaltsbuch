// Detail einer Position in Richtung C (docs/DESIGN.md, Abschnitt „Bereich Bon“): Held mit Produktname und
// Preis, darunter Kategorie (Auswahl im Sheet, „merken“) und Gesundheit (drei Knöpfe) mit Vorschlag, wenn
// sie offen sind, dann frühere Käufe mit demselben Bon-Text, die Zeile auf dem Bon und das Foto.
// Blättern in der Herkunftsliste (list-context.ts) oder, ohne Liste, in den Zeilen desselben Bons.
// Ablauf: docs/PLAN.md Abschnitt 10. Am Desktop stehen Foto und Bon-Zeile rechts daneben.
import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode, type RefObject } from 'react'
import { Link, useParams } from 'react-router'
import { emptyQuery, matches, monthRange, parseQuery, toSearch } from '../../../shared/positions.ts'
import type { Category, Exclusion, Health, ItemDetail } from '../../../shared/types.ts'
import { api, errorText, useLoad } from '../api.ts'
import { AREAS, AREA_LABEL, OTHER_CATEGORY_KEY, categoryLookup, dateLong, eur, eurNum, eurSigned, plural, type CategoryLookup } from '../format.ts'
import { HEALTHS, HEALTH_LABEL, HealthSuggestButton, HealthSwatch, HealthTag, healthLabel } from '../health-ui.tsx'
import { listContextFor, type ListContext } from '../list-context.ts'
import { openPhotoViewer } from '../photo-viewer.tsx'
import {
  Amount,
  Badge,
  CategorySwatch,
  CategoryTag,
  Disclosure,
  Empty,
  ErrorBox,
  ExcludedTag,
  Hero,
  Icon,
  InfoButton,
  InfoList,
  KindBadge,
  Loading,
  Mark,
  ReadBadge,
  Row,
  SectionHead,
  Sheet,
  SignalTag,
  SuggestButton,
  confidenceText,
  splitAmount,
  useLayout,
} from '../ui.tsx'
import { quantityText } from './Receipt.tsx'
import { weekdayDate } from './Receipts.tsx'
import { PageHeader } from '../nav.tsx'
import '../styles/bon.css'

function backTarget(ctx: ListContext | null, detail: ItemDetail | undefined): { to: string; label: string } {
  if (ctx) return { to: ctx.path, label: ctx.title }
  const day = detail?.date
  const month = day ? monthRange(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1) : null
  return { to: month ? `/positionen?${toSearch(emptyQuery(month), true)}` : '/positionen', label: 'Alle Positionen' }
}

export default function PositionDetailPage() {
  const params = useParams()
  const id = Number(params.id)
  const catsLoad = useLoad(() => api.categories(), [])
  const load = useLoad(() => api.item(id), [id])
  const detail = load.data && load.data.id === id ? load.data : undefined
  const ctx = listContextFor(id)
  const cat = categoryLookup(catsLoad.data)
  const back = backTarget(ctx, detail)

  const h1 = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (detail) h1.current?.focus({ preventScroll: true })
  }, [detail?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const ids = ctx ? ctx.ids : (detail?.receiptItemIds ?? [])
  const index = ids.indexOf(id)
  const prevId = index > 0 ? ids[index - 1] : undefined
  const nextId = index >= 0 ? ids[index + 1] : undefined

  const pager = detail && index >= 0 && ids.length > 1 && (
    <nav className="pd-pager" aria-label={ctx ? 'In der Liste blättern' : 'In den Zeilen des Bons blättern'}>
      <PagerLink to={prevId} label="Vorherige Position" icon="chevLeft" />
      <span className="pd-pager-text">
        {index + 1}/{ids.length}
        {ctx ? <span className="visually-hidden"> in „{ctx.title}“</span> : <span className="visually-hidden"> auf dem Bon</span>}
      </span>
      <PagerLink to={nextId} label="Nächste Position" icon="chevRight" />
    </nav>
  )
  // Weg zurück und Blättern stehen im Kopf der App (nav.tsx)
  const appBar = <PageHeader back={{ to: back.to, label: 'Positionen', aria: `Zurück zu „${back.label}“` }} end={pager || undefined} />

  if (!Number.isInteger(id) || id <= 0 || (load.error && !detail)) {
    return (
      <div className="view pd">
        {appBar}
        <Empty title={load.error ?? 'Diese Position gibt es nicht.'}>
          <Link to={back.to} className="btn">
            Zur Liste
          </Link>
        </Empty>
      </div>
    )
  }
  if (!detail || !catsLoad.data) {
    return (
      <div className="view pd">
        {appBar}
        <ErrorBox onRetry={catsLoad.reload}>{catsLoad.error}</ErrorBox>
        {!catsLoad.error && <Loading />}
      </div>
    )
  }

  const merchant = detail.merchant ?? 'Unbekannter Händler'
  return (
    <div className="view pd">
      {appBar}
      <div className="pd-grid">
        <div className="pd-main">
          <PositionHero detail={detail} cat={cat} merchant={merchant} h1={h1} />
          {detail.kind === 'item' ? (
            <CategorySection key={detail.id} detail={detail} categories={catsLoad.data} cat={cat} ctx={ctx} nextId={nextId} onSaved={load.reload} />
          ) : (
            <section className="sec" aria-labelledby="pd-cat-h">
              <SectionHead id="pd-cat-h" title="Kategorie" />
              <div className="card card-pad pd-card">
                <p className="pd-text">
                  Ein Rabatt hat keine eigene Kategorie; er zählt bei seinem Artikel. Bei diesem ist unklar, zu welchem Artikel er gehört – bis das
                  geklärt ist, zählt er als unklassifiziert.
                </p>
                <Link to="/pruefen" className="btn">
                  In der Prüfliste zuordnen
                  <Icon name="chevRight" size={16} strokeWidth={2.4} />
                </Link>
              </div>
            </section>
          )}
          {detail.kind === 'item' && <HealthSection key={detail.id} detail={detail} onSaved={load.reload} />}
          {detail.kind === 'item' && <SameText detail={detail} cat={cat} />}
        </div>
        <div className="pd-side">
          <PhotoCard detail={detail} merchant={merchant} />
          <OnReceipt detail={detail} />
          {detail.kind === 'item' && <ExcludeCard key={`${detail.id}-${detail.categoryId}`} detail={detail} cat={cat} onSaved={load.reload} />}
        </div>
      </div>
    </div>
  )
}

function PagerLink({ to, label, icon }: { to: number | undefined; label: string; icon: 'chevLeft' | 'chevRight' }) {
  if (to === undefined) {
    return (
      <span className="icon-btn pd-pager-off" aria-hidden="true">
        <Icon name={icon} size={20} strokeWidth={2.2} />
      </span>
    )
  }
  // Blättern ersetzt den Verlaufseintrag: „Zurück“ im Browser führt wieder zur Liste.
  return (
    <Link to={`/positionen/${to}`} replace className="icon-btn" aria-label={label}>
      <Icon name={icon} size={20} strokeWidth={2.2} />
    </Link>
  )
}

/** Held: Produktname, Bon-Text wie gedruckt, Preis (bezahlt) und ein Satz; Kategorie und Gesundheit als Marken. */
function PositionHero({ detail, cat, merchant, h1 }: { detail: ItemDetail; cat: CategoryLookup; merchant: string; h1: RefObject<HTMLHeadingElement | null> }) {
  const look = cat(detail.categoryId)
  const photo = detail.photo
  const whole = splitAmount(detail.paidCents)[0]
  const qty = quantityText(detail.quantity, detail.priceCents, eur)
  const sent: ReactNode[] = []
  if (qty) sent.push(<span key="q">{qty}</span>)
  if (detail.discountCents < 0 && !detail.cancelled)
    sent.push(
      <span key="r">
        <b>{eurSigned(detail.discountCents)}</b> Rabatt
      </span>,
    )
  if (detail.depositCents > 0) sent.push(<span key="p">Pfand {eur(detail.depositCents)}</span>)

  const tags: ReactNode[] = []
  if (detail.kind !== 'item') tags.push(<KindBadge key="k" kind="discount" />)
  else if (detail.categoryId === null && detail.suggestedCategoryId !== null) {
    tags.push(<SignalTag key="co" size="md">Kategorie offen</SignalTag>)
  } else tags.push(<CategoryTag key="c" look={look} size="md" />)
  if (detail.kind === 'item') {
    if (detail.health === null && detail.suggestedHealth !== null) tags.push(<SignalTag key="ho" size="md">Gesundheit offen</SignalTag>)
    else if (detail.health !== null) tags.push(<HealthTag key="h" health={detail.health} />)
  }
  if (detail.excluded === 'receipt') tags.push(<ExcludedTag key="x" size="md">ganzer Bon ausgeschlossen</ExcludedTag>)
  if (detail.readStatus !== 'ok') tags.push(<ReadBadge key="rs" status={detail.readStatus} />)
  if (detail.nameSource === 'guess') tags.push(<Badge key="g" tone="uncertain">Name vermutet</Badge>)
  if (detail.cancelled) tags.push(<Badge key="s" tone="neutral">storniert</Badge>)
  if (detail.dateFromUpload) tags.push(<SignalTag key="dt">Bon ohne Datum</SignalTag>)

  return (
    <Hero
      className="pd-hero"
      ariaLabel={`Position ${detail.name}`}
      top={
        <Link to={`/bons/${detail.receiptId}`} className="hero-pick pd-hero-bon" aria-label={`Bon öffnen: ${merchant}`}>
          {merchant} · {detail.dateFromUpload ? 'ohne Bon-Datum' : weekdayDate(detail.date)}
          <Icon name="chevRight" size={16} strokeWidth={2.4} />
        </Link>
      }
    >
      <div className="pd-hero-head">
          <div className="pd-hero-name">
            <h1 className="pd-name" ref={h1} tabIndex={-1}>
              {detail.name}
            </h1>
            {detail.rawText.trim().toLowerCase() !== detail.name.trim().toLowerCase() && <p className="pd-hero-raw">{detail.rawText}</p>}
          </div>
          {photo && (
            <button
              type="button"
              className="pd-thumb"
              aria-label="Foto vom Bon ansehen"
              onClick={(e) => openPhotoViewer([{ src: photo.imageUrl, label: merchant, alt: `Foto des Bons von ${merchant}` }], 0, e.currentTarget)}
            >
              <img src={photo.imageUrl} alt="" />
            </button>
          )}
      </div>
      <p className="hero-big" style={{ '--n': whole.length } as CSSProperties}>
        <Amount cents={detail.paidCents} />
      </p>
      {sent.length > 0 && (
        <p className="hero-sent pd-hero-sent">
          {sent.flatMap((b, i) => (i ? [<span key={`s${i}`} aria-hidden="true">{' · '}</span>, b] : [b]))}
        </p>
      )}
      <div className="pd-hero-tags">{tags}</div>
    </Hero>
  )
}

/** „Auf dem Bon“: Bon-Text und Preis, darunter Rabatte und Pfand, dann „Bezahlt“; Angaben aufklappbar. */
function OnReceipt({ detail }: { detail: ItemDetail }) {
  const savedPct = detail.priceCents > 0 ? Math.round((-detail.discountCents / detail.priceCents) * 100) : 0
  const qty =
    detail.quantity === null ? null : Number.isInteger(detail.quantity) ? `${detail.quantity} Stück` : detail.quantity.toLocaleString('de-DE', { maximumFractionDigits: 3 })
  const hasChildren = detail.attached.length > 0
  const facts: [ReactNode, ReactNode][] = [
    ['Händler', detail.merchant ?? 'Unbekannter Händler'],
    [
      'Datum',
      detail.dateFromUpload ? (
        <>
          Upload am {dateLong(detail.date)}
          <span className="facts-sub">Auf dem Bon wurde kein Datum gelesen. Er zählt deshalb am Tag des Uploads.</span>
        </>
      ) : (
        <>
          {dateLong(detail.date)}
          {detail.receipt.time && `, ${detail.receipt.time} Uhr`}
        </>
      ),
    ],
  ]
  if (qty) facts.push(['Menge', qty])
  if (detail.discountCents < 0 && !detail.cancelled)
    facts.push([
      'Rabatt',
      <>
        {eur(-detail.discountCents)} gespart ({savedPct} %)
      </>,
    ])
  if (detail.depositCents > 0) facts.push(['Pfand', `${eur(detail.depositCents)}, zählt nicht als Ausgabe`])
  facts.push([
    'Gelesen',
    <>
      <ReadBadge status={detail.readStatus} />
      {detail.textStatus === 'inferred' && <span className="facts-sub">Ein fehlendes Zeichen wurde ergänzt.</span>}
      {detail.note && <span className="facts-sub">Hinweis: {detail.note}</span>}
    </>,
  ])
  if (detail.nameSource === 'guess')
    facts.push([
      'Name',
      <>
        <Badge tone="uncertain">vermutet</Badge>
        <span className="facts-sub">Der Name ist aus dem Kürzel erraten. Der Bon-Text oben ist, was gedruckt ist.</span>
      </>,
    ])
  return (
    <section className="sec" aria-labelledby="pd-bon-h">
      <SectionHead id="pd-bon-h" title="Auf dem Bon" link={{ to: `/bons/${detail.receiptId}`, label: 'Bon öffnen' }} />
      <ul className="list pd-lines">
        <li className="pd-line">
          <span className="pd-raw">{detail.rawText}</span>
          <span className="pd-price">{eurNum(detail.priceCents)}</span>
        </li>
        {detail.attached.map((a) => (
          <li key={a.id} className="pd-line pd-child">
            <span className="pd-child-text">
              <Icon name="child" size={14} strokeWidth={2.2} />
              <span className="pd-raw">{a.rawText}</span>
              <KindBadge kind={a.kind} />
              {a.scope === 'receipt' && <span className="pd-note">Anteil am Rabatt auf den Einkauf ({eurSigned(a.priceCents)})</span>}
              {a.kind === 'deposit' && <span className="pd-note">zählt nicht als Ausgabe</span>}
            </span>
            <span className="pd-price">{eurNum(a.kind === 'deposit' ? a.priceCents : a.appliedCents)}</span>
          </li>
        ))}
        {hasChildren && (
          <li className="pd-line pd-paid">
            <span>Bezahlt</span>
            <span className="pd-price">{eurNum(detail.paidCents)}</span>
          </li>
        )}
      </ul>
      <div className="acc">
        <Disclosure title="Angaben" sub={detail.readStatus === 'ok' ? 'sicher gelesen' : 'unsicher gelesen'}>
          <InfoList items={facts} />
        </Disclosure>
      </div>
    </section>
  )
}

/**
 * „Ausschließen“ / „Wieder einbeziehen“ (PLAN.md Abschnitt 14): eine persönliche Ausgabe zählt dann
 * nirgends. Wird nie gemerkt – andere Käufe mit diesem Bon-Text bleiben, wie sie sind.
 */
function ExcludeCard({ detail, cat, onSaved }: { detail: ItemDetail; cat: CategoryLookup; onSaved: () => void }) {
  const { refreshOpen } = useLayout()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const excluded = cat(detail.categoryId).excluded
  async function toggle() {
    setBusy(true)
    setError(null)
    try {
      await api.patchItem(detail.id, { excluded: !excluded })
      onSaved()
      refreshOpen()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="sec" aria-labelledby="pd-exclude-h">
      <SectionHead id="pd-exclude-h" title="Haushaltsbuch" />
      <div className="card card-pad pd-card" aria-live="polite">
        <p className="pd-text">
          {excluded
            ? 'Ausgeschlossen: zählt nirgends im Haushaltsbuch, mit Rabatten und Pfand. „Wieder einbeziehen“ gibt die Kategorie von vorher zurück.'
            : 'Persönliche Ausgabe? Ausgeschlossen zählt sie nirgends mehr, mit Rabatten und Pfand. Gilt nur für diesen Kauf – wird nie gemerkt.'}
          {detail.excluded === 'receipt' && ' Der ganze Bon ist ausgeschlossen; das lässt sich im Bon zurücknehmen.'}
        </p>
        <button type="button" className={'btn' + (excluded ? ' btn-primary' : '')} disabled={busy} onClick={toggle}>
          <Icon name="excluded" size={16} strokeWidth={2.4} />
          {excluded ? 'Wieder einbeziehen' : 'Ausschließen'}
        </button>
        <ErrorBox>{error}</ErrorBox>
      </div>
    </section>
  )
}

function originText(detail: ItemDetail): string {
  const pctOf = (c: number | null) => (c === null ? '' : `, ${Math.round(c * 100)} % sicher`)
  if (detail.categoryId === null) {
    return detail.suggestedCategoryId !== null
      ? detail.nameSource === 'guess'
        ? 'Der Name ist nur vermutet, deshalb hat das Modell nicht selbst entschieden.'
        : 'Die KI war unsicher.'
      : 'Noch nicht eingeordnet.'
  }
  if (detail.categorySource === 'user') return 'Von dir zugeordnet.'
  if (detail.categorySource === 'rule') return 'Über einen gemerkten Bon-Text zugeordnet.'
  if (detail.confidence !== null && detail.confidence < 1) return `Vom Modell zugeordnet${pctOf(detail.confidence)}.`
  return 'Vom Modell zugeordnet.'
}

interface Saved {
  lines: string[]
  /** nächste Position der Liste bzw. des Bons */
  next: number | undefined
}

/** Gespeichert: Haken, was sich geändert hat, und „Nächste Position“. */
function SavedNotice({ saved, focus }: { saved: Saved | string | null; focus?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (saved && focus) ref.current?.focus()
  }, [saved, focus])
  if (!saved) return null
  const lines = typeof saved === 'string' ? [saved] : saved.lines
  const next = typeof saved === 'string' ? undefined : saved.next
  return (
    <div className="pd-saved" tabIndex={-1} ref={ref}>
      <span className="pd-saved-text">
        <Mark tone="ok" />
        <span>
          {lines.map((l) => (
            <span key={l} className="pd-saved-line">
              {l}
            </span>
          ))}
        </span>
      </span>
      {next !== undefined && (
        <Link to={`/positionen/${next}`} replace className="btn btn-small">
          Nächste Position
          <Icon name="chevRight" size={16} strokeWidth={2.4} />
        </Link>
      )}
    </div>
  )
}

/**
 * Kategorie: die jetzige als Marke mit Herkunft (Tippen öffnet die Auswahl im Sheet), offen der Vorschlag
 * mit einem Tipp. Im Sheet alle Kategorien nach Bereich, „Für diesen Bon-Text merken“ mit Erklärtext und
 * „Kategorie speichern“ (Entscheidungen 14 und 15). Merken stellt auch frühere Käufe mit gleichem Bon-Text um.
 */
function CategorySection({
  detail,
  categories,
  cat,
  ctx,
  nextId,
  onSaved,
}: {
  detail: ItemDetail
  categories: Category[]
  cat: CategoryLookup
  ctx: ListContext | null
  nextId: number | undefined
  onSaved: () => void
}) {
  const { refreshOpen } = useLayout()
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<number | null>(detail.categoryId)
  // null = noch nicht angefasst: dann Standard (merken, außer bei „Sonstiges“)
  const [rememberChoice, setRememberChoice] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<Saved | null>(null)

  const selLook = cat(selected)
  const isOther = selLook.key === OTHER_CATEGORY_KEY
  // „Ausgeschlossen“ wird nie gemerkt (PLAN.md Abschnitt 14).
  const canRemember = selected !== null && detail.ruleKey !== '' && !selLook.excluded
  const remember = canRemember && (rememberChoice ?? !isOther)
  const summary = detail.sameTextSummary
  const others = summary.count - 1
  const alreadyThere = summary.othersByCategory.find((c) => c.categoryId === selected)?.count ?? 0
  // Ausgeschlossene Käufe stellt „merken“ nie um.
  const moving = selected === null ? 0 : Math.max(0, others - alreadyThere - summary.othersExcluded)
  // Speichern erst, wenn eine andere Kategorie gewählt ist (Plan Abschnitt 10).
  const dirty = selected !== detail.categoryId

  let note: string
  if (!dirty) note = 'Wähle eine andere Kategorie, um diese Position umzustellen.'
  else if (selLook.excluded)
    note =
      '„Ausgeschlossen“ wird nie gemerkt: Nur diese Position zählt dann nicht mehr im Haushaltsbuch, mit ihren Rabatten und ihrem Pfand. Andere Käufe mit diesem Bon-Text bleiben, wie sie sind.'
  else if (selected === null) note = 'Unklassifizierte Positionen erscheinen wieder in der Prüfliste. Andere Käufe mit diesem Bon-Text bleiben, wie sie sind.'
  else if (!detail.ruleKey) note = 'Dieser Bon-Text lässt sich nicht merken; nur diese Position wird geändert.'
  else if (!remember) note = 'Nur diese eine Position wird geändert. Künftige Bons mit diesem Text ordnet weiter das Modell oder eine bestehende Regel ein.'
  else {
    note = `Künftige Bons mit „${detail.rawText}“ kommen automatisch in ${selLook.name}.`
    if (moving > 0) note += ` Außerdem ${moving === 1 ? 'wird 1 weiterer Kauf' : `werden ${moving} weitere Käufe`} mit diesem Bon-Text umgestellt.`
    else if (others > 0) note += ` ${others === 1 ? 'Der weitere Kauf' : `Die ${others} weiteren Käufe`} mit diesem Bon-Text ${others === 1 ? 'ist' : 'sind'} schon so zugeordnet.`
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!dirty || busy) return
    void save(selected, remember)
  }

  /** Speichert `target` (auch „Vorschlag übernehmen“); `rememberIt` wie das Häkchen bzw. sein Standard. */
  async function save(target: number | null, rememberIt: boolean) {
    const tLook = cat(target)
    setBusy(true)
    setError(null)
    try {
      await api.patchItem(
        detail.id,
        target === null ? { categoryId: null } : tLook.excluded ? { excluded: true } : { categoryId: target, remember: rememberIt, applyToSameText: rememberIt },
      )
      const tAlready = summary.othersByCategory.find((c) => c.categoryId === target)?.count ?? 0
      const tMoving = target === null ? 0 : Math.max(0, others - tAlready - summary.othersExcluded)
      const lines = [
        tLook.excluded
          ? `Gespeichert: ${detail.name} ist ausgeschlossen und zählt nicht mehr im Haushaltsbuch.`
          : `Gespeichert: ${detail.name} ist jetzt ${target === null ? 'unklassifiziert' : `in ${tLook.name}`}.`,
      ]
      if (rememberIt) lines.push(tMoving > 0 ? `Für diesen Bon-Text gemerkt, ${tMoving === 1 ? '1 weiterer Kauf' : `${tMoving} weitere Käufe`} umgestellt.` : 'Für diesen Bon-Text gemerkt.')
      if (ctx && ctx.path.startsWith('/positionen?')) {
        const q = parseQuery(ctx.path.slice(ctx.path.indexOf('?') + 1), { von: detail.date, bis: detail.date })
        // Nach dem Speichern: ausgeschlossen über die Kategorie, sonst bleibt nur ein ausgeschlossener Bon.
        const excludedAfter: Exclusion | null = detail.excluded === 'receipt' ? 'receipt' : tLook.excluded ? 'item' : null
        if (matches(detail, q) && !matches({ ...detail, categoryId: target, suggestedCategoryId: null, excluded: excludedAfter }, q)) {
          lines.push(`Sie steht damit nicht mehr in der Liste „${ctx.title}“.`)
        }
      }
      setSelected(target)
      setSaved({ lines, next: nextId })
      setRememberChoice(null)
      setOpen(false)
      onSaved()
      refreshOpen()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  const suggested = detail.categoryId === null && detail.suggestedCategoryId !== null ? detail.suggestedCategoryId : null
  const sugLook = cat(suggested)
  const current = cat(detail.categoryId)

  const options = [...categories.map((c) => c.id), null]
  const areas = AREAS.map((area) => ({ area, ids: options.filter((o) => o !== null && cat(o).area === area) })).filter((a) => a.ids.length > 0)
  const option = (o: number | null) => {
    const l = cat(o)
    const checked = o === selected
    const now = o === detail.categoryId
    return (
      <label
        key={o ?? 'none'}
        className={'cat-option' + (l.unclassified ? ' cat-option-none' : ' cat') + (l.excluded ? ' cat-excluded' : '') + (checked ? ' is-checked' : '')}
        style={l.style}
      >
        <input
          type="radio"
          name="pd-category"
          id={`pd-cat-${o ?? 'ohne'}`}
          value={o ?? ''}
          checked={checked}
          onChange={() => {
            setSelected(o)
            setSaved(null)
          }}
        />
        <span className="cat-option-box" aria-hidden="true">
          {checked ? <Icon name={l.unclassified ? 'question' : 'ok'} size={14} strokeWidth={3} /> : l.excluded && <Icon name="excluded" size={14} strokeWidth={2.4} />}
        </span>
        <span className="cat-option-name">
          {l.name}
          {now && <span className="cat-option-tag">jetzt</span>}
          {o !== null && o === suggested && <span className="cat-option-tag">Vorschlag</span>}
        </span>
      </label>
    )
  }

  return (
    <section className="sec" aria-labelledby="pd-cat-h">
      <SectionHead
        id="pd-cat-h"
        title="Kategorie"
        action={
          <InfoButton title="Kategorie und merken" label="Kategorie erklärt">
            <p className="sh-p">
              <b>Merken</b> heißt: Künftige Bons mit demselben Bon-Text kommen automatisch in diese Kategorie, und frühere Käufe mit diesem Text
              werden umgestellt.
            </p>
            <p className="sh-p">„Sonstiges“ merkt die App nur, wenn du es ankreuzt. „Ausgeschlossen“ wird nie gemerkt – es gilt nur für diesen Kauf.</p>
            {detail.ruleCategoryId !== null && (
              <p className="sh-p">
                Gemerkt: „{detail.ruleKey}“ kommt in <b>{cat(detail.ruleCategoryId).name}</b>.
              </p>
            )}
          </InfoButton>
        }
      />
      <div className="card card-pad pd-card">
        {suggested !== null ? (
          <>
            <p className="pd-now">
              <span className="pd-now-label">Offen</span>
              <span className="pd-origin">{originText(detail)}</span>
            </p>
            <SuggestButton
              swatch={<CategorySwatch look={sugLook} size={11} />}
              label={sugLook.name}
              confidence={detail.confidence}
              disabled={busy}
              ariaLabel={`Vorschlag „${sugLook.name}“ übernehmen`}
              onAccept={() => save(suggested, detail.ruleKey !== '' && (rememberChoice ?? sugLook.key !== OTHER_CATEGORY_KEY))}
            />
            <button type="button" className="btn" aria-haspopup="dialog" onClick={() => setOpen(true)}>
              Selbst wählen
            </button>
          </>
        ) : (
          <button type="button" className="pd-current" aria-haspopup="dialog" onClick={() => setOpen(true)}>
            <span className="pd-current-tag">
              <CategoryTag look={current} size="md" />
            </span>
            <span className="pd-origin">
              {originText(detail)}
              {detail.ruleCategoryId !== null && detail.ruleCategoryId === detail.categoryId && ' Gemerkt.'}
            </span>
            <span className="pd-current-go">
              Ändern
              <Icon name="chevRight" size={16} strokeWidth={2.4} />
            </span>
          </button>
        )}
        {!open && <ErrorBox>{error}</ErrorBox>}
        <div role="status" aria-live="polite">
          <SavedNotice saved={saved} focus />
        </div>
      </div>
      <Sheet
        open={open}
        onClose={() => {
          setOpen(false)
          setSelected(detail.categoryId)
          setRememberChoice(null)
        }}
        title="Kategorie"
        side
        doneLabel="Abbrechen"
        foot={
          <button type="submit" form="pd-cat-form" className="btn btn-primary btn-big" disabled={!dirty || busy}>
            {busy ? 'Wird gespeichert …' : 'Kategorie speichern'}
          </button>
        }
      >
        <form id="pd-cat-form" onSubmit={submit} className="pd-form">
          <fieldset className="pd-fieldset">
            <legend className="visually-hidden">Kategorie für {detail.name}</legend>
            {areas.map((a) => (
              <div key={a.area} className="cat-options-group">
                <span className="f-label">{AREA_LABEL[a.area]}</span>
                <div className="cat-options">{a.ids.map(option)}</div>
              </div>
            ))}
            <div className="cat-options">{option(null)}</div>
          </fieldset>
          <label className="check pd-remember">
            <input type="checkbox" checked={remember} disabled={!canRemember} onChange={(e) => setRememberChoice(e.target.checked)} />
            {selLook.excluded ? 'Für diesen Bon-Text merken (bei „Ausgeschlossen“ nie)' : 'Für diesen Bon-Text merken'}
          </label>
          <p className="pd-note-text" aria-live="polite">
            {note}
          </p>
          <ErrorBox>{error}</ErrorBox>
        </form>
      </Sheet>
    </section>
  )
}

/**
 * Gesundheit (PLAN.md Abschnitt 15): drei Knöpfe, ein Tippen speichert. „Für diesen Bon-Text merken“
 * (vorausgewählt) gilt auch für frühere und künftige Käufe mit diesem Text, außer von Hand eingestuften.
 * Unabhängig von der Kategorie: Hier ändert sich nie die Kategorie.
 */
function HealthSection({ detail, onSaved }: { detail: ItemDetail; onSaved: () => void }) {
  const { refreshOpen } = useLayout()
  const [remember, setRemember] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const canRemember = detail.ruleKey !== ''
  const others = detail.sameTextSummary.othersByHealth
  const moving = (h: Health) => others.filter((o) => !o.user && o.health !== h).reduce((n, o) => n + o.count, 0)
  const byHand = others.filter((o) => o.user).reduce((n, o) => n + o.count, 0)

  const suggested = detail.health === null ? detail.suggestedHealth : null
  const origin =
    detail.health === null
      ? suggested
        ? detail.nameSource === 'guess'
          ? 'Der Name ist nur vermutet, deshalb hat das Modell nicht selbst entschieden.'
          : `Das Modell war unsicher${confidenceText(detail.healthConfidence) ? ` (${confidenceText(detail.healthConfidence)})` : ''}.`
        : 'Noch nicht eingestuft.'
      : detail.healthSource === 'user'
        ? 'Von dir eingestuft.'
        : detail.healthSource === 'rule'
          ? 'Über einen gemerkten Bon-Text eingestuft.'
          : 'Vom Modell eingestuft.'

  async function choose(h: Health) {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const remembered = remember && canRemember
      await api.patchItem(detail.id, { health: h, remember: remembered })
      const n = remembered ? moving(h) : 0
      setSaved(
        `Gespeichert: ${detail.name} ist jetzt „${HEALTH_LABEL[h]}“.` +
          (remembered ? (n > 0 ? ` Für diesen Bon-Text gemerkt, ${n === 1 ? '1 weiterer Kauf' : `${n} weitere Käufe`} umgestellt.` : ' Für diesen Bon-Text gemerkt.') : ''),
      )
      onSaved()
      // eine offene Gesundheit zählt im Zähler „Prüfen“ mit
      refreshOpen()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="sec" aria-labelledby="pd-health-h">
      <SectionHead
        id="pd-health-h"
        title="Gesundheit"
        action={
          <InfoButton title="Gesundheit" label="Gesundheit erklärt">
            <p className="sh-p">
              <b>Bevorzugt</b> und <b>Nicht bevorzugt</b> ergeben die Prozente auf der Seite „Gesundheit“. <b>Ignoriert</b> nimmt die Position nur aus
              diesen Prozenten; in allen Summen zählt sie weiter.
            </p>
            <p className="sh-p">Die Gesundheit ist unabhängig von der Kategorie: Hier ändert sich nie die Kategorie.</p>
            {suggested && (
              <p className="sh-p">Solange sie offen ist, zählt die Position in keinem Prozent; an Summen und Kategorien ändert das nichts.</p>
            )}
          </InfoButton>
        }
      />
      <div className="card card-pad pd-card">
        <p className="pd-now">
          {suggested ? (
            <span className="pd-now-label">Offen</span>
          ) : (
            detail.health === null && <span className="pd-now-label">{healthLabel(null)}</span>
          )}
          <span className="pd-origin">
            {origin}
            {detail.ruleHealth !== null && ` Gemerkt: „${HEALTH_LABEL[detail.ruleHealth]}“.`}
          </span>
        </p>
        {suggested && <HealthSuggestButton suggested={suggested} confidence={detail.healthConfidence} name={detail.name} disabled={busy} onAccept={() => choose(suggested)} />}
        <div className="hl-choices pd-choices" role="group" aria-label="Gesundheit wählen">
          {HEALTHS.map((h) => (
            <button key={h} type="button" className="hl-choice" aria-pressed={detail.health === h} disabled={busy} onClick={() => choose(h)}>
              <HealthSwatch health={h} size={14} />
              <span>{HEALTH_LABEL[h]}</span>
              {detail.health === h && <Icon name="ok" size={14} strokeWidth={3} />}
              {suggested === h && <span className="choice-tag">Vorschlag</span>}
            </button>
          ))}
        </div>
        <label className="check pd-remember">
          <input type="checkbox" checked={remember && canRemember} disabled={!canRemember} onChange={(e) => setRemember(e.target.checked)} />
          Für diesen Bon-Text merken
        </label>
        <p className="pd-note-text">
          {!canRemember
            ? 'Dieser Bon-Text lässt sich nicht merken; nur diese Position wird geändert.'
            : remember
              ? `Gilt auch für frühere und künftige Käufe mit „${detail.rawText}“${byHand > 0 ? ` – außer ${byHand === 1 ? 'einem Kauf' : `${byHand} Käufen`}, die du selbst eingestuft hast` : ''}.`
              : 'Nur diese eine Position wird geändert.'}
        </p>
        <ErrorBox>{error}</ErrorBox>
        <div role="status" aria-live="polite">
          <SavedNotice saved={saved} />
        </div>
      </div>
    </section>
  )
}

/** „Frühere Käufe“ mit demselben Bon-Text, neueste zuerst; eine andere Kategorie ist markiert. */
function SameText({ detail, cat }: { detail: ItemDetail; cat: CategoryLookup }) {
  const s = detail.sameTextSummary
  const year = detail.date.slice(0, 4)
  const priceLink = `/positionen?${new URLSearchParams({ von: `${year}-01-01`, bis: `${year}-12-31`, produkt: detail.ruleKey }).toString()}`
  return (
    <section className="sec" aria-labelledby="pd-same-h">
      <SectionHead
        id="pd-same-h"
        title="Frühere Käufe"
        count={detail.sameText.length > 0 ? s.count - 1 : undefined}
        link={detail.sameText.length > 0 ? { to: priceLink, label: `Alle ${year}` } : undefined}
      />
      {detail.sameText.length === 0 ? (
        <p className="card card-pad pd-text">Das ist der einzige Kauf mit diesem Bon-Text.</p>
      ) : (
        <>
          <p className="pd-same-summary">
            {[
              `${plural(s.count, 'Kauf', 'Käufe')} mit „${detail.ruleKey}“`,
              s.minUnitCents === s.maxUnitCents ? `immer ${eur(s.minUnitCents)} pro Stück` : `${eur(s.minUnitCents)} bis ${eur(s.maxUnitCents)} pro Stück`,
              s.days === 1 ? 'alle am selben Tag' : `an ${s.days} Tagen`,
            ].join(' · ')}
          </p>
          <ul className="list">
            {detail.sameText.map((p) => {
              const other = p.categoryId !== detail.categoryId
              const look = cat(p.categoryId)
              return (
                <li key={p.id}>
                  <Row
                    to={`/positionen/${p.id}`}
                    look={p.excluded ? { ...look, excluded: true, unclassified: false } : look}
                    name={p.name}
                    sub={
                      <>
                        {p.dateFromUpload ? `Upload ${dateLong(p.date)}` : dateLong(p.date)} · {p.merchant ?? 'Unbekannter Händler'} · {look.name}
                        {p.excluded === 'receipt' && (
                          <>
                            {' '}
                            <ExcludedTag>Bon ausgeschlossen</ExcludedTag>
                          </>
                        )}
                        {other && <b className="pd-other"> · andere Kategorie</b>}
                      </>
                    }
                    amount={eur(p.paidCents)}
                  />
                </li>
              )
            })}
          </ul>
          {s.count - 1 > detail.sameText.length && <p className="pd-same-summary">und {s.count - 1 - detail.sameText.length} weitere</p>}
        </>
      )}
    </section>
  )
}

/** Das Foto, gekürzt; Tippen oder „Ganzes Foto zeigen“ öffnet den Betrachter. Eine Markierung der Zeile kommt später (VISION.md Punkt 2). */
function PhotoCard({ detail, merchant }: { detail: ItemDetail; merchant: string }) {
  const [broken, setBroken] = useState(false)
  const photo = detail.photo
  const open = (el: Element) => photo && openPhotoViewer([{ src: photo.imageUrl, label: merchant, alt: `Foto des Bons von ${merchant}` }], 0, el)
  return (
    <section className="sec pd-photo" aria-labelledby="pd-photo-h">
      <SectionHead id="pd-photo-h" title="Foto vom Bon" />
      {!photo || broken ? (
        <p className="card card-pad pd-text">Kein Foto vorhanden.</p>
      ) : (
        <div className="card pd-photo-card">
          <button type="button" className="pd-photo-frame" aria-label="Ganzes Foto zeigen" onClick={(e) => open(e.currentTarget)}>
            <img src={photo.imageUrl} alt={`Foto des Bons von ${merchant}`} onError={() => setBroken(true)} />
          </button>
          <button type="button" className="btn btn-small" onClick={(e) => open(e.currentTarget)}>
            <Icon name="expand" size={18} strokeWidth={2.2} />
            Ganzes Foto zeigen
          </button>
        </div>
      )}
    </section>
  )
}
