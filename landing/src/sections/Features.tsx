// Abschnitte 01–05. Am Handy: Kopf, Liste, Bildschirme zu zweit (ohne Monitore). Ab 760 px: Kopf, Bühne mit den
// Bildschirmen, darunter die Liste in Spalten (Reihenfolge per CSS `order`, die Leseordnung bleibt Kopf, Liste, Bühne).
import { useState, type CSSProperties, type ReactNode } from 'react';
import { Bullets, SectionHead } from '../blocks.tsx';
import { categories, features, ui, type Feature } from '../content.ts';
import { hasScreen, Monitor, Phone } from '../Device.tsx';
import { useLang } from '../i18n.ts';
import { Icon } from '../icons.tsx';
import type { ScreenId } from '../screens.ts';
import { useTheme, type Theme } from '../theme.ts';

const PhoneSlot = ({ id }: { id: ScreenId }) => <div className="slot slot--phone"><Phone id={id} /></div>;
const MonitorSlot = ({ id }: { id: ScreenId }) => <div className="slot slot--monitor"><Monitor id={id} /></div>;

/** Breiter Abschnitt: Kopf über die ganze Breite, Bühne, Liste in Spalten. */
function WideFeature({ f, stage, stageKind, toggle }: {
  f: Feature; stage: ReactNode; stageKind: 'phones' | 'desk'; toggle?: ReactNode;
}) {
  const { lang } = useLang();
  return (
    <div className="feature feature--wide">
      <SectionHead id={f.id} num={f.num} label={f.label[lang]} title={f.title[lang]} body={f.body[lang]} split />
      <Bullets list={f.list} grid />
      {toggle}
      <div className={`stage stage--${stageKind}`}>{stage}</div>
    </div>
  );
}

export function Capture() {
  const f = features.capture;
  return (
    <section id={f.id} aria-labelledby={`${f.id}-title`} className="section">
      <WideFeature
        f={f}
        stageKind="phones"
        stage={<>
          <PhoneSlot id="phone-hochladen" />
          <PhoneSlot id="phone-warteschlange" />
          <PhoneSlot id="phone-bon" />
          <PhoneSlot id="phone-foto" />
        </>}
      />
    </section>
  );
}

function CategoryCard() {
  const { lang } = useLang();
  const t = ui.categories;
  return (
    <div className="cat-card">
      <h3>{t.title[lang]}</h3>
      <ul className="cat-chips" aria-label={t.listLabel[lang]}>
        {categories.map(([name, [bg, fg], [bgDark, fgDark]]) => (
          <li
            key={name}
            lang="de"
            style={{ '--cat-bg': bg, '--cat-fg': fg, '--cat-bg-d': bgDark, '--cat-fg-d': fgDark } as CSSProperties}
          >
            {name}
          </li>
        ))}
      </ul>
      <div className="cat-signal">
        <div>
          <span className="sig-tag" lang="de"><span className="sig-mark" aria-hidden="true">!</span>prüfen</span>
        </div>
        <p>{t.signal[lang]}</p>
      </div>
    </div>
  );
}

/** Schmaler Abschnitt: Text links, Bühne mit Prüfen-Karte und Kategorien rechts. */
export function Sorting() {
  const f = features.sorting;
  const { lang } = useLang();
  return (
    <section id={f.id} aria-labelledby={`${f.id}-title`} className="section">
      <div className="feature feature--split">
        <div className="feature-col">
          <SectionHead id={f.id} num={f.num} label={f.label[lang]} title={f.title[lang]} body={f.body[lang]} />
          <Bullets list={f.list} />
        </div>
        <div className="stage stage--side">
          <PhoneSlot id="phone-pruefen" />
          <div className="slot slot--card"><CategoryCard /></div>
        </div>
      </div>
    </section>
  );
}

export function Overview() {
  const f = features.overview;
  return (
    <section id={f.id} aria-labelledby={`${f.id}-title`} className="section">
      <WideFeature
        f={f}
        stageKind="desk"
        stage={<>
          <MonitorSlot id="desktop-positionen" />
          <PhoneSlot id="phone-zeitraum" />
          <PhoneSlot id="phone-positionen" />
        </>}
      />
    </section>
  );
}

export function Health() {
  const f = features.health;
  return (
    <section id={f.id} aria-labelledby={`${f.id}-title`} className="section">
      <WideFeature
        f={f}
        stageKind="desk"
        stage={<>
          <MonitorSlot id="desktop-prognosen" />
          <PhoneSlot id="phone-gesundheit" />
          <PhoneSlot id="phone-prognosen" />
        </>}
      />
    </section>
  );
}

/** Paare im Band: derselbe Bildschirm hell und dunkel. */
const TWINS = {
  bon: ['desktop-bon', 'desktop-bon-dunkel'],
  overview: ['phone-uebersicht', 'phone-uebersicht-dunkel'],
  menu: ['phone-menue', 'phone-menue-dunkel'],
} as const satisfies Record<string, readonly [light: ScreenId, dark: ScreenId]>;

/** Bildschirm eines Paars in Hell oder Dunkel. Fehlt diese Hälfte (noch nicht aufgenommen), bleibt die andere
 *  stehen, statt eines Platzhalters. Beide stehen im Dokument, eine ist verborgen (wie in der Vorschau). */
function Twin({ pair, mode, monitor = false, live = false }: {
  pair: readonly [ScreenId, ScreenId]; mode: Theme; monitor?: boolean; live?: boolean;
}) {
  const [light, dark] = pair;
  const wanted = mode === 'dark' ? dark : light;
  const other = mode === 'dark' ? light : dark;
  const shown = hasScreen(wanted) || !hasScreen(other) ? wanted : other;
  const Frame = monitor ? Monitor : Phone;
  return (
    <div className={`slot slot--${monitor ? 'monitor' : 'phone'}`} aria-live={live ? 'polite' : undefined}>
      {pair.map((id) => <Frame key={id} id={id} className={id === shown ? undefined : 'is-hidden'} />)}
    </div>
  );
}

/** Dunkles Band mit einem Regler, der nur die Bildschirmfotos wechselt: alle Bildschirme der App hell oder dunkel.
 *  Er beginnt im Design der Seite und fängt dort neu an, sobald jemand oben die Seite umschaltet. */
export function Design() {
  const f = features.design;
  const { lang } = useLang();
  const { theme } = useTheme();
  const t = ui.mode;
  // Eigene Wahl im Band; schaltet jemand die Seite um, gilt wieder deren Design (Zurücksetzen beim Zeichnen, ohne
  // einen Zwischenstand zu zeigen).
  const [choice, setMode] = useState<Theme | null>(null);
  const [pageTheme, setPageTheme] = useState(theme);
  if (pageTheme !== theme) {
    setPageTheme(theme);
    setMode(null);
  }
  const mode = choice ?? theme;
  const toggle = (
    <div className="mode-switch">
      <span id="mode-label" className="mode-label">{t.label[lang]}</span>
      <div className="mode-group" role="group" aria-labelledby="mode-label">
        <button type="button" aria-pressed={mode === 'light'} onClick={() => setMode('light')}>
          <Icon name="sun" size={18} stroke={2} />{t.light[lang]}
        </button>
        <button type="button" aria-pressed={mode === 'dark'} onClick={() => setMode('dark')}>
          <Icon name="moon" size={18} stroke={2} />{t.dark[lang]}
        </button>
      </div>
    </div>
  );
  return (
    <section id={f.id} aria-labelledby={`${f.id}-title`} className="band on-dark">
      <div className="container">
        <WideFeature
          f={f}
          stageKind="desk"
          toggle={toggle}
          stage={<>
            <Twin pair={TWINS.bon} mode={mode} monitor />
            <Twin pair={TWINS.overview} mode={mode} live />
            <Twin pair={TWINS.menu} mode={mode} />
          </>}
        />
      </div>
    </section>
  );
}
