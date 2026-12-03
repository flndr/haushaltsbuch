// Sprache der Seite: Deutsch oder Englisch, ohne Bibliothek. Es gilt, in dieser Reihenfolge:
//   1. ?lang=de oder ?lang=en in der Adresse (zum Teilen eines Links in einer Sprache; wird nicht gemerkt),
//   2. die gemerkte Wahl aus dem Umschalter DE / EN (localStorage),
//   3. die Sprachen des Browsers: die erste, die Deutsch oder Englisch ist, entscheidet,
//   4. sonst Englisch.
// Die Texte selbst stehen in content.ts, screens.ts und site.ts, jeder in beiden Sprachen nebeneinander.
import { createContext, useContext } from 'react';

export const LANGS = ['de', 'en'] as const;
export type Lang = (typeof LANGS)[number];

/** Ein Wert in beiden Sprachen. Fehlt eine, meldet TypeScript einen Fehler (typecheck und build). */
export type L<T = string> = Record<Lang, T>;

/** Derselbe Text in beiden Sprachen (Namen, Zahlen). */
export const same = <T>(value: T): L<T> => ({ de: value, en: value });

/** Name jeder Sprache in ihr selbst, für den Umschalter. */
export const LANG_NAMES: L = { de: 'Deutsch', en: 'English' };

/** Schlüssel in localStorage für die Wahl im Umschalter. */
const STORAGE_KEY = 'hb-landing-lang';
/** Parameter in der Adresse, der alles andere übersteuert. */
const PARAM = 'lang';

/** Sprache aus einem Sprach-Tag wie „de-AT“ oder „en_GB“ (nur der erste Teil zählt); andere Sprachen: null. */
export function parseLang(tag: string | null | undefined): Lang | null {
  const primary = tag?.trim().toLowerCase().split(/[-_]/)[0];
  return primary === 'de' || primary === 'en' ? primary : null;
}

/** Die erste Sprache der Liste, die Deutsch oder Englisch ist; keine davon: Englisch. */
export function fromBrowser(languages: readonly string[]): Lang {
  for (const tag of languages) {
    const lang = parseLang(tag);
    if (lang) return lang;
  }
  return 'en';
}

function browserLanguages(): readonly string[] {
  if (typeof navigator === 'undefined') return [];
  if (navigator.languages && navigator.languages.length > 0) return navigator.languages;
  return navigator.language ? [navigator.language] : [];
}

function fromUrl(): Lang | null {
  return parseLang(new URLSearchParams(location.search).get(PARAM));
}

function stored(): Lang | null {
  try {
    return parseLang(localStorage.getItem(STORAGE_KEY));
  } catch {
    return null; // Speicher gesperrt (z. B. strenge Datenschutz-Einstellungen)
  }
}

/** Sprache beim Laden der Seite. */
export function initialLang(): Lang {
  return fromUrl() ?? stored() ?? fromBrowser(browserLanguages());
}

/** Wahl im Umschalter: merken; steht ?lang= in der Adresse, dort mitziehen (sonst gewönne beim Neuladen der alte Wert). */
export function rememberLang(lang: Lang): void {
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // Ohne Speicher gilt die Wahl nur bis zum Neuladen.
  }
  const url = new URL(location.href);
  if (url.searchParams.has(PARAM)) {
    url.searchParams.set(PARAM, lang);
    history.replaceState(history.state, '', url);
  }
}

export const LangContext = createContext<{ lang: Lang; setLang: (lang: Lang) => void }>({
  lang: 'en',
  setLang: () => {},
});

/** Aktuelle Sprache und der Weg, sie zu ändern (nur der Umschalter in der Kopfleiste ändert sie). */
export const useLang = () => useContext(LangContext);
