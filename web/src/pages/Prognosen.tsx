// Seite „Prognosen“ (PLAN.md Abschnitt 16) im Stil Richtung C: Held mit der Hochrechnung des laufenden
// Monats, darunter die Einkaufsliste, der Monatsverlauf als Diagramm, je Kategorie, weitere Prognosen und
// Nachkaufen. Rechenwege und Legenden stehen hinter dem „i“. Gerechnet wird ohne Modell auf dem Server
// (`GET /forecast`, shared/forecast.ts); die Seite gilt immer für heute. Unsicheres ist gestrichelt, bunt
// sind nur Kategorien. Abhaken der Einkaufsliste bleibt im Browser (`useShoppingList` in forecast-ui.tsx).
import { useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router'
import { dayNum, isoOf } from '../../../shared/forecast.ts'
import type { CategoryProjection, ForecastResponse, MonthProjection, RestockItem, RestockState } from '../../../shared/types.ts'
import { api, useLoad } from '../api.ts'
import { AREA_LABEL, categoryLookup, dateLong, dateShort, eur, eurShort, plural, type CategoryLook, type CategoryLookup } from '../format.ts'
import {
  ProjectionChart,
  WEEKDAYS_ADVERB,
  WEEKDAYS_SHORT,
  dayRange,
  dayWithWeekday,
  euros,
  monthName,
  monthShortName,
  rhythm,
  shortMerchant,
  useShoppingList,
  type ShoppingListState,
} from '../forecast-ui.tsx'
import { rememberedRange, type Range } from '../period.ts'
import { useWidth, withRange } from '../uebersicht-ui.tsx'
import {
  Badge,
  Disclosure,
  Dot,
  ErrorBox,
  FilterChip,
  Hero,
  Icon,
  InfoButton,
  InfoList,
  Loading,
  MoreButton,
  Row,
  SectionHead,
  SignalTag,
} from '../ui.tsx'
import '../styles/uebersicht.css'

export default function ForecastPage() {
  // Der Zeitraum der Auswertung gilt hier nicht (Prognosen sind immer für heute); Links zu den Positionen
  // nehmen den zuletzt gesehenen mit.
  const { from, to } = rememberedRange()
  const load = useLoad(() => Promise.all([api.forecast(), api.categories()]), [])
  const f = load.data?.[0] ?? null
  const cat = categoryLookup(load.data?.[1])

  return (
    <div className="view view-wide ov-page ov-prog">
      <h1 className="visually-hidden">Prognosen</h1>
      <ErrorBox onRetry={load.reload}>{load.error}</ErrorBox>
      {!f ? !load.error && <Loading /> : <ForecastBody f={f} cat={cat} range={{ from, to }} />}
    </div>
  )
}

function ForecastBody({ f, cat, range }: { f: ForecastResponse; cat: CategoryLookup; range: Range }) {
  const list = useShoppingList(f, cat)
  const m = f.month
  const showCats = m.status !== 'none' && m.byCategory.length > 0
  return (
    <>
      <div className="ov-top">
        <ProjectionHero f={f} cat={cat} />
        <div className="ov-side">
          {m.status === 'none' ? <ProjectionEmpty m={m} /> : <ProjectionStats m={m} />}
          <NextTrip f={f} />
        </div>
      </div>
      <div className="ov-cols fc-cols">
        <div className="ov-col">
          {m.status !== 'none' && (
            <section className="sec fc-sec-chart" aria-labelledby="fc-chart-h">
              <SectionHead
                id="fc-chart-h"
                title="Verlauf"
                count={monthName(m.month)}
                action={
                  <InfoButton title="Verlauf lesen">
                    <ChartLegend m={m} />
                  </InfoButton>
                }
              />
              <div className="card fc-chart-card">
                <ProjectionChart m={m} />
                {m.planned.length > 0 && (
                  <p className="fc-planned">
                    <span>Eingeplant</span>
                    {m.planned.map((p) => (
                      <span key={p.key} className="fc-planned-item">
                        <Dot look={cat(p.categoryId)} />
                        {p.name} ~{eurShort(p.cents)} um den {dateShort(p.date)}
                      </span>
                    ))}
                  </p>
                )}
              </div>
            </section>
          )}
          {showCats && <Categories m={m} cat={cat} />}
        </div>
        <div className="ov-col">
          <ShoppingList f={f} cat={cat} list={list} />
          <MoreForecasts f={f} cat={cat} />
        </div>
      </div>
      <Restock f={f} cat={cat} list={list} range={range} />
    </>
  )
}

// ---- Hilfen ------------------------------------------------------------------------------------------

/** geschütztes Leerzeichen vor „%“ und „€“, damit nichts allein in die nächste Zeile rutscht */
const NBSP = ' '

/** 0,034 → „+3 %“, −0,002 → „±0 %“ */
function signedPercent(d: number): string {
  const p = Math.round(d * 100)
  return `${p > 0 ? '+' : p < 0 ? '−' : '±'}${Math.abs(p)}${NBSP}%`
}

const NUMBER_WORDS = ['null', 'eins', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun', 'zehn', 'elf', 'zwölf']
const ORDINAL_WORDS = ['nullten', 'ersten', 'zweiten', 'dritten', 'vierten', 'fünften', 'sechsten', 'siebten', 'achten', 'neunten', 'zehnten']
/** 3 → „drei“ (bis zwölf, sonst Ziffern) */
const numberWord = (n: number) => NUMBER_WORDS[n] ?? String(n)
/** 4 → „vierten“ */
const ordinalWord = (n: number) => ORDINAL_WORDS[n] ?? `${n}.`

// ---- Hochrechnung --------------------------------------------------------------------------------------

/** Letzter Tag des Monats als „30.11.“ */
function monthEndShort(m: MonthProjection): string {
  return `${m.daysInMonth}.${m.month.slice(5, 7)}.`
}

/**
 * Held: die Hochrechnung als große Zahl mit Tilde, darunter die Spanne. Ohne Hochrechnung das bisher
 * Ausgegebene. Liegt der letzte Bon vier Tage oder länger zurück, ein Hinweis in Amber (fehlen Bons?).
 */
function ProjectionHero({ f, cat }: { f: ForecastResponse; cat: CategoryLookup }) {
  const m = f.month
  const stale = m.lastDataDay !== null && dayNum(f.today) - dayNum(m.lastDataDay) >= 4
  const title = `${monthName(m.month)} ${m.month.slice(0, 4)}`
  const info = { title: 'So wird gerechnet', content: <ProjectionInfo f={f} cat={cat} /> }
  const staleTag = stale && (
    <p className="fc-stale">
      <SignalTag size="md">Letzter Bon vom {dateShort(m.lastDataDay)}</SignalTag>
      <span>Noch nicht hochgeladene Bons fehlen in der Rechnung.</span>
    </p>
  )
  if (m.status === 'none') {
    return (
      <Hero className="ov-hero" ariaLabel={`Ausgaben ${title}`} top={<span className="hero-label">Bisher im {title}</span>} info={info} amount={m.spentCents}>
        <p className="hero-sent">
          ausgegeben · Hochrechnung {m.availableFrom ? <b>ab {dayWithWeekday(m.availableFrom)}</b> : 'erst im nächsten Monat'}
        </p>
        {staleTag}
      </Hero>
    )
  }
  const whole = euros(m.projectedCents)
  return (
    <Hero className="ov-hero" ariaLabel={`Hochrechnung ${title}`} top={<span className="hero-label">Hochrechnung {title}</span>} info={info}>
      <p className="hero-big" style={{ '--n': whole.length + 1 } as CSSProperties} aria-label={`etwa ${whole} Euro`}>
        <span className="amount" aria-hidden="true">
          <small className="fc-tilde">~</small>
          {whole}
          <small> €</small>
        </span>
      </p>
      <p className="hero-sent" aria-live="polite">
        {m.daysLeft > 0 ? (
          <>
            erwartet bis {monthEndShort(m)} · Spanne{' '}
            <b>
              {euros(m.lowCents)}–{eurShort(m.highCents)}
            </b>
          </>
        ) : (
          'Der Monat ist fast vorbei – es bleibt kein Rest zu schätzen.'
        )}
        {m.status === 'little' && (
          <>
            {' '}
            <Badge tone="uncertain">wenig Daten</Badge>
          </>
        )}
      </p>
      {staleTag}
    </Hero>
  )
}

/** Info-Sheet der Hochrechnung: Stand, Grundlage, Rechenweg, was herausgerechnet ist. */
function ProjectionInfo({ f, cat }: { f: ForecastResponse; cat: CategoryLookup }) {
  const m = f.month
  const items: [ReactNode, ReactNode][] = [
    ['Stand', `${WEEKDAYS_SHORT[new Date(f.today + 'T00:00:00Z').getUTCDay()]} ${dateLong(f.today)} · ohne Modell gerechnet`],
    ['Bons seit', m.dataFrom ? dateLong(m.dataFrom) : 'noch keine'],
    ['Noch', m.daysLeft > 0 ? plural(m.daysLeft, 'Tag', 'Tage') : 'letzter Tag des Monats'],
  ]
  if (m.status !== 'none' && m.daysLeft > 0) {
    items.push([
      'Spanne',
      <>
        <span className="num">
          {euros(m.lowCents)}–{eurShort(m.highCents)}
        </span>
        : 8 von 10 vergleichbaren Zeiträumen
      </>,
    ])
  }
  if (m.status === 'little') {
    items.push([
      'Wenig Daten',
      `Verglichen wird nur mit ${plural(m.basisDays, 'Tag', 'Tagen')} seit ${dateShort(m.basisFrom)} – die Spanne ist selbst unsicher. Ab ${m.fullDays} Tagen entfällt das Kennzeichen.`,
    ])
  }
  if (m.planned.length > 0) {
    items.push([
      'Eingeplant',
      <>
        {m.planned.map((p) => (
          <span key={p.key} className="ov-info-line">
            <Dot look={cat(p.categoryId)} /> {p.name} ~{eurShort(p.cents)} um den {dateShort(p.date)}
          </span>
        ))}
      </>,
    ])
  }
  return (
    <>
      <div className="ov-info">
        <InfoList items={items} />
      </div>
      <p className="sh-p ov-info-note">
        {m.status === 'none'
          ? `Die Hochrechnung braucht mindestens ${m.minDays} Tage mit Bons und genug vergleichbare Zeiträume. `
          : m.daysLeft > 0
            ? `So gerechnet: bisher Ausgegebenes plus das, was in ${m.windows} vergleichbaren Zeiträumen zu je ${plural(m.daysLeft, 'Tag', 'Tagen')} seit ${dateShort(m.basisFrom)} tatsächlich anfiel – der Median ist die Hochrechnung, 10 bis 90${NBSP}% die Spanne. `
            : 'Am letzten Tag des Monats ist die Hochrechnung, was bisher ausgegeben wurde. '}
        Tanken, Tabak und Käufe ab 40{NBSP}€ mit festem Rhythmus sind herausgerechnet und zu ihrem erwarteten Termin eingeplant. Rabatte zählen beim
        Artikel; Pfand und Ausgeschlossenes zählen nicht.
      </p>
    </>
  )
}

/** Drei kleine Zahlen neben bzw. unter dem Helden: bisher, noch erwartet, Vormonat bis zum gleichen Tag. */
function ProjectionStats({ m }: { m: MonthProjection }) {
  const rest = m.projectedCents - m.spentCents
  const prev = m.previous
  const prevDay = prev ? Math.min(m.day, prev.days) : 0
  // Prozent erst ab dem 7.: davor hängt der Vergleich nur daran, ob schon ein Wocheneinkauf war.
  const diff = prev && prev.sameDayCents > 0 && m.day >= 7 ? (m.spentCents - prev.sameDayCents) / prev.sameDayCents : null
  return (
    <dl className="fc-stats">
      <div className="card">
        <dt>Bisher</dt>
        <dd>{eurShort(m.spentCents)}</dd>
      </div>
      <div className="card">
        <dt>Noch erwartet</dt>
        <dd>
          ~{eurShort(rest)}
          {m.daysLeft > 0 && <small>bis {eurShort(m.highCents - m.spentCents)}</small>}
        </dd>
      </div>
      {prev ? (
        <div className="card">
          <dt>
            1.–{prevDay}. {monthShortName(prev.month)}
            {prev.complete ? '' : ' (ab Erfassung)'}
          </dt>
          <dd>
            {eurShort(prev.sameDayCents)}
            {diff !== null && (
              <small>
                {monthShortName(m.month)} {signedPercent(diff)}
              </small>
            )}
          </dd>
        </div>
      ) : (
        <div className="card">
          <dt>Vormonat</dt>
          <dd>
            –<small>nicht erfasst</small>
          </dd>
        </div>
      )}
    </dl>
  )
}

/** Noch keine Hochrechnung: sagen, warum und ab wann. */
function ProjectionEmpty({ m }: { m: MonthProjection }) {
  const when = m.availableFrom
    ? `Ab ${dayWithWeekday(m.availableFrom)} steht hier, wo der ${monthName(m.month)} voraussichtlich landet – mit Spanne.`
    : `Für den ${monthName(m.month)} reicht es nicht mehr; die erste Hochrechnung gibt es frühestens im ${monthName(isoOf(dayNum(m.month + '-01') + m.daysInMonth).slice(0, 7))}.`
  let title: string
  let text: ReactNode
  if (m.reason === 'no_data') {
    title = 'Noch keine Bons'
    text = `Die Hochrechnung beginnt ${m.minDays} Tage nach dem ersten Bon. Bis dahin steht hier nur, was bisher ausgegeben wurde.`
  } else if (m.reason === 'few_windows') {
    title = 'Noch zu wenige Vergleichszeiträume'
    text = (
      <>
        Für die restlichen {plural(m.daysLeft, 'Tag', 'Tage')} braucht die Hochrechnung mindestens fünf gleich lange Zeiträume mit Bons. Bons gibt es seit{' '}
        {dateShort(m.dataFrom)} ({plural(m.basisDays, 'Tag', 'Tagen')}). {when}
      </>
    )
  } else {
    title = `Hochrechnung ab ${m.minDays} Tagen mit Bons`
    text = (
      <>
        Der erste Bon ist vom {dateShort(m.dataFrom)}, das sind erst {plural(m.basisDays, 'Tag', 'Tage')}. {when}
      </>
    )
  }
  return (
    <div className="empty fc-empty">
      <p className="empty-title">{title}</p>
      <p className="fc-empty-text">{text}</p>
    </div>
  )
}

/** Legende des Diagramms (Info-Sheet am Abschnitt „Verlauf“). */
function ChartLegend({ m }: { m: MonthProjection }) {
  return (
    <>
      <ul className="ov-keys" aria-label="Zeichen">
        <li>
          <svg width="26" height="12" aria-hidden="true">
            <path d="M0 6h26" className="fc-l-actual" />
          </svg>
          {monthName(m.month)} bisher, als Treppe: jeder Einkaufstag ein Sprung
        </li>
        {m.daysLeft > 0 && (
          <>
            <li>
              <svg width="26" height="12" aria-hidden="true">
                <path d="M0 6h26" className="fc-l-proj" />
              </svg>
              Hochrechnung bis Monatsende
            </li>
            <li>
              <svg width="20" height="12" aria-hidden="true">
                <rect width="20" height="12" className="fc-l-band" />
              </svg>
              Spanne: 8 von 10 vergleichbaren Zeiträumen
            </li>
          </>
        )}
        {m.previous && (
          <li>
            <svg width="26" height="12" aria-hidden="true">
              <path d="M0 6h26" className="fc-l-prev" />
            </svg>
            {monthName(m.previous.month)} zum Vergleich
          </li>
        )}
      </ul>
      <p className="sh-p ov-info-note">Antippen oder Überfahren zeigt die Werte eines Tages; noch einmal antippen blendet sie aus.</p>
    </>
  )
}

// ---- Je Kategorie ------------------------------------------------------------------------------------

/**
 * Hochrechnung je Kategorie, nach Bereich gruppiert: bisher als Fläche in der Kategoriefarbe, der erwartete
 * Rest als hellere Tönung derselben Farbe (in Balken nie gestrichelt), der ganze Vormonat als Strich.
 * Eingeklappt die ersten drei je Bereich.
 */
function Categories({ m, cat }: { m: MonthProjection; cat: CategoryLookup }) {
  const [open, setOpen] = useState(false)
  const prevName = m.previous?.complete ? monthName(m.previous.month) : null
  const max = Math.max(1, ...m.byCategory.map((c) => Math.max(c.projectedCents, c.previousCents)))
  const groupOf = (c: CategoryProjection): 'food' | 'other' | 'none' => {
    const look = cat(c.categoryId)
    return look.unclassified ? 'none' : look.area === 'food' ? 'food' : 'other'
  }
  const groups = (['food', 'other', 'none'] as const)
    .map((g) => ({ g, rows: m.byCategory.filter((c) => groupOf(c) === g) }))
    .filter((x) => x.rows.length > 0)
  const hidden = groups.some((x) => x.rows.length > 3)
  const pct = (v: number) => `${((Math.max(0, v) / max) * 100).toFixed(2)}%`
  return (
    <section className="sec fc-sec-cats" aria-labelledby="fc-cats-h">
      <SectionHead
        id="fc-cats-h"
        title="Je Kategorie"
        count="bis Monatsende"
        action={
          <InfoButton title="Je Kategorie lesen">
            <ul className="ov-keys" aria-label="Zeichen">
              <li>
                <span className="fc-l-spent" aria-hidden="true" />
                bisher ausgegeben (in der Farbe der Kategorie)
              </li>
              <li>
                <span className="fc-l-rest" aria-hidden="true" />
                erwartet bis Monatsende (heller, weil geschätzt)
              </li>
              {prevName && (
                <li>
                  <span className="fc-l-prevtick" aria-hidden="true" />
                  {prevName} ganz
                </li>
              )}
            </ul>
            <p className="sh-p ov-info-note">
              Der erwartete Rest ist nach den Anteilen der Kategorien im Vergleichszeitraum verteilt; eingeplante Posten wie Tanken stehen in ihrer
              Kategorie. Zusammen ergibt das die Hochrechnung oben.
            </p>
          </InfoButton>
        }
      />
      <div className={'card fc-cat-groups' + (open ? ' is-open' : '')}>
        {groups.map(({ g, rows }) => (
          <div key={g} className="fc-cats-group">
            <h3 className="fc-cats-group-head">
              <span>{g === 'none' ? 'Ohne Kategorie' : AREA_LABEL[g]}</span>
              <span className="fc-cats-group-sum">~{eurShort(rows.reduce((n, r) => n + r.projectedCents, 0))}</span>
            </h3>
            <ul className="fc-crows">
              {rows.map((c) => {
                const look = cat(c.categoryId)
                const spent = Math.max(0, c.spentCents)
                const rest = Math.max(0, c.restCents)
                return (
                  <li key={c.categoryId ?? 'none'} className="fc-crow">
                    <span className="fc-crow-name">
                      <Dot look={look} />
                      {look.name}
                    </span>
                    <span className="fc-crow-amount">
                      ~{eurShort(c.projectedCents)}
                      <small>
                        bisher {eurShort(c.spentCents)}
                        {prevName && ` · ${monthShortName(m.previous!.month)} ${eurShort(c.previousCents)}`}
                      </small>
                    </span>
                    <span className={'fc-crow-bar' + (look.unclassified ? ' fc-cbar-none' : ' cat')} style={look.style} aria-hidden="true">
                      {spent + rest > 0 && (
                        <span className="fc-cbar" style={{ width: pct(spent + rest) }}>
                          {spent > 0 && <span className="fc-cbar-spent" style={{ flexGrow: spent }} />}
                          {rest > 0 && <span className="fc-cbar-rest" style={{ flexGrow: rest }} />}
                        </span>
                      )}
                      {prevName && c.previousCents > 0 && <span className="fc-cbar-prev" style={{ left: pct(c.previousCents) }} />}
                    </span>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </div>
      {hidden && (
        <MoreButton expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Weniger zeigen' : `Alle ${m.byCategory.length} Kategorien`}
        </MoreButton>
      )}
    </section>
  )
}

// ---- Einkaufsliste (nur im Browser) -------------------------------------------------------------------

const MIN_DAYS_TEXT = 'drei Kauftagen eines Produkts'

function ShoppingList({ f, cat, list }: { f: ForecastResponse; cat: CategoryLookup; list: ShoppingListState }) {
  const open = list.items.filter((i) => !list.isChecked(i.key))
  const info = (
    <InfoButton title="Einkaufsliste">
      <p className="sh-p">
        Vorschlag aus der Nachkaufprognose: fällig in den nächsten 7 Tagen oder überfällig, ohne Tanken und Tabak. Von Hand dazunehmen oder entfernen
        geht unter „Nachkaufen“ an jedem Produkt.
      </p>
      <p className="sh-p">
        Abhaken bleibt nur auf diesem Gerät. Kommt ein neuer Kauf dazu, ist das Produkt gekauft und kommt später wieder frisch auf die Liste.
      </p>
    </InfoButton>
  )
  const head = (
    <SectionHead id="fc-list-h" title="Einkaufsliste" count={list.items.length > 0 ? `${open.length} offen` : undefined} action={info} />
  )
  const sub = <p className="fc-list-sub">{f.trip ? `Für den nächsten Einkauf, voraussichtlich ${dayWithWeekday(f.trip.date)}` : 'Für den nächsten Einkauf'}</p>
  if (list.items.length === 0) {
    const rhythmic = f.restock.filter((i) => i.state === 'due' || i.state === 'later' || i.state === 'overdue').length
    return (
      <section className="sec fc-sec-list" aria-labelledby="fc-list-h">
        {head}
        <div className="empty fc-empty">
          <p className="empty-title">{rhythmic > 0 ? 'Nichts fällig' : 'Noch keine Vorschläge'}</p>
          <p className="fc-empty-text">
            {rhythmic > 0
              ? `${plural(rhythmic, 'Produkt hat', 'Produkte haben')} einen Rhythmus, aber keins ist in den nächsten 7 Tagen fällig. Von Hand dazunehmen geht unter „Nachkaufen“.`
              : `Die Liste füllt sich von selbst, sobald Produkte einen Rhythmus haben – ab ${MIN_DAYS_TEXT}. Abhaken bleibt nur auf diesem Gerät.`}
          </p>
        </div>
      </section>
    )
  }
  const total = open.reduce((n, i) => n + i.typicalCents, 0)
  let lastCat: number | null | undefined
  const rows: ReactNode[] = []
  for (const i of list.items) {
    if (i.categoryId !== lastCat) {
      lastCat = i.categoryId
      const look = cat(i.categoryId)
      rows.push(
        <h3 key={'h' + String(i.categoryId)} className="fc-list-group-head">
          <Dot look={look} />
          {look.name}
        </h3>,
      )
    }
    const done = list.isChecked(i.key)
    const meta = [`${i.typicalUnits} Stück`, i.merchant ? `meist ${shortMerchant(i.merchant)}` : null].filter(Boolean).join(' · ')
    rows.push(
      <label key={i.key} className={'fc-litem' + (done ? ' is-done' : '')}>
        <input type="checkbox" checked={done} onChange={() => list.toggleCheck(i.key)} />
        <span className="fc-litem-box" aria-hidden="true">
          <Icon name="check" size={16} strokeWidth={3} />
        </span>
        <span className="fc-litem-text">
          <span className="fc-litem-name">{i.name}</span>
          <span className="fc-litem-meta">
            {meta}
            {i.state === 'overdue' && <Badge tone="uncertain">überfällig?</Badge>}
          </span>
        </span>
        <span className="fc-litem-price">~{eur(i.typicalCents)}</span>
      </label>,
    )
  }
  return (
    <section className="sec fc-sec-list" aria-labelledby="fc-list-h">
      {head}
      {sub}
      <div className="card fc-list-card">
        <div className="fc-list-items">{rows}</div>
        <div className="fc-list-foot">
          <span className="fc-list-total" aria-live="polite">
            ca. {eurShort(total)}
            <small>
              {open.length} von {list.items.length} offen
            </small>
          </span>
          {open.length < list.items.length && (
            <button type="button" className="btn btn-small" onClick={list.resetChecked}>
              Abgehakte zurücksetzen
            </button>
          )}
        </div>
      </div>
    </section>
  )
}

// ---- Weitere Prognosen -------------------------------------------------------------------------------

/** Nächster Wocheneinkauf als kleine Karte (neben dem Helden). */
function NextTrip({ f }: { f: ForecastResponse }) {
  const trip = f.trip
  const info = (
    <InfoButton title="Nächster Wocheneinkauf">
      <p className="sh-p">
        Als Wocheneinkauf zählt ein Tag mit mindestens {eurShort(f.tripThresholdCents)} Lebensmitteln (40{NBSP}% einer üblichen Woche, mindestens 20
        {NBSP}€).{' '}
        {trip
          ? `Gerechnet aus ${plural(f.tripDays, 'Einkaufstag', 'Einkaufstagen')} im letzten halben Jahr.`
          : `Bisher ${f.tripDays === 0 ? 'gab es keinen' : f.tripDays === 1 ? 'gab es einen' : `gab es ${numberWord(f.tripDays)}`}; ab dem ${ordinalWord(f.minTrips)} steht hier, wann der nächste ansteht und was er etwa kostet.`}
      </p>
    </InfoButton>
  )
  return (
    <div className="card fc-trip">
      <div className="fc-trip-head">
        <span className="ov-teaser-lbl">Nächster Wocheneinkauf</span>
        {info}
      </div>
      {trip ? (
        <>
          <span className="fc-trip-big">{dayWithWeekday(trip.date)}</span>
          <span className="fc-trip-sub">
            {[trip.weekday !== null ? `meist ${WEEKDAYS_ADVERB[trip.weekday]}` : null, rhythm(trip.medianGapDays), `typisch ${euros(trip.lowCents)}–${eurShort(trip.highCents)}`]
              .filter(Boolean)
              .join(' · ')}
          </span>
          {trip.merchants.length > 0 && <span className="fc-trip-sub">meist bei {trip.merchants.map(shortMerchant).join(', ')}</span>}
        </>
      ) : (
        <>
          <span className="fc-trip-big fc-trip-none">ab {numberWord(f.minTrips)} Wocheneinkäufen</span>
          <span className="fc-trip-sub">bisher {f.tripDays === 0 ? 'keiner' : numberWord(f.tripDays)}</span>
        </>
      )}
    </div>
  )
}

/** Wiederkehrende Ausgaben (Tanken, Tabak, ab 40 €): nicht auf der Einkaufsliste, mit Termin in der Hochrechnung. */
function MoreForecasts({ f, cat }: { f: ForecastResponse; cat: CategoryLookup }) {
  return (
    <section className="sec fc-sec-rec" aria-labelledby="fc-rec-h">
      <SectionHead
        id="fc-rec-h"
        title="Wiederkehrend"
        count={f.recurring.length || undefined}
        action={
          <InfoButton title="Wiederkehrende Ausgaben">
            <p className="sh-p">
              Tanken, Tabak und Käufe ab 40{NBSP}€, sobald sie an zwei Tagen vorkamen. Sie stehen nicht auf der Einkaufsliste; mit Termin stecken sie
              schon in der Hochrechnung.
            </p>
          </InfoButton>
        }
      />
      {f.recurring.length > 0 ? (
        <ul className="list">
          {f.recurring.map((i) => (
            <li key={i.key}>
              <Row
                look={cat(i.categoryId)}
                to={`/positionen/${i.latestItemId}`}
                name={i.name}
                sub={[
                  i.medianGapDays ? rhythm(i.medianGapDays) : null,
                  i.nextDate && (i.state === 'due' || i.state === 'later')
                    ? `nächstes Mal ca. ${dateShort(i.nextDate)}`
                    : i.state === 'overdue'
                      ? 'überfällig?'
                      : i.state === 'few'
                        ? 'zu wenig Daten'
                        : i.state === 'irregular'
                          ? 'unregelmäßig'
                          : null,
                  i.merchant ? shortMerchant(i.merchant) : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
                amount={`~${eurShort(i.typicalCents)}`}
              />
            </li>
          ))}
        </ul>
      ) : (
        <p className="card card-pad fc-none">Tanken, Tabak und Käufe ab 40{NBSP}€ erscheinen hier, sobald sie an zwei Tagen vorkamen.</p>
      )}
    </section>
  )
}

// ---- Nachkaufen ----------------------------------------------------------------------------------------

type Filter = 'active' | Exclude<RestockState, 'dormant'>
const ACTIVE: RestockState[] = ['due', 'overdue', 'later', 'irregular']
const FILTER_LABEL: Record<Filter, string> = {
  active: 'Alle',
  due: 'Bald fällig',
  overdue: 'Überfällig?',
  later: 'Später',
  irregular: 'Unregelmäßig',
  few: 'Zu wenig Daten',
}
const PAGE = 14

function Restock({ f, cat, list, range }: { f: ForecastResponse; cat: CategoryLookup; list: ShoppingListState; range: Range }) {
  const [filter, setFilter] = useState<Filter>('active')
  const [limit, setLimit] = useState(PAGE)
  const [open, setOpen] = useState<Set<string>>(() => new Set())
  const items = f.restock
  const by = (s: RestockState) => items.filter((i) => i.state === s)
  const active = items.filter((i) => ACTIVE.includes(i.state))
  const shown = filter === 'active' ? active : by(filter)
  const few = by('few')
  const dormant = by('dormant')
  const filters: Filter[] = ['active', 'due', 'overdue', 'later', 'irregular', 'few']
  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  let body: ReactNode
  if (items.length === 0) {
    body = (
      <div className="empty fc-empty">
        <p className="empty-title">Nachkauftermine ab drei Kauftagen eines Produkts</p>
        <p className="fc-empty-text">Noch keine Käufe im letzten Jahr. Sobald ein Produkt an drei Tagen gekauft wurde, steht hier, wann es wieder fällig ist.</p>
      </div>
    )
  } else if (shown.length === 0 && filter === 'active') {
    const twice = few.filter((i) => i.purchaseCount === 2)
    body = (
      <div className="empty fc-empty">
        <p className="empty-title">Nachkauftermine ab drei Kauftagen eines Produkts</p>
        <p className="fc-empty-text">
          {twice.length === 0
            ? `Bisher wurde jedes Produkt erst an einem Tag gekauft (${plural(few.length, 'Produkt', 'Produkte')}).`
            : `Bisher hat kein Produkt drei Kauftage: ${plural(twice.length, 'Produkt wurde', 'Produkte wurden')} an zwei Tagen gekauft, ${plural(few.length - twice.length, 'weiteres', 'weitere')} an einem.`}{' '}
          Beim dritten Kauf steht hier, wann ein Produkt wieder fällig ist – mit Zeitfenster –, und es kommt auf die Einkaufsliste.
        </p>
        {twice.length > 0 && (
          <p className="fc-empty-text">
            Als Nächstes: {twice.slice(0, 8).map((i) => i.name).join(', ')}
            {twice.length > 8 ? ' …' : ''}
          </p>
        )}
        {few.length > 0 && (
          <button type="button" className="btn btn-small" onClick={() => setFilter('few')}>
            {plural(few.length, 'Produkt', 'Produkte')} mit zu wenig Daten ansehen
          </button>
        )}
      </div>
    )
  } else if (shown.length === 0) {
    body = <p className="card card-pad fc-none">Keine Produkte in „{FILTER_LABEL[filter]}“.</p>
  } else {
    body = (
      <>
        <div className="card fc-rs-list">
          <div className="fc-rs-headrow" aria-hidden="true">
            <span className="fc-h-name">Produkt</span>
            <span className="fc-h-rhythm">Rhythmus</span>
            <span className="fc-h-last">Zuletzt</span>
            <span className="fc-h-price">Stückpreis</span>
            <span className="fc-h-when">Nächster Kauf</span>
            <span className="fc-h-state">Zustand</span>
          </div>
          <ul className="fc-rs-items">
            {shown.slice(0, limit).map((i) => (
              <RestockRow key={i.key} i={i} look={cat(i.categoryId)} open={open.has(i.key)} onToggle={() => toggle(i.key)} list={list} today={f.today} />
            ))}
          </ul>
        </div>
        {shown.length > limit && <MoreButton onClick={() => setLimit(shown.length)}>Weitere {shown.length - limit} zeigen</MoreButton>}
      </>
    )
  }

  const missing = f.itemsWithoutProductType
  return (
    <section className="sec fc-sec-rest" aria-labelledby="fc-rest-h">
      <SectionHead
        id="fc-rest-h"
        title="Nachkaufen"
        count={items.length || undefined}
        action={
          <InfoButton title="Nachkaufen">
            <p className="sh-p">
              Wann ein Produkt wieder fällig ist, folgt aus den Abständen zwischen den Kauftagen und der gekauften Menge – ab drei Kauftagen, mit
              Zeitfenster. Zusammengefasst wird {missing < f.items ? 'nach Produktart' : 'nach Bon-Text'}; Lücken (vermutlich ohne Bon gekauft) zählen nicht
              mit.
            </p>
            <ul className="ov-keys" aria-label="Zustände">
              <li>
                <span className="fc-badge-due">bald fällig</span> in höchstens 7 Tagen oder im Zeitfenster
              </li>
              <li>
                <Badge tone="uncertain">überfällig?</Badge> Zeitfenster vorbei – vielleicht ohne Bon gekauft
              </li>
              <li>
                <span className="fc-badge-plain">in 9 Tagen</span> noch versorgt
              </li>
              <li>
                <Badge tone="neutral">unregelmäßig</Badge> kein Rhythmus, kommt nicht von selbst auf die Liste
              </li>
            </ul>
          </InfoButton>
        }
      />
      {missing > 0 && missing >= 0.1 * f.items && (
        <div className="card card-pad fc-pt-notice">
          <p>
            Bei {missing === f.items ? `allen ${f.items}` : `${missing} von ${f.items}`} Käufen fehlt noch die Produktart. Ohne sie gelten nur Käufe mit
            gleichem Bon-Text als dasselbe Produkt – „Milch 1,5{NBSP}%“ bei einem Händler und „Vollmilch“ beim anderen bleiben getrennt.
          </p>
          <Link to={withRange('/gesundheit', range.from, range.to)} className="lnk">
            Produktart nachtragen (Seite Gesundheit)
            <Icon name="chevRight" size={17} />
          </Link>
        </div>
      )}
      {(active.length > 0 || filter !== 'active') && (
        <div className="chips fc-chips" role="group" aria-label="Nach Zustand filtern">
          {filters.map((v) => (
            <FilterChip
              key={v}
              pressed={filter === v}
              count={v === 'active' ? active.length : by(v).length}
              onClick={() => {
                setFilter(v)
                setLimit(PAGE)
              }}
            >
              {FILTER_LABEL[v]}
            </FilterChip>
          ))}
        </div>
      )}
      {body}
      {dormant.length > 0 && (
        <div className="acc">
          <Disclosure title="Ausgeblendet" sub={`${dormant.length} lange nicht gekauft`}>
            <p className="ov-acc-note">Saison vorbei oder aufgegeben – sie kommen wieder, sobald du sie kaufst.</p>
            <ul className="list fc-dormant">
              {dormant.map((i) => (
                <li key={i.key}>
                  <Row look={cat(i.categoryId)} to={`/positionen/${i.latestItemId}`} name={i.name} sub={`zuletzt ${dateShort(i.lastDate)}`} />
                </li>
              ))}
            </ul>
          </Disclosure>
        </div>
      )}
    </section>
  )
}

function stateBadge(i: RestockItem): ReactNode {
  switch (i.state) {
    case 'due':
      return <span className="fc-badge-due">{i.daysUntil !== null && i.daysUntil <= 0 ? 'fällig' : 'bald fällig'}</span>
    case 'overdue':
      return <Badge tone="uncertain">überfällig?</Badge>
    case 'later':
      return <span className="fc-badge-plain">in {plural(i.daysUntil ?? 0, 'Tag', 'Tagen')}</span>
    case 'irregular':
      return <Badge tone="neutral">unregelmäßig</Badge>
    case 'few':
      return <Badge tone="neutral">zu wenig Daten</Badge>
    default:
      return <Badge tone="neutral">ruht</Badge>
  }
}

function whenText(i: RestockItem): { main: string; sub: string } {
  if ((i.state === 'due' || i.state === 'later') && i.nextDate && i.nextFrom && i.nextTo) {
    return { main: (i.daysUntil ?? 0) <= 0 ? 'jetzt' : `ca. ${dateShort(i.nextDate)}`, sub: dayRange(i.nextFrom, i.nextTo) }
  }
  if (i.state === 'overdue' && i.nextDate && i.nextTo) return { main: `seit ${dateShort(i.nextTo)}`, sub: `erwartet ${dateShort(i.nextDate)}` }
  return { main: '–', sub: '' }
}

function rhythmText(i: RestockItem): string {
  if (i.state === 'few') return plural(i.purchaseCount, 'Kauftag', 'Kauftage')
  if (i.state === 'irregular' && i.gapRange) return `alle ${i.gapRange[0]}–${i.gapRange[1]} Tage`
  return i.medianGapDays ? rhythm(i.medianGapDays) : '–'
}

function RestockRow({
  i,
  look,
  open,
  onToggle,
  list,
  today,
}: {
  i: RestockItem
  look: CategoryLook
  open: boolean
  onToggle: () => void
  list: ShoppingListState
  today: string
}) {
  const w = whenText(i)
  const last = i.purchases.at(-1)!
  const price = `${eur(i.unitCents)}${i.merchant ? ` · ${shortMerchant(i.merchant)}` : ''}`
  const meta = [rhythmText(i), i.typicalUnits > 1 ? `meist ${i.typicalUnits} Stück` : null, price].filter(Boolean).join(' · ')
  const detailId = `fc-rs-${i.key.replace(/[^a-zA-Z0-9_-]/g, '_')}`
  return (
    <li className="fc-rs-item">
      <button type="button" className="fc-rs-row" aria-expanded={open} aria-controls={detailId} onClick={onToggle}>
        <span className="fc-rs-sw">
          <Dot look={look} />
        </span>
        <span className="fc-rs-name">
          {i.name}
          {i.ruleKeys.length > 1 && <small> {i.ruleKeys.length} Bon-Texte</small>}
        </span>
        <span className="fc-rs-rhythm">{rhythmText(i)}</span>
        <span className="fc-rs-last">
          {dateShort(last.date)} · {last.units} Stück{i.typicalUnits !== last.units ? ` (meist ${i.typicalUnits})` : ''}
        </span>
        <span className="fc-rs-price">{price}</span>
        <span className="fc-rs-when">
          {w.main}
          {w.sub && <small>{w.sub}</small>}
        </span>
        <span className="fc-rs-meta">{meta}</span>
        <span className="fc-rs-state">{stateBadge(i)}</span>
        <span className="fc-rs-chev" aria-hidden="true">
          <Icon name="chevDown" size={18} strokeWidth={2.4} />
        </span>
      </button>
      {open && (
        <div id={detailId}>
          <RestockDetail i={i} look={look} list={list} today={today} />
        </div>
      )}
    </li>
  )
}

const dec1 = (x: number) => x.toLocaleString('de-DE', { maximumFractionDigits: 1 })

function RestockDetail({ i, look, list, today }: { i: RestockItem; look: CategoryLook; list: ShoppingListState; today: string }) {
  const last = i.purchases.at(-1)!
  const gaps = i.purchases.filter((p) => p.gapOutlier)
  let explain: ReactNode
  if (i.state === 'few') {
    explain = `Erst ${plural(i.purchaseCount, 'Kauftag', 'Kauftage')}. Einen Termin gibt es ab drei Kauftagen.`
  } else if (i.state === 'irregular' || i.state === 'dormant' || !i.nextDate) {
    explain = i.gapRange
      ? `Gekauft im Abstand von ${i.gapRange[0]} bis ${i.gapRange[1]} Tagen, ohne Bezug zur gekauften Menge. Deshalb kein Termin – das Produkt kommt nicht von selbst auf die Liste.`
      : 'Kein fester Rhythmus erkennbar.'
  } else {
    const per = i.daysPerUnit! >= 1 ? `etwa 1 Stück in ${dec1(i.daysPerUnit!)} Tagen` : `etwa ${dec1(1 / i.daysPerUnit!)} Stück am Tag`
    explain = (
      <>
        Verbrauch {per}. Zuletzt{' '}
        <strong>
          {last.units} Stück am {dateShort(last.date)}
        </strong>{' '}
        – das reicht bis etwa <strong>{dateShort(i.nextDate)}</strong> (Zeitfenster {dayRange(i.nextFrom!, i.nextTo!)}).
        {i.state === 'overdue' && ' Das Zeitfenster ist vorbei: vielleicht ohne Bon gekauft oder nicht mehr gebraucht – deshalb mit Fragezeichen.'}
      </>
    )
  }
  const listed = list.onList(i.key)
  return (
    <div className="fc-rs-detail">
      <div className="fc-rs-detail-main">
        <p className="fc-rs-explain">
          {explain}
          {gaps.length > 0 &&
            ` ${gaps.map((p) => `${p.gapDays} Tage bis ${dateShort(p.date)}`).join(', ')} ${gaps.length === 1 ? 'zählt' : 'zählen'} nicht mit (Lücke – vermutlich ohne Bon gekauft).`}
          {i.cheapest && i.cheapest.unitCents < i.unitCents && ` Zuletzt am günstigsten bei ${shortMerchant(i.cheapest.merchant)}: ${eur(i.cheapest.unitCents)} je Stück.`}
        </p>
        <Timeline i={i} look={look} today={today} />
        {i.byProductType && i.ruleKeys.length > 1 && (
          <p className="fc-variants">
            Zusammengefasst über die Produktart aus {i.ruleKeys.length} Bon-Texten:{' '}
            {i.ruleKeys.map((k) => (
              <code key={k}>{k}</code>
            ))}
          </p>
        )}
        <div className="fc-rs-actions">
          {!i.recurring && (
            <button type="button" className="btn btn-small" aria-pressed={listed} onClick={() => list.toggleOnList(i.key)}>
              <Icon name={listed ? 'ok' : 'plus'} size={listed ? 13 : 16} strokeWidth={2.6} />
              {listed ? 'Auf der Einkaufsliste' : 'Auf die Einkaufsliste'}
            </button>
          )}
          <Link to={`/positionen/${i.latestItemId}`} className="lnk fc-last">
            Letzter Kauf
            <Icon name="forward" size={16} strokeWidth={2.4} />
          </Link>
        </div>
      </div>
      <table className="fc-ptable">
        <caption className="visually-hidden">Kauftage von {i.name}</caption>
        <thead>
          <tr>
            <th scope="col">Kauftag</th>
            <th scope="col">Händler</th>
            <th scope="col" className="num">
              Stück
            </th>
            <th scope="col" className="num">
              Bezahlt
            </th>
            <th scope="col" className="num">
              Tage
            </th>
          </tr>
        </thead>
        <tbody>
          {i.purchases
            .slice(-8)
            .reverse()
            .map((p) => (
              <tr key={p.date} className={p.gapOutlier ? 'is-gap' : undefined}>
                <td>
                  <span className="fc-wd">{WEEKDAYS_SHORT[new Date(p.date + 'T00:00:00Z').getUTCDay()]} </span>
                  {dateShort(p.date)}
                </td>
                <td className="fc-ptable-merchant">{p.merchants.map(shortMerchant).join(', ')}</td>
                <td className="num">{p.units}</td>
                <td className="num">{eur(p.paidCents)}</td>
                <td className="num">{p.gapDays === null ? '–' : `${p.gapDays}${p.gapOutlier ? ' Lücke?' : ''}`}</td>
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  )
}

/** Zeitstrahl: Punkte je Kauftag (größer bei mehr Stück), Abstände, gestrichelt das erwartete Zeitfenster. */
function Timeline({ i, look, today }: { i: RestockItem; look: CategoryLook; today: string }) {
  const [ref, w] = useWidth<HTMLDivElement>()
  const h = 74
  const shown = i.purchases.slice(-8)
  const t = dayNum(today)
  const start = dayNum(shown[0]!.date) - 2
  const end = Math.max(t, i.nextTo ? dayNum(i.nextTo) : t) + 3
  const x = (d: number) => 8 + ((d - start) / (end - start)) * (w - 16)
  const axis = 44
  const nx = x(t)
  let window: ReactNode = null
  if (w > 0 && i.nextFrom && i.nextTo && i.nextDate) {
    const a = x(dayNum(i.nextFrom) - 0.5)
    const b = x(dayNum(i.nextTo) + 0.5)
    const e = x(dayNum(i.nextDate))
    window = (
      <>
        <rect className="fc-tl-win" x={a} y={axis - 12} width={Math.max(4, b - a)} height={24} />
        <line className="fc-tl-exp" x1={e} x2={e} y1={axis - 12} y2={axis + 12} />
        <text className="fc-tl-label" x={Math.min(w - 2, Math.max(2, e))} y={axis - 18} textAnchor={e > w - 50 ? 'end' : e < 50 ? 'start' : 'middle'}>
          ca. {dateShort(i.nextDate)}
        </text>
      </>
    )
  }
  return (
    <div className={'fc-tl' + (look.unclassified ? '' : ' cat')} style={look.style} ref={ref}>
      {w > 0 && (
        <svg
          viewBox={`0 0 ${w} ${h}`}
          height={h}
          role="img"
          aria-label={`Käufe von ${i.name}: Punkte je Kauftag, größer bei mehr Stück${i.nextDate ? `; gestrichelt das erwartete Zeitfenster um den ${dateShort(i.nextDate)}` : ''}`}
        >
          <line className="fc-tl-axis" x1={0} x2={w} y1={axis} y2={axis} />
          {window}
          {shown.map((p, k) => {
            if (k === 0) return null
            const a = x(dayNum(shown[k - 1]!.date))
            const b = x(dayNum(p.date))
            return b - a > 30 ? (
              <text key={'g' + p.date} className="fc-tl-gap" x={(a + b) / 2} y={axis - 8} textAnchor="middle">
                {p.gapDays}
                {p.gapOutlier ? '?' : ''}
              </text>
            ) : null
          })}
          {shown.map((p) => (
            <circle key={p.date} className={'fc-tl-dot' + (look.unclassified ? ' fc-tl-dot-none' : '')} cx={x(dayNum(p.date))} cy={axis} r={4 + Math.min(p.units, 6)}>
              <title>
                {dateShort(p.date)}: {p.units} Stück
              </title>
            </circle>
          ))}
          <line className="fc-tl-now" x1={nx} x2={nx} y1={axis - 16} y2={axis + 16} />
          <text className="fc-tl-label" x={nx} y={axis + 28} textAnchor={nx > w - 30 ? 'end' : 'middle'}>
            heute
          </text>
          <text className="fc-tl-tick" x={x(dayNum(shown[0]!.date))} y={axis + 28} textAnchor="start">
            {dateShort(shown[0]!.date)}
          </text>
        </svg>
      )}
    </div>
  )
}
