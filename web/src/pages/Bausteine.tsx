// Musterseite /bausteine (nicht verlinkt): alle Bausteine von Richtung C mit festen Beispieldaten, in
// ihren Zuständen. Nachschlagen beim Umbau der Seiten und für Aufnahmen (docs/DESIGN.md „Bausteine“).
// Die Beispieldaten sind erfunden (Händler und Artikel wie in scripts/demo-receipts.ts), nie aus echten Bons.
import { useState } from 'react'
import { PALETTE, type CategoryKey } from '../palette.ts'
import { categoryStyle } from '../palette.ts'
import type { CategoryLook } from '../format.ts'
import { eur } from '../format.ts'
import { HealthSwatch, HealthUnsureTag } from '../health-ui.tsx'
import { MenuButton, type NavStatus } from '../nav.tsx'
import {
  Badge,
  CategoryTag,
  Disclosure,
  Empty,
  ErrorBox,
  FilterButton,
  FilterChip,
  Hero,
  Icon,
  InfoList,
  Mark,
  MoreButton,
  Row,
  SearchField,
  SectionHead,
  Segmented,
  Sheet,
  SignalAction,
  SignalTag,
  Steps,
  SuggestButton,
  Tile,
  UnsureTag,
} from '../ui.tsx'

const look = (key: CategoryKey, id: number): CategoryLook => {
  const p = PALETTE[key]
  return { id, key, name: p.name, unclassified: false, area: p.area, excluded: p.area === 'excluded', style: categoryStyle({ key, name: p.name, color: '' }), rank: id }
}
const L = {
  fleisch: look('fleisch-fisch', 1),
  baby: look('baby-kind', 2),
  milch: look('milch-eier', 3),
  vorraete: look('vorraete-fertiges', 4),
  haushalt: look('haushalt-drogerie', 5),
  obst: look('obst-gemuese', 6),
  getraenke: look('getraenke', 7),
  suesses: look('suesses-snacks', 8),
  back: look('backwaren', 9),
  sonst: look('sonstiges', 10),
}
const NONE: CategoryLook = { id: null, key: null, name: 'Unklassifiziert', unclassified: true, area: null, excluded: false, rank: 99 }

export default function BausteinePage() {
  const [filter, setFilter] = useState(false)
  const [side, setSide] = useState(false)
  const [quick, setQuick] = useState('teuerste')
  const [cats, setCats] = useState<Set<number>>(new Set([3]))
  const [q, setQ] = useState('')
  const [all, setAll] = useState(false)
  const [seg, setSeg] = useState<'monat' | 'jahr'>('monat')
  const toggle = (id: number) => setCats((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id])))

  return (
    <div className="view">
      <h1 className="visually-hidden">Bausteine</h1>
      <NavSamples />

      <Hero
        ariaLabel="Ausgaben im November"
        top={<span className="hero-label">Ausgaben im November</span>}
        info={{
          title: 'So wird gerechnet',
          label: 'So wird gerechnet',
          content: (
            <InfoList
              items={[
                ['Bons', <>22 Bons, 286 Artikel, im Schnitt <span className="num">47,15 €</span></>],
                ['Rabatte', <><span className="num">31,60 €</span> gespart – schon beim Artikel abgezogen</>],
                ['Pfand', <><span className="num">14,20 €</span> bezahlt, <span className="num">9,75 €</span> zurück</>],
              ]}
            />
          ),
        }}
        amount={103730}
      >
        <p className="hero-sent">
          ausgegeben · bis 30.11. etwa <b>1.095 €</b>
        </p>
      </Hero>

      <SignalAction to="/pruefen" count={8} title="Zu prüfen" sub="Discount Nord, 24.11.: Datum und 7 Zeilen" />

      <section className="sec" aria-labelledby="b-kat">
        <SectionHead id="b-kat" title="Kategorien" link={{ to: '/positionen', label: 'Alle 10' }} />
        <div className="tiles">
          <Tile look={L.milch} name={L.milch.name} cents={18670} side="18 %" to="/positionen" />
          <Tile look={L.fleisch} name={L.fleisch.name} cents={16420} side="16 %" />
          <Tile look={L.getraenke} name={L.getraenke.name} cents={15190} side="15 %" />
          <Tile look={L.obst} name={L.obst.name} cents={13940} side="13 %" />
          <Tile look={NONE} name="Unklassifiziert" cents={249} side="< 1 %" />
          <Tile name="5 weitere" cents={39261} side="38 %" dots={[L.vorraete, L.suesses, L.back, L.haushalt, L.sonst]} onClick={() => setAll(true)} />
        </div>
      </section>

      <section className="sec" aria-labelledby="b-heute">
        <SectionHead id="b-heute" title="Heute" count={3} />
        <div className="tiles">
          <Tile name="Bons gelesen" value={<>3 <small>aus 4 Fotos</small></>} />
          <Tile name="Zu prüfen" signal value={<>1 <small>Bon</small></>} to="/pruefen" />
        </div>
        <div className="tiles tiles-s">
          <Tile look={L.milch} name={L.milch.name} cents={1468} />
          <Tile look={L.obst} name={L.obst.name} cents={1135} />
        </div>
      </section>

      <section className="sec" aria-labelledby="b-liste">
        <SectionHead id="b-liste" title="Liste" count={23} />
        <ul className="list">
          <li>
            <Row look={L.obst} name="Äpfel Elstar" sub="Obst & Gemüse · 1,214 kg" amount={eur(290)} to="/positionen" />
          </li>
          <li>
            <Row look={L.suesses} name="Dinkelkekse 150 g" sub={<>Süßes & Snacks · <SignalTag>Preis prüfen</SignalTag></>} amount={eur(229)} amountSub="−0,20 €" />
          </li>
          <li>
            <Row look={null} name="SPUELMA.TA??S 40ST" sub={<UnsureTag swatch={<span className="cat cat-swatch" style={{ ...L.haushalt.style, width: 10, height: 10 }} />}>Haushalt & Drogerie</UnsureTag>} amount={eur(495)} />
          </li>
          <li>
            <Row name="Discount Nord" sub="24.11. · 23 Positionen · 2 Fotos" amount={eur(4687)} to="/bons" />
          </li>
        </ul>
        <MoreButton expanded={all} onClick={() => setAll((a) => !a)}>
          {all ? 'Weniger zeigen' : 'Alle 23 Positionen'}
        </MoreButton>
      </section>

      <section className="sec" aria-labelledby="b-suche">
        <SectionHead id="b-suche" title="Suche, Chips, Filter" />
        <div className="search-row">
          <SearchField value={q} onChange={setQ} label="Positionen durchsuchen" placeholder="Produkt oder Händler" />
          <FilterButton count={cats.size} onClick={() => setFilter(true)} />
        </div>
        <div className="chips" role="group" aria-label="Schnellabfragen">
          {['teuerste', 'haeufigste', 'ersparnis', 'unsicher'].map((k) => (
            <FilterChip key={k} pressed={quick === k} onClick={() => setQuick(k)}>
              {{ teuerste: 'Teuerste', haeufigste: 'Häufigste', ersparnis: 'Größte Ersparnis', unsicher: 'Unsicher gelesen' }[k]}
            </FilterChip>
          ))}
        </div>
        <div className="chip-set">
          {[L.fleisch, L.milch, L.back].map((c) => (
            <FilterChip key={c.id} pressed={cats.has(c.id!)} onClick={() => toggle(c.id!)} category={c} count={12}>
              {c.name}
            </FilterChip>
          ))}
          <FilterChip pressed={false} onClick={() => {}} category={NONE}>
            Unklassifiziert
          </FilterChip>
        </div>
      </section>

      <section className="sec" aria-labelledby="b-knoepfe">
        <SectionHead id="b-knoepfe" title="Knöpfe" />
        <div className="card card-pad" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button type="button" className="btn btn-primary">
            Hauptknopf
          </button>
          <button type="button" className="btn">
            Zweitknopf
          </button>
          <button type="button" className="btn btn-quiet">
            Leise
          </button>
          <button type="button" className="btn" disabled>
            Deaktiviert
          </button>
          <button type="button" className="btn btn-hint">
            <Mark tone="hint" />
            Datum eintragen
          </button>
          <button type="button" className="btn btn-primary btn-big">
            286 Positionen zeigen
          </button>
          <Segmented label="Zeitraum" value={seg} onChange={setSeg} options={[['monat', 'Monat'], ['jahr', 'Jahr']]} />
        </div>
        <Hero ariaLabel="Knöpfe auf dem Helden">
          <div className="hero-top" style={{ marginBottom: 0 }}>
            <SignalTag size="md">Unsicher gelesen</SignalTag>
          </div>
          <p className="hero-sent">Hauptknopf und Zweitknopf kehren sich auf dem Helden von selbst um.</p>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 16 }}>
            <button type="button" className="btn btn-primary btn-big">
              <Icon name="camera" size={20} />
              Kamera
            </button>
            <button type="button" className="btn btn-big">
              <Icon name="gallery" size={20} />
              Aus Fotos
            </button>
          </div>
          <div className="hero-fill">
            <span className="mark mark-ok" aria-hidden="true">
              <Icon name="ok" size={15} strokeWidth={2.8} />
            </span>
            <span>
              Summe stimmt<small>Gelesen und gedruckt: 46,87 €</small>
            </span>
          </div>
        </Hero>
      </section>

      <section className="sec" aria-labelledby="b-status">
        <SectionHead id="b-status" title="Status" />
        <div className="card card-pad" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <Badge tone="ok">sicher</Badge>
          <Badge tone="uncertain">unsicher</Badge>
          <Badge tone="unreadable">nicht lesbar</Badge>
          <Badge tone="hint">Datum fehlt</Badge>
          <Badge tone="neutral">Rabatt</Badge>
          <Mark tone="ok" />
          <Mark tone="uncertain" />
          <Mark tone="hint" />
          <SignalTag>prüfen</SignalTag>
          <SignalTag size="md">Kategorie unsicher</SignalTag>
          <CategoryTag look={L.milch} />
          <CategoryTag look={NONE} />
          <UnsureTag swatch={<HealthSwatch health="not_preferred" />}>Nicht bevorzugt</UnsureTag>
          <HealthUnsureTag suggested="preferred" confidence={0.62} />
        </div>
        <div>
          <SuggestButton label="Backwaren" confidence={0.62} onAccept={() => {}} ariaLabel="Vorschlag Backwaren übernehmen" swatch={<span className="cat cat-swatch" style={{ ...L.back.style, width: 12, height: 12 }} />} />
        </div>
        <div>
          <Steps total={8} done={2} />
        </div>
        <div>
          <ErrorBox onRetry={() => {}}>Das Foto konnte nicht gelesen werden.</ErrorBox>
        </div>
        <div>
          <Empty title="Noch keine Bons">
            <button type="button" className="btn btn-primary">
              Bon fotografieren
            </button>
          </Empty>
        </div>
      </section>

      <section className="sec" aria-labelledby="b-mehr">
        <SectionHead id="b-mehr" title="Mehr" />
        <div className="acc">
          <Disclosure title="Letzte Bons" sub="22 im November">
            <div className="list">
              <Row name="Discount Nord" sub="24.11. · 23 Positionen" amount={eur(4687)} to="/bons" />
              <Row name="Frischmarkt Süd" sub="23.11. · 12 Positionen" amount={eur(3158)} to="/bons" />
            </div>
          </Disclosure>
          <Disclosure title="Details" sub="Angaben, Fotos, Kosten">
            <InfoList items={[['Händlerart', 'Supermarkt'], ['API-Kosten', <span className="num">0,0214 $</span>]]} />
          </Disclosure>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button type="button" className="btn" onClick={() => setSide(true)}>
            Seitenleiste
          </button>
        </div>
      </section>

      <Sheet
        open={filter}
        onClose={() => setFilter(false)}
        title="Filter"
        foot={
          <>
            <button type="button" className="btn" onClick={() => setCats(new Set())}>
              Zurücksetzen
            </button>
            <button type="button" className="btn btn-primary" onClick={() => setFilter(false)}>
              286 Positionen zeigen
            </button>
          </>
        }
      >
        <div className="f-grp">
          <h3 className="f-label">Kategorie</h3>
          <div className="chip-set">
            {Object.values(L).map((c) => (
              <FilterChip key={c.id} pressed={cats.has(c.id!)} onClick={() => toggle(c.id!)} category={c}>
                {c.name}
              </FilterChip>
            ))}
          </div>
        </div>
        <div className="f-grp">
          <h3 className="f-label">Gesundheit</h3>
          <div className="chip-set">
            <FilterChip pressed={false} onClick={() => {}}>
              Bevorzugt
            </FilterChip>
            <FilterChip pressed onClick={() => {}}>
              Nicht bevorzugt
            </FilterChip>
            <FilterChip pressed={false} onClick={() => {}}>
              Ignoriert
            </FilterChip>
          </div>
        </div>
      </Sheet>
      <Sheet open={side} onClose={() => setSide(false)} title="Seitenleiste" side>
        <p className="sh-p">
          Am Desktop rechts, am Handy wie jedes Sheet von unten. <b>Esc</b> schließt, der Fokus geht zurück.
        </p>
      </Sheet>
    </div>
  )
}

const QUIET: NavStatus = { openCount: 0, queue: null }
const READING = { done: 3, total: 5, remaining: 2, errors: 0 }

/**
 * Navigation (nav.tsx, PLAN.md Abschnitt 25): der Kopf mit Zeitraum und mit Namen, der Menüknopf in seinen vier
 * Zuständen und Zeilen des Menüs. Nur zum Ansehen; die echten Teile zeichnet das Layout (main.tsx).
 */
function NavSamples() {
  const step = (label: string, icon: 'chevLeft' | 'chevRight', disabled = false) => (
    <button type="button" className="icon-btn hd-step" aria-label={label} disabled={disabled}>
      <Icon name={icon} size={20} strokeWidth={2.2} />
    </button>
  )
  const cam = (
    <span className="hd-cam" aria-hidden="true">
      <Icon name="camera" size={21} />
      <span className="hd-cam-t">Bon fotografieren</span>
    </span>
  )
  return (
    <section className="sec" aria-labelledby="b-nav">
      <SectionHead id="b-nav" title="Navigation" />
      <div className="card b-nav">
        <header className="hd b-hd">
          <div className="hd-in">
            <MenuButton open={false} status={{ openCount: 3, queue: READING }} onClick={() => {}} demo />
            <div className="hd-mid hd-span">
              {step('Voriger Monat', 'chevLeft')}
              <button type="button" className="hd-pick">
                <span className="hd-pick-t">Dezember 2026</span>
                <Icon name="chevDown" size={16} strokeWidth={2.4} />
              </button>
              {step('Nächster Monat', 'chevRight', true)}
            </div>
            <span className="hd-fill" aria-hidden="true" />
            {cam}
          </div>
        </header>
        <header className="hd b-hd">
          <div className="hd-in">
            <MenuButton open={false} status={QUIET} onClick={() => {}} demo />
            <span className="hd-name">Prognosen</span>
            <span className="hd-fill" aria-hidden="true" />
            {cam}
          </div>
        </header>
      </div>
      <div className="b-menus">
        <MenuButton open={false} status={QUIET} onClick={() => {}} demo />
        <MenuButton open={false} status={{ openCount: 3, queue: null }} onClick={() => {}} demo />
        <MenuButton open={false} status={{ openCount: 0, queue: READING }} onClick={() => {}} demo />
        <MenuButton open={false} status={{ openCount: 12, queue: READING }} onClick={() => {}} demo />
      </div>
      <ul className="pn-list b-menu">
        <li>
          <span className="pn-row" aria-current="page">
            <Icon name="home" size={24} strokeWidth={2.4} />
            <span className="pn-row-t">Übersicht</span>
          </span>
        </li>
        <li>
          <span className="pn-row">
            <Icon name="review" size={24} />
            <span className="pn-row-t">Prüfen</span>
            <SignalTag>3 offen</SignalTag>
          </span>
        </li>
        <li>
          <span className="pn-row">
            <Icon name="queue" size={24} />
            <span className="pn-row-t">Warteschlange</span>
            <span className="pn-run">
              <Icon name="running" size={16} strokeWidth={2.4} />3 von 5
            </span>
          </span>
        </li>
        <li>
          <span className="pn-row">
            <Icon name="queue" size={24} />
            <span className="pn-row-t">Warteschlange</span>
            <SignalTag>1 nicht gelesen</SignalTag>
          </span>
        </li>
      </ul>
    </section>
  )
}
