import { ui } from '../content.ts';
import { Icon } from '../icons.tsx';
import { LANG_NAMES, LANGS, useLang } from '../i18n.ts';
import { linkTarget, site } from '../site.ts';
import { useTheme } from '../theme.ts';

/** Schalter „Dark mode“ für die ganze Seite: ein Knopf mit aria-pressed (gedrückt = dunkel). Auf der Pille gleitet
 *  ein Knopf von links (hell) nach rechts (dunkel), darin wird die Sonne zum Mond; die blassen Zeichen in der Pille
 *  zeigen, wohin es geht. Bewegung und Farben in base.css („Schalter Hell / Dunkel“). */
function ThemeSwitch() {
  const { lang } = useLang();
  const { theme, toggle } = useTheme();
  const label = ui.nav.darkMode[lang];
  return (
    <button type="button" className="theme-switch" aria-pressed={theme === 'dark'} aria-label={label} title={label} onClick={toggle}>
      <span className="theme-track" aria-hidden="true">
        <Icon name="sun" size={14} stroke={2} className="theme-hint theme-hint--sun" />
        <Icon name="moon" size={14} stroke={2} className="theme-hint theme-hint--moon" />
        <span className="theme-knob">
          {/* Sonne: Scheibe mit Strahlen. Mond: Die Scheibe wächst, ein Kreis in der Maske beißt die Sichel heraus,
              die Strahlen drehen sich weg. Es gibt nur einen Schalter, die feste ID genügt. */}
          <svg className="sun-moon" width="18" height="18" viewBox="0 0 24 24" focusable="false">
            <mask id="theme-switch-bite" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
              <rect width="24" height="24" fill="#fff" />
              <circle className="sun-moon-bite" cx="16.5" cy="7.5" r="7.5" fill="#000" />
            </mask>
            <g mask="url(#theme-switch-bite)">
              <circle className="sun-moon-core" cx="12" cy="12" r="5" fill="currentColor" />
            </g>
            <path
              className="sun-moon-rays"
              d="M12 4V2M12 22v-2M4 12H2M22 12h-2M6.34 6.34L4.93 4.93M19.07 19.07l-1.41-1.41M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
        </span>
      </span>
    </button>
  );
}

/** Umschalter DE / EN: zwei Knöpfe mit aria-pressed, jeder in seiner Sprache benannt („Deutsch“, „English“). */
function LangSwitch() {
  const { lang, setLang } = useLang();
  return (
    <div className="lang-switch" role="group" aria-label={ui.nav.language[lang]}>
      {LANGS.map((l) => (
        <button
          key={l}
          type="button"
          lang={l}
          aria-label={LANG_NAMES[l]}
          title={LANG_NAMES[l]}
          aria-pressed={l === lang}
          onClick={() => setLang(l)}
        >
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  );
}

/** Kopfleiste: am Handy Marke, DE / EN und Hell / Dunkel (ab 520 px auch „Features“), ab 760 px Name / Marke, die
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
