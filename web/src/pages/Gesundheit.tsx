// Seite „Gesundheit“ (PLAN.md Abschnitt 15) im Stil Richtung C: Held mit dem Anteil „Bevorzugt“, darunter
// die eine Aufgabe (unsichere Einstufungen prüfen), die Aufteilung in Bevorzugt / Nicht bevorzugt /
// Ignoriert / offen, der Verlauf, je Kategorie und „am meisten nicht bevorzugt“. Wie eingestuft wird,
// steht hinter dem „i“. Gerechnet auf dem Server mit der zentralen Zählregel (`GET /health`, dieselben
// Beträge wie Übersicht und Positionen). Ohne Farbe: Bunt sind nur die Kategorien.
import { useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router'
import type { Health, HealthCategory, HealthMonth, HealthProduct, HealthResponse } from '../../../shared/types.ts'
import { api, errorText, useLoad } from '../api.ts'
import { MONTHS_LONG, MONTHS_SHORT, categoryLookup, eur, plural, type CategoryLookup } from '../format.ts'
import {
  HEALTH_LABEL,
  HEALTH_OPEN_LABEL,
  HEALTH_UNCERTAIN_LABEL,
  HealthBar,
  HealthFillCard,
  HealthSelect,
  HealthSwatch,
  REVIEW_HEALTH_LINK,
  healthFill,
  healthPercents,
} from '../health-ui.tsx'
import { HealthTrendSection } from '../health-trend.tsx'
import { capitalize, periodPhrase, periodTitle, usePeriod, type Period } from '../period.ts'
import { positionsLink } from '../uebersicht-ui.tsx'
import { Disclosure, Dot, ErrorBox, Hero, Icon, Loading, MoreButton, SectionHead, SignalAction, useLayout } from '../ui.tsx'
import '../styles/uebersicht.css'

const GESUND: Record<Health, string> = { preferred: 'bevorzugt', not_preferred: 'nicht', ignored: 'ignoriert' }

/** Anteil „nicht bevorzugt“ in ganzen Prozent; null ohne Eingestuftes. */
function notPreferredPct(preferredCents: number, notPreferredCents: number): number | null {
  return healthPercents(preferredCents, notPreferredCents)?.notPreferred ?? null
}

function monthLabel(key: string, long = false): string {
  const m = Number(key.slice(5, 7)) - 1
  return long ? `${MONTHS_LONG[m]} ${key.slice(0, 4)}` : (MONTHS_SHORT[m] ?? key)
}

export default function HealthPage() {
  // Zeitraum aus der Adresse, geändert im Kopf (nav.tsx)
  const { from, to, period, setPeriod } = usePeriod()
  const catsLoad = useLoad(() => api.categories(), [])
  const load = useLoad(() => api.health(from, to), [from, to])
  // Nach dem Nachtragen laden Seite und Verlauf neu
  const [filled, setFilled] = useState(0)
  const h = load.data && load.data.from === from && load.data.to === to ? load.data : null
  const cat = categoryLookup(catsLoad.data)
  const pct = h ? healthPercents(h.totals.preferredCents, h.totals.notPreferredCents) : null
  const onFilled = () => {
    load.reload()
    setFilled((n) => n + 1)
  }

  return (
    <div className="view view-wide ov-page ov-ges">
      <h1 className="visually-hidden">Gesundheit {periodTitle(period)}</h1>
      <div className="ov-top">
        <Hero
          className="ov-hero"
          ariaLabel={`Gesundheit ${periodTitle(period)}`}
          top={<span className="hero-label">Gesundheit {periodPhrase(period)}</span>}
          info={{ title: 'So wird eingestuft', content: <HowRated /> }}
        >
          {!h ? (
            !load.error && (
              <p className="hero-sent" role="status">
                Lädt …
              </p>
            )
          ) : pct ? (
            <HeroFigures h={h} pct={pct} period={period} />
          ) : (
            <>
              <p className="ov-hero-title">{capitalize(periodPhrase(period))} noch nichts eingestuft</p>
              <p className="hero-sent">
                Neue Bons stuft das Modell beim Einordnen gleich mit ein: Bevorzugt, Nicht bevorzugt oder Ignoriert. Für Bons von vorher gibt es das
                Nachtragen.
              </p>
            </>
          )}
        </Hero>
        {h && (
          <div className="ov-side">
            {h.totals.uncertainCount > 0 && (
              <SignalAction
                to={REVIEW_HEALTH_LINK}
                count={h.totals.uncertainCount}
                title="Einstufung prüfen"
                sub={`KI unsicher · ${eur(h.totals.uncertainCents)} zählen bis dahin nicht in den Prozenten`}
              />
            )}
            <Breakdown h={h} pct={pct} cat={cat} />
          </div>
        )}
      </div>

      <ErrorBox onRetry={load.reload}>{load.error ?? catsLoad.error}</ErrorBox>
      {!h && !load.error && <Loading />}

      {h && (
        <div className="ov-cols">
          {pct && (
            <div className="ov-col">
              <HealthTrendSection from={from} to={to} reloadKey={filled} />
              <MonthColumns
                months={h.months}
                selected={period.mode === 'month' ? from.slice(0, 7) : null}
                onPick={(m) => setPeriod({ mode: 'month', year: Number(m.slice(0, 4)), month: Number(m.slice(5, 7)) - 1 })}
              />
              <TopNotPreferred products={h.notPreferred} cat={cat} from={from} to={to} onChanged={load.reload} />
            </div>
          )}
          <div className="ov-col">
            {pct && <ByCategory rows={h.byCategory} totals={h.totals} cat={cat} from={from} to={to} />}
            {/* Nachtragen: zeigt sich selbst nur, wenn etwas fehlt oder ein Auftrag läuft bzw. eben fertig ist */}
            <div className="sec ov-fill">
              <HealthFillCard missing={h.missing} onFilled={onFilled} />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/** Große Zahl im Helden: Anteil „Bevorzugt“, darunter Satz und Balken. */
function HeroFigures({ h, pct, period }: { h: HealthResponse; pct: { preferred: number; notPreferred: number }; period: Period }) {
  const t = h.totals
  const base = t.preferredCents + t.notPreferredCents
  // Im Monatsmodus der Vormonat zum Vergleich (aus dem Verlauf)
  let prevNote: ReactNode = null
  if (period.mode === 'month') {
    const i = h.months.findIndex((m) => m.month === h.from.slice(0, 7))
    const prev = i > 0 ? h.months[i - 1] : undefined
    const p = prev ? healthPercents(prev.preferredCents, prev.notPreferredCents) : null
    if (prev && p) prevNote = ` · ${MONTHS_LONG[Number(prev.month.slice(5, 7)) - 1]} ${p.preferred} %`
  }
  return (
    <>
      <p className="hero-big" style={{ '--n': String(pct.preferred).length + 1 } as CSSProperties} aria-live="polite">
        <span className="amount">
          {pct.preferred}
          <small> %</small>
        </span>
      </p>
      <p className="hero-sent">
        <b>bevorzugt</b> von {eur(base)} eingestuften Ausgaben{prevNote}
      </p>
      <div className="ov-hbar">
        <HealthBar preferred={t.preferredCents} notPreferred={t.notPreferredCents} size="sm" />
        <span className="ov-hbar-keys" aria-hidden="true">
          <span>
            <HealthSwatch health="preferred" size={11} /> {HEALTH_LABEL.preferred} {pct.preferred} %
          </span>
          <span>
            <HealthSwatch health="not_preferred" size={11} /> {HEALTH_LABEL.not_preferred} {pct.notPreferred} %
          </span>
        </span>
      </div>
    </>
  )
}

/**
 * Aufteilung als Liste: Bevorzugt, Nicht bevorzugt (mit Prozent), Ignoriert (mit Kategorien), offen und
 * noch nicht eingestuft – jede Zeile führt zu ihren Positionen.
 */
function Breakdown({ h, pct, cat }: { h: HealthResponse; pct: { preferred: number; notPreferred: number } | null; cat: CategoryLookup }) {
  const t = h.totals
  const ignoredCats = h.byCategory.filter((c) => c.ignoredCents > 0).sort((a, b) => b.ignoredCents - a.ignoredCents)
  const row = (key: string, swatch: ReactNode, name: string, sub: ReactNode, cents: number, percent: number | null, to: string) => (
    <li key={key}>
      <Link to={to} className="ov-hrow">
        {swatch}
        <span className="ov-hrow-name">
          {name}
          <small>{sub}</small>
        </span>
        <span className="ov-hrow-amt">
          {percent !== null && <b>{percent} %</b>}
          {eur(cents)}
        </span>
        <Icon name="chevRight" size={18} />
      </Link>
    </li>
  )
  const rows: ReactNode[] = []
  if (t.preferredCount > 0 || pct)
    rows.push(
      row('p', <HealthSwatch health="preferred" size={14} />, HEALTH_LABEL.preferred, plural(t.preferredCount, 'Position', 'Positionen'), t.preferredCents, pct?.preferred ?? null, positionsLink(h.from, h.to, { gesund: GESUND.preferred })),
    )
  if (t.notPreferredCount > 0 || pct)
    rows.push(
      row('n', <HealthSwatch health="not_preferred" size={14} />, HEALTH_LABEL.not_preferred, plural(t.notPreferredCount, 'Position', 'Positionen'), t.notPreferredCents, pct?.notPreferred ?? null, positionsLink(h.from, h.to, { gesund: GESUND.not_preferred })),
    )
  if (t.ignoredCount > 0)
    rows.push(
      row(
        'i',
        <HealthSwatch health="ignored" size={14} />,
        HEALTH_LABEL.ignored,
        <>
          {plural(t.ignoredCount, 'Position', 'Positionen')} · nicht in den Prozenten
          {ignoredCats.length > 0 && (
            <span className="ov-hrow-cats">
              {ignoredCats.map((c) => (
                <span key={c.categoryId ?? 'none'}>
                  <Dot look={cat(c.categoryId)} />
                  {cat(c.categoryId).name} {eur(c.ignoredCents)}
                </span>
              ))}
            </span>
          )}
        </>,
        t.ignoredCents,
        null,
        positionsLink(h.from, h.to, { gesund: GESUND.ignored }),
      ),
    )
  if (t.uncertainCount > 0)
    rows.push(
      row(
        'u',
        <HealthSwatch health="uncertain" size={14} />,
        `${HEALTH_UNCERTAIN_LABEL} (${t.uncertainCount})`,
        'KI unsicher · nicht in den Prozenten',
        t.uncertainCents,
        null,
        REVIEW_HEALTH_LINK,
      ),
    )
  if (t.openCount > 0)
    rows.push(
      row(
        'o',
        <HealthSwatch health={null} size={14} />,
        HEALTH_OPEN_LABEL,
        `${plural(t.openCount, 'Position', 'Positionen')} · nicht in den Prozenten`,
        t.openCents,
        null,
        positionsLink(h.from, h.to, { gesund: 'offen' }),
      ),
    )
  if (rows.length === 0) return null
  return (
    <ul className="list ov-hlist" aria-label="Aufteilung">
      {rows}
    </ul>
  )
}

const STACK_H = 120

/** Letzte sechs Monate als 100-%-Säulen; oben der Anteil „nicht bevorzugt“. Antippen wählt den Monat. */
function MonthColumns({ months, selected, onPick }: { months: HealthMonth[]; selected: string | null; onPick: (month: string) => void }) {
  if (!months.some((m) => m.preferredCents + m.notPreferredCents > 0)) return null
  return (
    <div className="acc ov-acc">
      <Disclosure title="Je Monat" sub="letzte 6 Monate">
        <p className="ov-acc-note">Zahl oben: Anteil nicht bevorzugt. Antippen wählt den Monat.</p>
        <div className="ov-hcols">
          {months.map((m) => {
            const base = m.preferredCents + m.notPreferredCents
            const p = notPreferredPct(m.preferredCents, m.notPreferredCents)
            const isSel = m.month === selected
            const notH = base > 0 ? Math.round((m.notPreferredCents / base) * STACK_H) : 0
            return (
              <div key={m.month} className={'ov-hcol' + (isSel ? ' is-sel' : '')}>
                <button
                  type="button"
                  className="ov-hcolbtn"
                  aria-pressed={isSel}
                  aria-label={`${monthLabel(m.month, true)}: ${p === null ? 'nichts eingestuft' : `${p} Prozent nicht bevorzugt`}. Monat auswählen`}
                  title={base > 0 ? `${monthLabel(m.month, true)}: bevorzugt ${eur(m.preferredCents)}, nicht bevorzugt ${eur(m.notPreferredCents)}` : undefined}
                  onClick={() => onPick(m.month)}
                >
                  <span className="ov-hcolval">{p === null ? '–' : `${p} %`}</span>
                  <span className={'ov-hstack' + (base === 0 ? ' is-empty' : '')} style={{ '--h': `${STACK_H}px` } as CSSProperties}>
                    {base > 0 && (
                      <>
                        {m.notPreferredCents > 0 && <span className={healthFill('not_preferred')} style={{ height: Math.max(3, notH) }} />}
                        {m.preferredCents > 0 && <span className={healthFill('preferred')} style={{ flex: 1 }} />}
                      </>
                    )}
                  </span>
                </button>
                <span className="ov-hcollabel">{monthLabel(m.month)}</span>
              </div>
            )
          })}
        </div>
      </Disclosure>
    </div>
  )
}

/** Wo steckt „Nicht bevorzugt“? Je Kategorie die Aufteilung und der Anteil. */
function ByCategory({
  rows,
  totals,
  cat,
  from,
  to,
}: {
  rows: HealthCategory[]
  totals: HealthResponse['totals']
  cat: CategoryLookup
  from: string
  to: string
}) {
  const [all, setAll] = useState(false)
  const rated = rows.filter((r) => r.preferredCents + r.notPreferredCents > 0)
  if (rated.length === 0) return null
  const top = rated
    .filter((r) => r.notPreferredCents > 0)
    .sort((a, b) => b.notPreferredCents - a.notPreferredCents)
    .slice(0, 3)
  const LIMIT = 6
  const shown = all ? rated : rated.slice(0, LIMIT)
  return (
    <section className="sec" aria-labelledby="ov-hcat-h">
      <SectionHead id="ov-hcat-h" title="Nach Kategorie" count={rated.length} />
      {top.length > 0 && (
        <p className="ov-insight">
          Nicht bevorzugt ({eur(totals.notPreferredCents)}) steckt vor allem in{' '}
          {top.map((r, i) => (
            <span key={r.categoryId ?? 'none'}>
              {i > 0 && (i === top.length - 1 ? ' und ' : ', ')}
              <b>{cat(r.categoryId).name}</b> {eur(r.notPreferredCents)}
            </span>
          ))}
          .
        </p>
      )}
      <ul className="list ov-catlist">
        {shown.map((r) => {
          const look = cat(r.categoryId)
          const p = notPreferredPct(r.preferredCents, r.notPreferredCents)
          return (
            <li key={r.categoryId ?? 'none'}>
              <Link
                to={positionsLink(from, to, { kat: r.categoryId === null ? 'ohne' : String(r.categoryId) })}
                className="ov-catrow"
                aria-label={`${look.name}: ${eur(r.preferredCents + r.notPreferredCents)} eingestuft, ${p ?? 0} Prozent nicht bevorzugt`}
              >
                <Dot look={look} />
                <span className="ov-catrow-name">{look.name}</span>
                <span className="ov-catrow-amt">{eur(r.preferredCents + r.notPreferredCents)}</span>
                <HealthBar preferred={r.preferredCents} notPreferred={r.notPreferredCents} size="sm" />
                <span className="ov-catrow-pct">
                  {p ? (
                    <>
                      <HealthSwatch health="not_preferred" size={10} />
                      {p} % nicht bevorzugt
                    </>
                  ) : (
                    'alles bevorzugt'
                  )}
                </span>
              </Link>
            </li>
          )
        })}
      </ul>
      {rated.length > LIMIT && (
        <MoreButton expanded={all} onClick={() => setAll((a) => !a)}>
          {all ? 'Weniger zeigen' : `Alle ${rated.length} Kategorien`}
        </MoreButton>
      )}
    </section>
  )
}

const TOP = 5

/**
 * „Am meisten nicht bevorzugt“: Produkte nach Betrag. Der Name öffnet das Positions-Detail des jüngsten
 * Kaufs; die Auswahl darunter ändert die Einstufung direkt (gemerkt für den Bon-Text, wie im Detail).
 */
function TopNotPreferred({
  products,
  cat,
  from,
  to,
  onChanged,
}: {
  products: HealthProduct[]
  cat: CategoryLookup
  from: string
  to: string
  onChanged: () => void
}) {
  const { refreshOpen } = useLayout()
  const [all, setAll] = useState(false)
  const [busy, setBusy] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [changed, setChanged] = useState<string | null>(null)
  if (products.length === 0) return null
  const shown = all ? products : products.slice(0, TOP)

  async function change(p: HealthProduct, health: Health) {
    if (health === 'not_preferred') return
    setBusy(p.latestItemId)
    setError(null)
    try {
      await api.patchItem(p.latestItemId, { health, remember: true })
      setChanged(`${p.name} ist jetzt „${HEALTH_LABEL[health]}“ – für diesen Bon-Text gemerkt.`)
      onChanged()
      refreshOpen()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="sec ov-top-np" aria-labelledby="ov-np-h">
      <SectionHead
        id="ov-np-h"
        title="Am meisten nicht bevorzugt"
        count={products.length}
      />
      <ol className="list ov-nplist">
        {shown.map((p, i) => (
          <li key={p.key} className="ov-nprow">
            <span className="ov-np-rank">{i + 1}</span>
            <span className="ov-np-main">
              <Link to={`/positionen/${p.latestItemId}`} className="ov-np-name">
                {p.name}
              </Link>
              <span className="ov-np-meta">
                <Dot look={cat(p.categoryId)} />
                {cat(p.categoryId).name} · {p.count}× {p.merchants.join(', ')}
              </span>
              <HealthSelect value="not_preferred" label={`Einstufung für „${p.name}“ ändern`} disabled={busy !== null} onChange={(health) => change(p, health)} />
            </span>
            <span className="ov-np-amt">{eur(p.cents)}</span>
          </li>
        ))}
      </ol>
      <div role="status" aria-live="polite">
        {changed && <p className="ov-done">{changed}</p>}
      </div>
      <ErrorBox>{error}</ErrorBox>
      {products.length > TOP && (
        <MoreButton expanded={all} onClick={() => setAll((a) => !a)}>
          {all ? 'Weniger zeigen' : `Alle ${products.length} Produkte`}
        </MoreButton>
      )}
      <Link to={positionsLink(from, to, { gesund: 'nicht', gruppe: 'produkt' })} className="lnk ov-np-all">
        Alle nicht bevorzugten Positionen
        <Icon name="chevRight" size={17} />
      </Link>
    </section>
  )
}

/** „So wird eingestuft“: die Regeln und wo man ändert (Info-Sheet im Helden). */
function HowRated() {
  return (
    <>
      <dl className="ov-deflist">
        <div>
          <dt>
            <HealthSwatch health="preferred" size={14} /> {HEALTH_LABEL.preferred}
          </dt>
          <dd>Alle übrige Nahrung, auch Brot, Brötchen, Käse, Wurst, Fertiggerichte, Kaffee, Tee, Wasser und Saft ohne Zuckerzusatz.</dd>
        </div>
        <div>
          <dt>
            <HealthSwatch health="not_preferred" size={14} /> {HEALTH_LABEL.not_preferred}
          </dt>
          <dd>
            Süßigkeiten, Schokolade, Kekse, süßes Gebäck und Kuchen, Eis, Chips und Knabberzeug, gezuckerte Frühstücksflocken; Limonade, Cola, Eistee,
            Energydrinks, Fruchtsaftgetränke und Nektar; Alkohol.
          </dd>
        </div>
        <div>
          <dt>
            <HealthSwatch health="ignored" size={14} /> {HEALTH_LABEL.ignored}
          </dt>
          <dd>
            Alles, was man nicht isst oder trinkt (Drogerie, Haushalt, Kleidung, Tabak, Tanken, Tierfutter), Babynahrung und was du von Hand ignorierst.
            Zählt nur in diesen Prozenten nicht mit – in Summen, Kategorien und auf der Positionen-Seite ganz normal.
          </dd>
        </div>
        <div>
          <dt>
            <HealthSwatch health="uncertain" size={14} /> Offen
          </dt>
          <dd>Das Modell war unsicher; die Position liegt mit Vorschlag in „Prüfen“.</dd>
        </div>
      </dl>
      <p className="sh-p">
        <b>Prozente</b> nur aus Bevorzugt und Nicht bevorzugt. Rabatte zählen beim Artikel; Pfand und Ausgeschlossenes zählen nie.
      </p>
      <p className="sh-p">
        Das Modell stuft jede Position beim Einordnen mit ein, im selben Aufruf wie die Kategorie. Die Einstufung hängt nicht an der Kategorie: Kaffee
        bleibt bevorzugt, auch wenn er unter Getränke steht.
      </p>
      <p className="sh-p">
        Ist das Modell unsicher – bei echten Grenzfällen wie Fruchtjoghurt oder süßem Gebäck, oder wenn es den Namen nur vermutet –, bleibt die Einstufung
        offen. Die Position liegt dann mit Vorschlag in „Prüfen“ und zählt bis zu deiner Entscheidung nicht in den Prozenten.
      </p>
      <p className="sh-p">
        Ändern kannst du sie im Detail einer Position, im Bon an jeder Zeile und hier in der Liste „Am meisten nicht bevorzugt“. „Für diesen Bon-Text
        merken“ gilt auch für frühere und künftige Käufe mit demselben Text. Was du selbst einstufst, überschreibt das Modell nie wieder.
      </p>
      <p className="sh-p">Ausgeschlossene Positionen zählen nirgends, auch hier nicht.</p>
    </>
  )
}
