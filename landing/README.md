# Landingpage Haushaltsbuch

Eine kleine Seite, die das Haushaltsbuch vorstellt, zum Beispiel im eigenen Portfolio. Sie läuft nur im Browser
(React, Vite, TypeScript, Bun) und braucht keinen Server: `bun run build` erzeugt in `dist/` fertige Dateien
(HTML, CSS, JavaScript, Schriften, Bilder), die jeder Webserver ausliefern kann.

- Texte deutsch und englisch, je nach Browser (siehe „Sprachen“); die Bildschirmfotos der App sind immer deutsch.
- Hell oder dunkel wie das System, mit eigenem Schalter in der Kopfleiste (siehe „Hell und dunkel“).
- Aufbau nach der freigegebenen Vorschau: unter 760 px wie die Handy-Fassung (ein Handy im Helden, keine Monitore in
  den Abschnitten), darüber wie die Desktop-Fassung, fließend bis 1376 px Inhaltsbreite.
- Schriften (Barlow Semi Condensed, Geist Sans, Helix Mono) liegen mit ihren OFL-Lizenzen in `public/fonts/`.
  Die Seite lädt nichts von fremden Servern und zählt nichts mit (keine Analyse, keine Cookies).
- Ein eigenes Projekt neben der App: eigenes `package.json` und `bun.lock`, keine Workspaces. `typecheck` und
  `test` im Hauptordner erfassen `landing/` nicht.

## Befehle

Alle im Ordner `landing/`. Auf dem Entwicklungsrechner jedes Kommando mit Speichergrenze starten
(`systemd-run --user --scope --quiet --collect -p MemoryMax=2G -p MemorySwapMax=0 -- timeout 300 …`, siehe
`AGENTS.md` im Hauptordner).

```bash
bun install          # Abhängigkeiten (nur React, Vite, TypeScript und Typen; Lockfile bun.lock)
bun run dev          # Entwicklung mit Neuladen, http://localhost:5180
bun run build        # prüft die Typen, baut nach dist/, listet am Ende übrige Platzhalter als Warnung
bun run preview      # dist/ lokal ansehen
bun run typecheck    # tsc --noEmit
bun run check        # listet jeden übrigen Platzhalter mit Datei und Zeile, Exit 1 solange einer übrig ist
```

Vor jedem Commit in `landing/`: `bun run typecheck` und `bun run build`.

## Platzhalter ersetzen

Alles, was nur der Besitzer weiß, steht in **`src/site.ts`** und nur dort. Seite, Titel, Beschreibung und die
Angaben für Open Graph und Twitter im Kopf von `index.html` lesen daraus (`vite.config.ts`). Solange ein Wert noch
ein Platzhalter in eckigen Klammern ist, steht er sichtbar auf der Seite, und Links auf ihn springen innerhalb der
Seite (wie in der Vorschau).

| Schlüssel | Platzhalter | Erscheint | Beispiel |
| --- | --- | --- | --- |
| `name` | `[YOUR NAME]` | Kopfleiste oben links, Held („By …“), Seitenfuß, Titel und Beschreibung (Tab, Suchmaschinen, Teilen) | `Erika Mustermann` |
| `year` | `[YEAR]` | Dachzeile im Helden, Seitenfuß | `2026` |
| `sourceUrl` | `[GITHUB LINK]` | „Source code“ in Kopfleiste, Held und Seitenfuß | `https://github.com/erika/haushaltsbuch` |
| `portfolioUrl` | `[PORTFOLIO LINK]` | Name oben links, „More projects“ im Seitenfuß | `https://erika.example/` |
| `contact` | `[EMAIL]` | „Contact“ im Seitenfuß; eine E-Mail-Adresse wird zu `mailto:` | `hallo@erika.example` oder `https://erika.example/kontakt` |
| `pageUrl` | `[PAGE URL]` | nur im Kopf von `index.html`: `canonical`, `og:url`, `og:image`, `twitter:image` (Adresse dieser Seite, mit `/` am Ende) | `https://erika.example/haushaltsbuch/` |
| `lead.en` | `[PLEASE CHECK]` (Kommentar darüber) | englische Einleitung im Helden, in der Stimme des Besitzers geschrieben | Text lesen, anpassen, dann die Kommentarzeilen mit `[PLEASE CHECK]` löschen |
| `lead.de` | `[BITTE PRÜFEN]` (Kommentar darüber) | deutsche Einleitung im Helden, ebenso (neu geschrieben, nicht aus der Vorschau) | Text lesen, anpassen, dann die Kommentarzeilen mit `[BITTE PRÜFEN]` löschen |

Ohne eigenen Platzhalter, aber bei Bedarf anzupassen: `title` und `description` in beiden Sprachen (setzen sich aus
`name` zusammen) und `ogImage` (Vorschaubild beim Teilen, Standard `screens/desktop-uebersicht.webp`).

Danach `bun run check`: „Keine Platzhalter mehr.“ heißt, die Seite kann veröffentlicht werden.

## Sprachen

Die Seite gibt es auf Deutsch und Englisch; die Bildschirmfotos bleiben deutsch wie die App. Welche Sprache gilt,
entscheidet `src/i18n.ts` beim Laden, in dieser Reihenfolge:

1. `?lang=de` oder `?lang=en` in der Adresse, z. B. `…/haushaltsbuch/?lang=en`: zum Teilen eines Links in einer
   Sprache. Übersteuert alles andere und wird nicht gemerkt; andere Werte werden übergangen.
2. Die Wahl im Umschalter **DE / EN** rechts in der Kopfleiste (zwei Knöpfe mit `aria-pressed`, jeder mit `lang`
   und seinem Namen „Deutsch“ bzw. „English“). Sie wird in `localStorage` gemerkt (`hb-landing-lang`) und gilt auch
   nach dem Neuladen. Steht `?lang=` in der Adresse, zieht der Umschalter den Wert dort mit.
3. Die Sprachen des Browsers (`navigator.languages`, sonst `navigator.language`): Die erste, die Deutsch (`de`,
   `de-DE`, `de-AT`, `de-CH` …) oder Englisch ist, entscheidet. Also Deutsch bei `fr-FR, de-CH, en`, Englisch bei
   `fr-FR, en-GB, de`.
4. Sonst Englisch.

Mit der Sprache wechseln `<html lang>`, der Titel im Tab und die Beschreibung (`<meta name="description">`).
Platz in der Kopfleiste: Unter 520 px stehen dort nur Marke, DE / EN und der Schalter Hell / Dunkel (unter 370 px
etwas enger und mit kleinerer Marke, unter 350 px ohne das Bon-Zeichen davor), zwischen 760 und 899 px Name, Marke,
„Source code“, DE / EN und der Schalter; „Features“ fehlt dort (derselbe Sprung steht direkt darunter im Helden),
„Under the hood“ und „Privacy“ kommen erst ab 1080 px dazu. Am knappsten ist es bei 760 und 1080 px auf Englisch: Ein
Name bis etwa 130 px (rund 16 Zeichen, z. B. „Erika Mustermann“) passt, ein längerer endet mit „…“.

**Vorschau beim Teilen ist englisch:** Titel, Beschreibung, Open Graph und Twitter im Kopf von `index.html` sind
englisch (`og:locale` `en_US`, dazu `og:locale:alternate` `de_DE`). Wer einen Link als Vorschau zeigt (Messenger,
soziale Netze, Suchmaschinen), führt kein JavaScript aus und sieht nur diesen festen Kopf; die Sprache wählt erst
das JavaScript im Browser. `<noscript>` zeigt beide Sätze.

**Wo die Texte stehen:** jeder Text in beiden Sprachen direkt nebeneinander, als `{ en: '…', de: '…' }`:

- `src/content.ts`: Abschnitte, Listen, Zahlen unter „Gemessen statt geschätzt“, Datenschutz und die kurzen Texte von
  Kopfleiste, Held, Reglern und Seitenfuß (`ui`),
- `src/screens.ts`: Unterzeile und Alt-Text jedes Bildschirmfotos (der Name des Bildschirms bleibt deutsch),
- `src/site.ts`: Einleitung, Titel und Beschreibung (Name, Jahr und Links gelten für beide Sprachen).

**Einen Text ändern:** die Stelle in einer der drei Dateien suchen (z. B. nach dem englischen Wortlaut) und `en`
und `de` zusammen ändern. Das Deutsche ist für deutsche Leser geschrieben, nicht Wort für Wort übersetzt; wo es um
die Bildschirmfotos geht, mit den Wörtern der App (Bon, Prüfen, Positionen, Zeitraum …). Zahlen schreibt jede
Sprache selbst (`1.3¢` / `1,3 ct`, `95%` / `95 %`). Fehlt bei einem Text eine Sprache, scheitern
`bun run typecheck` und `bun run build` (der Build prüft zuerst die Typen). Ein neuer Text kommt als neuer
Schlüssel mit beiden Sprachen dazu. Deutsch braucht oft mehr Platz: danach beide Sprachen bei 390 und 1440 px
ansehen (`?lang=de`, `?lang=en`).

## Hell und dunkel

Die ganze Seite gibt es hell und dunkel. Dunkel benutzt die Farben der App im Dunkelmodus (`web/src/styles/base.css`);
Held und Band „Design“, die hell schon dunkel sind, werden dort wie der Held der App zu einer warmgrauen Fläche mit
feinem Rand. Die Bildschirmfotos bleiben, wie sie sind (im Band „Design“ wechselt sie der eigene Regler, siehe unten).

- **Standard ist das System** (`prefers-color-scheme`). Ändert es sich, während die Seite offen ist (z. B. abends
  automatisch dunkel), zieht die Seite sofort mit.
- **Der Schalter oben rechts** neben DE / EN (ein Knopf mit `aria-pressed`, Name „Dark mode“ bzw. „Dunkles Design“)
  stellt das andere Design ein: Der Knopf gleitet von der Sonne zum Mond, die Seite blendet in 0,3 s über (bei
  reduzierter Bewegung ohne Bewegung und ohne Überblenden). Die Wahl wird in `localStorage` gemerkt
  (`hb-landing-theme`) und gilt auch nach dem Neuladen.
- **Zurück zum System:** Gemerkt wird nur eine Abweichung vom System. Wer den Schalter wieder auf das stellt, was das
  System will, folgt ab da wieder dem System (die gemerkte Wahl ist weg). Dasselbe, wenn das System nachzieht: Wer bei
  hellem System „dunkel“ gewählt hat und dessen System später auf dunkel wechselt, folgt danach wieder dem System, auch
  wenn es wieder hell wird. Eine eigene Stellung „System“ braucht es dafür nicht.
- **Kein Aufblitzen:** Ein kleines Skript im Kopf von `index.html` setzt `data-theme`, `color-scheme` und die Farbe der
  Browserleiste (`theme-color`) schon vor dem ersten Zeichnen, nach derselben Regel wie `src/theme.ts`, das danach
  übernimmt. Wer die Regel ändert, ändert beide Stellen.
- **Der Regler im Band „Design“** („Show the app in“ / „App zeigen“: Hell, Dunkel) schaltet nur die Bildschirmfotos dort
  zwischen hell und dunkel, nicht die Seite. Er beginnt im Design der Seite und fängt dort neu an, sobald jemand die
  Seite umschaltet. Jeder Bildschirm im Band gibt es als Paar (`desktop-bon` / `desktop-bon-dunkel`,
  `phone-uebersicht` / `phone-uebersicht-dunkel`, `phone-menue` / `phone-menue-dunkel`); fehlt eine Hälfte noch, bleibt
  dort die andere stehen.

Farben stehen in `src/styles/base.css` (`:root` hell, `:root[data-theme='dark']` dunkel); Kontrast im Dunkeln: Text
mindestens 6,3:1 (Nebentext im Helden), sonst 8:1 und mehr, Knopf und Zeichen im Schalter mindestens 4,2:1.

## Bildschirmfotos erneuern

Die Bilder der App sind echte Bildschirmfotos mit erfundenen Beispieldaten, als WebP in `public/screens/`:
Handy 780 × 1688 (390 × 844 bei doppelter Auflösung), Desktop 2880 × 1800 (1440 × 900, doppelt). Welche Dateien es
gibt, mit Größe, Unterzeile und Alt-Text, steht nur in `src/screens.ts`.

Erzeugt werden sie im **Hauptordner** des Repositorys (erst die Vorführdaten, dann die Fotos; mit Speichergrenze,
siehe AGENTS.md „Vorführdaten und Bildschirmfotos“):

```bash
systemd-run --user --scope --quiet --collect -p MemoryMax=2G -p MemorySwapMax=0 -- timeout 300 bun scripts/demo-data.ts --force
systemd-run --user --scope --quiet --collect -p MemoryMax=2G -p MemorySwapMax=0 -- timeout 600 bun scripts/landing-screens.ts
```

**Noch offen (Stand 2026-12-03):** Die Paare für das Band „Design“ stehen in `src/screens.ts`, aber
`desktop-bon.webp` (heller Zwilling von `desktop-bon-dunkel`) und `phone-menue-dunkel.webp` (dunkler Zwilling von
`phone-menue`) gibt es noch nicht, und `scripts/landing-screens.ts` nimmt sie noch nicht auf. Bis dahin bleibt im Band
an diesen zwei Stellen die vorhandene Hälfte stehen. Danach neu bauen, im Band beide Stellungen ansehen und die
Alt-Texte der zwei in `src/screens.ts` prüfen (sie beschreiben bisher ihr Gegenstück).

Fehlt eine Datei, zeigt der Rahmen einen ruhigen Platzhalter mit dem Namen des Bildschirms; die Seite funktioniert
also auch ohne Fotos. Welche Fotos es gibt, entscheidet `bun run build` (fehlende werden gar nicht erst angefragt):
nach neuen Fotos also neu bauen. Der Dev-Server lädt die Seite von selbst neu, sobald ein Foto dazukommt.

Die Alt-Texte und Unterzeilen (beide Sprachen) in `src/screens.ts` beschreiben die echten Fotos (Stand 2026-12-03, Stichtag 18.11.2026).
Nach neuen Fotos einmal nachsehen, ob sie noch zu dem passen, was die Fotos zeigen.

## Veröffentlichen

1. Platzhalter ersetzen, `bun run check` ohne Fund.
2. `bun run build`.
3. Den Inhalt von `dist/` in einen beliebigen Ordner der Website kopieren, z. B. nach `…/haushaltsbuch/`.

`vite.config.ts` setzt `base: './'`: Alle Pfade sind relativ, die Seite funktioniert deshalb in jedem Unterordner
und auch direkt unter der Domain. Es gibt nur diese eine Seite, keine Weiterleitungen und keinen Server-Code.
Für die Vorschau beim Teilen braucht `pageUrl` die endgültige, vollständige Adresse.

## Veröffentlichen mit GitHub Pages

Statt von Hand zu kopieren, kann GitHub die Seite veröffentlichen. Der Workflow
`.github/workflows/landing-pages.yml` läuft bei jedem Push nach `develop`, der etwas in `landing/` (oder am Workflow
selbst) ändert, und auf Knopfdruck. Er baut nur die Landingpage und lädt nur `landing/dist/` hoch; die App, ihre
Tests und `data/` fasst er nicht an. Dass die Seite dort in einem Unterordner liegt (`/<repo>/`), macht nichts:
`base: './'`.

**Einmal einrichten** (auf GitHub, durch den Besitzer des Repositorys):

1. **Settings → Pages → Build and deployment → Source:** „GitHub Actions“ wählen. Die Umgebung `github-pages` legt
   GitHub dabei selbst an. Ohne diese Einstellung scheitert der Lauf beim Schritt „GitHub Pages einrichten“
   („Get Pages site failed“).
2. **Sichtbarkeit:** Für ein privates Repository gibt es GitHub Pages nur mit einem bezahlten Plan (z. B. GitHub
   Pro); mit GitHub Free muss das Repository dafür öffentlich sein. Die Seite selbst ist in beiden Fällen öffentlich:
   Jeder mit der Adresse kann sie sehen.
3. **`pageUrl`** in `src/site.ts` auf die Adresse der Seite setzen, mit `/` am Ende:
   `https://<user>.github.io/<repo>/`, mit eigener Domain (Settings → Pages → Custom domain) diese, z. B.
   `https://www.example.org/`.

**Veröffentlicht wird nur ohne Platzhalter.** Der Workflow lässt nach `bun install --frozen-lockfile` zuerst
`bun run check` laufen. Steht noch ein Platzhalter wie `[YOUR NAME]` in `src/site.ts`, bricht er dort ab und
veröffentlicht nichts: Der Lauf ist rot, die Liste steht im Log und in der Zusammenfassung des Laufs. Erst danach
folgen `bun run typecheck`, `bun run build`, das Hochladen von `dist/` und das Veröffentlichen. Bis alle Platzhalter
ersetzt sind, endet also jeder Lauf rot (GitHub meldet das je nach Einstellung per Mail). Vorgehen: Platzhalter
ersetzen (siehe „Platzhalter ersetzen“), `bun run check` meldet „Keine Platzhalter mehr.“, committen, nach
`develop` pushen.

**Von Hand starten:** auf GitHub unter **Actions → „Landingpage auf GitHub Pages“ → Run workflow**, Branch
`develop`, oder mit `gh workflow run landing-pages.yml --ref develop`. Veröffentlichen darf GitHub standardmäßig nur
vom Standard-Branch (`develop`); ein Lauf von einem anderen Branch baut, wird aber beim Veröffentlichen abgewiesen.

**Wo die Adresse steht:** im Lauf beim Job „Veröffentlichen“ und in seiner Zusammenfassung, unter Settings → Pages
(„Your site is live at …“) und auf der Startseite des Repositorys rechts unter „Deployments“ → `github-pages`.

**Bun-Version:** Der Workflow installiert genau die Bun-Version des Entwicklungsrechners (`bun-version` in der
Workflow-Datei, derzeit `1.4.4`). Wer Bun lokal aktualisiert, ändert sie dort mit.

## Aufbau

```
index.html            Gerüst mit dem Skript für hell / dunkel; Kopf-Angaben kommen aus src/site.ts
vite.config.ts        base './', Port 5180, Kopf-Angaben, Liste der Fotos, Warnung vor Platzhaltern
scripts/              check.ts (bun run check), placeholders.ts (Suche), node.d.ts (die paar Node-Typen)
public/fonts/         Schriften und Lizenzen
public/screens/       Bildschirmfotos (WebP)
src/site.ts           Angaben des Besitzers (Platzhalter), Einleitung, Titel, Beschreibung
src/i18n.ts           Sprache wählen (Adresse, gemerkte Wahl, Browser), Typ L für Texte in beiden Sprachen
src/theme.ts          Hell oder dunkel (System, gemerkte Abweichung), dazu das Skript im Kopf von index.html
src/screens.ts        Liste der Bildschirmfotos mit Unterzeile und Alt-Text (beide Sprachen)
src/content.ts        feste Texte der Seite in beiden Sprachen
src/sections/         Kopfleiste (mit DE / EN und Hell / Dunkel), Held, Abschnitte 01–05, Technik, Datenschutz, Seitenfuß
src/Device.tsx        Rahmen für Handy, Monitor und Laptop mit Bild oder Platzhalter
src/styles/           base.css (Schriften, Tokens, Kopfleiste), devices.css, sections.css
```
