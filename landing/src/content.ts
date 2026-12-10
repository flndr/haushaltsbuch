// Feste Texte der Seite, jeder in beiden Sprachen nebeneinander: { en: '…', de: '…' } (Typ `L` aus i18n.ts). Fehlt
// eine Sprache, scheitern `bun run typecheck` und `bun run build`. **fett** und `Code` setzt Rich.tsx.
// Englisch ist der Text der freigegebenen Vorschau. Deutsch ist für deutsche Leser geschrieben, nicht Wort für Wort
// übersetzt; wo es um das geht, was die Bildschirmfotos zeigen, mit den Wörtern der App (Bon, Prüfen, Positionen …).
// Werte, die nur der Besitzer kennt (Name, Jahr, Links, Einleitung), stehen in site.ts.
import { same, type L } from './i18n.ts';
import type { IconName } from './icons.tsx';

export type Bullet = L & { icon: IconName };

export type Feature = { id: string; num: string; label: L; title: L; body: L; list: Bullet[] };

/** Kopfleiste, Held, Regler und Seitenfuß: kurze Texte der Bausteine. */
export const ui = {
  nav: {
    label: { en: 'On this page', de: 'Auf dieser Seite' },
    features: { en: 'Features', de: 'Funktionen' },
    underTheHood: { en: 'Under the hood', de: 'Technik' },
    privacy: { en: 'Privacy', de: 'Datenschutz' },
    source: { en: 'Source code', de: 'Quelltext' },
    /** Name der Gruppe DE / EN (für Bildschirmleser) */
    language: { en: 'Language', de: 'Sprache' },
    /** Schalter für das Design dieser Seite: Name der Gruppe und ihrer zwei Knöpfe (Sonne, Mond) */
    theme: { en: 'Appearance', de: 'Darstellung' },
    light: { en: 'Light', de: 'Hell' },
    dark: { en: 'Dark', de: 'Dunkel' },
  },
  hero: {
    eyebrow: {
      en: (year: string) => `Personal project · Self-hosted · ${year}`,
      de: (year: string) => `Privatprojekt · Selbst gehostet · ${year}`,
    },
    /** Drei Zeilen, getrennt durch \n */
    title: { en: 'Take photos.\nUpload.\nDone.', de: 'Knipsen.\nHochladen.\nFertig.' },
    cta: { en: 'See the features', de: 'Zu den Funktionen' },
    // Im Englischen der Hinweis, dass die App deutsch ist; im Deutschen überflüssig.
    meta: {
      en: (name: string) => `By ${name}. The app’s interface is German; all screens show invented sample data.`,
      de: (name: string) => `Von ${name}. Alle Bildschirme zeigen erfundene Beispieldaten.`,
    },
  },
  categories: {
    title: { en: 'Colour means category', de: 'Farbe heißt Kategorie' },
    listLabel: { en: 'The fourteen categories', de: 'Die vierzehn Kategorien' },
    signal: { en: 'Amber means only one thing: this needs you.', de: 'Amber heißt nur eines: Das braucht dich.' },
  },
  // Regler im Band „Design“: wechselt nur die Bildschirmfotos der App, nicht die Seite (die schaltet Sonne / Mond oben).
  mode: {
    label: { en: 'Show the app in', de: 'App zeigen' },
    light: { en: 'Light', de: 'Hell' },
    dark: { en: 'Dark', de: 'Dunkel' },
  },
  footer: {
    by: {
      en: (name: string, year: string) => `A personal project by ${name}, ${year}.`,
      de: (name: string, year: string) => `Ein Privatprojekt von ${name}, ${year}.`,
    },
    linksLabel: { en: 'Links', de: 'Links' },
    source: { en: 'Source code', de: 'Quelltext' },
    more: { en: 'More projects', de: 'Weitere Projekte' },
    contact: { en: 'Contact', de: 'Kontakt' },
    fonts: {
      en: 'Set in Barlow Semi Condensed, Geist Sans and Helix Mono.',
      de: 'Gesetzt in Barlow Semi Condensed, Geist Sans und Helix Mono.',
    },
  },
} satisfies Record<string, Record<string, L<unknown>>>;

export const features = {
  capture: {
    id: 'features', num: '01',
    label: { en: 'Capture and reading', de: 'Erfassen und Lesen' },
    title: { en: 'From photos to line items', de: 'Aus Fotos werden Positionen' },
    body: {
      en: 'Upload a week of shopping at once; the app works out which photo belongs to which receipt. A vision model reads every line: items, discounts, deposits and returned bottles.',
      de: 'Die Einkäufe einer ganzen Woche auf einmal hochladen: Die App erkennt selbst, welches Foto zu welchem Bon gehört. Ein Vision-Modell liest jede Zeile, ob Artikel, Rabatt, Pfand oder Leergut.',
    },
    list: [
      { icon: 'photos', en: '**Long receipts** joined from several photos', de: '**Lange Bons** aus mehreren Fotos zusammengesetzt' },
      { icon: 'receipt', en: '**Duplicates** caught, not counted twice', de: '**Duplikate** erkannt und nur einmal gezählt' },
      { icon: 'pinOff', en: '**Location data** stripped in the browser', de: '**Standortdaten** schon im Browser entfernt' },
      { icon: 'sum', en: '**Lines must add up** to the printed total', de: '**Zeilen und Summe** müssen genau aufgehen' },
      { icon: 'learn', en: '**Uncertain prices** re-read by a second model', de: '**Unsichere Preise** liest ein zweites Modell nach' },
      { icon: 'zoom', en: '**The line in question** marked on the photo', de: '**Die fragliche Zeile** auf dem Foto markiert' },
    ],
  },
  sorting: {
    id: 'sorting', num: '02',
    label: { en: 'Sorting', de: 'Einordnen' },
    title: { en: 'It asks only when it is unsure', de: 'Gefragt wird nur im Zweifel' },
    body: {
      en: 'Every item lands in one of fourteen categories. Two models vote; only a confident answer is filed by itself. Everything else waits in the review queue with a suggestion.',
      de: 'Jeder Artikel landet in einer von vierzehn Kategorien. Zwei Modelle stimmen ab; nur bei einer sicheren Antwort ordnet die App von selbst ein. Alles andere wartet mit einem Vorschlag unter „Prüfen“.',
    },
    list: [
      { icon: 'question', en: '**One question per card,** answered with a tap', de: '**Eine Frage pro Karte,** mit einem Tipp beantwortet' },
      { icon: 'learn', en: '**Remember** turns an answer into a rule', de: '**Merken** macht aus einer Antwort eine Regel' },
      { icon: 'check', en: '**Never “Other”** unless you say so', de: '**Nie „Sonstiges“,** außer du willst es so' },
    ],
  },
  overview: {
    id: 'overview', num: '03',
    label: { en: 'Overview and items', de: 'Übersicht und Positionen' },
    title: { en: 'One number first, every item behind it', de: 'Erst eine Zahl, dahinter jede Position' },
    body: {
      en: 'The overview leads with what you spent and where the month is heading. Behind it, every line of every receipt is searchable, and the sums always match.',
      de: 'Die Übersicht zeigt zuerst, was du ausgegeben hast und wohin der Monat steuert. Dahinter lässt sich jede Zeile jedes Bons durchsuchen, und die Summen passen immer zusammen.',
    },
    list: [
      { icon: 'calendar', en: '**One time span** for the whole app', de: '**Ein Zeitraum** für die ganze App' },
      { icon: 'zoom', en: '**Filters and quick queries** for every item', de: '**Filter und Schnellabfragen** für jede Position' },
      { icon: 'sum', en: '**Discounts** count with their item', de: '**Rabatte** zählen bei ihrem Artikel' },
    ],
  },
  health: {
    id: 'health', num: '04',
    label: { en: 'Health and forecasts', de: 'Gesundheit und Prognosen' },
    title: { en: 'What you eat, and what runs out', de: 'Was du isst und was bald ausgeht' },
    body: {
      en: 'Each food item is rated preferred or not: sweets, snacks, sugary drinks and alcohol are not. Forecasts come from the purchase history alone, without a model.',
      de: 'Jedes Lebensmittel ist bevorzugt oder nicht. Nicht bevorzugt sind Süßes, Snacks, gezuckerte Getränke und Alkohol. Die Prognosen rechnen allein mit den bisherigen Einkäufen, ganz ohne Modell.',
    },
    list: [
      { icon: 'gauge', en: '**A 12-week trend** of the not-preferred share', de: '**Ein Verlauf über 12 Wochen** für den nicht bevorzugten Anteil' },
      { icon: 'calendar', en: '**Where the month lands,** no budgets', de: '**Wo der Monat landet,** ohne Budgets' },
      { icon: 'check', en: '**A shopping list** from buying rhythms', de: '**Eine Einkaufsliste** aus dem Kaufrhythmus' },
    ],
  },
  design: {
    id: 'design', num: '05',
    label: { en: 'Design', de: 'Gestaltung' },
    // Geschützte Leerzeichen (\u00a0): die Überschrift bricht nicht mitten durch.
    title: { en: 'Light\u00a0or\u00a0dark.', de: 'Hell\u00a0oder\u00a0dunkel.' },
    body: {
      en: 'Every screen leads with one dark card: one number, one sentence. Colour belongs to the categories; amber means only one thing, this needs you.',
      de: 'Jeder Bildschirm beginnt mit einer dunklen Karte: eine Zahl, ein Satz. Farbe gehört den Kategorien, und Amber heißt nur eines: Das braucht dich.',
    },
    list: [
      { icon: 'photos', en: '**Full-screen menu** on the phone', de: '**Menü im Vollbild** am Handy' },
      { icon: 'lanes', en: '**A sidebar** that folds away at the desk', de: '**Eine Seitenleiste,** die sich am Desktop einklappen lässt' },
      { icon: 'moon', en: '**Light, dark or system**', de: '**Hell, dunkel oder wie das System**' },
    ],
  },
} satisfies Record<string, Feature>;

/** Die vierzehn Kategorien mit Fläche und Schrift wie in der App (web/src/palette.ts), hell und dunkel. Namen deutsch
 *  wie in der App. */
export const categories: [name: string, light: [bg: string, fg: string], dark: [bg: string, fg: string]][] = [
  ['Obst & Gemüse', ['#127A2A', '#FFFFFF'], ['#18772F', '#FFFFFF']],
  ['Fleisch & Fisch', ['#C8312F', '#FFFFFF'], ['#C23633', '#FFFFFF']],
  ['Milchprodukte & Eier', ['#2566C8', '#FFFFFF'], ['#2F69CB', '#FFFFFF']],
  ['Backwaren', ['#E9A600', '#2A1C00'], ['#C69512', '#1E1500']],
  ['Süßes & Snacks', ['#F08CB6', '#3A0A22'], ['#DA729F', '#2E0618']],
  ['Getränke', ['#3CCBA5', '#00261C'], ['#25AA88', '#00201A']],
  ['Vorräte & Fertiges', ['#FF9442', '#2A1100'], ['#E07B31', '#1E0B00']],
  ['Haushalt & Drogerie', ['#6B4BD8', '#FFFFFF'], ['#6A4FDA', '#FFFFFF']],
  ['Baby & Kind', ['#AD8DFD', '#1C0B45'], ['#A188FF', '#170838']],
  ['Tanken & Auto', ['#3A2278', '#FFFFFF'], ['#4F3680', '#FFFFFF']],
  ['Tabak', ['#833D74', '#FFFFFF'], ['#9D448F', '#FFFFFF']],
  ['Essen auswärts', ['#662609', '#FFFFFF'], ['#733216', '#FFFFFF']],
  ['Hausstand', ['#0C473E', '#FFFFFF'], ['#144D44', '#FFFFFF']],
  ['Sonstiges', ['#A3A3A3', '#111111'], ['#9C9C9C', '#0E0E0E']],
];

export const underTheHood = {
  label: { en: 'Under the hood', de: 'Technik' },
  title: { en: 'One process, one SQLite file', de: 'Ein Prozess, eine SQLite-Datei' },
  body: {
    en: 'A single TypeScript project on Bun. One process serves the app, the API and the reading queue. No ORM, no chart library, no CSS framework.',
    de: 'Ein einziges TypeScript-Projekt auf Bun. Ein Prozess liefert App und API aus und arbeitet die Warteschlange ab. Kein ORM, keine Diagramm-Bibliothek, kein CSS-Framework.',
  },
  stackTitle: { en: 'The stack', de: 'Der Stack' },
  stackLabel: { en: 'Technologies', de: 'Technologien' },
  stack: [
    ...['Bun', 'TypeScript', 'Hono', 'bun:sqlite', 'React 19', 'React Router', 'Vite', 'Vercel AI SDK 7', 'Zod', 'sharp'].map(same),
    { en: 'OpenAI vision models', de: 'Vision-Modelle von OpenAI' },
  ] satisfies L[],
  points: [
    {
      icon: 'flask',
      title: { en: 'A mock mode', de: 'Ein Mock-Modus' },
      text: { en: 'Fixed readings, picked by file name. Tests never cost money.', de: 'Feste Lesungen, gewählt über den Dateinamen. Tests kosten nie Geld.' },
    },
    {
      icon: 'db',
      title: { en: 'Migrations with backups', de: 'Migrationen mit Sicherung' },
      text: { en: 'Numbered, tested steps; backup before migrating.', de: 'Nummerierte, getestete Schritte; vorher wird gesichert.' },
    },
    {
      icon: 'coin',
      title: { en: 'Every call on the bill', de: 'Jeder Aufruf auf der Rechnung' },
      text: { en: 'Tokens and price stored per model call, never estimated.', de: 'Tokens und Preis je Modellaufruf gespeichert, nie geschätzt.' },
    },
    {
      icon: 'cent',
      title: { en: 'Whole cents', de: 'Ganze Cent' },
      text: { en: 'Money is never a floating-point number.', de: 'Geld ist nie eine Fließkommazahl.' },
    },
  ] satisfies { icon: IconName; title: L; text: L }[],
  measuredTitle: { en: 'Measured, not guessed', de: 'Gemessen statt geschätzt' },
  // Quellen: AGENTS.md „Was noch nicht geprüft ist“ (Stand 2026-11-28 und 2026-11-30); Zahlen je Sprache geschrieben.
  measured: [
    { num: same('16/16'), label: { en: 'readings, all prices and totals exact', de: 'Lesungen, alle Preise und Summen exakt' } },
    { num: { en: '1.3¢', de: '1,3\u00a0ct' }, label: { en: 'per receipt to read, 17 s on average', de: 'pro Bon fürs Lesen, im Schnitt 17\u00a0s' } },
    { num: { en: '95%', de: '95\u00a0%' }, label: { en: 'sorted automatically, none of them wrong', de: 'automatisch eingeordnet, davon keiner falsch' } },
    { num: same('79/79'), label: { en: 'lines marked right on 2 photos (by eye)', de: 'Zeilen auf 2 Fotos richtig markiert (nach Augenschein)' } },
    { num: same('40/40'), label: { en: 'duplicate pairs found, 0 false in 334', de: 'Duplikat-Paare erkannt, 0 Fehlalarme bei 334' } },
    { num: same('676'), label: { en: 'automated tests (December 2026)', de: 'automatische Tests (Dezember 2026)' } },
  ] satisfies { num: L; label: L }[],
  honest: {
    en: 'Small samples, stated as such: 8 receipts read twice with gpt-6.1-terra, 127 items sorted in two runs, duplicates on generated second photos. The docs list what is not tested yet.',
    de: 'Kleine Stichproben, offen gesagt: 8 Bons zweimal mit gpt-6.1-terra gelesen, 127 Artikel in zwei Läufen eingeordnet, Duplikate an erzeugten Zweitfotos. Was noch nicht geprüft ist, steht in der Doku.',
  },
};

export const privacy = {
  label: { en: 'Privacy', de: 'Datenschutz' },
  title: { en: 'Receipts stay at home', de: 'Die Bons bleiben zu Hause' },
  body: {
    en: 'The data lives on your own machine, here a Linux computer reached over Tailscale.',
    de: 'Die Daten liegen auf deinem eigenen Rechner, hier einem Linux-Computer, erreichbar über Tailscale.',
  },
  items: [
    {
      icon: 'server',
      title: { en: 'Your server', de: 'Dein Server' },
      text: {
        en: 'One SQLite file and the photos. Optional login, locked after five failed attempts.',
        de: 'Eine SQLite-Datei und die Fotos. Anmeldung auf Wunsch, nach fünf Fehlversuchen gesperrt.',
      },
    },
    {
      icon: 'pinOff',
      title: { en: 'No location', de: 'Kein Standort' },
      text: {
        en: 'Photos are re-encoded in the browser, so the phone’s EXIF data stays behind.',
        de: 'Der Browser kodiert die Fotos neu, die EXIF-Daten des Handys bleiben dabei zurück.',
      },
    },
    {
      icon: 'cloudOff',
      title: { en: 'Not stored at OpenAI', de: 'Nicht bei OpenAI gespeichert' },
      text: {
        en: 'Calls go out with `store: false` and a working copy, never the original.',
        de: 'Anfragen laufen mit `store: false` und bekommen eine Arbeitskopie, nie das Original.',
      },
    },
    {
      icon: 'archive',
      title: { en: 'Nothing thrown away', de: 'Nichts wird weggeworfen' },
      text: {
        en: 'Original photos and the model’s readings are kept, so every number can be traced.',
        de: 'Originalfotos und die Lesungen des Modells bleiben erhalten, so lässt sich jede Zahl nachvollziehen.',
      },
    },
    {
      icon: 'trash',
      title: { en: 'Deleting deletes', de: 'Löschen heißt löschen' },
      text: {
        en: 'Remove a photo and all three versions of it are gone too.',
        de: 'Ein gelöschtes Foto verschwindet in allen drei Fassungen.',
      },
    },
    {
      icon: 'shield',
      title: { en: 'No outside services', de: 'Keine fremden Dienste' },
      text: {
        en: 'No Google Fonts or other external services; the typefaces are self-hosted.',
        de: 'Keine Google Fonts und keine anderen externen Dienste; die Schriften liegen auf dem eigenen Server.',
      },
    },
  ] satisfies { icon: IconName; title: L; text: L }[],
};
