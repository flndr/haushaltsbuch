// Druckausgabe eines Monats auf A4 (PLAN.md Abschnitt 18): /druck?monat=YYYY-MM.
// Seite 1 ist die Übersicht des Monats, danach die Liste aller Bons. Einzelne Artikel stehen nicht drin
// (Wunsch des Besitzers); sie sind in der App auf der Positionen-Seite.
// Die Zahlen kommen aus GET /report (dieselbe Zählregel wie die Übersicht). Die Seite misst den Inhalt
// in einem unsichtbaren Blatt, verteilt ihn mit `paginate` (shared/paginate.ts) auf Blätter und schreibt
// auf jedes Blatt selbst „Seite x von y“: @page-Randfelder mit Seitenzahl kann nur neueres Chromium, auf
// Safari (Hauptgerät iPhone) ist kein Verlass. So zeigt die Vorschau auch genau die gedruckten Seiten.
// Gestaltung und Druck-CSS: druck.css und docs/DESIGN.md („Druckausgabe“).
import { Fragment as Keyed, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import { paginate, type FlowBlock, type Fragment } from '../../../shared/paginate.ts'
import type { CategoryArea, ReportReceipt, ReportResponse, StatsResponse } from '../../../shared/types.ts'
import { api, useLoad } from '../api.ts'
import { AREA_LABEL, MONTHS_LONG, MONTHS_SHORT, categoryLookup, dateLong, dateShort, eur, eurNum, eurSigned, pad2, plural, type CategoryLook, type CategoryLookup } from '../format.ts'
import { HEALTH_LABEL, healthPercents } from '../health-ui.tsx'
import { rangeSearch, rememberedRange } from '../period.ts'
import { moneyIn } from '../receipt-checks.tsx'
import { ErrorBox, FilterChip, Icon, Loading, Select, type IconName } from '../ui.tsx'
import '../druck.css'

// ---- Monat und Inhalt ------------------------------------------------------------------------------

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/

function monthKey(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`
}

function shiftMonth(month: string, dir: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return monthKey(new Date(y, m - 1 + dir, 1))
}

/** „November 2026“ */
function monthTitle(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return `${MONTHS_LONG[m - 1]} ${y}`
}

/** Auswahl: die letzten zwei Jahre bis zum laufenden Monat, neueste zuerst (der gewählte immer dabei). */
function monthOptions(selected: string): string[] {
  const now = monthKey(new Date())
  const list = Array.from({ length: 24 }, (_, i) => shiftMonth(now, -i))
  if (!list.includes(selected)) list.push(selected)
  return list.sort().reverse()
}

interface Parts {
  overview: boolean
  receipts: boolean
}

const PARTS_KEY = 'hb-druck-inhalt'
const ALL_PARTS: Parts = { overview: true, receipts: true }

/** Gewählter Inhalt je Gerät (localStorage, jeder Zugriff in try/catch). */
function readParts(): Parts {
  try {
    const raw = localStorage.getItem(PARTS_KEY)
    if (raw) {
      const p = JSON.parse(raw) as Partial<Parts>
      const parts = { overview: p.overview !== false, receipts: p.receipts !== false }
      return parts.overview || parts.receipts ? parts : ALL_PARTS
    }
  } catch {
    // ohne Speicher: alles
  }
  return ALL_PARTS
}

function saveParts(parts: Parts): void {
  try {
    localStorage.setItem(PARTS_KEY, JSON.stringify(parts))
  } catch {
    // egal, gilt dann nur bis zum Neuladen
  }
}

// ---- Blöcke ---------------------------------------------------------------------------------------
// Ein Block ist entweder unteilbar (`keep`) oder eine Tabelle, die zwischen Zeilen auf die nächste Seite
// umbrechen darf. Jede Zeile kennt ihren Gruppenkopf (wird auf der Folgeseite wiederholt) und ob sie an
// der nächsten Zeile klebt.

interface Row {
  key: string
  /** `continued`: als wiederholter Gruppenkopf oben auf einer Folgeseite */
  render: (continued?: boolean) => ReactNode
  glue?: boolean
  group?: number
}

interface KeepBlock {
  kind: 'keep'
  id: string
  gap: number
  newPage?: boolean
  body: ReactNode
}

interface TableBlock {
  kind: 'table'
  id: string
  gap: number
  newPage?: boolean
  minRows?: number
  title: string
  hint: ReactNode
  /** Spaltenbreiten; '' = Rest */
  cols: string[]
  head: ReactNode
  rows: Row[]
  foot?: ReactNode
  note?: ReactNode
}

type Block = (KeepBlock | TableBlock) & {
  /** gehört zur Übersicht auf Seite 1 */
  overview?: boolean
  /** Zwei Fassungen eines Blocks: „full“ gilt, solange die Übersicht auf die erste Seite passt, sonst „lean“. */
  variant?: 'full' | 'lean'
}

/** Abstände zwischen Blöcken in px (auch im Druck 1/96 Zoll) */
const GAP_SECTION = 20
const GAP_SMALL = 12
/** Zeilen in „Häufigste Produkte“ und „Größte Posten“ */
const LIST_ROWS = 7

const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa']

/** „Mo 03.11.“ */
function dayLabel(iso: string): string {
  const d = new Date(iso + 'T12:00:00Z')
  return `${WEEKDAYS[d.getUTCDay()]} ${dateShort(iso)}`
}

/** Anteil in ganzen Prozent, unter 1 als „<1“; negative und leere Beträge ohne Anteil. */
function share(part: number, whole: number): string {
  if (whole <= 0 || part <= 0) return '–'
  const p = (part / whole) * 100
  return p < 1 ? '<1 %' : `${Math.round(p)} %`
}

function BlockTitle({ title, hint }: { title: string; hint?: ReactNode }) {
  return (
    <div className="pr-btitle">
      <h2>{title}</h2>
      {hint && <span>{hint}</span>}
    </div>
  )
}

function Swatch({ look }: { look: CategoryLook }) {
  return look.unclassified ? (
    <span className="pr-swatch pr-swatch-none" aria-hidden="true" />
  ) : (
    <span className="cat pr-swatch" style={look.style} aria-hidden="true" />
  )
}

function CatName({ look, children }: { look: CategoryLook; children?: ReactNode }) {
  return (
    <span className="pr-cat">
      <Swatch look={look} />
      <span>
        {look.name}
        {children}
      </span>
    </span>
  )
}

type FlagTone = 'uncertain' | 'hint' | 'excluded'
const FLAG_ICON: Record<FlagTone, IconName> = { uncertain: 'question', hint: 'bang', excluded: 'excluded' }

function Flag({ tone, children }: { tone: FlagTone; children: ReactNode }) {
  return (
    <span className={`pr-flag pr-flag-${tone}`}>
      <Icon name={FLAG_ICON[tone]} size={8} strokeWidth={tone === 'excluded' ? 2.4 : 3} />
      {children}
    </span>
  )
}

/** Kennzeichen eines Bons in der Liste (wie `ReceiptFlags` in der App, dazu Ausgeschlossenes und Summe). */
function BonFlags({ r }: { r: ReportReceipt }) {
  return (
    <span className="pr-flags">
      {r.dateEstimated && <Flag tone="uncertain">Datum geschätzt</Flag>}
      {r.dateUncertain && <Flag tone="uncertain">Datum?</Flag>}
      {r.duplicate && <Flag tone="hint">doppelt?</Flag>}
      {r.foreignCurrency && <Flag tone="hint">nicht in Euro</Flag>}
      {r.fullyExcluded && <Flag tone="excluded">ausgeschlossen</Flag>}
      {!r.fullyExcluded && r.excludedCents !== 0 && <Flag tone="excluded">{eur(r.excludedCents)} ausgeschlossen</Flag>}
      {r.sumMismatch && <Flag tone="hint">Summe weicht ab</Flag>}
    </span>
  )
}

/** Balken Bevorzugt (Tinte) | Nicht bevorzugt (Punktraster) als SVG – druckt ohne Hintergrundgrafiken. */
function HealthBarSvg({ preferred, notPreferred }: { preferred: number; notPreferred: number }) {
  const p = (preferred / (preferred + notPreferred)) * 100
  return (
    <svg className="pr-hbar" aria-hidden="true">
      <rect x="0" y="0" width={`${p}%`} height="100%" fill="#111111" />
      {p < 100 && <rect x={`${p}%`} y="0.75" width={`${100 - p}%`} height="10.5" fill="url(#pr-dots)" stroke="#3d3d3d" strokeWidth="1.5" />}
    </svg>
  )
}

function HealthKey({ dots }: { dots?: boolean }) {
  return (
    <svg className="pr-hkey" width="10" height="10" aria-hidden="true">
      {dots ? <rect x="0.75" y="0.75" width="8.5" height="8.5" fill="url(#pr-dots)" stroke="#3d3d3d" strokeWidth="1.5" /> : <rect width="10" height="10" fill="#111111" />}
    </svg>
  )
}

/** Vergleich mit dem Vormonat wie in der Übersicht (läuft der Monat noch, bis zum gleichen Tag). */
function previousFigure(s: StatsResponse): { label: string; value: string; sub: string } | null {
  const prev = s.previous
  if (!prev) return null
  const pm = Number(prev.from.slice(5, 7)) - 1
  const day = Number(prev.to.slice(8, 10))
  const label = prev.partial ? `ggü. 1.–${day}. ${MONTHS_SHORT[pm]}` : `ggü. ${MONTHS_LONG[pm]}`
  if (prev.totalCents <= 0) return { label, value: '–', sub: 'nichts erfasst' }
  if (prev.partial && day < 7) return { label, value: eur(prev.totalCents), sub: 'Vergleich ab dem 7.' }
  const d = (s.totalCents - prev.totalCents) / prev.totalCents
  return { label, value: `${d >= 0 ? '+' : '−'}${Math.abs(Math.round(d * 100))} %`, sub: eur(prev.totalCents) }
}

interface AreaGroup<T> {
  area: CategoryArea | null
  label: string
  cents: number
  cats: Array<{ look: CategoryLook; cents: number; rows: T[] }>
}

/** Kategorien nach Bereich (Lebensmittel, Weitere Ausgaben, ohne Kategorie), je Bereich größter Betrag zuerst. */
function byArea<T>(entries: Array<{ categoryId: number | null; cents: number; rows: T[] }>, cat: CategoryLookup): AreaGroup<T>[] {
  const groups: AreaGroup<T>[] = [
    { area: 'food', label: AREA_LABEL.food, cents: 0, cats: [] },
    { area: 'other', label: AREA_LABEL.other, cents: 0, cats: [] },
    { area: null, label: 'Ohne Kategorie', cents: 0, cats: [] },
  ]
  for (const e of entries) {
    if (e.cents === 0 && e.rows.length === 0) continue
    const look = cat(e.categoryId)
    const g = look.unclassified || look.area === 'excluded' ? groups[2]! : look.area === 'other' ? groups[1]! : groups[0]!
    g.cats.push({ look, cents: e.cents, rows: e.rows })
    g.cents += e.cents
  }
  for (const g of groups) g.cats.sort((a, b) => b.cents - a.cents || a.look.rank - b.look.rank)
  return groups.filter((g) => g.cats.length > 0)
}

function overviewBlocks(r: ReportResponse, cat: CategoryLookup): Block[] {
  const s = r.stats
  const running = r.today >= r.from && r.today <= r.to
  const blocks: Block[] = []

  blocks.push({
    kind: 'keep',
    id: 'kopf',
    gap: 0,
    body: (
      <header className="pr-head">
        <p className="pr-kicker">
          <span className="pr-label">Haushaltsbuch</span>
          <span className="pr-label">Übersicht des Monats</span>
        </p>
        <h1 className="pr-title">{monthTitle(r.month)}</h1>
        <p className="pr-sub">
          {dateLong(r.from)} – {dateLong(r.to)}
          {running && ` · Stand ${dateLong(r.today)}, der Monat läuft noch`}
        </p>
      </header>
    ),
  })

  const prev = previousFigure(s)
  blocks.push({
    kind: 'keep',
    id: 'zahlen',
    gap: GAP_SMALL,
    body: (
      <section className="pr-figures">
        <div className="pr-hero">
          <span className="pr-label">Ausgaben</span>
          <span className="pr-hero-num">
            {eurNum(s.totalCents)}
            <span className="pr-hero-eur">€</span>
          </span>
        </div>
        <dl className="pr-stats">
          <div>
            <dt>{s.receiptCount === 1 ? 'Bon' : 'Bons'}</dt>
            <dd>{s.receiptCount}</dd>
          </div>
          <div>
            <dt>Ø pro Bon</dt>
            <dd>{s.receiptCount ? eur(Math.round(s.totalCents / s.receiptCount)) : '–'}</dd>
          </div>
          <div>
            <dt>Artikel</dt>
            <dd>{s.itemCount}</dd>
          </div>
          {prev && (
            <div>
              <dt>{prev.label}</dt>
              <dd>{prev.value}</dd>
              <dd className="pr-stat-sub">{prev.sub}</dd>
            </div>
          )}
        </dl>
      </section>
    ),
  })

  const notCounted = r.receipts.filter((x) => x.duplicate || x.foreignCurrency)
  const excluded = s.excludedCount > 0 || s.excludedReceiptCount > 0
  blocks.push({
    kind: 'keep',
    id: 'hinweise',
    gap: GAP_SMALL,
    body: (
      <section>
        <dl className="pr-facts">
          <div>
            <dt>Durch Rabatte gespart</dt>
            <dd>{eur(s.savedCents)}</dd>
          </div>
          <div>
            <dt>Pfand</dt>
            <dd>
              {eur(s.depositPaidCents)} bezahlt, {eur(s.depositReturnedCents)} zurück
            </dd>
          </div>
          {excluded && (
            <div>
              <dt>
                <Icon name="excluded" size={10} strokeWidth={2.4} />
                Ausgeschlossen, nicht im Haushaltsbuch
              </dt>
              <dd>
                {eur(s.excludedCents)}{' '}
                <span>
                  (
                  {[plural(s.excludedCount, 'Position', 'Positionen'), s.excludedReceiptCount > 0 && plural(s.excludedReceiptCount, 'ganzer Bon', 'ganze Bons')]
                    .filter(Boolean)
                    .join(', ')}
                  )
                </span>
              </dd>
            </div>
          )}
          {notCounted.length > 0 && (
            <div>
              <dt>
                <Icon name="bang" size={10} strokeWidth={3} />
                Zählt nicht mit (doppelt? oder nicht in Euro)
              </dt>
              <dd>{plural(notCounted.length, 'Bon', 'Bons')}</dd>
            </div>
          )}
        </dl>
        <p className="pr-note">
          Pfand zählt nicht als Ausgabe, Rabatte zählen beim Artikel.
          {excluded && ' Ausgeschlossenes steht in keiner Summe.'}
        </p>
      </section>
    ),
  })

  // Kategorien als Tabelle mit Betrag, Anteil und Balken, getrennt nach Bereich
  const groups = byArea(
    s.byCategory.map((c) => ({ ...c, rows: [] as never[] })),
    cat,
  )
  if (groups.length > 0) {
    const max = Math.max(1, ...s.byCategory.map((c) => c.cents))
    const rows: Row[] = []
    for (const g of groups) {
      const head = rows.length
      rows.push({
        key: `bereich-${g.label}`,
        glue: true,
        group: head,
        render: (continued) => (
          <tr className="pr-area">
            <td colSpan={2}>
              {g.label}
              {continued && <span className="pr-muted"> · Fortsetzung</span>}
            </td>
            <td className="pr-r">{eur(g.cents)}</td>
            <td className="pr-r">{share(g.cents, s.totalCents)}</td>
          </tr>
        ),
      })
      for (const c of g.cats) {
        rows.push({
          key: `kat-${c.look.id ?? 'none'}`,
          group: head,
          render: () => (
            <tr>
              <td>
                <CatName look={c.look} />
              </td>
              <td>
                {c.cents > 0 && !c.look.unclassified && <span className="cat pr-bar" style={{ ...c.look.style, width: `${(c.cents / max) * 100}%` }} />}
              </td>
              <td className="pr-r">{eurSigned(c.cents)}</td>
              <td className="pr-r">{share(c.cents, s.totalCents)}</td>
            </tr>
          ),
        })
      }
    }
    blocks.push({
      kind: 'table',
      id: 'kategorien',
      gap: GAP_SECTION,
      title: 'Kategorien',
      hint: plural(s.byCategory.length, 'Kategorie', 'Kategorien'),
      cols: ['58mm', '', '24mm', '13mm'],
      head: (
        <tr>
          <th>Kategorie</th>
          <th>
            <span className="visually-hidden">Balken</span>
          </th>
          <th className="pr-r">Betrag</th>
          <th className="pr-r">Anteil</th>
        </tr>
      ),
      rows,
      foot: (
        <tr>
          <td colSpan={2}>Ausgaben gesamt</td>
          <td className="pr-r">{eur(s.totalCents)}</td>
          <td className="pr-r">100 %</td>
        </tr>
      ),
    })
  }

  // Gesundheit und die letzten sechs Monate nebeneinander. Passt die Übersicht so nicht auf eine Seite,
  // nimmt `Sheets` die schlanke Fassung nur mit der Gesundheit.
  const h = s.health
  const pct = healthPercents(h.preferredCents, h.notPreferredCents)
  const monthsMax = Math.max(1, ...s.months.map((m) => m.totalCents))
  const health = (
    <section>
      <BlockTitle title="Gesundheit" hint={pct ? 'Anteil am Eingestuften' : undefined} />
      {pct ? (
        <>
          <div className="pr-health-row">
            <HealthBarSvg preferred={h.preferredCents} notPreferred={h.notPreferredCents} />
            <div className="pr-health-figs">
              <span>
                <HealthKey />
                <b>{pct.preferred} %</b>
                {HEALTH_LABEL.preferred}
              </span>
              <span>
                <HealthKey dots />
                <b>{pct.notPreferred} %</b>
                {HEALTH_LABEL.not_preferred}
              </span>
            </div>
          </div>
          <p className="pr-note">
            {eur(h.preferredCents)} bevorzugt, {eur(h.notPreferredCents)} nicht bevorzugt.
            {h.ignoredCents !== 0 && ` Ignoriert (${eur(h.ignoredCents)}) zählt hier nicht mit.`}
            {h.uncertainCents + h.openCents !== 0 && ` Noch offen: ${eur(h.uncertainCents + h.openCents)}.`}
          </p>
        </>
      ) : (
        <p className="pr-note">Noch nichts eingestuft.</p>
      )}
    </section>
  )
  blocks.push({
    kind: 'keep',
    id: 'gesundheit-monate',
    gap: GAP_SECTION,
    variant: 'full',
    body: (
      <div className="pr-cols">
        {health}
        <section>
          <BlockTitle title="Letzte 6 Monate" hint="Ausgaben" />
          <div className="pr-months">
            {s.months.map((m) => (
              <div key={m.month} className={'pr-mcol' + (m.month === r.month ? ' pr-mcol-this' : '')}>
                <span className="pr-mval">{m.totalCents ? `${Math.round(m.totalCents / 100).toLocaleString('de-DE')} €` : '–'}</span>
                <span className="pr-mbar" style={{ borderTopWidth: m.totalCents > 0 ? Math.max(2, Math.round((m.totalCents / monthsMax) * 38)) : 0 }} />
              </div>
            ))}
          </div>
          <div className="pr-mlabels">
            {s.months.map((m) => (
              <span key={m.month} className={m.month === r.month ? 'pr-this' : undefined}>
                {MONTHS_SHORT[Number(m.month.slice(5, 7)) - 1]}
              </span>
            ))}
          </div>
        </section>
      </div>
    ),
  })
  blocks.push({ kind: 'keep', id: 'gesundheit', gap: GAP_SECTION, variant: 'lean', body: health })

  // Häufigste Produkte und größte Posten nebeneinander
  const biggest = r.items
    .filter((i) => i.kind === 'item')
    .sort((a, b) => b.paidCents - a.paidCents || a.date.localeCompare(b.date))
    .slice(0, LIST_ROWS)
  const top = s.topProducts.slice(0, LIST_ROWS)
  if (top.length > 0 || biggest.length > 0) {
    blocks.push({
      kind: 'keep',
      id: 'produkte',
      gap: GAP_SECTION,
      body: (
        <div className="pr-cols">
          <section>
            <BlockTitle title="Häufigste Produkte" />
            <table className="pr-table">
              <colgroup>
                <col />
                <col style={{ width: '11mm' }} />
                <col style={{ width: '18mm' }} />
              </colgroup>
              <thead>
                <tr>
                  <th>Produkt</th>
                  <th className="pr-r">Käufe</th>
                  <th className="pr-r">Summe</th>
                </tr>
              </thead>
              <tbody>
                {top.map((p) => (
                  <tr key={p.key}>
                    <td className="pr-cut">
                      <Swatch look={cat(p.categoryId)} /> {p.name}
                    </td>
                    <td className="pr-r">{p.count}×</td>
                    <td className="pr-r">{eur(p.cents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section>
            <BlockTitle title="Größte Posten" />
            <table className="pr-table">
              <colgroup>
                <col style={{ width: '12mm' }} />
                <col />
                <col style={{ width: '18mm' }} />
              </colgroup>
              <thead>
                <tr>
                  <th>Datum</th>
                  <th>Position</th>
                  <th className="pr-r">Betrag</th>
                </tr>
              </thead>
              <tbody>
                {biggest.map((i) => (
                  <tr key={i.id}>
                    <td>{dateShort(i.date)}</td>
                    <td className="pr-cut">
                      <Swatch look={cat(i.categoryId)} /> {i.name}
                    </td>
                    <td className="pr-r">{eur(i.paidCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      ),
    })
  }
  return blocks
}

function receiptBlock(r: ReportResponse, newPage: boolean): Block {
  const counted = r.receipts.filter((x) => x.counted)
  const book = counted.reduce((n, x) => n + x.bookCents, 0)
  const deposit = counted.reduce((n, x) => n + x.depositCents, 0)
  const all = r.receipts.length
  const title = `Bons im ${MONTHS_LONG[Number(r.month.slice(5, 7)) - 1]}`
  if (all === 0) {
    return {
      kind: 'keep',
      id: 'bons',
      gap: GAP_SECTION,
      body: (
        <section>
          <BlockTitle title={title} />
          <p className="pr-empty">Keine Bons in diesem Monat.</p>
        </section>
      ),
    }
  }
  return {
    kind: 'table',
    id: 'bons',
    gap: GAP_SECTION,
    newPage,
    title,
    hint: counted.length === all ? `${plural(all, 'Bon', 'Bons')} · ${eur(book)}` : `${plural(all, 'Bon', 'Bons')}, davon ${counted.length} im Haushaltsbuch · ${eur(book)}`,
    cols: ['16mm', '', '9mm', '56mm', '20mm', '15mm', '22mm'],
    head: (
      <tr>
        <th>Datum</th>
        <th>Händler</th>
        <th className="pr-r">Pos.</th>
        <th>Hinweise</th>
        <th className="pr-r">Bon</th>
        <th className="pr-r">Pfand</th>
        <th className="pr-r">Haushaltsbuch</th>
      </tr>
    ),
    rows: r.receipts.map((x) => {
      const money = moneyIn(x.foreignCurrency)
      return {
        key: `bon-${x.id}`,
        render: () => (
          <tr className={x.counted ? undefined : 'pr-off'}>
            <td className="pr-cut">{dayLabel(x.date)}</td>
            <td className="pr-cut">{x.merchant ?? 'Unbekannter Händler'}</td>
            <td className="pr-r">{x.itemCount}</td>
            <td>
              <BonFlags r={x} />
            </td>
            <td className="pr-r">{money.amount(x.totalCents)}</td>
            <td className="pr-r">{x.depositCents !== 0 ? eurSigned(x.depositCents) : ''}</td>
            <td className="pr-r pr-book pr-strong">{x.counted ? eur(x.bookCents) : 'zählt nicht'}</td>
          </tr>
        ),
      }
    }),
    foot: (
      <tr>
        <td colSpan={5}>Ausgaben gesamt · {plural(counted.length, 'Bon', 'Bons')}</td>
        <td className="pr-r">{deposit !== 0 ? eurSigned(deposit) : ''}</td>
        <td className="pr-r">{eur(book)}</td>
      </tr>
    ),
    note: (
      <p className="pr-note">
        Bon: Summe auf dem Bon, mit Pfand. Haushaltsbuch: Artikel nach Rabatten, ohne Pfand und ohne Ausgeschlossenes. Pfand: bezahlt minus Leergut.
        Bons mit „doppelt?“, „nicht in Euro“ oder „ausgeschlossen“ zählen nicht.
      </p>
    ),
  }
}

function buildBlocks(r: ReportResponse, cat: CategoryLookup, parts: Parts): Block[] {
  const blocks: Block[] = []
  if (parts.overview) blocks.push(...overviewBlocks(r, cat).map((b) => ({ ...b, overview: true })))
  if (parts.receipts) blocks.push(receiptBlock(r, blocks.length > 0))
  return blocks
}

// ---- Darstellen ---------------------------------------------------------------------------------

interface Piece {
  start: number
  end: number
  continued: boolean
  repeatGroup: number | null
  foot: boolean
}

const WHOLE = (b: Block): Piece => ({ start: 0, end: b.kind === 'table' ? b.rows.length : 0, continued: false, repeatGroup: null, foot: true })

function BlockView({ b, piece }: { b: Block; piece: Piece }) {
  if (b.kind === 'keep') return <>{b.body}</>
  return (
    <section>
      <BlockTitle title={b.title} hint={piece.continued ? 'Fortsetzung' : b.hint} />
      <table className="pr-table">
        <colgroup>
          {b.cols.map((w, k) => (
            <col key={k} style={w ? { width: w } : undefined} />
          ))}
        </colgroup>
        <thead>{b.head}</thead>
        <tbody>
          {piece.repeatGroup !== null && b.rows[piece.repeatGroup]!.render(true)}
          {b.rows.slice(piece.start, piece.end).map((row) => (
            <Keyed key={row.key}>{row.render()}</Keyed>
          ))}
        </tbody>
        {piece.foot && b.foot && <tfoot>{b.foot}</tfoot>}
      </table>
      {piece.foot && b.note}
    </section>
  )
}

/** Höhen aus dem Messplatz: unteilbare Blöcke ganz, Tabellen als Kopf, Zeilen und Fuß. */
function measure(root: HTMLElement, blocks: Block[]): FlowBlock[] {
  return blocks.map((b): FlowBlock => {
    const el = root.querySelector<HTMLElement>(`[data-block="${b.id}"]`)!
    const box = el.getBoundingClientRect()
    if (b.kind === 'keep') return { id: b.id, gap: b.gap, head: box.height, newPage: b.newPage }
    const thead = el.querySelector('thead')!.getBoundingClientRect()
    const tbody = el.querySelector('tbody')!
    const body = tbody.getBoundingClientRect()
    const trs = [...tbody.children].map((tr) => tr.getBoundingClientRect().top)
    return {
      id: b.id,
      gap: b.gap,
      newPage: b.newPage,
      minRows: b.minRows,
      head: thead.bottom - box.top,
      rows: trs.map((top, k) => (trs[k + 1] ?? body.bottom) - top),
      foot: box.bottom - body.bottom,
      glue: b.rows.map((row) => row.glue === true),
      group: b.rows.map((row) => row.group ?? -1),
    }
  })
}

/** Etwas Luft gegen Rundungen beim Drucken (px) */
const SLACK = 3
/** A4-Breite in px (210 mm bei 96 dpi) für die Verkleinerung der Vorschau */
const PAPER_PX = (210 / 25.4) * 96

function Sheets({ report, cat, parts, onPages }: { report: ReportResponse; cat: CategoryLookup; parts: Parts; onPages: (n: number | null) => void }) {
  const blocks = useMemo(() => buildBlocks(report, cat, parts), [report, cat, parts])
  const byId = useMemo(() => new Map(blocks.map((b) => [b.id, b])), [blocks])
  const measureRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const pagesRef = useRef<HTMLDivElement>(null)
  const [layout, setLayout] = useState<{ blocks: Block[]; pages: Fragment[][] } | null>(null)
  const [scale, setScale] = useState(1)
  const [created] = useState(() => new Date())

  const run = useCallback(() => {
    const root = measureRef.current
    const body = bodyRef.current
    if (!root || !body) return
    const flow = measure(root, blocks)
    const height = body.getBoundingClientRect().height - SLACK
    const layoutWithout = (drop: 'full' | 'lean') => paginate(flow.filter((_, k) => blocks[k]!.variant !== drop), height)
    const overviewIds = new Set(blocks.filter((b) => b.overview).map((b) => b.id))
    let pages = layoutWithout('lean')
    // Übersicht länger als eine Seite: ohne „Letzte 6 Monate“
    if (pages.slice(1).some((page) => page.some((f) => overviewIds.has(f.id)))) pages = layoutWithout('full')
    setLayout({ blocks, pages })
  }, [blocks])

  useLayoutEffect(run, [run])
  useEffect(() => {
    // Erst mit geladener Helix Mono stimmen die Höhen: dann noch einmal messen.
    let alive = true
    const fonts = document.fonts
    fonts?.ready.then(() => alive && run())
    fonts?.addEventListener?.('loadingdone', run)
    return () => {
      alive = false
      fonts?.removeEventListener?.('loadingdone', run)
    }
  }, [run])

  useEffect(() => {
    const el = pagesRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width ?? PAPER_PX
      setScale(Math.min(1, width / PAPER_PX))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const pages = layout?.blocks === blocks ? layout.pages : null
  useEffect(() => onPages(pages ? pages.length : null), [pages, onPages])

  const title = monthTitle(report.month)
  const createdText = `${dateLong(localIso(created))}, ${pad2(created.getHours())}:${pad2(created.getMinutes())} Uhr`
  return (
    <>
      <div className="druck-pages" ref={pagesRef}>
        {/* Punktraster „Nicht bevorzugt“ für alle SVGs der Blätter (sichtbar eingebunden, sonst zeichnet der Druck es nicht) */}
        <svg className="pr-defs" width="0" height="0" aria-hidden="true">
          <defs>
            <pattern id="pr-dots" width="4" height="4" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="1.05" fill="#111111" />
            </pattern>
          </defs>
        </svg>
        {pages?.map((page, p) => (
          <div key={p} className="sheet-frame" style={{ zoom: scale }}>
            <article className="sheet" aria-label={`Seite ${p + 1} von ${pages.length}`}>
              <div className="sheet-body">
                {page.map((f) => {
                  const b = byId.get(f.id)!
                  return (
                    <div key={`${f.id}-${f.start}`} className="pr-flow" style={{ marginTop: f.first ? 0 : b.gap }}>
                      <BlockView b={b} piece={f} />
                    </div>
                  )
                })}
              </div>
              <footer className="sheet-foot">
                <span>
                  Haushaltsbuch · {title} · <b>Seite {p + 1} von {pages.length}</b>
                </span>
                <span>erstellt am {createdText}</span>
              </footer>
            </article>
          </div>
        ))}
      </div>
      <div className="druck-measure" aria-hidden="true">
        <div className="sheet">
          <div className="sheet-body" ref={bodyRef} />
          <footer className="sheet-foot" />
        </div>
        <div className="sheet sheet-measure" ref={measureRef}>
          {blocks.map((b) => (
            <div key={b.id} className="pr-flow" data-block={b.id}>
              <BlockView b={b} piece={WHOLE(b)} />
            </div>
          ))}
        </div>
      </div>
    </>
  )
}

function localIso(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

// ---- Seite --------------------------------------------------------------------------------------------

export default function PrintPage() {
  const [params, setParams] = useSearchParams()
  const asked = params.get('monat')
  const month = asked && MONTH.test(asked) ? asked : monthKey(new Date())
  const [parts, setPartsState] = useState<Parts>(readParts)
  const [pageCount, setPageCount] = useState<number | null>(null)
  const catsLoad = useLoad(() => api.categories(), [])
  const report = useLoad(() => api.report(month), [month])
  const cat = useMemo(() => categoryLookup(catsLoad.data), [catsLoad.data])

  // Monat immer in der Adresse (Lesezeichen, Neuladen); Ändern ersetzt den Verlaufseintrag.
  const setMonth = useCallback((m: string) => setParams({ monat: m }, { replace: true }), [setParams])
  useEffect(() => {
    if (asked !== month) setMonth(month)
  }, [asked, month, setMonth])

  // Druck-Regeln nur auf dieser Seite (druck.css); der Dateiname beim Speichern als PDF kommt aus dem Titel.
  useEffect(() => {
    const html = document.documentElement
    const before = document.title
    html.classList.add('is-druck')
    document.title = `Haushaltsbuch ${month}`
    return () => {
      html.classList.remove('is-druck')
      document.title = before
    }
  }, [month])

  const setParts = (next: Parts) => {
    if (!next.overview && !next.receipts) return
    setPartsState(next)
    saveParts(next)
  }
  const toggle = (key: keyof Parts) => setParts({ ...parts, [key]: !parts[key] })

  // Zurück zur Übersicht mit dem Zeitraum, aus dem man kam (gemerkt für diesen Tab), nicht nur dem gedruckten Monat:
  // „Letzte 12 Monate“ → Drucken → Übersicht bleibt bei den letzten 12 Monaten.
  const backSearch = '?' + rangeSearch(rememberedRange())
  const data = report.data?.month === month ? report.data : undefined
  const ready = data !== undefined && catsLoad.data !== undefined

  return (
    <div className="druck">
      <header className="druck-bar">
        <div className="druck-bar-inner">
          <Link to={'/auswertung' + backSearch} className="btn btn-small btn-quiet druck-back">
            <Icon name="back" size={18} strokeWidth={2.4} />
            Übersicht
          </Link>
          <div className="druck-month">
            <button type="button" className="btn btn-icon" aria-label="Vorheriger Monat" onClick={() => setMonth(shiftMonth(month, -1))}>
              <Icon name="chevLeft" size={18} strokeWidth={2.4} />
            </button>
            <Select aria-label="Monat" value={month} onChange={(e) => setMonth(e.target.value)}>
              {monthOptions(month).map((k) => (
                <option key={k} value={k}>
                  {monthTitle(k)}
                </option>
              ))}
            </Select>
            <button type="button" className="btn btn-icon" aria-label="Nächster Monat" onClick={() => setMonth(shiftMonth(month, 1))}>
              <Icon name="chevRight" size={18} strokeWidth={2.4} />
            </button>
          </div>
          <div className="druck-parts" role="group" aria-label="Inhalt">
            <span className="label">Inhalt</span>
            <FilterChip pressed={parts.overview} onClick={() => toggle('overview')}>
              Übersicht
            </FilterChip>
            <FilterChip pressed={parts.receipts} onClick={() => toggle('receipts')}>
              Bons
            </FilterChip>
          </div>
          <span className="druck-count">{pageCount !== null && `${plural(pageCount, 'Seite', 'Seiten')} A4`}</span>
          <button type="button" className="btn btn-primary" disabled={!ready || pageCount === null} onClick={() => window.print()}>
            <Icon name="print" size={19} strokeWidth={2.2} />
            Drucken
          </button>
          <p className="druck-hint">Seitenzahlen stehen auf jedem Blatt. Im Druckdialog A4 wählen und, falls angeboten, die Kopf- und Fußzeilen des Browsers ausschalten.</p>
        </div>
      </header>
      {(report.error || catsLoad.error) && (
        <div className="druck-status">
          <ErrorBox onRetry={report.reload}>{report.error ?? catsLoad.error}</ErrorBox>
        </div>
      )}
      {!ready ? (
        !report.error && (
          <div className="druck-status">
            <Loading />
          </div>
        )
      ) : (
        <Sheets report={data} cat={cat} parts={parts} onPages={setPageCount} />
      )}
    </div>
  )
}
