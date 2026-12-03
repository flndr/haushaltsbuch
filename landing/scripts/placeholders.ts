// Sucht übrig gebliebene Platzhalter wie [YOUR NAME] in index.html und src/. Benutzt von `bun run check`
// (scripts/check.ts) und als Warnung am Ende von `bun run build` (vite.config.ts).
import { readdirSync, readFileSync } from 'node:fs';

export type Placeholder = { file: string; line: number; text: string };

// Großbuchstaben (auch Umlaute, für [BITTE PRÜFEN]) in eckigen Klammern; trifft keine Arrays oder Typen wie
// string[] und [0].
const PATTERN = /\[[A-ZÄÖÜ][A-ZÄÖÜ0-9 ]*[A-ZÄÖÜ0-9]\]/g;
const EXTENSIONS = /\.(ts|tsx|css|html)$/;

function filesIn(root: string, dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(`${root}/${dir}`, { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...filesIn(root, rel));
    else if (EXTENSIONS.test(entry.name)) out.push(rel);
  }
  return out;
}

/** `root` ist der Ordner landing/. Dateinamen im Ergebnis sind relativ dazu. */
export function findPlaceholders(root: string): Placeholder[] {
  const found: Placeholder[] = [];
  for (const file of ['index.html', ...filesIn(root, 'src').sort()]) {
    const lines = readFileSync(`${root}/${file}`, 'utf8').split('\n');
    lines.forEach((text, i) => {
      for (const m of text.matchAll(PATTERN)) found.push({ file, line: i + 1, text: m[0] });
    });
  }
  return found;
}

export function formatPlaceholders(list: Placeholder[]): string {
  return list.map((p) => `  ${p.file}:${p.line}  ${p.text}`).join('\n');
}
