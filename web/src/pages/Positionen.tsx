// Positionen-Seite: alle Positionen eines Zeitraums, filterbar, sortierbar, nach Produkt oder Händler
// gruppiert. Der ganze Zustand steht in der Adresse; die Logik liegt in shared/positions.ts.
// Aufbau: docs/PLAN.md Abschnitt 10; Gestaltung: docs/DESIGN.md, Richtung C („Bereich Positionen“).
//
// Oben Suche, Filterknopf und Schnellabfragen, darunter der Held mit der Summe der Auswahl. Am Handy und
// bis 1099 px eine Liste (nach Tagen gruppiert, solange nach Datum sortiert wird), ab 1100 px die
// sortierbare Tabelle. Alle übrigen Filter, Ansicht und Sortierung stehen im Sheet; den Zeitraum ändert der Kopf.
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { useLocation, useNavigate, Link } from 'react-router'
import {
  GROUPINGS,
  HEALTH_FILTERS,
  HEALTH_FILTER_KEYS,
  NO_CATEGORY,
  QUICKS,
  SORT_LABELS,
  SPECIALS,
  activeFilterCount,
  applyQuick,
  byDay,
  clearFilters,
  dayGroups,
  effectiveSort,
  facets,
  filterRows,
  groupRows,
  hasFilter,
  inScope,
  listTitle,
  merchantOf,
  parseAmount,
  parseQuery,
  previousMonth,
  quickActive,
  rowHealth,
  savedOf,
  selectionParts,
  sortChoices,
  sortGroups,
  sortRows,
  summarize,
  toggleSort,
  toSearch,
  withQuery,
  type Grouping,
  type HealthFilter,
  type PositionsQuery,
  type RowGroup,
  type Special,
  type Summary,
} from '../../../shared/positions.ts'
import type { HealthState, ItemRow } from '../../../shared/types.ts'
import { api, useLoad } from '../api.ts'
import {
  EXCLUDED_STYLE,
  MONTHS_LONG,
  categoryLookup,
  dateLong,
  dateShort,
  eur,
  eurNum,
  eurSigned,
  plural,
  type CategoryLook,
  type CategoryLookup,
} from '../format.ts'
import { HealthSwatch, HealthTag, HealthUnsureTag } from '../health-ui.tsx'
import { rememberList } from '../list-context.ts'
import { capitalize, periodOf, periodPhrase, periodTitle, rememberedRange, today, usePeriodContext } from '../period.ts'
import {
  Amount,
  Badge,
  CategorySwatch,
  Dot,
  Empty,
  ErrorBox,
  ExcludedTag,
  FilterButton,
  FilterChip,
  Hero,
  Icon,
  InfoList,
  Loading,
  MoreButton,
  ReadBadge,
  RemovableChip,
  Row,
  SearchField,
  Segmented,
  Sheet,
  SignalTag,
  SortHeader,
  Tile,
  UnsureTag,
  confidenceText,
} from '../ui.tsx'
import '../styles/positionen.css'

/** Gesundheit zum Wert von `gesund` (Muster am Filter). */
const HEALTH_OF: Record<HealthFilter, HealthState> = { bevorzugt: 'preferred', nicht: 'not_preferred', ignoriert: 'ignored', pruefen: 'uncertain', offen: null }

/** So viele Zeilen zeigt die Liste zunächst; „weitere zeigen“ lädt nach (iPhone bei einem ganzen Jahr). */
const PAGE = 100

/** Ab dieser Breite die sortierbare Tabelle statt der Liste (darunter passt sie nicht ohne Überlauf). */
const TABLE_MEDIA = '(min-width: 1100px)'

const GROUPING_OPTIONS = (Object.keys(GROUPINGS) as Grouping[]).map((g) => [g, GROUPINGS[g]] as const)

/** Was das Sheet zeigt: alle Filter oder nur Ansicht und Sortierung (Knopf über der Liste). */
type SheetMode = 'filter' | 'sort'

const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa']

/** „So, 29. November“ (mit Jahr, wenn der Zeitraum über einen Jahreswechsel geht). */
function dayLabel(iso: string, withYear: boolean): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number]
  const wd = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]
  return `${wd}, ${d}. ${MONTHS_LONG[m - 1]}${withYear ? ` ${y}` : ''}`
}

function signedPercent(cur: number, prev: number): string {
  const d = (cur - prev) / Math.abs(prev)
  return `${d >= 0 ? '+' : '−'}${Math.abs(d * 100).toLocaleString('de-DE', { maximumFractionDigits: 0 })} %`
}

function share(part: number, whole: number): string {
  if (!whole) return '0 %'
  const p = (part / whole) * 100
  return p > 0 && p < 1 ? '<1 %' : `${Math.round(p)} %`
}

const intFmt = new Intl.NumberFormat('de-DE')

/** Folgt einer Media-Query (Tabelle oder Liste). */
function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches)
  useEffect(() => {
    const mq = window.matchMedia(query)
    const update = () => setOn(mq.matches)
    update()
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [query])
  return on
}

/** Teile mit „ · “ dazwischen (Unterzeile einer Zeile). */
function joinDot(parts: ReactNode[]): ReactNode[] {
  return parts.flatMap((p, i) => (i === 0 ? [p] : [<span key={`s${i}`} aria-hidden="true"> · </span>, p]))
}

export default function PositionenPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const catsLoad = useLoad(() => api.categories(), [])
  const categories = catsLoad.data
  const cat = categoryLookup(categories)
  const now = today()
  const wide = useMedia(TABLE_MEDIA)
  const periodCtx = usePeriodContext()

  const fallback = rememberedRange()
  const q = useMemo(
    () => parseQuery(location.search, { von: fallback.from, bis: fallback.to }, categories ? new Set(categories.map((c) => c.id)) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [location.search, categories],
  )
  const search = toSearch(q)
  const qRef = useRef(q)
  qRef.current = q

  // Adresse bereinigen: Zeitraum ergänzen, Ungültiges entfernen (ohne neuen Verlaufseintrag).
  useEffect(() => {
    if (categories && search !== location.search.replace(/^\?/, '')) navigate({ search }, { replace: true })
  }, [categories, search, location.search, navigate])

  /** Filter, Suche, Sortierung und Ansicht ersetzen den Verlaufseintrag; „Zurück“ öffnet die vorige Seite. */
  function setQuery(patch: Partial<PositionsQuery> | ((q: PositionsQuery) => PositionsQuery)) {
    const next = typeof patch === 'function' ? patch(qRef.current) : withQuery(qRef.current, patch)
    qRef.current = next
    navigate({ search: toSearch(next) }, { replace: true })
  }

  const prev = previousMonth(q)
  const fetchFrom = prev ? prev.von : q.von
  const load = useLoad(() => api.items(fetchFrom, q.bis), [fetchFrom, q.bis])
  const all = load.data && load.data.from === fetchFrom && load.data.to === q.bis ? load.data.items : null

  // Der Zeitraum steht in der Adresse und wird im Kopf geändert (nav.tsx); die Filter lassen ihn stehen.
  const period = periodOf({ from: q.von, to: q.bis }, periodCtx)
  // Zeitraum und Sicht: ohne Filter „Ausgeschlossen“ ist Ausgeschlossenes unsichtbar (auch in Zählern
  // und Schnellabfragen), mit Filter gibt es nur Ausgeschlossenes (PLAN.md Abschnitt 14).
  const inPeriod = useMemo(
    () => (all ? all.filter((r) => r.date >= q.von && r.date <= q.bis && inScope(r, q)) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [all, q.von, q.bis, q.ausgeschlossen],
  )
  // Für die Zähler im Filter: alle Positionen des Zeitraums, beide Sichten (facets wählt selbst).
  const periodAll = useMemo(() => (all ? all.filter((r) => r.date >= q.von && r.date <= q.bis) : []), [all, q.von, q.bis])
  const rows = useMemo(() => filterRows(inPeriod, q), [inPeriod, q])
  const sort = effectiveSort(q)
  const rank = useMemo(() => {
    const order = new Map((categories ?? []).map((c, i) => [c.id, i]))
    return (id: number | null) => (id === null ? Number.MAX_SAFE_INTEGER : (order.get(id) ?? Number.MAX_SAFE_INTEGER - 1))
  }, [categories])
  const sorted = useMemo(() => (q.gruppe ? [] : sortRows(rows, sort, { categoryRank: rank })), [rows, sort, q.gruppe, rank])
  const groups = useMemo(() => (q.gruppe ? sortGroups(groupRows(rows, q.gruppe), sort) : []), [rows, sort, q.gruppe])

  const [limit, setLimit] = useState(PAGE)
  useEffect(() => setLimit(PAGE), [search])
  const [sheet, setSheet] = useState<SheetMode | null>(null)

  const productNames = useMemo(() => {
    const m = new Map<string, string>()
    for (const r of all ?? []) if (!m.has(r.ruleKey)) m.set(r.ruleKey, r.name)
    return m
  }, [all])
  const categoryName = (k: string) => cat(k === NO_CATEGORY ? null : Number(k)).name
  const productName = (k: string) => productNames.get(k) ?? null
  const { title } = listTitle(q, categoryName, productName)
  const parts = selectionParts(q, categoryName, productName)
  const singleCat = q.kat.length === 1 && !q.produkt ? cat(q.kat[0] === NO_CATEGORY ? null : Number(q.kat[0])) : null

  const summary = summarize(rows)
  const totalCents = inPeriod.reduce((s, r) => s + r.paidCents, 0)
  const excludedView = q.ausgeschlossen
  // „Größte Ersparnis“: im Helden steht, was gespart wurde (Vorlage); bezahlt steht im Satz.
  const savedMode = quickActive('ersparnis', q, now) && summary.savedCents > 0
  const heroCents = all ? (savedMode ? summary.savedCents : summary.paidCents) : null
  const multiYear = q.von.slice(0, 4) !== q.bis.slice(0, 4)

  // Vergleich mit dem Vormonat nur im Monatsmodus und nur, wenn beide Monate Ausgaben haben.
  let prevText: string | null = null
  if (prev && all && summary.count > 0 && !excludedView) {
    const prevSum = filterRows(all, { ...q, ...prev }).reduce((s, r) => s + r.paidCents, 0)
    if (prevSum !== 0) prevText = `${signedPercent(summary.paidCents, prevSum)} ggü. ${MONTHS_LONG[Number(prev.von.slice(5, 7)) - 1]} (${eur(prevSum)})`
  }

  const listPath = location.pathname + location.search
  /** Wer eine Position öffnet, kommt mit „Zurück“ zu genau dieser Liste und kann darin blättern. */
  const rememberOnOpen = (e: MouseEvent) => {
    const a = (e.target as HTMLElement).closest('a')
    if (a && /^\/positionen\/\d+$/.test(a.getAttribute('href') ?? '')) rememberList({ path: listPath, title, ids: sorted.map((r) => r.id) })
  }

  const h1 = useRef<HTMLHeadingElement>(null)
  useEffect(() => h1.current?.focus({ preventScroll: true }), [])

  // Eine gewählte Schnellabfrage in der seitlich scrollenden Reihe ins Bild holen (nur seitlich).
  const quickRow = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const reveal = () => {
      const row = quickRow.current
      const on = row?.querySelector<HTMLElement>('[aria-pressed="true"]')
      if (!row || !on) return
      const r = row.getBoundingClientRect()
      const c = on.getBoundingClientRect()
      const pad = parseFloat(getComputedStyle(row).paddingLeft) || 0
      if (c.right > r.right - pad) row.scrollLeft += c.right - (r.right - pad)
      else if (c.left < r.left + pad) row.scrollLeft -= r.left + pad - c.left
    }
    reveal()
    // Breiten stimmen erst, wenn die Schrift geladen ist
    void document.fonts?.ready.then(reveal)
  }, [search, all !== null])

  const filterCount = activeFilterCount(q)
  const loading = !all && !load.error
  const quickCount = (id: (typeof QUICKS)[number]['id']): number | undefined => {
    if (!all) return undefined
    if (id === 'ersparnis') return inPeriod.filter((r) => savedOf(r) > 0).length
    if (id === 'offen') return inPeriod.filter((r) => r.categoryId === null || rowHealth(r) === 'uncertain' || r.readStatus !== 'ok').length
    return undefined
  }

  const shownCount = q.gruppe ? groups.length : rows.length
  const groupsText = plural(groups.length, q.gruppe === 'produkt' ? 'Produkt' : 'Händler', q.gruppe === 'produkt' ? 'Produkte' : 'Händler')
  const countText = q.gruppe ? (wide ? `${groupsText} aus ${plural(rows.length, 'Position', 'Positionen')}` : groupsText) : plural(rows.length, 'Position', 'Positionen')

  function closeSheetAndShow() {
    setSheet(null)
    // Danach steht der Held mit der neuen Summe oben im Bild (die Liste kann viel kürzer geworden sein).
    window.setTimeout(() => {
      // verdeckt = oberhalb der Unterkante von Kopf bzw. klebender Suche
      const hero = document.querySelector('.pos-hero')
      const cover = Math.max(...['.hd', '.pos-searchbar'].map((sel) => document.querySelector(sel)?.getBoundingClientRect().bottom ?? 0))
      if (hero && hero.getBoundingClientRect().top < cover) hero.scrollIntoView({ block: 'start' })
    }, 0)
  }

  const heroSentence: ReactNode = !all ? (
    load.error ? 'Nicht geladen' : 'Lädt …'
  ) : savedMode ? (
    <>
      durch Rabatte gespart
      <span className="pos-sent-2">
        <b>{intFmt.format(summary.count)}</b> {summary.count === 1 ? 'Position' : 'Positionen'}, bezahlt <b>{eurSigned(summary.paidCents)}</b>
      </span>
    </>
  ) : (
    <>
      <b>{intFmt.format(summary.count)}</b> {summary.count === 1 ? 'Position' : 'Positionen'} aus <b>{intFmt.format(summary.receipts)}</b>{' '}
      {summary.receipts === 1 ? 'Bon' : 'Bons'}
      {excludedView ? (
        <span className="pos-sent-2">zählen nirgends</span>
      ) : summary.savedCents > 0 ? (
        <span className="pos-sent-2">
          <b>{eur(summary.savedCents)}</b> durch Rabatte gespart
        </span>
      ) : null}
    </>
  )

  return (
    <div className="view pos-view">
      <h1 className="visually-hidden" ref={h1} tabIndex={-1}>
        {title}, {periodTitle(period)}
      </h1>

      <div className="pos-tools">
        <div className="search-row pos-searchbar">
          <PosSearch value={q.suche} onCommit={(suche) => setQuery({ suche })} />
          <FilterButton count={filterCount} onClick={() => setSheet('filter')} />
        </div>

        <div className="chips pos-quick" role="group" aria-label="Schnellabfragen" ref={quickRow}>
          {QUICKS.map((k) => (
            <FilterChip key={k.id} pressed={quickActive(k.id, q, now)} count={quickCount(k.id)} onClick={() => setQuery((cur) => applyQuick(k.id, cur, now))}>
              {k.label}
            </FilterChip>
          ))}
        </div>

        <ActiveChips q={q} now={now} title={title} cat={cat} setQuery={setQuery} />

        {wide && (
          <div className="pos-viewrow">
            <Segmented label="Ansicht" size="sm" value={q.gruppe} options={GROUPING_OPTIONS} onChange={(gruppe) => setQuery({ gruppe, sort: '' })} />
            {all && <span className="pos-listbar-n">{countText}</span>}
          </div>
        )}
      </div>

      <Hero
        className={'pos-hero' + (excludedView ? ' pos-hero-excluded' : '')}
        ariaLabel="Summe der Auswahl"
        top={
          <button type="button" className="hero-pick pos-pick" aria-haspopup="dialog" onClick={() => setSheet('filter')}>
            <span className="pos-pick-text">
              {parts.map((part, i) => {
                // Das letzte Wort bleibt mit dem Pfeil zusammen (der Pfeil rutscht nie allein in eine Zeile).
                const p = i === 0 ? capitalize(part) : part
                const last = i === parts.length - 1
                const cut = last ? p.lastIndexOf(' ') + 1 : p.length
                return (
                  <span key={i}>
                    {i > 0 && ' · '}
                    {singleCat && !singleCat.unclassified && part === singleCat.name && <Dot look={singleCat} />}
                    {p.slice(0, cut)}
                    {last && (
                      <span className="pos-pick-end">
                        {p.slice(cut)}
                        <Icon name="chevDown" size={18} />
                      </span>
                    )}
                  </span>
                )
              })}
              <span className="visually-hidden">, Filter ändern</span>
            </span>
          </button>
        }
        info={{
          title: 'Summe der Auswahl',
          label: 'So wird gezählt',
          content: (
            <HeroInfo
              summary={summary}
              shareText={!excludedView && hasFilter(q) && totalCents > 0 ? `${share(summary.paidCents, totalCents)} aller Ausgaben ${periodPhrase(period)}` : null}
              prevText={prevText}
              excludedView={excludedView}
              productRows={q.produkt ? rows : null}
              missingDate={rows.some((r) => r.dateFromUpload)}
            />
          ),
        }}
        amount={heroCents}
      >
        <p className="hero-sent">{heroSentence}</p>
      </Hero>
      <p className="visually-hidden" aria-live="polite">
        {all ? `${eurSigned(summary.paidCents)}, ${plural(summary.count, 'Position', 'Positionen')}` : ''}
      </p>

      {q.produkt && all && rows.length > 0 && <ProductTiles rows={rows} />}

      <ErrorBox onRetry={load.reload}>{load.error ?? catsLoad.error}</ErrorBox>

      {loading ? (
        <Loading />
      ) : !all ? null : inPeriod.length === 0 && excludedView ? (
        <Empty title={`${capitalize(periodPhrase(period))} ist nichts ausgeschlossen.`}>
          <button type="button" className="btn btn-primary" onClick={() => setQuery({ ausgeschlossen: false })}>
            Alle Positionen im Haushaltsbuch
          </button>
        </Empty>
      ) : inPeriod.length === 0 ? (
        <Empty title={`${capitalize(periodPhrase(period))} sind keine Positionen erfasst.`}>
          <div className="pos-btns">
            <Link to="/" className="btn btn-primary">
              <Icon name="camera" size={20} strokeWidth={2} />
              Bons hochladen
            </Link>
            {prev && all.some((r) => r.date >= prev.von && r.date <= prev.bis) && (
              <button type="button" className="btn" onClick={() => setQuery(prev)}>
                Zum {periodTitle(periodOf({ from: prev.von, to: prev.bis }))}
              </button>
            )}
          </div>
        </Empty>
      ) : rows.length === 0 ? (
        <Empty
          title={
            q.kat.length === 1 && filterCount === 1 && !q.suche ? `In „${title}“ gibt es ${periodPhrase(period)} keine Ausgaben.` : 'Keine Position passt zu deiner Auswahl.'
          }
        >
          <div className="pos-btns">
            {q.suche && (
              <button type="button" className="btn" onClick={() => setQuery({ suche: '' })}>
                Suche löschen
              </button>
            )}
            {period.mode !== 'year' && (
              <button type="button" className="btn" onClick={() => setQuery({ von: `${now.slice(0, 4)}-01-01`, bis: `${now.slice(0, 4)}-12-31` })}>
                Ganzes Jahr {now.slice(0, 4)} ansehen
              </button>
            )}
            <button type="button" className="btn btn-primary" onClick={() => setQuery(clearFilters)}>
              Alle Filter zurücksetzen
            </button>
          </div>
        </Empty>
      ) : (
        <section className="pos-results" aria-label="Positionen" onClickCapture={rememberOnOpen}>
          {!wide && (
            <div className="pos-listbar">
              <span className="pos-listbar-n">{countText}</span>
              <button type="button" className="pos-order" aria-haspopup="dialog" onClick={() => setSheet('sort')}>
                <span className="visually-hidden">Ansicht und Sortierung: </span>
                {SORT_LABELS[sort]}
                <Icon name="chevDown" size={16} strokeWidth={2.4} />
              </button>
            </div>
          )}

          {q.gruppe === '' ? (
            wide ? (
              <RowsTable
                rows={sorted.slice(0, limit)}
                summary={summary}
                sort={sort}
                caption={`${title}, ${periodTitle(period)}`}
                cat={cat}
                multiYear={multiYear}
                onSort={(key) => setQuery({ sort: toggleSort(q, key) })}
              />
            ) : (
              <PositionList shown={sorted.slice(0, limit)} rows={rows} q={q} cat={cat} multiYear={multiYear} />
            )
          ) : wide ? (
            <GroupsTable
              groups={groups.slice(0, limit)}
              by={q.gruppe}
              q={q}
              sort={sort}
              caption={`${title}, ${periodTitle(period)}, nach ${GROUPINGS[q.gruppe]}`}
              cat={cat}
              summary={summary}
              onSort={(key) => setQuery({ sort: toggleSort(q, key) })}
            />
          ) : (
            <GroupList groups={groups.slice(0, limit)} by={q.gruppe} q={q} cat={cat} totalCents={summary.paidCents} />
          )}

          {shownCount > limit && (
            <MoreButton onClick={() => setLimit((l) => l + PAGE * 5)}>
              {Math.min(PAGE * 5, shownCount - limit)} weitere {q.gruppe ? (q.gruppe === 'produkt' ? 'Produkte' : 'Händler') : 'Positionen'} zeigen
            </MoreButton>
          )}
        </section>
      )}

      <Sheet
        open={sheet !== null}
        onClose={() => setSheet(null)}
        side
        className="pos-sheet"
        title={sheet === 'sort' ? 'Ansicht und Sortierung' : 'Filter'}
        foot={
          <>
            {sheet === 'filter' && (
              <button type="button" className="btn" disabled={!hasFilter(q)} onClick={() => setQuery(clearFilters)}>
                Zurücksetzen
              </button>
            )}
            <button type="button" className="btn btn-primary" onClick={closeSheetAndShow}>
              {q.gruppe ? `${groupsText} zeigen` : `${plural(rows.length, 'Position', 'Positionen')} zeigen`}
            </button>
          </>
        }
      >
        {sheet && (
          <FilterSheetBody
            mode={sheet}
            q={q}
            sort={sort}
            rows={periodAll}
            inPeriod={inPeriod}
            cat={cat}
            categoryIds={(categories ?? []).filter((c) => c.area !== 'excluded').map((c) => c.id)}
            setQuery={setQuery}
          />
        )}
      </Sheet>
    </div>
  )
}

/** Suche: schreibt nach einer kurzen Pause in die Adresse, nicht bei jedem Tastendruck; Absenden sofort. */
function PosSearch({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const [text, setText] = useState(value)
  const commit = useRef(onCommit)
  commit.current = onCommit
  useEffect(() => {
    setText((t) => (t.trim() === value ? t : value))
  }, [value])
  useEffect(() => {
    if (text.trim() === value) return
    const t = window.setTimeout(() => commit.current(text.trim()), 250)
    return () => window.clearTimeout(t)
  }, [text, value])
  return (
    <SearchField
      value={text}
      onChange={setText}
      onSubmit={(v) => {
        commit.current(v.trim())
        // Tastatur am iPhone schließen, damit die Treffer zu sehen sind
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      }}
      label="Positionen durchsuchen"
      placeholder="Produkt oder Händler"
    />
  )
}

/** Aktive Filter als entfernbare Chips unter den Schnellabfragen (was eine Schnellabfrage setzt, zeigt ihr Chip). */
function ActiveChips({
  q,
  now,
  title,
  cat,
  setQuery,
}: {
  q: PositionsQuery
  now: string
  title: string
  cat: CategoryLookup
  setQuery: (patch: Partial<PositionsQuery> | ((q: PositionsQuery) => PositionsQuery)) => void
}) {
  const quickNur: Special[] = quickActive('offen', q, now) ? ['offen', 'gesundheit', 'unsicher'] : quickActive('ersparnis', q, now) ? ['rabatt'] : []
  const chips: Array<{ key: string; label: string; remove: Partial<PositionsQuery> }> = []
  if (q.ausgeschlossen) chips.push({ key: 'ausgeschlossen', label: 'Ausgeschlossen', remove: { ausgeschlossen: false } })
  if (q.produkt) chips.push({ key: 'produkt', label: `Produkt: ${title}`, remove: { produkt: '' } })
  for (const k of q.kat) chips.push({ key: 'kat-' + k, label: cat(k === NO_CATEGORY ? null : Number(k)).name, remove: { kat: q.kat.filter((x) => x !== k) } })
  for (const h of q.haendler) chips.push({ key: 'h-' + h, label: h, remove: { haendler: q.haendler.filter((x) => x !== h) } })
  for (const g of q.gesund) chips.push({ key: 'gesund-' + g, label: HEALTH_FILTERS[g], remove: { gesund: q.gesund.filter((x) => x !== g) } })
  for (const n of q.nur) if (!quickNur.includes(n)) chips.push({ key: 'nur-' + n, label: SPECIALS[n], remove: { nur: q.nur.filter((x) => x !== n) } })
  if (q.min) chips.push({ key: 'min', label: `ab ${q.min} €`, remove: { min: '' } })
  if (q.max) chips.push({ key: 'max', label: `bis ${q.max} €`, remove: { max: '' } })
  if (chips.length === 0) return null
  return (
    <div className="chips pos-active" role="group" aria-label="Aktive Filter">
      {chips.map((c) => (
        <RemovableChip key={c.key} label={c.label} onRemove={() => setQuery(c.remove)} />
      ))}
      {chips.length > 1 && (
        <button type="button" className="chip pos-reset" onClick={() => setQuery(clearFilters)}>
          Alle zurücksetzen
        </button>
      )}
    </div>
  )
}

/** Hinter dem „i“ im Helden: Rechenweg der Summe, Vergleich, Hinweise und die Schnellabfragen. */
function HeroInfo({
  summary,
  shareText,
  prevText,
  excludedView,
  productRows,
  missingDate,
}: {
  summary: Summary
  shareText: string | null
  prevText: string | null
  excludedView: boolean
  productRows: ItemRow[] | null
  missingDate: boolean
}) {
  const items: [ReactNode, ReactNode][] = [['Auswahl', `${plural(summary.count, 'Position', 'Positionen')} aus ${plural(summary.receipts, 'Bon', 'Bons')}`]]
  if (summary.discountCents !== 0) {
    items.push(['vor Rabatt', <span className="num">{eur(summary.grossCents)}</span>])
    items.push(['Rabatte', <span className="num">{eurSigned(summary.discountCents)}</span>])
  }
  items.push(['bezahlt', <span className="num">{eurSigned(summary.paidCents)}</span>])
  if (summary.savedCents > 0) items.push(['durch Rabatte gespart', <span className="num">{eur(summary.savedCents)}</span>])
  if (shareText) items.push(['Anteil', shareText])
  if (prevText) items.push(['Vormonat', prevText])
  const product = productRows ? groupRows(productRows, 'produkt')[0] : null
  return (
    <>
      <InfoList items={items} />
      <p className="sh-p pos-info-p">
        {excludedView ? 'Es wird nur Ausgeschlossenes gezeigt, mit eigener Summe.' : 'Ausgeschlossenes zählt nirgends und ist ausgeblendet; zeigen lässt es sich im Filter unter „Nicht im Haushaltsbuch“.'}
      </p>
      {missingDate && (
        <p className="sh-p">
          <SignalTag>Datum fehlt</SignalTag> Auf dem Bon wurde kein Datum gelesen; er zählt am Tag des Uploads.
        </p>
      )}
      {product && (
        <p className="sh-p">
          Bon-Text des Produkts: <b>{product.key}</b>.
          {new Set(productRows!.map((r) => r.date)).size < 2 && ' Eine Preisentwicklung gibt es ab Käufen an zwei verschiedenen Tagen.'}
        </p>
      )}
      <h3 className="pos-info-h">Schnellabfragen</h3>
      <dl className="pos-info-quick">
        {QUICKS.map((k) => (
          <div key={k.id}>
            <dt>{k.label}</dt>
            <dd>{k.description}</dd>
          </div>
        ))}
      </dl>
    </>
  )
}

/** Drill-down auf ein Produkt: Stück, Ø-Preis, Spanne, zuletzt gekauft als kleine Kacheln. */
function ProductTiles({ rows }: { rows: ItemRow[] }) {
  const g = groupRows(rows, 'produkt')[0]
  if (!g) return null
  const same = g.minUnitCents === g.maxUnitCents
  return (
    <div className="tiles tiles-s pos-product" role="group" aria-label="Preise">
      <Tile name="Stück" value={intFmt.format(g.count)} />
      <Tile name="Ø pro Stück" cents={g.avgCents} />
      <Tile
        name={same ? 'Preis immer gleich' : 'Spanne pro Stück'}
        value={
          same ? (
            <Amount cents={g.minUnitCents} />
          ) : (
            <>
              {eurNum(g.minUnitCents)}–{eurNum(g.maxUnitCents)} <small>€</small>
            </>
          )
        }
      />
      <Tile name="zuletzt" value={dateShort(g.lastDate)} />
    </div>
  )
}

/** Kategorie einer Position; offen mit Vorschlag gestrichelt mit „?“ und dem Vorschlag (das Modell war unsicher). */
function CategoryText({ row, cat }: { row: ItemRow; cat: CategoryLookup }) {
  if (row.categoryId === null && row.suggestedCategoryId !== null) {
    const look = cat(row.suggestedCategoryId)
    const conf = confidenceText(row.confidence)
    return (
      <UnsureTag swatch={<CategorySwatch look={look} size={10} />} title={`Kategorie offen – das Modell war unsicher${conf ? ` (${conf})` : ''}; bitte in „Prüfen“ einsortieren.`}>
        {look.name}
      </UnsureTag>
    )
  }
  return <>{cat(row.categoryId).name}</>
}

/** Kennzeichen einer Position: was fehlt, unsicher oder besonders ist – immer Zeichen und Text. */
function rowTags(r: ItemRow, { withDate }: { withDate: boolean }): ReactNode[] {
  const tags: ReactNode[] = []
  if (withDate && r.dateFromUpload)
    tags.push(
      <SignalTag key="date" title="Auf dem Bon wurde kein Datum gelesen; er zählt am Tag des Uploads.">
        Datum fehlt
      </SignalTag>,
    )
  if (r.kind === 'discount')
    tags.push(
      <Badge key="disc" tone="neutral">
        Rabatt ohne Artikel
      </Badge>,
    )
  if (r.excluded === 'receipt') tags.push(<ExcludedTag key="excl">ganzer Bon ausgeschlossen</ExcludedTag>)
  if (r.nameSource === 'guess')
    tags.push(
      <Badge key="guess" tone="uncertain">
        Name vermutet
      </Badge>,
    )
  return tags
}

/** Zeile der Liste (Handy und bis 1099 px): Farbpunkt, Name, Unterzeile, Betrag. */
function PositionRow({ r, cat, showDate, multiYear, savedFirst }: { r: ItemRow; cat: CategoryLookup; showDate: boolean; multiYear: boolean; savedFirst: boolean }) {
  const sub: ReactNode[] = []
  const saved = savedOf(r)
  if (savedFirst && saved > 0) sub.push(`${eur(saved)} gespart`)
  if (showDate) sub.push(multiYear ? dateLong(r.date) : dateShort(r.date))
  sub.push(<CategoryText key="cat" row={r} cat={cat} />)
  sub.push(merchantOf(r))
  const health = rowHealth(r)
  if (r.kind === 'item' && health === 'uncertain' && r.suggestedHealth)
    sub.push(<HealthUnsureTag key="hl" suggested={r.suggestedHealth} confidence={r.healthConfidence} />)
  else if (health === 'not_preferred')
    sub.push(
      <span key="hl" className="pos-hl">
        <HealthSwatch health="not_preferred" size={10} />
        Nicht bevorzugt
      </span>,
    )
  if (r.depositCents > 0) sub.push(`+ ${eur(r.depositCents)} Pfand`)
  const tags = rowTags(r, { withDate: true })
  if (r.readStatus !== 'ok') tags.push(<ReadBadge key="read" status={r.readStatus} />)
  return (
    <Row
      look={cat(r.categoryId)}
      name={r.name}
      sub={
        <>
          {joinDot(sub)}
          {tags.map((t, i) => (
            <span key={i} className="pos-tag">
              {' '}
              {t}
            </span>
          ))}
        </>
      }
      amount={eurSigned(r.paidCents)}
      amountSub={r.cancelled ? 'storniert' : r.discountCents < 0 ? `statt ${eur(r.priceCents)}` : undefined}
      to={`/positionen/${r.id}`}
    />
  )
}

/** Liste einzelner Positionen; nach Datum sortiert in Tagesgruppen mit Tagessumme (Vorlage). */
function PositionList({ shown, rows, q, cat, multiYear }: { shown: ItemRow[]; rows: ItemRow[]; q: PositionsQuery; cat: CategoryLookup; multiYear: boolean }) {
  const savedFirst = effectiveSort(q).replace(/^-/, '') === 'rabatt'
  if (byDay(q)) {
    return (
      <>
        {dayGroups(shown, rows).map((g) => (
          <section key={g.date} className="pos-day" aria-labelledby={`pos-day-${g.date}`}>
            <h2 className="group-h pos-day-h" id={`pos-day-${g.date}`}>
              <b>{dayLabel(g.date, multiYear)}</b>
              <span>{eurSigned(g.sumCents)}</span>
            </h2>
            <ul className="list">
              {g.rows.map((r) => (
                <li key={r.id}>
                  <PositionRow r={r} cat={cat} showDate={false} multiYear={multiYear} savedFirst={savedFirst} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </>
    )
  }
  return (
    <ul className="list">
      {shown.map((r) => (
        <li key={r.id}>
          <PositionRow r={r} cat={cat} showDate multiYear={multiYear} savedFirst={savedFirst} />
        </li>
      ))}
    </ul>
  )
}

/** Drill-down aus einer Gruppe: Produkt bzw. Händler als Filter (neuer Verlaufseintrag). */
function drillSearch(q: PositionsQuery, by: 'produkt' | 'haendler', g: RowGroup): string {
  return '?' + toSearch(withQuery(q, by === 'produkt' ? { produkt: g.key, gruppe: '', sort: '' } : { haendler: [g.key], gruppe: '', sort: '' }))
}

/** Produkte oder Händler als Liste (Handy und bis 1099 px). */
function GroupList({ groups, by, q, cat, totalCents }: { groups: RowGroup[]; by: 'produkt' | 'haendler'; q: PositionsQuery; cat: CategoryLookup; totalCents: number }) {
  return (
    <ul className="list">
      {groups.map((g) => {
        const look = cat(g.categoryId)
        const sub: ReactNode[] =
          by === 'produkt'
            ? [
                `${intFmt.format(g.count)} Stück`,
                `Ø ${eur(g.avgCents)}` + (g.minUnitCents === g.maxUnitCents ? '' : ` (${eurNum(g.minUnitCents)}–${eurNum(g.maxUnitCents)})`),
                look.name,
              ]
            : [plural(g.count, 'Position', 'Positionen'), plural(g.receipts, 'Bon', 'Bons'), share(g.sumCents, totalCents)]
        return (
          <li key={g.key}>
            <Row
              look={by === 'produkt' ? look : undefined}
              name={g.label}
              sub={
                <>
                  {joinDot(sub)}
                  {by === 'produkt' && g.mixedCategories && (
                    <span className="pos-tag">
                      {' '}
                      <Badge tone="hint">gemischt</Badge>
                    </span>
                  )}
                </>
              }
              amount={eurSigned(g.sumCents)}
              to={drillSearch(q, by, g)}
            />
          </li>
        )
      })}
    </ul>
  )
}

/** Ganze Zeile antippbar; Tastatur und Screenreader benutzen den Link in der Namenszelle. */
function rowClick(e: MouseEvent<HTMLTableRowElement>) {
  if ((e.target as HTMLElement).closest('a, button, input, select, label')) return
  e.currentTarget.querySelector<HTMLAnchorElement>('a.pos-link')?.click()
}

function sortHead(sort: string, onSort: (key: string) => void) {
  return (label: string, key: string, align: 'left' | 'right' = 'left', className?: string) => (
    <SortHeader label={label} active={sort.replace(/^-/, '') === key} dir={sort.startsWith('-') ? 'desc' : 'asc'} onSort={() => onSort(key)} align={align} className={className} />
  )
}

/** Sortierbare Tabelle ab 1100 px: einzelne Positionen mit Summenzeile. */
function RowsTable({
  rows,
  summary,
  sort,
  caption,
  cat,
  multiYear,
  onSort,
}: {
  rows: ItemRow[]
  summary: Summary
  sort: string
  caption: string
  cat: CategoryLookup
  multiYear: boolean
  onSort: (key: string) => void
}) {
  const head = sortHead(sort, onSort)
  return (
    <div className="pos-tcard">
      <table className="data-table pos-table">
        <caption className="visually-hidden">{caption}</caption>
        <thead>
          <tr>
            {head('Datum', 'datum', 'left', 'pos-c-date')}
            {head('Händler', 'haendler', 'left', 'pos-c-merchant')}
            {head('Position', 'name', 'left', 'pos-c-name')}
            {head('Kategorie', 'kategorie', 'left', 'pos-c-cat')}
            {head('Lesung', 'lesung', 'left', 'pos-c-read')}
            {head('Rabatt', 'rabatt', 'right', 'pos-c-discount')}
            {head('Betrag', 'betrag', 'right', 'pos-c-amount')}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const saved = savedOf(r)
            const look = cat(r.categoryId)
            const tags = rowTags(r, { withDate: false })
            return (
              <tr key={r.id} className="pos-row" onClick={rowClick}>
                <td className="pos-c-date">
                  <span className="pos-date">{multiYear ? dateLong(r.date) : dateShort(r.date)}</span>
                  {r.dateFromUpload && (
                    <SignalTag title="Auf dem Bon wurde kein Datum gelesen; er zählt am Tag des Uploads.">Datum fehlt</SignalTag>
                  )}
                </td>
                <td className="pos-c-merchant">{merchantOf(r)}</td>
                <td className="pos-c-name">
                  <Link to={`/positionen/${r.id}`} className="pos-link">
                    {r.name}
                  </Link>
                  {tags.length > 0 && <span className="pos-tags">{tags}</span>}
                  {r.rawText !== r.name && <span className="pos-rawtext">{r.rawText}</span>}
                  {r.depositCents > 0 && <span className="pos-rawtext">+ {eur(r.depositCents)} Pfand</span>}
                </td>
                <td className="pos-c-cat">
                  <span className="pos-cat">
                    <Dot look={look} />
                    <CategoryText row={r} cat={cat} />
                  </span>
                  {r.kind === 'item' && (
                    <span className="pos-cat-hl">
                      <HealthTag health={r.health} suggested={r.suggestedHealth} confidence={r.healthConfidence} />
                    </span>
                  )}
                </td>
                <td className="pos-c-read">
                  <ReadBadge status={r.readStatus} />
                </td>
                <td className="num pos-c-discount">{saved > 0 && r.kind === 'item' ? eurNum(r.discountCents) : r.cancelled ? 'Storno' : '–'}</td>
                <td className="num pos-c-amount">
                  <span className="pos-amt">{eurSigned(r.paidCents)}</span>
                  {r.cancelled ? (
                    <span className="pos-instead">storniert</span>
                  ) : (
                    r.discountCents < 0 && <span className="pos-instead">statt {eur(r.priceCents)}</span>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={5}>
              Summe der Auswahl <span className="pos-foot-n">· {plural(summary.count, 'Position', 'Positionen')} aus {plural(summary.receipts, 'Bon', 'Bons')}</span>
            </td>
            <td className="num pos-c-discount">{summary.discountCents !== 0 ? eurNum(summary.discountCents) : '–'}</td>
            <td className="num pos-c-amount">
              <span className="pos-amt">{eurSigned(summary.paidCents)}</span>
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

/** Sortierbare Tabelle ab 1100 px: Produkte oder Händler mit Balken. */
function GroupsTable({
  groups,
  by,
  q,
  sort,
  caption,
  cat,
  summary,
  onSort,
}: {
  groups: RowGroup[]
  by: 'produkt' | 'haendler'
  q: PositionsQuery
  sort: string
  caption: string
  cat: CategoryLookup
  summary: Summary
  onSort: (key: string) => void
}) {
  const head = sortHead(sort, onSort)
  const max = Math.max(1, ...groups.map((g) => g.sumCents))
  return (
    <div className="pos-tcard">
      <table className="data-table pos-table pos-gtable">
        <caption className="visually-hidden">{caption}</caption>
        <thead>
          <tr>
            {head(by === 'produkt' ? 'Produkt' : 'Händler', 'name', 'left', 'pos-c-name')}
            {by === 'produkt' ? <th className="pos-c-cat">Kategorie</th> : null}
            {head(by === 'produkt' ? 'Stück' : 'Positionen', 'anzahl', 'right', 'pos-c-n')}
            {by === 'produkt' ? head('Ø Preis', 'preis', 'right', 'pos-c-n') : <th className="num pos-c-n">Bons</th>}
            {by === 'produkt' ? <th className="num pos-c-n">Spanne</th> : <th className="num pos-c-n">Anteil</th>}
            {head('Summe', 'summe', 'right', 'pos-c-amount')}
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => {
            const look = cat(g.categoryId)
            const bar = { width: `${Math.max(1.5, (g.sumCents / max) * 100).toFixed(1)}%`, ...(by === 'produkt' ? look.style : {}) } as CSSProperties
            return (
              <tr key={g.key} className="pos-row" onClick={rowClick}>
                <td className="pos-c-name">
                  <Link to={drillSearch(q, by, g)} className="pos-link">
                    {g.label}
                  </Link>
                  {by === 'produkt' && g.rows[0]!.rawText !== g.label && <span className="pos-rawtext">{g.rows[0]!.rawText}</span>}
                  <span aria-hidden="true" className={'pos-bar' + (by === 'produkt' ? (look.unclassified ? ' pos-bar-none' : ' cat') : '')} style={bar} />
                </td>
                {by === 'produkt' && (
                  <td className="pos-c-cat">
                    <span className="pos-cat">
                      <Dot look={look} />
                      {look.name}
                    </span>
                    {g.mixedCategories && <Badge tone="hint">gemischt</Badge>}
                  </td>
                )}
                <td className="num pos-c-n">{intFmt.format(g.count)}</td>
                {by === 'produkt' ? <td className="num pos-c-n pos-c-money">{eur(g.avgCents)}</td> : <td className="num pos-c-n">{g.receipts}</td>}
                {by === 'produkt' ? (
                  <td className="num pos-c-n pos-c-money">
                    {g.minUnitCents === g.maxUnitCents ? eur(g.minUnitCents) : `${eurNum(g.minUnitCents)}–${eurNum(g.maxUnitCents)} €`}
                  </td>
                ) : (
                  <td className="num pos-c-n">{share(g.sumCents, summary.paidCents)}</td>
                )}
                <td className="num pos-c-amount">
                  <span className="pos-amt">{eurSigned(g.sumCents)}</span>
                </td>
              </tr>
            )
          })}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={by === 'produkt' ? 5 : 4}>
              Summe der Auswahl <span className="pos-foot-n">· {plural(summary.count, 'Position', 'Positionen')} aus {plural(summary.receipts, 'Bon', 'Bons')}</span>
            </td>
            <td className="num pos-c-amount">
              <span className="pos-amt">{eurSigned(summary.paidCents)}</span>
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

/** Betrag ab/bis: ungültige Eingaben bleiben im Feld stehen, filtern aber nicht (`onInvalid` meldet sie). */
function AmountField({
  id,
  label,
  value,
  onCommit,
  onInvalid,
}: {
  id: string
  label: string
  value: string
  onCommit: (v: string) => void
  onInvalid: (invalid: boolean) => void
}) {
  const [text, setText] = useState(value)
  const commit = useRef(onCommit)
  commit.current = onCommit
  const report = useRef(onInvalid)
  report.current = onInvalid
  useEffect(() => {
    setText((t) => (parseAmount(t) === parseAmount(value) ? t : value))
  }, [value])
  const invalid = text.trim() !== '' && parseAmount(text) === null
  useEffect(() => report.current(invalid), [invalid])
  useEffect(() => {
    const v = text.trim()
    if (invalid || v === value) return
    const t = window.setTimeout(() => commit.current(v), 400)
    return () => window.clearTimeout(t)
  }, [text, value, invalid])
  return (
    <label className="field pos-amount" htmlFor={id}>
      <span className="pos-amount-label">{label}</span>
      <input
        id={id}
        className="input input-num"
        inputMode="decimal"
        placeholder="0,00"
        value={text}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? 'pos-amount-error' : undefined}
        onChange={(e) => setText(e.target.value)}
      />
    </label>
  )
}

/** Gruppe im Sheet: Überschrift und Inhalt, für Bildschirmleser als Gruppe benannt. */
function FilterGroup({ label, children }: { label: string; children: ReactNode }) {
  const id = useId()
  return (
    <div className="f-grp" role="group" aria-labelledby={id}>
      <h3 className="f-label" id={id}>
        {label}
      </h3>
      {children}
    </div>
  )
}

/** Inhalt des Sheets: alle Filter mit Zählern, Ansicht und Sortierung (oder nur die letzten beiden). */
function FilterSheetBody({
  mode,
  q,
  sort,
  rows,
  inPeriod,
  cat,
  categoryIds,
  setQuery,
}: {
  mode: SheetMode
  q: PositionsQuery
  sort: string
  rows: ItemRow[]
  inPeriod: ItemRow[]
  cat: CategoryLookup
  categoryIds: number[]
  setQuery: (patch: Partial<PositionsQuery>) => void
}) {
  const f = useMemo(() => facets(rows, q), [rows, q])
  // Kategorien und Händler, die es im Zeitraum gibt (dazu gewählte): Kategorien nach Ausgaben, Händler nach
  // Zahl der Positionen – wie in der Vorlage, das Häufige zuerst.
  const kats = useMemo(() => {
    const spend = new Map<string, number>()
    for (const r of inPeriod) {
      const k = r.categoryId === null ? NO_CATEGORY : String(r.categoryId)
      spend.set(k, (spend.get(k) ?? 0) + r.paidCents)
    }
    const known = [...categoryIds.map(String), NO_CATEGORY]
    return known
      .filter((k) => spend.has(k) || q.kat.includes(k))
      .sort((a, b) => Number(a === NO_CATEGORY) - Number(b === NO_CATEGORY) || (spend.get(b) ?? 0) - (spend.get(a) ?? 0))
  }, [inPeriod, categoryIds, q.kat])
  const merchants = useMemo(() => {
    const n = new Map<string, number>()
    for (const r of inPeriod) n.set(merchantOf(r), (n.get(merchantOf(r)) ?? 0) + 1)
    for (const h of q.haendler) if (!n.has(h)) n.set(h, 0)
    return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'de')).map(([m]) => m)
  }, [inPeriod, q.haendler])
  const toggle = <T extends string>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
  const [badMin, setBadMin] = useState(false)
  const [badMax, setBadMax] = useState(false)
  const amountInvalid = badMin || badMax
  const excludedLook: CategoryLook = { ...cat(null), name: 'Ausgeschlossen', unclassified: false, area: 'excluded', excluded: true, style: EXCLUDED_STYLE }

  const viewAndSort = (
    <>
      <FilterGroup label="Ansicht">
        <Segmented label="Ansicht" value={q.gruppe} options={GROUPING_OPTIONS} onChange={(gruppe) => setQuery({ gruppe, sort: '' })} className="pos-seg" />
      </FilterGroup>
      <FilterGroup label="Sortierung">
        <div className="chip-set">
          {sortChoices(q).map((s) => (
            <FilterChip key={s} pressed={s === sort} onClick={() => setQuery({ sort: s })}>
              {SORT_LABELS[s]}
            </FilterChip>
          ))}
        </div>
      </FilterGroup>
    </>
  )
  if (mode === 'sort') return viewAndSort

  return (
    <>
      <FilterGroup label="Kategorie">
        <div className="chip-set">
          {kats.map((k) => {
            const look = cat(k === NO_CATEGORY ? null : Number(k))
            return (
              <FilterChip key={k} pressed={q.kat.includes(k)} category={look} count={f.kat.get(k) ?? 0} onClick={() => setQuery({ kat: toggle(q.kat, k) })}>
                {look.name}
              </FilterChip>
            )
          })}
        </div>
      </FilterGroup>
      <FilterGroup label="Händler">
        <div className="chip-set">
          {merchants.map((m) => (
            <FilterChip key={m} pressed={q.haendler.includes(m)} count={f.haendler.get(m) ?? 0} onClick={() => setQuery({ haendler: toggle(q.haendler, m) })}>
              {m}
            </FilterChip>
          ))}
        </div>
      </FilterGroup>
      <FilterGroup label="Gesundheit">
        <div className="chip-set">
          {HEALTH_FILTER_KEYS.map((g) => (
            <FilterChip key={g} pressed={q.gesund.includes(g)} count={f.gesund[g]} onClick={() => setQuery({ gesund: toggle(q.gesund, g) })}>
              <span className="pos-chip-hl">
                <HealthSwatch health={HEALTH_OF[g]} size={12} />
                {HEALTH_FILTERS[g]}
              </span>
            </FilterChip>
          ))}
        </div>
      </FilterGroup>
      <FilterGroup label="Besonderheiten">
        <div className="chip-set">
          {(Object.keys(SPECIALS) as Special[]).map((n) => (
            <FilterChip key={n} pressed={q.nur.includes(n)} count={f.nur[n]} onClick={() => setQuery({ nur: toggle(q.nur, n) })}>
              {SPECIALS[n]}
            </FilterChip>
          ))}
        </div>
      </FilterGroup>
      <FilterGroup label="Betrag pro Position">
        <div className="pos-amounts">
          <AmountField id="pos-min" label="ab €" value={q.min} onCommit={(min) => setQuery({ min })} onInvalid={setBadMin} />
          <AmountField id="pos-max" label="bis €" value={q.max} onCommit={(max) => setQuery({ max })} onInvalid={setBadMax} />
        </div>
        {amountInvalid && (
          <p id="pos-amount-error" className="field-error" role="alert">
            <Icon name="bang" size={14} strokeWidth={2.6} />
            Betrag wie 2,99 eingeben
          </p>
        )}
      </FilterGroup>
      <FilterGroup label="Nicht im Haushaltsbuch">
        <div className="chip-set">
          <FilterChip pressed={q.ausgeschlossen} count={f.ausgeschlossen} category={excludedLook} onClick={() => setQuery({ ausgeschlossen: !q.ausgeschlossen })}>
            Ausgeschlossen
          </FilterChip>
        </div>
      </FilterGroup>
      {viewAndSort}
    </>
  )
}
