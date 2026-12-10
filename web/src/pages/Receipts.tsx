// Bon-Liste in Richtung C (docs/DESIGN.md, Abschnitt „Bereich Bon“): Held mit der Summe des Zeitraums und der
// Zahl der Bons, darunter eine Signal-Aktion (Vorschlag zum Zusammensetzen oder Bons, die dich brauchen), Suche
// und Filter (Sheet, am Desktop Seitenleiste), dann die Bons nach Monat und Tag mit Tagessumme. Der Zeitraum ist
// derselbe wie in Übersicht, Positionen und Gesundheit (?von&bis, geändert im Kopf; „Alles“ zeigt alle Bons);
// dazu ?q=…&nur=… (ersetzt den Verlaufseintrag). Alte Links mit ?monat=YYYY-MM werden umgeschrieben.
// `ReceiptRow` ist die ältere Bon-Zeile, die Übersicht und Warteschlange noch benutzen; die Liste hier nimmt
// `BonRow`.
import { useEffect, useState, type ReactNode } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router'
import type { ReceiptDetail, ReceiptSummary } from '../../../shared/types.ts'
import { api, useLoad } from '../api.ts'
import { MONTHS_LONG, dateLong, dateShort, eurNum, plural } from '../format.ts'
import { ManualEntrySheet, ManualSavedNote } from '../manual-entry.tsx'
import { monthRange } from '../../../shared/positions.ts'
import { quickRange } from '../../../shared/period.ts'
import { periodPhrase, today, useMonths, useMonthsSettled, usePeriod, usePeriodContext } from '../period.ts'
import { joinSuggestionText, missingPartTitle, PhotosChip } from '../parts-ui.tsx'
import { moneyOf, needsText, needsYou, NotCountedTag, ReceiptFlags } from '../receipt-checks.tsx'
import {
  Badge,
  Empty,
  ErrorBox,
  ExcludedTag,
  FilterButton,
  FilterChip,
  Hero,
  Icon,
  Loading,
  RemovableChip,
  Row,
  SearchField,
  SectionHead,
  Sheet,
  SignalAction,
  SignalTag,
} from '../ui.tsx'
import '../styles/bon.css'

// ---- Hilfen (auch für Bon und Position) ---------------------------------------------------------------

/** Passt die Media-Abfrage (z. B. „Desktop mit zwei Spalten“)? Folgt Änderungen der Fensterbreite. */
export function useMediaQuery(query: string): boolean {
  const [match, setMatch] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches)
  useEffect(() => {
    const mq = window.matchMedia(query)
    const on = () => setMatch(mq.matches)
    on()
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [query])
  return match
}

const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa']
const dayOf = (iso: string) => new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)))

/** "2026-11-29" -> "So, 29.11.2026" */
export function weekdayDate(iso: string): string {
  return `${WEEKDAYS[dayOf(iso).getDay()]}, ${dateLong(iso)}`
}

/** "2026-11-29" -> "So, 29. November" (Kopf einer Tagesgruppe) */
function dayTitle(iso: string): string {
  const d = dayOf(iso)
  return `${WEEKDAYS[d.getDay()]}, ${d.getDate()}. ${MONTHS_LONG[d.getMonth()]}`
}

/** "2026-11" -> "November 2026" */
function monthTitle(ym: string): string {
  return `${MONTHS_LONG[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`
}

/** Betrag in Listen und Köpfen: „542,84 €“ */
const euro = (cents: number) => `${eurNum(cents)} €`

// ---- Ältere Bon-Zeile (Übersicht „Letzte Bons“, Warteschlange) -----------------------------------------

/** Kurzform der Summenprüfung für die Liste; der volle Satz steht im title und im Bon selbst. */
function shortReason(r: ReceiptSummary): string | null {
  if (r.reasons.includes('sum_mismatch')) return 'Summe weicht ab'
  if (r.reasons.includes('no_total')) return 'keine Summe'
  if (r.reasons.includes('no_items')) return 'keine Positionen'
  return null
}

/**
 * Status eines Bons ohne Farbe: schwarz = stimmt, gestrichelt = unsicher, Umriss = Hinweis. Ein Teil eines
 * langen Bons (kein Kopf oder keine Summe) zeigt „Teil fehlt?“ statt „Summe weicht ab“ / „keine Summe“: Seine
 * Summe gilt für Zeilen auf einem anderen Foto, die Abweichung ist kein Lesefehler (PLAN.md Abschnitt 19).
 */
export function ReceiptStatusBadge({ r }: { r: ReceiptSummary }) {
  const reason = shortReason(r)
  return (
    <span className="badges">
      {r.problemCount > 0 && <Badge tone="uncertain">{r.problemCount} unsicher</Badge>}
      {r.missingPart ? (
        <Badge tone="uncertain" title={missingPartTitle(r.missingPart) ?? undefined}>
          Teil fehlt?
        </Badge>
      ) : reason ? (
        <Badge tone="hint" title={r.statusReason ?? undefined}>
          {reason}
        </Badge>
      ) : r.origin === 'manual' ? (
        // Ohne Bon eingetragen: keine gedruckte Summe, die stimmen könnte (PLAN.md Abschnitt 27)
        <Badge tone="neutral">von Hand</Badge>
      ) : (
        r.problemCount === 0 && <Badge tone="ok">Summe stimmt</Badge>
      )}
    </span>
  )
}

/** Betrag eines Bons in Listen: Bon-Summe, ohne ausgeschlossene Positionen (PLAN.md Abschnitt 14). */
export function bookCents(r: ReceiptSummary): number {
  return (r.printedTotalCents ?? r.itemsTotalCents) - r.excludedCents
}

/**
 * Ältere Bon-Zeile: Händler und Summe groß, darunter Datum, Positionen, Status. Benutzen noch die Übersicht
 * („Letzte Bons“) und die Warteschlange (mit „Wird eingeordnet …“); die Bon-Liste nimmt `BonRow`.
 */
export function ReceiptRow({ r, classifying = false }: { r: ReceiptSummary; classifying?: boolean }) {
  const money = moneyOf(r)
  const total = r.printedTotalCents ?? r.itemsTotalCents
  const partly = !r.fullyExcluded && r.excludedCents !== 0
  return (
    <li>
      <Link
        to={`/bons/${r.id}`}
        className={'bon-row' + (r.counted && !r.fullyExcluded ? '' : ' bon-row-excluded')}
        title={partly ? `Bon-Summe ${money.amount(total)}, davon ${money.amount(r.excludedCents)} ausgeschlossen` : undefined}
      >
        <span className="bon-row-name">{r.merchant ?? 'Unbekannter Händler'}</span>
        <span className="bon-row-sum">
          {money.num(partly ? bookCents(r) : total)} {money.unit}
        </span>
        <span className="bon-row-sub">
          <span className="bon-row-meta">
            <span className="num">{dateShort(r.date)}</span>
            <ReceiptFlags r={r} />
            {r.fullyExcluded && <ExcludedTag>ausgeschlossen</ExcludedTag>}
            {partly && <ExcludedTag>{money.amount(r.excludedCents)} ausgeschlossen</ExcludedTag>}
            <span>{r.itemCount} Pos.</span>
            {r.photoCount > 1 && <PhotosChip n={r.photoCount} />}
            {r.openCount > 0 && <span>{r.openCount} offen</span>}
          </span>
          {classifying ? (
            <span className="bon-row-busy">
              <Icon name="running" size={14} strokeWidth={2.6} /> Wird eingeordnet …
            </span>
          ) : (
            <ReceiptStatusBadge r={r} />
          )}
        </span>
      </Link>
    </li>
  )
}

// ---- Bon-Liste -------------------------------------------------------------------------------------------

/**
 * Zeile der Bon-Liste (Richtung C, `Row` aus ui.tsx): Händler, darunter Positionen, Fotos und Status als
 * Marken; Betrag in Helix Mono. Amber („!“) nur, wenn der Bon dich braucht; „zählt nicht“
 * (doppelt, Fremdwährung) als leerer Rahmen; Ausgeschlossenes schraffiert. Solange ein Bon nicht
 * umgerechnet ist, steht der Betrag in seiner Währung; ist ein Teil ausgeschlossen, der Betrag fürs
 * Haushaltsbuch („von 52,30 €“ darunter). `showDate` für Listen ohne Tagesgruppen.
 */
export function BonRow({ r, showDate = false }: { r: ReceiptSummary; showDate?: boolean }) {
  const money = moneyOf(r)
  const total = r.printedTotalCents ?? r.itemsTotalCents
  const partly = !r.fullyExcluded && r.excludedCents !== 0
  const need = needsText(r)
  const bits: string[] = []
  if (showDate) bits.push(dateShort(r.date))
  bits.push(plural(r.itemCount, 'Position', 'Positionen'))
  if (r.origin === 'manual') bits.push('von Hand')
  if (r.photoCount > 1) bits.push(`${r.photoCount} Fotos`)
  const tags: ReactNode[] = []
  if (need) tags.push(<SignalTag key="n">{need}</SignalTag>)
  if (!r.counted) tags.push(<NotCountedTag key="c" r={r} />)
  if (r.fullyExcluded) tags.push(<ExcludedTag key="x">ausgeschlossen</ExcludedTag>)
  else if (partly) tags.push(<ExcludedTag key="x">{money.amount(r.excludedCents)} ausgeschlossen</ExcludedTag>)
  return (
    <Row
      to={`/bons/${r.id}`}
      name={r.merchant ?? 'Unbekannter Händler'}
      sub={
        <>
          {bits.join(' · ')}
          {tags.length > 0 && <span className="bl-tags">{tags}</span>}
        </>
      }
      amount={money.amount(partly ? bookCents(r) : total)}
      amountSub={partly ? `von ${money.amount(total)}` : undefined}
    />
  )
}

type Only = 'pruefen' | 'zaehlt-nicht' | 'ausgeschlossen' | 'fotos'
const ONLY: { key: Only; label: string; test: (r: ReceiptSummary) => boolean }[] = [
  { key: 'pruefen', label: 'Braucht dich', test: needsYou },
  { key: 'zaehlt-nicht', label: 'Zählt nicht mit', test: (r) => !r.counted },
  { key: 'ausgeschlossen', label: 'Ausgeschlossen', test: (r) => r.fullyExcluded || r.excludedCents !== 0 },
  { key: 'fotos', label: 'Aus mehreren Fotos', test: (r) => r.photoCount > 1 },
]

/** Zählt im Haushaltsbuch: nicht doppelt, in Euro, nicht ganz ausgeschlossen; ohne ausgeschlossene Teile. */
const counted = (r: ReceiptSummary) => (r.counted && !r.fullyExcluded ? bookCents(r) : 0)
const sumOf = (list: ReceiptSummary[]) => list.reduce((n, r) => n + counted(r), 0)

/** Bons nach Tag (neueste zuerst), Bons ohne Datum zuletzt. */
function byDay(list: ReceiptSummary[]): { day: string | null; items: ReceiptSummary[] }[] {
  const groups = new Map<string, ReceiptSummary[]>()
  for (const r of list) groups.set(r.date ?? '', [...(groups.get(r.date ?? '') ?? []), r])
  return [...groups.entries()]
    .sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : b.localeCompare(a)))
    .map(([day, items]) => ({ day: day || null, items }))
}

/**
 * Bon-Liste. Alte Links mit `?monat=YYYY-MM` (vor PLAN.md Abschnitt 25) werden zu `?von&bis` desselben Monats
 * umgeschrieben, Links auf alle Bons (`?zeitraum=alles`, `ALL_RECEIPTS`) zum Zeitraum „Alles“, sobald der erste
 * Monat mit Bons bekannt ist; beides ersetzt den Verlaufseintrag, Suche und Filter bleiben.
 */
export default function ReceiptsPage() {
  const [params] = useSearchParams()
  const ctx = usePeriodContext()
  const settled = useMonthsSettled()
  const monat = params.get('monat')
  if (params.get('zeitraum') === 'alles') {
    if (!settled) return <Loading />
    const next = new URLSearchParams(params)
    next.delete('zeitraum')
    const r = quickRange('all', ctx)
    next.set('von', r.from)
    next.set('bis', r.to)
    return <Navigate replace to={{ search: next.toString() }} />
  }
  if (monat !== null) {
    const next = new URLSearchParams(params)
    next.delete('monat')
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(monat)) {
      const r = monthRange(Number(monat.slice(0, 4)), Number(monat.slice(5, 7)) - 1)
      next.set('von', r.von)
      next.set('bis', r.bis)
    }
    return <Navigate replace to={{ search: next.toString() }} />
  }
  return <ReceiptList />
}

function ReceiptList() {
  // Zeitraum aus der Adresse, geändert im Kopf (nav.tsx); wie /stats nach dem Tag des Bons (ohne Datum: Upload-Tag)
  const { from, to, period, setRange } = usePeriod()
  const ctx = usePeriodContext()
  const known = useMonths()
  const { data, error, reload } = useLoad(() => api.receipts(from, to), [from, to])
  // Bons, die dich brauchen, aus allen Monaten (nicht nur aus dem Zeitraum): die Signal-Aktion zählt sie und führt zu
  // „Alles“ mit dem Filter „Braucht dich“, damit keiner hinter einem anderen Zeitraum verschwindet.
  const everything = useLoad(() => (period.mode === 'all' ? Promise.resolve(null) : api.receipts()), [period.mode === 'all'])
  // Offene Vorschläge zum Zusammensetzen: Signal-Aktion über der Liste (gehören zwei Bons vielleicht zusammen?)
  const joins = useLoad(() => api.links('suggested'), [])
  const [params, setParams] = useSearchParams()
  const wide = useMediaQuery('(min-width: 1000px)')
  const [filterOpen, setFilterOpen] = useState(false)
  // Ohne Bon eintragen (PLAN.md Abschnitt 27): Sheet offen, und was zuletzt eingetragen wurde
  const [manualOpen, setManualOpen] = useState(false)
  const [manualSaved, setManualSaved] = useState<ReceiptDetail | null>(null)

  const month = period.mode === 'month' ? `${period.year}-${String(period.month + 1).padStart(2, '0')}` : null
  const q = params.get('q') ?? ''
  const only = new Set((params.get('nur') ?? '').split(',').filter((x): x is Only => ONLY.some((o) => o.key === x)))
  /** Filter und Suche ersetzen den Verlaufseintrag (AGENTS.md „Zustand in der Adresse“). */
  const update = (patch: { q?: string; nur?: Set<Only> }) => {
    const next = new URLSearchParams(params)
    const set = (k: string, v: string | null | undefined) => (v ? next.set(k, v) : next.delete(k))
    if ('q' in patch) set('q', patch.q)
    if (patch.nur) set('nur', [...patch.nur].join(','))
    setParams(next, { replace: true })
  }
  const toggle = (k: Only) => {
    const n = new Set(only)
    if (n.has(k)) n.delete(k)
    else n.add(k)
    update({ nur: n })
  }

  const all = data ?? []
  const needle = q.trim().toLocaleLowerCase('de-DE')
  const searched = needle ? all.filter((r) => (r.merchant ?? 'Unbekannter Händler').toLocaleLowerCase('de-DE').includes(needle)) : all
  const shown = only.size ? searched.filter((r) => ONLY.some((o) => only.has(o.key) && o.test(r))) : searched
  const notCounted = shown.filter((r) => !r.counted || r.fullyExcluded).length
  const needing = (period.mode === 'all' ? all : (everything.data ?? [])).filter(needsYou)
  /** Alle Bons, die dich brauchen: Zeitraum „Alles“ und Filter „Braucht dich“ in einem Schritt (ersetzt den Eintrag). */
  const showNeeding = () => {
    const next = new URLSearchParams(params)
    const r = quickRange('all', ctx)
    next.set('von', r.from)
    next.set('bis', r.to)
    next.set('nur', 'pruefen')
    setParams(next, { replace: true })
  }
  const filtered = only.size > 0 || needle !== ''
  const joinText = joinSuggestionText(joins.data ?? [])
  // Drucken: der gewählte Monat, sonst der letzte des Zeitraums (höchstens der laufende)
  const printMonth = month ?? (to < today() ? to : today()).slice(0, 7)
  const hasData = data !== undefined && all.length > 0
  const phrase = periodPhrase(period)

  const filterChips = (
    <div className="chip-set">
      {ONLY.map((o) => (
        <FilterChip key={o.key} pressed={only.has(o.key)} count={searched.filter(o.test).length} onClick={() => toggle(o.key)}>
          {o.label}
        </FilterChip>
      ))}
    </div>
  )

  const hero = (
    <Hero
      className="bl-hero"
      ariaLabel={`Bons ${phrase}`}
      top={<span className="hero-label">Bons {phrase}</span>}
      info={{
        title: 'So wird gezählt',
        content: (
          <>
            <p className="sh-p">Die Summe zählt jeden Bon mit dem gedruckten Betrag, ohne ausgeschlossene Positionen – wie das Haushaltsbuch.</p>
            <p className="sh-p">
              <b>Zählt nicht:</b> möglicherweise doppelte Bons und Bons in fremder Währung, solange der Euro-Betrag fehlt. Sie stehen trotzdem in der
              Liste, mit leerem Rahmen.
            </p>
            <p className="sh-p">
              <b>Amber mit „!“</b> heißt: Der Bon braucht dich, zum Beispiel weil das Datum fehlt oder Zeilen unsicher gelesen sind.
            </p>
          </>
        ),
      }}
      amount={sumOf(shown)}
    >
      <p className="hero-sent" aria-live="polite">
        <b>{shown.length}</b> {shown.length === 1 ? 'Bon' : 'Bons'}
        {filtered && ` von ${all.length}`}
        {notCounted > 0 && (
          <>
            {' · '}
            <b>{notCounted}</b> {notCounted === 1 ? 'zählt' : 'zählen'} nicht mit
          </>
        )}
      </p>
    </Hero>
  )

  const action = joinText ? (
    <SignalAction to="/pruefen" count={joins.data!.length > 1 ? joins.data!.length : null} title="Gehören zusammen?" sub={joinText} />
  ) : needing.length > 0 && !(only.has('pruefen') && period.mode === 'all') ? (
    <SignalAction
      count={needing.length}
      title={needing.length === 1 ? 'Bon braucht dich' : 'Bons brauchen dich'}
      sub={
        needing
          .slice(0, 2)
          .map((r) => `${r.merchant ?? 'Unbekannt'}${r.date ? `, ${dateShort(r.date)}` : ''}${needsText(r) ? `: ${needsText(r)}` : ''}`)
          .join(' · ') + (needing.length > 2 ? ' …' : '')
      }
      onClick={showNeeding}
    />
  ) : null

  const search = (
    <div className="search-row">
      <SearchField value={q} onChange={(v) => update({ q: v })} label="Bons nach Händler durchsuchen" placeholder="Händler suchen" />
      {!wide && <FilterButton count={only.size} onClick={() => setFilterOpen(true)} />}
    </div>
  )

  const active = !wide && only.size > 0 && (
    <div className="chip-set bl-active">
      {ONLY.filter((o) => only.has(o.key)).map((o) => (
        <RemovableChip key={o.key} label={o.label} onRemove={() => toggle(o.key)} />
      ))}
    </div>
  )

  const more = (
    <section className="sec bl-more" aria-labelledby="bl-mehr">
      <SectionHead id="bl-mehr" title="Mehr" />
      <ul className="list">
        <li>
          <Row onClick={() => setManualOpen(true)} name="Ohne Bon eintragen" sub="Einkauf von Hand, wenn es keinen Kassenzettel gibt" amount={<Icon name="pen" size={18} />} />
        </li>
        <li>
          <Row to="/queue" name="Warteschlange" sub="Fotos der letzten 24 Stunden" amount={<Icon name="chevRight" size={18} />} />
        </li>
        <li>
          <Row
            to={`/druck?monat=${printMonth}`}
            name={`${monthTitle(printMonth)} drucken`}
            sub="Bons und Positionen als A4-Blätter"
            amount={<Icon name="chevRight" size={18} />}
          />
        </li>
      </ul>
    </section>
  )

  /** Tage mit Tagessumme, darunter die Bons. */
  const days = (list: ReceiptSummary[]) =>
    byDay(list).map((g) => (
      <div key={g.day ?? 'ohne'} className="bl-day">
        <h3 className="group-h">
          <b>{g.day ? dayTitle(g.day) : 'Ohne Datum'}</b>
          <span>{euro(sumOf(g.items))}</span>
        </h3>
        <ul className="list">
          {g.items.map((r) => (
            <li key={r.id}>
              <BonRow r={r} />
            </li>
          ))}
        </ul>
      </div>
    ))
  const monthsShown = [...new Set(shown.map((r) => r.date?.slice(0, 7) ?? ''))]

  let list: ReactNode
  if (!data) list = !error && <Loading />
  else if (all.length === 0 && known !== null && known.length === 0)
    list = (
      <Empty title="Noch keine Bons erfasst.">
        <Link to="/" className="btn btn-primary">
          <Icon name="camera" size={20} strokeWidth={2} />
          Bon fotografieren
        </Link>
      </Empty>
    )
  else if (all.length === 0)
    list = (
      <Empty title={`Keine Bons ${phrase}.`}>
        {period.mode !== 'all' && (
          <button type="button" className="btn" onClick={() => setRange(quickRange('all', ctx))}>
            Alle Bons zeigen
          </button>
        )}
      </Empty>
    )
  else if (shown.length === 0)
    list = (
      <Empty title="Keine Bons für diese Auswahl.">
        <button type="button" className="btn" onClick={() => update({ q: '', nur: new Set() })}>
          Filter zurücksetzen
        </button>
      </Empty>
    )
  else if (month) list = <div className="bl-month">{days(shown)}</div>
  else
    list = monthsShown.map((ym) => {
      const items = shown.filter((r) => (r.date?.slice(0, 7) ?? '') === ym)
      const hid = `bl-m-${ym || 'ohne'}`
      return (
        <section key={ym || 'ohne'} className="sec bl-month" aria-labelledby={hid}>
          <SectionHead
            id={hid}
            title={ym ? monthTitle(ym) : 'Ohne Datum'}
            count={items.length}
            action={
              ym ? (
                <button
                  type="button"
                  className="lnk"
                  aria-label={`Nur ${monthTitle(ym)} zeigen, ${euro(sumOf(items))}`}
                  onClick={() => {
                    const r = monthRange(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1)
                    setRange({ from: r.von, to: r.bis })
                  }}
                >
                  <span className="bl-msum">{euro(sumOf(items))}</span>
                  <Icon name="chevRight" size={17} />
                </button>
              ) : undefined
            }
          />
          {days(items)}
        </section>
      )
    })

  return (
    <div className="view bl">
      <ErrorBox onRetry={reload}>{error}</ErrorBox>
      <div className="bl-grid">
        <div className="bl-side">
          {hasData && hero}
          {action}
          {hasData && search}
          {active}
          {wide && hasData && (
            <section className="sec bl-filter" aria-labelledby="bl-filter-h">
              <h2 id="bl-filter-h" className="f-label">
                Nur diese Bons zeigen
              </h2>
              {filterChips}
            </section>
          )}
          {wide && data !== undefined && more}
        </div>
        <div className="bl-main">
          <ManualSavedNote receipt={manualSaved} />
          {list}
          {!wide && data !== undefined && more}
        </div>
      </div>

      <Sheet
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        title="Filter"
        foot={
          <>
            <button type="button" className="btn" onClick={() => update({ nur: new Set() })}>
              Zurücksetzen
            </button>
            <button type="button" className="btn btn-primary" onClick={() => setFilterOpen(false)}>
              {plural(shown.length, 'Bon', 'Bons')} zeigen
            </button>
          </>
        }
      >
        <div className="f-grp">
          <h3 className="f-label">Nur diese Bons zeigen</h3>
          {filterChips}
        </div>
      </Sheet>
      <ManualEntrySheet
        open={manualOpen}
        onClose={() => setManualOpen(false)}
        onSaved={(r) => {
          setManualSaved(r)
          setManualOpen(false)
          reload()
        }}
      />

    </div>
  )
}
