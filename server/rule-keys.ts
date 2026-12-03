// Eingefrorene Fassungen von `ruleKey` (logic.ts) für die Migrationen (PLAN.md Abschnitt 23).
//
// Die Regelschlüssel eines eingecheckten Schritts müssen immer dieselben sein, egal wann er läuft. Mit dem jeweils
// aktuellen `ruleKey` rechnete ein alter Schritt sie nach jeder Änderung anders: Regeln, die erst ein späterer
// Schritt nach seinen Vorgaben zusammenführen soll, fielen schon vorher zusammen. Deshalb hängt hier nichts an
// logic.ts oder shared/text.ts, auch die Liste der unsichtbaren Zeichen nicht. Das gilt nur für die Schlüssel:
// Zeilenarten, Duplikate und Nahtstellen prüfen auch alte Schritte mit der aktuellen Logik (PLAN.md Abschnitt 23).
//
// Wer `ruleKey` oder `displayText` ändert: keine Fassung hier ändern, sondern eine neue einfrieren, damit in
// einem neuen Migrationsschritt alle Schlüssel neu rechnen (wie Schritt 13) und `latestRuleKey` umstellen.
// rule-keys.test.ts schlägt an, solange `ruleKey` und `latestRuleKey` nicht übereinstimmen.

/** `ruleKey` bis Schritt 12, benutzt von Schritt 4: Ein unsichtbares Zeichen trennt wie ein Satzzeichen. */
export function ruleKeyV4(rawText: string): string {
  const key = rawText
    .replace(/^\s*\d{1,3}\s?[xX×]\s?\d{1,3}[.,][\d?]{2}\s+(?=\S)/, '')
    .toUpperCase()
    .replace(/Ä/g, 'AE')
    .replace(/Ö/g, 'OE')
    .replace(/Ü/g, 'UE')
    .normalize('NFD')
    .replace(/[\u0300-\u036F]/g, '')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
  const stripped = key
    .split(' ')
    .filter((t) => !/^\d{5,}$/.test(t))
    .join(' ')
  return stripped || key
}

/** Unsichtbare Zeichen, Stand Schritt 13 (wie damals in shared/text.ts). */
const INVISIBLE_V13 =
  /[\0-\x08\x0E-\x1F\x7F-\x84\x86-\x9F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF0-\uFFF8\u{1BCA0}-\u{1BCA3}\u{1D173}-\u{1D17A}\u{E0000}-\u{E0FFF}]/gu

/** `ruleKey` ab Schritt 13: erst der Text, wie er angezeigt wird, dann wie V4. */
export function ruleKeyV13(rawText: string): string {
  return ruleKeyV4(rawText.replace(INVISIBLE_V13, '').normalize('NFC').replace(/[\s\u0085]+/g, ' ').trim())
}

/** Fassung, mit der die Schlüssel nach dem neuesten Schritt gerechnet sind. */
export const latestRuleKey = ruleKeyV13
