// Alles, was nur der Besitzer weiß, steht hier und nur hier: Seite, Kopf von index.html (über vite.config.ts) und
// README lesen ihre Werte aus dieser Datei. Platzhalter stehen in eckigen Klammern; `bun run check` listet jeden,
// der noch übrig ist, `bun run build` warnt davor. Name, Jahr und Links gelten für beide Sprachen; Texte stehen
// in beiden ({ en, de }, siehe i18n.ts).
import type { L } from './i18n.ts';

/** Name, wie er oben links, im Helden und im Seitenfuß steht. */
const name = '[YOUR NAME]';

export const site = {
  name,
  /** Jahr des Projekts (Helden-Zeile und Seitenfuß), nicht automatisch das aktuelle. */
  year: '[YEAR]',
  /** Quelltext, z. B. https://github.com/<name>/haushaltsbuch */
  sourceUrl: '[GITHUB LINK]',
  /** Eigene Website mit weiteren Projekten (auch der Name oben links führt dorthin). */
  portfolioUrl: '[PORTFOLIO LINK]',
  /** E-Mail-Adresse (wird zu mailto:) oder eine Kontaktseite (https://…). */
  contact: '[EMAIL]',
  /** Adresse, unter der diese Seite erreichbar ist, mit / am Ende. Für Open Graph, Twitter und canonical. */
  pageUrl: '[PAGE URL]',
  /** Vorschaubild beim Teilen, relativ zu pageUrl. */
  ogImage: 'screens/desktop-uebersicht.webp',

  /** Einleitung im Helden, in der Stimme des Besitzers. **fett** wird fett gesetzt. */
  lead: {
    // [PLEASE CHECK] Die englische Einleitung ist in deiner Stimme geschrieben (Text aus der Vorschau). Lesen,
    // anpassen und dann diese Zeile mit der Markierung löschen.
    en: 'I wanted to know what our household spends its money on, without typing in receipts. **Haushaltsbuch** (German for household ledger) reads them with a vision model and asks only when unsure.',
    // [BITTE PRÜFEN] Die deutsche Einleitung ist ebenfalls in deiner Stimme geschrieben (neu, nicht aus der Vorschau).
    // Lesen, anpassen und dann diese Zeile mit der Markierung löschen.
    de: 'Ich wollte wissen, wofür unser Haushalt sein Geld ausgibt, ohne Kassenzettel abzutippen. Das **Haushaltsbuch** liest sie mit einem Vision-Modell und fragt nur nach, wenn es sich nicht sicher ist.',
  } satisfies L,

  /** Titel des Browser-Tabs und beim Teilen (index.html bekommt den englischen, siehe README „Sprachen“). */
  title: {
    en: `Haushaltsbuch – a personal project by ${name}`,
    de: `Haushaltsbuch – ein Privatprojekt von ${name}`,
  } satisfies L,
  /** Beschreibung für Suchmaschinen und beim Teilen (ohne Auszeichnung; index.html bekommt die englische). */
  description: {
    en: `Take photos, upload, done: a self-hosted household ledger that reads shopping receipts with a vision model, sorts every item and asks only when unsure. A personal project by ${name}.`,
    de: `Knipsen, hochladen, fertig: ein selbst gehostetes Haushaltsbuch, das Kassenzettel mit einem Vision-Modell liest, jede Position einordnet und nur nachfragt, wenn es sich nicht sicher ist. Ein Privatprojekt von ${name}.`,
  } satisfies L,
};

/** Steht noch ein Platzhalter (Text in eckigen Klammern) statt des echten Werts? */
export const isPlaceholder = (value: string) => /^\[.*\]$/.test(value.trim());

/** Ziel eines Links; solange der Wert ein Platzhalter ist, ein Sprung auf der Seite (wie in der Vorschau). */
export const linkTarget = (value: string, fallback: string) => (isPlaceholder(value) ? fallback : value);

/** Kontakt als Link: E-Mail-Adresse wird zu mailto:. */
export const contactHref = (value: string) =>
  isPlaceholder(value) ? '#source' : value.includes('@') && !value.includes('://') ? `mailto:${value}` : value;

/** Link so anzeigen, wie man ihn liest: ohne https://, mailto: und / am Ende. */
export const displayUrl = (value: string) => value.replace(/^(https?:\/\/|mailto:)/, '').replace(/\/$/, '');
