import { Fragment } from 'react';
import { ui } from '../content.ts';
import { Laptop, Phone } from '../Device.tsx';
import { useLang } from '../i18n.ts';
import { Icon } from '../icons.tsx';
import { Rich } from '../Rich.tsx';
import { linkTarget, site } from '../site.ts';

/** Held: dunkle Karte mit Titel, Einleitung und der Bühne (Laptop, davor die Handys). */
export function Hero() {
  const { lang } = useLang();
  const t = ui.hero;
  const lines = t.title[lang].split('\n');
  return (
    <section className="hero on-dark" aria-labelledby="top-title">
      <p className="hero-eyebrow">{t.eyebrow[lang](site.year)}</p>
      <div className="hero-head">
        <div className="hero-title">
          <h1 id="top-title">
            {lines.map((line, i) => <Fragment key={i}>{i > 0 && <br />}{line}</Fragment>)}
          </h1>
        </div>
        <div className="hero-side">
          <p className="hero-lead"><Rich text={site.lead[lang]} /></p>
          <div className="hero-actions">
            <a className="pill pill--hero-primary" href="#features">
              {t.cta[lang]}<Icon name="arrow" size={18} stroke={2} />
            </a>
            <a className="pill pill--hero-outline" href={linkTarget(site.sourceUrl, '#source')}>{ui.nav.source[lang]}</a>
          </div>
          <p className="hero-meta">{t.meta[lang](site.name)}</p>
        </div>
      </div>
      {/* Am Handy Laptop und ein Handy, ab 760 px zwei Handys. Das zweite ist am Handy ausgeblendet und lädt deshalb
          erst bei Bedarf (loading="lazy"; oben auf der Seite lädt es am Desktop trotzdem sofort). */}
      <div className="hero-stage">
        <div className="hero-laptop"><Laptop id="desktop-uebersicht" /></div>
        <div className="hero-phone hero-phone--menu"><Phone id="phone-menue" caption={false} /></div>
        <div className="hero-phone hero-phone--main"><Phone id="phone-uebersicht" caption={false} eager /></div>
      </div>
    </section>
  );
}
