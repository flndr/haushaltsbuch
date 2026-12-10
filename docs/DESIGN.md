# Gestaltung (Richtung C „Ein Held pro Bildschirm“, Signal Amber)

Stand 2026-11-29. Der Besitzer hat Richtung C mit **Amber** als Signalfarbe gewählt (PLAN.md Abschnitt 20). Sie
löst „Kassensturz V1“ (Helix Mono überall, eckig, Graustufen) ab. Seine Kritik an der alten Handyansicht: Das
Wichtigste stand nicht zuerst, überall Erklärungen, Legenden und Filter, Helix Mono machte Fließtext zu breit, und
es fehlte eine Gewichtung. Vorlage: die statische Vorschau `mobil-c.html` mit echten Zahlen (fünf Bildschirme:
Übersicht, Bon, Prüfen, Positionen, Hochladen; nicht im Repository). Lebendes Nachschlagewerk ist die nicht
verlinkte Musterseite **`/bausteine`** (`web/src/pages/Bausteine.tsx`): jeder Baustein mit Beispieldaten in seinen
Zuständen.

Wer an der Oberfläche arbeitet, hält sich an diese Datei. Die Umsetzung steht in `web/src/styles/` (Tokens,
Bausteine, Bereiche), `web/src/ui.tsx` (Bausteine), `web/src/nav.tsx` (Kopf, Menü, Zeitraum, Seitenleiste),
`web/src/palette.ts` (Kategorienfarben) und `web/src/theme.ts` (Hell/Dunkel). Die Seiten werden in Phase 2 je
Bereich umgebaut; bis dahin tragen die alten
Seiten schon Tokens, Schriften, Rahmen und die umgestalteten gemeinsamen Bausteine, ihre eigenen Klassen aber
noch den alten Aufbau.

## Grundregeln

1. **Bunt sind nur Kategorien.** Wörtlich vom Besitzer: „die bunten farben sollten wirklich für die kategorien
   reserviert sein, sonst sieht es aus wie eine clown app.“ Alles andere ist Grund, Karte, Tinte und Grau.
2. **Amber (`--sig`) heißt ausschließlich „braucht dich“:** zu prüfen, offen, Datum fehlt, Fehler im Ablauf. Es
   steht **immer mit „!“ und Text**, nie als bloßer Punkt – sonst verwechselt man es mit Backwaren (`#E9A600`,
   1,3:1 gegen Amber) oder Vorräte (`#FF9442`, 1,4:1). Einzige Ausnahme: der Prüfen-Zähler am Menüknopf und am
   Zeichen „Prüfen“ der eingeklappten Seitenleiste (Zahl im Amber-Kreis; die Zahl ist das Zeichen, der Text steht im
   `aria-label` und im Menü bzw. in der aufgeklappten Leiste regelgerecht mit „!“). Amber nie für Schmuck, Auswahl
   oder „ok“.
3. **Pro Bildschirm genau ein Held:** eine dunkle Karte ganz oben mit einer Zahl und einem Satz (Ausgaben des
   Monats, Betrag des Bons, die Frage beim Prüfen, „Bon fotografieren“). Alles darunter ist deutlich leiser:
   kleine Kacheln, Listen, Aufklapper. Darf es eine Aufgabe geben, steht sie als Signal-Aktion direkt darunter.
4. **Erklärungen hinter „i“:** Rechenwege, Legenden und Hinweise stehen in einem Sheet hinter dem „i“-Knopf,
   nicht auf der Seite.
5. **Filter in Sheets:** Suche und Schnellabfragen auf der Seite, alle übrigen Filter im Sheet hinter dem
   Filterknopf (am Desktop auch als Seitenleiste).
6. **Details eingeklappt:** Angaben, Fotos, API-Kosten, Verlauf und Ähnliches unter einem Aufklapper („Details“,
   „Mehr“); lange Listen zeigen die ersten Zeilen und „Alle 23 Positionen“.
7. **Status nie nur über Farbe:** immer Zeichen und Text (Tabelle „Status“). **Gestrichelt heißt überall
   „unsicher“** – gestrichelte Rahmen nie zur Dekoration.
   **In Balken und Säulen nie gestrichelt, gepunktet oder schraffiert** (Besitzer, 2026-12-02): Hochrechnung und
   Unsicheres sind dort eine durchgehende, **hellere Tönung derselben Farbe**
   (`color-mix(in srgb, <Farbe> 45%, var(--card))`, beim Aufsatz der Übersicht 22 % Tinte), immer mit Text daneben
   oder in der Legende. Gestrichelte Linien in Liniendiagrammen und gestrichelte Kennzeichen außerhalb von
   Diagrammen bleiben.
8. **Weich und ruhig:** runde Ecken (Held 24 px, Karten 18 px, Knöpfe als Pillen), keine Schatten außer dem feinen
   Rand des Helden im Dunkelmodus, keine Verläufe. Barrierefreiheit ist dem Besitzer nicht wichtig, Optik geht
   vor; die Regeln aus AGENTS.md gelten trotzdem (echte `button`/`a`/`label`, Tippflächen ≥ 44 px, keine Emojis).

## Schrift

Drei Familien, alle selbst gehostet unter `web/public/fonts/` mit je einer Lizenzdatei (SIL Open Font License
1.1). **Keine Google Fonts und keine anderen externen Dienste.**

| Rolle | Token | Familie | Dateien | Wofür |
| --- | --- | --- | --- | --- |
| Anzeige | `--f-display` | Barlow Semi Condensed 500/700 | `BarlowSemiCondensed-Medium/-Bold.woff2`, `BarlowSemiCondensed-OFL.txt` | Überschriften, große Zahlen im Helden, Kachelbeträge, Titel von Sheets und Abschnitten, „!“ im Kreis |
| Text | `--f-text` | Geist Sans 400–700 | `GeistSans-Regular/-Medium/-SemiBold/-Bold.woff2`, `GeistSans-OFL.txt` | Fließtext, Knöpfe, Chips, Unterzeilen, Formulare (Grundschrift von `body`) |
| Zahlen | `--f-num` | Helix Mono 400/500/700 | `HelixMono-*.woff2`, `HelixMono-OFL.txt` | **nur** Beträge in Listen (`.r-amt`) und Bon-Text, wie er gedruckt ist; dazu die Druckausgabe |

- `@font-face` mit `font-display: swap` in `styles/base.css`; `index.html` lädt Geist 400 und 500, Barlow 700
  und Helix 500 vor.
- Ersatz: `'Arial Narrow', system-ui` (Anzeige), `system-ui, -apple-system, 'Segoe UI'` (Text),
  `ui-monospace, SFMono-Regular, Menlo` (Zahlen).
- Geprüft per Render-Test in Chromium (Breite mit zwei verschiedenen Ersatzschriften gleich = Zeichen
  vorhanden): ä ö ü Ä Ö Ü ß € „ “ – − · × … ½ in allen neun Schnitten.
- Größen (Vorlage, Handy): große Zahl im Helden 80 px (schrumpft mit der Stellenzahl, Cents 0,44 em),
  Abschnittskopf 23 px, Sheet-Titel 24 px, Kachelbetrag 29 px (klein 23 px), Text 15 px, Unterzeilen 12,5 px,
  Beträge in Listen 14 px Helix 500 mit `letter-spacing: -0.03em`. Eingabefelder 16 px (sonst zoomt iOS Safari).
- `--font` ist ein Rest der alten Gestaltung (= `--f-num`) für noch nicht umgebaute Stellen und `druck.css`.

## Tokens (CSS-Custom-Properties in `styles/base.css`)

### Flächen, Schrift, Linien

| Rolle | Token | Hell | Dunkel | Verwendung |
| --- | --- | --- | --- | --- |
| Grund | `--bg` | `#F1F1EE` | `#0E0E0E` | Seitengrund, Kopf (90 % deckend mit Unschärfe), Panels, Seitenleiste |
| Karte | `--card` | `#FFFFFF` | `#1B1B1B` | Karten, Listen, Aufklapper, Chips, Suchfeld, Sheets |
| Karte-2 | `--card-2` | `#E7E7E3` | `#2A2A2A` | Fläche auf Grund oder in einer Karte: „Mehr zeigen“, Spur des Segment-Umschalters, Info-Abzeichen |
| Tinte | `--ink` | `#111111` | `#F2F2F2` | Text, Hauptknopf, gewählte Chips, Kamera-Knopf |
| Nebentext | `--ink-2` | `#474747` | `#C4C4C4` | Satz im Helden, Links rechts im Abschnittskopf |
| leise | `--muted` | `#737373` | `#8C8C8C` | Unterzeilen, Pfeile, „i“, Bezeichnungen |
| Linie | `--line` | `#E4E4E0` | `#262626` | Trenner in Karten und Listen |
| Linie-2 | `--line-2` | `#CFCFCA` | `#3B3B3B` | Rahmen von Suchfeld, Chips und Feldern, Griff des Sheets, offene Stücke im Fortschritt |
| Druck | `--press` | `#E9E9E5` | `#252525` | gedrückt / Hover |
| Abdunkeln | `--scrim` | Schwarz 38 % | Schwarz 60 % | hinter Sheets |
| Nicht bevorzugt | `--hl-not` | `#787878` | `#787878` | Fläche „Nicht bevorzugt“ (Gesundheit): Felder, Balken, Säulen im Verlauf |

Kontraste (WCAG): Tinte 16,7:1 (hell) / 17,2:1 (dunkel), Nebentext 8,2:1 / 11,1:1, leise 4,2:1 auf dem Grund
und 4,7:1 auf Karten (hell) bzw. 5,7:1 / 5,1:1 (dunkel). `--hl-not` gegen Karte 4,4:1 / 3,9:1, Grund 3,9:1 /
4,4:1, Tinte 4,3:1 / 3,9:1, Held 4,3:1 / 3,4:1 – also klar getrennt von Fläche und von „Bevorzugt“ (Tinte), auch
im umgekehrten gewählten Knopf.

### Held

| Token | Hell | Dunkel | |
| --- | --- | --- | --- |
| `--hero` | `#111111` | `#282826` | Fläche |
| `--hero-ink` / `--hero-ink-2` | `#FFFFFF` / `#B3B3B3` | `#F2F2F2` / `#A9A9A4` | Schrift (18,9 / 9,0 bzw. 13,2 / 6,3:1) |
| `--hero-line` / `--hero-fill` | Weiß 16 % / 10 % | Weiß 14 % / 8 % | Trenner, Flächen im Helden („Summe stimmt“) |
| `--hero-btn` / `--hero-btn-ink` | `#FFFFFF` / `#111111` | `#F2F2F2` / `#111111` | Hauptknopf im Helden |
| `--hero-edge` | – | Weiß 18 % | 1,5-px-Rand innen |

**Held im Dunkelmodus (Entscheidung 2026-11-29):** Die Vorlage hatte einen hellen Helden (`#F2F2EE`). Verglichen
wurden auf der Musterseite und am Bon (Aufnahmen 390 px): hell `#F2F2EE` bzw. gedämpft `#E6E6E1`, stärker
gedämpft `#CFCFC9`, dunkle Karte `#2C2C29` ohne Rand und dunkle Karte `#282826` mit hellem Rand. Die hellen
Varianten wirken auf dem schwarzen Grund wie eine Lampe; gewählt ist **die dunkle Karte mit feinem hellem Rand** –
sie ist die hellste Fläche ohne Farbe, die große Zahl und der Rand machen sie zum Helden, und sie blendet nachts
nicht. Wer das ändern will, ändert nur die `--hero*`-Werte der beiden Dunkel-Blöcke.

**Rollen im Helden:** `.hero-card` (und das ältere `.inverse`) setzt `--bg`, `--card`, `--ink`, `--ink-2`,
`--muted`, `--line`, `--press` und die alten Linienrollen auf die Werte des Helden. Kinder benutzen ganz normal
`var(--ink)` usw.; Knöpfe, Chips und „i“ kehren sich so von selbst um. Wer eine neue Rolle einführt, setzt sie
dort mit. Sheets liegen per Portal in `<body>` und erben die Heldenfarben nie.

### Signal

| Token | Wert | |
| --- | --- | --- |
| `--sig` | `#FFC21A` (beide Modi) | Fläche „braucht dich“ |
| `--sig-ink` | `#1A1300` | Schrift und „!“-Kreis darauf (11,4:1) |
| `--sig-mark` | Amber 55 % (dunkel 60 %) | Markierung auf einem Foto-Ausschnitt (nur mit bekannter Lage der Zeile, PLAN.md Abschnitt 21) |

### Maße

| Token | Wert | |
| --- | --- | --- |
| `--r-xl` / `--r-lg` / `--r-md` / `--r-sm` / `--r-pill` | 24 / 18 / 14 / 8 / 999 px | Held / Karte, Kachel, Liste, Signal-Aktion / kleine Kachel, Feld / Marke / Knopf, Chip |
| `--gutter` | 16 px, ab 900 px `clamp(16px, 3vw, 40px)` | Seitenrand |
| `--tap` | 44 px | Mindestgröße jeder Tippfläche |
| `--hd-h` | 56 px, ab 1024 px 64 px | Kopf ohne Safe-Area (klebende Leisten der Seiten rechnen damit) |
| `--sb-w` / `--sb-w-closed` | 272 / 76 px | Seitenleiste aufgeklappt / eingeklappt (ab 1024 px) |
| `--bw` / `--bw-s` | 2 / 1,5 px | Rahmen von Knöpfen und „unsicher“ / Chips, Suchfeld, kleine Marken |
| `--s-1` … `--s-10` | 4 … 40 px | Abstände im 4er-Raster |

### Alte Rollen (bis zum Umbau)

Die Kassensturz-Seiten benutzen noch `--surf`, `--hover`, `--ink-hover`, `--ink-press`, `--hatch`, `--line-box`,
`--line-rule`, `--line-control`, `--line-quiet`, `--off`, `--off-line`, `--fs-*`, `--hero-size`
(frühere große Zahl; `--hero` ist jetzt die Farbe des Helden), `--h1`, `--bar`, `--tile-*` und die Rohwerte
`--g-*` (gedrückte, gefüllte Bedienelemente). Sie sind auf die neuen Werte abgebildet (`--surf` = Karte-2,
`--line-box` = Linie-2, Abschnittslinien `#A6A6A1` / `#5E5E5E` …). Neue Teile benutzen nur die Tokens oben; wer eine
Seite umbaut, entfernt dort die alten Rollen.

## Hell und Dunkel

- Hell steht auf `:root`. Dunkel kommt aus `@media (prefers-color-scheme: dark)` (nur ohne `data-theme="light"`)
  **und** aus `:root[data-theme="dark"]` – beide Blöcke enthalten dieselben Werte und müssen gemeinsam geändert
  werden. `color-scheme` wird je Modus gesetzt.
- Die Wahl „System | Hell | Dunkel“ steht auf der Seite **Einstellungen** (`/einstellungen`, siehe „Seitenaufbau“)
  als `Segmented` (`THEME_OPTIONS`, `useThemeChoice` in `ui.tsx`) mit dem Satz „„System“ folgt der Einstellung des
  Geräts.“ und gilt sofort. Die Anmeldeseite behält den kleinen Umschalter `ThemeSwitch` in ihrem Fuß (wer nicht
  angemeldet ist, erreicht die Einstellungen nicht); sonst gibt es keinen Seitenfuß mehr. Gespeichert in
  `localStorage` unter `hb-theme` (`theme.ts`, „System“ löscht den Eintrag), jeder Zugriff in `try/catch`.
- `index.html` setzt die gespeicherte Wahl vor dem ersten Zeichnen und hat zwei `<meta name="theme-color">`
  (Hell `#F1F1EE`, Dunkel `#0E0E0E`); `theme.ts` (`THEME_COLOR`) hält sie bei fester Wahl gleich. Der
  Fotobetrachter färbt sie, solange er offen ist, schwarz.

## Stylesheets und Bereiche

`web/src/styles/`, eingebunden in `main.tsx` in fester Reihenfolge (sie entscheidet bei gleich starken Regeln):
erst `base.css`, dann die Bereiche. Jede Seite importiert zusätzlich ihren Bereich (zeigt, wem er gehört).

| Datei | Inhalt | Seiten und Bausteine |
| --- | --- | --- |
| `base.css` | Schriften, Tokens, Grundelemente, App-Rahmen (Kopf `hd-*`, Panel `pn-*`, Zeitraum `sp-*`, Seitenleiste `sb-*`, Beispiele der Musterseite `b-*`), gemeinsame Bausteine (alle Klassen unten), Status, Kategorien-Tags und -Auswahl, Gesundheits-Felder und -Auswahl, Nachtragen (`.hl-fill*`), Unsicher (`.unsure-*`, `.suggest`), Tabellen (`.data-table`), Fotobetrachter (`.pv-*`), Anmeldung, Einstellungen (`.st-*`) | `main.tsx`, `nav.tsx`, `ui.tsx`, `health-ui.tsx`, `photo-viewer.tsx`, `pages/Bausteine.tsx`, `pages/Einstellungen.tsx` |
| `uebersicht.css` | Übersicht, Gesundheit, Prognosen (früher `forecast.css`, Klassen `fc-*`), Trend-Graph (`ht-*`) | `pages/Dashboard.tsx`, `pages/Gesundheit.tsx`, `pages/Prognosen.tsx`, `forecast-ui.tsx`, `health-trend.tsx` |
| `bon.css` | Bon-Liste, Bon, Detail einer Position, Hinweise am Bon (`receipt-checks.tsx`, auch in „Prüfen“ gezeigt), Bausteine langer Bons (Zeilenleiste, Nahtstelle, Gegenüberstellung, Dialog „Mit anderem Bon zusammensetzen“) | `pages/Receipts.tsx`, `pages/Receipt.tsx`, `pages/PositionDetail.tsx`, `receipt-checks.tsx`, `parts-ui.tsx` |
| `pruefen.css` | Prüfliste, Karte „Gehören diese Fotos zu einem Bon?“ (`.join-card`) | `pages/Review.tsx`, `JoinCard`/`JoinsSection` |
| `positionen.css` | Seite „Positionen“ (Schnellabfragen `.quick`, Summenleiste `.total-bar`, `pos-*`) | `pages/Positionen.tsx` |
| `hochladen.css` | Hochladen, Warteschlange, „Aus mehreren Fotos“ (`.joins`, `.join-item`), Eintrag „Gesundheit nachtragen“ | `pages/Upload.tsx`, `pages/Queue.tsx`, `QueueJoins`, `HealthFillQueueEntry` |
| `../druck.css` | Druckausgabe (unverändert, siehe unten) | `pages/Druck.tsx` |

**Regeln für den Umbau (Phase 2):** Jeder Bereich ändert nur seine eigene Datei und seine Seiten. Fehlt ein
gemeinsamer Baustein oder braucht er eine neue Variante, kommt er nach `base.css` und `ui.tsx` (abgesprochen, nicht
nebenbei); eine nur für eine Seite nötige Anpassung eines Bausteins gehört als Regel mit Seitenklasse in die
Bereichsdatei. Alte Klassen, die nach dem Umbau niemand mehr benutzt, löscht der Bereich mit.

## Bausteine (`ui.tsx`, Klassen in `styles/base.css`)

Neue Bausteine (Musterseite `/bausteine`):

| Baustein | Klassen | Zweck und Gebrauch |
| --- | --- | --- |
| `.view` (`.view-wide`) | `.view`, `.sec` | Spalte einer umgebauten Seite: bis 720 px breit (wide 1200), Abstand 10 px zwischen Karten; `.sec` ist ein Abschnitt (16 px mehr Abstand nach oben, Kinder 8 px untereinander) |
| `Hero` | `.hero-card`, `.hero-top`, `.hero-label`, `.hero-pick`, `.hero-end`, `.hero-big`, `.hero-sent`, `.hero-fill` | **Held**: oben links `top` (`.hero-label` mit dem Zeitraum in Worten, z. B. „Ausgaben im Dezember“ – den Zeitraum ändert nur der Kopf –, oder ein `.hero-pick` mit Pfeil, der ein Sheet öffnet), oben rechts das „i“ (`info={{ title, content }}`), davor optional `end` (runde `.icon-btn`, leise wie das „i“; zurzeit nicht benutzt), große Zahl `amount` (Cent; schrumpft per Container-Abfrage mit der Stellenzahl), als `children` der Satz `<p className="hero-sent">` mit `<b>` für die Zahl darin; `.hero-fill` = Fläche im Helden („Summe stimmt“). Knöpfe darin kehren sich um |
| `Amount`, `splitAmount` | `.amount` | Betrag mit kleinen Cents: „1.037“ groß, „,30 €“ in `<small>`; Größe vom Umfeld |
| `InfoButton` | `.ibtn` | „i“ im Kreis (44-px-Tippfläche), öffnet ein Sheet mit Titel und Inhalt |
| `Sheet` | `.sh`, `.sh-side`, `.sh-grab`, `.sh-head`, `.sh-title`, `.sh-done`, `.sh-body`, `.sh-foot`, `html.sh-open` | **Sheet**: `open`/`onClose`, `title`, `foot` (z. B. „Zurücksetzen“ + Hauptknopf „286 Positionen zeigen“), `side`. Am Handy von unten (Griff, Titel, „Fertig“, höchstens 88 % hoch, Safe-Area unten), ab 761 px Dialog in der Mitte (560 px) oder mit `side` Seitenleiste rechts (420 px). Natives `<dialog>` mit `showModal()` per Portal in `<body>`: Fokus bleibt drin, Esc, „Fertig“ und Tippen daneben schließen, der Fokus geht zurück, die Seite dahinter scrollt nicht. Inhalt wird nur gezeichnet, solange offen. `onClose` muss `open` zurücksetzen |
| `SignalAction` | `.act`, `.act-n`, `.act-t`, `.act-title`, `.act-sub`, `.act-go` | **Signal-Aktion**: die eine Aufgabe unter dem Helden. Amber, Zahl groß, „!“ und Titel („Zu prüfen“), Unterzeile („Discount Nord, 24.11.: Datum und 7 Zeilen“), runder Pfeil. Link (`to`) oder Knopf |
| `SignalTag`, `Bang` | `.sigtag`, `.kick`, `.bang` | **Signal-Marke**: Amber mit „!“ im Kreis und Text; `sm` in Listen („prüfen“, „Datum fehlt“), `md` im Helden („Unsicher gelesen“). `Bang` allein steht in Amber-Kacheln und -Titeln |
| `SectionHead` | `.sec-h`, `.lnk` | **Abschnittskopf**: Überschrift (Barlow 23 px), optional leise Zahl (`count`), rechts Link mit Pfeil (`link`) oder eigene Aktion (`action`, z. B. ein `InfoButton`) |
| `Tile` | `.tiles`, `.tiles-s`, `.tile`, `.tile.cat`, `.tile-none`, `.tile-sig`, `.tile-name`, `.tile-foot`, `.tile-amt`, `.tile-pct`, `.tile-dots` | **Kachel**: Name oben, Betrag unten (Barlow, kleine Cents), rechts `side` (Anteil). Mit `look` Fläche in der Kategoriefarbe, unklassifiziert gestrichelt mit „?“; `signal` = Amber mit „!“; `dots` = Farbpunkte („5 weitere“); sonst Karte. Raster `.tiles` zweispaltig am Handy, ab 761 px automatisch; `.tiles-s` kleine Kacheln |
| `Dot` | `.dot`, `.dot-none`, `.dot-excluded` | Farbpunkt der Kategorie (10 px), nur neben ihrem Namen; unklassifiziert gestrichelt, ausgeschlossen schraffiert. **Nie** für Amber |
| `Row` | `.list`, `.row`, `.row-plain`, `.r-name`, `.r-sub`, `.r-amt`, `.group-h` | **Liste und Zeile**: Karte mit Zeilen (`<ul className="list"><li><Row …/>`), Farbpunkt (`look`, `null` = unklassifiziert, weglassen = ohne Punkt), Name, Unterzeile, Betrag in Helix Mono rechts, darunter klein `amountSub`. Mit `to` Link, mit `onClick` Knopf (gedrückt grau über die volle Breite). `.group-h` = Kopf einer Gruppe (Tag und Tagessumme) |
| – | `.card`, `.card-pad` | **Karte** (18 px rund) für alles andere |
| `Disclosure` | `.acc`, `.acc-t`, `.acc-s`, `.acc-body` | **Aufklapper**: `<details>` mit Titel, leiser Angabe rechts und Pfeil; mehrere untereinander in `<div className="acc">` |
| `MoreButton` | `.more-btn` | „Alle 23 Positionen“ / „Weniger zeigen“ unter einer Liste |
| `FilterChip`, `RemovableChip` | `.chips`, `.chip-set`, `.chip`, `.chip-box`, `.chip-count`, `.chip-remove`, `.f-grp`, `.f-label` | **Chips**: Pille auf Karte, gewählt Tinte mit Haken. Mit Kategorie ein Farbkreis, gewählt mit Haken darin. `.chips` = Reihe der Schnellabfragen, scrollt am Handy seitlich bis an den Rand; `.chip-set` bricht um (Filter im Sheet, Gruppen `.f-grp` mit Überschrift `.f-label`) |
| `SearchField`, `FilterButton` | `.search-row`, `.search`, `.search-clear`, `.fbtn`, `.fbtn-n` | **Suchfeld** (16 px, Lupe, „leeren“, `onChange`/`onSubmit`) und daneben der **Filterknopf** in Tinte mit Zahl aktiver Filter (Info, kein Amber) |
| `Steps` | `.steps` | **Fortschritt in Stücken** („3 von 8“): erledigt Tinte, jetzt mittelgrau, offen hell – bewusst ohne Amber (ein Stück ist ein bloßer Balken) |
| `AppHeader`, `MenuButton` (`nav.tsx`) | `.hd`, `.hd-in`, `.hd-menu`, `.hd-ring`, `.hd-mid`, `.hd-span`, `.hd-step`, `.hd-pick`, `.hd-name`, `.hd-fill`, `.hd-end`, `.hd-cam`, `.nav-count` | **Kopf** jeder Seite (zeichnet das Layout, siehe „Seitenaufbau“): Menüknopf mit Prüfen-Zähler (Zahl im Amber-Kreis oben rechts) und drehendem Bogen um den Knopf, solange Fotos gelesen werden (`.hd-ring`, Bogen in Tinte auf einer Spur in `--line-2`; beides zugleich möglich), Zeitraum „‹ Dezember 2026 ⌄ ›“ (‹ › aus = `--line-2`), Name der Seite, Kamera |
| `PageHeader` (`nav.tsx`) | `.hd-back`, `.hd-end` | Weg zurück und Knöpfe einer Unterseite **im Kopf** (Portal in die Plätze des Kopfs): `back={{ to, label, aria }}` („‹ Bons“, „‹ Positionen“), `end` (Mehr, Blättern; `.icon-btn`, 44 px rund) |
| `MenuPanel`, `PeriodPanel` (`Panel` in `nav.tsx`) | `.pn`, `.pn-head`, `.pn-x`, `.pn-title`, `.pn-body`, `.pn-nav`, `.pn-lbl`, `.pn-list`, `.pn-row`, `.pn-run`, `.pn-cam`, `.pn-now`, `.pn-anchored`; `.sp`, `.sp-q`, `.sp-year`, `.sp-ybtn`, `.sp-grid`, `.sp-m`, `.sp-form` | **Panel** (natives `<dialog>`, von links, ab 600 px 420 px breit): Kreuz an der Stelle des Menüknopfs, Titel in der Mitte. Zeilen 52 px in Karten, aktuell in Tinte (`aria-current="page"` bzw. `aria-pressed`). Zeitraum: „Gewählt“, Schnell, Monate nach Jahr (Kacheln mit Betrag in Helix, „läuft“), eigener Zeitraum; ab 1024 px als Kasten unter dem Kopf (`.pn-anchored`, Karte, 760 px, zwei Spalten, „Fertig“). Kästen im Panel in `--pn-box` (Karte auf Grund, Karte-2 im Kasten) |
| `Sidebar` (`nav.tsx`) | `.sb-slot`, `.sb`, `.sb-closed`, `.sb-over`, `.sb-scrim`, `.sb-top`, `.sb-brand`, `.sb-toggle`, `.sb-lbl`, `.sb-rule`, `.sb-row`, `.sb-run`, `.sb-badge`, `.sb-spin`, `.sb-bang`, `.sb-foot` | **Seitenleiste** ab 1024 px: aufgeklappt Marke, Knopf zum Einklappen, Gruppen wie im Menü (Pillen 44 px), Einstellungen unten; eingeklappt nur Zeichen mit Zahl im Amber-Kreis (Prüfen), „!“ in Amber (Fehler der Warteschlange) oder kleinem Bogen (liest), Namen als `title`/`aria-label` |
| – | `.appbar-back` | Knopf „‹ Zurück“ mit Text (Prüfen: zur zuletzt zurückgelegten Frage) |
| `InfoList` | `.info-list` | Angaben als Liste (Bezeichnung leise links, Wert rechts; `.num` fett ohne Umbruch) in Info-Sheets und unter „Details“; `.sh-p` = Absatz in einem Sheet |

Umgestaltete Bausteine (gleiche Namen und Schnittstellen wie vorher):

| Baustein | Klassen | Gestaltung jetzt |
| --- | --- | --- |
| Knöpfe | `.btn`, `.btn-primary`, `.btn-big`, `.btn-small`, `.btn-icon`, `.btn-quiet`, `.btn-hint`, `.link-button` | Pillen, Geist 500/600 15 px. **Zweitknopf** `.btn` Umriss 2 px in Tinte, **Hauptknopf** `.btn-primary` Fläche in Tinte; `.btn-big` volle Breite, 54 px, 16 px rund (Fuß eines Sheets, Antworten, Kamera); `.btn-hint` Amber mit „!“. Auf dem Helden kehren sich alle um |
| Formulare | `.input`, `.select`, `.select-wrap`, `.field`, `.field-label`, `.field-error`, `.check`, `.form-grid`, `.input-inline` | Karte mit 1,5-px-Rand in Linie-2, 14 px rund, Fokus Tinte; ungültig Rand in Amber, dazu immer `.field-error` mit „!“ und Text. Bezeichnung `.field-label` leise ohne Versalien (Geist 600 13,5 px in `--muted`, wie `.f-label`); Prüfen und Positionen setzen sie etwas leichter (500 13 px) |
| Tabelle | `.data-table` | Kopf leise ohne Versalien (Geist 600 12,5 px in `--muted`) mit 1 px `--line-2` darunter, Zeilen mit 1 px `--line` dazwischen, unter der letzten keine (sonst stünde sie am Rand der Karte); kein Hover, Zeilen sind nicht anklickbar (Positionen unterstreicht stattdessen den Link der Zeile). Unter 700 px Zeilen als Blöcke ohne Kopf. API-Kosten am Bon (`.api-cost-table`), Positionen ab 1100 px (`.pos-table`, mit eigener Summenzeile) |
| `Segmented` | `.segmented`, `.segmented-sm` | Spur in Karte-2, Segmente als Pillen, gewählt Tinte |
| `Badge`, `Mark`, `StepMark`, `ReadBadge`, `KindBadge` | `.badge-*`, `.mark-*`, `.read-ok`, `.icon-spin` | siehe „Status“; Marken 6 px rund, Zeichen rund |
| `ErrorBox`, `Empty`, `Loading` | `.alert`, `.empty`, `.empty-title`, `.loading` | Fehler als Karte mit Amber-„!“; Leerzustand als Karte mit Barlow-Titel und Handlung |
| `CategoryTag`, `ExcludedTag`, `CategorySwatch`, `CategorySelect` | `.cat-tag`, `.cat-swatch`, `.cat-pick*` | Fläche in Kategoriefarbe, 6 px rund bzw. als Pille (Auswahl an der Zeile), Geist 600 |
| `UnsureTag`, `SuggestButton`; `HealthUnsureTag`, `HealthSuggestButton`, `HealthSelect`, `HealthSwatch`, `HealthTag` | `.unsure-tag`, `.suggest`, `.suggest-take`, `.hl-pick*`, `.hl-swatch`, `.hl-tag`, `.hl-choice` | **unsicher bleibt gestrichelt mit „?“**, dazu „Vorschlag“; Knopf zum Übernehmen 14 px rund, „Übernehmen“ als Pille in Tinte |
| `PageHead`, `HeroAmount` | `.page-head`, `.h1`, `.hero-amount`, `.hero-num` | alte Seitenköpfe und Summen, jetzt in Barlow; umgebaute Seiten nehmen stattdessen `Hero`. `PageHead` steht nur noch auf der Seite 404: Zeile darüber leise ohne Versalien, keine Linie darunter |
| `Icon` | `.icon` | Strich-Icons mit runden Enden (24er: Navigation und Aktionen, neu `home`, `review` als Liste mit Haken, `filter`, `more`, `check`, `gear` (Zahnrad mit sechs Zähnen, Einstellungen), `menu` (drei Striche), `health` (Blatt), `forecast` (Kurve mit Pfeil), `sidebar`/`sidebarOpen` (Leiste ein- bzw. ausklappen); 16er: Statuszeichen) |
| `openPhotoViewer` | `.pv*` | Fotobetrachter (PLAN.md Abschnitt 17): in beiden Modi schwarz, Titel in Geist ohne Versalien. Alle Knöpfe sind Zweitknöpfe (`.btn.btn-icon`, Umriss, rund); Zoom (− 100 % +, `.pv-zoomgroup`) und ab 700 px Zurück/Weiter (`.pv-nav`) sind je eine Pille mit diesem Umriss, die Knöpfe darin ohne eigenen Rand mit Fokusring innen. Fotos, die ihn öffnen, sind `<button>` mit `cursor: zoom-in`. Beim Schließen geht der Fokus zurück an den Auslöser, der Ring aber nur nach der Tastatur (`focusVisible`; Safari zeigt ihn sonst auch nach Tippen) |

## Status ohne Farbe

| Bedeutung | Form | Baustein / Klasse |
| --- | --- | --- |
| stimmt, sicher („Summe stimmt“, „sicher“) | Fläche in Tinte mit Haken (Marke rund, Abzeichen 6 px rund) | `<Badge tone="ok">`, `<Mark tone="ok">`, `.hero-fill` mit `.mark-ok` |
| unsicher | **gestrichelter** Rahmen mit „?“ | `<Badge tone="uncertain">`, `<Mark tone="uncertain">`, `UnsureTag`, `.tile-none`, `.dot-none` |
| nicht lesbar | gestrichelter Rahmen mit „✕“ | `tone="unreadable"` |
| braucht dich („Datum fehlt“, „doppelt?“, Summe weicht ab, Fehler im Ablauf, zu prüfen) | **Amber mit „!“ und Text** | `<Badge tone="hint">`, `<Mark tone="hint">`, `SignalTag`, `SignalAction`, `Tile signal`, `.btn-hint`, `ErrorBox` |
| reine Info („Rabatt“, „4 Positionen“) | Fläche Karte-2 ohne Zeichen | `tone="neutral"` |
| wartet / läuft (Warteschlange, Nachtragen) | Ring in Linie-2 mit Punkten / Ring in Tinte mit drehendem Bogen | `StepMark` (`.mark-wait`, `.mark-run`); der Bogen dreht sich überall über `.icon-spin` |

Die Zeichen sind kleine Inline-SVGs aus `ICONS` in `ui.tsx` (`ok`, `question`, `bang`, `cross`) bzw. das „!“ in
Barlow (`.bang`), keine Emojis. Zu jedem Zeichen gehört sichtbarer Text. Neue Status-Arten nicht erfinden.

## Kategorienfarben (`web/src/palette.ts`)

Jede Kategorie hat eine Fläche und eine Schriftfarbe für Text auf dieser Fläche, getrennt für Hell und Dunkel.
Schlüssel ist `category.key`.

```ts
categoryColors({ key?, name, color })  // { light: {bg, fg}, dark: {bg, fg} }
categoryStyle(cat)                     // Inline-Stil mit --cat-bg-l/-fg-l/-bg-d/-fg-d
categoryKeyOf(cat), CHART_ORDER, PALETTE, readableOn(bg), contrastRatio(a, b)
```

Auflösung: per `key`, sonst per Name (die neun bisherigen Namen in der Datenbank), sonst die Farbe aus der
Datenbank (dann Schrift Weiß oder Schwarz nach Kontrast). In der Oberfläche nie `category.color` direkt verwenden,
sondern `categoryLookup()` aus `format.ts` (liefert `CategoryLook` mit `style`, `unclassified`, `excluded`, `rank`)
oder `categoryStyle()`.

**So wird gefärbt:** Das Element bekommt die Klasse `cat` und den Stil aus `categoryStyle()` bzw. `look.style`;
das Stylesheet setzt daraus `--cat-bg` (Fläche) und `--cat-fg` (Schrift) passend zum Modus. Das sind die
Kategorie-Tokens – die Farbwerte stehen nur in `palette.ts`, nie im CSS. Die Bausteine nehmen den `CategoryLook`
direkt: `Tile look`, `Dot look`, `Row look`, `FilterChip category`, `CategoryTag look`.

In Richtung C sind Kategorien **Flächen** (Kacheln der Übersicht, kleine Kacheln am Bon) und **Farbpunkte** vor
Zeilen und in Chips. Eine Fläche trägt immer ihren Namen, ein Punkt steht immer neben dem Namen (in der Zeile in
der Unterzeile, im Chip als Text). Amber ist keine Kategorie und erscheint nie als Punkt oder Fläche ohne „!“.

### Palette und Kontrast (Text auf Fläche, WCAG)

| key | Kategorie | Bereich | Hell Fläche / Text | Kontrast | Dunkel Fläche / Text | Kontrast |
| --- | --- | --- | --- | --- | --- | --- |
| `obst-gemuese` | Obst & Gemüse | Lebensmittel | `#127A2A` / `#FFFFFF` | 5,46 | `#18772F` / `#FFFFFF` | 5,65 |
| `fleisch-fisch` | Fleisch & Fisch | Lebensmittel | `#C8312F` / `#FFFFFF` | 5,34 | `#C23633` / `#FFFFFF` | 5,43 |
| `milch-eier` | Milchprodukte & Eier | Lebensmittel | `#2566C8` / `#FFFFFF` | 5,51 | `#2F69CB` / `#FFFFFF` | 5,24 |
| `backwaren` | Backwaren | Lebensmittel | `#E9A600` / `#2A1C00` | 7,84 | `#C69512` / `#1E1500` | 6,63 |
| `suesses-snacks` | Süßes & Snacks | Lebensmittel | `#F08CB6` / `#3A0A22` | 7,33 | `#DA729F` / `#2E0618` | 5,96 |
| `getraenke` | Getränke | Lebensmittel | `#3CCBA5` / `#00261C` | 7,94 | `#25AA88` / `#00201A` | 5,88 |
| `vorraete-fertiges` | Vorräte & Fertiges | Lebensmittel | `#FF9442` / `#2A1100` | 8,12 | `#E07B31` / `#1E0B00` | 6,39 |
| `haushalt-drogerie` | Haushalt & Drogerie | Weitere | `#6B4BD8` / `#FFFFFF` | 5,80 | `#6A4FDA` / `#FFFFFF` | 5,61 |
| `baby-kind` | Baby & Kind | Weitere | `#AD8DFD` / `#1C0B45` | 6,77 | `#A188FF` / `#170838` | 6,63 |
| `tanken-auto` | Tanken & Auto | Weitere | `#3A2278` / `#FFFFFF` | 12,50 | `#4F3680` / `#FFFFFF` | 9,67 |
| `tabak` | Tabak | Weitere | `#833D74` / `#FFFFFF` | 7,28 | `#9D448F` / `#FFFFFF` | 5,74 |
| `essen-auswaerts` | Essen auswärts | Weitere | `#662609` / `#FFFFFF` | 11,38 | `#733216` / `#FFFFFF` | 9,56 |
| `hausstand` | Hausstand | Weitere | `#0C473E` / `#FFFFFF` | 10,57 | `#144D44` / `#FFFFFF` | 9,66 |
| `sonstiges` | Sonstiges (bewusst grau) | Weitere | `#A3A3A3` / `#111111` | 7,49 | `#9C9C9C` / `#0E0E0E` | 7,03 |
| `ausgeschlossen` | Ausgeschlossen (schraffiert, keine Farbe) | Nicht im Haushaltsbuch | `#E3E3E3` / `#111111` | 14,71 (Streifen 10,05) | `#2A2A2A` / `#F2F2F2` | 12,82 (Streifen 7,92) |

Alle Werte ≥ 5,2:1, der kleinste ist Milchprodukte & Eier im Dunkelmodus mit 5,24:1.

**„Weitere Ausgaben“** (Haushalt & Drogerie, Baby & Kind, Tanken & Auto, Tabak, Sonstiges) ist eine
Violett-Familie mit klar getrennter Helligkeit (OKLCH L hell 0,34 / 0,47 / 0,53 / 0,72, dazu Sonstiges grau). Im
Monatsdiagramm (PLAN.md Abschnitt 3) ist der Bereich ein violetter Block in der Farbe von Haushalt & Drogerie
(`OTHER_AREA_LOOK` in `format.ts`). Die Datenbankfarben (`CATEGORIES_V2`) sind die hellen Flächen dieser Palette.

Geprüft mit dem Palettenprüfer der Skill „dataviz“ (OKLab, Farbsehschwäche nach Machado 2009): innerhalb
„Weitere Ausgaben“ schlechtester Nachbar ΔE 16,7 normal / 10,7 bei Farbsehschwäche (hell) bzw. 15,9 / 9,4
(dunkel); gegen alle anderen Kategorien ΔE ≥ 14,7. **Stapelreihenfolge** `CHART_ORDER` (unten → oben): Obst,
Getränke, Milch, Backwaren, Süßes, Fleisch, Vorräte, dann die Weiteren – nie nach Kategorie-ID (Süßes neben
Getränken wäre ΔE 1,6 bei Deuteranopie). Mehrere helle Flächen haben gegen den Grund nur 2:1 – deshalb tragen
Kategorieflächen immer ihren Namen.

**Essen auswärts und Hausstand** (seit Schritt 17, PLAN.md Abschnitt 28) gehören zu „Weitere Ausgaben“, liegen aber
außerhalb der Violett-Familie: Dort war kein Ton mehr frei, der sich von allen anderen unterscheidet. Gesucht wurde
über den ganzen Farbkreis (OKLCH, mit dem Palettenprüfer); weit genug von allen zwölf entfernt sind nur dunkle Töne –
ein Rotbraun und ein Petrol. Abstand zur nächsten Kategorie hell ΔE 16,4 (Essen auswärts ↔ Tabak) und 16,9 (Hausstand
↔ Tanken & Auto), bei Farbsehschwäche 14,0 und 9,0; dunkel 16,7 und 15,1, bei Farbsehschwäche 9,2 und 7,1.
Untereinander ΔE 15,0 (hell) und 15,1 (dunkel), bei Farbsehschwäche nur 7,7 und 7,0 – deshalb stehen sie in
`CHART_ORDER` nicht nebeneinander (Tanken, Hausstand, Tabak, Essen auswärts, Sonstiges: schlechtester Nachbar bei
Farbsehschwäche 9,2 hell, 10,5 dunkel). Im Dunkelmodus haben beide gegen die Karte nur etwa 1,8:1, wie Tanken & Auto;
aufgehellt wären sie von Fleisch & Fisch und Obst & Gemüse nicht mehr zu trennen. Die Fläche trägt immer ihren Namen.

Unklassifiziert ist keine Farbe, sondern gestrichelt mit „?“ (Kachel `.tile-none`, Punkt `.dot-none`). In Balken
(Prognosen `.fc-cbar-none`) ist es eine durchgehende Fläche in Nebentext-Grau (`--ink-2`), nie schraffiert; der Name
steht mit dem gestrichelten Punkt daneben bzw. in der Legende. (Der Monatsverlauf der Übersicht ist seit 2026-12-03
einfarbig in Tinte, ohne Kategorien.)

**„Ausgeschlossen“ / „Nicht im Haushaltsbuch“** (PLAN.md Abschnitt 14) ist ebenfalls keine Farbe: die graue
Fläche aus `palette.ts`, fein schraffiert mit `--hatch`, dazu immer das Zeichen Kreis mit Strich
(`ICONS.excluded`) und Text; Kennzeichen mit 1,5-px-Rahmen in `--ink-2`. Klasse `.cat-excluded` am Element mit
`.cat`; Punkt `.dot-excluded`. Die Kategorie kommt in keinem Diagramm vor und steht in jeder Auswahl in der
eigenen Gruppe „Nicht im Haushaltsbuch“.

## Gesundheit ohne Farbe (PLAN.md Abschnitt 15)

Die drei Einstufungen heißen überall genau **„Bevorzugt“, „Nicht bevorzugt“, „Ignoriert“** (nie „Zählt nicht“).
Sie sind Grautöne, nie Farben (`health-ui.tsx`, Klassen `.hl-*` in `base.css`, Seite „Gesundheit“ in
`uebersicht.css`), und stehen immer neben ihrem Namen. Feld, Legende und Balken sehen gleich aus:

| Einstufung | Form | Klasse |
| --- | --- | --- |
| Bevorzugt | Fläche in Tinte | `.hl-preferred` |
| Nicht bevorzugt | Fläche in mittlerem Grau `--hl-not` (`#787878` in beiden Modi), ohne Rahmen | `.hl-not` |
| Ignoriert | leerer Rahmen in `--ink-2` | `.hl-ignored` |
| noch nicht eingestuft | Schraffur, dazu „?“ (nur als Feld, kommt in keinem Balken vor) | `.hl-open` |
| offen (KI unsicher, Vorschlag) | gestrichelter Rahmen; im Kennzeichen „?“, Feld und Name des Vorschlags, „Vorschlag“ | `.hl-uncertain`, `HealthUnsureTag` |

Bis 2026-12-02 war „Nicht bevorzugt“ ein Punktraster mit Rahmen; der Besitzer fand die gepunkteten Säulen unschön
und nicht im neuen Stil. Felder (`HealthSwatch`) sind leicht gerundete Quadrate (3 px) – nie rund, damit sie nicht
wie ein Kategoriepunkt aussehen. Bausteine: `HealthSwatch`, `HealthTag`, `HealthBar` (`.hl-bar`, Tinte und Grau mit
2 px Spalt), `HealthSelect` (`.hl-pick`, Pille mit unsichtbarem nativem `<select>`, offen gestrichelt),
`HealthFillCard` / `HealthFillQueueEntry` (Nachtragen als Auftrag mit `StepMark` je Bon; die Zahl erledigter Bons in
beiden in Barlow 700, `.hl-fill-num` bzw. `.qf-count`; Fortschritt als durchgehender runder Balken `.hl-fill-bar` bzw.
`.qf-bar`, nie gestrichelt; die Zusammenfassung am Ende als Fläche im Grundton, 14 px rund), im Positions-Detail drei
große Knöpfe (`.hl-choice`, gewählt in Tinte; Bevorzugt und Ignoriert kehren sich mit um, das Grau steht auf beiden
Flächen). Verlauf auf der Seite „Gesundheit“: `HealthTrendSection` in `health-trend.tsx`, Klassen `.ht-*` in
`uebersicht.css` (Säule = Anteil „nicht bevorzugt“ als durchgehende graue Fläche `--hl-not`, oben 6 px rund wie die
anderen Säulen, ohne Rahmen; die jüngste Woche mit Einstufungen in Tinte und mit ihrem Datum als Pille in Tinte;
unsicher, also wenig eingestuft, als hellere Tönung des Graus mit „unsicher“ in den Angaben darunter; die Linien
„davor“/„zuletzt“ durchgehend). Die Übersicht zeigt davon nur kleine Säulen (`HealthSpark`, `.ov-spark`: grau, die
laufende in Tinte, unsicher heller getönt). Die Vorlage zeigt „nicht bevorzugt“ an Zeilen als kleines Dreieck mit
Text; wer das übernimmt, setzt es als Zeichen neben den Namen, nie allein.

## Prognosen (PLAN.md Abschnitt 16)

Seite `/prognosen` und die Zeile „Hochrechnung“ der Übersicht; Klassen `fc-*` in `styles/uebersicht.css` (früher
`forecast.css`). Unsicheres ist in Linien und Kennzeichen gestrichelt, in Balken eine hellere Tönung derselben
Farbe (Grundregel 7); bunt sind nur Kategorien:

| Was | Form |
| --- | --- |
| Hochrechnung | große Zahl mit kleiner Tilde („~690 €“), Spanne daneben; im Diagramm gestrichelte Linie in Tinte, Spanne als Fläche in `--card-2`, bisher als Treppe in Tinte, Vormonat als Linie in `--muted` |
| Hochrechnung in der Übersicht | Zeile „Prognosen“: schmaler Balken (`ProjectionMini`, `.ov-pbar`) – bisher Tinte, bis zur Hochrechnung Tinte 40 % mit der Karte gemischt, danach die Spanne in `--line-2`, die Zahl daneben; Monatsverlauf: Aufsatz auf der Säule des laufenden Monats (`ProjectionCap`, `.fc-mseg-proj`) als Tinte 22 % mit der Karte, oben rund, „~1.243 €“ darüber (wenn Platz ist), in der Legende „Hochrechnung Dezember ~1.243 €“ (`.ov-key-proj`); Karte „Dezember läuft“ mit dem Diagramm der Seite (`ProjectionChart`, gestrichelte Linie) |
| „wenig Daten“ | `<Badge tone="uncertain">` mit Satz dazu |
| je Kategorie | ein Balken mit runden Enden (`.fc-cbar`, 10 px, 5 px rund): bisher als Fläche in Kategoriefarbe, erwarteter Rest als hellere Tönung derselben Farbe (45 % mit der Karte gemischt), ohne Rahmen – auch winzige Beträge bleiben ein sauberes Stück; Vormonat als feiner runder Strich in Tinte (2 × 18 px) mit 1,5 px Spalt in der Kartenfarbe; ohne Kategorie in `--ink-2`. Legende im „i“ (`.fc-l-spent`, `.fc-l-rest`, `.fc-l-prevtick`) in denselben Formen |
| Nachkaufen: bald fällig / fällig | Fläche in Tinte (`.fc-badge-due`) |
| überfällig? | `<Badge tone="uncertain">` |
| später | nur Text „in 9 Tagen“ (`.fc-badge-plain`) |
| unregelmäßig, zu wenig Daten, ruht | `<Badge tone="neutral">` |
| Zeitfenster im Zeitstrahl | gestrichelter Kasten, erwarteter Tag gestrichelt, Punkte je Kauf in Kategoriefarbe |

In Richtung C gehört die Hochrechnung in den Satz des Helden der Übersicht („bis 30.11. etwa **1.095 €**“), die
Spanne und der Rechenweg ins Info-Sheet. Leerzustände sagen, ab wann etwas kommt („Hochrechnung ab 14 Tagen mit
Bons“).

## Druckausgabe (PLAN.md Abschnitt 18)

Bleibt wie sie ist: Kassensturz-Druck in **Helix Mono**, Graustufen, eckig. Seite `/druck?monat=YYYY-MM`, Klassen
`druck-*` (Leiste, Vorschau) und `pr-*` (Blätter) in `web/src/druck.css`; die Blätter wurden bei der Umstellung nicht
verändert. Das Blatt (`.sheet`) setzt die hellen Rollen der alten Gestaltung selbst (`--bg: #ffffff` usw.) und nimmt
`var(--font)` (= Helix Mono); Kategorien immer mit `--cat-*-l`. Die Leiste über den Blättern (nur am Bildschirm) folgt
der App: Grund, Knöpfe und Chips, darunter eine feine Linie in `--line-2` wie unter dem Kopf am Desktop, „Inhalt“ (ab 900
px) leise ohne Versalien wie `.f-label`. Wer am Druck-CSS oder an `shared/paginate.ts` etwas ändert, erzeugt die PDF
neu und sieht sich jede Seite an. Der neue Baustein Sheet heißt deshalb `.sh` (nicht `.sheet`).

| Was | Gestaltung |
| --- | --- |
| Papier | `@page { size: A4; margin: 14mm 16mm 12mm }`; Blatt 178 × 270 mm, Fußzeile mit „Seite x von y“ |
| Schrift | Helix Mono; Text 10 px, Tabellen 10 px, Labels 7,5–10 px fett in Versalien, Monatstitel 34 px, Ausgaben 52 px |
| Linien | 1 px `--line` zwischen Zeilen, 2 px `--line-box` unter Bereichen, 3 px `--line-rule` unter Kopf und Tabellenkopf |
| Kategorien | Farbfeld 9 px und Balken 7 px als Rahmen in `--cat-bg`, `print-color-adjust: exact`, immer neben Name und Betrag |
| Kennzeichen | gestrichelt mit „?“ (unsicher), Umriss mit „!“ (Hinweis; im Druck ohne Amber), schraffiert (ausgeschlossen) |

## Lange Bons aus mehreren Fotos (PLAN.md Abschnitt 19)

Bausteine in `web/src/parts-ui.tsx`; Klassen nach Ort: Zeilenleiste, Nahtstelle, Gegenüberstellung, „Woran die App
das erkennt“, „Danach“, Trennen und Dialog in `bon.css`, Karte „Gehören diese Fotos zu einem Bon?“ in `pruefen.css`,
„Aus mehreren Fotos“ der Warteschlange in `hochladen.css`. Wörter: Fotos, Teile, doppelte Zeilen, zusammensetzen,
trennen, Nahtstelle – nie Overlap, Link, Merge, Seam. Die Fotos heißen nach ihrer Lage „Foto 1“ (oben), „Foto 2“.

- **Sicher** (automatisch, von dir bestätigt): Fläche in Tinte mit Haken. **Vorschlag** und „Text leicht anders
  gelesen“: gestrichelt mit „?“. **Keine gemeinsame Zeile / Teil fehlt?:** braucht dich, also Amber mit „!“.
  **Doppelt, zählt nicht:** leerer Rahmen in `--ink-2` (`.seg-dup`), wie „Ignoriert“.
- **Zeilenleiste** (`PartStrip`, `.strip-*`): je Foto ein Balken in Zeilen, aus Zahlen gezeichnet, nie aus
  Bildpositionen. **Nahtstelle** (`.seam`) mit zwei Ausschnitten (`SeamCrops`, `.crops`, nichts eingezeichnet,
  Tippen öffnet den Fotobetrachter) und der Gegenüberstellung (`PairsTable`, `.pairs`).
- In Richtung C stehen Fotos, Teile und Trennen im Bon unter „Details“ (Vorlage: „Aus 2 Fotos zusammengesetzt“
  mit zwei Vorschaubildern, Satz „19 Zeilen standen auf beiden Fotos und zählen nur einmal“, Knöpfe „Trennen“ und
  „Mit anderem Bon zusammenführen“); der Dialog „Mit anderem Bon zusammensetzen“ (`MergeDialog`, `.dlg-*`) wird ein
  Sheet. Im Helden des Bons steht nur ein Stapel kleiner Vorschaubilder mit der Zahl der Fotos.

## Seitenaufbau

Stand 2026-12-03 (PLAN.md Abschnitt 25; vorher Tab-Leiste am Handy und Kopfleiste mit Pillen am Desktop). Gebaut in
`web/src/nav.tsx`, gezeichnet vom Layout in `main.tsx`. Anmeldung, Druck (`/druck`) und die Musterseite
(`/bausteine`) haben keine Navigation der App.

- **Kopf** (`AppHeader`, `.hd`): klebt oben auf jeder Seite, 56 px (ab 1024 px 64 px, `--hd-h`) plus Safe-Area, Grund
  90 % mit Unschärfe, feine Linie darunter. Eine Regel: **links das Menü, rechts die Kamera, in der Mitte der
  Zeitraum, wenn die Seite einen hat, sonst ihr Name (nicht antippbar); Unterseiten zeigen statt des Namens den Weg
  zurück.**

  | Seite | Mitte des Kopfs |
  | --- | --- |
  | Übersicht, Positionen, Bons, Gesundheit | Zeitraum „‹ Dezember 2026 ⌄ ›“ (Barlow 21 px, am Desktop 26 px; eigener Zeitraum kleiner) |
  | Hochladen, Prüfen, Warteschlange, Prognosen (rechnet immer für heute), Einstellungen, 404 | Name der Seite |
  | Bon, Position | links „‹ Bons“ bzw. „‹ Positionen“, rechts vor der Kamera „Mehr“ bzw. das Blättern (`PageHeader`) |

  Der Name öffnet das Zeitraum-Panel, ‹ › blättern einen Monat bzw. ein Jahr (› endet am laufenden, ‹ am ersten mit
  Bons; aus = `--line-2`). Bei „Letzte 12 Monate“, „Alles“ und einem eigenen Zeitraum gibt es kein Blättern. Auf
  schmalen Handys (Container-Abfrage `hdmid`, Mitte unter 265 px) steht der Monat kurz („Sep 2026“), ein langer eigener
  Zeitraum in 16 px; reicht bei Unterseiten der Platz nicht für „‹ Positionen“ (`hdback`), steht nur ein Pfeil ←.
  ‹ › und alle Knöpfe bleiben 44 px.
  **Kamera:** runder Knopf in Tinte (44 px; am Desktop die Pille „Bon fotografieren“), auf Hochladen mit Ring.
- **Menüknopf** (`MenuButton`, nur bis 1023 px): drei Striche. Prüfen-Zähler als Zahl im Amber-Kreis oben rechts (mit
  Ring im Grund), solange Fotos gelesen werden ein drehender Bogen um den Knopf auf einer feinen Spur; beides zugleich
  bleibt lesbar. `aria-label` „Menü, 3 zu prüfen, 2 Fotos werden gelesen“.
- **Menü** (`MenuPanel`, bis 1023 px): Panel über den ganzen Bildschirm, gleitet von links herein (260 ms; ab 600 px
  höchstens 420 px breit, daneben abgedunkelt); das Kreuz steht, wo der Menüknopf stand. „Erfassen“: Hauptknopf „Bon
  fotografieren“, Prüfen (Amber „! 3 offen“), Warteschlange (Bogen und „3 von 5“, bei Fehlern Amber „! 1 nicht
  gelesen“); „Auswerten“: Übersicht, Positionen, Bons, Gesundheit, Prognosen; abgesetzt Einstellungen. Zeilen 52 px,
  aktuelle Seite in Tinte. Schließen: Kreuz, Esc, Tippen daneben, eine Wahl, Zurück des Browsers (eigener
  Verlaufseintrag). Kein Wischen vom Rand (in Safari ist das „Zurück“).
- **Zeitraum-Panel** (`PeriodPanel`): derselbe Rahmen, Titel „Zeitraum“; oben „Gewählt: Dezember 2026 · 01.12. –
  31.12.2026“, dann **Schnell** (Dieser Monat, Letzte 12 Monate = die zwölf ganzen Monate vor dem laufenden, Dieses
  Jahr, Alles = ab dem ersten Monat mit Bons), **Monate nach Jahr** (neueste zuerst, „Ganzes Jahr 2026“ als Pille,
  Kacheln mit Betrag in Helix wie `GET /months`, Lücken mit „–“, der laufende mit „läuft“), **Eigener Zeitraum** (zwei
  Datumsfelder, 16 px). Gewählt = Tinte mit Haken, und zwar genau eine Stelle: der Kalender geht vor (ein ganzer
  Monat = seine Kachel, ein ganzes Jahr = „Ganzes Jahr“; „Dieser Monat“ und „Dieses Jahr“ sind Abkürzungen ohne eigenen
  Haken, gewählt aussehen können nur „Letzte 12 Monate“ und „Alles“). Wählen schließt. Ab 1024 px ein Kasten unter dem Zeitraum im Kopf
  (Karte, 760 px, links Schnell und Eigener Zeitraum, rechts die Monate, „Fertig“ oben rechts).
- **Panels allgemein** (`Panel`): natives `<dialog>` mit `showModal()` wie das Sheet (Seite dahinter inert und fest,
  `html.sh-open`, `overscroll-behavior: contain`, Höhe `100dvh`), Safe-Areas oben, unten und quer an den Seiten.
  Fokus beim Öffnen aufs Kreuz bzw. „Fertig“, beim Schließen zurück auf den Auslöser – der Ring nur nach der
  Tastatur (`focusVisible`); hat eine Wahl die Seite gewechselt, auf deren Überschrift (`#main h1[tabindex="-1"]`).
- **Seitenleiste** (`Sidebar`, ab 1024 px statt Menüknopf): aufgeklappt 272 px mit Marke „Haushaltsbuch“, Knopf zum
  Einklappen, „Erfassen“ (Prüfen, Warteschlange) und „Auswerten“ wie im Menü (Pillen 44 px, aktuell in Tinte),
  Einstellungen unten; eingeklappt 76 px nur Zeichen (Zahl im Amber-Kreis an Prüfen, kleiner Bogen bzw. „!“ in Amber
  an der Warteschlange, Namen als `title` und `aria-label`). Klebt, so hoch wie das Fenster. Ab 1280 px schiebt sie
  den Inhalt und die Wahl bleibt gemerkt (`localStorage` `hb-sidebar`); von 1024 bis 1279 px ist sie zuerst
  eingeklappt und legt sich aufgeklappt über den Inhalt (abgedunkelt, Rest `inert`, Fokus in der Leiste; schließt mit
  Wahl, Esc oder Klick daneben, der Fokus geht zurück an den Knopf).
- **Ein Zeitraum für alle Auswertungen:** Übersicht, Positionen, Bons und Gesundheit lesen `?von&bis` aus der Adresse
  (`usePeriod`), nur der Kopf ändert ihn (ersetzt den Verlaufseintrag); Seiten ohne Zeitraum geben den gemerkten
  weiter. Die Helden nennen ihn nur („Ausgaben im Dezember“, „Gesundheit seit Oktober 2025“).
- **Seite:** umgebaute Seiten in `.view` (eine Spalte bis 720 px; `.view-wide` bis 1200 px für Seiten, die am
  Desktop zwei Spalten wollen). Reihenfolge: **Held**, optional Signal-Aktion, dann Abschnitte (`.sec` mit
  `SectionHead`): Kacheln, Listen, zuletzt „Mehr“ als Aufklapper. Klebende Teile einer Seite stehen unter dem Kopf
  (`top: calc(var(--hd-h) + env(safe-area-inset-top))`); Sprünge (`scrollIntoView`, Anker) landen dank
  `scroll-padding-top` am Dokument darunter, wer zusätzlich unter eigener klebender Leiste landen will, setzt
  `scroll-margin-top` (Positionen: Held unter der Suche). Einen Seitenfuß gibt es nicht (nur auf der Anmeldeseite, mit
  dem Umschalter der Darstellung).
- **Einstellungen** (`/einstellungen`, `pages/Einstellungen.tsx`, Klassen `.st-*` in `base.css`): ganz unten im Menü
  bzw. in der Seitenleiste; im Kopf der Name. Kein Held – die Seite hat keine Zahl: Abschnitte **Darstellung** (Karte
  mit `Segmented` System | Hell | Dunkel, am Handy über die volle Breite, am Desktop höchstens 420 px, darunter ein
  leiser Satz) und, nur mit Anmeldung (`me.user`), **Konto** („Angemeldet als …“ und der Zweitknopf „Abmelden“).
  Nichts in Versalien.
- **Anmeldung** und **Seite 404** (ohne Held): leise Zeile darüber („Anmelden“, „Fehler 404“), große Überschrift
  in Barlow, keine Linie darunter; Feldbezeichnungen und „Darstellung“ im Fuß der Anmeldung als `.field-label`.
- Alte Seiten stehen noch in `.page` (bis 1376 px) mit `PageHead`.
- Nichts scrollt seitlich außer Chip-Reihen (`.chips`) und Diagrammen in eigener Box.

## Regeln für neue Oberfläche

- Farben nur aus `palette.ts` für Kategorien und `--sig` für „braucht dich“; alles andere über die Tokens. Keine
  neuen Grautöne – bei Bedarf die Tabelle oben erweitern.
- Erst prüfen, ob ein Baustein passt (`/bausteine`); Klassen nicht doppelt bauen.
- Beträge in Listen rechtsbündig in Helix Mono (`.r-amt`); große Beträge in Barlow mit kleinen Cents (`Amount`).
- Tippflächen mindestens 44 px; echte `button`/`a`/`label`; `aria-pressed` bei Umschaltern und Chips,
  `aria-current="page"` in der Navigation, `aria-live` bei Summen, die sich mit Filtern ändern.
- Hover und gedrückt nur über `--press` (bzw. Helligkeit bei Amber und Kategorieflächen), nie farbig.
- Fokusring: `:focus-visible` in `base.css` (2 px Tinte mit Spalt im Grund, auf dem Helden hell) folgt der Rundung
  des Elements. Ist die sichtbare Form ein Kind (z. B. der Fotostapel `.bn-thumbs`), bekommt der Knopf dieselbe
  Rundung, sonst steht der Ring eckig daneben.
- Bewegung sparsam; `prefers-reduced-motion` schaltet Animationen global ab (Sheet, Panel, drehender Bogen).
- Im Browser bei 390 px und auf dem Desktop ansehen, jeweils Hell und Dunkel; Hauptgerät ist ein iPhone in Safari.

## Bereich Übersicht

Übersicht (`/auswertung`), Gesundheit und Prognosen nach der Vorlage `#s-uebersicht`; Klassen in
`styles/uebersicht.css` (`ov-*` Bereich, `ht-*` Verlauf Gesundheit, `fc-*` Prognosen),
kleine Bausteine in `web/src/uebersicht-ui.tsx`.

- **Übersicht als Dashboard** (Stand 2026-12-03, PLAN.md Abschnitt 26; Vorschau „Dashboard“ und die Bildschirme
  „Übersicht“ der Leinwand zur neuen Navigation): gilt für jeden Zeitraum im Kopf, von „Dieser Monat“ bis „Alles“.
  - **Held** mit „Ausgaben im Dezember“ / „… in den letzten 12 Monaten“ / „… seit Juni 2025“ (der Zeitraum in Worten,
    `.hero-label`) und der **Summe des Zeitraums**. Satz darunter: ein Monat „ausgegeben · bis 31.12. etwa
    **1.059 €**“ (läuft er) bzw. „ausgegeben · 25 Bons“, mehrere Monate „im Schnitt **958 €** je Monat · 249 Bons“
    (ohne Schnitt „Schnitt ab Januar“, wenn der erste ganz erfasste Monat noch nicht vorbei ist; ein eigener
    Zeitraum ohne ganzen Monat nennt nur die Bons). In einer zweiten Zeile (`.ov-hero-cmp`) der Vergleich: bei einem
    Monat der Vormonat („+8 % ggü. Oktober“, läuft er „1.–3. Nov: 130 €“), sonst das Vorjahr („+12 % ggü. Vorjahr“,
    läuft der Zeitraum „… ggü. Vorjahr bis 03.12.“) – nur, wenn das Vorjahr schon ganz erfasst war. „i“ = „So wird
    gerechnet“: Zeitraum, Bons, Erfasst ab, Schnitt (aus welchen Monaten, was nicht zählt), Vorjahr, Vormonat,
    Bereiche, Rabatte, Pfand, Ausgeschlossen, nicht gezählte Bons, Hochrechnung mit Spanne, API-Kosten.
  - **„N Zu prüfen“** (Zahl wie am Menüknopf, nur wenn etwas offen ist).
  - **Monatsverlauf** (`MonthChart`, Klassen `.ov-mc*`): eine Säule je Monat des Zeitraums, durchgehend in Tinte
    (`--ink`), oben rund; bei einem Monat er und die fünf davor wie bisher (sein Name als Pille in Tinte). Monate vor
    dem ersten Bon fallen vorne weg, künftige („Dieses Jahr“) stehen leer da, ein Monat ohne Bon (Urlaub) ohne Säule.
    Die **Hochrechnung** des laufenden Monats ist ein Aufsatz in hellerer Tönung derselben Farbe (Tinte 22 % mit der
    Karte), nie gestrichelt, gepunktet oder schraffiert; der **Schnitt** eine durchgehende Linie in Tinte (2 px) mit
    einem Spalt in der Kartenfarbe, Beträge über den Säulen liegen auf einer Fläche in der Kartenfarbe darüber.
    Legende oben (nur, wenn es mehr als „ausgegeben“ zu erklären gibt): „ausgegeben“, „Schnitt 958 €“, „Hochrechnung
    Dezember ~1.059 €“ und leise Hinweise („Jun erst ab 21.06. erfasst“, beim eigenen Zeitraum „Okt nur 15.–31.10.,
    Nov nur 01.–20.11.“). Angeschnittene Monate eines eigenen Zeitraums zeigen nur ihre Tage im Zeitraum (mit den
    Tagen unter dem Namen, wenn Platz ist), damit die Säulen zusammen genau die Summe im Helden ergeben. **Jede
    Spalte** (Säule, Betrag und Name, so hoch wie das Diagramm) ist ein Knopf und setzt den Zeitraum im Kopf auf
    diesen Monat (angeschnitten: auf seine Tage) – der Held zeigt danach denselben Betrag wie die Säule. Beträge über
    den Säulen ab 42 px Spaltenbreite, Monatsnamen ab 24 px, sonst nur der Anfangsbuchstabe; das Jahr unter dem
    ersten Monat (wenn bis zum Januar Platz ist) und unter jedem Januar. Mindestens 12 px je Spalte (ab 480 px
    Breite 8 px); mehr Monate scrollen seitlich in der Karte und beginnen beim neuesten.
  - **„Dezember läuft“** (nur, solange der Zeitraum heute enthält und es eine Hochrechnung gibt): dasselbe Diagramm
    wie auf der Seite Prognosen (`ProjectionChart` aus `forecast-ui.tsx`: Treppe bisher, Hochrechnung als gestrichelte
    Linie, Spanne, Vormonat, „heute“), Link „Prognosen“ im Abschnittskopf.
  - **Kategorien** als Kacheln (Handy fünf plus „N weitere“, Desktop elf plus „N weitere“; „Alle N“ klappt auf), dann
    die kompakten Zeilen **Gesundheit** (Anteil bevorzugt, kleine Säulen der letzten Wochen, die laufende in Tinte)
    und **Prognosen** (Einkaufsliste bzw. Hochrechnung).
  - **Mehr** (Aufklapper am Handy, drei Karten ab 1000 px): **Händler** (größte zuerst, Bons und „Ø 57,32 € je Bon“,
    Betrag und Anteil; am Handy fünf, am Desktop sechs, „Alle 10 Händler“ klappt auf; jede Zeile öffnet die
    Positionen mit `haendler=` und dem Zeitraum), Häufigste Produkte, Letzte Bons („Alle 249 Bons“ öffnet die
    Bon-Liste mit demselben Zeitraum), Alle Positionen, Drucken (der gewählte Monat, sonst der letzte des Zeitraums).
- **Zeitraum:** steht im Kopf („‹ Dezember 2026 ⌄ ›“ mit dem Zeitraum-Panel, siehe „Seitenaufbau“); bis 2026-12-02
  stand er als „November 2026 ⌄“ im Helden. Der Zustand bleibt `?von&bis`; die Seite hat keinen eigenen Umschalter
  (die Knöpfe „Alles / 12 Monate / 6 Monate“ der Vorschau ersetzt der Zeitraum im Kopf).
- **Gesundheit und Prognosen** im selben Muster: Held mit der einen Zahl („85 % bevorzugt“ mit Balken bzw. „~1.095
  €“ mit Spanne); die Gesundheit nennt oben den Zeitraum („Gesundheit im Dezember“), die Prognosen rechnen immer für
  heute (im Kopf ihr Name).
  Unsichere Einstufungen sind die Signal-Aktion („Einstufung prüfen“). Legenden und Rechenwege stehen hinter „i“ am
  Helden oder am Abschnitt. Prognosen: am Handy steht das Diagramm („Verlauf“) direkt unter dem Helden (Besitzer,
  2026-12-03), danach die kleinen Zahlen, der nächste Einkauf und die Einkaufsliste; am Desktop zwei Spalten.
- **Desktop ab 1000 px:** Held links (größere Zahl, bis 128 px), Aufgabe und Zeilen rechts; darunter Monatsverlauf und
  „Dezember läuft“ nebeneinander, gleich hoch (ohne laufenden Monat der Verlauf über die volle Breite), dann Kategorien
  und „Mehr“. Zwischen 761 und 999 px eine Spalte über die volle Breite.
- Am Handy ordnet `order` die Übersicht wie die Vorlage (Held, Aufgabe, Monatsverlauf, „Dezember läuft“, Kategorien,
  Gesundheit, Prognosen, Mehr); im Quelltext stehen Aufgabe und Zeilen neben dem Helden (Desktop). Die
  Tab-Reihenfolge folgt dem Quelltext.

## Bereich Hochladen

Seiten `/` (`pages/Upload.tsx`) und `/queue` (`pages/Queue.tsx`), dazu `QueueJoins` (`parts-ui.tsx`) und
`HealthFillQueueEntry` (`health-ui.tsx`); Klassen in `styles/hochladen.css` mit Präfix `up-` (Hochladen und die Zeilen,
die beide Seiten zeigen), `q-` (Warteschlange), `qj-` („Aus mehreren Fotos“), `qf` („Gesundheit nachtragen“).

- **Hochladen:** Der Held wechselt mit dem Ablauf, die Seite bleibt eine: leer „Bon fotografieren“ mit Kamera
  (Hauptknopf) und Aus Fotos; mit Auswahl „N Fotos ausgewählt“ mit dem Hauptknopf „N Fotos hochladen“, Kamera und Aus
  Fotos darunter als Zweitknöpfe; nach einer Aufnahme das letzte Foto mit „Bon geht weiter“ / „Nächster Bon“ / „Fertig
  mit der Kamera“; beim Senden Schritt 1 (je Foto ein Stück) und Schritt 2 (Balken in MB). Tipps (gute Fotos, lange
  Bons, nicht lesbar, volle Größe bis 12 MP, Seite schließen) stehen hinter dem „i“.
- **Ohne Bon eintragen** (PLAN.md Abschnitt 27, `manual-entry.tsx`, Klassen `me-` und `.up-manual`): leise dritte
  Aktion unter Kamera und Aus Fotos (Stift, nur im leeren Helden) und Zeile unter „Mehr“ in der Bon-Liste. Sheet mit
  einem großen Feld (Betrag, `.me-amount`), darunter Kategorie, „Was?“, „Weitere Position“ (jede Position dann mit
  Nummer und Kreuz, ab der zweiten eine feine Linie darüber, rechts „Zusammen“), Händler mit Vorschlägen, Datum,
  Hauptknopf „Eintragen“. Fehler stehen unter ihrem Feld (Amber-Rahmen, „!“ und Text). Danach ein Hinweis wie beim
  Hochladen (Haken, „Eingetragen: Händler · Betrag“, „Zum Eintrag“; „!“ statt Haken, wenn es den Einkauf schon als
  Bon gibt). Ein Eintrag von Hand ist nie Amber, solange nichts offen ist: im Helden des Bons die Fläche „Von Hand
  eingetragen“ mit Stift statt Haken (nichts wurde geprüft), in Listen der Zusatz „von Hand“.
- Darunter Hinweise als Karten (`.up-note`: Haken „N Fotos hochgeladen“ mit Weg zur Warteschlange, „!“ „nicht
  lesbar“), „Schon hochgeladen“ als Liste mit dem gespeicherten Foto und „Zum Bon“, dann die Kacheln der Auswahl
  (`.up-tile`, drei Spalten am Handy): Größe bzw. „Bon 1 · 2“, „wartet“, abgedunkelt mit Bogen „wird vorbereitet“,
  „bereit“ mit Haken, „HEIC nicht lesbar“ als Amber-Band mit „!“.
- **Was gerade passiert und Heute** (am Handy unter dem Helden, ab 1000 px rechts daneben): Karte „3 werden gelesen ·
  5 warten“ mit Stücken, Link zur Warteschlange (`.up-live`); Fehler als Signal-Aktion; „Heute“ mit den Kacheln
  „Bons gelesen“ und „Zu prüfen“ (Amber nur ab 1) und den ersten fünf Bons. „Heute“ heißt: die Uploads der
  Warteschlange, also die letzten 24 Stunden.
- **Zeile mit Vorschaubild** (`.up-row`, `.up-th`, 44 × 56 px, oberer Teil des Fotos vergrößert): Händler (ohne
  „Marken-Discount“), darunter Positionen, „aus 2 Fotos“ und „Summe stimmt“ oder die Kennzeichen (Amber mit „!“:
  doppelt?, nicht in Euro, Datum fehlt, N offen, Summe weicht ab; gestrichelt: N unsicher, Teil fehlt?), rechts Betrag
  und Datum. Das Vorschaubild holt die Seite aus dem Bon (`GET /receipts/:id`, einmal je Bon, im Speicher der Seite).
- **Warteschlange:** Held mit „Läuft“ (Bogen) oder „Fertig“, große Zahl „25 von 33 Fotos gelesen“, je Foto ein
  Stück (`.q-steps`: gelesen Tinte, gerade dran mittelgrau und pulsierend, offen hell; ab 40 Fotos ein Balken), Satz
  „3 werden gelesen · 5 warten · 3 gleichzeitig“, „Weitere Bons“. Darunter Signal-Aktionen „Nicht gelesen“ (springt
  zum ersten Fehler) und „Zu prüfen“, dann Nachtragen, Vorschläge und die Liste „Heute“. Am Handy stehen
  zusammengesetzte Bons nach der Liste (sie stehen auch darin), ein Vorschlag davor. Ab 1000 px zwei Spalten (Held
  links, Liste rechts). Der Name steht im Kopf der App (eine eigene Kopfzeile „‹ Hochladen“ gibt es nicht mehr).
- **Aus mehreren Fotos:** Vorschlag gestrichelt mit „? Vorschlag“ und „! Prüfen“, zusammengesetzte Bons als Liste mit
  Fotostapel (`.qj-stack`), abgelehnte leise mit „Rückgängig“.

## Bereich Positionen

Seite `/positionen` (`pages/Positionen.tsx`, Klassen `pos-*` in `styles/positionen.css`), nach dem Bildschirm
„Positionen“ der Vorlage. Logik weiter in `shared/positions.ts` (neu: `byDay`, `dayGroups`, `sortChoices`,
`selectionParts`, mit Tests).

- **Reihenfolge wie in der Vorlage:** Suche mit Filterknopf (klebt am Handy und bis 1099 px oben), Schnellabfragen als
  Chip-Reihe (Zähler bei „Größte Ersparnis“ und „Offen oder unsicher“; die gewählte rollt ins Bild), aktive Filter
  als entfernbare Chips, dann der **Held** (64 px) mit der Summe der Auswahl. Bei „Größte Ersparnis“ zeigt der Held,
  was gespart wurde (Vorlage), bezahlt steht im Satz. Die Zeile oben im Helden nennt die Auswahl
  („● Milchprodukte & Eier · REWE“, ohne Filter „Alle Positionen“, `selectionParts`) und öffnet die Filter; den
  Zeitraum zeigt und ändert der Kopf (Filter und Suche bleiben dabei). Hinter dem „i“: vor
  Rabatt, Rabatte, bezahlt, gespart, Anteil, Vormonat, die Hinweise (Ausgeschlossen, Datum fehlt, Bon-Text des
  Produkts) und was die Schnellabfragen tun.
- **Liste bis 1099 px:** über der Liste die Zahl und rechts die Sortierung („Neueste zuerst ⌄“, öffnet „Ansicht und
  Sortierung“). Nach Datum sortiert in Tagesgruppen (`.group-h`, Tagessumme über die ganze Auswahl), sonst eine
  Liste mit Datum in der Unterzeile. Zeile = `Row`: Kategoriepunkt, Name, Unterzeile „Kategorie · Händler“, Betrag
  in Helix Mono, darunter klein „statt 3,99 €“ bzw. „storniert“. In der Unterzeile außerdem: offene Kategorie und
  offene Gesundheit als `UnsureTag` mit Vorschlag, „Nicht bevorzugt“ mit grauem Feld (`.pos-hl`), Pfand, und als
  Kennzeichen „Datum fehlt“ (Amber), „Rabatt ohne Artikel“, „ganzer Bon ausgeschlossen“, „Name vermutet“, unsicher
  gelesen. Bevorzugt und Ignoriert stehen nur in der Tabelle.
- **Ab 1100 px:** Seite bis 1200 px (`.pos-view`), links der Held (420 px), rechts die Werkzeuge mit dem
  Ansicht-Umschalter unten (`.pos-viewrow`); darunter die sortierbare Tabelle in einer Karte (`.pos-tcard`,
  `.pos-table`, Kopf in Geist ohne Versalien, Bon-Text in Helix Mono, Kategorie als Punkt mit Namen, Summenzeile).
  Unter 1100 px gibt es keine Tabelle mehr – damit läuft bei 768 px nichts mehr über.
- **Sheet** (`.pos-sheet`, am Desktop als Seitenleiste `side`): Kategorie (nach Ausgaben, nur was es im Zeitraum gibt), Händler (nach Häufigkeit),
  Gesundheit (Feld im Chip, gewählt umgekehrt), Besonderheiten, Betrag pro Position, Nicht im Haushaltsbuch,
  Ansicht, Sortierung; Fuß „Zurücksetzen“ (lässt den Zeitraum stehen) und „N Positionen zeigen“. Einen Zeitraum hat
  das Sheet seit PLAN.md Abschnitt 25 nicht mehr. Über „Neueste zuerst ⌄“ zeigt dasselbe Sheet
  nur Ansicht und Sortierung.
- Gehört später nach `ui.tsx`/`base.css`: die umgekehrten Gesundheitsfelder im gewählten Chip
  (`.chip[aria-pressed='true'] .hl-swatch`), die klebende Suchzeile mit Safe-Area (`.pos-searchbar`), der leise
  Knopf „Alle zurücksetzen“ in einer Chip-Reihe (`.chip.pos-reset`) und der Sortierknopf über einer Liste
  (`.pos-order`).

## Bereich Bon

Stand 2026-11-29 (Phase 2). Seiten `pages/Receipts.tsx`, `pages/Receipt.tsx`, `pages/PositionDetail.tsx`, dazu
`receipt-checks.tsx`, `api-cost.tsx` (Bon), `parts-ui.tsx` (außer `JoinCard`/`JoinsSection`/`QueueJoins`); Klassen in
`styles/bon.css` mit den Präfixen `bl-` (Liste), `bn-` (Bon), `pd-` (Position), `bon-` (gemeinsam).

- **Bon (`/bons/:id`):** im Kopf der App „‹ Bons“ und „Mehr“ (…) (`PageHeader`). Held: Händler, Wochentag, Datum, Uhrzeit, Zahl der
  Positionen, rechts der Fotostapel (`.bn-thumbs`, Tippen öffnet den Fotobetrachter), der Betrag in der Belegwährung
  und die Fläche „Summe stimmt“ als Knopf (`.bn-sumfill`, öffnet die Rechnung im Sheet). Ausgeschlossen, „zählt
  nicht“ und Umrechnung stehen als Satz im Helden. Darunter **eine** Signal-Aktion für alles, was der Bon braucht
  (Duplikat, Fremdwährung, Datum, Teil fehlt, Summe, unsichere Zeilen, offene Positionen; eine Aufgabe = ihr Titel,
  mehrere = „Zu klären“ mit Zahl); sie öffnet das Sheet „Zu klären“ mit den Hinweisen aus `receipt-checks.tsx`.
- **Sheet „Summe“** (`SumBody`): Vergleich als Liste, ein Satz dazu, bei einer Abweichung die Antworten als Knöpfe
  (`.bn-sum-fix`, `.bn-sum-actions`): zuerst, nur wenn die Abweichung genau die Rabatte sind, der Vorschlag mit
  Begründung und Hauptknopf „Rabatte sind schon abgezogen“ und dem Satz, was dann passiert; darunter „Die Zeilen
  stimmen so (Betrag)“ und „Summe laut Bon ändern“. „Teil fehlt?“ erscheint nicht, wenn die Summe stimmt.
- **Positionen:** die vier größten Kategorien als kleine Kacheln, Filter-Chips (Unsicher, Offen, Ausgeschlossen) nur,
  wenn es solche Zeilen gibt, dann Zeilen mit Farbpunkt; Rabatt und Pfand stehen in der Unterzeile ihres Artikels,
  nur Rabatte ohne Artikel, Coupons und Leergut sind eigene Zeilen (ohne Punkt). Menge als „2 × 0,65 €“ bzw.
  „1,214 × 2,39 €“ (die Lesung kennt keine Einheit). Am Handy die ersten 10 Zeilen und „Alle 23 Positionen“.
  Tippen öffnet die Zeile im Sheet (am Desktop Seitenleiste): Text wie gedruckt, „passt so“, Name, Preis, Kategorie
  und Gesundheit mit Vorschlag, „merken“, Ausschließen, „Frühere Käufe und mehr“, Löschen mit Rückfrage im Sheet.
- **Details** (Aufklapper): „Details“ (Angaben, Summen), „Fotos“ (Vorschaubilder, Lesung je Foto, „Nahtstelle
  ansehen“, „Trennen“, „Mit anderem Bon zusammensetzen“), „API-Kosten“. Seltene Bearbeitungen im Sheet „Mehr“
  (`.bn-menu`): Angaben ändern, Position hinzufügen, zusammensetzen, trennen, ganzen Bon ausschließen, Bon löschen.
- **Lange Bons:** Nahtstelle, Trennen und „Mit anderem Bon zusammensetzen“ sind Sheets (breit: `.bon-sh-wide`,
  980 px, am Desktop zwei Spalten). Die Bausteine (Zeilenleiste, Ausschnitte, Gegenüberstellung, „Woran die App das
  erkennt“, „Danach“) sind im neuen Stil, aber mit den alten Klassen – die Prüfkarte in „Prüfen“ benutzt sie mit.
- **Bon-Liste (`/bons`):** folgt dem Zeitraum im Kopf (`?von&bis` nach dem Tag des Bons wie `/stats`; „Alles“ zeigt
  alle Bons; alte Links mit `?monat=` werden umgeschrieben). Held „Bons im Dezember“ mit der Summe der Bons fürs
  Haushaltsbuch,
  Signal-Aktion (Vorschlag zum Zusammensetzen, sonst „Bons brauchen dich“ → Filter), Suche nach Händler (`?q=`) und
  Filter (`?nur=`; Sheet, am Desktop Seitenleiste), dann Monate mit Summe und Tage mit Tagessumme. Status in der
  Zeile: Amber-Marke nur für „braucht dich“, „zählt nicht · doppelt?“ als leerer Rahmen (`.bon-off`, nie Amber),
  Ausgeschlossenes schraffiert. Ein Tipp auf die Summe eines Monats wählt diesen Monat. Zuletzt „Mehr“:
  Warteschlange und Monat drucken (der gewählte bzw. der letzte des Zeitraums). `ReceiptRow` (alt) bleibt für
  Übersicht und Warteschlange.
- **Position (`/positionen/:id`):** Held mit Bon-Bezug (Händler und Datum, öffnet den Bon), Name, Bon-Text in Helix
  Mono, bezahltem Preis, Kategorie und Gesundheit als Marken (offen: Amber „Kategorie offen“). Kategorie als Marke mit
  Herkunft und „Ändern“ (Sheet mit allen Kategorien, „merken“, „Kategorie speichern“), offen mit Vorschlag und „Selbst
  wählen“; Gesundheit als drei Knöpfe; frühere Käufe als Liste; rechts (Desktop) bzw. darunter Foto, Bon-Zeile und
  Ausschließen. Erklärungen hinter „i“. Im Kopf der App „‹ Positionen“ (zurück zur Liste, aus der man kam; ihr Name
  im `aria-label`) und rechts das Blättern „‹ 3/19 ›“ (`PageHeader`).
- **Desktop:** ab 1000 px zwei Spalten – Bon: Held, Aufgabe und die Fotos (beim Blättern im Blick) links, Positionen
  rechts; Liste: Held, Suche und Filter links (klebt), Bons rechts; Position: Inhalt links, Foto rechts.

## Bereich Prüfen

Seite `/pruefen` (`pages/Review.tsx`), Bausteine des Bereichs in `web/src/review-ui.tsx` (`Question`, `PhotoCrop`,
`RawLine`, `AnswerYes`, `AnswerAlt`, `AnswerLater`, `RememberCheck`, `DateForm`), Karte „Gehören zusammen?“
(`JoinCard`, `JoinsSection` in `parts-ui.tsx`), Klassen `rv-*` in `styles/pruefen.css`, Schätzung des Ausschnitts in
`shared/review-crop.ts` (PLAN.md Abschnitt 20), Lage und Markierung in `shared/line-positions.ts` (Abschnitt 21). Vorlage: Bildschirm „Prüfen“ von `mobil-c.html`.

- **Eine Frage pro Karte** (Standard): Zeile mit „Zurück“ (holt die zuletzt zurückgelegte Frage, sonst leer; der Name
  „Prüfen“ steht im Kopf der App), „3 von 8“ und dem Umschalter „Karten | Liste“ (`?ansicht=liste`, ersetzt den Verlaufseintrag);
  darunter `Steps` (zurückgelegte zählen wie erledigte, höchstens 30 Stücke). Der Held (`Question variant="hero"`):
  Marke `SignalTag md` („! Datum fehlt“, „! Kategorie unsicher · 3 Käufe“), „i“ mit „Warum diese Frage?“
  (Zusammenhang, Sicherheit, alle Käufe, Link zum Bon), Ausschnitt, gelesene Zeile (`RawLine`, Helix Mono; unsicher
  gelesen gestrichelt mit „?“), die Frage (Barlow 34 px, am Desktop bis 42 px), ein Satz, die Antworten. Unter dem
  Helden Händler · Tag · Betrag (Link zum Bon) und „Später“ (nur diese Sitzung, `sessionStorage` `hb-pruefen-spaeter`).
- **Reihenfolge:** Fotos zusammensetzen, Duplikat, Fremdwährung, Datum, Rabatt, alle Kategorien, dann alle
  Gesundheiten (gleiche Fragen hintereinander). Eine Gruppe mit offener Kategorie und Gesundheit ergibt zwei Karten,
  ein Bon mit zwei Gründen auch. Nach einer Antwort kommt die nächste Karte (leichtes Einblenden).
- **Antworten:** `.rv-yes` Vorschlag (72 px, vorn Haken oder Farb- bzw. Gesundheitsfeld, Titel Barlow 22 px,
  Unterzeile), `.rv-alt` zweite Antwort (Umriss, 52 px; `.rv-two` zwei nebeneinander), `.rv-later` leise („Alle
  Kategorien …“, „Anderes Datum …“), `.rv-picks`/`.rv-pick` Kategorien zweispaltig mit Farbfeld, `.rv-opt` Rabatt
  (Davor, Danach, Ganzer Einkauf), `.rv-euro` Euro-Betrag groß (ungültig: Rand Amber und „! Betrag wie 63,52
  eingeben“), `RememberCheck` „Für diesen Bon-Text merken“. Auf dem Helden ist `.rv-yes` hell, in der Liste Tinte
  (Rollen über `--yes-bg`/`--yes-fg`, Gesundheits- und Farbfelder darin kehren sich mit um).
- **Kategorie:** Vorschlag groß, darunter bis zu vier Kategorien aus seinem Bereich (nach Rang), „Alle Kategorien …“
  zeigt alle nach Bereich, „Ausgeschlossen“ zuletzt (eine Position: ausschließen; eine Gruppe: Käufe einzeln). Ohne
  Vorschlag gleich alle (in der Liste erst „Kategorie wählen“). Vorschlag „Sonstiges“: Satz „das vergibt die App nie
  selbst“, zweites Häkchen „Auch „Sonstiges“ merken“ (aus).
- **Ausschnitt** (`PhotoCrop`, `.rv-crop`): Held 5 : 3, Liste 112 px breit rechts neben der Frage. Ist die Lage der
  Zeile bekannt (`ReviewItem.mark`), liegt sie in der Mitte, enger zugeschnitten, mit allen Zeilen samt Preis in der
  Breite (am Bildrand angehalten), und ein **Balken** in `--sig-mark` läuft schräg mit der Zeile mit (`.rv-crop-mark`,
  SVG über dem Foto, `mix-blend-mode: multiply` wie ein Textmarker; erst sichtbar, wenn das Foto geladen ist). Steht der
  Preis in der nächsten gedruckten Zeile, endet der Balken am Text. „!“ und Text trägt die Marke der Karte. Sonst ist die Stelle
  geschätzt: gut ein Drittel der Fotohöhe, nie schmaler als das Foto, am Bildrand angehalten, **keine Markierung**. Duplikat: beide Fotos oben angeschnitten nebeneinander (`.rv-dup`), Nahtstelle: „Foto 1 · unten“ und
  „Foto 2 · oben“ (`.rv-pair`). Ohne Foto (von Hand angelegt) die Zeilen davor und danach wie gedruckt (`.rv-ctx`).
  Tippen öffnet den Fotobetrachter mit allen Fotos der Frage.
- **Liste** (`?ansicht=liste`): dieselben Fragen als helle Karten (`Question variant="list"`, `.rv-li`, Raster mit
  Bereichen `top`, `wide`, `q`/`s` neben `media`, `raw`, `ans`, `after`) in Abschnitten „Fotos zusammensetzen“,
  „Bons nachsehen“, „Rabatt zuordnen“, „Einsortieren“ (dort `Segmented` Alle | Kategorie | Gesundheit, `?offen=`);
  ab 900 px Spalten ab 360 px.
- **Desktop** ab 1000 px: Karte 620 px, rechts 380 px (klebt) „Noch offen“ (Zeile antippen holt die Frage nach
  vorn; Bon-Text in Helix Mono, sonst Händler; Art leise, ohne Amber), „Gerade beantwortet“, „Mehr“. Am Handy fehlt
  „Noch offen“ – den Überblick gibt die Liste.
- **Fertig:** Held mit großem Haken „Alles geprüft“, Zahl der Antworten, „Zur Übersicht“; nur Zurückgelegtes übrig:
  „Fast geschafft“ mit „Jetzt ansehen“; Filter ohne Treffer: „Keine Gesundheit offen“ mit „Alle Fragen zeigen“.
- **Mehr** (eingeklappt, `Disclosure`): „Sonstiges neu prüfen“ und „Gesundheit nachtragen“ (`HealthFillCard`, nur
  solange Bons ohne Einstufung da sind).
- Amber steht nur in der Marke der Frage (und bei einem ungültigen Euro-Betrag); Fortschritt, „Noch offen“ und das
  Protokoll „Gerade beantwortet“ kommen ohne Amber aus.
