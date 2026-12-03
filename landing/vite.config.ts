import { readdirSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig, type HtmlTagDescriptor, type Plugin } from 'vite';
import { findPlaceholders, formatPlaceholders } from './scripts/placeholders.ts';
import { site } from './src/site.ts';

/** Welche Bildschirmfotos in public/screens/ liegen (Modul `virtual:screen-files`). Für fehlende zeigt die Seite
 *  gleich den Platzhalter, ohne die Datei anzufragen (keine 404 in der Konsole). Im Dev-Server lädt die Seite neu,
 *  sobald eine Datei dazukommt oder verschwindet. */
function screenFiles(): Plugin {
  const id = 'virtual:screen-files';
  const resolved = `\0${id}`;
  let dir = '';
  const list = () => {
    try {
      return readdirSync(dir, { withFileTypes: true })
        .filter((e) => !e.isDirectory() && e.name.endsWith('.webp'))
        .map((e) => e.name)
        .sort();
    } catch {
      return [];
    }
  };
  return {
    name: 'haushaltsbuch-screen-files',
    configResolved(config) {
      dir = `${config.publicDir}/screens`;
    },
    resolveId(source) {
      return source === id ? resolved : undefined;
    },
    load(source) {
      return source === resolved ? `export default ${JSON.stringify(list())};` : undefined;
    },
    configureServer(server) {
      server.watcher.add(dir);
      const changed = (file: string) => {
        if (!file.startsWith(`${dir}/`)) return;
        const mod = server.moduleGraph.getModuleById(resolved);
        if (mod) server.moduleGraph.invalidateModule(mod);
        server.ws.send({ type: 'full-reload' });
      };
      server.watcher.on('add', changed);
      server.watcher.on('unlink', changed);
    },
  };
}

/** Kopf von index.html aus src/site.ts: Titel, Beschreibung, canonical, Open Graph, Twitter. Immer englisch: Wer einen
 *  Link als Vorschau zeigt (Messenger, soziale Netze, Suchmaschinen), führt kein JavaScript aus und sieht nur diesen
 *  Kopf. Im Browser setzt die Seite Titel, Beschreibung und <html lang> danach in der gewählten Sprache (App.tsx). */
function siteHead(): Plugin {
  return {
    name: 'haushaltsbuch-site-head',
    transformIndexHtml(html) {
      const page = site.pageUrl.endsWith('/') ? site.pageUrl : `${site.pageUrl}/`;
      const image = page + site.ogImage;
      const meta = (key: 'name' | 'property', value: string, content: string): HtmlTagDescriptor => ({
        tag: 'meta',
        attrs: { [key]: value, content },
        injectTo: 'head',
      });
      const tags: HtmlTagDescriptor[] = [
        meta('name', 'description', site.description.en),
        { tag: 'link', attrs: { rel: 'canonical', href: site.pageUrl }, injectTo: 'head' },
        meta('property', 'og:type', 'website'),
        meta('property', 'og:site_name', 'Haushaltsbuch'),
        meta('property', 'og:locale', 'en_US'),
        meta('property', 'og:locale:alternate', 'de_DE'),
        meta('property', 'og:title', site.title.en),
        meta('property', 'og:description', site.description.en),
        meta('property', 'og:url', site.pageUrl),
        meta('property', 'og:image', image),
        meta('property', 'og:image:width', '2880'),
        meta('property', 'og:image:height', '1800'),
        meta('property', 'og:image:alt', 'The Haushaltsbuch overview on a desktop'),
        meta('name', 'twitter:card', 'summary_large_image'),
        meta('name', 'twitter:title', site.title.en),
        meta('name', 'twitter:description', site.description.en),
        meta('name', 'twitter:image', image),
      ];
      const title = site.title.en.replace(/&/g, '&amp;').replace(/</g, '&lt;');
      return { html: html.replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`), tags };
    },
  };
}

/** Am Ende von `bun run build`: übrige Platzhalter als Warnung auflisten (wie `bun run check`, aber ohne Abbruch). */
function placeholderWarning(): Plugin {
  let root = '.';
  return {
    name: 'haushaltsbuch-placeholder-warning',
    apply: 'build',
    configResolved(config) {
      root = config.root;
    },
    closeBundle() {
      const list = findPlaceholders(root);
      if (list.length === 0) return;
      console.warn(
        `\nWarnung: ${list.length} Platzhalter noch nicht ersetzt (Werte in src/site.ts, siehe README.md):\n` +
          `${formatPlaceholders(list)}\n`,
      );
    },
  };
}

export default defineConfig({
  // Relative Pfade: dist/ funktioniert in jedem Unterordner einer Website.
  base: './',
  plugins: [react(), screenFiles(), siteHead(), placeholderWarning()],
  server: { port: 5180 },
});
