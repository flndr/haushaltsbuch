// Unsichtbare Zeichen in Texten (PLAN.md Abschnitt 23), ohne Datenbank und ohne Browser.
//
// Die Lesemodelle schreiben manchmal Zeichen in Bon-Text und Namen, die niemand sieht (gefunden: U+00AD
// und U+200B). Ohne Bereinigung gilt derselbe gedruckte Text dann in jedem Vergleich als ein anderer.

/**
 * Zeichen, die nichts zeigen. Bewusst eine feste Liste (Browser und Server entscheiden immer gleich) aus
 * genau zwei Gruppen; der Test vergleicht sie mit den Unicode-Daten:
 * - Steuerzeichen (Cc), außer Tab, Zeilenumbrüchen und anderen Umbrüchen (U+0009–000D, U+0085): Die trennen
 *   Wörter und sind Leerraum (`displayText`).
 * - `Default_Ignorable_Code_Point`: alles, was laut Unicode keine Anzeige hat. Dazu gehören das weiche
 *   Trennzeichen (U+00AD), Zeichen ohne Breite (U+200B–200D, U+2060, U+FEFF), Schreibrichtung
 *   (U+061C, U+200E/F, U+202A–202E, U+2066–2069), Varianten-Auswahl (U+FE00–FE0F) und Tags (ab U+E0000).
 *
 * Nicht dabei, weil man es sieht: alle Leerzeichen mit Breite, auch geschützte (U+00A0, U+202F), und
 * Platzhalter für fehlende Zeichen („?“, „▯“, U+FFFD). Folge bei Emojis: Aus zusammengesetzten werden ihre Teile.
 */
const INVISIBLE =
  /[\0-\x08\x0E-\x1F\x7F-\x84\x86-\x9F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF0-\uFFF8\u{1BCA0}-\u{1BCA3}\u{1D173}-\u{1D17A}\u{E0000}-\u{E0FFF}]/gu

/**
 * Text ohne unsichtbare Zeichen. Sie fallen ersatzlos weg, denn gedruckt ist dort keine Lücke. Danach NFC:
 * Auch „a“ mit eigenem Trema-Zeichen (U+0308) sieht genauso aus wie „ä“. Leerraum bleibt, wie er ist.
 * Vergleiche von Bon-Texten (`ruleKey`, `displayText`, Händler, Schlüsselwörter, Suche) beginnen damit.
 */
export function stripInvisible(s: string): string {
  return s.replace(INVISIBLE, '').normalize('NFC')
}

/**
 * Text, wie er angezeigt wird: ohne unsichtbare Zeichen, jeder Leerraum (auch Tab, Zeilenumbruch und
 * geschützte Leerzeichen) als ein einfaches Leerzeichen, am Rand keiner. So werden neue Lesungen und
 * eingegebene Namen gespeichert. „Muster\u00ADsaft“ und „Mustersaft“ sind gleich.
 */
export function displayText(s: string): string {
  // \s kennt U+0085 (NEL, ein Zeilenumbruch) nicht.
  return stripInvisible(s).replace(/[\s\u0085]+/g, ' ').trim()
}
