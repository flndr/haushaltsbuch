# Haushaltsbuch – Hinweise für KI-Agenten

Selbst gehostete Web-App: Kassenzettel mit dem Handy fotografieren, von einem Vision-Modell
lesen lassen, Positionen kategorisieren und die Ausgaben pro Monat auswerten.

Lies vor größeren Änderungen:

- `docs/VISION.md` – was der Besitzer mit der App will und welche Entscheidungen feststehen
- `docs/ARCHITEKTUR.md` – Aufbau, Datenmodell, Ablauf der Verarbeitung
- `shared/types.ts` – alle API-Typen und die Liste der Endpunkte
- `docs/DESIGN.md` – Gestaltung Richtung C: Grundregeln (ein Held pro Bildschirm, Amber nur für „braucht dich“), Schriften, Tokens, Bausteine (Musterseite `/bausteine`), Stylesheets je Bereich, Kategorienfarben, Status ohne Farbe (vor jeder Änderung an der Oberfläche)

## Befehle

```bash
bun install              # Abhängigkeiten (Lockfile: bun.lock)
bun run dev              # Server (Port 3000, bun --watch) und Vite (Port 5173) parallel
bun run build            # Web-App nach dist/ bauen
bun run start            # Betrieb: Server liefert API und dist/ auf Port 3000
bun run test             # bun test über server/ und shared/ (*.test.ts) – nur mit Speichergrenze, siehe unten
bun run typecheck        # tsc --noEmit über server/, web/, shared/, scripts/
bun run hash-password <name>   # Eintrag für AUTH_USERS erzeugen
bun scripts/eval-extraction.ts score   # Leseläufe gegen die Referenz bewerten (docs/BEWERTUNG.md)
bun scripts/eval-classify.ts score     # Einordnen gegen bestätigte Kategorien bewerten
bun scripts/demo-data.ts --force       # erfundene Vorführdaten in .demo-data/ (nur mit Speichergrenze, siehe unten)
bun scripts/landing-screens.ts         # Bildschirmfotos daraus nach landing/public/screens/ (dito)
```

Vor jedem Commit müssen `bun run typecheck`, `bun run test` und `bun run build` durchlaufen.

## Tests und neuen Code nur mit Speichergrenze starten

Auf dem Entwicklungsrechner (16 GB) beendet `systemd-oomd` bei vollem Speicher das ganze Terminal: die
Claude-Sitzung, alle Subagenten und alles, was sie gestartet haben, ohne jede Meldung. Am 30.11. und 02.12.2026
ist das fünfmal passiert, jedes Mal durch denselben Test mit einer Endlosschleife (12 GB in zwei Minuten), den
fortgesetzte Agenten immer wieder gestartet haben.

- **Jeder Testlauf läuft mit Grenze**, auch ein einzelner Test und auch in einem Worktree:

  ```bash
  systemd-run --user --scope --quiet --collect -p MemoryMax=2G -p MemorySwapMax=0 -- timeout 300 bun run test
  systemd-run --user --scope --quiet --collect -p MemoryMax=2G -p MemorySwapMax=0 -- timeout 120 bun test shared/positions.test.ts
  ```

  Nie `bun test …` oder `bun run test` ohne dieses Präfix. Dasselbe gilt für `bun -e` und Skripte, die neuen,
  noch nie gelaufenen Code ausführen (vor allem Parser und Schleifen über Bytes). Die ganze Suite braucht etwa
  0,7 GB und 35 s (gemessen am 02.12.2026, nach PLAN.md Abschnitt 24: Jeder Test-Upload rechnet jetzt
  Modellfassung und Vorschau mit sharp). Die Grenze nur anheben, wenn die Suite nachweislich mehr braucht.
- **Exit 137 oder „Killed“ heißt: Die Grenze hat gegriffen.** Der Code hat dann eine Endlosschleife oder frisst
  Speicher. Nicht ohne Grenze wiederholen und die Grenze nicht anheben, sondern den Test mit `-t '<Name>'`
  eingrenzen (weiter mit Grenze) und die Ursache beheben. Exit 124 heißt: Zeit abgelaufen.
- **Nach einer Unterbrechung ohne erkennbaren Grund** (Sitzung oder Agent wird fortgesetzt, das letzte Kommando
  hat kein Ergebnis) zuerst nachsehen: `journalctl --user --since "-2h" -g "systemd-oomd killed"`. Steht dort ein
  Eintrag, war das letzte Kommando vor dem Abbruch der Auslöser: nicht noch einmal ohne Grenze starten und den
  Befund dem Besitzer melden. Wer einen unterbrochenen Agenten fortsetzt, schreibt ihm das dazu, statt nur
  „mach weiter“.
`bun test` lädt alle Testdateien in einen Prozess, und `config.ts` liest die Umgebung nur einmal. Deshalb setzt
`server/test-env.ts` (über `bunfig.toml`, `[test] preload`) für alle Tests den Mock und einen eigenen temporären
Datenordner. Nur `server/worker.test.ts` benutzt die App-Datenbank; sein letzter Block („Nachgespielt“) leert sie
je Durchlauf und muss deshalb am Ende der Datei stehen.

Alles läuft mit Bun, nicht mit Node und npm: kein `npm`/`npx`, kein `tsx`, kein Vitest.
Bun lädt `.env` (und je nach `NODE_ENV` auch `.env.production`, `.env.local` usw.) von
selbst.

## Ohne Modell und ohne Kosten testen

`AI_PROVIDER=mock` liefert feste Leseergebnisse, gesteuert über den Dateinamen des Fotos
(`mockExtraction` in `server/ai.ts`):

| Dateiname enthält | Ergebnis |
| --- | --- |
| `lesung-<name>` | gespeicherte Lesung aus `<DATA_DIR>/mock-lesungen/<name>.json` (`<name>` bis zum ersten Punkt oder Unterstrich, also auch `lesung-<name>_2.jpg`); eine `Extraction` oder eine Datei der Bewertungswerkzeuge mit der Lesung in `output`; steht dort zusätzlich `delayMs`, dauert das Lesen so lange (gleichzeitiges Lesen testen: welche Lesung zuerst fertig ist); `positions` ist die Lage der Zeilen (`[Nummer, x1, y1, x2, y2]`, 0–999), sonst erfindet der Mock eine; `reread` ist eine eigene zweite Lesung fürs Nachlesen (sonst dieselbe). Geht allen anderen Namen vor. So lassen sich einmal bezahlte echte Lesungen (z. B. `data/eval/duplikate/lesungen/`) beliebig oft durch die App schicken; fehlt die Datei, landet das Foto im Fehlerzustand |
| `gesund` | Bon mit allen drei Einstufungen der Gesundheit: Bananen, H-Milch, Brot (bevorzugt), Schokolade mit Rabatt, Chips, Cola mit Pfand, Bier (nicht bevorzugt), Babybrei und Zahncreme (ignoriert); jede Position mit Produktart. Der Mock stuft nur bekannte Bon-Texte ein (`mockHealth` in `server/ai.ts`), Unbekanntes bleibt „noch nicht eingestuft“ |
| `grenzfall` | unsichere Einstufungen zum Prüfen (PLAN.md Abschnitt 15): Fruchtjoghurt, Nussschnecke und Knuspermüsli mit sicherer Kategorie, aber offener Gesundheit (Sicherheit 0,55–0,62, mit Vorschlag); „Backwaren-Mix“ mit vermutetem Namen – Kategorie (Vorschlag Backwaren, 0,62) und Gesundheit offen; Bananen und H-Milch sicher. Nach dem Einsortieren mit „merken“ übernimmt ein zweites Foto mit `grenzfall` die Regel statt des Vorschlags |
| `teil1` | Bon-Anfang mit Kopf, ohne Summe, 3 Zeilen |
| `teil2` | Fortsetzung ohne Kopf, mit Summe; die ersten zwei Zeilen überlappen mit `teil1` (sicher, wird automatisch angesetzt – mit nur einer gleichen Zeile gäbe es nur noch einen Vorschlag). Achtung: Teile werden über Uploads hinweg verbunden; ein einzelnes `teil2` setzt sich an ein früheres offenes `teil1` |
| `unscharf` | kein Bon erkannt, Foto landet im Fehlerzustand |
| `rabatt` | Bon mit Rabatt unter dem Artikel (`belongsTo` auf die Zeile darüber), Pfand mit Rabatt darunter (beide gehören zum Getränk darüber), Leergut (`deposit_return`) und Coupon auf den ganzen Einkauf (`appliesToReceipt`); Summe stimmt. Alles wird verknüpft, nur die drei Artikel bekommen eine Kategorie; Auswertung: 10,97 € Ausgaben, 1,50 € Pfand bezahlt, 0,75 € zurück, 2,94 € gespart |
| `rabattfrage` | Rabatt ohne Prozent und ohne Bezug zwischen Brot und Wasser (verschiedene Kategorien): Rabattfrage in der Prüfliste; dazu eine Tragetasche, die nur als „Sonstiges“ vorgeschlagen wird. Muss vor `rabatt` geprüft werden (enthält es) |
| `doppelt` | immer derselbe vollständige Bon (gleicher Händler, Tag, Uhrzeit 12:05, Summe, Bon-Nr. 0815, TSE-Nr. 123456); zwei verschiedene Dateien mit `doppelt` im Namen ergeben ein sicheres Duplikat, auch im selben Upload (das zweite Foto wird nicht angehängt, weil es einen Kopf zeigt und der Bon schon eine Summe hat) |
| `ohnedatum` | vollständiger Bon ohne Datum und Uhrzeit (`dateStatus` `missing`): Datum wird aus EXIF, Dateidatum oder Upload-Tag geschätzt |
| `datum6` | vollständiger Bon vom 6. des Vormonats: `dateText` „6.MM.JJJJ“, `dateStatus` `ok` – gedruckt war ein zweistelliger Tag, dessen erste Ziffer fehlt, und das Modell merkt es nicht; der Server bietet 06., 16. und 26. an |
| `czk` | Tankquittung nur in Kronen (`currency` `CZK`, Summe 1.588,00) mit Rabatt, Pfand und Leergut: zählt nicht mit, bis ein Euro-Betrag eingetragen ist; dann anteilig umgerechnet |
| `langsam` | vollständiger Bon; Lesen und Einordnen dauern je 4 s (Warteschlange beobachten, mehrere Fotos gleichzeitig sehen, Neustart während „Wird gelesen …“ oder „Wird eingeordnet …“ prüfen) |
| `nachlesen` | erste Lesung mit unsicherem, falschem Preis und abweichender Summe; das (nachgestellte) Nachlesen liest ihn richtig und gewinnt, die API zeigt den Preisunterschied |
| `schief`, `wirr`, `ohnelage` | Lage der Zeilen (PLAN.md Abschnitt 21), sonst wie „sonst“: schräg; von unten nach oben (unplausibel, wird verworfen); die Suche scheitert. In allen Fällen bleibt das Foto `done`. Ohne diese Wörter liegen die Zeilen gerade untereinander |
| sonst | vollständiger Bon, eine unsichere Zeile, ein vermuteter Name (`guess`, Kategorie mit Vorschlag Backwaren und Gesundheit mit Vorschlag Bevorzugt bleiben offen), Summe weicht um 0,30 € ab |

Außer bei `doppelt` ändern sich Uhrzeit und Bon-Nummer bei jedem Lesen (Startwert aus der
Startzeit des Servers), damit gleiche Mock-Bons nicht als Duplikate gelten. Eine Datei, die
schon einmal hochgeladen wurde, überspringt der Upload (gleicher SHA-256) – für einen weiteren
Mock-Bon eine andere Datei nehmen.

Im Mock ist das Nachlesen nachgestellt (Modellname `mock-nachlesen`, kostenlos) und liefert
außer bei `nachlesen` dasselbe Ergebnis wie die erste Lesung. `AI_REREAD_MODEL=` (leer)
schaltet es auch im Mock ab.

Die Gesundheit liefert der Mock mit Sicherheit 0,95 (sicher), bei `grenzfall` darunter (`mockHealth`).

**Einordnungstabelle:** Liegt `<DATA_DIR>/mock-einordnung.json` (Bon-Text → `{ category, confidence, health,
healthConfidence, productType }`, Kategorie als `key`, alle Felder freiwillig, Großschreibung egal), antwortet der Mock
beim Einordnen und Nachtragen für diese Texte danach – vor den festen Antworten. Unter den Schwellen bleibt es wie beim
Modell beim Vorschlag. Damit ordnet `scripts/demo-data.ts` seine erfundenen Artikel ein.

**`DEMO_TODAY=JJJJ-MM-TT`** setzt im Mock (nur mit `AI_PROVIDER=mock`, sonst übergangen mit Hinweis im Log) das
„heute“ des Servers fest: Auswertung, Vormonatsvergleich, Trend, Prognosen, Druck und das Datum der Mock-Bons
(`config.demoToday`, Test in `server/mock-rating.test.ts`). Der Browser hat seine eigene Uhr; die Bildschirmfoto-Skripte
stellen sie über das DevTools-Protokoll auf denselben Tag. Der Stichtag darf nicht nach dem echten Datum liegen, sonst
verwirft der Server die Aufnahmezeiten der Fotos.

Nachtragen (`POST /health/fill`) im Mock: `MOCK_RATE_DELAY_MS=8000` lässt jeden Bon so lange dauern, damit
man Warteschlange und drehenden Bogen sieht. Steht `(scheitert)` im Händlernamen (in einer **Kopie** der
Datenbank umbenennen), scheitert das Nachtragen für diesen Bon und er landet im Fehlerzustand.

Der Mock erzeugt keine API-Kosten (keine Zeilen in `ai_usage`). Um die Anzeige der Kosten mit
Zahlen zu sehen, in einer **Kopie** der Datenbank erfundene `ai_usage`-Zeilen einfügen.

**Lange Bons nachspielen** (PLAN.md Abschnitt 19): `server/fixtures/teile-upload.json` enthält erfundene,
anonymisierte Lesungen nach der Struktur eines echten Uploads (20 Fotos, zwei lange Bons auf je zwei Fotos,
dazu 7 ältere Bons und 20 Gegenproben). Die Lesungen unter `readings` als `<DATA_DIR>/mock-lesungen/<key>.json`
ablegen (`name` = `rawText`, `quantity` und `note` = `null` ergänzen) und die Fotos als `lesung-<key>.jpg` in
beliebiger Reihenfolge hochladen – so prüft `server/worker.test.ts` („Nachgespielt“) die Erkennung. Mit
Dateinummer und Aufnahmezeit: `lesung-<key>_<file>` und `lastModified` aus `modifiedAt`. Neu erzeugt wird die
Datei mit `bun scripts/eval-parts-fixture.ts` aus `data/eval/` (nur dort liegen die echten Lesungen). Aufnahmezeiten
und Dateinummern verschiebt das Skript bei jedem Lauf um neue Zufallswerte, die es nirgends festhält; erhalten bleiben
nur Reihenfolge und Abstände.

Über die Upload-Seite im Browser genügen beliebige JPEGs: Der Browser bereitet sie vor
(`web/src/photo-prep.ts`), der Inhalt wird im Mock nicht gelesen. So lässt sich der ganze
Ablauf prüfen:

```bash
NODE_ENV=production AI_PROVIDER=mock DATA_DIR=/tmp/hb-test PORT=3111 bun server/index.ts
```

Direkt an `POST /api/uploads` (Skripte, curl, Tests) nimmt der Server nur vorbereitete Originale (PLAN.md
Abschnitt 24): JPEG, richtig herum (ohne EXIF-Drehung), höchstens 12 MP – lange Seite 4032 px, kurze 3024 px –,
dazu `sha256` = JSON-Array mit dem SHA-256 der Datei vom Handy je Foto, sonst 400 („Foto 1 (…) ist nicht
vorbereitet (…)“). Modellfassung und Vorschau macht der Server selbst. Der Test-Helfer `upload` in
`server/worker.test.ts` schickt kleine JPEGs. Von Hand (im Projektordner, mit Speichergrenze):

```bash
systemd-run --user --scope --quiet --collect -p MemoryMax=2G -p MemorySwapMax=0 -- timeout 120 bun -e "const sharp = require('sharp'); const { fitOriginal } = require('./shared/photo.ts'); const { autoOrient: o } = await sharp('IMG.jpeg').metadata(); await sharp('IMG.jpeg').rotate().resize({ ...fitOriginal(o.width, o.height), fit: 'inside' }).jpeg({ quality: 90 }).toFile('/tmp/bon.jpg')"
curl -F photos=@/tmp/bon.jpg --form-string "sha256=[\"$(sha256sum IMG.jpeg | cut -c1-64)\"]" http://localhost:3111/api/uploads
```

Änderungen an der Oberfläche im Browser ansehen (Handybreite 390 px und Desktop), nicht nur
bauen. Hauptgerät ist ein iPhone in Safari.

## Vorführdaten und Bildschirmfotos (Landing-Page)

Nur erfundene Daten: Händler (Discount Nord, Frischmarkt Süd, Bäckerei Korn, Drogerie Lilie, Getränke Ost,
Wochenmarkt Südplatz in „Musterstadt“), Artikel, Preise und Nummern stehen in `scripts/demo-receipts.ts`. Nie etwas aus
`data/`, nie ein Modellaufruf (Server immer mit `AI_PROVIDER=mock`, `--no-env-file` und nur den nötigen Variablen).

```bash
systemd-run --user --scope --quiet --collect -p MemoryMax=2G -p MemorySwapMax=0 -- timeout 300 bun scripts/demo-data.ts --force
systemd-run --user --scope --quiet --collect -p MemoryMax=2G -p MemorySwapMax=0 -- timeout 600 bun scripts/landing-screens.ts
```

- **`scripts/demo-data.ts [ordner] [--today=JJJJ-MM-TT] [--port=3171] [--force]`** legt einen neuen Datenordner an
  (Standard `.demo-data/`, in `.gitignore`; nie in `data/`, ein fremder Ordner wird nie gelöscht): 14 Monate bis zum
  Stichtag (Standard: der letzte 18. – mitten im Monat), etwa 10 Bons im Monat im Wochenrhythmus, Rabatte, Pfand,
  Leergut, ein Coupon, ein langer Bon auf zwei Fotos (wird automatisch zusammengesetzt), ein doppelt fotografierter Bon.
  Alles über die echte App: Server im Mock mit `DEMO_TODAY`, Fotos (SVG mit sharp, vorbereitet wie im Browser, mit
  `sha256` und Aufnahmezeit) mit gespeicherten Lesungen samt Lage der Zeilen hochladen, Antworten aus
  `mock-einordnung.json`, dann wie ein Nutzer über die API: offene Kategorien und Gesundheit mit „merken“ beantworten,
  „Sonstiges“ ausdrücklich merken, eine Geschenkkarte ausschließen. Am Ende genau drei offene Fragen (vermuteter Name,
  unsichere Gesundheit, Duplikat); das Skript prüft das und bricht sonst ab. Einzige Änderung ohne API, nach dem Ende des
  Servers: `created_at` der Fotos, Bons und Verbindungen auf die Aufnahmezeit (der Server setzt die echte Uhrzeit; sonst
  stünden alle 14 Monate in der Warteschlange unter „Heute“). `demo.json` hält Stichtag, Zahlen und die IDs für die
  Bildschirmfotos fest, `extra/` die Fotos, die erst beim Fotografieren ausgewählt bzw. hochgeladen werden.
- **`scripts/landing-screens.ts [ordner] [--only=name,…] [--no-build] [--port=3172] [--cdp-port=9242]`** baut die App,
  startet den Server im Betrieb auf einer Kopie des Ordners, steuert headless Chromium über das DevTools-Protokoll
  (`scripts/cdp.ts`, ein WebSocket ohne Abhängigkeit; Uhr der Seite auf den Stichtag, Zeitzone Berlin) und schreibt WebP
  nach `landing/public/screens/` (Handy 390 × 844, Desktop 1440 × 900, je doppelte Dichte; Qualität so hoch, dass Handy
  unter 250 KB und Desktop unter 600 KB bleibt). Je Aufnahme eine Zeile mit Größe; Exit 1 bei Fehlerkasten oder Fehlern
  in der Konsole. Jede Aufnahme ist ein Eintrag in `SCREENS` (Adresse, Darstellung, Klicks, Warten), Panels werden erst
  nach dem Hereingleiten aufgenommen. Zeiträume: Übersicht am Handy „Dieses Jahr“, am Desktop „Alles“, das Panel
  „Zeitraum“ mit „Letzte 12 Monate“, sonst der Monat des Stichtags; `desktop-positionen` mit eingeklappter Seitenleiste
  (`hb-sidebar`). Zuletzt laden `phone-menue` und `phone-warteschlange` fünf Fotos hoch (zwei schnell gelesen, drei
  brauchen 90 s), damit Menü und Warteschlange „2 von 5“ zeigen. Der Fotobetrachter kann keine Zeile markieren; die
  Markierung zeigt nur `phone-pruefen`. Unterzeilen und Alt-Texte der Fotos stehen in `landing/src/screens.ts`.
- Ports: Server 3171/3172, Chromium 9242 (nie 3000 oder 5173).

Jeder Bildschirm im Band „Design“ der Landing-Page ist ein Paar mit gleichem Zustand, hell und `-dunkel` (`desktop-bon`, `phone-uebersicht`, `phone-menue`; das dunkle Menü direkt nach dem hellen, beim selben Stand der Warteschlange).

## Regeln im Code

- **Sprache:** Oberfläche, Fehlermeldungen, Kommentare und Doku sind deutsch. Bezeichner
  im Code sind englisch. Commit-Messages englisch. Ausnahme: `README.md` ist englisch (für GitHub).
- **Geld** ist immer ganze Cent (`priceCents`), nie Fließkomma-Euro. Umrechnen nur an den
  Rändern: `eurosToCents` beim Modell-Ergebnis, `parseCents`/`eur` in `web/src/format.ts`.
- **Datum** als ISO-String `YYYY-MM-DD`.
- **API-Vertrag** steht in `shared/types.ts`. Wer einen Endpunkt ändert, ändert dort Typ
  und Endpunkt-Liste mit, und `web/src/api.ts` dazu.
- **Fehler der API:** `{ error: string }` mit deutschem, direkt anzeigbarem Text.
- **Datenbank-Schema** ändert sich nur über einen neuen Schritt in `server/migrations.ts`
  (nächste Nummer, nie einen eingecheckten Schritt ändern) mit Test in
  `server/migrations.test.ts`. Kategorien werden per `key` abgeglichen (`syncCategories`), nie
  per ID. Vor dem ersten ausstehenden Schritt sichert der Server nach `<DATA_DIR>/backups/`.
- **Logik ohne Datenbank und ohne Modell** gehört nach `server/logic.ts` (Zeilenarten:
  `server/lines.ts`) und bekommt Tests. Gruppierung, Überlappung, Summenprüfung und die
  Zuordnung von Rabatten sind das Herz der App. Logik, die auch der Browser braucht (Filtern,
  Sortieren und Gruppieren der Positionen-Seite, Zustand in der Adresse), liegt in
  `shared/positions.ts` mit Tests in `shared/positions.test.ts`.
- **Zustand in der Adresse:** Der Zeitraum der Auswertung steht als `?von&bis` in der Adresse
  (`usePeriod()` in `web/src/period.ts`, Rechnen und Namen in `shared/period.ts`), gilt für Übersicht,
  Positionen, Bons und Gesundheit und wird nur im Kopf geändert (`web/src/nav.tsx`, PLAN.md Abschnitt 25);
  auf der Positionen-Seite steht der ganze Zustand in der Adresse (`parseQuery`/`toSearch`). Filter, Suche, Sortierung und Zeitraum ersetzen den Verlaufseintrag
  (`replace`), Drill-downs und Seitenwechsel legen einen neuen an. Abfragen der Positionen-Seite
  rechnen wie `/stats` mit `attributeAmounts` (`server/items.ts`); die Summe aller Positionen ist
  genau die Summe der Auswertung.
- **Zeilenarten:** Rabatte, Pfand und Leergut haben keine eigene Kategorie und werden nie
  eingeordnet; Rabatte zählen zur Abfragezeit bei ihrem Artikel (`attributeAmounts`), Pfand
  und Leergut als eigener Saldo. Wer Positionen eines Bons ändert, anlegt, löscht, trennt oder
  zusammenführt, ruft danach `relinkReceipt` auf. Regeln lernen nur aus Artikeln.
- **Einordnen:** „Sonstiges“ vergibt die App nie automatisch und merkt es nur, wenn der Nutzer
  es ausdrücklich will. Vermutete Namen (`name_source = guess`) werden nie automatisch
  eingeordnet.
- **Gesundheit** (`items.health`, PLAN.md Abschnitt 15) ist unabhängig von Kategorie und
  „Ausgeschlossen“: Keines ändert das andere. „Ignoriert“ wirkt nur auf die Prozente der Gesundheit,
  „Ausgeschlossen“ dagegen überall. Was der Nutzer von Hand setzt (`health_source = user`), überschreibt
  später weder Modell noch Regel. Gerechnet wird wie überall über `server/counting.ts`.
- **Unsicher heißt offen:** Wie die Kategorie gilt auch die Gesundheit des Modells nur ab einer
  Schwelle (`HEALTH_MIN_CONFIDENCE`, 0,7) und nie bei vermutetem Namen (`decideHealth` in
  `server/logic.ts`); sonst bleibt `health` `NULL` mit `suggested_health` und die Position liegt in der
  Prüfliste. Offenes zählt in keinem Prozent, ändert aber nichts an Summen und Kategorien. In der
  Oberfläche ist „unsicher“ überall gestrichelt mit „?“ und dem Vorschlag (`UnsureTag`, `SuggestButton`).
- **Überlappende Zeilen** werden mit `items.overlap = 1` markiert, nie gelöscht – sonst
  gehen sie beim Trennen eines Bons verloren. Alle Summen und Listen filtern `overlap = 0`.
- **Teile langer Bons** (PLAN.md Abschnitt 19, `server/parts.ts`): Automatisch zusammengesetzt wird nur bei
  mindestens 2 gleichen Artikelzeilen in Folge (`findSeam`), wenn oben die Summe und unten der Kopf fehlt und der
  Händler nicht widerspricht; alles Schwächere ist nur ein Vorschlag. Jede Nahtstelle steht in `part_links`; wer
  Bons zusammenführt oder trennt, geht über `mergeReceipts`/`splitReceipt` (speichern die Verbindung, Trennen merkt
  sie als abgelehnt). Ein abgelehntes oder getrenntes Paar wird nie wieder verbunden oder vorgeschlagen. Duplikate
  erst prüfen, nachdem zusammengesetzt ist.
- **Warteschlange** (`server/worker.ts`, ARCHITEKTUR.md „Gleichzeitig lesen“): Bis zu `AI_PARALLEL` Fotos
  (Standard 3) werden gleichzeitig gelesen und eingeordnet, zugeordnet wird eins nach dem anderen in der
  Reihenfolge, in der sie geholt wurden. Was von schon zugeordneten Fotos abhängt (Nachlese-Bewertung,
  Zuordnen, Zusammensetzen, Duplikate), gehört hinter `await turn` und in denselben synchronen Abschnitt
  ohne `await` bis zur Transaktion. Die Nachlese-Bewertung (`judge`) ordnet probeweise zu und rollt zurück:
  `placePhoto` und `joinParts` dürfen deshalb nur die Datenbank ändern (keine Dateien, kein Log).
  Nachlesen nachholen (PLAN.md Abschnitt 22) entscheidet das letzte Foto eines Uploads hinter `await turn` und holt
  es nach, bevor es seinen Platz freigibt (`release`); ein Nachholen ändert an der Position nur Preis und Lesestatus
  der wartenden Zeile, nie, was der Nutzer gesetzt hat. Der Zustand steht in `photos.catch_up` (Schritt 14): Nach
  einem Neustart wird nachgeholt, was fehlt, aber nichts zweimal (nur ein Abbruch mitten im Aufruf wiederholt ihn).
  Nach einem `await` im Einordnen kann der Bon des Fotos ein anderer
  sein (angesetzt): neu lesen statt die alte ID zu benutzen. Wiederholungen bei 429 und anderen
  vorübergehenden Fehlern macht das AI SDK (`maxRetries: MODEL_RETRIES` an jedem Modellaufruf in
  `ai.ts`); keine eigene Schleife darum bauen.
- **Lage der Zeilen** (PLAN.md Abschnitt 21): kommt aus einem eigenen Aufruf nach dem Einordnen (`locatePhoto` in
  `worker.ts`), nur für Fotos mit einer Frage, nie aus der Leseanfrage. Er kostet Geld: Kein neuer Versuch nach
  einem Fehler, und direkt vor dem Aufruf prüfen, ob es die Frage noch gibt. Nur mit gemessenem Modell: Gleichmäßig
  verrutschte Zeilen (gpt-6-luna) erkennt `checkPositions` nicht. Im Zweifel keine Markierung.
- **Bilder eines Fotos** (PLAN.md Abschnitt 24, `server/photo-files.ts`): Das Modell bekommt nur die Modellfassung
  (`photoFile`, `uploads/`, über `imagePart` in `ai.ts`), nie das Original (`originals/`) und nie die Vorschau
  (`previews/`). Die Modellfassung macht nur `normalizePhoto` – wer daran etwas ändert, misst neu (alle Messungen
  gelten für genau diese Bilder). Dateien löscht nur `removePhotoFiles` beim Löschen eines Fotos oder Bons, nie etwas
  beim Start. Listen und kleine Vorschaubilder laden `previewUrl`, alles Große und alle Ausschnitte `imageUrl`.
- **Einträge von Hand** (PLAN.md Abschnitt 27, `server/manual.ts`): Ein Einkauf ohne Bon ist ein Bon ohne Fotos mit
  `receipts.origin = manual` – nie aus „keine Fotos“ schließen. Kein Modellaufruf beim Eintragen. Er hat keine
  gedruckte Summe (`receiptStatus` mit `manual`), sein Datum ist immer vom Nutzer, seine Positionen haben
  `photo_id = NULL`; eine Position ohne Namen trägt die Kategorie als Text und einen leeren `rule_key` (lernt und erbt
  nichts). Bei Duplikaten ist er nie das Original, und zwei Einträge von Hand werden nie verglichen. `checks.ts` läuft
  auch in älteren Migrationsschritten: Spalten, die es erst später gibt, dort nur über `hasOrigin` ansprechen.
- **Was mitzählt:** (möglicherweise) doppelte Bons und Bons in Fremdwährung ohne Euro-Betrag
  zählen in keiner Summe mit – SQL-Bedingung `COUNTED_SQL` aus `server/store.ts`,
  `ReceiptSummary.counted` in der Oberfläche. Duplikate werden nie automatisch gelöscht.
- **Datum:** Der Server entscheidet (`resolveReceiptDate`); ein vom Nutzer gesetztes Datum
  (`date_source = user`) überschreibt niemand. Von Hand nur von 2000 bis übermorgen (`receiptDateProblem`: ein
  Datumsfeld macht aus „26“ das Jahr 0026). Monate und Jahre ganzzahlig rechnen, nie mit `Date.UTC` (bildet die
  Jahre 0–99 auf 1900–1999 ab). „Heute“ und der Upload-Tag gelten in `TZ`
  (Standard `Europe/Berlin`, `dayInZone`), nie `toISOString().slice(0, 10)` – SQLite speichert UTC.
- **Keine neuen Abhängigkeiten** ohne Not. Diagramme sind aus `div`s gebaut, es gibt keine
  Chart- und keine CSS-Bibliothek, kein ORM (SQL direkt mit `bun:sqlite`). Ausnahme, vom Besitzer
  gewollt: Für Sicherheitsrelevantes wie Hashes eine erprobte kleine Bibliothek statt eigenem Code
  (`js-sha256`). Versionen exakt festlegen und keine nehmen, die jünger als zwei Wochen ist.
- **Datenbank:** nur `bun:sqlite`. `better-sqlite3` lädt unter Bun nicht (Absturz beim Laden
  des nativen Moduls). `.get()` liefert ohne Treffer `null`, nicht `undefined` – also mit
  `!row` oder `?? …` prüfen, nie mit `=== undefined`. Die Datenbank ist `strict`:
  fehlende Parameter sind ein Fehler.
- **Server** ist `Bun.serve` mit Hono (`serveStatic` aus `hono/bun`), kein `@hono/node-server`.
- **Barrierefreiheit:** echte `button`/`a`/`label`, Tippflächen mindestens 44 px, Status nie
  nur über Farbe (immer Symbol und Text), keine Emojis.
- **API-Kosten** stehen in der Tabelle `ai_usage` (ein echter Modellaufruf je Zeile, Tokens und
  Kosten in Millionstel US-$ zum Zeitpunkt des Aufrufs, `server/usage.ts`; Preise nur in
  `server/pricing.ts`, unbekannt = `NULL`, nie schätzen). Gespeichert wird nur im Ablauf der App
  (`worker.ts`, `/review/recheck-other` in `api.ts`) mit `recordCalls`, nie in `ai.ts`: Wer einen
  neuen Modellaufruf einbaut, meldet ihn als `ModelCall` und speichert ihn beim Aufrufer. Die
  Bewertungsskripte (`scripts/eval-*.ts`) laden weder `db.ts` noch `usage.ts` und dürfen nie in
  die App-Datenbank schreiben – Mess- und Testläufe zählen nicht als API-Kosten. Tests benutzen
  den Mock (schreibt keine Zeilen) oder die nachgestellte API in `server/fake-openai.ts`, nie
  OpenAI.
- **Messen statt schätzen:** Änderungen an Prompt, Modell oder Klassifizierer werden mit
  `scripts/eval-extraction.ts` bzw. `scripts/eval-classify.ts` gemessen (docs/BEWERTUNG.md).
  Die Testdaten liegen in `data/eval/` und nie im Repository; Tests benutzen nur erfundene Daten.
- **AI SDK:** Version 7. `generateObject` ist dort veraltet; strukturierte Ausgabe läuft über
  `generateText` mit `Output.object`. Die Schnittstellen ändern sich schnell – vor Änderungen
  die mitgelieferte Doku unter `node_modules/ai/docs/` lesen statt aus dem Gedächtnis zu
  arbeiten.

## Landingpage (`landing/`)

Eigenes kleines Projekt nur für den Browser: eine Seite, die die App vorstellt (React, Vite, TypeScript; kein
Backend, eigenes `package.json` und `bun.lock`, keine Workspaces). Texte deutsch und englisch: Sprache aus `?lang=`,
dem Umschalter DE / EN (gemerkt) oder dem Browser, sonst Englisch (`landing/src/i18n.ts`); jeder Text steht als
`{ en, de }` in `content.ts`, `screens.ts` oder `site.ts`, eine fehlende Sprache lässt `typecheck` und `build`
scheitern; der Kopf von `index.html` bleibt englisch. Hell oder dunkel wie das System, übersteuert vom Schalter Sonne /
Mond (gleicher Baustein wie DE / EN, `landing/src/Switch.tsx`); gemerkt wird nur eine Abweichung vom System
(`landing/src/theme.ts` und dieselbe Regel im Skript im Kopf von `index.html`, das `data-theme` vor dem ersten Zeichnen
setzt). Bildschirmfotos der App (deutsch, nie übersetzt) mit
erfundenen Daten als WebP in `landing/public/screens/` (Liste mit Alt-Texten in `landing/src/screens.ts`, erzeugt mit
`bun scripts/landing-screens.ts`; fehlt eine Datei, zeigt die Seite einen Platzhalter). Alle Angaben des Besitzers
(Name, Links, Adresse der Seite) stehen nur in `landing/src/site.ts`. Einzelheiten in `landing/README.md`.

```bash
cd landing && bun install
bun run dev          # Port 5180
bun run build        # nach landing/dist/ (statisch, base './'), warnt vor übrigen Platzhaltern
bun run typecheck
bun run check        # listet übrige Platzhalter wie [YOUR NAME], Exit 1 solange einer übrig ist
```

`bun run typecheck` und `bun run test` im Hauptordner erfassen `landing/` nicht. Wer dort etwas ändert, lässt vor dem
Commit in `landing/` `bun run typecheck` und `bun run build` laufen (mit Speichergrenze wie oben). Die App hängt
nicht von `landing/` ab und umgekehrt; Schriften und Farben sind Kopien aus `web/`.

GitHub Pages: `.github/workflows/landing-pages.yml` veröffentlicht `landing/dist/` bei jedem Push nach `develop`, der
`landing/` ändert, oder von Hand (ohne Prüfung auf Platzhalter: vorher selbst `bun run check`),
Actions nur mit vollem Commit-SHA, `bun-version` dort gleich der lokalen Bun-Version (README der Landingpage).

## Geheimnisse

- `.env` und `data/` sind in `.gitignore` und dürfen nie eingecheckt werden.
- Benutzernamen, Passwörter, Hashes und API-Keys erscheinen nirgends im Repository, auch
  nicht in Beispielen, Tests oder Doku. `.env.example` enthält nur leere Felder.
- Nichts aus den echten Bons und dem Leben des Haushalts gehört ins Repository: keine echten Beträge, Bon-Texte,
  Händler mit Ort, Dateinamen oder Aufnahmezeiten von Fotos, Orte und keine Angaben dazu, wer im Haushalt lebt oder
  was jemand kauft. Beispiele in Doku, Tests und auf der Musterseite sind erfunden (Händler und Artikel wie in
  `scripts/demo-receipts.ts`). Händlerketten nur nennen, wo sie eine Eigenheit des Bon-Formats erklären.

## Git

- Gearbeitet wird auf `develop` (Standard-Branch des Repositories).
- Pull Requests nur, wenn der Besitzer darum bittet.

## Betrieb auf dem Rechner des Besitzers aktualisieren

Auf dem Rechner, auf dem auch entwickelt wird, läuft die App dauerhaft mit den echten Bons – als eigener Klon,
getrennt von diesem Arbeitsordner (ein `bun run build` oder ein halbfertiger Migrationsschritt hier darf den Betrieb
nie treffen):

| Was | Wo |
| --- | --- |
| Code | `~/.local/lib/haushaltsbuch` (Klon von `origin/develop` mit eigenem `node_modules/` und `dist/`, ohne `.env`) |
| Daten (`DATA_DIR`) | `~/.local/share/haushaltsbuch` |
| Sicherungen vor Updates | `~/.local/share/haushaltsbuch-sicherungen/<Zeitpunkt>/` (Datenbank und Bilder, siehe unten) |
| Einstellungen und API-Key | `~/.config/haushaltsbuch/env` (nur für den Besitzer lesbar, `EnvironmentFile` des Dienstes) |
| Dienst | `~/.config/systemd/user/haushaltsbuch.service` (startet mit dem Rechner, lauscht nur auf `127.0.0.1:3210`) |
| Adresse | `tailscale serve` als Dienst `svc:haushaltsbuch` (HTTPS, nur im Tailnet) |

Aktualisieren, nur wenn der Besitzer darum bittet. Der Klon holt von GitHub, nicht aus diesem Ordner – was laufen
soll, muss also eingecheckt und nach `develop` gepusht sein:

```bash
# 1. Wird gerade gelesen? Muss "busy":false zeigen, sonst warten.
curl -s http://127.0.0.1:3210/api/queue | grep -o '"busy":[a-z]*'

# 2. Sicherung des Datenordners, vor jedem Update: Datenbank und die drei Bilder-Ordner
ziel=~/.local/share/haushaltsbuch-sicherungen/$(date +%Y-%m-%dT%H-%M-%S)
mkdir -p "$ziel"
sqlite3 -readonly ~/.local/share/haushaltsbuch/haushaltsbuch.sqlite "VACUUM INTO '$ziel/haushaltsbuch.sqlite'"
cp -a --reflink=auto ~/.local/share/haushaltsbuch/{uploads,originals,previews} "$ziel/"
sqlite3 -readonly "$ziel/haushaltsbuch.sqlite" 'PRAGMA integrity_check'    # muss „ok“ liefern, sonst nicht weitermachen

# 3. Update
cd ~/.local/lib/haushaltsbuch
git pull --ff-only
bun install --frozen-lockfile
bun run build
systemctl --user restart haushaltsbuch
journalctl --user -u haushaltsbuch -n 20 --no-pager -o cat    # muss mit „Haushaltsbuch läuft auf …“ enden
```

- **Vor jedem Update den Datenordner sichern** (Schritt 2), auch wenn keine Migration ansteht: Die Sicherung des
  Servers vor einer Migration enthält nur die Datenbank, nie die Bilder, und ohne Migration gibt es gar keine.
  `VACUUM INTO` liefert bei laufendem Server eine in sich stimmige Kopie der Datenbank (die Datei nie mit `cp`
  kopieren – daneben liegt das WAL); die Bilder ändern sich nach dem Hochladen nicht mehr. Die Sicherungen liegen in
  `~/.local/share/haushaltsbuch-sicherungen/<Zeitpunkt>/`, außerhalb des Datenordners, auf derselben Platte (auf btrfs
  als Reflink, also fast ohne Platz) – sie helfen nach einem missglückten Update, nicht bei einer kaputten Platte.
  Gelöscht wird dort nie automatisch und nur vom Besitzer. Zurückspielen nur, wenn der Besitzer darum bittet: Dienst
  anhalten, Datenbank (ohne `-wal` und `-shm` daneben) und die drei Ordner aus der Sicherung zurücklegen, Dienst
  starten – mit dem Code, der zur Sicherung passt.
- **Immer bauen und neu starten, direkt nacheinander:** Der Server liest `dist/index.html` nur beim Start; zwischen Build
  und Neustart zeigt die laufende App auf Dateien, die es nicht mehr gibt.
- **Migrationen** laufen beim Neustart auf den echten Daten, nach einer Sicherung in
  `~/.local/share/haushaltsbuch/backups/`. Scheitert ein Schritt, startet der Server nicht und das Log nennt die
  Sicherung: nichts von Hand reparieren, sondern dem Besitzer melden.
- **Nicht neu starten, während Fotos gelesen werden** (Warteschlange in der App): Unterbrochene Fotos kommen zwar zurück
  in die Warteschlange, der abgebrochene Modellaufruf wird aber noch einmal bezahlt.
- **Einstellungen ändern:** `~/.config/haushaltsbuch/env` bearbeiten, dann `systemctl --user restart haushaltsbuch`.
  Den Inhalt der Datei nie ausgeben oder kopieren (API-Key).
- **Tests, Mock, Skripte und Testserver nie auf diesen Datenordner oder Port 3210 richten.** Zum Ausprobieren mit
  echten Daten wie überall eine Kopie des Datenordners nehmen.

### Tailscale

Die App lauscht nur lokal; ins Tailnet bringt sie `tailscale serve` als Tailscale-Dienst mit eigenem Namen und
HTTPS-Zertifikat (`https://haushaltsbuch.<tailnet>.ts.net`; der Name des Tailnets steht nicht im Repository). Dafür
müssen drei Dinge zusammenpassen, die ersten zwei kann nur der Besitzer ändern:

1. **Admin-Konsole:** Der Dienst ist dort definiert (Services, „Define a Service“: `haushaltsbuch`, `tcp:443`).
2. **Richtlinie des Tailnets:** ein Grant von `autogroup:member` auf `svc:haushaltsbuch` mit `tcp:443` (der allgemeine
   Grant `*` → `*` gilt für Dienste nicht) und unter `autoApprovers.services` der Eintrag
   `"svc:haushaltsbuch": ["tag:server"]`. Nur getaggte Geräte dürfen Dienste anbieten; der Rechner trägt `tag:server`.
3. **Auf dem Rechner**, einmalig (bleibt über Neustarts erhalten):
   `tailscale serve --service=svc:haushaltsbuch --https=443 http://127.0.0.1:3210`

- **Nachsehen:** `tailscale serve status` zeigt die Weiterleitung. Antwortet die Adresse nicht, obwohl alles
  eingetragen ist, hat der Rechner den Dienst angeboten, bevor es ihn gab: `tailscale serve drain svc:haushaltsbuch`,
  dann `tailscale serve advertise svc:haushaltsbuch`. Die erste Anfrage danach wartet einige Sekunden auf das
  Zertifikat.
- **Nie `tailscale serve reset`:** Das löscht auch die anderen Dienste dieses Rechners. Nur diesen einen entfernt
  `tailscale serve clear svc:haushaltsbuch`, und nur, wenn der Besitzer darum bittet. Nie `tailscale funnel`
  (öffentlich).
- **Port 3000 ist auf diesem Rechner nicht privat:** Was auf `127.0.0.1:3000` lauscht (also auch `bun run dev`), ist
  im Tailnet über den Dienst `svc:test` erreichbar. Deshalb läuft der Betrieb auf 3210 und Testserver nie auf 3000.
- **Was die App davon merkt:** Der Proxy reicht `Host` unverändert durch und schickt `X-Forwarded-Proto: https`.
  Schreiben funktioniert also (`sameOriginWrites`), ein Sitzungs-Cookie bekäme `Secure`, und der Browser hat einen
  sicheren Kontext. `HOST` bleibt `127.0.0.1`, sonst wäre die App am Proxy vorbei im Heimnetz erreichbar.
- **Über die Adresse nur lesen:** Dahinter liegen die echten Daten. Zum Prüfen nach einem Update genügt
  `curl -s -o /dev/null -w '%{http_code}\n' https://haushaltsbuch.<tailnet>.ts.net/api/me` (muss 200 liefern).

## Was noch nicht geprüft ist

Beträge aus echten Bons sind hier und in docs/PLAN.md durch erfundene in derselben Größenordnung ersetzt (sie gehen
weiter richtig auf); Anzahlen, Anteile, Kosten der Modellaufrufe und Messwerte sind die gemessenen.

Stand 2026-11-28, Schema v3: Mit `scripts/eval-extraction.ts` gemessen auf 7 echten Bons
des Besitzers und einem erzeugten schwierigen Bon (je ein Foto, 2 Läufe, `gpt-6.1-terra` mit
`low`): alle Preise und Summen exakt, keine Lesefehler im Bon-Text, keine verpassten Kürzel,
ein falscher Name (als `guess` gekennzeichnet), Zeilenart 300/300, eine fehlende Ziffer im Datum
als `?` mit `uncertain` erkannt; Ø 17 s, max. 38 s, etwa 1,3 ct pro Bon. Das Nachlesen
wurde auf diesen Fotos nicht ausgelöst. Einmal ausgelöst und durchgelaufen ist es in der
App mit einem Foto, auf dem die Summe abgeschnitten war (astra las nach, kein Fehler); ein
Nachlesen, das Preise korrigiert, ist nur mit dem Mock geprüft. Ob Bezüge (`belongsTo`) stimmen,
misst das Werkzeug noch nicht (die Referenz hat keine).

Stand 2026-11-28, Zeilenarten und Kategorien (Phase 2): Einordnen mit `CLASSIFIER=both`
(gpt-6-luna plus Decisions) mit `scripts/eval-classify.ts` gemessen (2 Läufe, 127 Artikel):
jeder Vorschlag richtig, 95 % automatisch, kein Fehler unter den automatischen. Einmal der ganze
Ablauf in der App mit den 8 Fotos aus `data/eval/fotos` in einem Upload: Bons richtig getrennt,
alle Summen stimmen, kein Nachlesen nötig, alle Rabatt- und Pfandzeilen dem richtigen Artikel
zugeordnet (am Foto nachgesehen), 120 von 127 Artikeln automatisch und richtig eingeordnet,
7 mit richtigem Vorschlag in der Prüfliste. „Sonstiges neu prüfen“ lief einmal mit echten
Modellen auf einer Kopie der Testbetrieb-Datenbank (12 Positionen, 5 s, alle Vorschläge
richtig). Die Migration auf Schritt 4 lief auf dieser Kopie ohne Verlust (12 Regeln vorher und
nachher, 3 davon greifen jetzt zusätzlich für Lesungen nach Schema v3).

Stand 2026-11-28, Datum, Duplikate, Währung (Phase 3): einmal in der App mit echten Modellen
(`gpt-6.1-terra`, `gpt-6-luna`, `CLASSIFIER=both`): die 8 Fotos aus `data/eval/fotos` in einem
Upload, danach eines davon noch einmal (bytegleich) und eine oben beschnittene, neu kodierte Kopie
eines Discounter-Bons. Die gleiche Datei wurde übersprungen und mit Link zum Bon gemeldet, die Kopie als
sicher doppelt markiert und nicht mitgezählt (Summe des Monats wie ohne sie). Die Tankquittung
druckt Euro und Kronen; gelesen wurde `EUR` (Summe stimmt), das Datum mit „?“ für
die abgeschnittene erste Ziffer – der Server bot drei Lesarten (06., 16., 26.) an. Die zwei Bons
ohne Datum zählen geschätzt am Upload-Tag. Eine echte Quittung nur in Fremdwährung gab es nicht;
Umrechnen und Zurücknehmen sind nur mit dem Mock (`czk`) und Tests geprüft. Die Migration auf
Schritt 5 lief auf einer Kopie der Testbetrieb-Datenbank ohne Fehler (Integrität ok).

Stand 2026-11-28, Positionen-Seite und Detailseite (Phase 5): nur mit dem Mock und einer Kopie der
Testbetrieb-Datenbank in headless Chromium angesehen (390 und 1440 px, hell und dunkel): Filter,
Zähler, Schnellabfragen, Produkt- und Händler-Ansicht, Sortierköpfe, Suche, Zurück im Browser,
Neuladen, Blättern und „Kategorie speichern“ mit „merken“ (frühere Käufe umgestellt, Prüfliste
aktualisiert). Die Summe aller Positionen eines Monats stimmte mit der Auswertung überein
(655,40 €, gespart 12,60 €). Nicht geprüft: iPhone Safari (natives Auswahlfeld, `:has()` bei den
Kategorie-Feldern, Zurück-Geste), Bildschirmleser, ein ganzes Jahr mit echten Datenmengen.

Stand 2026-11-28, Ausgeschlossene Positionen und Bons (PLAN.md Abschnitt 14): ohne echte
Modellaufrufe (alle Testserver mit `AI_PROVIDER=mock`), auf einer Kopie der echten Datenbank des
Besitzers (Migration auf Schritt 6 mit Sicherung, Integrität ok) und mit dem Mock, in headless
Chromium bei 390 und 1440 px, hell und dunkel. Auf der Kopie: eine private Position (Geschenkkarte) auf
einem gemeinsamen Tankstellen-Bon ausgeschlossen → November 612,40 € → 562,40 €, ihre Kategorie um genau
diesen Betrag kleiner, der Bon zeigt „davon ausgeschlossen 50,00 € · im Haushaltsbuch 61,30 €“, „Summe
stimmt“ bleibt; ein ganzer Bon
aus- und wieder eingeschlossen ergibt dieselbe Auswertung wie vorher. Dass das Modell
„Ausgeschlossen“ nie angeboten bekommt, prüft ein Test mit mitgelesenen Anfragen (ohne Netz), nicht
ein echter Aufruf. Nicht geprüft: iPhone Safari (die Gruppen im nativen Auswahlfeld, die Schraffur),
Bildschirmleser, das Anhängen eines echten Folgefotos an einen ausgeschlossenen Bon (nur Mock und
Test).

Stand 2026-11-28, API-Kosten (`ai_usage`, Schritt 7): nur mit dem Mock, mit einer nachgestellten
OpenAI-API (`server/fake-openai.ts`, erfundene Tokens, echter Weg durch das AI SDK) und mit von Hand
eingefügten Zeilen in einer Kopie der Testbetrieb-Datenbank angesehen (headless Chromium, 390 und
1440 px, hell und dunkel). **Echte Usage-Werte von OpenAI sind nicht gesehen:** weder, ob gpt-6-luna
mit `promptCacheOptions: explicit` beim Einordnen wirklich nichts mehr in den Cache schreibt, noch
was die Decisions API in `providerMetadata.openai.usage` tatsächlich meldet (Feldnamen nur aus dem
SDK-Quelltext), noch ob OpenAI Decisions zu den Token-Sätzen von gpt-6-luna abrechnet. Die Summen der
App sind mit dem OpenAI-Konto nicht abgeglichen.

Stand 2026-11-28, doppelt fotografierte Bons: mit `scripts/eval-duplicates.ts` gemessen auf je drei
mit sharp erzeugten Zweitfotos von 4 echten Bons (gedreht, heller/dunkler, unscharf, halbe
Auflösung, oben oder unten abgeschnitten; 12 Lesungen mit `gpt-6.1-terra`, 0,10 $) und den
gespeicherten Lesungen der Originale. Alle 40 Paare desselben Bons erkannt (28 sicher, 12 möglich,
darunter Teilfotos ohne Summe), keines von 334 Paaren verschiedener Bons; künstlich eingesetzte
Lesefehler (Uhrzeit, Summe, Preis, Bon-Nummer, Händler) 28 von 28 erkannt. Einmal der Ablauf mit dem
Mock (`lesung-<name>`) und diesen Lesungen auf einem Testserver: gleicher Bon im selben Upload,
Teilfoto vor dem ganzen Bon, drei Kopien mit gelöschtem Original; Bon-Detail und Prüfliste mit
beiden Fotos nebeneinander in headless Chromium (390 und 1280 px). Nicht geprüft: echte zweite
Handyfotos desselben Bons, echte Lesefehler bei Uhrzeit oder Summe (kamen in den 12 Lesungen nicht
vor), Bons mit Kartenzahlung oder gelesener TSE-Nummer.

Stand 2026-11-29, Gesundheit und Produktart (PLAN.md Abschnitt 15): Einordnen mit Gesundheit und
Produktart im selben Aufruf mit `scripts/eval-classify.ts` auf den 8 Testbons gemessen (2 Läufe
`both-luna-gesund`, dazu einmal das Nachtragen mit `rateItems`; zusammen 3,0 ct), Ergebnisse in
PLAN.md Abschnitt 15. Der Ablauf in der App ist nur mit dem Mock (`gesund`), der nachgestellten
OpenAI-API in den Tests und einer Kopie der echten Datenbank (Migration auf Schritt 9, Nachtragen im
Mock, Einstufung für die Seite aus der Referenz von Hand gesetzt) angesehen, in headless Chromium bei
390 und 1440 px, hell und dunkel; Ändern auf der Seite „Gesundheit“ und im Positions-Detail per Skript
im Browser ausgelöst. Nicht geprüft: Nachtragen mit dem echten Modell in der App (nur über das
Skript), Produktarten über viele Wochen (ob die Liste bekannter Produktarten im Prompt die Begriffe
wirklich stabil hält), der Verlauf mit mehreren echten Monaten, iPhone Safari (natives Auswahlfeld
an der Zeile, Punktraster).

Stand 2026-11-29, unsichere Einstufungen (PLAN.md Abschnitt 15, „Sicherheit der Gesundheit“): Die
Sicherheit der Gesundheit und die Schwelle 0,7 sind mit `scripts/eval-classify.ts` auf den 8 Testbons
gemessen (ein Lauf ohne, drei mit Beispielen für Grenzfälle im Prompt, darunter einmal das Nachtragen;
zusammen 2,95 US-ct). In der App nur mit dem Mock (`grenzfall`) und einer Kopie der echten Datenbank
angesehen, in die die gemessenen Antworten des Modells von Hand übernommen wurden (kein Modellaufruf),
in headless Chromium bei 390 und 1440 px, hell und dunkel. Nicht geprüft: Einordnen und Nachtragen mit
dem echten Modell in der App, die Kalibrierung auf mehr als diesen 127 Artikeln, iPhone Safari.

Stand 2026-11-29, Trend-Graph „Gesundheit“ in der Übersicht (`GET /health/trend`): ohne Modellaufrufe,
nur in headless Chromium (390, 1000 und 1440 px, hell und dunkel) auf einer Kopie der echten Datenbank
(Einstufung von Hand aus `wahrheit.json`, sonst nach Kategorie gesetzt; drei Wochen), auf einer Kopie
ohne Einstufung (Leerzustand mit Nachtrag-Knopf) und auf einer erfundenen Historie von März bis November
(Urlaubslücke, eine Woche nur mit Kuchen). Hover und Antippen per Skript mit nachgestellten
Pointer-Ereignissen (erstes Antippen zeigt die Angaben, das zweite öffnet die Seite „Gesundheit“ der
Woche). Nicht geprüft: Antippen und Hover auf einem echten iPhone (`pointerType` in Safari),
Bildschirmleser, eine Tendenz aus echten Daten (frühestens ab 30.11.). Offene Gesundheit (Migrationsschritt
10) zählt im Trend wie auf der Seite „Gesundheit“ nicht mit (Test in `server/health-trend.test.ts`).

Stand 2026-11-29, Prognosen (`/prognosen`, PLAN.md Abschnitt 16): geprüft nur mit einer Kopie der echten
Datenbank (7 Bons vom 9. bis 28.11., noch ohne Produktart) und mit der erfundenen Beispielhistorie des
Prototyps, im Mock und in headless Chromium bei 390 und 1440 px, hell und dunkel. Nicht geprüft: ob die
Hochrechnung und die Nachkauftermine mit echten Monaten Historie und echter Produktart (nach dem Nachtragen)
stimmen, die Einkaufsliste über mehrere Tage auf einem echten iPhone (Abhaken im `localStorage` von Safari)
und Tippen auf das Diagramm am Handy.

Stand 2026-11-29, Fotobetrachter (PLAN.md Abschnitt 17): nur in headless Chromium mit echten
Eingaben über das DevTools-Protokoll (Mausrad, Mausbewegung, Doppelklick, Tasten, Touch mit zwei
Fingern), bei 1440 und 390 px, hell und dunkel, auf einer Kopie der echten Datenbank mit echten
Bon-Fotos und dem Mock: Öffnen aus Bon-Detail, Warteschlange, Prüfliste, Duplikat-Vergleich und
Positionsseite; Rad zum Zeiger, Maus an den Rändern zeigt die Bildränder, Blättern, + / − / 0,
Doppelklick, Esc mit Fokus zurück, Seite dahinter bleibt stehen; Pinch, Verschieben, Doppeltipp,
Wischen zum Blättern und nach unten zum Schließen. **Nicht geprüft:** iPhone Safari (Pinch und
Seiten-Zoom, Safe-Area, Wischen, `theme-color`, Zurück-Geste vom Rand), Trackpad-Zoom am Mac, echte
Mausräder mit groben Schritten, Firefox, Bildschirmleser.

Stand 2026-11-29, nach dem Zusammenführen von Fotobetrachter, Prognosen und Trend-Graph mit der
unsicheren Gesundheit: Rauchtest mit dem Mock auf einer Kopie der echten Datenbank (Einstufung von Hand
gesetzt, drei Positionen offen, ein Bon als mögliches Duplikat markiert) und auf der Beispielhistorie der
Prognosen, in headless Chromium bei 390 und 1440 px, hell und dunkel: Übersicht mit Hochrechnung,
gestricheltem Aufsatz (Hochrechnung im Browser künstlich angehoben) und Trend, Prognosen, Gesundheit,
Prüfen, Bon-Detail und Positions-Detail; Fotobetrachter aus Bon-Detail, Positions-Detail, Prüfliste und
Duplikat-Vergleich geöffnet und mit Esc geschlossen. Keine Fehler in der Konsole.

Stand 2026-11-29, Nachtragen als Auftrag im Hintergrund (`server/health-fill.ts`): ohne Modellaufrufe, mit
dem Mock (`MOCK_RATE_DELAY_MS`, `(scheitert)`) auf Kopien der echten Datenbank mit geleerter Gesundheit und
auf Mock-Bons (`grenzfall`, `gesund`), in headless Chromium bei 390 und 1440 px, hell und dunkel: Start per
Knopf auf „Gesundheit“ und „Prüfen“, Zeilen wartet / läuft / fertig / Fehler, drehender Bogen (zwei Aufnahmen
kurz nacheinander), Seite verlassen und wiederkommen, Eintrag in der Warteschlange, Zusammenfassung mit „N
offene Artikel prüfen“, Neuladen der Seite am Ende, „Ausblenden“, Neustart des Servers (danach wieder der
Knopf). Mit `prefers-reduced-motion` steht der Bogen still (gewollt). Nicht geprüft: das Nachtragen mit dem
echten Modell in der App (Kosten je Bon, echte Fehlermeldungen von OpenAI), viele Bons auf einmal, ein
gesperrtes iPhone während des Laufs (der Auftrag läuft auf dem Server weiter; ob die Karte danach gleich
weiterzählt, ist in Safari nicht gesehen).

Stand 2026-11-29, Druckausgabe (`/druck?monat`, PLAN.md Abschnitt 18): ohne Modellaufrufe, mit dem Mock auf
einer Kopie der echten Datenbank (November: 24 Bons, 350 Positionen, 10 Seiten; Oktober; ein leerer Monat) und
auf einer Kopie mit Duplikat, Bon in Kronen und ganz ausgeschlossenem Bon. Als PDF über `Page.printToPDF` von
headless Chromium (A4, Hintergründe an, `preferCSSPageSize`) erzeugt und jede Seite angesehen, auch in Graustufen;
die Bildschirmansicht bei 390, 1000 und 1440 px, hell und dunkel. Summen von Bon-Liste und Positionen = `/stats`
(Tests in `server/report.test.ts`, dazu auf der Kopie nachgerechnet). **Nicht geprüft:** Drucken aus Safari auf
iPhone und Mac (ob `@page`-Ränder und `zoom: 1` dort greifen, ob Safari eigene Kopf- und Fußzeilen dazudruckt),
Firefox, der Druckdialog von Chrome selbst (eigene Kopf- und Fußzeilen, Skalierung „An Seite anpassen“) und ein
echter Drucker. Wer am Druck-CSS oder an `shared/paginate.ts` etwas ändert, erzeugt die PDF neu und sieht sich
jede Seite an (Umbrüche, Fußzeile, nichts läuft über).

Stand 2026-11-29, Teile langer Bons zusammensetzen (PLAN.md Abschnitt 19): ohne Modellaufrufe. Die 20 Lesungen
des echten Uploads als anonymisierte Testdatei durch Upload, Worker und Mock in der echten, umgekehrter und 12
gemischten Reihenfolgen (mit und ohne Aufnahmezeit), auf zwei Uploads verteilt und mit 27 Gegenproben davor: jedes
Mal 18/18 Bons richtig, nichts falsch verbunden. Auf einer Kopie der echten Datenbank legt Migration 11 genau einen
Vorschlag an (die zwei Teile des noch getrennten langen Bons); Bestätigen ergibt 78,40 € mit 26 doppelten Zeilen,
der November sinkt um 15,20 €; mit korrigiertem Kasten-Pfand stimmen alle Bons dieses Discounters. Oberfläche
(Warteschlange, Prüfen, Bon, Bon-Liste, Dialog) nur in headless Chromium bei 390 und 1440 px, hell und dunkel,
Klickwege per Skript. **Nicht geprüft:** neue echte Uploads langer Bons mit dem echten Modell, echte Lesefehler in
der Überlappung (nur eingesetzte), Mittelteile mit echten Fotos (nur ein erfundener Test), ob Safari die
Aufnahmezeit aus der Mediathek immer mitschickt, iPhone Safari (Dialog über die ganze Breite, Scrollen darin,
Ausschnitte antippen), Bildschirmleser.

Stand 2026-11-29, Fotos im Browser vorbereiten (verkleinern vor dem Senden, der Server prüft nur): ohne
Modellaufrufe, nur in headless Chromium über eine http-Adresse ohne sicheren Kontext (`crypto.subtle` fehlt wie
beim Besitzer), mit erzeugten 12-MP-Fotos (2,9–3,2 MB, quer gespeichert mit EXIF-Drehung 6 und Aufnahmezeit;
ein erzeugter Bon mit feiner Schrift und auf 12 MP hochgerechnete Fotos aus `data/uploads`). Je Foto 0,4–0,9 MB,
20 Fotos 58 MB → 14 MB, Vorbereiten etwa 0,3 s je Foto. Hash gleich `node:crypto`, Aufnahmezeit übernommen,
Maße wie früher von sharp (2000 × 2667 bzw. 2000 × 1500), gespeicherte Datei Byte für Byte wie geschickt (Hash
vorher und nachher gleich). Unterschied zum früheren Server-Ergebnis etwa so groß wie das JPEG des Servers
selbst, feine Schrift im Ausschnitt nicht zu unterscheiden. Eine unlesbare Datei („HEIC“) bleibt mit „HEIC nicht
lesbar“ an der Kachel stehen, die anderen gehen hoch. **Nicht geprüft:** ein echtes iPhone in Brave oder Safari
(WebKit): ob `createImageBitmap` mit `imageOrientation: 'from-image'` dort dreht (sonst `<img>`; passt beides
nicht, gilt das Foto als nicht lesbar), ob WebKit beim Verkleinern `imageSmoothingQuality: 'high'` beachtet
(sonst leidet feine Schrift), wie groß WebKit-JPEGs bei 0,82 werden, Speicher und Dauer bei 20 Fotos am iPhone,
Fotos mit 24 MP oder mehr, ob das iPhone beim Auswählen HEIC weiterhin in JPEG mit EXIF umwandelt (die Auswahl
nimmt dafür bewusst kein HEIC an; geschlossen nur aus bisherigen Uploads `IMG_….jpeg` mit Aufnahmezeit). HEIC
nur in Chromium (nicht lesbar); Safari würde HEIC dekodieren, `shared/exif.ts` liest daraus aber keine
Aufnahmezeit. Kein Modell hat bisher ein im Browser verkleinertes Foto gelesen.

Stand 2026-12-04, Dauerbetrieb über `tailscale serve` (Abschnitt „Betrieb auf dem Rechner des Besitzers
aktualisieren“): ohne Modellaufrufe. Vom Rechner selbst mit curl über die HTTPS-Adresse des Dienstes: Seite und
Bon-Liste wie lokal, eine schreibende Anfrage mit eigener `Origin` angenommen, mit fremder 403; der Proxy reicht
`Host` durch und schickt `X-Forwarded-Proto: https` (an einem Server gemessen, der die Kopfzeilen zurückgibt). Der
Dienst der App einmal mit dem Mock auf einem Wegwerf-Ordner und dann mit den echten Daten gestartet (Schema 15, keine
Migration nötig). Der Besitzer hat die Adresse am iPhone geöffnet und zum Home-Bildschirm hinzugefügt. **Nicht
geprüft:** ein Neustart des Rechners (ob Dienst und Weiterleitung von selbst wiederkommen), ein Upload vom iPhone über
HTTPS, ein Modellaufruf in dieser Installation, die Anmeldung mit `Secure`-Cookie (`AUTH_USERS` ist leer), ein Update
mit ausstehender Migration.

Stand 2026-12-10, Einkauf ohne Bon von Hand eintragen (PLAN.md Abschnitt 27, Schritt 16): ohne Modellaufrufe. Tests
für Anlegen, Zählen, Regeln, Duplikate in beiden Reihenfolgen und die Migration (auch von einer sehr alten Datenbank).
In headless Chromium mit dem Mock auf erfundenen Vorführdaten (`scripts/demo-data.ts`), 390 und 1440 px, hell und
dunkel, 72 Prüfungen per Skript mit echten Eingaben über das DevTools-Protokoll (Auswahlfeld und Datumsfeld per Skript
gesetzt): leeres Formular, 4,00 € beim Bäcker (November genau um 4,00 € höher), der Eintrag mit Details und Menü,
Bon-Liste, zwei Positionen mit einer offenen in der Prüfliste, derselbe Einkauf wie ein fotografierter Bon (zählt
nicht, Frage in „Prüfen“). Migration 16 auf einer Kopie der echten Datenbank: Sicherung angelegt, alle Zeilen aller
Tabellen und die Auswertung über alles unverändert, jeder Bon `photo`, Integrität ok. **Nicht geprüft:** iPhone Safari
(Zifferntastatur mit Komma, Vorschläge am Händlerfeld über `<datalist>`, natives Datumsfeld, Tastatur nach dem Öffnen
des Sheets), VoiceOver, die Druckausgabe mit Einträgen von Hand, „Nachtragen“ für Positionen von Hand mit dem echten
Modell.

Stand 2026-12-10, Kategorien „Essen auswärts“ und „Hausstand“ (PLAN.md Abschnitt 28, Schritt 17): ohne Modellaufrufe.
Migration getestet (IDs, Positionen, Regeln bleiben), Oberfläche in headless Chromium mit dem Mock auf erfundenen
Vorführdaten (390 und 1440 px, hell und dunkel: Kacheln, Auswahl, Eintrag, Positionen), Farben mit dem Palettenprüfer.
**Nicht gemessen:** das Einordnen mit dem echten Modell – die neuen Kategorien und Hinweise stehen im Prompt, ein Lauf
mit `scripts/eval-classify.ts` (nimmt jetzt `CATEGORIES_V4`) steht aus. Bis dahin ist offen, ob Supermarkt-Artikel
wie Tiefkühlpizza oder Fertiggerichte weiter richtig landen und ob 95 % automatisch bleiben.

Stand 2026-12-10, falscher Alarm am Bon (PLAN.md Abschnitt 29): ohne Modellaufrufe. „Teil fehlt?“ wird oben nicht mehr
gefragt, wenn die Zeilen genau die gedruckte Summe ergeben (`missingPartOf`); weicht die Summe genau um die Rabatte ab,
bietet der Bon „Rabatte sind schon abgezogen“ an (`discountsAlreadyDeducted`, `POST /receipts/:id/discounts-included`),
sonst „Die Zeilen stimmen so“. Tests, dazu auf einer Kopie der echten Datenbank mit dem Mock in headless Chromium bei
390 px dunkel: die drei Bons mit „Teil fehlt?“ sind ohne Frage, der gemeldete Bon stimmt nach einem Tipp und die
Auswertung ist genau um die Rabatte höher. **Nicht geprüft:** iPhone Safari, Desktop und heller Modus der neuen Knöpfe,
Fremdwährung (Vorschlag abgeschaltet), ob das Muster beim Lesen oder im Prompt abgefangen werden sollte (Messung offen).

Nicht geprüft sind echte Handyfotos in voller iPhone-Auflösung, EXIF-Datum und `lastModified`
aus Safari (nur mit erzeugten Dateien und Tests), ob das iPhone dieselbe Aufnahme zweimal
bytegleich hochlädt, neue lange Bons über mehrere echte
Fotos mit dem echten Modell, Rabatte an der Schnittkante zweier echter Fotos (nur als Logiktest), ein
Rabatt, der sich auf die Zeile danach bezieht, auf einem echten Bon, Coupons auf den ganzen
Einkauf auf echten Bons, `CLASSIFIER=llm` und `decisions` allein mit dem neuen Prompt, lokale
Modelle mit Schema v3 und dem neuen Einordnen, die Rabattfrage mit echten Daten aus einer neuen
Lesung (in der Testbetrieb-Kopie kommt sie nur bei einer alten Lesung ohne Modellhinweis vor)
und die Kamera-Knöpfe auf einem echten iPhone. Die Oberfläche ist nur in headless Chromium
angesehen, nicht in Safari. Wer hier etwas als funktionierend beschreibt, muss es vorher
wirklich ausprobiert haben.

Beim Prompt in `server/ai.ts` auf die Balance achten: Zu vorsichtig formuliert, schreibt
das Modell Abkürzungen nicht mehr aus; zu forsch, erfindet es Produkte für unklare Kürzel,
und die Klassifizierung übernimmt das ohne Rückfrage. Änderungen mit echten Bildern und
mehreren Läufen prüfen, nicht mit dem Mock.

Stand 2026-11-29, mehrere Fotos gleichzeitig (`AI_PARALLEL`): nur mit dem Mock und der nachgestellten
OpenAI-API (`server/fake-openai.ts`), ohne echten Modellaufruf. Tests: mit 1, 3 und 8 gleichzeitig und
vertauschter Lesedauer genau dasselbe Ergebnis wie nacheinander (zwei Teile eines langen Bons, „Fortsetzung“
ohne gemeinsame Zeile, der nachgespielte Upload mit 20 Fotos in drei Reihenfolgen: Bons, Fotos, Positionen,
Kategorien, Nachlesen, Verbindungen); 429 mit `retry-after`, viermal 429, 503 beim Lesen, 500 und 429 beim
Einordnen, aufgebrauchtes Guthaben. Auf Testservern mit `langsam` (4 s Lesen, 4 s Einordnen): 20 Fotos in
160,7 s mit 1, 56,3 s mit 3, 24,1 s mit 8 gleichzeitig; zweimal hart beendet (`kill -9`, einmal beim Lesen,
einmal beim Einordnen) und neu gestartet – nichts blieb hängen, kein Foto doppelt. Warteschlange in headless
Chromium bei 390 und 1280 px, hell und dunkel (drei Fotos „Wird gelesen …“, „3 gleichzeitig“). **Nicht
geprüft:** die echten Grenzen des OpenAI-Kontos (Anfragen und Tokens je Minute für terra, astra, luna und
Decisions; mit `CLASSIFIER=both` sind es beim Einordnen zwei Aufrufe je Foto, bei 3 gleichzeitig also bis zu
6), ob OpenAI bei 429 eine Wartezeit (`retry-after`) mitschickt, ob drei Wiederholungen mit 2, 4 und 8 s
Pause für einen echten Engpass reichen, wie viel schneller es mit echten Modellen wirklich ist (Lesedauer
schwankt stark, ein Foto wartet aufs Zuordnen seines Vorgängers), und ein Upload vom iPhone, während schon
gelesen wird.

Stand 2026-11-30, neue Gestaltung Richtung C (PLAN.md Abschnitt 20, alle Seiten außer Druck): ohne Modellaufrufe,
nur in headless Chromium mit dem Mock auf Kopien der echten Datenbank und mit Mock-Uploads, bei 390 und 1440 px
(teils 768 und 1000 px), hell und dunkel; Klickwege mit echten Eingaben über das DevTools-Protokoll. Prüfen: jede
Art von Frage einmal beantwortet und in der Kopie nachgesehen (gleiche Speicherung und „merken“ wie vorher); der
geschätzte Ausschnitt traf auf 17 echten Fotos 48 von 50 Zeilen. Positionen: Summen je Filter = `/stats`.
**Nicht geprüft:** iPhone Safari (Sheets als `<dialog>`, Scroll-Sperre, klebende Leisten mit Unschärfe, Safe-Area
der Tab-Leiste, `:has()`, Container-Einheiten, Kamera und Mediathek aus dem neuen Hochladen-Helden), Wischen zum
Schließen der Sheets (gibt es nicht), Bildschirmleser.

Stand 2026-11-30, Zeile auf dem Foto markieren (PLAN.md Abschnitt 21): mit 20 echten Aufrufen gemessen (30,1 US-ct;
Tabelle in PLAN.md Abschnitt 21). Auf zwei Fotos (50 Zeilen, teils schräg und gewölbt, und 29 Zeilen in voller Handygröße)
traf der eigene Aufruf mit `gpt-6.1-terra` 79 von 79 Zeilen (von Auge), `gpt-6-luna` verrutschte. Mit Koordinaten in
der Leseanfrage ließ sich nicht zeigen, dass das Lesen gleich gut bleibt (langer Bon, Lesefehler in 2 von 2 Läufen mit
Liste, in 1 von 3 unveränderten Läufen am selben Tag). In der App nur mit dem Mock, der nachgestellten API
und den gespeicherten Antworten (`lesung-<name>` mit `positions`): 55 Fragen, alle mit Markierung; einzelne Karten und
die Liste in headless Chromium bei 390 und 1440 px, hell und dunkel (nicht jede Kombination). Ohne Lage sind die Ausschnitte auf 30
Karten (390 px) auf ganze Pixel wie vorher. Migration 12 auf einer Kopie der echten Datenbank: 86 Kosten-Zeilen und der
übrige Bestand unverändert. Headless Chromium drosselt Timer auf 1 s und zeichnet nicht von selbst (Animationen und
verzögertes Laden stehen); dagegen helfen `--disable-background-timer-throttling` und `Page.startScreencast`, die
Einblendung bleibt trotzdem oft stehen. Nach `bun run build` den Server neu starten, Unterseiten liefert er
aus der beim Start gelesenen `index.html`. **Nicht geprüft:** der Aufruf mit dem echten Modell in der App, seine Kosten
im Alltag, mehr als zwei Fotos, quer fotografierte, stark schräge oder zerknitterte Bons, Teile langer Bons, Nachlesen
mit anschließender Suche, iPhone Safari (`mix-blend-mode` auf dem SVG, verzögertes Laden im verschobenen Ausschnitt).

Stand 2026-12-02, weniger nachlesen (PLAN.md Abschnitt 22), nach einer Prüfung von `bebff60` korrigiert: Regel 1
(Summe stimmt, also kein Nachlesen) ist verworfen und entfernt; jeder unsichere Preis löst wieder aus, außer der
einzige unsichere Preis steht in einer Randzeile, deren Nachbarfoto später im selben Upload noch kommen kann
(`waitsForNeighbor`, `neighborsToCome`). In `findSeam` weicht die letzte Zeile oben ihrem sicher gelesenen Paar unten
nur noch bei unsicherem Preis oder gleichem Preis (`lowerReadingCounts`); Stärke und Paare sind wie bei `ecbef35`.
Geprüft ohne Modellaufrufe: 297 145 zufällige Nahtstellen gegen `ecbef35` (Stärke und Paare überall gleich, kein
verlorener sicherer Preis und keine neue doppelte Zeile; 3 Fälle, in denen eine falsche, aber als sicher gelesene
Zeile unten gilt), 200 erfundene Uploads mit 1, 3 und 8 gleichzeitigen Fotos (Bons, Verbindungen und Beträge wie bei
`ecbef35`). Seit dem Nachholen (gleicher Tag, Schritt 14): Übernimmt das Nachbarfoto die wartende Zeile nicht, liest das
letzte Foto des Uploads das wartende nach, bevor es seinen Platz freigibt; übernommen wird nur der Preis dieser Zeile.
Im Worker-Vergleich 190 statt 206 Nachlesungen (ohne Nachholen 166): von 39 wartenden Fotos 15 vom Nachbarfoto
übernommen, 24 nachgeholt, kein unsicherer Preis bleibt ohne zweite Lesung; Bons, Verbindungen und Beträge wie bei
`ecbef35`, mit 1, 3 und 8 gleichzeitig dasselbe. Von den 6 echten Fotos vom 29.11. würde nach Aufnahmezeit nur noch
Foto 30 nachgelesen (Hochrechnung etwa 0,95 $ für 40 Fotos im Monat, aus einem Tag). **Nicht geprüft:** echte
Modellaufrufe (auch beim Nachholen), ob astra in übersprungenen Fällen etwas gefunden hätte, andere Händler, wie oft
Regel 2 im Alltag greift und das Nachbarfoto die Zeile dann wirklich ersetzt, ein echter Neustart mitten im Nachholen
(nur nachgestellt), die Gegenüberstellung mit einer ersetzten Zeile in der Oberfläche, iPhone Safari. Die Auskunft am
nachgeholten Foto („später nachgelesen“, welche Zeile welchen Preis bekam) ist nur in headless Chromium angesehen (390 und
1280 px, hell und dunkel).

Stand 2026-11-30, unsichtbare Zeichen (PLAN.md Abschnitt 23): ohne Modellaufrufe, nur mit dem Mock, der nachgestellten
API und Kopien der echten Datenbank. Lesungen bereinigt nur `extractReceipt`. Wer `ruleKey` oder `displayText` ändert,
braucht eine neue eingefrorene Fassung und eine Migration (`server/rule-keys.ts`). Migration 13 ändert auf der Kopie
genau einen Schlüssel und führt zwei Regeln zusammen; die eine widersprüchliche Gesundheit bleibt leer, sonst bleibt
alles gleich. Das einmalige Skript für die Entscheidung des Besitzers (nicht im Repository) führt vor und nach der
Migration zum selben Ergebnis und ist nur auf Kopien gelaufen. **Nicht geprüft:** eine neue Lesung, in die ein echtes
Modell unsichtbare Zeichen schreibt, und die Oberfläche im Browser (Suche, Gegenüberstellung an Nahtstellen).

Stand 2026-12-02, ein Upload, drei Bilder (PLAN.md Abschnitt 24): ohne Modellaufrufe. Der Browser schickt das Original
(richtig herum, höchstens 12 MP, JPEG 0,90), der Server hebt es in `originals/` auf und macht Modellfassung
(`normalizePhoto`, wie bisher 2000 × 4000, JPEG 82, `uploads/`) und Vorschau (320 × 420, `previews/`). Tests: Original
Byte für Byte, Modellfassung gleich `normalizePhoto`, Lesen, Nachlesen und Zeilen suchen bekommen über die
nachgestellte API nur die Modellfassung mit `imageDetail: 'original'`, Löschen, Zusammensetzen und Trennen, ältere
Fotos, zwei gleichzeitige Uploads. In headless Chromium mit erfundenen Fotos (12 MP, quer mit EXIF-Drehung 6, 24 MP,
48 MP) über die echte Upload-Seite bei 390 und 1440 px, hell und dunkel: Originale aufrecht in 3024 × 4032, Original
1,7–2,4 MB, Modellfassung Ø 0,78 MB, Vorschau Ø 26 KB, 20 Fotos 34 MB; Warteschlange und Fotostapel laden Vorschauen,
Fotobetrachter, Prüfen und große Fotos die Modellfassung. Server: 20 Fotos (34 MB) in 2,3 s, bis 374 MB Speicher;
20 Fotos reines Rauschen (192 MB) in 6,0 s, bis 498 MB. **Nicht geprüft:** iPhone mit Safari (Dekodieren mit
`resizeWidth`, 48-MP-Fotos, Speicher eines 12-MP-Canvas, Größe der JPEGs, Dauer je Foto, Upload über WLAN), echte
iPhone-Fotos, ein echter Modellaufruf mit `imageDetail: 'original'`, die Größenprüfung vor dem Senden im Browser,
Speicher auf dem Server des Besitzers, das Zurückspielen einer Sicherung mit den drei Bilder-Ordnern.

Stand 2026-12-02, Fokusring am Fotostapel und Knöpfe des Fotobetrachters (DESIGN.md, Bausteine `openPhotoViewer`): nur
in headless Chromium (Kopie der echten Datenbank, Mock), 390 und 1440 px, hell und dunkel, echte Eingaben über das
DevTools-Protokoll (Tab, Enter, Esc, +, Klick, Tippen, Wischen). Der eckige Rahmen am iPhone war der Fokusring des
Knopfs `.bn-thumbs` (ohne Rundung), den Safari nach dem Schließen des Betrachters zeigt, weil der Fokus aus dem Skript
zurückkommt. In Chromium nachgestellt mit „mit Tastatur öffnen, mit Wischen schließen“: vorher Ring, jetzt keiner;
nach Esc weiter mit Ring. Andere Fotoknöpfe (Position, Bon-Fotos, Prüfen, Warteschlange, Duplikat) sind selbst rund,
ihr Ring folgt schon. **Nicht geprüft:** iPhone Safari (ob `focus({ focusVisible: false })` dort den Ring nach Tippen
wirklich unterdrückt – laut MDN ab Safari 18.4; ältere zeigen ihn weiter, jetzt rund), VoiceOver.

Stand 2026-12-02, Seite „Einstellungen“ (`/einstellungen`, DESIGN.md „Seitenaufbau“): nur in headless Chromium mit dem
Mock (erfundene Mock-Bons, eigener Datenordner, ohne Modellaufrufe), 390 und 1440 px, hell und dunkel, echte Eingaben
über das DevTools-Protokoll (Tab, Enter, Tippen, Klick); 91 Prüfungen per Skript. Ohne Anmeldung und mit einem
Wegwerf-Konto nur für den Testserver: Zahnrad im Helden der Übersicht (Handy) bzw. in der Kopfleiste (44 × 44 px,
Fokusring rund), kein Seitenfuß mehr, Konto nur mit Anmeldung, „Abmelden“ führt zur Anmeldeseite (die ihren
Umschalter behält). Hell, Dunkel und System gelten sofort und nach Neuladen (`data-theme`, `hb-theme`, Hintergrund,
beide `theme-color`). Kopfleiste von 761 bis 1240 px Pixel für Pixel ohne Überlauf, auch mit zweistelligem Zähler.
**Nicht geprüft:** iPhone Safari (Zahnrad neben dem „i“, Zurück-Geste vom Rand, `theme-color` der Leiste nach dem
Umschalten), VoiceOver.

Stand 2026-12-02, letzte Stellen im alten Stil (eigener Zeitraum, Anmeldung, Karte „Gesundheit und Produktart
nachtragen“, Tabelle der API-Kosten, Seite 404): ohne Modellaufrufe, nur in headless Chromium bei 390 und 1440 px, hell
und dunkel, auf einer Kopie der echten Datenbank mit dem Mock. Nachtragen echt gelaufen (`MOCK_RATE_DELAY_MS=8000`, ein
Bon mit `(scheitert)`; laufend und fertig auf „Gesundheit“, in „Prüfen“ und der Warteschlange), API-Kosten mit
erfundenen `ai_usage`-Zeilen, Anmeldung mit einem Wegwerf-Konto nur für den Testserver (falsches Passwort, Anmelden,
320 px). `.field-label` ist jetzt überall leise ohne Versalien; die berechneten Stile der übrigen Feldbezeichnungen
(Bon, Prüfen, Positionen) und des Tabellenkopfs der Positionen sind nachweislich unverändert. **Nicht geprüft:** iPhone
Safari, VoiceOver.

Stand 2026-12-02, Balken ohne Muster (DESIGN.md Grundregel 7, „Gesundheit ohne Farbe“, „Prognosen“): „Nicht bevorzugt“
ist überall eine graue Fläche (`--hl-not`, `#787878`, Kontraste in DESIGN.md nachgerechnet), Hochrechnung und Unsicheres
in Balken eine hellere Tönung (`color-mix`), Unklassifiziert in Balken Nebentext-Grau. Ohne Modellaufrufe, nur in headless
Chromium mit dem Mock auf einer Kopie der echten Datenbank (Daten um 3 Tage verschoben, damit der Dezember Ausgaben hat,
zwei Einstufungen offen), 390 und 1440 px, hell und dunkel, vorher und nachher: Gesundheit (Held, Aufteilung, Verlauf mit
Legende, Je Monat, Nach Kategorie), Übersicht (Zeilen Gesundheit und Prognosen, Monatsverlauf), Prognosen „Je Kategorie“
(winzige Werte und „Ohne Kategorie“ nur im Browser nachgestellt), Positionen, Bon, Positions-Detail, Prüfen, Bausteine.
**Nicht geprüft:** iPhone Safari (`color-mix` ab Safari 16.2), Druck (unverändert, zeichnet weiter das Punktraster).

Stand 2026-12-03, Reste der alten Gestaltung: Leiste der Druckausgabe (feine Linie, „Inhalt“ leise), Zahl der Karte
„Nachtragen“ in Barlow, `.data-table` ohne Hover und ohne Linie unter der letzten Zeile, unbenutzte Klassen, Bausteine und
Tokens gelöscht. Ohne Modellaufrufe, nur in headless Chromium mit dem Mock auf einer Kopie der echten Datenbank
(Nachtragen mit `MOCK_RATE_DELAY_MS=8000`, API-Kosten mit erfundenen `ai_usage`-Zeilen), 390 und 1440 px, hell und dunkel,
vorher und nachher: Druckleiste, API-Kosten am Bon (Maus über einer Zeile), Nachtragen laufend und fertig auf „Gesundheit“
und in „Prüfen“, Warteschlange; Positionen-Tabelle und Filter-Sheet mit Zeitraum Pixel für Pixel unverändert. Die PDF der
Druckausgabe (November und Oktober, `Page.printToPDF`) ist vorher und nachher Pixel für Pixel gleich. **Nicht geprüft:**
iPhone Safari.

Stand 2026-12-03, neue Navigation (PLAN.md Abschnitt 25: Kopf mit Zeitraum, Menü und Zeitraum als Panel von links,
Seitenleiste ab 1024 px): ohne Modellaufrufe, nur in headless Chromium mit dem Mock auf einer Kopie der echten
Datenbank (29 Bons, Oktober und November) und mit Mock-Uploads (`langsam`, `grenzfall`), bei 390, 768, 1024, 1279,
1280 und 1440 px, hell und dunkel; echte Eingaben über das DevTools-Protokoll (Tippen, Maus, Rad, Wischen, Tab, Enter,
Esc, Zurück über den Verlauf des Browsers, Neuladen, neuer Kontext als neuer Tab), 150 Prüfungen per Skript. Jede
Seite einmal mit dem neuen Kopf bzw. der Seitenleiste; Menü auf und zu mit Knopf, Kreuz, Esc, Tippen daneben, einer
Wahl und Zurück (bleibt auf der Seite, keine doppelten Verlaufseinträge), Fokus danach ohne Ring nach Tippen und mit
Ring nach der Tastatur, Seite dahinter scrollt weder mit Rad noch mit Wischen; Zeitraum mit jeder Schnellwahl, einem
Monat, einem ganzen Jahr und einem eigenen Zeitraum (Datumsfelder per Skript gefüllt), ‹ › mit ihren Grenzen (laufender
und erster Monat mit Bons, Jahr), Zeitraum bleibt beim Seitenwechsel, Bons und Positionen folgen, Positionen behalten
Suche, Sortierung und Filter, `/bons?monat=` wird umgeschrieben, Neuladen behält den Zeitraum, ein neuer Tab beginnt bei
„Dieser Monat“; Menüknopf mit Zähler, mit drehendem Bogen und mit beidem; Seitenleiste ein- und ausklappen (nach
Neuladen gemerkt) und von 1024 bis 1279 px über dem Inhalt (Esc, daneben, Wahl). Vorher-Aufnahmen vom Stand
`fa968c9`. **Nicht geprüft:** iPhone Safari und Brave (Gleiten des Panels, Safe-Areas oben und quer, Zurück-Wisch vom
Rand bei offenem Panel, Sperren des Scrollens hinter dem `<dialog>` in älterem iOS, Unschärfe des klebenden Kopfs beim
Scrollen, `focusVisible: false` nach Tippen, native Datumsfelder im Zeitraum-Panel), echte Tastatur am iPad, VoiceOver,
der Ablauf über mehrere echte Monate (bisher Daten aus zwei Monaten).
Nach einer Durchsicht am selben Tag (PLAN.md Abschnitt 25, „Durchsicht“) noch einmal mit derselben Kopie und denselben
Mitteln, dazu 47 Prüfungen der Befunde: Vorwärts nach einer Wahl im Zeitraum und nach dem Kreuz (bleibt), aktuelle Seite
im Menü (nur zu, kein doppelter Eintrag), Fokus nach einer Wahl auf der Überschrift der neuen Seite (auch mit
Bewegung), ein Haken im Panel, „Alle Bons ansehen“ (Alles), Bons, die dich brauchen, aus anderen Monaten, PATCH mit
0026, Sprünge unter dem Kopf, 320/360/390 px (Monat kurz, Zurück als Pfeil, ‹ › 44 px), Seitenleiste über dem
Inhalt mit Tastatur (1024 und 1279 px), Druck → Übersicht, keine Abfragen im Hintergrund (Sichtbarkeit per Skript
umgestellt). Nicht geprüft: Container-Abfragen und `inert` in Safari, das Wischen vom rechten Rand (Vorwärts) am
iPhone.

Stand 2026-12-03, Übersicht als Dashboard (PLAN.md Abschnitt 26, „Umsetzung der Oberfläche“; Diagramm der Prognosen am
Handy direkt unter dem Helden): ohne Modellaufrufe, nur in headless Chromium mit dem Mock auf Kopien der echten
Datenbank – mit zwei erfundenen Bons am 01. und 02.12., dazu einer Kopie mit erfundener Geschichte (die Bons des
Novembers in jedem Monat von Juni 2025 bis Oktober 2026, je Monat eine andere Auswahl, August 2025 ohne Bon; 345 Bons)
und einer bis Januar 2022 (60 Monate) – und ohne Bons, bei 390, 768, 1024 und 1440 px, hell und dunkel: Dieser Monat
(kurze und lange Geschichte), November, Letzte 12 Monate, Dieses Jahr, Alles (19 und 3 Monate; 60 Monate nur bei 390
und 1440 px), 15.10.–20.11., leer, Prognosen. Per Skript im Browser: Summe im Helden = Summe der Säulen des Zeitraums = Summe aller Händler (aufgeklappt)
= `totalCents` in 8 Zeiträumen; fünf Tipps auf Säulen (ganzer Monat, angeschnittene Monate, Monat davor, laufender Monat)
zeigen danach im Helden den Betrag der Säule; keine Meldungen in der Konsole. Vorher-Aufnahmen vom Stand `31d36cd`.
**Nicht geprüft:** iPhone Safari (schmale Spalten des Verlaufs antippen – bei 12 Monaten etwa 27 px breit, aber so
hoch wie das Diagramm –, seitliches Scrollen im Verlauf ab 28 Monaten, Tippen auf das Diagramm der Prognosen in der
Übersicht), VoiceOver, echte Daten über mehr als drei Monate und ein echtes Vorjahr (der Vergleich „ggü. Vorjahr“ ist
nur mit der erfundenen Geschichte gesehen).
