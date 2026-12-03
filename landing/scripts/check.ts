// `bun run check`: listet jeden Platzhalter, der noch übrig ist, mit Datei und Zeile. Exit 1, solange einer übrig ist.
import { findPlaceholders, formatPlaceholders } from './placeholders.ts';

const root = decodeURIComponent(new URL('..', import.meta.url).pathname).replace(/\/$/, '');
const list = findPlaceholders(root);

if (list.length === 0) {
  console.log('Keine Platzhalter mehr. Die Seite kann veröffentlicht werden.');
} else {
  console.log(`${list.length} Platzhalter noch zu ersetzen (Werte in src/site.ts, siehe README.md):\n`);
  console.log(formatPlaceholders(list));
  process.exitCode = 1;
}
