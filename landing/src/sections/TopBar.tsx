import { ui } from '../content.ts';
import { Icon } from '../icons.tsx';
import { LANG_NAMES, LANGS, useLang } from '../i18n.ts';
import { linkTarget, site } from '../site.ts';
import { Switch } from '../Switch.tsx';
import { useTheme } from '../theme.ts';

/** Sprache DE / EN: jeder Knopf in seiner Sprache benannt („Deutsch“, „English“). */
function LangSwitch() {
  const { lang, setLang } = useLang();
  return (
    <Switch
      label={ui.nav.language[lang]}
      value={lang}
      onChange={setLang}
      options={[
        { value: LANGS[0], label: LANG_NAMES[LANGS[0]], lang: LANGS[0], content: LANGS[0].toUpperCase() },
        { value: LANGS[1], label: LANG_NAMES[LANGS[1]], lang: LANGS[1], content: LANGS[1].toUpperCase() },
      ]}
    />
  );
}

/** Design der Seite: Sonne (hell) / Mond (dunkel). Welche Wahl gemerkt wird, regelt theme.ts. Gleiche Form und Größe
 *  wie DE / EN; beim Umschalten blendet die Seite über, der Schalter selbst bleibt dabei lebendig (base.css). */
function ThemeSwitch() {
  const { lang } = useLang();
  const { theme, setTheme } = useTheme();
  const t = ui.nav;
  return (
    <Switch
      className="tg--theme"
      label={t.theme[lang]}
      value={theme}
      onChange={setTheme}
      options={[
        { value: 'light', label: t.light[lang], content: <Icon name="sun" size={16} stroke={2} /> },
        { value: 'dark', label: t.dark[lang], content: <Icon name="moon" size={16} stroke={2} /> },
      ]}
    />
  );
}

/** Kopfleiste: am Handy Marke, DE / EN und Hell / Dunkel (ab 540 px auch „Features“), ab 760 px Name / Marke, die
 *  Sprungmarken („Features“ ab 900 px, die übrigen ab 1080 px, base.css), DE / EN und Hell / Dunkel. */
export function TopBar() {
  const { lang } = useLang();
  const t = ui.nav;
  return (
    <header className="topbar">
      <div className="brand">
        <a className="nav-link brand-name" href={linkTarget(site.portfolioUrl, '#home')}>
          <span className="brand-name-text">{site.name}</span>
        </a>
        <span className="brand-slash" aria-hidden="true">/</span>
        <span className="brand-mark" lang="de"><Icon name="receipt" size={22} stroke={2} />Haushaltsbuch</span>
      </div>
      <div className="topbar-end">
        <nav aria-label={t.label[lang]} className="topnav">
          <a className="nav-link only-wide nav-features" href="#features">{t.features[lang]}</a>
          <a className="nav-link only-wide nav-extra" href="#under-the-hood">{t.underTheHood[lang]}</a>
          <a className="nav-link only-wide nav-extra" href="#privacy">{t.privacy[lang]}</a>
          <a className="pill-nav only-wide topnav-source" href={linkTarget(site.sourceUrl, '#source')}>
            <Icon name="github" size={18} />{t.source[lang]}
          </a>
          <a className="pill-nav only-narrow" href="#features">{t.features[lang]}</a>
        </nav>
        <LangSwitch />
        <ThemeSwitch />
      </div>
    </header>
  );
}
