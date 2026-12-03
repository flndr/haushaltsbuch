// Hell oder dunkel: Standard ist die Einstellung des Systems (prefers-color-scheme), der Schalter Sonne / Mond in der
// Kopfleiste übersteuert sie. Die Regel: Eine Wahl gilt nur, solange sie vom System abweicht. Wer die Seite wählt, die
// das System will, oder wessen System nachzieht (z. B. abends automatisch dunkel), folgt wieder dem System; die
// gemerkte Wahl verschwindet dann.
// index.html setzt das Design schon vor dem ersten Zeichnen (kleines Skript im Kopf, gleiche Regel), diese Datei
// hält es danach aktuell. Die Farben stehen in styles/base.css (:root und :root[data-theme='dark']).
import { createContext, useContext } from 'react';

export type Theme = 'light' | 'dark';

/** Schlüssel in localStorage für die Wahl im Schalter (nur eine Abweichung vom System wird gemerkt). */
const STORAGE_KEY = 'hb-landing-theme';
const DARK_QUERY = '(prefers-color-scheme: dark)';

/** Farbe der Browserleiste (meta theme-color), gleich dem Seitengrund --bg (auch in index.html). */
export const THEME_COLOR: Record<Theme, string> = { light: '#f1f1ee', dark: '#0a0a09' };

export const parseTheme = (value: string | null | undefined): Theme | null =>
  value === 'light' || value === 'dark' ? value : null;

/** Einstellung des Systems und die gemerkte Abweichung davon (null: Die Seite folgt dem System). */
export type ThemeState = { system: Theme; override: Theme | null };

/** Die Regel: Eine Wahl, die dem System gleicht, ist keine mehr. */
export const normalize = ({ system, override }: ThemeState): ThemeState => ({
  system,
  override: override === system ? null : override,
});

export const effective = (s: ThemeState): Theme => s.override ?? s.system;

/** Eine Seite im Schalter wählen: Weicht sie vom System ab, wird sie gemerkt; gleicht sie ihm, folgt die Seite wieder
 *  dem System. */
export const chosen = (s: ThemeState, theme: Theme): ThemeState => normalize({ system: s.system, override: theme });

export function darkQuery(): MediaQueryList | null {
  return typeof matchMedia === 'function' ? matchMedia(DARK_QUERY) : null;
}

export const systemTheme = (): Theme => (darkQuery()?.matches ? 'dark' : 'light');

/** Zustand beim Laden: das Skript in index.html hat data-theme schon nach derselben Regel gesetzt. */
export function initialThemeState(): ThemeState {
  const system = systemTheme();
  const shown = parseTheme(document.documentElement.dataset.theme) ?? readStored() ?? system;
  return normalize({ system, override: shown });
}

function readStored(): Theme | null {
  try {
    return parseTheme(localStorage.getItem(STORAGE_KEY));
  } catch {
    return null; // Speicher gesperrt (z. B. strenge Datenschutz-Einstellungen)
  }
}

/** Abweichung merken bzw. (null) vergessen. */
export function storeOverride(override: Theme | null): void {
  try {
    if (override) localStorage.setItem(STORAGE_KEY, override);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ohne Speicher gilt die Wahl nur bis zum Neuladen.
  }
}

/** Design auf das Dokument anwenden: data-theme für das CSS, color-scheme (Bildlaufleisten, Formulare) und die
 *  Farbe der Browserleiste (beide <meta name="theme-color"> zeigen dann dieselbe Farbe). */
export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => {
    m.content = THEME_COLOR[theme];
  });
}

export const ThemeContext = createContext<{ theme: Theme; setTheme: (theme: Theme) => void }>({
  theme: 'light',
  setTheme: () => {},
});

/** Aktuelles Design und der Weg, es zu wählen (nur der Schalter in der Kopfleiste schaltet). */
export const useTheme = () => useContext(ThemeContext);
