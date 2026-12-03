// Die Bildschirmfotos der App: die einzige Liste. Erzeugt werden die Dateien mit `bun scripts/landing-screens.ts`
// im Hauptordner des Repositorys (echte App, erfundene Beispieldaten) als WebP in public/screens/.
// Handy: Ansicht 390 × 844 bei doppelter Auflösung (780 × 1688). Desktop: 1440 × 900, doppelt (2880 × 1800).
// Fehlt eine Datei, zeigt der Rahmen einen ruhigen Platzhalter mit dem Namen des Bildschirms (Device.tsx).
// Die Fotos sind deutsch (wie die App) und werden nicht übersetzt; Unterzeile und Alt-Text gibt es in beiden Sprachen.
import type { L } from './i18n.ts';

export type ScreenKind = 'phone' | 'desktop';

export type Screen = {
  /** Dateiname in public/screens/ */
  file: string;
  kind: ScreenKind;
  /** Pixelmaße der Datei (für width/height am <img>, gegen springendes Layout) */
  width: number;
  height: number;
  /** Bildschirm dunkel (Grundfarbe des Platzhalters) */
  dark: boolean;
  /** Name des Bildschirms in der App (deutsch, wie in der Oberfläche, in beiden Sprachen) */
  title: string;
  /** Kurze Unterzeile unter dem Rahmen */
  caption: L;
  /** Alt-Text: was auf dem Bildschirm zu sehen ist */
  alt: L;
};

const PHONE = { kind: 'phone', width: 780, height: 1688 } as const;
const DESKTOP = { kind: 'desktop', width: 2880, height: 1800 } as const;

export const screens = {
  'phone-uebersicht': {
    ...PHONE, file: 'phone-uebersicht.webp', dark: false, title: 'Übersicht',
    caption: { en: 'Dashboard, this year', de: 'Dieses Jahr' },
    alt: {
      en: 'The overview on a phone for this year: a dark card with the total spent and the monthly average, a note about three questions to review, monthly bars with an average line and a lighter forecast for the running month, and the start of the running month’s chart.',
      de: 'Die Übersicht am Handy für dieses Jahr: eine dunkle Karte mit den Ausgaben insgesamt und dem Schnitt pro Monat, ein Hinweis auf drei offene Fragen zum Prüfen, Monatsbalken mit Durchschnittslinie und einer helleren Hochrechnung für den laufenden Monat, darunter der Anfang des Diagramms für den laufenden Monat.',
    },
  },
  'phone-uebersicht-dunkel': {
    ...PHONE, file: 'phone-uebersicht-dunkel.webp', dark: true, title: 'Übersicht, dunkel',
    caption: { en: 'Dark mode', de: 'Dunkelmodus' },
    alt: {
      en: 'The same overview on a phone in dark mode.',
      de: 'Dieselbe Übersicht am Handy im Dunkelmodus.',
    },
  },
  'phone-menue': {
    ...PHONE, file: 'phone-menue.webp', dark: false, title: 'Menü',
    caption: { en: 'Full-screen menu', de: 'Über den ganzen Bildschirm' },
    alt: {
      en: 'The full-screen menu on a phone: photograph a receipt, review with three open questions, the queue while photos are being read (2 of 5), then overview, items, receipts, health, forecasts and settings.',
      de: 'Das Menü am Handy über den ganzen Bildschirm: Bon fotografieren, Prüfen mit drei offenen Fragen, die Warteschlange, während Fotos gelesen werden (2 von 5), dann Übersicht, Positionen, Bons, Gesundheit, Prognosen und Einstellungen.',
    },
  },
  'phone-zeitraum': {
    ...PHONE, file: 'phone-zeitraum.webp', dark: false, title: 'Zeitraum',
    caption: { en: 'Choosing the time span', de: 'Letzte 12 Monate gewählt' },
    alt: {
      en: 'Choosing the time span: the last twelve months selected among the quick choices (this month, last twelve months, this year, everything), below them every month with its total.',
      de: 'Zeitraum wählen: Unter den Schnellwahlen (Dieser Monat, Letzte 12 Monate, Dieses Jahr, Alles) sind die letzten zwölf Monate gewählt, darunter steht jeder Monat mit seiner Summe.',
    },
  },
  'phone-hochladen': {
    ...PHONE, file: 'phone-hochladen.webp', dark: false, title: 'Hochladen',
    caption: { en: 'Three photos selected', de: 'Drei Fotos ausgewählt' },
    alt: {
      en: 'The upload screen with three receipt photos selected and the button to upload them.',
      de: 'Hochladen mit drei ausgewählten Fotos von Bons und dem Knopf, der sie hochlädt.',
    },
  },
  'phone-warteschlange': {
    ...PHONE, file: 'phone-warteschlange.webp', dark: false, title: 'Warteschlange',
    caption: { en: 'Photos being read', de: 'Fotos werden gelesen' },
    alt: {
      en: 'The queue while photos are being read: two of five read, three being read at the same time, and the two receipts recognised so far, each with a matching total.',
      de: 'Die Warteschlange, während Fotos gelesen werden: zwei von fünf gelesen, drei gleichzeitig in Arbeit, dazu die zwei bisher erkannten Bons, bei beiden stimmt die Summe.',
    },
  },
  'phone-bon': {
    ...PHONE, file: 'phone-bon.webp', dark: false, title: 'Bon',
    caption: { en: 'Discount and deposit', de: 'Rabatt und Pfand' },
    alt: {
      en: 'A receipt as read: shop, date and total with the check that the lines add up to the printed total, the spending by category, and items with a discount and a bottle deposit linked to them.',
      de: 'Ein gelesener Bon: Händler, Datum und Summe mit der Prüfung, dass die Zeilen die gedruckte Summe ergeben, die Ausgaben nach Kategorie, dazu Artikel, an denen ein Rabatt und ein Flaschenpfand hängen.',
    },
  },
  'phone-foto': {
    ...PHONE, file: 'phone-foto.webp', dark: false, title: 'Foto',
    caption: { en: 'The photo, full screen', de: 'Das Foto im Vollbild' },
    alt: {
      en: 'The photo viewer showing the whole receipt photo, with zoom controls below.',
      de: 'Der Fotobetrachter mit dem ganzen Foto des Bons, darunter die Knöpfe zum Zoomen.',
    },
  },
  'phone-pruefen': {
    ...PHONE, file: 'phone-pruefen.webp', dark: false, title: 'Prüfen',
    caption: { en: 'An unclear abbreviation', de: 'Ein unklares Kürzel' },
    alt: {
      en: 'A review card: an unclear abbreviation from a receipt with the matching cut-out of the photo and the line marked, a suggested category and the option to remember the answer.',
      de: 'Eine Karte beim Prüfen: ein unklares Kürzel vom Bon mit dem passenden Ausschnitt des Fotos und markierter Zeile, eine vorgeschlagene Kategorie und die Möglichkeit, die Antwort zu merken.',
    },
  },
  'phone-positionen': {
    ...PHONE, file: 'phone-positionen.webp', dark: false, title: 'Positionen',
    caption: { en: 'Search with filters', de: 'Suche mit Filtern' },
    alt: {
      en: 'The items screen searching for milk within one category: quick queries, the total for three months, and the items grouped by day.',
      de: 'Positionen: die Suche nach Milch in einer Kategorie, mit Schnellabfragen, der Summe über drei Monate und den Positionen nach Tagen gruppiert.',
    },
  },
  'phone-gesundheit': {
    ...PHONE, file: 'phone-gesundheit.webp', dark: false, title: 'Gesundheit',
    caption: { en: 'Share of preferred food', de: 'Anteil bevorzugter Lebensmittel' },
    alt: {
      en: 'The health screen for one month: the share of preferred food, two uncertain ratings to check, and the split into preferred, not preferred, ignored and open.',
      de: 'Gesundheit für einen Monat: der Anteil bevorzugter Lebensmittel, zwei unsichere Einstufungen zum Prüfen und die Aufteilung in Bevorzugt, Nicht bevorzugt, Ignoriert und Offen.',
    },
  },
  'phone-prognosen': {
    ...PHONE, file: 'phone-prognosen.webp', dark: false, title: 'Prognosen',
    caption: { en: 'Where the month lands', de: 'Wo der Monat landet' },
    alt: {
      en: 'Forecasts on a phone: where the month is heading with its range, the course of the month so far against the previous month, and the next weekly shop.',
      de: 'Prognosen am Handy: wohin der Monat steuert, mit Spanne, der bisherige Verlauf des Monats im Vergleich zum Vormonat und der nächste Wocheneinkauf.',
    },
  },
  'desktop-uebersicht': {
    ...DESKTOP, file: 'desktop-uebersicht.webp', dark: false, title: 'Übersicht',
    caption: { en: 'Sidebar open', de: 'Seitenleiste aufgeklappt' },
    alt: {
      en: 'The overview on a desktop with the sidebar open, over the whole history: total spent and monthly average, receipts to check, health and forecast tiles, monthly bars with average and forecast, the running month’s chart and the categories.',
      de: 'Die Übersicht am Desktop mit aufgeklappter Seitenleiste über den ganzen Verlauf: Ausgaben insgesamt und Schnitt pro Monat, Bons zum Prüfen, Kacheln für Gesundheit und Prognose, Monatsbalken mit Durchschnitt und Hochrechnung, das Diagramm des laufenden Monats und die Kategorien.',
    },
  },
  'desktop-positionen': {
    ...DESKTOP, file: 'desktop-positionen.webp', dark: false, title: 'Positionen',
    caption: { en: 'Item table, sidebar collapsed', de: 'Tabelle, Seitenleiste eingeklappt' },
    alt: {
      en: 'The item table on a desktop with the sidebar collapsed: date, shop, item, category and health rating, reading, discount and amount for every line.',
      de: 'Die Tabelle der Positionen am Desktop mit eingeklappter Seitenleiste: Datum, Händler, Artikel, Kategorie und Gesundheit, Lesung, Rabatt und Betrag für jede Zeile.',
    },
  },
  'desktop-prognosen': {
    ...DESKTOP, file: 'desktop-prognosen.webp', dark: false, title: 'Prognosen',
    caption: { en: 'Forecast on the desktop', de: 'Prognose am Desktop' },
    alt: {
      en: 'Forecasts on a desktop: the projection for the month and its daily course next to the next weekly shop and the shopping list.',
      de: 'Prognosen am Desktop: die Hochrechnung für den Monat und ihr Verlauf nach Tagen, daneben der nächste Wocheneinkauf und die Einkaufsliste.',
    },
  },
  // Paare für das Band „Design“: derselbe Zustand hell und dunkel (der Regler dort wechselt alle Bildschirme).
  // desktop-bon und phone-menue-dunkel beschreiben ihr Gegenstück, die Fotos sind noch nicht angesehen worden.
  'desktop-bon': {
    ...DESKTOP, file: 'desktop-bon.webp', dark: false, title: 'Bon',
    caption: { en: 'Receipt and photo', de: 'Bon und Foto' },
    alt: {
      en: 'A long receipt on a desktop, joined from two photos: total with “Summe stimmt”, category totals and every line as read, next to the first photo.',
      de: 'Ein langer Bon am Desktop, aus zwei Fotos zusammengesetzt: Summe mit „Summe stimmt“, Beträge je Kategorie und jede gelesene Zeile neben dem ersten Foto.',
    },
  },
  'phone-menue-dunkel': {
    ...PHONE, file: 'phone-menue-dunkel.webp', dark: true, title: 'Menü, dunkel',
    caption: { en: 'Full-screen menu, dark mode', de: 'Über den ganzen Bildschirm, dunkel' },
    alt: {
      en: 'The full-screen menu on a phone in dark mode: “Prüfen” with 3 open questions, the queue reading 2 of 5 photos, and every page of the app.',
      de: 'Das Menü über den ganzen Bildschirm am Handy im Dunkelmodus: „Prüfen“ mit 3 offenen Fragen, die Warteschlange liest 2 von 5 Fotos, dazu alle Seiten der App.',
    },
  },
  'desktop-bon-dunkel': {
    ...DESKTOP, file: 'desktop-bon-dunkel.webp', dark: true, title: 'Bon, dunkel',
    caption: { en: 'Receipt and photo, dark mode', de: 'Bon und Foto, dunkel' },
    alt: {
      en: 'A long receipt on a desktop in dark mode, joined from two photos: the lines as read next to the first photo.',
      de: 'Ein langer Bon am Desktop im Dunkelmodus, aus zwei Fotos zusammengesetzt: die gelesenen Zeilen neben dem ersten Foto.',
    },
  },
} satisfies Record<string, Screen>;

export type ScreenId = keyof typeof screens;

/** Adresse der Datei; relativ, damit die Seite in jedem Unterordner funktioniert (base: './'). */
export const screenUrl = (id: ScreenId) => `${import.meta.env.BASE_URL}screens/${screens[id].file}`;
