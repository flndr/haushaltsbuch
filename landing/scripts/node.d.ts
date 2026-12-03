// Nur die Teile von Node, die scripts/ und vite.config.ts benutzen. @types/node ist bewusst keine Abhängigkeit
// (die Seite selbst läuft im Browser); wer hier mehr braucht, ergänzt die Erklärung.
declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf8'): string;
  export function readdirSync(
    path: string,
    options: { withFileTypes: true },
  ): { name: string; isDirectory(): boolean }[];
}

declare var process: { exitCode?: number };
