// Technik, Datenschutz und Seitenfuß.
import { SectionHead } from '../blocks.tsx';
import { privacy, ui, underTheHood as uth } from '../content.ts';
import { useLang } from '../i18n.ts';
import { Icon } from '../icons.tsx';
import { Rich } from '../Rich.tsx';
import { contactHref, displayUrl, linkTarget, site } from '../site.ts';

export function UnderTheHood() {
  const { lang } = useLang();
  return (
    <section id="under-the-hood" aria-labelledby="under-the-hood-title" className="section section--more">
      <SectionHead id="under-the-hood" label={uth.label[lang]} title={uth.title[lang]} body={uth.body[lang]} split />
      <div className="stack-card">
        <h3>{uth.stackTitle[lang]}</h3>
        <ul className="stack-tags" aria-label={uth.stackLabel[lang]}>
          {uth.stack.map((name) => <li key={name.en}>{name[lang]}</li>)}
        </ul>
      </div>
      {/* Am Handy eine Liste („Titel. Text“), ab 760 px Karten mit Überschrift. */}
      <ul className="points">
        {uth.points.map((p) => (
          <li key={p.icon}>
            <span className="point-icon"><Icon name={p.icon} size={22} /></span>
            <div className="point-body">
              <h3>{p.title[lang]}<span className="point-dot">.</span></h3>{' '}
              <p>{p.text[lang]}</p>
            </div>
          </li>
        ))}
      </ul>
      <h3 id="measured-title" className="measured-title">{uth.measuredTitle[lang]}</h3>
      <ul className="nums" aria-labelledby="measured-title">
        {uth.measured.map(({ num, label }) => (
          <li key={num.en}>
            <span className="num-big">{num[lang]}</span>
            <span className="num-label">{label[lang]}</span>
          </li>
        ))}
      </ul>
      <p className="honest">{uth.honest[lang]}</p>
    </section>
  );
}

export function Privacy() {
  const { lang } = useLang();
  return (
    <section id="privacy" aria-labelledby="privacy-title" className="section section--more">
      <SectionHead id="privacy" label={privacy.label[lang]} title={privacy.title[lang]} body={privacy.body[lang]} split />
      <ul className="privacy-grid">
        {privacy.items.map((it) => (
          <li key={it.icon}>
            <span className="privacy-icon"><Icon name={it.icon} size={22} /></span>
            <div>
              <h3>{it.title[lang]}</h3>
              <p><Rich text={it.text[lang]} /></p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Footer() {
  const { lang } = useLang();
  const t = ui.footer;
  const links = [
    { key: 'source', label: t.source[lang], href: linkTarget(site.sourceUrl, '#source'), shown: site.sourceUrl },
    { key: 'more', label: t.more[lang], href: linkTarget(site.portfolioUrl, '#home'), shown: site.portfolioUrl },
    { key: 'contact', label: t.contact[lang], href: contactHref(site.contact), shown: site.contact },
  ];
  return (
    <footer id="source" className="footer">
      <div className="footer-row">
        <div>
          <p className="footer-brand" lang="de"><Icon name="receipt" size={22} stroke={2} />Haushaltsbuch</p>
          <p className="footer-by">{t.by[lang](site.name, site.year)}</p>
        </div>
        <ul className="footer-links" aria-label={t.linksLabel[lang]}>
          {links.map((l) => (
            <li key={l.key}>
              <a className="flink" href={l.href}>{l.label}<span>{displayUrl(l.shown)}</span></a>
            </li>
          ))}
        </ul>
      </div>
      <p className="footer-small">{t.fonts[lang]}</p>
    </footer>
  );
}
