// Die ganze Seite. Unter 760 px gilt der Aufbau der Handy-Vorschau, darüber der Desktop-Aufbau (CSS in styles/).
// Sprache: beim Laden aus Adresse, gemerkter Wahl oder Browser (i18n.ts); danach nur über den Umschalter DE / EN.
// Design: hell oder dunkel wie das System, übersteuert vom Schalter Sonne / Mond in der Kopfleiste (theme.ts).
import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { initialLang, LangContext, rememberLang, type Lang } from './i18n.ts';
import { Capture, Design, Health, Overview, Sorting } from './sections/Features.tsx';
import { Hero } from './sections/Hero.tsx';
import { Footer, Privacy, UnderTheHood } from './sections/More.tsx';
import { TopBar } from './sections/TopBar.tsx';
import { site } from './site.ts';
import {
  applyTheme, chosen, darkQuery, effective, initialThemeState, normalize, storeOverride, ThemeContext, type Theme,
} from './theme.ts';

/** Beim Umschalten blendet die Seite in 0,3 s über (View Transitions, wo es sie gibt); nicht bei reduzierter
 *  Bewegung. Der Schalter selbst ist davon ausgenommen und zeigt seine eigene Bewegung (base.css). */
function crossFade(update: () => void): void {
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced || typeof document.startViewTransition !== 'function') update();
  else document.startViewTransition(update);
}

function useThemeState() {
  const [state, setState] = useState(initialThemeState);
  const theme = effective(state);

  // Vor dem Zeichnen anwenden; gemerkt wird nur eine Abweichung vom System.
  useLayoutEffect(() => applyTheme(theme), [theme]);
  useEffect(() => storeOverride(state.override), [state.override]);

  // Die Einstellung des Systems ändert sich (z. B. abends automatisch): ohne eigene Wahl folgt die Seite sofort;
  // eine Wahl, die jetzt dem System gleicht, fällt weg.
  useEffect(() => {
    const query = darkQuery();
    if (!query) return;
    const onChange = () => setState((s) => normalize({ system: query.matches ? 'dark' : 'light', override: s.override }));
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  return useMemo(
    () => ({
      theme,
      setTheme: (next: Theme) => {
        if (next !== theme) crossFade(() => flushSync(() => setState((s) => chosen(s, next))));
      },
    }),
    [theme],
  );
}

export function App() {
  const [lang, setLangState] = useState<Lang>(initialLang);
  const value = useMemo(
    () => ({
      lang,
      setLang: (next: Lang) => {
        rememberLang(next);
        setLangState(next);
      },
    }),
    [lang],
  );
  const theme = useThemeState();

  // Sprache des Dokuments, Titel des Tabs und Beschreibung folgen der Wahl (vor dem Zeichnen, ohne Aufblitzen).
  useLayoutEffect(() => {
    document.documentElement.lang = lang;
    document.title = site.title[lang];
    document.querySelector('meta[name="description"]')?.setAttribute('content', site.description[lang]);
  }, [lang]);

  return (
    <LangContext.Provider value={value}>
      <ThemeContext.Provider value={theme}>
        <div id="home" className="page">
          <div className="container">
            <TopBar />
          </div>
          <main>
            <div className="container">
              <Hero />
              <Capture />
              <Sorting />
              <Overview />
              <Health />
            </div>
            <Design />
            <div className="container">
              <UnderTheHood />
              <Privacy />
            </div>
          </main>
          <div className="container">
            <Footer />
          </div>
        </div>
      </ThemeContext.Provider>
    </LangContext.Provider>
  );
}
