// Prüfen (Richtung C, docs/DESIGN.md „Bereich Prüfen“): eine Frage pro Karte – groß gestellt, mit dem
// Ausschnitt vom Foto und großen Antworten, „Später“ legt sie für diese Sitzung zurück. Umschaltbar auf die
// Liste für Massenarbeit (`?ansicht=liste`). Prüf-API und „merken“ wie bisher (PLAN.md Abschnitte 14, 15, 19, 20).
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { footCenter, headCenter, lineCenter } from '../../../shared/review-crop.ts'
import type {
  Category,
  Health,
  Item,
  PartLink,
  ReceiptPatch,
  ReviewGroup,
  ReviewItem,
  ReviewLink,
  ReviewReceipt,
  ReviewResponse,
} from '../../../shared/types.ts'
import { api, errorText, useLoad } from '../api.ts'
import {
  MERCHANT_TYPE_LABEL,
  MONTHS_LONG,
  OTHER_CATEGORY_KEY,
  categoriesByArea,
  categoryLookup,
  dateLong,
  eur,
  eurSigned,
  parseCents,
  plural,
  type CategoryLook,
  type CategoryLookup,
} from '../format.ts'
import { HEALTHS, HEALTH_LABEL, HealthFillCard, HealthSwatch, HealthTag } from '../health-ui.tsx'
import { JoinCard, JoinsSection } from '../parts-ui.tsx'
import { openPhotoViewer, type ViewerPhoto } from '../photo-viewer.tsx'
import { moneyOf } from '../receipt-checks.tsx'
import {
  AnswerAlt,
  AnswerLater,
  AnswerYes,
  CROP_RATIO,
  DateForm,
  PhotoCrop,
  Question,
  RawLine,
  RememberCheck,
  type QuestionVariant,
} from '../review-ui.tsx'
import {
  CategorySwatch,
  CategoryTag,
  Disclosure,
  ErrorBox,
  Icon,
  InfoButton,
  InfoList,
  Loading,
  MoreButton,
  RemovableChip,
  SectionHead,
  Segmented,
  Steps,
  confidenceText,
  useLayout,
} from '../ui.tsx'
import '../styles/pruefen.css'

// ---- Was offen ist ----------------------------------------------------------------------------------

/** Kategorie offen: noch keine Kategorie (mit oder ohne Vorschlag). */
const categoryOpen = (i: ReviewItem) => i.categoryId === null
/** Gesundheit offen: Das Modell war unsicher und hat nur vorgeschlagen. */
const healthOpen = (i: ReviewItem) => i.health === null && i.suggestedHealth !== null
const anyOpen = (i: ReviewItem) => categoryOpen(i) || healthOpen(i)

/** Filter (Adresse `?offen=kategorie|gesundheit`). */
type OpenFilter = '' | 'kategorie' | 'gesundheit'
/** Ansicht (Adresse `?ansicht=liste`; ohne = Karten). */
type View = 'karten' | 'liste'

/** Eine Frage = eine Karte. Ein Bon mit Duplikat und Datum ergibt zwei Karten, eine Gruppe mit offener Kategorie und Gesundheit auch. */
type Card =
  | { kind: 'join'; key: string; link: PartLink }
  | { kind: 'dup'; key: string; r: ReviewReceipt }
  | { kind: 'cur'; key: string; r: ReviewReceipt }
  | { kind: 'date'; key: string; r: ReviewReceipt }
  | { kind: 'link'; key: string; link: ReviewLink }
  | { kind: 'cat'; key: string; group: ReviewGroup }
  | { kind: 'health'; key: string; group: ReviewGroup }

/**
 * Reihenfolge: erst Fotos zusammensetzen (ändert Bons), dann Bons (Duplikat vor allem anderen), dann
 * Rabattfragen, dann alle Kategorien und zuletzt die Gesundheit – gleiche Fragen hintereinander, damit der
 * Daumen im Takt bleibt.
 */
function buildCards(review: ReviewResponse, filter: OpenFilter): Card[] {
  const cat: Card[] = review.groups.filter((g) => g.items.some(categoryOpen)).map((group) => ({ kind: 'cat', key: `cat:${group.key}`, group }))
  const health: Card[] = review.groups.filter((g) => g.items.some(healthOpen)).map((group) => ({ kind: 'health', key: `health:${group.key}`, group }))
  if (filter === 'kategorie') return cat
  if (filter === 'gesundheit') return health
  const cards: Card[] = review.joins.map((link) => ({ kind: 'join', key: `join:${link.id}`, link }))
  for (const r of review.receipts) if (r.reasons.includes('duplicate') && r.duplicate) cards.push({ kind: 'dup', key: `dup:${r.id}`, r })
  for (const r of review.receipts) if (r.reasons.includes('foreign_currency')) cards.push({ kind: 'cur', key: `cur:${r.id}`, r })
  for (const r of review.receipts) if (r.dateIssue) cards.push({ kind: 'date', key: `date:${r.id}`, r })
  for (const link of review.links) cards.push({ kind: 'link', key: `link:${link.discount.id}`, link })
  return [...cards, ...cat, ...health]
}

/** Art der Frage als kurzer Text (Marke „! …“ und Liste „Noch offen“). */
function kickOf(card: Card, cat: CategoryLookup): string {
  switch (card.kind) {
    case 'join':
      return 'Gehören zusammen?'
    case 'dup':
      return card.r.duplicate?.match === 'sure' ? 'Doppelt' : 'Vielleicht doppelt'
    case 'cur':
      return 'Nicht in Euro'
    case 'date':
      return card.r.dateIssue === 'missing' ? 'Datum fehlt' : card.r.dateIssue === 'uncertain' ? 'Datum unsicher' : 'Datum unplausibel'
    case 'link':
      return 'Rabatt ohne Bezug'
    case 'cat': {
      const items = card.group.items.filter(categoryOpen)
      const s = items[0]?.suggestedCategoryId
      const base = s != null && !cat(s).unclassified ? 'Kategorie unsicher' : 'Kategorie offen'
      return items.length > 1 ? `${base} · ${items.length} Käufe` : base
    }
    case 'health': {
      const n = card.group.items.filter(healthOpen).length
      return n > 1 ? `Gesundheit offen · ${n} Käufe` : 'Gesundheit offen'
    }
  }
}

const merchantName = (m: string | null) => m ?? 'Unbekannter Händler'

/** Händler, Tag und Betrag der Frage (Fuß der Karte, Liste „Noch offen“) und der Bon dazu. */
function placeOf(card: Card): { text: string; receiptId: number | null } {
  if (card.kind === 'join') {
    const { upper, lower } = card.link
    const m = upper.merchant ?? lower.merchant
    const printed = card.link.sumCheck.printedCents
    return { text: [merchantName(m), lower.date ?? upper.date ? dayShort(lower.date ?? upper.date) : null, printed != null ? eur(printed) : null].filter(Boolean).join(' · '), receiptId: null }
  }
  if (card.kind === 'dup' || card.kind === 'cur' || card.kind === 'date') {
    const r = card.r
    return { text: `${merchantName(r.merchant)} · ${dayShort(r.date)} · ${moneyOf(r).amount(r.printedTotalCents ?? r.itemsTotalCents)}`, receiptId: r.id }
  }
  const first = card.kind === 'link' ? card.link.discount : card.group.items[0]!
  const receipts = card.kind === 'link' ? 1 : new Set(card.group.items.map((i) => i.receiptId)).size
  return {
    text: [merchantName(first.merchant), dayShort(first.date), receipts > 1 ? `${receipts} Bons` : null].filter(Boolean).join(' · '),
    receiptId: first.receiptId,
  }
}

/** Zeile in der Liste „Noch offen“: Bon-Text wie gedruckt (Helix Mono) oder der Händler, darunter Art und Ort. */
function nextOf(card: Card, cat: CategoryLookup): { title: string; mono: boolean; sub: string } {
  const kick = kickOf(card, cat)
  if (card.kind === 'link') return { title: card.link.discount.rawText, mono: true, sub: `${kick} · ${merchantName(card.link.discount.merchant)}` }
  if (card.kind === 'cat' || card.kind === 'health') {
    const first = card.group.items[0]!
    return { title: first.rawText, mono: true, sub: `${kick} · ${merchantName(first.merchant)}` }
  }
  const [merchant, ...rest] = placeOf(card).text.split(' · ')
  return { title: merchant!, mono: false, sub: [kick, ...rest].join(' · ') }
}

// ---- Texte ------------------------------------------------------------------------------------------

function dayShort(iso: string | null): string {
  if (!iso) return 'ohne Datum'
  const [, m, d] = iso.split('-')
  return `${d}.${m}.`
}

/** „29. November“, mit Jahr, wenn es nicht das laufende ist */
function dayMonth(iso: string, withYear = iso.slice(0, 4) !== String(new Date().getFullYear())): string {
  const [y, m, d] = iso.split('-').map(Number)
  return `${d}. ${MONTHS_LONG[m! - 1]}${withYear ? ` ${y}` : ''}`
}

function priceText(items: ReviewItem[]): string {
  const prices = [...new Set(items.map((i) => i.priceCents))].sort((a, b) => a - b)
  if (items.length === 1) return eur(prices[0]!)
  if (prices.length === 1) return `je ${eur(prices[0]!)}`
  return `${eur(prices[0]!)} – ${eur(prices.at(-1)!)}`
}

/** Warum das gedruckte Datum unsicher ist, in Worten (wie am Bon). */
function dateDoubt(text: string): string {
  if (/(^|[^\d?])\?\d[./-]/.test(text)) return 'erste Ziffer nicht lesbar'
  if (text.includes('?')) return text.split('?').length === 2 ? 'eine Ziffer nicht lesbar' : 'Ziffern nicht lesbar'
  if (/(^|[^\d])\d[./-]\d{2}[./-]/.test(text)) return 'erste Ziffer evtl. abgeschnitten'
  return 'unsicher gelesen'
}

const SOURCE_SHORT = { photo: 'Tag des Fotos', file: 'Dateidatum', upload: 'Tag des Hochladens', printed: 'vom Bon', user: 'von dir bestätigt' } as const

/** Satz, woher das geschätzte Datum kommt */
function sourceSentence(r: ReviewReceipt): string {
  if (!r.date) return ''
  if (r.dateSource === 'photo') return `Das Foto ist vom ${dayMonth(r.date)}.`
  if (r.dateSource === 'file') return `Die Datei ist vom ${dayMonth(r.date)}.`
  if (r.dateSource === 'upload') return `Hochgeladen am ${dayMonth(r.date)}.`
  return ''
}

/** Was der Name ist: der lesbare Name, bei vermutetem Namen der Bon-Text (der Name steht dann im Satz darunter). */
function subjectOf(item: ReviewItem): string {
  if (item.nameSource === 'guess') return `„${item.rawText}“`
  return item.name?.trim() || item.rawText
}

const readUnsure = (i: ReviewItem) => i.readStatus !== 'ok' || i.textStatus === 'uncertain' || i.textStatus === 'unreadable'

/** Satz über die Position: vermuteter Name oder die Produktart, wenn sie mehr sagt als der Name. */
function aboutItem(item: ReviewItem): string | null {
  if (item.nameSource === 'guess') return `Vielleicht ${item.name} – Name vermutet.`
  const type = item.productType?.trim()
  if (!type) return null
  const name = (item.name || item.rawText).toLowerCase()
  return name.includes(type.toLowerCase()) ? null : `${type}.`
}

// ---- Bild und Zusammenhang einer Position ----------------------------------------------------------

/** Ausschnitt um die Zeile; ohne Foto die Zeilen davor und danach als Text (damit sich ein Kürzel deuten lässt). */
function ItemMedia({ item, variant, all }: { item: ReviewItem; variant: QuestionVariant; all: ReviewItem[] }) {
  const center = item.photo && item.lineNo != null ? lineCenter(item.photo, item.lineNo) : null
  if (item.photo && center != null) {
    // Betrachter mit allen Fotos der Gruppe (je Foto einmal), beginnend bei diesem
    const photos: ViewerPhoto[] = []
    for (const i of all) {
      if (i.photo && !photos.some((p) => p.src === i.photo!.url)) photos.push({ src: i.photo.url, label: `${merchantName(i.merchant)} · ${dateLong(i.date)}` })
    }
    return (
      <PhotoCrop
        src={item.photo.url}
        center={center}
        mark={item.mark}
        ratio={CROP_RATIO[variant]}
        label={`Foto des Bons ${merchantName(item.merchant)}`}
        photos={photos}
        start={Math.max(0, photos.findIndex((p) => p.src === item.photo!.url))}
      />
    )
  }
  const n = (x: ReviewItem['before']) => (x ? `${x.rawText}  ${eurSigned(x.priceCents)}` : null)
  return (
    <div className="rv-ctx" aria-label="Zeilen davor und danach auf dem Bon">
      <span>{n(item.before) ?? 'Bon-Anfang'}</span>
      <b>
        <span>{item.rawText}</span>
        <span>{eurSigned(item.priceCents)}</span>
      </b>
      <span>{n(item.after) ?? 'Bon-Ende'}</span>
    </div>
  )
}

/** Gelesene Zeile unter dem Ausschnitt (nur mit Ausschnitt; ohne steht sie im Zusammenhang). */
function ItemRaw({ item, items }: { item: ReviewItem; items: ReviewItem[] }) {
  if (!item.photo || item.lineNo == null) return null
  const unsure = readUnsure(item)
  return (
    <RawLine
      label={unsure ? 'Unsicher gelesen' : 'Gelesen'}
      unsure={unsure}
      text={
        <>
          {items.length > 1 && `${items.length}× `}
          {item.rawText}
        </>
      }
      amount={item.kind === 'item' ? priceText(items) : eurSigned(item.priceCents)}
    />
  )
}

/** Angaben zur Position im Info-Sheet: Händler, Zusammenhang, Name, Sicherheit, alle Käufe. */
function ItemFacts({ item, items, conf }: { item: ReviewItem; items: ReviewItem[]; conf?: string | null }) {
  const neighbor = (x: ReviewItem['before'], edge: string) => (x ? `${x.rawText} ${eurSigned(x.priceCents)}` : edge)
  const rows: [ReactNode, ReactNode][] = [
    ['Händler', merchantName(item.merchant)],
    ['Datum', <span className="num">{dateLong(item.date)}</span>],
  ]
  if (item.merchantType) rows.push(['Händlerart', MERCHANT_TYPE_LABEL[item.merchantType]])
  rows.push(['Davor', <span className="rv-mono">{neighbor(item.before, 'Bon-Anfang')}</span>])
  rows.push(['Danach', <span className="rv-mono">{neighbor(item.after, 'Bon-Ende')}</span>])
  if (item.name && item.name.trim().toLowerCase() !== item.rawText.trim().toLowerCase()) {
    rows.push(['Gelesen als', item.nameSource === 'guess' ? `${item.name} (Name vermutet)` : item.name])
  }
  if (readUnsure(item)) rows.push(['Lesung', item.note ? `unsicher – ${item.note}` : 'unsicher'])
  if (conf) rows.push(['Sicherheit', conf])
  return (
    <>
      <InfoList items={rows} />
      {items.length > 1 && (
        <>
          <p className="sh-p">
            <b>{plural(items.length, 'Kauf', 'Käufe')} mit diesem Bon-Text</b> – die Antwort gilt für alle:
          </p>
          <ul className="rv-buys">
            {items.map((i) => (
              <li key={i.id}>
                <Link to={`/bons/${i.receiptId}`}>
                  {merchantName(i.merchant)} · {dateLong(i.date)}
                </Link>
                <span className="num">{eur(i.priceCents)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="sh-p">
        <Link to={`/bons/${item.receiptId}`}>Bon ansehen</Link>
      </p>
    </>
  )
}

const CROP_NOTE = 'Der Ausschnitt ist aus der Nummer der Zeile geschätzt und kann etwas daneben liegen. Tippen öffnet das ganze Foto.'

// ---- Fragen ------------------------------------------------------------------------------------------

interface Ctx {
  variant: QuestionVariant
  categories: Category[]
  cat: CategoryLookup
  busy: boolean
  meta: ReactNode
  act: Actions
}

interface Actions {
  assign: (group: ReviewGroup, categoryId: number, remember: boolean) => void
  rate: (group: ReviewGroup, health: Health, remember: boolean) => void
  exclude: (group: ReviewGroup, item: ReviewItem) => void
  answerLink: (link: ReviewLink, a: LinkAnswer, text: string) => void
  patchReceipt: (r: ReviewReceipt, patch: ReceiptPatch, text: string) => void
  deleteReceipt: (r: ReviewReceipt) => void
  acceptJoin: (link: PartLink) => void
  rejectJoin: (link: PartLink) => void
}

type LinkAnswer = { scope: 'item'; parentId: number } | { scope: 'receipt' }

/** Bis zu vier Kategorien aus dem Bereich des Vorschlags (nach Rang), für die schnelle Wahl. */
function quickPicks(categories: Category[], cat: CategoryLookup, suggestionId: number | null): Category[] {
  if (suggestionId == null || cat(suggestionId).unclassified) return []
  const area = cat(suggestionId).area
  return categories
    .filter((c) => c.id !== suggestionId && cat(c.id).area === area && !cat(c.id).excluded)
    .sort((a, b) => cat(a.id).rank - cat(b.id).rank)
    .slice(0, 4)
}

function CategoryQuestion({ group, ctx }: { group: ReviewGroup; ctx: Ctx }) {
  const { cat, busy, act } = ctx
  const [all, setAll] = useState(false)
  const [excludeOpen, setExcludeOpen] = useState(false)
  const [remember, setRemember] = useState(true)
  const [rememberOther, setRememberOther] = useState(false)
  const items = group.items.filter(categoryOpen)
  const item = items[0]!
  const count = group.items.length
  const first = group.items[0]!
  const suggestionId = item.suggestedCategoryId != null && !cat(item.suggestedCategoryId).unclassified ? item.suggestedCategoryId : null
  const suggestion = suggestionId != null ? cat(suggestionId) : null
  const isOther = (id: number) => cat(id).key === OTHER_CATEGORY_KEY
  // „Sonstiges“ wird standardmäßig nicht gemerkt; nur wenn hier ausdrücklich angekreuzt.
  const rememberFor = (id: number) => (isOther(id) ? rememberOther : remember)
  const conf = suggestion ? confidenceText(item.confidence) : null
  const quick = quickPicks(ctx.categories, cat, suggestionId)
  // Ohne Vorschlag gleich alle Kategorien – in der Liste erst auf Wunsch (sonst wird sie sehr lang)
  const showAll = all || (!suggestion && ctx.variant === 'hero')
  // „Ausgeschlossen“ wird nie gemerkt und nie für eine ganze Gruppe vergeben.
  const pick = (c: Category) => (cat(c.id).excluded ? (count === 1 ? act.exclude(group, first) : setExcludeOpen(true)) : act.assign(group, c.id, rememberFor(c.id)))
  const pickButton = (c: Category) => {
    const look = cat(c.id)
    return (
      <button key={c.id} type="button" className="rv-pick" disabled={busy} onClick={() => pick(c)}>
        <CategorySwatch look={look} size={14} />
        <span className="rv-pick-name">
          {c.name}
          {look.excluded && <small>{count > 1 ? 'Käufe einzeln wählen' : 'nie gemerkt'}</small>}
          {c.id === suggestionId && <small>Vorschlag</small>}
        </span>
      </button>
    )
  }
  const sub = [
    aboutItem(item),
    suggestion?.key === OTHER_CATEGORY_KEY
      ? 'Vorschlag „Sonstiges“ – das vergibt die App nie selbst.'
      : suggestion
        ? conf
          ? `Vorschlag zu ${conf} sicher.`
          : 'Mit Vorschlag.'
        : 'Kein Vorschlag – bitte selbst wählen.',
    items.length > 1 ? `Gilt für alle ${items.length} Käufe.` : null,
  ]
    .filter(Boolean)
    .join(' ')
  return (
    <Question
      variant={ctx.variant}
      id={`cat-${item.id}`}
      kick={kickOf({ kind: 'cat', key: '', group }, cat)}
      meta={ctx.meta}
      info={{
        title: 'Warum diese Frage?',
        content: (
          <>
            <p className="sh-p">
              {item.nameSource === 'guess'
                ? 'Der Name ist nur vermutet – solche Positionen ordnet die App nie selbst ein.'
                : suggestion?.key === OTHER_CATEGORY_KEY
                  ? '„Sonstiges“ vergibt die App nie selbst, sie schlägt es nur vor.'
                  : suggestion
                    ? `Die KI hat einen Vorschlag${conf ? ` (zu ${conf} sicher)` : ''}, ordnet aber nicht selbst ein – sie war zu unsicher, oder die Position kam über „Sonstiges neu prüfen“.`
                    : 'Die KI hatte keinen Vorschlag.'}{' '}
              Bis du entscheidest, zählt der Betrag als „Unklassifiziert“.
            </p>
            <p className="sh-p">
              <b>Mit „merken“</b> bekommen künftige Bons mit diesem Text dieselbe Kategorie, ohne Rückfrage. „Sonstiges“ wird nur gemerkt, wenn du
              es ausdrücklich ankreuzst, „Ausgeschlossen“ nie. „Später“ lässt die Frage offen.
            </p>
            <ItemFacts item={item} items={group.items} conf={conf} />
            {item.photo && <p className="sh-p">{CROP_NOTE}</p>}
          </>
        ),
      }}
      media={<ItemMedia item={item} variant={ctx.variant} all={group.items} />}
      raw={<ItemRaw item={item} items={group.items} />}
      question={<>{subjectOf(item)}: welche Kategorie?</>}
      sub={sub}
      after={
        <div className="rv-after">
          {excludeOpen && count > 1 && (
            <div className="rv-exclude">
              <p className="rv-exclude-t">Käufe einzeln ausschließen – die anderen bleiben offen.</p>
              <ul>
                {group.items.map((it) => {
                  const text = `${merchantName(it.merchant)} · ${dateLong(it.date)} · ${eur(it.priceCents)}`
                  return (
                    <li key={it.id}>
                      <span>{text}</span>
                      <button type="button" className="btn btn-small" disabled={busy} aria-label={`Kauf ${text} ausschließen`} onClick={() => act.exclude(group, it)}>
                        <Icon name="excluded" size={14} strokeWidth={2.4} />
                        Ausschließen
                      </button>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
          <RememberCheck checked={remember} onChange={setRemember}>
            Für diesen Bon-Text merken
          </RememberCheck>
          {suggestion?.key === OTHER_CATEGORY_KEY && (
            <RememberCheck checked={rememberOther} onChange={setRememberOther}>
              Auch „Sonstiges“ merken
            </RememberCheck>
          )}
        </div>
      }
    >
      {suggestion && (
        <AnswerYes
          lead={
            <span className="rv-sw" aria-hidden="true">
              <CategorySwatch look={suggestion} size={34} />
            </span>
          }
          title={suggestion.name}
          sub="Vorschlag übernehmen"
          disabled={busy}
          onClick={() => act.assign(group, suggestionId!, rememberFor(suggestionId!))}
        />
      )}
      {!showAll && quick.length > 0 && <div className="rv-picks">{quick.map(pickButton)}</div>}
      {suggestion ? (
        <AnswerLater expanded={all} onClick={() => setAll((a) => !a)}>
          {all ? 'Weniger Kategorien' : 'Alle Kategorien …'}
        </AnswerLater>
      ) : (
        ctx.variant === 'list' && (
          <AnswerAlt expanded={all} onClick={() => setAll((a) => !a)}>
            {all ? 'Weniger zeigen' : 'Kategorie wählen'}
            <Icon name="chevDown" size={16} strokeWidth={2.4} />
          </AnswerAlt>
        )
      )}
      {showAll && (
        <div className="rv-all" role="group" aria-label={`Kategorie für ${item.rawText}`}>
          {categoriesByArea(ctx.categories, cat).map((g) => (
            <div key={g.area} className="rv-area">
              <span className="rv-area-t">{g.label}</span>
              <div className="rv-picks">{g.items.map(pickButton)}</div>
            </div>
          ))}
        </div>
      )}
    </Question>
  )
}

function HealthQuestion({ group, ctx }: { group: ReviewGroup; ctx: Ctx }) {
  const { busy, act } = ctx
  const [remember, setRemember] = useState(true)
  const items = group.items.filter(healthOpen)
  const item = items[0]!
  const suggested = item.suggestedHealth!
  const conf = confidenceText(item.healthConfidence)
  const others = HEALTHS.filter((h) => h !== suggested)
  const sub = [
    aboutItem(item),
    conf ? `Vorschlag zu ${conf} sicher.` : null,
    items.length > 1 ? `Gilt für alle ${items.length} Käufe.` : null,
  ]
    .filter(Boolean)
    .join(' ')
  return (
    <Question
      variant={ctx.variant}
      id={`health-${item.id}`}
      kick={kickOf({ kind: 'health', key: '', group }, ctx.cat)}
      meta={ctx.meta}
      info={{
        title: 'Warum diese Frage?',
        content: (
          <>
            <p className="sh-p">
              Die KI war bei der Gesundheit unsicher{conf ? ` (Vorschlag zu ${conf} sicher)` : ''}. Bis du entscheidest, zählt die Position in keinem
              Prozent; an Summen und Kategorien ändert sich nichts.
            </p>
            <p className="sh-p">
              <b>Bevorzugt</b> und <b>Nicht bevorzugt</b> gehen in die Prozente ein, <b>Ignoriert</b> nicht (z. B. Drogerie). Mit „merken“ gilt die
              Wahl auch für künftige Bons mit diesem Text.
            </p>
            <ItemFacts item={item} items={group.items} conf={conf} />
            {item.photo && <p className="sh-p">{CROP_NOTE}</p>}
          </>
        ),
      }}
      media={<ItemMedia item={item} variant={ctx.variant} all={group.items} />}
      raw={<ItemRaw item={item} items={group.items} />}
      question={<>{subjectOf(item)}: bevorzugt?</>}
      sub={sub || undefined}
      after={
        <div className="rv-after">
          <RememberCheck checked={remember} onChange={setRemember}>
            Für diesen Bon-Text merken
          </RememberCheck>
        </div>
      }
    >
      <AnswerYes
        lead={
          <span className="rv-sw rv-sw-health" aria-hidden="true">
            <HealthSwatch health={suggested} size={22} />
          </span>
        }
        title={HEALTH_LABEL[suggested]}
        sub="Vorschlag übernehmen"
        disabled={busy}
        onClick={() => act.rate(group, suggested, remember)}
      />
      <div className="rv-two">
        {others.map((h) => (
          <AnswerAlt key={h} disabled={busy} onClick={() => act.rate(group, h, remember)}>
            <HealthSwatch health={h} size={14} />
            {HEALTH_LABEL[h]}
          </AnswerAlt>
        ))}
      </div>
    </Question>
  )
}

function LinkQuestion({ link, ctx }: { link: ReviewLink; ctx: Ctx }) {
  const { cat, busy, act } = ctx
  const d = link.discount
  type Opt = { id: 'previous' | 'next' | 'receipt'; label: string; item: Item | null; answer: LinkAnswer; text: string }
  const name = (i: Item) => i.name || i.rawText
  const opts: Opt[] = []
  if (link.previous) opts.push({ id: 'previous', label: 'Davor', item: link.previous, answer: { scope: 'item', parentId: link.previous.id }, text: `auf ${name(link.previous)}` })
  if (link.next) opts.push({ id: 'next', label: 'Danach', item: link.next, answer: { scope: 'item', parentId: link.next.id }, text: `auf ${name(link.next)}` })
  opts.push({ id: 'receipt', label: 'Ganzer Einkauf', item: null, answer: { scope: 'receipt' }, text: 'ganzer Einkauf' })
  const suggested = opts.find((o) => o.id === link.suggestion) ?? null
  const rest = opts.filter((o) => o !== suggested)
  const optBody = (o: Opt) =>
    o.item ? (
      <>
        <span className="rv-opt-l">{o.label}</span>
        <span className="rv-opt-name">{name(o.item)}</span>
        <span className="rv-opt-meta">
          <span className="num">{eur(o.item.priceCents)}</span>
          <CategoryTag look={cat(o.item.categoryId)} />
        </span>
      </>
    ) : (
      <>
        <span className="rv-opt-l">{o.label}</span>
        <span className="rv-opt-meta">anteilig auf alle Artikel</span>
      </>
    )
  const neighbors = [link.previous, link.next].filter((x): x is Item => x !== null).map(name)
  return (
    <Question
      variant={ctx.variant}
      id={`link-${d.id}`}
      kick={kickOf({ kind: 'link', key: '', link }, cat)}
      meta={ctx.meta}
      info={{
        title: 'Warum diese Frage?',
        content: (
          <>
            <p className="sh-p">
              Ein Rabatt ohne Prozent und ohne klaren Bezug. Er zählt bei dem Artikel, dem du ihn zuordnest; „Ganzer Einkauf“ verteilt ihn anteilig auf
              alle Artikel des Bons.
            </p>
            <ItemFacts item={d} items={[d]} />
            {d.photo && <p className="sh-p">{CROP_NOTE}</p>}
          </>
        ),
      }}
      media={<ItemMedia item={d} variant={ctx.variant} all={[d]} />}
      raw={<ItemRaw item={d} items={[d]} />}
      question="Zu welchem Artikel gehört der Rabatt?"
      sub={neighbors.length === 2 ? `Er steht zwischen ${neighbors[0]} und ${neighbors[1]}.` : undefined}
    >
      {suggested && (
        <AnswerYes
          title={suggested.item ? name(suggested.item) : 'Ganzer Einkauf'}
          sub={suggested.item ? `${suggested.label} · ${eur(suggested.item.priceCents)} · Vorschlag` : 'anteilig auf alle Artikel · Vorschlag'}
          disabled={busy}
          onClick={() => act.answerLink(link, suggested.answer, suggested.text)}
        />
      )}
      <div className="rv-opts" role="group" aria-label="Rabatt zuordnen">
        {rest.map((o) => (
          <button key={o.id} type="button" className="rv-opt" disabled={busy} onClick={() => act.answerLink(link, o.answer, o.text)}>
            {optBody(o)}
          </button>
        ))}
      </div>
    </Question>
  )
}

/** Kopf oder Fuß eines Bons als Ausschnitt (Datum, Währung); ohne Foto nichts. */
function ReceiptCrop({ r, part, variant }: { r: ReviewReceipt; part: 'head' | 'foot'; variant: QuestionVariant }) {
  const photo = part === 'head' ? r.photos[0] : r.photos.at(-1)
  if (!photo) return null
  const photos: ViewerPhoto[] = r.photos.map((p, i) => ({ src: p.url, label: r.photos.length > 1 ? `${merchantName(r.merchant)} · Foto ${i + 1}` : merchantName(r.merchant) }))
  return (
    <PhotoCrop
      src={photo.url}
      center={part === 'head' ? headCenter(photo) : footCenter(photo)}
      ratio={CROP_RATIO[variant]}
      label={`Foto des Bons ${merchantName(r.merchant)}`}
      photos={photos}
      start={r.photos.indexOf(photo)}
    />
  )
}

function ReceiptRaw({ r }: { r: ReviewReceipt }) {
  const money = moneyOf(r)
  return (
    <RawLine plain label="Bon" text={`${merchantName(r.merchant)} · ${plural(r.itemCount, 'Artikel', 'Artikel')}`} amount={money.amount(r.printedTotalCents ?? r.itemsTotalCents)} />
  )
}

function DateQuestion({ r, ctx }: { r: ReviewReceipt; ctx: Ctx }) {
  const { busy, act } = ctx
  const [other, setOther] = useState(false)
  const issue = r.dateIssue!
  const keep = (text: string) => act.patchReceipt(r, { date: r.date }, text)
  const choose = (d: string) => act.patchReceipt(r, { date: d }, `Datum ${dateLong(d)}`)
  const printed = r.dateText ? `Auf dem Bon: „${r.dateText}“` : null
  const candidates = issue === 'implausible' ? r.dateCandidates : r.dateCandidates.length > 1 ? r.dateCandidates : []
  const alternatives = candidates.filter((d) => d !== r.date)
  let question: string
  let sub: string
  if (issue === 'missing') {
    question = r.date ? `Am ${dayMonth(r.date)} eingekauft?` : 'Wann war der Einkauf?'
    sub = `Auf dem Bon steht kein Datum. ${sourceSentence(r)}`.trim()
  } else if (issue === 'uncertain') {
    question = alternatives.length > 0 ? 'Welcher Tag stimmt?' : r.date ? `Am ${dayMonth(r.date)} eingekauft?` : 'Wann war der Einkauf?'
    sub = printed ? `${printed} – ${dateDoubt(r.dateText!)}.` : 'Das Datum ist unsicher gelesen.'
  } else {
    const after = r.capturedOn !== null && r.dateCandidates.length > 0 && r.dateCandidates[0]! > r.capturedOn
    question = 'Welches Datum stimmt?'
    sub = `${printed ?? 'Das Datum auf dem Bon'} – ${after ? 'liegt nach der Aufnahme' : 'liegt mehr als 400 Tage vor der Aufnahme'}${r.capturedOn ? ` (${dateLong(r.capturedOn)})` : ''}.`
  }
  const source = r.dateSource && r.dateSource in SOURCE_SHORT ? SOURCE_SHORT[r.dateSource as keyof typeof SOURCE_SHORT] : null
  return (
    <Question
      variant={ctx.variant}
      id={`date-${r.id}`}
      kick={kickOf({ kind: 'date', key: '', r }, ctx.cat)}
      meta={ctx.meta}
      info={{
        title: 'Warum diese Frage?',
        content: (
          <>
            <p className="sh-p">
              {issue === 'missing'
                ? 'Auf dem Bon steht kein Datum. Die App zählt ihn am Tag des Fotos, der Datei oder des Hochladens – bis du es bestätigst.'
                : issue === 'uncertain'
                  ? 'Das Datum ist nicht sicher gelesen, z. B. weil eine Ziffer fehlt. Die App zählt den Bon an der wahrscheinlichsten Lesart.'
                  : 'Das gedruckte Datum passt nicht zur Aufnahme des Fotos.'}
            </p>
            <InfoList
              items={[
                ['Gezählt am', <span className="num">{dateLong(r.date)}</span>],
                ['Woher', r.dateSource ? SOURCE_SHORT[r.dateSource] : '–'],
                ['Wie gedruckt', <span className="num">{r.dateText ?? 'nicht gedruckt oder nicht gelesen'}</span>],
                ['Aufgenommen', <span className="num">{r.capturedOn ? dateLong(r.capturedOn) : '–'}</span>],
              ]}
            />
            <p className="sh-p">
              <Link to={`/bons/${r.id}`}>Bon ansehen</Link>
            </p>
            {r.photos.length > 0 && <p className="sh-p">{CROP_NOTE.replace('aus der Nummer der Zeile', 'aus Kopf und Summe des Bons')}</p>}
          </>
        ),
      }}
      media={<ReceiptCrop r={r} part={issue === 'missing' ? 'head' : 'foot'} variant={ctx.variant} />}
      raw={<ReceiptRaw r={r} />}
      question={question}
      sub={sub}
    >
      {r.date && (
        <AnswerYes
          title={issue === 'missing' || alternatives.length === 0 ? `Ja, ${dayMonth(r.date)}` : dayMonth(r.date)}
          sub={issue === 'missing' ? (source ?? 'geschätzt') : 'so gezählt'}
          disabled={busy}
          ariaLabel={`Datum ${dateLong(r.date)} übernehmen`}
          onClick={() => keep(`Datum ${dateLong(r.date)} bestätigt`)}
        />
      )}
      {alternatives.length > 0 && (
        <div className={alternatives.length === 1 ? 'rv-one' : 'rv-two'} role="group" aria-label="Datum wählen">
          {alternatives.map((d) => (
            <AnswerAlt key={d} disabled={busy} ariaLabel={`Datum ${dateLong(d)} übernehmen`} onClick={() => choose(d)}>
              {dayMonth(d)}
            </AnswerAlt>
          ))}
        </div>
      )}
      {alternatives.length === 0 && r.date ? (
        <AnswerAlt onClick={() => setOther((o) => !o)} pressed={other}>
          Anderes Datum
        </AnswerAlt>
      ) : (
        <AnswerLater expanded={other} onClick={() => setOther((o) => !o)}>
          Anderes Datum …
        </AnswerLater>
      )}
      {(other || !r.date) && <DateForm initial={r.date ?? ''} busy={busy} onSubmit={(d) => choose(d)} />}
    </Question>
  )
}

function CurrencyQuestion({ r, ctx }: { r: ReviewReceipt; ctx: Ctx }) {
  const { busy, act } = ctx
  const [value, setValue] = useState('')
  const [invalid, setInvalid] = useState(false)
  const id = `rv-euro-${r.id}`
  function submit(e: FormEvent) {
    e.preventDefault()
    const cents = parseCents(value)
    if (cents == null || cents <= 0) return setInvalid(true)
    setInvalid(false)
    act.patchReceipt(r, { euroCents: cents }, `umgerechnet: ${eur(cents)}`)
  }
  const money = moneyOf(r)
  return (
    <Question
      variant={ctx.variant}
      id={`cur-${r.id}`}
      kick={kickOf({ kind: 'cur', key: '', r }, ctx.cat)}
      meta={ctx.meta}
      info={{
        title: 'Warum diese Frage?',
        content: (
          <>
            <p className="sh-p">
              Die Beträge stehen in {r.currency}. Trag den Euro-Betrag ein, der abgebucht wurde (Kontoauszug, Karten-App). Die App rechnet alle
              Zeilen anteilig um; bis dahin zählt der Bon nicht mit.
            </p>
            <p className="sh-p">
              <Link to={`/bons/${r.id}`}>Bon ansehen</Link>
            </p>
          </>
        ),
      }}
      media={<ReceiptCrop r={r} part="foot" variant={ctx.variant} />}
      raw={
        <RawLine
          label={r.printedTotalCents != null ? 'Summe laut Bon' : 'Summe der Zeilen'}
          text=""
          amount={money.amount(r.printedTotalCents ?? r.itemsTotalCents)}
        />
      }
      question="Wie viel Euro wurden abgebucht?"
      sub={`Beträge in ${r.currency}. Bis dahin zählt der Bon nicht mit.`}
    >
      <form className="rv-euro" onSubmit={submit}>
        <label className="rv-euro-field" htmlFor={id}>
          <span className="visually-hidden">Abgebucht in Euro</span>
          <input
            id={id}
            className="rv-euro-input"
            inputMode="decimal"
            placeholder="0,00"
            autoComplete="off"
            aria-invalid={invalid || undefined}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          <span className="rv-euro-unit" aria-hidden="true">
            €
          </span>
        </label>
        {invalid && (
          <span className="rv-error" role="alert">
            <i className="bang" aria-hidden="true">
              !
            </i>
            Betrag wie 63,52 eingeben
          </span>
        )}
        <AnswerYes type="submit" title="Umrechnen" sub="alle Zeilen anteilig in Euro" disabled={busy} />
      </form>
    </Question>
  )
}

function DuplicateQuestion({ r, ctx }: { r: ReviewReceipt; ctx: Ctx }) {
  const { busy, act } = ctx
  const [confirm, setConfirm] = useState(false)
  const d = r.duplicate!
  // Eintrag von Hand, den es auch als fotografierten Bon gibt (PLAN.md Abschnitt 27): Er hat kein Foto.
  const manual = r.origin === 'manual'
  const own = manual ? 'Dein Eintrag' : 'Dieser Bon'
  const other = [merchantName(d.merchant), d.date ? dateLong(d.date) : null, eur(d.totalCents)].filter(Boolean).join(' · ')
  const both: ViewerPhoto[] = []
  if (d.ownPhotoUrl) both.push({ src: d.ownPhotoUrl, label: own })
  if (d.photoUrl) both.push({ src: d.photoUrl, label: 'Anderer Bon' })
  const frame = (url: string | null, label: string) => (
    <figure className="rv-dup-fig">
      {url ? (
        <button
          type="button"
          className="rv-dup-photo"
          aria-label={`Foto „${label}“ in voller Größe öffnen`}
          onClick={(e) => openPhotoViewer(both, both.findIndex((b) => b.label === label), e.currentTarget)}
        >
          <img src={url} alt="" loading="lazy" draggable={false} />
          <span className="rv-crop-zoom" aria-hidden="true">
            <Icon name="expand" size={16} strokeWidth={2.4} />
          </span>
        </button>
      ) : (
        <div className="rv-dup-photo rv-dup-none">{manual && label === own ? 'von Hand' : 'kein Foto'}</div>
      )}
      <figcaption className="rv-fig-cap">{label}</figcaption>
    </figure>
  )
  return (
    <Question
      variant={ctx.variant}
      id={`dup-${r.id}`}
      kick={kickOf({ kind: 'dup', key: '', r }, ctx.cat)}
      meta={ctx.meta}
      info={{
        title: 'Warum diese Frage?',
        content: (
          <>
            <p className="sh-p">
              {manual
                ? 'Händler, Tag und Betrag passen zu einem fotografierten Bon – vielleicht hast du den Einkauf von Hand eingetragen und den Bon später doch fotografiert.'
                : d.match === 'sure'
                  ? 'Händler, Tag, Uhrzeit, Summe und Bon- oder TSE-Nummer stimmen überein.'
                  : 'Vieles stimmt überein, aber nicht alles – vielleicht derselbe Bon, zweimal fotografiert.'}{' '}
              Doppelte Bons zählen nicht mit, bis du entscheidest. Gelöscht wird nie automatisch.
            </p>
            <InfoList
              items={[
                [own, `${merchantName(r.merchant)} · ${dateLong(r.date)} · ${moneyOf(r).amount(r.printedTotalCents ?? r.itemsTotalCents)}`],
                ['Anderer Bon', other],
              ]}
            />
            <p className="sh-p">
              <Link to={`/bons/${r.id}`}>{manual ? 'Eintrag ansehen' : 'Diesen Bon ansehen'}</Link> · <Link to={`/bons/${d.receiptId}`}>Anderen Bon ansehen</Link>
            </p>
          </>
        ),
      }}
      media={
        <div className="rv-dup">
          {frame(d.ownPhotoUrl, own)}
          {frame(d.photoUrl, 'Anderer Bon')}
        </div>
      }
      question={manual ? 'Ist das derselbe Einkauf?' : 'Ist das derselbe Bon?'}
      sub={
        <>
          {manual ? 'Dein Eintrag von Hand sieht aus wie ' : d.match === 'sure' ? 'Derselbe Bon wie ' : 'Sieht aus wie '}
          <Link to={`/bons/${d.receiptId}`} className="rv-link">
            {other}
          </Link>
          . Zählt nicht mit, bis du entscheidest.
        </>
      }
    >
      {confirm ? (
        <>
          <AnswerYes
            lead={
              <span className="rv-ck" aria-hidden="true">
                <Icon name="trash" size={18} strokeWidth={2.2} />
              </span>
            }
            title="Wirklich löschen"
            sub={`${merchantName(r.merchant)} · ${dateLong(r.date)} – der andere Bon bleibt`}
            disabled={busy}
            onClick={() => act.deleteReceipt(r)}
          />
          <AnswerAlt onClick={() => setConfirm(false)}>Abbrechen</AnswerAlt>
        </>
      ) : (
        <>
          <AnswerYes
            title="Ja, doppelt"
            sub={manual ? 'Meinen Eintrag löschen, der Bon bleibt' : 'Diesen Bon löschen, der andere bleibt'}
            disabled={busy}
            onClick={() => setConfirm(true)}
          />
          <AnswerAlt disabled={busy} onClick={() => act.patchReceipt(r, { notDuplicate: true }, 'kein Duplikat – zählt mit')}>
            Nein, mitzählen
          </AnswerAlt>
        </>
      )}
    </Question>
  )
}

function CardView({ card, ctx }: { card: Card; ctx: Ctx }) {
  switch (card.kind) {
    case 'join':
      return (
        <JoinCard
          link={card.link}
          busy={ctx.busy}
          variant={ctx.variant}
          meta={ctx.meta}
          onAccept={() => ctx.act.acceptJoin(card.link)}
          onReject={() => ctx.act.rejectJoin(card.link)}
        />
      )
    case 'dup':
      return <DuplicateQuestion r={card.r} ctx={ctx} />
    case 'cur':
      return <CurrencyQuestion r={card.r} ctx={ctx} />
    case 'date':
      return <DateQuestion r={card.r} ctx={ctx} />
    case 'link':
      return <LinkQuestion link={card.link} ctx={ctx} />
    case 'cat':
      return <CategoryQuestion group={card.group} ctx={ctx} />
    case 'health':
      return <HealthQuestion group={card.group} ctx={ctx} />
  }
}

/** Händler, Tag und Link zum Bon (oben in der Liste, unter der Karte). */
function Place({ card }: { card: Card }) {
  const { text, receiptId } = placeOf(card)
  if (receiptId == null) return <span>{text}</span>
  return (
    <Link to={`/bons/${receiptId}`} className="rv-place" aria-label={`Bon ansehen: ${text}`}>
      {text}
      <Icon name="chevRight" size={15} strokeWidth={2.4} />
    </Link>
  )
}

// ---- Seite ---------------------------------------------------------------------------------------------

interface LogEntry {
  id: number
  raw: string
  /** raw ist Bon-Text wie gedruckt (Helix Mono); sonst Händler o. Ä. */
  printed?: boolean
  count: number
  look?: CategoryLook
  health?: Health
  text?: string
  /** „nicht gemerkt“ (Sonstiges ohne Häkchen, Merken abgewählt) */
  notRemembered?: boolean
  /** z. B. Fotos doch zusammensetzen lassen */
  undo?: { label: string; run: () => void }
}

const LATER_KEY = 'hb-pruefen-spaeter'

function readLater(): string[] {
  try {
    const raw = sessionStorage.getItem(LATER_KEY)
    const list = raw ? (JSON.parse(raw) as unknown) : []
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function saveLater(list: string[]) {
  try {
    sessionStorage.setItem(LATER_KEY, JSON.stringify(list))
  } catch {
    // ohne Speicher gilt „Später“ nur, bis die Seite verlassen wird
  }
}

let logId = 0

export default function ReviewPage() {
  const { refreshOpen } = useLayout()
  const load = useLoad(() => Promise.all([api.review(), api.categories()]), [])
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const filterParam = params.get('offen')
  const filter: OpenFilter = filterParam === 'kategorie' || filterParam === 'gesundheit' ? filterParam : ''
  const view: View = params.get('ansicht') === 'liste' ? 'liste' : 'karten'
  const [busy, setBusy] = useState(false)
  const [rechecking, setRechecking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [log, setLog] = useState<LogEntry[]>([])
  const [answered, setAnswered] = useState(0)
  const [later, setLaterState] = useState<string[]>(readLater)
  const [focus, setFocus] = useState<string | null>(null)
  const [moreOpen, setMoreOpen] = useState(false)
  const cardRef = useRef<HTMLDivElement>(null)

  const review: ReviewResponse | undefined = load.data?.[0]
  const categories: Category[] = load.data?.[1] ?? []
  const cat = categoryLookup(categories)

  function setLater(list: string[]) {
    setLaterState(list)
    saveLater(list)
  }

  /** Adresse ändern, ohne einen neuen Eintrag im Verlauf (Filter und Ansicht ersetzen ihn). */
  function setParam(name: 'offen' | 'ansicht', value: string) {
    setParams(
      (p) => {
        const next = new URLSearchParams(p)
        if (value) next.set(name, value)
        else next.delete(name)
        return next
      },
      { replace: true },
    )
  }

  function drop(update: (r: ReviewResponse) => ReviewResponse) {
    load.setData((d) => (d ? [update(d[0]), d[1]] : d))
  }

  /**
   * Gruppen nach einer Änderung neu zusammensetzen: `change` ändert die Positionen einer Gruppe; was danach
   * nichts Offenes mehr hat, fällt weg. Die Zähler folgen (jede Position zählt einmal).
   */
  function updateGroup(group: ReviewGroup, change: (items: ReviewItem[]) => ReviewItem[]) {
    drop((r) => {
      const groups = r.groups.flatMap((g) => {
        if (g.key !== group.key) return [g]
        const items = change(g.items).filter(anyOpen)
        return items.length > 0 ? [{ ...g, items }] : []
      })
      const all = (list: ReviewGroup[]) => list.flatMap((g) => g.items)
      const before = all(r.groups)
      const after = all(groups)
      return {
        ...r,
        groups,
        openCount: r.openCount - (before.length - after.length),
        categoryOpenCount: r.categoryOpenCount - (before.filter(categoryOpen).length - after.filter(categoryOpen).length),
        healthOpenCount: r.healthOpenCount - (before.filter(healthOpen).length - after.filter(healthOpen).length),
      }
    })
  }

  /** Nach einer Antwort: weiter zur nächsten Karte (oben auf der Seite), Zähler in der Navigation neu. */
  function answeredOne(entry: Omit<LogEntry, 'id'>): number {
    const id = ++logId
    setAnswered((n) => n + 1)
    setFocus(null)
    setLog((l) => [{ ...entry, id }, ...l].slice(0, 6))
    refreshOpen()
    // Karte (teils) unter dem klebenden Kopf: nach oben
    const top = cardRef.current?.getBoundingClientRect().top
    const cover = document.querySelector('.hd')?.getBoundingClientRect().bottom ?? 0
    if (view === 'karten' && top !== undefined && top < cover) window.scrollTo({ top: 0 })
    return id
  }

  async function run(fn: () => Promise<void>) {
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  async function reloadReview() {
    const fresh = await api.review()
    load.setData((d) => (d ? [fresh, d[1]] : d))
    refreshOpen()
  }

  const act: Actions = {
    assign: (group, categoryId, remember) =>
      run(async () => {
        const ids = group.items.filter(categoryOpen).map((i) => i.id)
        await api.assignReview({ itemIds: ids, categoryId, remember })
        updateGroup(group, (items) => items.map((i) => (categoryOpen(i) ? { ...i, categoryId, suggestedCategoryId: null } : i)))
        answeredOne({ raw: group.items[0]!.rawText, count: ids.length, look: cat(categoryId), notRemembered: !remember })
      }),
    rate: (group, health, remember) =>
      run(async () => {
        const ids = group.items.filter(healthOpen).map((i) => i.id)
        await api.assignReview({ itemIds: ids, health, remember })
        updateGroup(group, (items) => items.map((i) => (healthOpen(i) ? { ...i, health, suggestedHealth: null, healthSource: 'user' } : i)))
        answeredOne({ raw: group.items[0]!.rawText, count: ids.length, health, notRemembered: !remember })
      }),
    exclude: (group, item) =>
      run(async () => {
        await api.patchItem(item.id, { excluded: true })
        // Ausgeschlossenes zählt nirgends – auch eine offene Gesundheit ist damit erledigt.
        updateGroup(group, (items) => items.filter((i) => i.id !== item.id))
        const excludedCategory = categories.find((c) => cat(c.id).excluded)
        answeredOne({ raw: item.rawText, count: 1, ...(excludedCategory ? { look: cat(excludedCategory.id) } : { text: 'ausgeschlossen' }) })
      }),
    answerLink: (link, a, text) =>
      run(async () => {
        await api.patchItem(link.discount.id, { link: a })
        drop((r) => ({ ...r, links: r.links.filter((l) => l.discount.id !== link.discount.id), openCount: r.openCount - 1 }))
        answeredOne({ raw: link.discount.rawText, count: 1, text })
      }),
    patchReceipt: (r, patch, text) =>
      run(async () => {
        await api.patchReceipt(r.id, patch)
        await reloadReview()
        answeredOne({ raw: merchantName(r.merchant), printed: false, count: 1, text })
      }),
    deleteReceipt: (r) =>
      run(async () => {
        await api.deleteReceipt(r.id)
        await reloadReview()
        answeredOne({ raw: merchantName(r.merchant), printed: false, count: 1, text: 'als doppelt gelöscht' })
      }),
    acceptJoin: (link) =>
      run(async () => {
        const { receiptId } = await api.confirmLink(link.id)
        await reloadReview()
        navigate(`/bons/${receiptId}`, { state: { joined: { linkId: link.id, lines: link.pairs.length } } })
      }),
    rejectJoin: (link) =>
      run(async () => {
        await api.rejectLink(link.id)
        await reloadReview()
        const m = merchantName(link.upper.merchant ?? link.lower.merchant).replace(/\s+Marken-Discount$/i, '')
        const total = (p: PartLink['upper']) => eur(p.printedTotalCents ?? p.itemsTotalCents)
        let id = 0
        id = answeredOne({
          raw: `${m} ${total(link.upper)} und ${total(link.lower)}`,
          printed: false,
          count: 1,
          text: 'bleiben zwei Bons',
          undo: {
            label: 'Rückgängig',
            run: () =>
              run(async () => {
                await api.reopenLink(link.id)
                setLog((l) => l.filter((x) => x.id !== id))
                setAnswered((n) => Math.max(0, n - 1))
                await reloadReview()
              }),
          },
        })
      }),
  }

  async function recheck() {
    setRechecking(true)
    setError(null)
    try {
      await api.recheckOther()
      await reloadReview()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setRechecking(false)
    }
  }

  const cards = review ? buildCards(review, filter) : []
  const laterSet = new Set(later)
  const focused = focus ? (cards.find((c) => c.key === focus) ?? null) : null
  const fresh = cards.filter((c) => !laterSet.has(c.key))
  const skipped = later.map((k) => cards.find((c) => c.key === k)).filter((c): c is Card => c !== undefined)
  // Reihenfolge: die gewählte Karte vorn, dann die noch nicht zurückgelegten, dann „Später“ in der Reihenfolge des Zurücklegens
  const order = [...(focused ? [focused] : []), ...fresh.filter((c) => c !== focused), ...skipped.filter((c) => c !== focused)]
  const current = focused ?? fresh[0] ?? null
  // Fortschritt dieser Sitzung: beantwortet und zurückgelegt liegen hinter, die Frage jetzt und der Rest vor dir
  const passed = answered + skipped.filter((c) => c !== current).length
  const total = answered + cards.length
  const position = passed + 1

  // Zurückgelegte Karten, die es nicht mehr gibt (anderswo beantwortet), vergessen
  useEffect(() => {
    if (!review) return
    const keys = new Set(buildCards(review, '').map((c) => c.key))
    if (later.some((k) => !keys.has(k))) setLater(later.filter((k) => keys.has(k)))
  }, [review]) // eslint-disable-line react-hooks/exhaustive-deps

  function skip() {
    if (!current) return
    setLater([...later.filter((k) => k !== current.key), current.key])
    setFocus(null)
  }
  /** „Zurück“: die zuletzt zurückgelegte Frage wieder vorn */
  const backKey = [...later].reverse().find((k) => k !== current?.key && cards.some((c) => c.key === k)) ?? null
  function back() {
    if (!backKey) return
    setLater(later.filter((k) => k !== backKey))
    setFocus(backKey)
  }
  function show(card: Card) {
    setFocus(card.key)
    if (laterSet.has(card.key)) setLater(later.filter((k) => k !== card.key))
    window.scrollTo({ top: 0 })
  }

  const viewSwitch = (
    <Segmented<View>
      label="Ansicht"
      size="sm"
      className="rv-switch"
      value={view}
      onChange={(v) => setParam('ansicht', v === 'liste' ? 'liste' : '')}
      options={[
        ['karten', 'Karten'],
        ['liste', 'Liste'],
      ]}
    />
  )

  const head = (
    <div className={'rv-head' + (view === 'liste' ? ' rv-head-list' : '')}>
      <div className="rv-head-l">
        {/* Der Name steht im Kopf der App (nav.tsx) */}
        <h1 className="visually-hidden">Prüfen</h1>
        {view === 'karten' && backKey && (
          <button type="button" className="appbar-back" onClick={back} aria-label="Zurück zur zuletzt zurückgelegten Frage">
            <Icon name="chevLeft" size={22} />
            Zurück
          </button>
        )}
      </div>
      {view === 'karten' && review && current && (
        <p className="rv-count" aria-live="polite">
          {position} <span>von {total}</span>
        </p>
      )}
      {view === 'karten' && review && !current && cards.length === 0 && answered > 0 && <p className="rv-count rv-count-done">fertig</p>}
      <div className="rv-head-r">{viewSwitch}</div>
    </div>
  )

  if (!review) {
    return (
      <div className={'view view-wide rv-page' + (view === 'liste' ? ' rv-page-list' : '')}>
        <div className="rv-main">
          {head}
          {load.error ? <ErrorBox onRetry={load.reload}>{load.error}</ErrorBox> : <Loading />}
        </div>
      </div>
    )
  }

  const filterChip = filter && (
    <div className="rv-filter">
      <RemovableChip label={filter === 'gesundheit' ? 'Nur Gesundheit' : 'Nur Kategorie'} onRemove={() => setParam('offen', '')} />
    </div>
  )

  const ctxFor = (card: Card, variant: QuestionVariant): Ctx => ({ variant, categories, cat, busy, act, meta: <Place card={card} /> })

  // ---- Mehr: Sonstiges neu prüfen, Gesundheit nachtragen (eingeklappt) ----
  const tools = (review.otherRecheckCount > 0 || review.healthMissing.receipts > 0) && (
    <section className="sec rv-tools" aria-labelledby="rv-tools-title">
      <SectionHead id="rv-tools-title" title="Mehr" />
      <div className="acc">
        {review.otherRecheckCount > 0 && (
          <Disclosure title="Sonstiges neu prüfen" sub={plural(review.otherRecheckCount, 'Position', 'Positionen')}>
            <div className="rv-tool">
              <p className="rv-tool-s">
                {plural(review.otherRecheckCount, 'Position steht', 'Positionen stehen')} in „Sonstiges“. Mit den neuen Kategorien (Baby & Kind, Tanken &
                Auto, Tabak) passt vieles besser. Die App schlägt für jede Position neu vor und legt sie hier vor – umgeordnet wird nichts ohne dich.
              </p>
              <button type="button" className="btn" disabled={rechecking || busy} onClick={recheck}>
                <Icon name={rechecking ? 'running' : 'review'} size={18} strokeWidth={2.2} />
                {rechecking ? 'Wird geprüft …' : `Sonstiges neu prüfen (${review.otherRecheckCount})`}
              </button>
            </div>
          </Disclosure>
        )}
        {/* Gesundheit und Produktart für Bons von vor der Einstufung (PLAN.md Abschnitt 15) */}
        {review.healthMissing.receipts > 0 && (
          <Disclosure title="Gesundheit nachtragen" sub={plural(review.healthMissing.receipts, 'Bon', 'Bons')}>
            <div className="rv-fill">
              <HealthFillCard missing={review.healthMissing} onFilled={load.reload} />
            </div>
          </Disclosure>
        )}
      </div>
    </section>
  )

  const logView = log.length > 0 && (
    <section className="sec rv-log" aria-live="polite" aria-labelledby="rv-log-title">
      <SectionHead id="rv-log-title" title="Gerade beantwortet" />
      <ul className="list">
        {log.map((l) => (
          <li key={l.id} className="rv-log-row">
            <span className={'rv-log-raw' + (l.printed === false ? '' : ' rv-mono')}>
              {l.count > 1 && `${l.count}× `}
              {l.raw}
            </span>
            <span className="rv-log-to">
              <Icon name="forward" size={14} strokeWidth={2.4} />
              {l.look ? <CategoryTag look={l.look} /> : l.health ? <HealthTag health={l.health} /> : <span>{l.text}</span>}
              {l.notRemembered && <span className="rv-log-note">nicht gemerkt</span>}
            </span>
            {l.undo && (
              <button type="button" className="btn btn-small" disabled={busy} onClick={l.undo.run}>
                {l.undo.label}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  )

  // ---- Liste: alles auf einmal, nach Art ----
  if (view === 'liste') {
    const listCtx = (c: Card) => ctxFor(c, 'list')
    const groupCards = cards.filter((c) => c.kind === 'cat' || c.kind === 'health')
    const itemCount = review.groups.reduce((n, g) => n + g.items.length, 0)
    const receiptCards = cards.filter((c) => c.kind === 'dup' || c.kind === 'cur' || c.kind === 'date')
    const linkCards = cards.filter((c) => c.kind === 'link')
    return (
      <div className="view view-wide rv-page rv-page-list">
        {head}
        <ErrorBox>{error}</ErrorBox>
        {!filter && review.joins.length > 0 && (
          <JoinsSection joins={review.joins} busy={busy} onAccept={act.acceptJoin} onReject={act.rejectJoin} meta={(l) => <Place card={{ kind: 'join', key: '', link: l }} />} />
        )}
        {!filter && receiptCards.length > 0 && (
          <section className="sec" aria-labelledby="rv-receipts-title">
            <SectionHead id="rv-receipts-title" title="Bons nachsehen" count={receiptCards.length} />
            <div className="rv-grid">
              {receiptCards.map((c) => (
                <CardView key={c.key} card={c} ctx={listCtx(c)} />
              ))}
            </div>
          </section>
        )}
        {!filter && linkCards.length > 0 && (
          <section className="sec" aria-labelledby="rv-links-title">
            <SectionHead id="rv-links-title" title="Rabatt zuordnen" count={linkCards.length} />
            <div className="rv-grid">
              {linkCards.map((c) => (
                <CardView key={c.key} card={c} ctx={listCtx(c)} />
              ))}
            </div>
          </section>
        )}
        {review.groups.length > 0 && (
          <section className="sec" aria-labelledby="rv-groups-title">
            <SectionHead id="rv-groups-title" title="Einsortieren" count={plural(itemCount, 'Position', 'Positionen')} />
            {review.categoryOpenCount > 0 && review.healthOpenCount > 0 && (
              <Segmented<OpenFilter>
                label="Zeigen"
                className="rv-seg"
                value={filter}
                onChange={(v) => setParam('offen', v)}
                options={[
                  ['', `Alle ${itemCount}`],
                  ['kategorie', `Kategorie ${review.categoryOpenCount}`],
                  ['gesundheit', `Gesundheit ${review.healthOpenCount}`],
                ]}
              />
            )}
            <div className="rv-grid">
              {groupCards.map((c) => (
                <CardView key={c.key} card={c} ctx={listCtx(c)} />
              ))}
            </div>
            {groupCards.length === 0 && (
              <p className="rv-none">
                {filter === 'gesundheit' ? 'Keine Gesundheit offen.' : 'Keine Kategorie offen.'}{' '}
                <button type="button" className="link-button" onClick={() => setParam('offen', '')}>
                  Alle zeigen
                </button>
              </p>
            )}
          </section>
        )}
        {/* mit Filter ohne Treffer sagt es schon „Einsortieren“ */}
        {cards.length === 0 && review.groups.length === 0 && (
          <DoneHero
            answered={answered}
            skipped={0}
            filter={filter}
            filteredAway={filter !== '' && buildCards(review, '').length > 0}
            onShowAll={() => setParam('offen', '')}
            onShowSkipped={() => {}}
          />
        )}
        {logView}
        {tools}
      </div>
    )
  }

  // ---- Karten: eine Frage nach der anderen ----
  const shownCount = 8
  const rest = order.filter((c) => c !== current)
  return (
    <div className="view view-wide rv-page">
      <div className="rv-main">
        {head}
        {current && (
          // höchstens 30 Stücke, sonst werden sie am Handy zu schmal
          <Steps total={Math.min(total, 30)} done={Math.round((passed / total) * Math.min(total, 30))} label={`Frage ${position} von ${total}`} />
        )}
        {filterChip}
        <ErrorBox>{error}</ErrorBox>
        <div ref={cardRef} className="rv-stage">
          {current ? (
            <div key={current.key} className="rv-enter">
              <CardView card={current} ctx={ctxFor(current, 'hero')} />
            </div>
          ) : (
            <DoneHero
              answered={answered}
              skipped={skipped.length}
              filter={filter}
              filteredAway={filter !== '' && buildCards(review, '').length > 0}
              onShowAll={() => setParam('offen', '')}
              onShowSkipped={() => {
                setLater([])
                setFocus(null)
              }}
            />
          )}
        </div>
        {current && (
          <div className="rv-foot">
            <Place card={current} />
            <button type="button" className="rv-skip" onClick={skip} aria-label="Später – diese Frage zurücklegen">
              Später
              <Icon name="chevRight" size={16} strokeWidth={2.4} />
            </button>
          </div>
        )}
      </div>
      <aside className="rv-side" aria-label="Weitere Fragen und Werkzeuge">
        {rest.length > 0 && (
          <section className="sec rv-next" aria-labelledby="rv-next-title">
            <SectionHead
              id="rv-next-title"
              title="Noch offen"
              count={rest.length}
              action={
                <button type="button" className="lnk rv-to-list" onClick={() => setParam('ansicht', 'liste')}>
                  Als Liste
                  <Icon name="chevRight" size={17} />
                </button>
              }
            />
            <ul className="list">
              {(moreOpen ? rest : rest.slice(0, shownCount)).map((c) => (
                <li key={c.key}>
                  <button type="button" className="row row-plain rv-next-row" onClick={() => show(c)}>
                    <span>
                      <span className={'r-name' + (nextOf(c, cat).mono ? ' rv-mono' : '')}>{nextOf(c, cat).title}</span>
                      <span className="r-sub">
                        {nextOf(c, cat).sub}
                        {laterSet.has(c.key) && ' · später'}
                      </span>
                    </span>
                    <Icon name="chevRight" size={16} strokeWidth={2.4} />
                  </button>
                </li>
              ))}
            </ul>
            {rest.length > shownCount && (
              <MoreButton expanded={moreOpen} onClick={() => setMoreOpen((o) => !o)}>
                {moreOpen ? 'Weniger zeigen' : `Alle ${rest.length} zeigen`}
              </MoreButton>
            )}
          </section>
        )}
        {logView}
        {tools}
      </aside>
    </div>
  )
}

/** Fertig: alles beantwortet (oder nur noch „Später“ übrig, oder der Filter lässt nichts übrig). */
function DoneHero({
  answered,
  skipped,
  filter,
  filteredAway,
  onShowAll,
  onShowSkipped,
}: {
  answered: number
  skipped: number
  filter: OpenFilter
  filteredAway?: boolean
  onShowAll: () => void
  onShowSkipped: () => void
}) {
  let title = 'Alles geprüft'
  let sub =
    answered > 0
      ? `${plural(answered, 'Antwort', 'Antworten')}. Sie zählen sofort in der Auswertung, und die App merkt sie sich für dieselben Bon-Texte.`
      : 'Gerade ist nichts offen. Neue Fragen kommen mit dem nächsten Bon.'
  let main: ReactNode = (
    <Link to="/auswertung" className="rv-yes">
      <span className="rv-ck" aria-hidden="true">
        <Icon name="forward" size={19} strokeWidth={2.6} />
      </span>
      <span className="rv-yes-t">
        <b>Zur Übersicht</b>
        <small>{answered > 0 ? 'Deine Antworten zählen schon mit' : 'Ausgaben des Monats'}</small>
      </span>
    </Link>
  )
  let second: ReactNode = null
  if (skipped > 0) {
    title = 'Fast geschafft'
    sub = `${plural(skipped, 'Frage hast', 'Fragen hast')} du auf später gelegt.`
    main = <AnswerYes title="Jetzt ansehen" sub="was du zurückgelegt hast" onClick={onShowSkipped} />
    second = (
      <Link to="/auswertung" className="rv-alt">
        Zur Übersicht
      </Link>
    )
  } else if (filter && filteredAway) {
    title = filter === 'gesundheit' ? 'Keine Gesundheit offen' : 'Keine Kategorie offen'
    sub = 'Andere Fragen sind noch offen.'
    main = <AnswerYes title="Alle Fragen zeigen" onClick={onShowAll} />
  }
  return (
    <section className="hero-card rv-card rv-done" aria-labelledby="rv-done-title">
      <span className="rv-big-ck" aria-hidden="true">
        <Icon name="check" size={34} strokeWidth={3} />
      </span>
      <h2 id="rv-done-title" className="rv-q">
        {title}
      </h2>
      <p className="rv-s">{sub}</p>
      <div className="rv-ans">
        {main}
        {second}
      </div>
    </section>
  )
}
