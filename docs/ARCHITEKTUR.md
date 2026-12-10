# Architektur

Ein einziges TypeScript-Projekt, das mit Bun läuft (Laufzeit, Paketmanager und Tests). Im
Betrieb läuft **ein Prozess**: Er liefert die gebaute Web-App aus, beantwortet die API und
arbeitet die Warteschlange ab.

```
iPhone/Browser ──HTTP──▶ Hono-Server ──▶ SQLite (data/haushaltsbuch.sqlite)
   React-App              │  API            Bilder  (data/uploads, originals, previews)
   (web/, gebaut          │  Worker ──▶ Modell über Vercel AI SDK
    nach dist/)           │             (OpenAI, OpenAI-kompatibel/lokal oder Mock)
```

## Ordner

| Pfad | Inhalt |
| --- | --- |
| `server/index.ts` | Start: Konfiguration prüfen, Routen, statische Dateien, Worker anstoßen |
| `server/config.ts` | Liest und prüft die Umgebungsvariablen |
| `server/db.ts` | Öffnet die Datenbank des Betriebs über `openDatabase` |
| `server/migrations.ts` | `openDatabase(path)`, Schema-Schritte, Sicherung vor Migrationen, Kategorien-Abgleich |
| `server/rule-keys.ts` | Eingefrorene Fassungen von `ruleKey` für die Migrationen (`ruleKeyV4`, `ruleKeyV13`); `rule-keys.test.ts` vergleicht die neueste mit `ruleKey` |
| `server/image.ts` | Bilder mit sharp (PLAN.md Abschnitt 24): Prüfung des Originals beim Upload (`photoProblem`: JPEG, höchstens 12 MP, keine EXIF-Drehung), Modellfassung (`normalizePhoto`: höchstens 2000 × 4000 px, JPEG 82 – dieselbe Funktion nehmen die Bewertungsskripte) und Vorschau (`previewPhoto`: deckt 320 × 420 px ab, JPEG 70) |
| `server/photo-files.ts` | Dateien eines Fotos: Modellfassung in `uploads/`, Original in `originals/`, Vorschau in `previews/`; rechnen (`deriveImages`), schreiben über vorläufige Namen (`writePhotoFiles`), löschen (`removePhotoFiles`), Vorschau älterer Fotos beim ersten Abruf (`previewFile`) |
| `server/eval-score.ts` | Auswertung gespeicherter Leseläufe gegen Referenzdaten (ohne Datenbank, ohne Modell) |
| `server/pricing.ts` | Preisliste `PRICES` (US-$ je 1 Mio. Tokens) und Kosten eines Aufrufs (`cost` fürs Bewertungswerkzeug, `costMicroUsd` für die App) |
| `server/usage.ts` | API-Kosten: Modellaufrufe in `ai_usage` speichern (`recordCalls`), Summen je Bon (`receiptApiCost`) und für die Auswertung (`apiCostSummary`); DB als Parameter |
| `server/usage-api.ts` | Endpunkte `/receipts/:id/api-cost` und `/api-cost` (eingebunden am Ende von `api.ts`) |
| `server/fake-openai.ts` | Nur für Tests: nachgestellte OpenAI-API (Responses, Decisions) auf 127.0.0.1 mit erfundenen Tokens |
| `server/api.ts` | Alle fachlichen Endpunkte unter `/api` |
| `server/auth.ts` | Login, Sitzungen, Sperre, Herkunftsprüfung |
| `server/auth-hash.ts` | Passwort-Hashes und `AUTH_USERS`-Format (ohne Datenbank) |
| `server/worker.ts` | Warteschlange: bis zu `AI_PARALLEL` Fotos gleichzeitig lesen und einordnen, nacheinander zuordnen (siehe „Gleichzeitig lesen“) |
| `server/ai.ts` | Einzige Stelle, die ein Modell anspricht; enthält auch den Mock |
| `server/store.ts` | Datenbankzugriffe für Bons, Fotos, Positionen, Regeln |
| `server/logic.ts` | Reine Logik: Überlappung (`findOverlap`, für Teile langer Bons `findSeam` mit toleranter Überlappung), Zugehörigkeit, Reihenfolge beim Upload (`captureOrder`), Bon-Status, Regelschlüssel, Entscheidung des Klassifizierers |
| `server/parts.ts` | Teile langer Bons (PLAN.md Abschnitt 19): Bons als Teile (`partOf`), passende Teile in beiden Richtungen suchen (`seamCandidates`, `evaluateSeam`), Verbindungen in `part_links` speichern (`saveLink`, `suggest`, `pruneSuggestions`), Richtung beim Zusammenführen von Hand (`mergeDirection`), Summen danach (`projectedSum`, `receiptSum`), Bestand für die Migration (`recordExistingSeams`, `suggestExistingParts`); Datenbank als Parameter |
| `server/lines.ts` | Reine Logik der Zeilenarten: Zeilenart prüfen, Rabatt/Pfand einem Artikel zuordnen (`linkLines`), Beträge den Kategorien zurechnen (`attributeAmounts`) |
| `server/relink.ts` | `relinkReceipt(db, id)`: Bezüge eines Bons neu berechnen und speichern (auch aus Migrationen) |
| `server/checks.ts` | Datum und Duplikate eines Bons entscheiden und speichern (`refreshReceiptDate`, `refreshDuplicate`, `deleteReceiptRow`, `recheckAllDuplicates`; DB als Parameter, auch aus Migrationen; Tests in `checks.test.ts`) |
| `server/timezone.ts` | Zeitzone des Betriebs aus `TZ` (Standard `Europe/Berlin`) |
| `server/counting.ts` | **Was in Summen zählt** – die eine Stelle dafür (PLAN.md Abschnitt 14): Zeilen laden (`loadLines`), Ausgeschlossenes je Bon (`receiptExclusions`), Monate mit Bons und ihre Ausgaben (`monthTotals`, `GET /months`), Auswertung (`statsFor`, mit Monaten, Schnitt, Händlern und Vorjahr für die Startseite, PLAN.md Abschnitt 26); Datenbank als Parameter, Tests in `counting.test.ts` |
| `server/health.ts` | Gesundheit und Produktart (PLAN.md Abschnitte 15 und 16): Herkunft beim Einordnen (`healthFromRules`, `healthFromModel`, `healthFromSameText`), Ändern und Merken (`setItemHealth`, `rememberHealth`), Nachtragen (`missingHealth`, `ratingRequest`, `applyRatings`), Zahlen der Seite „Gesundheit“ (`healthFor`); Datenbank als Parameter, Tests in `health.test.ts` |
| `server/health-fill.ts` | Gesundheit nachtragen als Auftrag im Hintergrund (`HealthFill`, Endpunkte `POST`/`GET /health/fill` über `healthFillRoutes`, eingebunden am Ende von `api.ts`): Warteschlange der Bons im Speicher, höchstens drei zugleich beim Modell, Zustand je Bon und Fortschritt; Datenbank und Optionen als Parameter, Tests in `health-fill.test.ts` |
| `server/health-trend.ts` | Trend-Graph der Übersicht (`GET /health/trend`): erste Einstufung (`firstRatedDay`), Zeilen nach der Zählregel laden und mit `shared/health-trend.ts` rechnen (`healthTrendFor`); Tests in `health-trend.test.ts` |
| `server/manual.ts` | Einkauf ohne Bon von Hand eintragen (PLAN.md Abschnitt 27): `createManualReceipt` legt einen Bon ohne Fotos (`origin = manual`) mit Positionen an, ohne Modellaufruf; `merchantNames` für die Vorschläge; Datenbank als Parameter, Tests in `manual.test.ts` |
| `server/items.ts` | Abfragen der Positionen-Seite: `listItemRows`, `getItemDetail`, `applyCategoryToSameText`, Ausschließen und wieder Einbeziehen (`excludeItem`, `includeItem`); Datenbank als Parameter, Tests in `items.test.ts` |
| `server/forecast-api.ts` | Endpunkt `GET /forecast` (`forecastRoutes(db, today)`, eingebunden am Ende von `api.ts`): lädt die gezählten Positionen des letzten Jahres (`forecastLines` über `listItemRows`) und rechnet mit `shared/forecast.ts`; Tests in `forecast-api.test.ts` |
| `server/test-env.ts` | Nur für Tests: Umgebung (Mock, eigener Datenordner) vor allen Testdateien, geladen über `bunfig.toml` (`[test] preload`) – `bun test` lädt alle Dateien in einen Prozess, und `config.ts` liest die Umgebung nur einmal |
| `server/fixtures/teile-upload.json` | Erfundene, anonymisierte Lesungen nach der Struktur eines echten Uploads mit zwei langen Bons (Texte, Preise, Händler, Daten ersetzt; erzeugt mit `scripts/eval-parts-fixture.ts`), für `worker.test.ts` und `logic.test.ts` |
| `server/report.ts` | Druckausgabe eines Monats (PLAN.md Abschnitt 18): `GET /report?month` (`reportRoutes(db, today)`, eingebunden am Ende von `api.ts`), Zahlen aus `statsFor`, Positionen aus `listItemRows`, Beträge je Bon aus `attribute` (`reportReceipts`); Tests in `report.test.ts` |
| `shared/types.ts` | API-Typen und Endpunkt-Liste für Server und Web-App |
| `shared/text.ts` | Unsichtbare Zeichen (PLAN.md Abschnitt 23): `stripInvisible` (feste Liste, danach NFC) und `displayText` (Text, wie er angezeigt wird); Tests in `text.test.ts` |
| `shared/period.ts` | Zeitraum der Auswertung ohne Browser (PLAN.md Abschnitt 25): Schnellwahlen (`quickRange`, `quickOf`), Erkennen aus von/bis (`periodOf`: Monat, Jahr, letzte 12 Monate, alles, frei), Namen (`periodTitle`, `periodPhrase`, `quickSub`), Blättern mit Grenzen (`stepPeriod`), Monate des Zeitraum-Panels (`panelMonths`), Monatsnamen; Tests in `period.test.ts` |
| `shared/positions.ts` | Positionen-Seite ohne Browser und Datenbank: Zustand in der Adresse, Filtern, Zähler, Sortieren, Gruppieren, Schnellabfragen (Tests in `positions.test.ts`) |
| `shared/forecast.ts` | Prognosen ohne Modell, ohne Browser und Datenbank (PLAN.md Abschnitt 16): Hochrechnung des Monats (`projectMonth`), Nachkaufprognose (`restock`, `shoppingSuggestions`), Wocheneinkauf (`nextTrip`), alles zusammen (`forecast`); Tests in `forecast.test.ts` |
| `shared/health-trend.ts` | Gesundheit im Verlauf ohne Datenbank: Wochen oder Monate, Summen je Punkt, unsichere Punkte, Tendenz (letzte 4 Wochen bzw. 3 Monate gegen die davor); Tests in `health-trend.test.ts` |
| `shared/paginate.ts` | Seitenumbruch der Druckausgabe ohne Browser: Blöcke mit gemessenen Höhen auf Seiten verteilen (Tabellen nur zwischen Zeilen, Kopf auf jeder Seite, Überschrift nie allein, verklebte Zeilen, wiederholter Gruppenkopf); Tests in `paginate.test.ts` |
| `shared/photo.ts` | Grenzen der Bilder (PLAN.md Abschnitt 24): Original höchstens 12 MP (4032 × 3024 hoch oder quer, JPEG 0,90, `fitOriginal`), Modellfassung 2000 × 4000 px mit JPEG 82 (`fitInside`), größter Upload (`MAX_UPLOAD_BYTES`); Zielmaße wie sharp, Browser und Server nehmen dieselben Werte (Tests in `photo.test.ts` gegen sharp) |
| `shared/exif.ts` | Aufnahmezeit und Ausrichtung aus EXIF, eigener kleiner Parser (`parseExif`); EXIF-Block und Pixelmaße aus dem Dateikopf von JPEG, PNG und WebP (`exifBlock`, `photoInfo`) – läuft im Browser auf der Originaldatei (Tests in `exif.test.ts`) |
| `shared/sha256.ts` | SHA-256 über die Bibliothek `js-sha256` (`sha256Hex`); `sha256HexAsync` nimmt `crypto.subtle`, wenn es das gibt – auf http im Heimnetz fehlt es (Tests mit Prüfvektoren und gegen `node:crypto`) |
| `shared/line-positions.ts` | Lage der Zeilen auf dem Foto (PLAN.md Abschnitt 21): Antwort des Modells prüfen (`checkPositions`), Balken für eine Zeile (`lineMark`, `markPolygon`); Tests in `line-positions.test.ts` |
| `shared/review-crop.ts` | Ausschnitt vom Foto beim Prüfen: genau um eine Zeile mit bekannter Lage (`markView`), sonst geschätzt (`cropView` mit `lineCenter`, `headCenter`, `footCenter`); Tests in `review-crop.test.ts` |
| `shared/zoom.ts` | Rechnen des Fotobetrachters ohne Browser (PLAN.md Abschnitt 17): Einpassen, Zoom zum Zeiger, Ausschnitt, der der Maus folgt, Grenzen; Tests in `zoom.test.ts` |
| `web/src/pages/` | Eine Datei pro Seite; `Bausteine.tsx` ist die nicht verlinkte Musterseite `/bausteine` mit allen Bausteinen |
| `web/src/api.ts` | Typisierter Fetch-Client und `useLoad`; der Upload läuft über XMLHttpRequest (Fortschritt beim Senden) |
| `web/src/photo-prep.ts` | Fotos vor dem Hochladen vorbereiten (`preparePhoto`): Hash und Aufnahmezeit der Datei vom Handy lesen, richtig herum drehen, nur über 12 MP verkleinern, als JPEG 0,90 kodieren (das Original); siehe „Ablauf eines Uploads“ |
| `web/src/styles/` | Stylesheets, siehe `docs/DESIGN.md`: `base.css` (Schriften, Tokens Hell/Dunkel, Grundelemente, App-Rahmen, gemeinsame Bausteine) und je Bereich eine Datei – `uebersicht.css` (Übersicht, Gesundheit, Prognosen), `bon.css` (Bon-Liste, Bon, Positions-Detail, Hinweise am Bon, Teile langer Bons), `pruefen.css`, `positionen.css`, `hochladen.css` (Hochladen, Warteschlange). Die Reihenfolge steht in `main.tsx` |
| `web/src/ui.tsx` | Wiederverwendbare Bausteine (Held, Sheet, Signal-Aktion, Kacheln, Liste, Aufklapper, Suchfeld, Status, Chips, Umschalter, Tabellenköpfe, Kategorie-Auswahl), siehe `docs/DESIGN.md` |
| `web/src/palette.ts` | Kategorienfarben für Hell und Dunkel, Zuordnung per `key`, Name oder Datenbankfarbe |
| `web/src/theme.ts` | Darstellung System/Hell/Dunkel (localStorage, `theme-color`); gewählt auf der Seite Einstellungen (`pages/Einstellungen.tsx`) und auf der Anmeldeseite |
| `web/src/manual-entry.tsx` | Sheet „Ohne Bon eintragen“ (`ManualEntrySheet`) und der Hinweis danach (`ManualSavedNote`), benutzt vom Hochladen und von der Bon-Liste (PLAN.md Abschnitt 27) |
| `web/src/receipt-checks.tsx` | Datum, Duplikat, Fremdwährung: Kennzeichen für Listen, Hinweise mit Knöpfen (Bon-Detail und Prüfliste), weitere Angaben, Beträge in Belegwährung |
| `web/src/api-cost.tsx` | API-Kosten: Kennzeichen und Abschnitt im Bon-Detail, Zeile in der Auswertung, `usd()` |
| `web/src/period.ts` | Zeitraum der Auswertung in der Adresse (`usePeriod`, `useRange`), zuletzt gesehener Zeitraum für die Navigation (`sessionStorage` `hb-period`), Monate mit Bons einmal für alle (`useMonths`, `loadMonths`, `GET /months`) |
| `web/src/nav.tsx` | Navigation (PLAN.md Abschnitt 25): Kopf (`AppHeader` mit `MenuButton` und Zeitraum), Plätze im Kopf für Unterseiten (`PageHeader`), Panel von links (`Panel`) mit Menü (`MenuPanel`) und Zeitraum (`PeriodPanel`), Seitenleiste ab 1024 px (`Sidebar`, `localStorage` `hb-sidebar`), Stand der Warteschlange (`queueStatus`) |
| `web/src/list-context.ts` | Herkunftsliste der Detailseite (Zurück und Blättern), im sessionStorage |
| `web/src/health-ui.tsx` | Gesundheit: Namen, Muster ohne Farbe (`HealthSwatch`, `HealthTag`), offen mit Vorschlag (`HealthUnsureTag`, `HealthSuggestButton`), Auswahl an einer Zeile (`HealthSelect`), Karte „Gesundheit und Produktart nachtragen“ mit Fortschritt und Liste je Bon (`HealthFillCard`, `useHealthFill`), Eintrag in der Warteschlange (`HealthFillQueueEntry`), Prozente (`healthPercents`) |
| `web/src/forecast-ui.tsx` | Prognosen: Formate (Rhythmus, Zeitfenster), Diagramm des laufenden Monats (`ProjectionChart`, auf der Seite Prognosen und in der Übersicht), Aufsatz der Hochrechnung im Monatsverlauf der Übersicht (`ProjectionCap`, hellere Tönung), Einkaufsliste (`useShoppingList`); eigene Klassen `fc-*` für Seite und Übersicht |
| `web/src/health-trend.tsx` | Gesundheit in der Übersicht: Anteile, Tendenz als Satz mit Pfeil und Trend-Graph (`HealthTrend`), lädt `/health/trend` |
| `web/src/pages/Druck.tsx`, `web/src/druck.css` | Druckausgabe `/druck?monat=YYYY-MM` (siehe „Druckausgabe“ unten): Leiste, Blöcke, Messen, A4-Blätter; eigene Klassen `druck-*` und `pr-*`, dazu `@page` |
| `web/src/parts-ui.tsx` | Lange Bons aus mehreren Fotos: Abschnitt „Aus mehreren Fotos“ der Warteschlange (`QueueJoins`), Karte in „Prüfen“ (`JoinsSection`, `JoinCard`), Abschnitt „Aus N Fotos zusammengesetzt“ im Bon (`CompositionSection`, `seamMarkers`, `duplicateNote`), „Teil fehlt?“ (`PartMissingIssue`), Hinweis über der Bon-Liste (`JoinNotice`), Dialog „Mit anderem Bon zusammensetzen“ (`MergeDialog`); Bausteine Zeilenleiste, Ausschnitte, Gegenüberstellung, Gründe, „Danach“. `parts.css` wird in `main.tsx` nach `styles.css` geladen |
| `web/src/photo-viewer.tsx` | Fotobetrachter (`openPhotoViewer`, PLAN.md Abschnitt 17): `<dialog>` über den ganzen Bildschirm mit Zoom per Rad, Tasten und Fingern; öffnen ihn Bon-Detail, Warteschlange, Prüfliste, Duplikat-Vergleich und Positions-Detail |
| `web/public/fonts/` | Selbst gehostete Schriften Geist Sans, Barlow Semi Condensed und Helix Mono, je mit Lizenz (OFL 1.1) |
| `scripts/hash-password.ts` | Erzeugt Einträge für `AUTH_USERS` |
| `scripts/eval-extraction.ts`, `scripts/eval-classify.ts` | Bewertungswerkzeug für Lesen und Einordnen (docs/BEWERTUNG.md) |
| `scripts/eval-parts-fixture.ts` | Erzeugt `server/fixtures/teile-upload.json` aus gespeicherten Lesungen in `data/eval/` (ersetzt alle Texte, Preise, Händler, Daten und Nummern; bricht ab, wenn ein echtes Wort übrig bleibt) |
| `scripts/demo-data.ts`, `scripts/demo-receipts.ts` | Erfundene Vorführdaten über die echte App im Mock (Bons, Fotos, Lesungen, Antworten des Mocks, Nutzeraktionen über die API), siehe AGENTS.md „Vorführdaten und Bildschirmfotos“ |
| `scripts/landing-screens.ts`, `scripts/cdp.ts` | Bildschirmfotos der Landing-Page aus den Vorführdaten mit headless Chromium (DevTools-Protokoll), WebP nach `landing/public/screens/` |
| `scripts/eval-duplicates.ts` | Bewertungswerkzeug für doppelt fotografierte Bons: Zweitfotos erzeugen, einmal lesen, Erkennung auf gespeicherten Lesungen prüfen (docs/BEWERTUNG.md) |

## Datenmodell

Das Schema entsteht aus nummerierten Schritten in `server/migrations.ts`; der erreichte Stand
steht in `PRAGMA user_version`. Schritt 1 ist das Schema von vor den Migrationen; eine
Datenbank ohne `user_version`, aber mit Tabellen gilt als Version 1. Beim Start:

1. `openDatabase(path)` öffnet die Datei (WAL, Fremdschlüssel an) und sucht ausstehende Schritte.
2. Bei einer bestehenden Datenbank sichert `VACUUM INTO` sie vorher nach
   `<DATA_DIR>/backups/haushaltsbuch-v<alt>-<Ortszeit>.sqlite`. Eine neue, leere Datenbank wird
   nicht gesichert.
3. Jeder Schritt läuft in einer eigenen Transaktion und setzt am Ende `user_version`. Schlägt
   er fehl, bleibt die Datenbank auf dem Stand davor, der Server startet nicht und nennt die
   Sicherung.

`openDatabase` hängt nicht von `config` ab und lässt sich mit `:memory:` testen
(`server/migrations.test.ts`).

**Sicherung wiederherstellen:** Server beenden. `haushaltsbuch.sqlite`, `haushaltsbuch.sqlite-wal` und
`haushaltsbuch.sqlite-shm` **zusammen** in einen anderen Ordner verschieben (nicht löschen), dann die Sicherung aus
`<DATA_DIR>/backups/` als `haushaltsbuch.sqlite` hineinkopieren, ohne alte `-wal`/`-shm` daneben, und den Server
starten. Die `-wal` nie einzeln löschen: Sie kann die neuesten Daten enthalten, die noch nicht in der Hauptdatei
stehen. Wer die Datenbank von Hand kopiert, beendet vorher den Server und nimmt alle drei Dateien mit.

**Bilder sichern:** Die Datenbank-Sicherung enthält keine Bilder. Zu sichern sind `<DATA_DIR>/uploads/`
(Modellfassungen), `originals/` (Originale, lassen sich nicht wiederherstellen) und `previews/` (Vorschauen; fehlen
sie, macht der Server sie beim nächsten Abruf neu). Wird eine ältere Datenbank-Sicherung zurückgespielt, bleiben die
Bilder der Fotos, die danach hochgeladen wurden, einfach in den Ordnern liegen: Der Server löscht nie von selbst eine
Datei, nur wenn ein Foto oder Bon gelöscht wird.

| Schritt | Inhalt |
| --- | --- |
| 1 | Basisschema einschließlich `sessions` |
| 2 | `categories.key` (eindeutig) und Abgleich der Kategorien per Schlüssel |
| 3 | Felder des Lese-Schemas v3 an `items`, `receipts` und `photos` (siehe unten) |
| 4 | Zeilenarten und neues Kategorien-Set: `items.parent_id`, `ref_hint`, `link_scope`, `link_source`, `category_source`, `categories.area`; Kategorien-Set v2 per `key`; Bestand angepasst (siehe unten) |
| 5 | Datum, Duplikate, Fremdwährung: `photos.taken_at`, `client_modified_at`, `file_sha256`, `prev_photo_id`; `receipts.date_source`, `date_issue`, `date_candidates`, `duplicate_of`, `duplicate_match`, `duplicate_dismissed`, `euro_cents`, `printed_total_original_cents`; `items.price_original_cents`; Bestand angepasst (siehe unten) |
| 6 | Ausgeschlossene Positionen und Bons: `categories.area` erlaubt `excluded` (Spalte ersetzt, Werte und IDs bleiben), Kategorie „Ausgeschlossen“ per `syncCategories` (`CATEGORIES_V3`), `receipts.excluded`, `items.category_before_exclusion` und `source_before_exclusion`, Trigger auf `rules`, die „Ausgeschlossen“ ablehnen |
| 7 | API-Kosten: neue Tabelle `ai_usage` (siehe unten); der Bestand bleibt unverändert |
| 8 | Ohne Schemaänderung: alle Bons nach den neuen Duplikat-Regeln neu prüfen (`recheckAllDuplicates`, nur markieren, „Kein Duplikat“ bleibt) |
| 9 | Gesundheit und Produktart: `items.health`, `health_source`, `product_type` (Bestand bleibt `NULL` = noch nicht eingestuft); Tabelle `rules` neu angelegt mit `category_id` ohne `NOT NULL` (`ON DELETE SET NULL`), dazu `health` und `product_type`; die beiden Trigger gegen „Ausgeschlossen“ kommen wieder dazu |
| 10 | Unsichere Gesundheit: `items.suggested_health` und `health_confidence` (Bestand bleibt, wie er ist) |
| 11 | Teile langer Bons: neue Tabelle `part_links`, Kasten-Pfand korrigiert, vorhandene Nahtstellen festgehalten (siehe „Teile eines langen Bons“) |
| 12 | Zeile auf dem Foto markieren: `photos.line_positions` und `locate_status`; `ai_usage` mit der neuen Art `locate` neu angelegt (alle Zeilen behalten ihre ID); vorhandene Fotos werden nicht gesucht |
| 13 | Regelschlüssel ohne unsichtbare Zeichen (PLAN.md Abschnitt 23): `rule_key` in `items` und `rules` neu gerechnet. Regeln folgen ihren Artikeln; treffen sich mehrere, bleibt je Spalte der einzige oder gemeinsame Wert, ein Widerspruch wird leer, eine Regel ohne Wert entfällt. Alles andere bleibt, auch Texte und Lesungen |
| 14 | Nachlesen nachholen (PLAN.md Abschnitt 22): `photos.catch_up` und `catch_up_line`; vorhandene Fotos bleiben `NULL` (haben nie gewartet) |
| 15 | Ein Upload, drei Bilder (PLAN.md Abschnitt 24): `photos.original_file` und `preview_file`; vorhandene Fotos bleiben `NULL` (kein Original, Vorschau beim ersten Abruf), keine Datei wird angelegt oder verschoben |
| 16 | Einkauf ohne Bon von Hand eintragen (PLAN.md Abschnitt 27): `receipts.origin` (`photo`/`manual`); alle vorhandenen Bons sind `photo`, sonst ändert sich nichts |
| 17 | Kategorien „Essen auswärts“ (`essen-auswaerts`) und „Hausstand“ (`hausstand`) unter Weitere Ausgaben (PLAN.md Abschnitt 28), per `syncCategories` mit `CATEGORIES_V4`; neuer Hinweis für „Sonstiges“; alle IDs bleiben, nichts wird neu eingeordnet |

- **`photos`** – ein hochgeladenes Foto. `batch_id` und `seq` halten Upload und Reihenfolge
  fest, `hint` (`auto`/`continue`/`new`) den Wunsch aus der Kamera, `status` den Stand:
  `queued` (wartet), `processing` (wird gelesen), `classifying` (gelesen und einem Bon
  zugeordnet, Positionen werden eingeordnet), `done`, `error`. `extraction` ist das gültige
  Leseergebnis als JSON (Fotos von vor Schema v3 im alten Format). `receipt_id` und `position`
  ordnen es einem Bon zu. `read_model` ist das Modell, dessen Ergebnis gilt, `reread_model` das
  Modell, das nachgelesen hat (`NULL` = nicht nachgelesen). `reread` (JSON) hält Gründe,
  Gewinner, einen etwaigen Fehler und die andere Lesung; daraus berechnet die API die
  Preisunterschiede (`Photo.reading.differences`). Seit Schritt 5: `taken_at` (EXIF
  `DateTimeOriginal` der Datei vom Handy, Ortszeit der Kamera; liest der Browser vor dem Neu-Kodieren),
  `client_modified_at` (`File.lastModified` aus dem Browser), `file_sha256` (Hash der Datei vom Handy,
  Duplikate Stufe 1; rechnet der Browser – nicht der Hash des gespeicherten Originals, das hat er neu kodiert)
  und `prev_photo_id` (Vorgänger in der Serie; ersetzt `(batch_id, seq − 1)`, damit ein
  übersprungenes Foto die Serie nicht zerreißt). Seit Schritt 12: `line_positions` (geprüfte Lage der
  Zeilen von `extraction` als JSON, je Zeile `[x1, y1, x2, y2]` von 0 bis 999 oder `null`) und
  `locate_status` (`NULL` = nicht gefragt, `queued`, `done`, `error`). Seit Schritt 14: `catch_up` (Nachlesen
  nachholen: `NULL` = hat nie gewartet, `waiting`, `queued`, `settled` = vom Nachbarfoto übernommen, `skipped` = nicht
  nötig, `done` = nachgeholt) und `catch_up_line` (die wartende Zeile). Seit Schritt 15 (PLAN.md Abschnitt 24):
  `file` ist die **Modellfassung** in `uploads/`, `original_file` das Original in `originals/` (`NULL` bei Fotos von
  vor Schritt 15) und `preview_file` die Vorschau in `previews/` (`NULL` = noch nicht gemacht). Siehe „Bilder eines
  Fotos“ unter „Ablauf eines Uploads“.
- **`receipts`** – ein Bon: Händler, Händlerart (`merchant_type`), Datum, Datum wie gedruckt
  (`date_text`, fehlende Ziffern als `?`) mit `date_status` (`ok`/`inferred`/`uncertain`/
  `missing`), Uhrzeit, gedruckte Summe, Bon- und TSE-Nummer (`receipt_number`, `tse_number`),
  Währung (`currency`, ISO-Code). Diese Felder werden aus den `extraction`-Daten der Fotos
  abgeleitet (`refreshReceiptMeta`). Seit Schritt 5:
  - `date` ist immer gesetzt: das gedruckte Datum oder die Schätzung. `date_source`
    (`printed`/`user`/`photo`/`file`/`upload`), `date_issue` (`missing`/`uncertain`/
    `implausible`, `NULL` = sicher) und `date_candidates` (JSON-Liste zum Auswählen) setzt
    `refreshReceiptDate` (siehe „Datum“). `date_source = user` überschreibt niemand mehr.
  - `duplicate_of` (Original, `ON DELETE SET NULL`), `duplicate_match` (`sure`/`possible`),
    `duplicate_dismissed` („Kein Duplikat“ des Nutzers, dann wird nie mehr markiert).
  - `euro_cents` (abgebuchter Euro-Betrag; `NULL` = nicht umgerechnet) und
    `printed_total_original_cents` (gedruckte Summe in der Belegwährung nach dem Umrechnen).
  - Seit Schritt 16: `origin` (`photo` oder `manual`). `manual` ist ein Einkauf ohne Bon, von Hand eingetragen
    (PLAN.md Abschnitt 27): keine Fotos, `date_source = user`, keine gedruckte Summe, Positionen mit
    `photo_id = NULL`. Sonst ein Bon wie jeder andere – er zählt über dieselben Abfragen.
- **`items`** – eine Bon-Zeile: Originaltext, ausgeschriebener Name, Preis in Cent,
  Kategorie (oder `NULL` = unklassifiziert), Vermutung und Sicherheit des Modells,
  Lesestatus `read_status` (`ok`/`uncertain`/`unreadable`), `overlap`. Seit Schema v3
  zusätzlich: `kind` (`item`/`discount`/`deposit`/`deposit_return`), `ref_line_no` (Bezug
  eines Rabatts oder Pfands laut Modell als `line_no` auf demselben Foto),
  `applies_to_receipt` (Rabatt auf den ganzen Einkauf), `name_source`
  (`printed`/`expanded`/`guess`/`unknown`), `text_status` und `price_status`. Seit Schritt 5
  `price_original_cents`: Betrag in der Belegwährung, wenn der Bon in Euro umgerechnet wurde
  (`price_cents` ist dann Euro).

  Seit Schritt 4 (Zeilenarten, PLAN.md Abschnitt 2):
  - `ref_hint` – der Bezug laut Modell als Richtung (`previous`/`next`/`line`/`receipt`/
    `unclear`), beim Anhängen aus `ref_line_no` gerechnet (`refHint`). Eine Richtung übersteht
    das Zusammensetzen mehrerer Fotos, ein Index nicht.
  - `parent_id`, `link_scope` (`item`/`receipt`/`open`), `link_source` – Ergebnis von
    `linkLines` (Prüfreihenfolge: Nutzer, Text, Rechnung mit ±1 ct je Stück, Abstimmung von
    Modell und Aufbau des Bons, Bon-Ende). `link_source = user` ist eine Entscheidung des
    Nutzers und wird nie überschrieben, solange der gewählte Artikel sichtbar auf dem Bon
    steht. `open` heißt: Die App fragt in der Prüfliste nach.
  - `category_source` (`rule`/`model`/`user`) – Herkunft der Kategorie.

  Seit Schritt 9 (PLAN.md Abschnitte 15 und 16), nur bei Artikeln:
  - `health` (`preferred`/`not_preferred`/`ignored`, in der Oberfläche „Bevorzugt“, „Nicht bevorzugt“,
    „Ignoriert“; `NULL` = noch nicht eingestuft) mit Herkunft `health_source` (`rule`/`model`/`user`).
    Völlig unabhängig von Kategorie und „Ausgeschlossen“: Keines ändert das andere. „Ignoriert“ wirkt nur
    auf die Prozente der Gesundheit; die Position zählt sonst überall mit. Von Hand Gesetztes (`user`)
    überschreibt danach weder Modell noch Regel.
  - Seit Schritt 10: `suggested_health` und `health_confidence`. Ist das Modell unsicher (unter
    `HEALTH_MIN_CONFIDENCE`, Standard 0,7) oder der Name nur vermutet (`name_source = guess`), bleibt
    `health` `NULL` (**offen**) mit dem Vorschlag in `suggested_health`; die Position liegt in der Prüfliste
    und zählt nicht in den Prozenten (`decideHealth` in `logic.ts`). `health_confidence` ist die Sicherheit
    des Modells für Einstufung bzw. Vorschlag. Regel und Nutzer sind sicher und räumen beides ab.
    `health` und `suggested_health` beide `NULL` heißt „noch nicht eingestuft“ (Knopf „nachtragen“).
    Stand je Position: `healthState` in `shared/positions.ts` (`preferred`/`not_preferred`/`ignored`,
    `uncertain` = offen, `null`).
  - `product_type` – grober Gattungsbegriff ohne Marke, Siegel und Menge („H-Milch“) für die Prognosen.

  Rabatte, Pfand und Leergut haben **keine eigene Kategorie** (`category_id` bleibt `NULL`) und
  werden nie eingeordnet. `relinkReceipt` rechnet die Bezüge nach Anhängen, Trennen,
  Zusammenführen, Einordnen und jeder Änderung an einer Position neu. Beim Lesen prüft
  `normalizeKind` die Zeilenart des Modells gegen Vorzeichen und eindeutige Schlüsselwörter im
  Bon-Text (nie im Namen) und dreht ein verlorenes Minus um.

  `read_status` wird beim Speichern abgeleitet (`deriveReadStatus`): Ist der Preis nicht
  sicher, gilt dessen Status; sonst der des Texts, wobei `inferred` (eindeutig ergänztes
  Zeichen) als `ok` zählt und in der Oberfläche als „Zeichen ergänzt“ erscheint.
- **`categories`** – feste Liste mit stabilem Schlüssel `key` (z. B. `obst-gemuese`), Bereich
  `area` (`food` = Lebensmittel, `other` = Weitere Ausgaben, `excluded` = Nicht im Haushaltsbuch),
  Farbe und einem Hinweistext für das Modell. Set ab Schritt 4 (`CATEGORIES_V2`): Obst & Gemüse,
  Fleisch & Fisch, Milchprodukte & Eier, Backwaren, Süßes & Snacks, Getränke, Vorräte & Fertiges |
  Haushalt & Drogerie, Baby & Kind, Tanken & Auto, Tabak, Sonstiges; ab Schritt 6 (`CATEGORIES_V3`)
  dazu „Ausgeschlossen“ (`key = ausgeschlossen`, `area = excluded`); ab Schritt 17 (`CATEGORIES_V4`,
  PLAN.md Abschnitt 28) dazu „Essen auswärts“ und „Hausstand“ unter Weitere Ausgaben. Neue oder geänderte Kategorien
  kommen als Migration mit `syncCategories` (Abgleich per `key`, IDs bleiben). Die Oberfläche nimmt
  die Farben aus `web/src/palette.ts`; die Datenbankfarbe ist nur der Rückfall.
- **`receipts.excluded`** (seit Schritt 6) – Schalter „Ganzen Bon ausschließen“. Die Kategorien
  der Positionen bleiben dabei, wie sie sind; was später an den Bon angehängt wird, ist ebenfalls
  ausgeschlossen. Trennen vererbt den Schalter an den neuen Bon, Zusammenführen behält ihn, wenn
  einer der beiden Bons ausgeschlossen war (nichts zählt ohne Zutun des Nutzers mit).
- **`items.category_before_exclusion`, `source_before_exclusion`** (seit Schritt 6) – Kategorie und
  Herkunft vor dem Ausschließen einer Position; „Wieder einbeziehen“ stellt sie wieder her (ohne
  Kategorie davor: wieder unklassifiziert, mit dem alten Vorschlag). Eine neu gewählte Kategorie
  löscht sie.
- **`rules`** – gemerkte Zuordnung von normalisiertem Bon-Text (`rule_key`) zu Kategorie; seit
  Schritt 9 auch Gesundheit (`health`) und Produktart (`product_type`). Eine Regel kann nur die
  Gesundheit merken (`category_id` dann `NULL`, der Worker fragt für die Kategorie das Modell).
  Kategorie merken schreibt die jüngste Produktart des Bon-Texts mit; die Gesundheit kommt nur in die
  Regel, wenn der Nutzer sie selbst merkt.
  `ruleKey` nimmt den Text, wie er angezeigt wird (`displayText`, also ohne unsichtbare Zeichen),
  schreibt Umlaute aus, entfernt Akzente, Artikelnummern (reine Ziffernfolgen ab 5
  Stellen) und eine vorangestellte Menge mit Stückpreis („5x 0,95 …“). So greift eine Regel
  auch, wenn eine ältere Lesung die Artikelnummer mitgelesen hat und Schema v3 nicht.
  Migrationen benutzen nur eingefrorene Fassungen (`server/rule-keys.ts`): Wer `ruleKey` ändert,
  friert eine neue ein und rechnet die Schlüssel in einem neuen Schritt neu. Regeln
  lernen nur aus Artikeln. `rememberRule` ordnet auch Positionen um, deren Kategorie aus einer
  Regel stammt, nie aber vom Modell oder Nutzer eingeordnete und nie ausgeschlossene.
  „Ausgeschlossen“ wird nie gemerkt: Zwei Trigger (`rules_never_excluded_insert`/`_update`) lehnen
  die Kategorie in der Regeltabelle ab, die API antwortet vorher mit 400.
- **`part_links`** (seit Schritt 11) – Verbindung zweier Fotos eines langen Bons (PLAN.md Abschnitt 19):
  `upper_photo_id` über `lower_photo_id` (je Paar eindeutig, beide `ON DELETE CASCADE`), `status`
  (`auto` = sicher erkannt und zusammengesetzt, `suggested` = Vorschlag, `confirmed` = vom Nutzer,
  `rejected` = abgelehnt oder getrennt, nie wieder vorgeschlagen oder verbunden), `strength`
  (`sure`/`weak`), `pairs` (JSON: Zeilenpaare mit Position, Zeilennummer, Text und Preis oben und unten,
  `exact`, `sameText`, `samePrice`), `reasons` (JSON: `header_top`, `total_bottom`, `same_merchant`,
  `capture_time`, `same_upload`, `continue_hint`), `score`, `upper_dropped_line` (angeschnittene letzte
  Zeile oben, die beim Zusammensetzen ausgeblendet wurde; beim Trennen kommt sie zurück), `created_at`,
  `decided_at`. Zusammengesetzt ist ein Bon weiter über `photos.receipt_id`/`position` und
  `items.overlap`; die Tabelle hält Herkunft und Beleg jeder Nahtstelle fest.
- **`sessions`** – Anmeldesitzungen; gespeichert wird nur der Hash des Tokens.
- **`ai_usage`** (seit Schritt 7) – ein echter Modellaufruf der App je Zeile (siehe „API-Kosten“):
  `created_at` (UTC), `kind` (`read`/`reread`/`classify`/`decide`, seit Schritt 12 auch `locate`), `model`, Anker `photo_id`
  oder `receipt_id`, die gemeldeten Tokens `input_tokens` (Cache eingeschlossen),
  `cache_read_tokens`, `cache_write_tokens`, `output_tokens` (Denk-Tokens eingeschlossen),
  `reasoning_tokens` (`NULL` = nicht gemeldet), `cost_micro_usd` (Millionstel US-$ zum Zeitpunkt
  des Aufrufs; `NULL` = Preis unbekannt) und `failed`. Beide Fremdschlüssel sind `ON DELETE SET
  NULL`, nie Kaskade: Gelöschte Fotos und Bons lassen die Kosten stehen, und eine wiederverwendete
  ID erbt keine fremden Kosten.

Auswertungen ordnen einen Bon seinem Datum zu (`receipts.date`, seit Schritt 5 immer gesetzt;
der Rückfall `coalesce(r.date, date(r.created_at))` bleibt für alte Zeilen). Bons mit
geschätztem oder unsicherem Datum zählen mit (PLAN.md Abschnitt 12, Punkt 10).

## Was zählt (PLAN.md Abschnitt 14)

**Eine Stelle entscheidet:** `server/counting.ts` lädt die Zeilen (`loadLines`, mit den Kennzeichen
„Artikel in Ausgeschlossen“ und „Schalter am Bon“) und rechnet mit `attribute` aus `lines.ts`.
Zwei Ebenen:

- **Bon:** gültig nur ohne (möglichen) Duplikat und in Euro oder umgerechnet (`COUNTED_SQL`,
  `ReceiptSummary.counted`), und nicht ganz ausgeschlossen: Schalter `receipts.excluded` oder alle
  Artikel in „Ausgeschlossen“ (`ReceiptSummary.fullyExcluded`). Ein ganz ausgeschlossener Bon zählt
  auch nicht als Bon (Zahl der Bons, „Ø pro Bon“, Monatsdiagramm) und mit ihm Leergut, offene
  Rabatte und Pfand ohne Artikel.
- **Artikel:** Kategorie im Bereich `excluded`. `attribute` rechnet Rabatte, Pfand und den Anteil
  an Rabatten auf den ganzen Einkauf dem Artikel zu (Methode der größten Reste) und schließt sie mit
  ihm aus – auch aus „Durch Rabatte gespart“ und dem Pfand-Saldo. Je Zeile liefert es den
  ausgeschlossenen Teil (`excludedCents`), je Anteil das Kennzeichen `excluded`.

Diese Stelle benutzen: `/months` (`monthTotals`: je Monat dieselbe Summe wie `/stats`, für das Zeitraum-Panel), `/stats` (`statsFor`, auch der Vormonatsvergleich `previous`, die Gesundheit für
den Teaser und für die Startseite Monate, Schnitt, Händler und Vorjahr), `/health` (`healthFor` in `health.ts`: dieselben Anteile, je Position die Gesundheit des
Artikels; Rabatte ohne Artikel gelten als „noch nicht eingestuft“; offen mit Vorschlag ist eine eigene Summe
`uncertainCents`, nie in Prozenten, Verlauf oder Kategorien; die fünf Beträge ergeben zusammen
`totalCents` der Auswertung), `/health/trend` (`healthTrendFor` in `health-trend.ts`, dieselbe Rechnung je
Woche bzw. Monat), `/items` und die Detailseite (`items.ts`), `/forecast` (über `listItemRows`), `/report`
(`reportFor` in `report.ts`: `statsFor`, `listItemRows` und `attribute` je Bon), die
Bon-Zusammenfassungen und die Bon-Anzeige (`receiptExclusions` in `listReceipts`/`getReceipt`), die
Prüfliste (keine Positionen und Rabattfragen ganz ausgeschlossener Bons), „Bons nachsehen“ (ohne
ganz ausgeschlossene Bons) und „Sonstiges neu prüfen“ (`RECEIPT_SWITCH_OFF_SQL`; ein Bon mit einer
Sonstiges-Position hat nie nur ausgeschlossene Artikel). Im Browser filtert `inScope` in
`shared/positions.ts` die Positionen-Seite. Die Summenprüfung eines Bons („Summe stimmt“) vergleicht
weiter **alle** Zeilen mit der gedruckten Summe; der Bon zeigt dazu „davon ausgeschlossen x € · im
Haushaltsbuch y €“ (y = Zeilen-Summe − x, mit Pfand-Saldo wie die Bon-Summe). Wer neue Summen baut,
lädt die Zeilen über `loadLines`/`linesOfReceipts` und rechnet mit `attribute`.

Ausgeschlossene Positionen muss niemand einordnen; das Modell bekommt die Kategorie nie angeboten
(`modelCategories` in `ai.ts`, für Sprachmodell, Decisions und Mock). Ausschließen läuft über
`PATCH /items/:id` mit `excluded` (oder `categoryId` = „Ausgeschlossen“), nie über
`/review/assign` und nie mit `remember` oder `applyToSameText`.

**Schritt 5 am Bestand:** `prev_photo_id` aus `(batch_id, seq − 1)`; Währungen als ISO-Code
(`normalizeCurrency`); das Datum jedes Bons neu entschieden (Bezug: Upload-Tag des ersten Fotos
in Berliner Zeit, EXIF und Dateidatum gibt es für alte Fotos nicht). Weicht das gespeicherte
Datum von der Lesung ab, hat es der Nutzer gesetzt (`date_source = user`). Danach werden alle Bons
in ID-Reihenfolge auf Duplikate geprüft (nur markiert, nichts gelöscht). Hashes gibt es für alte
Fotos nicht, weil die Originaldateien nicht gespeichert sind. Lesungen von vor Schema v3 haben keinen
gedruckten Datumstext; bei ihnen erkennt die App eine abgeschnittene Ziffer nicht.

**Schritt 4 am Bestand:** Kategorien per `key` abgeglichen (IDs bleiben, drei neue kommen
dazu); bei allen Positionen die Zeilenart mit `normalizeKind` geprüft (Beträge bleiben
unverändert), `ref_hint` aus Lesungen nach Schema v3 gerechnet, Rabatten/Pfand/Leergut die
Kategorie genommen, `category_source` gesetzt (`rule`, wenn eine gemerkte Regel genau diese
Kategorie nennt, sonst `model`), alle Regelschlüssel neu gerechnet (eine Regel bekommt die neuen
Schlüssel der Positionen, die sie bisher traf; keine geht verloren; treffen zwei Regeln danach
denselben Schlüssel mit verschiedener Kategorie, gilt die zuletzt angelegte) und alle Bons neu
verknüpft. Eingeordnet wird beim Start nichts neu; Positionen in „Sonstiges“ legt der Knopf
„Sonstiges neu prüfen (N)“ in der Prüfliste mit neuem Vorschlag vor.

**Auswertung (`/stats`, `statsFor` in `counting.ts`)** rechnet in TypeScript mit `attribute`: Rabatte zählen in der
Kategorie ihres Artikels (zur Abfragezeit, deshalb wandern sie mit, wenn der Nutzer die
Kategorie ändert), Rabatte auf den ganzen Einkauf werden centgenau nach der Methode der größten
Reste auf die Artikel verteilt, offene Rabatte zählen als unklassifiziert. Pfand und Leergut
sind ein eigener Saldo und keine Ausgabe (`depositPaidCents`, `depositReturnedCents`).
„Durch Rabatte gespart“ ist die Summe aller Rabatte ohne Stornozeilen. „Häufigste Produkte“
fasst Artikel mit gleichem `rule_key` zusammen.

**Für die Startseite als Dashboard** (PLAN.md Abschnitt 26) rechnet `statsFor` in demselben Durchgang über die
Anteile:

- `months`: jeder Kalendermonat des Zeitraums, mindestens die sechs bis zum Monat von `to` (die davor mit
  `span: 'outside'`, ganze Monate; ein einzelner Monat liefert also wie früher sechs). Ein Monat, der nur zum Teil
  im Zeitraum liegt (`span: 'part'`, nur bei eigenem Zeitraum), zählt nur seine Tage im Zeitraum; so ist die
  Summe über die Monate im Zeitraum genau `totalCents`. `coverage` sagt, wie weit der ganze Monat erfasst ist:
  `before` (vor dem ersten Bon), `started` (Erfassung begann nach dem 1.), `complete`, `running` (enthält heute
  in `TZ`), `future`. `yearAgoCents` ist der ganze Monat ein Jahr früher, nur wenn der `complete` war und Bons hatte.
- `average`: Schnitt je Monat über die Monate mit `inAverage` (ganz im Zeitraum, `complete`, mindestens ein Bon).
  Der laufende Monat, der Monat, in dem die Erfassung begann, und Monate ohne Bon zählen nicht.
- `merchants`: Ausgaben und Bons je Händler (`merchantOf` aus shared/positions.ts, derselbe Schlüssel wie der
  Filter `haendler`); Summe = `totalCents`, Summe der Bons = `receiptCount`.
- `yearBefore`: derselbe Zeitraum ein Jahr früher, läuft er noch, nur bis zum gleichen Tag (wie `previous`);
  `complete` = damals schon erfasst. `previous` (Vormonat, nur bei genau einem Monat) bleibt unverändert.
- `recordedFrom`: Tag des ersten gültigen Bons (`firstReceiptDay`: `COUNTED_SQL`, auch ganz ausgeschlossene).

Geladen werden dafür die Zeilen ab einem Jahr vor dem ersten Monat bis `to`. `GET /stats` lehnt Zeiträume über
100 Jahre (`MAX_MONTHS`) mit 400 ab, weil jeder Monat in der Antwort steht.

## Ablauf eines Uploads

**Bilder eines Fotos** (PLAN.md Abschnitt 24, Entscheidung des Besitzers 2026-12-02): ein Upload, drei Bilder, alle
bleiben. Das **Original** macht der Browser (richtig herum, höchstens 12 MP, JPEG 0,90), der Server hebt es Byte für
Byte in `originals/` auf; gezeigt wird es nirgends. Daraus macht der Server die **Modellfassung** (`normalizePhoto`,
höchstens 2000 × 4000 px, JPEG 82, in `uploads/` – wie seit jeher `photos.file`): Nur sie bekommt das Modell (Lesen,
Nachlesen, nachgeholtes Nachlesen, Zeilen suchen), dazu zeigen sie Fotobetrachter, Ausschnitte beim Prüfen,
Duplikat-Vergleich und große Fotos (`GET /photos/:id/image`). Die **Vorschau** (`previewPhoto`, deckt 320 × 420 px ab,
JPEG 70, in `previews/`) laden Warteschlange, Fotostapel im Bon und kleine Vorschaubilder (`GET /photos/:id/preview`).
Fotos von vor Schritt 15 haben kein Original (`GET /photos/:id/original` → 404); ihre Vorschau entsteht beim ersten
Abruf aus der Modellfassung. **Löschen** eines Fotos oder Bons löscht alle drei Bilder (`removePhotoFiles`),
Zusammensetzen und Trennen löschen nichts; sonst löscht der Server nie eine Datei, auch nicht beim Start.

1. **Im Browser** (`web/src/photo-prep.ts`, Wunsch des Besitzers 2026-11-29: „Wir machen alles im
   Browser“) wird jedes Foto nacheinander vorbereitet, nicht alle zugleich (Speicher am iPhone):
   - SHA-256 der **Datei vom Handy** (`shared/sha256.ts`; js-sha256, weil `crypto.subtle`
     auf http fehlt – die App läuft im Heimnetz ohne HTTPS) und Aufnahmezeit aus ihrem EXIF
     (`shared/exif.ts`). Beides geht beim Neu-Kodieren verloren und wird deshalb vorher gelesen.
   - Dekodieren mit angewendeter EXIF-Ausrichtung (`createImageBitmap(file, { imageOrientation:
     'from-image' })`, sonst `<img>`). Die Maße müssen zu denen aus dem Dateikopf (gedreht) passen,
     sonst gilt das Foto als nicht lesbar – es käme sonst quer an. Hat das Foto mehr als 12 MP, bittet er den Browser
     zuerst, gleich auf die Zielbreite zu dekodieren (`resizeWidth`, nur die Breite: Eine nicht angewendete Drehung
     fällt dann an der Höhe auf); kann er das nicht, kommt das Foto in voller Größe.
   - Nur über 12 MP verkleinern (`fitOriginal`: hochkant höchstens 3024 × 4032, quer 4032 × 3024, gleiche Rundung
     wie sharp), in einem Schritt mit `imageSmoothingQuality: 'high'` auf weißen Grund, JPEG mit Qualität 0,90
     (`shared/photo.ts`). Canvas danach auf 0 × 0 (Safari gibt den Speicher sonst nicht frei). Ein 12-MP-Canvas liegt
     unter der Grenze von Safari (etwa 16,7 MP). Neu kodiert wird immer; so geht das EXIF des Handys (mit Ort) nicht
     mit.
   - Geht etwas schief (z. B. HEIC in Chrome, kaputte Datei, über 50 MP), zeigt die Kachel „Nicht
     lesbar“ bzw. „HEIC nicht lesbar“; dieses Foto wird nicht hochgeladen, die anderen schon. Die
     Seite bleibt dann stehen (Hinweis „N MB übertragen“ mit Link zur Warteschlange), sonst
     geht es zur Warteschlange, die denselben Hinweis zeigt. Sind die vorbereiteten Fotos zusammen größer als
     `MAX_UPLOAD_BYTES` (256 MB), sendet die Seite nichts und bittet, weniger Fotos auf einmal hochzuladen.
   - Die Dateiauswahl nimmt weiter nur JPEG, PNG und WebP an: So wandelt das iPhone HEIC beim
     Auswählen selbst in JPEG um, mit EXIF – HEIC-EXIF liest `shared/exif.ts` nicht.
   - Gemessen (headless Chromium, erfundene 12-MP-Fotos, PLAN.md Abschnitt 24): Original 1,7–1,8 MB je Foto, 20 Fotos
     34 MB; je Foto 1,7–2,3 s, davon etwa 1,1 s in `toBlob` (die alte 2000-px-Fassung brauchte in derselben Messung
     genauso lange). Schrittweises Halbieren beim Verkleinern war bei quer aufgenommenen Fotos unschärfer und ist
     deshalb nicht drin.
2. **`POST /api/uploads`** nimmt alle Fotos eines Uploads entgegen, dazu je Foto `sha256` und
   `takenAt` der Datei vom Handy und `File.lastModified` (`UploadFields`). Der Server prüft
   (`photoProblem`, liest mit `sharp().metadata()` nur den Kopf, das erste MB der Datei): JPEG, höchstens 12 MP
   (lange Seite 4032 px, kurze 3024 px), keine EXIF-Drehung, gültiger Hash. Passt ein Foto nicht, wird der ganze
   Upload mit 400 abgelehnt („Foto 3 („IMG_1.jpeg“) ist nicht vorbereitet (größer als 12 MP, 3024 × 4032 px). Bitte
   über die App hochladen.“) – nichts wird gespeichert. Danach speichern Uploads **einer nach dem anderen**
   (`nextUploadTurn`; sonst kämen zwei gleichzeitige Uploads desselben Fotos beide durch). Ist der Hash schon bekannt
   (auch im selben Upload, und auch von Fotos vor der Umstellung: auch dort war es der Hash der Datei vom Handy), wird
   das Foto übersprungen und in `skipped` gemeldet (Duplikate Stufe 1; die Oberfläche zeigt „N Fotos waren schon
   hochgeladen“ mit Link zum Bon). Für jedes neue Foto rechnet der Server Modellfassung und Vorschau
   (`deriveImages`; lässt sich das Bild nicht ganz lesen: 400 „kein lesbares Bild“) und schreibt alle drei Dateien
   unter einem gemeinsamen neuen Namen, jede erst unter einem vorläufigen Namen und dann umbenannt
   (`writePhotoFiles`); das Original **unverändert**, wie es kam. Erst danach werden alle Fotos in einer Transaktion
   eingereiht, jedes mit `prev_photo_id` auf das vorige eingereihte Foto – das Lesen wartet also nie auf ein Bild.
   Scheitert etwas, löscht der Server alle Dateien dieses Uploads wieder (bricht er mittendrin ab, können Dateien ohne
   Zeile liegen bleiben; sie stören nicht). Sind alle Hinweise `auto` (Mediathek), bestimmt `captureOrder`
   die Reihenfolge: nach Aufnahmezeit (`takenAt`, sonst `lastModified`), wenn alle Fotos eine haben,
   sonst nach der Nummer im Dateinamen, sonst wie hochgeladen – das iPhone schickt die Fotos oft
   ungefähr rückwärts. Kamera-Serien bleiben, wie sie sind. `photoIds` der Antwort stehen in
   Upload-Reihenfolge. Größer als 256 MB nimmt Bun den Request nicht an (`maxRequestBodySize`, 413). Gemessen: 20
   Fotos mit 34 MB in 2,3 s, Speicher des Servers bis 374 MB; 20 Fotos reinen Rauschens (192 MB) in 6,0 s, bis 498 MB.
   Das Formular liest der Server direkt (`formData()`), nicht über `parseBody` – das hielte den Upload zweimal.
3. **Der Worker** (`wakeWorker`) holt immer das älteste Foto mit Status `queued` oder
   `classifying`, das noch kein Durchgang hat, und bearbeitet bis zu `AI_PARALLEL` Fotos
   **gleichzeitig** (Standard 3). **Zugeordnet** wird trotzdem eins nach dem anderen, in der
   Reihenfolge, in der die Fotos geholt wurden – die Reihenfolge ist wesentlich: Ein Foto kann die
   Fortsetzung des vorherigen sein (siehe „Gleichzeitig lesen“ unten). Beim Serverstart kommen Fotos
   aus `processing` zurück in die Schlange (`requeueInterrupted` in `db.ts`, mit Hinweis im Log) und
   werden neu gelesen, auch solche, die schon gelesen auf ihr Zuordnen warteten; Fotos in
   `classifying` werden nur noch eingeordnet. Ein liegen gebliebenes Nachholen (`catch_up = 'queued'`) holt
   `takeNext` zuerst, mit eigenem Platz in der Reihenfolge; wartende Fotos eines Uploads, in dem nichts mehr läuft,
   entscheidet es vorher (`sweepWaiting`).
4. **Lesen** (`readReceipt`): Das Lesemodell liefert über das Zod-Schema v3 Kopf (Händler,
   Händlerart, Datum wie gedruckt und als ISO-Datum mit Status, Bon- und TSE-Nummer,
   Währung, Summe) und alle Zeilen mit Zeilenart, Bezug, Bon-Text, Name samt Herkunft und
   getrenntem Lesestatus für Text und Preis. `extractReceipt` bereinigt als einzige Stelle alle Texte
   jeder Lesung (`displayText`, PLAN.md Abschnitt 23). `rawText` in `photos.extraction` und
   `items.raw_text` sind dadurch gleich; daran findet die Prüfliste die Zeile auf dem Foto.
   Danach bewertet `judge` das Ergebnis so, wie es
   zusammengesetzt würde: Es ordnet das Foto **probeweise** zu und verbindet es mit sicher
   passenden Teilen (`placePhoto` und `joinParts`, dieselben Schritte wie unter 5 und 6), liest
   alle sichtbaren Zeilen des Bons und rollt alles zurück (`rolledBack`, synchron, ohne `await`;
   beide Funktionen dürfen deshalb nur die Datenbank ändern). Geprüft wird gegen die Summe auf
   dem Foto, sonst gegen die eines Teils darunter. Ein Foto ohne Kopf, das (noch) allein steht,
   wird nicht wegen der Summe nachgelesen – sie gilt für Zeilen auf einem anderen Foto.
   **Nachlesen:** Weicht die Summe ab, ist ein Preis nicht sicher gelesen oder fehlt auf dem
   letzten Foto des Uploads die Summe (`rereadReasons`), liest das Nachlese-Modell dasselbe
   Foto unabhängig neu, ohne das erste Ergebnis zu kennen. Es gilt die Lesung mit stimmiger
   Summe, sonst die mit weniger unsicheren Zeilen; bei Gleichstand die zweite
   (`preferReread`). Scheitert das Nachlesen, gilt die erste Lesung. Mitten in einem langen
   Bon fehlt die Summe zu Recht und löst kein Nachlesen aus.
   Jeder unsichere oder unlesbare Preis löst aus, auch wenn die Summe stimmt (Regel 1 aus PLAN.md
   Abschnitt 22 ist verworfen). **Ausnahme Randzeile** (`waitsForNeighbor`, Regel 2): Ist der einzige
   unsichere Preis des Fotos in einer offenen Randzeile – der ersten ohne Kopf, über der (auch probeweise)
   kein Foto hängt, oder der letzten ohne Summe, unter der keins hängt –, wartet das Foto auf das
   Nachbarfoto, das die Zeile ganz zeigt. Aber nur, solange es noch kommen kann (`neighborsToCome`):
   später im selben Upload ein Foto, das noch keinem Bon gehört – unten ein Foto aus der Mediathek oder
   eine „Fortsetzung“ direkt danach, oben nur ein Foto aus der Mediathek über einem Foto aus der
   Mediathek. Nicht auf einem einzelnen oder letzten Foto, nicht vor „Neuer Bon“ und nicht nach
   „Erneut versuchen“, wenn die späteren Fotos schon zugeordnet sind; der Status der späteren Fotos
   zählt nicht. **Nachholen:** Das Foto wartet (`catch_up = 'waiting'`). Wenn das letzte Foto des Uploads an der
   Reihe war (zugeordnet oder gescheitert), entscheidet es für alle wartenden Fotos des Uploads: Ist die Zeile
   ausgeblendet, hat das Nachbarfoto sie übernommen (`settled`); hat der Nutzer den Preis bestätigt oder geändert,
   bleibt er (`skipped`); sonst liest es das Foto nach, bevor es seinen Platz freigibt (`catchUp`, Kosten am Foto).
   Übernommen wird nur der Preis der wartenden Zeile, wenn er wie bei `preferReread` gewinnt; danach `relinkReceipt`,
   `joinParts` und Duplikate. `photos.extraction` bleibt die erste Lesung, die zweite steht in `photos.reread`.

   Als unsicher markiert bleibt der Preis in jedem Fall. Gleich nach dem Lesen speichert der
   Worker die Aufrufe mit ihren Tokens am Foto (`recordCalls`, siehe „API-Kosten“) – auch wenn
   danach kein Bon erkannt wird oder das Lesen scheitert, auch wenn erst die Bewertung der
   bezahlten ersten Lesung scheitert (`JudgeError`).
5. **Zuordnen** (`placePhoto`, `previousReceiptFor`): Gibt es ein vorheriges, gelesenes Foto der
   Serie (`prev_photo_id`), entscheidet `belongsToPrevious`:
   - Hinweis `new` → neuer Bon; Hinweis `continue` → anhängen (Verbindung `confirmed`).
   - Hat der bisherige Bon schon eine Summe und zeigt das neue Foto einen Kopf oder wiederholt es
     alle Artikelzeilen des vorherigen Fotos → neuer Bon (ein zweites Foto desselben Bons oder ein
     zweiter Einkauf mit gleichem Inhalt; die Duplikatprüfung entscheidet danach).
   - Sonst anhängen nur mit einer **sicheren** Überlappung (`findSeam`: mindestens zwei gleiche
     Artikelzeilen in Folge; Rabatt- und Pfandzeilen zählen nicht als Beleg) und wenn der Händler
     nicht widerspricht. Ohne gemeinsame Zeile wird nie angehängt (früher genügte „kein Kopf und
     vorher keine Summe“ – das klebte fremde Bons zusammen).
   Sonst bekommt das Foto einen eigenen Bon.
6. **Anhängen** (`attachPhoto`): `findSeam` vergleicht das Ende des vorherigen Fotos mit dem Anfang
   des neuen – nur in gleicher Reihenfolge, mit Toleranz für kleine Lesefehler bei gleichem Preis,
   mit je einer ignorierbaren angeschnittenen Zeile an der Kante und ab 8 Zeilen mit einer
   abweichenden, fehlenden oder zusätzlichen Zeile je angefangene 8 (tolerante Überlappung). Je Paar
   zählt die Lesung oben. Die letzte Zeile oben weicht ihrem Paar unten nur, wenn es mindestens ein
   weiteres Paar gibt, unten Text und Preis sicher gelesen sind, oben nicht, der Nutzer an ihr nichts
   entschieden hat und oben der Preis unsicher ist oder beide Preise gleich sind (`lowerReadingCounts`;
   Stärke und Paare stehen vorher fest, PLAN.md Abschnitt 22).
   Verschiedene Zeilenarten sind nie dieselbe Zeile, Rabatt- und Pfandzeilen müssen im Text exakt
   übereinstimmen. Wiederholte Zeilen bekommen `overlap = 1`, die Nahtstelle wird in `part_links`
   gespeichert. Danach verknüpft `relinkReceipt` Rabatt- und Pfandzeilen mit ihren Artikeln und
   `refreshReceiptMeta` entscheidet das Datum. **Teile verbinden** (`joinParts`): Danach sucht der
   Worker in beiden Richtungen und über alle Uploads passende Teile (`seamCandidates`, siehe „Teile
   eines langen Bons“) und setzt sichere an (`mergeReceipts`, Verbindung `auto`), solange es welche
   gibt; schwächere werden nur vorgeschlagen. **Erst danach** sucht `refreshDuplicatesAround` ein
   Original (Duplikate Stufe 2) – sonst gälte ein kurzer oberer Teil als Teilfoto des unteren. Alles
   in derselben Transaktion, in der das Foto auf `classifying` geht.
7. **Klassifizieren** (`classifyOpenItems`): für alle noch offenen **Artikel** des Fotos erst
   gemerkte Regeln, dann der Klassifizierer mit dem ganzen Bon als Zusammenhang (Händler,
   Händlerart, alle sichtbaren Zeilen); danach `relinkReceipt` (gleiche Kategorie davor und
   danach macht einen Rabatt eindeutig) und `done`. Solange ein Foto `classifying` ist, zeigt
   die Warteschlange „Wird eingeordnet …“, `/queue` meldet `busy` und die Prüfliste blendet
   seine Positionen aus. Ohne Rückfrage übernommen wird nur, was `decideCategory` als sicher
   meldet (siehe Modelle) – nie „Sonstiges“ und nie bei nur vermutetem Produktnamen
   (`name_source = guess`); sonst wird die Kategorie als Vorschlag gespeichert und die
   Position kommt in die Prüfliste. Scheitert die Klassifizierung, bleibt der Bon trotzdem
   gespeichert. Die Aufrufe (Sprachmodell und Decisions) speichert der Worker am Foto.
   **Gesundheit und Produktart** (je Artikel, nur wo noch nichts steht): erst eine gemerkte Regel
   (`healthFromRules`, Herkunft `rule`, auch über einen offenen Vorschlag), dann die Antwort des
   Sprachmodells aus demselben Aufruf (`healthFromModel`: sicher ab `HEALTH_MIN_CONFIDENCE` und nur bei nicht
   vermutetem Namen, sonst offen mit Vorschlag), sonst der jüngste andere Kauf mit demselben `rule_key`
   (`healthFromSameText`; nur ein Ergebnis des Modells, sicher oder offen wie dort, bei vermutetem Namen
   immer offen). So bekommen per Regel eingeordnete Positionen beides ohne Modellaufruf. Decisions liefert
   keins von beiden.

8. **Zeilen suchen** (`locatePhoto`, PLAN.md Abschnitt 21), nur für die Markierung beim Prüfen und nur, wenn auf dem
   Foto eine Frage offen ist (`hasQuestion`: Kategorie, Gesundheit oder Rabatt; nicht bei doppelten oder ausgeschlossenen
   Bons). Das Foto ist dann schon `done`; `locate_status` merkt sich, was noch aussteht (`queued`), gefunden (`done`)
   oder gescheitert ist (`error`, auch bei unplausibler Antwort – nie von selbst wiederholt). Ein eigener Modellaufruf
   bekommt das Foto und die Zeilen der gültigen Lesung; nach `checkPositions` steht in `line_positions` je Zeile
   `[x1, y1, x2, y2]` (0–999) oder `null`. Gespeichert wird nur, wenn die Lesung noch dieselbe ist. Neu lesen löscht
   beides. Die Suche läuft auch nach einem Neustart weiter, aber nie für Fotos, die vor Schritt 12 fertig waren.

Schlägt das Lesen fehl, bekommt das Foto den Status `error` mit einem anzeigbaren Text und
kann in der Warteschlange erneut versucht oder gelöscht werden. Scheitert nur die Suche nach den Zeilen, bleibt
das Foto `done` und der Ausschnitt geschätzt.

### Gleichzeitig lesen (`AI_PARALLEL`)

`AI_PARALLEL` in der `.env`: ganze Zahl von 1 bis 8, nicht gesetzt = 3; ein ungültiger Wert gilt als 3,
mit Hinweis im Log (`parallelSetting` in `config.ts`). Die Startzeile im Log nennt den Wert.

- **Durchgänge:** Bis zu N Durchgänge (`runLoop` in `worker.ts`) holen sich je ein Foto (`takeNext`) und
  bearbeiten es ganz: lesen, bei Bedarf nachlesen, zuordnen, einordnen; danach das nächste. `takeNext` ist
  synchron und setzt `processing` (bzw. merkt ein Foto in `classifying` in `taken`), bevor ein anderer
  Durchgang wählt – kein Foto wird doppelt geholt. Ein neuer Upload ruft `wakeWorker`: Freie Plätze werden
  sofort besetzt, sonst holen die laufenden Durchgänge seine Fotos, sobald sie frei sind.
- **Reihenfolge (`turn`):** Jedes geholte Foto bekommt `turn`, ein Promise, das sich erfüllt, wenn das davor
  geholte Foto zugeordnet oder gescheitert ist. Erst dann bewertet es seine Lesung fürs Nachlesen (`judge`
  darf in `readReceipt` warten), ordnet zu, setzt Teile zusammen und prüft Duplikate – in einer synchronen
  Transaktion ohne `await` dazwischen. Seinen eigenen Platz gibt es erst danach frei (auch beim Scheitern
  erst, wenn der Vorgänger fertig ist). So entsteht dasselbe Ergebnis wie nacheinander, auch wenn ein
  späteres Foto zuerst gelesen ist. Allein auf `joinParts` (beide Richtungen) zu vertrauen genügt nicht:
  „Fortsetzung“ ohne gemeinsame Zeile hängt nur über `prev_photo_id` an, und ob nachgelesen wird, hängt vom
  schon zugeordneten Teil darüber ab. Ohne die Reihenfolge blieben im Test solche Fotos dauerhaft zwei Bons,
  und ein Foto des nachgespielten Uploads wurde unnötig nachgelesen (die 18 Bons stimmten trotzdem).
  Von der **Upload-Reihenfolge** der Teile darf die Entscheidung abhängen: Ob eine Randzeile auf ihr
  Nachbarfoto wartet, hängt davon ab, ob es später im Upload noch kommt (PLAN.md Abschnitt 22).
- **Was gleichzeitig läuft:** die Modellaufrufe – erste Lesung, Nachlesen (sobald das Foto dran ist) und
  Einordnen. Ein Foto, das auf seinen Vorgänger wartet, behält seinen Platz; braucht ein Foto lange (etwa
  Nachlesen), warten die nach ihm gelesenen mit dem Zuordnen. Das gilt auch für das Nachholen (PLAN.md Abschnitt 22):
  Das letzte Foto eines Uploads gibt seinen Platz erst frei, wenn es nachgeholt hat. Ein gescheitertes Foto wartet
  dafür auf seinen Platz, bevor sein Durchgang das nächste holt.
- **Zeilen suchen:** `takeNext` holt ein Foto dafür erst (`nextToLocate`), wenn keins mehr in `queued` oder
  `classifying` auf einen Durchgang wartet. Es belegt dann einen Platz wie jedes andere; `AI_PARALLEL` begrenzt also
  auch diese Aufrufe. Kurz vor dem Aufruf wird neu geprüft, ob die Frage noch offen ist.
- **Einordnen nebenher:** Während ein Foto eingeordnet wird, kann ein anderes Foto seinen Bon ansetzen (es
  bleibt der ältere Bon); `classifyOpenItems` verknüpft Rabatte deshalb im Bon, zu dem das Foto danach gehört.
  Zuordnung, Zusammensetzen, Summen und Duplikate sind dieselben wie nacheinander (Tests mit N = 1, 3 und 8
  und vertauschter Lesedauer, `worker.test.ts`). Was vom Einordnen anderer Fotos abhängt, kann sich leicht
  unterscheiden: die Gesundheit vom jüngsten Kauf mit gleichem Text (`healthFromSameText`, nur wenn das
  Modell keine liefert) und die Liste bekannter Produktarten im Prompt.
- **Zu viele Anfragen und andere vorübergehende Fehler:** Das AI SDK wiederholt selbst (`maxRetries`, siehe
  `node_modules/ai/docs/03-ai-sdk-core/25-settings.mdx`) bei HTTP 408, 409, 429, 5xx und Netzfehlern
  (auch Zeitüberschreitung beim Verbinden), mit Pausen von 2, 4 und 8 s; nennt der Anbieter eine
  Wartezeit (`retry-after-ms`, `retry-after`) unter 60 s, gilt diese. Die App setzt nur die Zahl:
  `MODEL_RETRIES` = 3 in `ai.ts` (Standard des SDK 2), also bis zu 4 Versuche je Aufruf – für Lesen,
  Nachlesen, Sprachmodell, Decisions und Nachtragen. Jeder solche Fehler steht im Log („Modellaufruf: HTTP
  429 (zu viele Anfragen), Wartezeit laut Anbieter …“, `loggingFetch`). Danach scheitert der Aufruf: Beim
  Lesen geht das Foto auf `error` mit z. B. „Fehler beim Lesen: Zu viele Anfragen oder Guthaben
  aufgebraucht (4 Versuche)“ (`readFailureText`; meldet OpenAI `insufficient_quota`: „Guthaben beim Anbieter
  aufgebraucht“), beim Einordnen bleiben die Positionen offen. Eine eigene Zeitgrenze je Aufruf gibt es
  nicht; Bun bricht eine Verbindung ab, über die 5 Minuten nichts kommt (zählt als Fehler, ohne
  Wiederholung). Kosten wie bisher je Aufruf (`recordCalls`): Abgelehnte Versuche liefern keine Tokens;
  erfasst wird der Aufruf mit den Tokens des gelungenen Versuchs bzw. als gescheitert.
- **Oberfläche:** `QueueResponse.photosActive` (Fotos in `processing` oder `classifying`) und `parallel`.
  Die Warteschlange schreibt in den Fortschritt „3 gleichzeitig“, sobald mehr als ein Foto in Arbeit ist;
  jedes Foto in `processing` zeigt „Wird gelesen …“ mit drehendem Bogen.
- **Gemessen** (Mock, `langsam`: 4 s Lesen und 4 s Einordnen je Foto, 20 Fotos in einem Upload): 160,7 s
  mit 1, 56,3 s mit 3, 24,1 s mit 8 gleichzeitig.

## Teile eines langen Bons (PLAN.md Abschnitt 19)

Ein langer Bon steht auf mehreren Fotos, die sich an der Schnittkante überlappen. Ein **Teil** ist ein
Bon, dem oben der Kopf fehlt (erstes Foto ohne `hasHeader`) oder unten die Summe
(`printed_total_cents` leer); `ReceiptSummary.missingPart` sagt `top`, `bottom` oder `both`.

- **Nahtstelle** (`evaluateSeam`): oben ein Teil ohne Summe, unten einer ohne Kopf (unten nicht
  „Neuer Bon“), Händler widerspricht nicht (fehlender Name ist kein Widerspruch), Paar nicht
  abgelehnt; dann `findSeam` über das letzte Foto oben und das erste unten (sichtbare Zeilen).
  **Sicher** sind mindestens zwei gleiche Artikelzeilen in Folge (ab 8 Zeilen auch mit einzelnen
  Lesefehlern); **schwach** sind eine einzige gleiche Zeile oder eine kurze Überlappung (2–7 Zeilen)
  mit einem anders gelesenen Preis – schwach braucht zusätzlich gleichen Händler, gleichen Upload oder
  Aufnahmezeit höchstens 15 Minuten auseinander.
- **Nach jedem gelesenen Foto** (`joinParts` im Worker) wird mit allen Bons ohne Duplikat verglichen,
  in beiden Richtungen. Sichere Treffer werden der Reihe nach angesetzt (der mit den meisten gleichen
  Zeilen zuerst, bei Gleichstand gleicher Upload, nähere Aufnahmezeit), dann wird erneut gesucht
  (Mittelteile). Es bleibt jeweils der ältere Bon. Schwache Treffer werden `suggested`.
- **Vorschläge** erscheinen in „Prüfen“ (`ReviewResponse.joins`, zählen in `openCount`) und in der
  Warteschlange (`QueueResponse.joins`). `POST /links/:id/confirm` setzt richtig herum zusammen
  (`confirmed`, es bleibt der ältere Bon), `/reject` lehnt ab (`rejected`, nie wieder), `/reopen` macht
  beides rückgängig (ein bestätigter Bon wird dazu an der Nahtstelle getrennt). Ein Vorschlag gilt nur,
  solange das obere Foto das letzte seines Bons und das untere das erste eines anderen ist
  (`linkIsCurrent`); veraltete löscht `pruneSuggestions` nach jedem Zusammensetzen und Trennen.
- **Trennen** (`splitReceipt`) merkt die Nahtstelle als `rejected`: Die App verbindet das Paar nie
  wieder von selbst und schlägt es nicht wieder vor. Zusammenführen von Hand überschreibt das.
- **Zusammenführen von Hand** (`mergeReceipts(source, target)`, es bleibt `target`): Welcher Teil oben
  ist, entscheidet `mergeDirection` – gibt es nur in einer Richtung eine sichere Überlappung, diese;
  sonst der Teil mit Kopf oben, sonst der mit Summe unten; sonst eine Richtung mit wenigstens einer
  gleichen Zeile; sonst wie früher `source` unten. `GET /receipts/:id/merge-preview` zeigt das vorher
  (mit `upper=` vorgegeben), `GET /receipts/:id/merge-candidates` listet die Kandidaten, passende zuerst.
- **Im Bon** liefert `ReceiptDetail.composition` die Fotos von oben nach unten, je Nahtstelle die
  Zeilenpaare, Herkunft (`auto`, `user`, `user_no_overlap`) und die Summen mit und ohne die doppelten
  Zeilen (`sumCheck`, auch die Ausgaben ohne Pfand). Jedes `Photo` trägt Kopf, Summe, Aufnahmezeit,
  Upload und Zeilenzahl.
- **Bestand** (Migration Schritt 11): vorhandene Nahtstellen werden festgehalten (`auto`, wenn das
  untere Foto im Upload direkt folgte, sonst `confirmed`), offene Teile nur vorgeschlagen – nichts wird
  ohne Zutun zusammengeführt. Dazu wird das Pfand auf einen Kasten korrigiert, das bis dahin als
  Rückgabe galt (`normalizeKind`: Liest das Modell eine positive Zeile als Pfand, bleibt sie Pfand, auch
  mit „Leergut“ im Text).

## Wann ein Bon „in Ordnung“ ist

`receiptStatus` in `server/logic.ts` liefert eine Liste von Gründen (`reasons`), in dieser
Reihenfolge: `pending` (Fotos werden noch eingeordnet; allein kein Grund für „check“),
`duplicate`, `foreign_currency`, `no_items`, `no_total`, `sum_mismatch`, `date_missing`,
`date_uncertain`, `date_implausible`. `status` ist `check`, sobald es einen Grund außer `pending`
gibt; `statusReason` nennt den wichtigsten als deutschen Satz.

Die Summe gilt als richtig gelesen, wenn die sichtbaren Zeilen (Artikel, Rabatte, Pfand, Leergut)
auf den Cent die gedruckte Summe ergeben – auch wenn einzelne Zeilen als unsicher markiert sind,
denn ein falsch gelesener Preis würde die Summe brechen. Gerechnet wird in der Belegwährung.

**Antworten auf „Summe weicht ab“** (PLAN.md Abschnitt 29, Sheet „Summe“ am Bon): „Die Zeilen stimmen so“ setzt die
Summe der Zeilen als Summe laut Bon (`PATCH` mit `printedTotalCents`). „Rabatte sind schon abgezogen“ gibt es nur,
wenn die Summe genau um die Rabatte abweicht und jeder Rabatt zu einem Artikel gehört (`discountsAlreadyDeducted` in
`logic.ts`, als `ReceiptDetail.discountsIncluded`): `POST /receipts/:id/discounts-included` erhöht den Preis jedes
Artikels um seinen Rabatt (`applyDiscountsIncluded` in `store.ts`), nur bei Bons in Euro. Von selbst korrigiert die
App nie.

**„Teil fehlt?“** (`missingPartOf` in `logic.ts`): kein Kopf auf dem ersten Foto (`top`), keine gedruckte Summe
(`bottom`) oder beides (`both`). Ergeben die Zeilen genau die gedruckte Summe, wird oben nicht gefragt – jede
fehlende Zeile würde die Summe brechen. Am Zusammensetzen ändert das nichts (`openReceiptIds` in `parts.ts`).

Ein Eintrag von Hand (`origin = manual`) hat keine gedruckte Summe: `no_total` und `sum_mismatch` gibt es für
ihn nicht, ohne Position bleibt `no_items`.

Status und Gründe werden bei jeder Abfrage berechnet und nicht gespeichert.

## Datum (PLAN.md Abschnitt 4)

Das Modell merkt nicht, wenn eine Ziffer abgeschnitten ist; deshalb entscheidet der Server
(`resolveReceiptDate` in `logic.ts`, gespeichert von `refreshReceiptDate` in `checks.ts`):

1. **Aufnahmetag** des ersten Fotos (`captureDay`): EXIF `DateTimeOriginal` (Kalendertag der
   Kamera), sonst `File.lastModified` aus dem Browser, sonst der Upload-Tag – beides in der
   Zeitzone des Betriebs (`TZ`, Standard `Europe/Berlin`; `created_at` ist UTC). Werte nach dem
   Upload-Tag + 1 oder vor 2000 werden übergangen.
2. **Lesarten** aus dem gedruckten Text (`dateReadings`): `?` steht für jede Ziffer; ein
   einstelliger Tag bei zweistelligem Monat („6.11.2026“) kann abgeschnitten sein und ergibt
   zusätzlich den 16., 26. (und 3x., wenn es den Tag gibt); zweistellige Jahre sind 20xx. Ohne
   Text gilt die Lesart des Modells.
3. **Filter:** nicht nach dem Aufnahmetag + 1 Tag, nicht mehr als 400 Tage davor. Eine Lesart:
   sicher (außer das Modell meldet selbst `uncertain`). Mehrere: `uncertain`, gezählt auf der
   Lesart des Modells, sonst der jüngsten bis zum Aufnahmetag. Keine: `implausible`, gezählt am
   Aufnahmetag. Kein Datum: `missing`, gezählt am Aufnahmetag (`date_source` =
   `photo`/`file`/`upload`, in der Oberfläche „geschätzt“).

Setzt der Nutzer ein Datum (auch „Stimmt so“ = dasselbe Datum), gilt `date_source = user`;
`refreshReceiptMeta` (Neulesen, Trennen, Zusammenführen) lässt es dann stehen. `PATCH` mit
`date: null` gibt die Entscheidung an die App zurück.

## Doppelte Bons (PLAN.md Abschnitt 5)

- **Stufe 1, beim Upload:** gleicher SHA-256 der Originaldatei → übersprungen (siehe oben).
- **Stufe 2, nach dem Lesen:** `duplicateMatch` in `logic.ts` vergleicht zwei Bons; `findDuplicate`
  in `checks.ts` sucht ohne Zeitfenster unter allen Bons, die selbst kein Duplikat sind und vor dem
  Bon stehen (`ranksBefore`: Bons mit gelesener Summe vor Teilfotos ohne Summe, sonst der ältere).
  Der Vorfilter `duplicateExcluded` spart das Laden der Zeilen, wenn die Kopfangaben schon
  widersprechen.
  - Widerspruch (schlägt alles): zwei verschiedene Summen, die jeweils zu ihren Zeilen passen; zwei
    verschiedene sichere Daten; Uhrzeiten mehr als 2 min und in mehr als einer Ziffer auseinander;
    verschiedene TSE-Nummern. Eine Summe, die nicht zu ihren Zeilen passt, gilt als möglicherweise
    verlesen (dann zählt auch die Summe der Zeilen); eine fehlende Summe heißt Teilfoto.
  - Sicher doppelt: gleiche TSE-Nummer; gleiche Bon-Nummer (auch als Anfang der anderen, ab 6
    Zeichen) und passender Betrag; gleicher Betrag, Tag und Minute bei gleichem Händler oder gleichen
    Zeilen, außer bei zwei verschiedenen Bon-Nummern; gleicher Betrag und ≥ 90 % der Zeilen des
    kleineren Bons in Reihenfolge (ab 8 Zeilen, nicht bei einer Uhrzeit mit einer anderen Ziffer).
    Nummern unter 4 Zeichen zählen nicht als gleich.
  - Möglicherweise doppelt, nie bei zwei verschiedenen Bon-Nummern: gleicher Betrag bei gleichem
    Händler oder mindestens der Hälfte gleicher Zeilen; Teilfoto ohne Summe mit ≥ 90 % seiner
    Zeilen im anderen Bon (ab 6 Zeilen, ab 3 bei gleichem Händler); gleiche Bon-Nummer beim gleichen
    Händler. Summen und Zeilen werden in der Belegwährung verglichen.
- **Kette:** Ein Duplikat ist nie selbst Original. Wird ein Bon zum Duplikat, suchen die Bons, die
  auf ihn zeigten, ein neues Original (`refreshDuplicate`). Bleibt ein Bon mit Summe Original,
  prüft er die Teilfotos ohne Summe, die noch mitzählen (`adoptPartials`) – so wird ein früher
  hochgeladenes Teilfoto zum Duplikat des später hochgeladenen ganzen Bons. Löschen
  (`deleteReceiptRow`) und Zusammenführen lassen die Duplikate des entfernten Bons neu suchen.
- Ein Treffer setzt `duplicate_of` und zählt nicht mit, bis der Nutzer entscheidet: „Doppelt –
  diesen Bon löschen“ (`DELETE /receipts/:id`) oder „Kein Duplikat – mitzählen“ (`PATCH` mit
  `notDuplicate`). Gelöscht wird nie automatisch. Geprüft wird nach jedem Anhängen, Trennen und
  Zusammenführen, nach Änderungen an Händler, Datum oder Summe und nach dem Löschen eines Bons.
  `DuplicateInfo` liefert das erste Foto beider Bons (`ownPhotoUrl`, `photoUrl`) für den Vergleich.
- **Einträge von Hand** (`origin = manual`, PLAN.md Abschnitt 27) sind nie das Original: Zwei Einträge von Hand
  werden nie verglichen, und neben einem fotografierten Bon gilt der Bon – auch ein später hochgeladener und auch
  einer ohne gelesene Summe (`findDuplicate` lässt Einträge von Hand als Original aus, `adoptPartials` prüft sie wie
  Teilfotos). `checks.ts` fragt `origin` nur ab, wenn es die Spalte schon gibt: Die Schritte 5, 8 und 11 rufen die
  Datei vor Schritt 16 auf.

## Fremdwährung (PLAN.md Abschnitt 6)

Beträge werden in der Belegwährung gespeichert (dann stimmt die Summenprüfung). Steht
`currency` nicht auf `EUR`, zählt der Bon nicht mit und steht auf „Nachsehen“ („Beträge in CZK –
bitte den abgebuchten Euro-Betrag eintragen“). Mit dem Euro-Betrag (`PATCH` mit `euroCents`)
rechnet `convertToEuro` alle sichtbaren Zeilen anteilig um – Artikel, Rabatte, Pfand und Leergut
mit demselben Kurs, centgenau nach der Methode der größten Reste; Basis ist die gedruckte Summe.
Die Originalwerte bleiben in `price_original_cents` und `printed_total_original_cents`.
`euroCents: null` nimmt die Umrechnung zurück; Anhängen, Trennen und Zusammenführen nehmen sie
ebenfalls zurück (der Betrag galt für den alten Bon). Es gibt keinen Kursdienst.

## Modelle

`server/ai.ts` ist die einzige Stelle mit Modellzugriff. Zwei Aufgaben:

- **Lesen**: `generateText` mit `Output.object` und einem Bild (`extractReceipt`, ein Aufruf;
  `readReceipt` mit Nachlesen). Mit OpenAI: Standard `gpt-6.1-terra` mit `reasoning: 'low'`
  (`AI_VISION_MODEL`, `AI_VISION_REASONING`), Nachlesen mit `gpt-6.2-astra` im Standard des
  Modells (`AI_REREAD_MODEL`, leer = aus). `store: false`, damit OpenAI die Antworten nicht
  aufbewahrt. Ab GPT-5.6 schreibt OpenAI jede Anfrage in den Prompt-Cache (+25 % auf die
  Eingabe); `promptCacheOptions: { mode: 'explicit' }` ohne Breakpoint schaltet das ab
  (gemessen: 0 geschriebene Cache-Tokens bei terra und astra). Prompt und Schema v3 stehen in
  `server/ai.ts`; jede Änderung wird mit `scripts/eval-extraction.ts` gemessen. Das Bild ist immer die
  Modellfassung (`imagePart`, nie das Original); mit OpenAI und Modellen ab GPT-5.6 mit `imageDetail: 'original'`,
  damit ein geänderter Standard es nie still verkleinert – gemessen lesen terra und astra ohne Angabe ohnehin jedes
  Pixel (PLAN.md Abschnitt 24). Gilt auch fürs Zeilen suchen (`locateLines`).
- **Klassifizieren** (`classifyItems`, je Bon ein Aufruf mit allen Zeilen als Zusammenhang):
  - `CLASSIFIER=both` (Standard): Sprachmodell (`AI_CLASSIFY_MODEL`, Standard `gpt-6-luna`)
    und OpenAI Decisions API (`DECISION_MODEL`, `experimental_decide`, Kategorien beim Namen)
    laufen parallel. Automatisch zugeordnet wird, wenn Decisions mindestens
    `CLASSIFY_MIN_CONFIDENCE` (0,7) liefert oder beide dieselbe Kategorie nennen und das
    Sprachmodell mindestens 0,7 angibt. Sonst ist der Vorschlag die Kategorie des
    Sprachmodells. Scheitert einer der beiden Aufrufe, gilt nur die Regel für den anderen.
  - `CLASSIFIER=llm`: nur das Sprachmodell, ab 0,7 automatisch. `CLASSIFIER=decisions`: nur
    Decisions. Mit `openai-compatible` (lokale Modelle) gilt immer `llm`.
  - Prompt: Kategorien nach Bereich, Händler und Händlerart, alle Zeilen des Bons, „das Produkt
    zählt, nicht der Laden“, immer eine beste Kategorie mit ehrlicher Sicherheit. „Sonstiges“
    darf das Modell nur vorschlagen (`decideCategory` in `logic.ts`).
  - Im selben Aufruf des Sprachmodells, hinter Kategorie und Sicherheit: `health` („bevorzugt“, „nicht
    bevorzugt“, „ignorieren“ nach den Regeln aus PLAN.md Abschnitt 15), `healthConfidence` (ehrliche
    Sicherheit; Grenzfälle wie Fruchtjoghurt oder Gebäck, das süß sein kann, unter 0,7) und `productType`;
    dazu stehen die 50 häufigsten schon verwendeten Produktarten im Prompt (`knownProductTypes`), damit
    gleiche Produkte gleich heißen. Ob die Gesundheit gilt, entscheidet `decideHealth` beim Speichern
    (Schwelle `HEALTH_MIN_CONFIDENCE`, Standard 0,7, gemessen in PLAN.md Abschnitt 15).
  - **Nachtragen** (`rateItems`, `server/health-fill.ts`): ein Aufruf des Sprachmodells je Bon nur für
    Gesundheit und Produktart, mit den Kategorien als Zusammenhang; nie Kategorien, nie über Regel oder
    Nutzer. Unsicheres bleibt wie beim Einordnen offen mit Vorschlag (`HealthFillReceipt.uncertain`).
    Läuft als **Auftrag im Hintergrund**: `POST /health/fill` legt alle Bons aus `missingHealth` in eine
    Warteschlange (neueste zuerst) und antwortet sofort mit dem Zustand (`HealthFillStatus`); läuft schon
    einer, kommt dieser zurück, ohne Fehlendes 400. Höchstens drei Bons zugleich beim Modell; welche
    Artikel eines Bons fehlen, wird erst kurz vor seinem Aufruf neu bestimmt (`missingHealth(db, receiptId)`).
    `GET /health/fill` liefert je Bon Händler, Datum, Zustand (`waiting`, `running`, `done`, `failed`),
    eingestufte und offene Artikel, Kosten (`costMicroUsd`, null = Preis unbekannt) und bei Fehler eine
    kurze deutsche Meldung (`modelErrorText` in `ai.ts`, nach HTTP-Status), dazu Fortschritt, Kosten bisher,
    Start und Ende. Ein Fehler bleibt beim Bon; der nächste Start fragt nur, was noch fehlt. Der Zustand liegt
    nur im Speicher: Nach einem Neustart ist er weg (dann gilt wieder, was fehlt), nach dem Ende bleibt er
    30 Minuten abrufbar (`FILL_KEEP_MS`). `GET /queue` meldet den Fortschritt als `healthFill` mit.
  - Wie beim Lesen `store: false` und für GPT-5.6 und neuer `promptCacheOptions: { mode:
    'explicit' }` (kein Cache-Schreiben). Die Decisions API kennt diese Option nicht; das SDK
    reicht dort nur `promptCacheKey` und `safetyIdentifier` durch. Schreibt sie in den Cache,
    steht das in `ai_usage.cache_write_tokens`.

- **Zeilen auf dem Foto suchen** (`locateLines`, PLAN.md Abschnitt 21): `AI_LOCATE_MODEL`, mit OpenAI Standard
  `gpt-6.1-terra` mit `reasoning: 'low'` (so gemessen: rund 0,8 US-ct je Foto), leer = aus. Bekommt Foto, Bon-Text und
  Preis jeder Zeile und antwortet mit `[Nummer, x1, y1, x2, y2]` je Zeile. **Kein anderes Modell ohne Messung:**
  gpt-6-luna verrutscht um ganze Zeilen, und das erkennt `checkPositions` nicht. Nicht Teil der Leseanfrage, weil
  das Lesen damit auf dem langen Testbon nicht sicher gleich gut blieb. `store: false` und
  `promptCacheOptions` wie beim Lesen.

Anbieter über `AI_PROVIDER`: `openai`, `openai-compatible` (z. B. Ollama über `AI_BASE_URL`)
oder `mock`. Für `openai-compatible` gibt es keinen Standard für `AI_VISION_MODEL`, und
Nachlesen und Zeilensuche sind aus, solange `AI_REREAD_MODEL` bzw. `AI_LOCATE_MODEL` nicht gesetzt ist.

`readReceipt`, `extractReceipt` und `classifyItems` bekommen Modell und Optionen als Parameter (Standard: aus
der `.env`). So ruft das Bewertungswerkzeug (`scripts/eval-*.ts`, docs/BEWERTUNG.md) genau
dieselben Funktionen mit anderen Modellen auf.

## API-Kosten

Jeder echte Modellaufruf der App wird mit seinen Tokens in `ai_usage` gespeichert
(`server/usage.ts`); die Kosten rechnet `costMicroUsd` (`server/pricing.ts`) beim Speichern aus –
so bleibt der Betrag gleich, auch wenn sich die Preisliste später ändert. Ganze Millionstel US-$
(13 100 = 0,0131 $), nie Fließkomma-Dollar. Unbekanntes Modell oder keine Tokens gemeldet:
`NULL`, in der Oberfläche „Preis unbekannt“ – nie geschätzt.

- **Wo erfasst wird:** nur im Ablauf der App – `processPhoto` und `classifyOpenItems` in
  `worker.ts` (Lesen, Nachlesen, Neu lesen aus der Warteschlange, Einordnen), `locatePhoto` (Zeilen suchen) und
  `/review/recheck-other` in `api.ts` („Sonstiges neu prüfen“) und das Nachtragen in `health-fill.ts`
  (Gesundheit nachtragen); beide hängen am Bon. `extractReceipt`, `readReceipt` und
  `classifyItems` melden ihre Aufrufe nur (`Reading.usage`, Parameter `calls` mit `ModelCall`); sie
  schreiben nichts. Die Bewertungsskripte rufen diese Funktionen direkt auf und laden weder
  `db.ts` noch `usage.ts` – ihre Läufe landen nie in der App-Datenbank.
- **Mock:** `recordCalls` schreibt bei `AI_PROVIDER=mock` nichts.
- **Gescheiterte Aufrufe** werden mit `failed = 1` gespeichert: mit Tokens, wenn das Modell
  trotzdem geantwortet hat (`NoObjectGeneratedError`), sonst mit unbekannten Kosten.
- **Decisions API:** `experimental_decide` liefert in `usage` nur Eingabe- und Ausgabe-Tokens; die
  volle Angabe der API (Cache gelesen/geschrieben, Denk-Tokens) steht in
  `providerMetadata.openai.usage` (`decisionUsage` in `ai.ts`). Gerechnet wird mit den Sätzen des
  Modells (`gpt-6-luna`); einen eigenen Decisions-Tarif kennt die Preisliste nicht.
- **Zuordnung zum Bon** (zur Abfragezeit): Eine Zeile hängt an einem Foto (Lesen, Nachlesen,
  Einordnen nach dem Lesen – eingeordnet wird je Foto –, Zeilen suchen) oder, ohne Foto, am Bon („Sonstiges neu
  prüfen“ fragt je Bon über alle Fotos). Foto-Zeilen gehören zum Bon des Fotos und folgen ihm beim
  Anhängen, Trennen und Zusammenführen. Bon-Zeilen zieht `mergeReceipts` mit
  (`moveReceiptCosts`); **beim Trennen bleiben sie am ursprünglichen Bon**, weil sie nicht
  einem Foto gehören.
- **Löschen:** Die Zeilen bleiben (Fremdschlüssel `SET NULL`) und zählen weiter in der
  Gesamtsumme, nur keinem Bon mehr. Ebenso Fotos ohne Bon (kein Bon erkannt).
- **Bon-Detail** (`GET /receipts/:id/api-cost`): Summe, Lesen, Nachlesen, Einordnen, Zeilen suchen und alle
  Aufrufe mit Tokens. `unrecordedPhotos` zählt Fotos, die ein Modell vor der Kostenerfassung
  gelesen hat (`read_model` gesetzt oder alt, nicht `mock…`, ohne Lese-Zeile) – dann „Kosten nicht
  erfasst (vor der Kostenerfassung gelesen)“ statt 0.
- **Auswertung** (`GET /api-cost?from&to`): Zeitraum nach dem Tag des Aufrufs in `TZ` (dann ist
  das Geld ausgegeben), Summe seit Beginn der Erfassung (`since`) und Ø pro Bon: Kosten im
  Zeitraum, die einem Bon zugeordnet sind, geteilt durch die Zahl dieser Bons. Geht in keine
  Ausgabensumme ein.

## Anmeldung

Abgeschaltet, solange `AUTH_USERS` leer ist. Sonst schützt `requireLogin` alle Endpunkte
außer `/api/me`, `/api/login`, `/api/logout`.

- Konten: `name:hash` in `AUTH_USERS`, Hash mit scrypt und eigenem Salt.
- Sitzung: zufälliges Token im Cookie (`HttpOnly`, `SameSite=Lax`, `Secure` bei HTTPS),
  30 Tage gültig, serverseitig in `sessions`.
- Fünf Fehlversuche sperren einen Kontonamen für 15 Minuten (nur im Arbeitsspeicher).
- Schreibende Anfragen mit fremdem `Origin` werden abgelehnt.
- Es gibt keine Trennung der Daten nach Konto.

## Web-App

React 19 mit React Router, ohne Zustandsbibliothek. Jede Seite lädt ihre Daten selbst über
`useLoad`. Nach einer Änderung im Bon-Detail wird der ganze Bon neu geladen, damit Summen
und Status stimmen. Meldet die API 401, zeigt die App wieder die Anmeldung.

**Navigation** (PLAN.md Abschnitt 25, `web/src/nav.tsx`, gezeichnet vom Layout in `main.tsx`): Auf jeder Seite ein
klebender Kopf – links der Menüknopf, in der Mitte der Zeitraum (Übersicht, Positionen, Bons, Gesundheit), der Name
der Seite (Hochladen, Prüfen, Warteschlange, Prognosen, Einstellungen) oder bei Bon und Position der Weg zurück mit
den Knöpfen der Seite (`PageHeader`), rechts die Kamera. Bis 1023 px öffnet der Menüknopf ein Panel von links mit allen
Seiten, ab 1024 px steht stattdessen die Seitenleiste (ein- und ausklappbar). Der Menüknopf zeigt die Zahl offener
Fragen (`GET /review`, beim Seitenwechsel, alle 30 s und sobald ein Foto fertig gelesen ist) und einen drehenden Bogen, solange Fotos gelesen werden (`GET
/queue`, beim Seitenwechsel, beim Öffnen des Menüs und alle 30 s, solange gelesen wird alle 5 s); ist das Lesen fertig,
lädt das Layout die offenen Fragen und die Monate neu. Im Hintergrund (Tab nicht sichtbar) ruhen beide Abfragen,
überholte Antworten zählen nicht. Panels sind native `<dialog>`; ein offenes Panel legt einen eigenen Verlaufseintrag
(`hbPanel`) an, damit Zurück es schließt; landet man nach dem Schließen per Vorwärts wieder darauf, geht ein Hörer
vor dem Router sofort einen Schritt zurück. Anmeldung, Druck (`/druck`) und Musterseite (`/bausteine`)
haben keine Navigation der App. Aufbau und Gestaltung: docs/DESIGN.md „Seitenaufbau“.

**Einstellungen** (`/einstellungen`, `web/src/pages/Einstellungen.tsx`, ohne eigenen Endpunkt): Darstellung
System | Hell | Dunkel (gilt sofort, `localStorage` `hb-theme` über `web/src/theme.ts`) und, nur mit Anmeldung,
„Angemeldet als …“ mit „Abmelden“ (`POST /api/logout`). Erreichbar ganz unten im Menü bzw. in der Seitenleiste.
Einen Seitenfuß gibt es nicht mehr; die Anmeldeseite behält ihren eigenen Umschalter der Darstellung.

**Zeitraum in der Adresse:** Übersicht, Positionen, Bons und Gesundheit lesen `?von&bis` aus der Adresse
(`usePeriod()`, `web/src/period.ts`; Rechnen und Namen in `shared/period.ts`). Fehlt er, gilt der zuletzt gesehene
(`sessionStorage`, also nur für diesen Tab) oder der laufende Monat; das Layout hängt ihn an die Links von Menü und
Seitenleiste. Geändert wird er nur im Kopf (‹ › und das Zeitraum-Panel mit „Dieser Monat“, „Letzte 12 Monate“,
„Dieses Jahr“, „Alles“, Monaten und eigenem Zeitraum); Ändern ersetzt den Verlaufseintrag, damit „Zurück“ die vorige
Seite öffnet, und lässt die übrigen Parameter (Filter der Positionen, Suche der Bons) stehen. Welche Schnellwahl
gilt, erkennt die App an den Daten; für „Alles“ und die Grenzen von ‹ › kennt sie den ersten Monat mit Bons aus
`GET /months` (nur plausible Monate: ab 2000 bis ein Jahr nach dem laufenden, `plausibleMonth`). Die Bon-Liste
folgt demselben Zeitraum (alte Links `/bons?monat=JJJJ-MM` werden umgeschrieben; Links auf alle Bons heißen
`/bons?zeitraum=alles` (`ALL_RECEIPTS`) und werden zu „Alles“). Ihre Signal-Aktion zählt Bons, die dich brauchen, aus
allen Monaten und führt zu „Alles“ mit dem Filter „Braucht dich“.

- **Bon-Detail:** Rabatt-, Pfand- und Leergutzeilen stehen eingerückt unter ihrem Artikel
  („Rabatt auf …“, Kategorie „wie Artikel: …“), am Artikel „9,98 € − 2,00 € Rabatt = 7,98 €
  bezahlt“. Die Zuordnung lässt sich ändern (`PATCH /items/:id` mit `link`). Je Foto steht,
  mit welchem Modell gelesen bzw. nachgelesen wurde, und welche Preise die beiden Lesungen
  verschieden gelesen haben; an der Zeile „andere Lesung: …“.
- **Bon-Detail, Prüfungen:** Oben Hinweise mit Knöpfen (`ReceiptIssues`): Duplikat mit Link
  zum anderen Bon und beiden Fotos nebeneinander („Dieser Bon“ | „Anderer Bon“, oben angeschnitten,
  Tippen öffnet beide im Fotobetrachter), Fremdwährung mit Eingabe des Euro-Betrags, Datum („Auf dem Bon: 6.11.2026 –
  erste Ziffer evtl. abgeschnitten“, ein Knopf je Lesart, „Stimmt so“, „Anderes Datum“).
  „Weitere Angaben“: Datum mit Quelle, Datum wie gedruckt, Aufnahmetag, Uhrzeit, Bon- und
  TSE-Nummer, Währung mit Umrechnung, Duplikat. Solange nicht umgerechnet, stehen alle Beträge
  in der Belegwährung (`MoneyContext`).
- **Bon-Detail, API-Kosten** (`web/src/api-cost.tsx`): Kennzeichen „API 0,0132 $“ im Kopf und
  unten der Abschnitt „API-Kosten“ (Summe; Lesen, Nachlesen, Einordnen; aufklappbar „Tokens je
  Aufruf“ mit Modell, Zeit, Eingabe, Cache gelesen/geschrieben, Ausgabe mit Denk-Tokens, Kosten).
  US-$ mit vier Nachkommastellen (ab 1 $ zwei), je Aufruf fünf. Ohne Aufzeichnung: „Kosten nicht
  erfasst (vor der Kostenerfassung gelesen)“.
- **Prüfliste:** Zuerst „Bons nachsehen“ (Duplikat, Währung, Datum, mit denselben Hinweisen und
  einem Vorschaubild), dann Rabattfragen („Zu welchem Artikel gehört der Rabatt?“) und „Einsortieren“:
  eine Karte je Bon-Text (`rule_key`) mit allen Positionen, bei denen etwas offen ist – Kategorie
  (`category_id` `NULL`), Gesundheit (offen mit Vorschlag) oder beides. Je Karte Händlerart, die Zeilen
  davor und danach und je offenem Teil „Kategorie offen“ bzw. „Gesundheit offen“ (gestrichelt mit „?“,
  bei vermutetem Namen mit Grund) mit „Übernehmen: <Vorschlag>“ und der Auswahl (Kategorien wie bisher,
  Gesundheit mit den drei Knöpfen Bevorzugt / Nicht bevorzugt / Ignoriert). „Für diesen Bon-Text merken“
  ist je Karte vorausgewählt; „Sonstiges“ wird nur gemerkt, wenn es an der Karte angekreuzt ist,
  „Ausgeschlossen“ nie. `POST /review/assign` nimmt `categoryId` oder `health`. Filter „Alle | Kategorie |
  Gesundheit“ in der Adresse (`/pruefen?offen=kategorie|gesundheit`; beim Filter Gesundheit steht dieser
  Teil zuerst). Der Zähler in der Navigation (`openCount`) zählt jede Position einmal, dazu Rabattfragen
  und Bons. Darunter „Sonstiges neu prüfen (N)“.
- **Unsicher überall gleich** (`UnsureTag`, `SuggestButton` in `ui.tsx`, `HealthUnsureTag`,
  `HealthSuggestButton` in `health-ui.tsx`): gestrichelt mit „?“ und dem Vorschlag. Bon-Detail: an der Zeile
  neben der Auswahl „Vorschlag … Übernehmen“ (Kategorie und Gesundheit, ein Tipp, gemerkt wie die Auswahl
  dort); Zeilenfilter „Offen“ zählt beides. Bon-Liste: „N offen“ (`ReceiptSummary.openCount`).
  Positions-Detail: Kennzeichen im Kopf, Kasten „… offen – die KI war unsicher“ mit Knopf zum Übernehmen,
  „Vorschlag“ an der Auswahl. Positionen-Seite: in der Spalte „Kategorie“ darunter die Gesundheit
  (`.pos-tags`; am Handy nur, wenn offen), offene Kategorie mit Vorschlag statt „Unklassifiziert“.
- **Bon-Liste und Auswertung:** Kennzeichen „geschätzt“, „Datum?“ (gestrichelt), „doppelt?“ und
  „nicht in Euro“ (Umriss mit „!“); die Auswertung nennt Bons, die nicht mitzählen.
- **Ausgeschlossen** (PLAN.md Abschnitt 14): Im Bon-Detail an jeder Artikelzeile „Ausschließen“ /
  „Wieder einbeziehen“ (nicht, solange der ganze Bon ausgeschlossen ist), ausgeschlossene Zeilen
  ausgegraut, Rabatt- und Pfandzeilen darunter ebenso, Bon-Rabatte mit „davon x € auf
  Ausgeschlossenes“; Schalter „Ganzen Bon ausschließen“ mit Zustand und „Wieder einbeziehen“;
  Zeilenfilter „Ausgeschlossen“. Bon-Liste und Warteschlange: „ausgeschlossen“ bzw. der Betrag fürs
  Haushaltsbuch mit „x € ausgeschlossen“. Auswertung: Zeile „Ausgeschlossen: x € (n Positionen, m
  Bons)“ mit Link auf `/positionen?…&ausgeschlossen=1`. Prüfliste: „Ausschließen“ an Karten mit einer
  Position, „Einzeln ausschließen“ mit Liste bei mehreren. In jeder Kategorieauswahl steht
  „Ausgeschlossen“ in der Gruppe „Nicht im Haushaltsbuch“ (graue, schraffierte Fläche mit Zeichen).
- **Hochladen:** „N Fotos waren schon hochgeladen“ mit Link zum Bon (auf der Upload-Seite, wenn
  nichts Neues dabei war, sonst oben in der Warteschlange). Beim Hochladen statt der Auswahlknöpfe ein
  schwarzer Fortschrittsblock in zwei Schritten: „Fotos werden vorbereitet · bitte die Seite offen lassen“ mit
  „3 von 20 Fotos“, dann „Wird hochgeladen“ mit „4,1 von 34 MB“ (Balken nach gesendeten Bytes). Die Kacheln zeigen
  die Größe, die gesendet wird („1,7 MB“; seit PLAN.md Abschnitt 24 wird nur über 12 MP verkleinert, ein Vergleich
  „vorher → nachher“ sagte nichts mehr), nicht lesbare Fotos ein „!“ mit „Nicht lesbar“ (Foto blass) und darunter
  „1 Foto ließ sich nicht lesen“. Am Ende „34 MB übertragen“ in der Warteschlange (oder auf der Upload-Seite, wenn
  sie stehen bleibt).
- **Auswertung, Vormonat:** Im Monatsmodus vergleicht die Übersicht mit dem Vormonat (`StatsResponse.previous`):
  Läuft der Monat noch, nur bis zum gleichen Tag („−3 % ggü. 1.–28. Okt“), vor dem 7. ohne Prozentzahl
  (nur der Betrag); sonst mit dem ganzen Vormonat.
- **Gesundheit** (`/gesundheit?von&bis`, `GET /health`, `web/src/pages/Gesundheit.tsx`): zwei große Anteile
  „Bevorzugt“ und „Nicht bevorzugt“ an den eingestuften Ausgaben (ohne „Ignoriert“ und ohne noch nicht
  Eingestuftes; ganze Prozent, zusammen 100), Balken, Zeilen mit Betrag und Link auf die Positionen-Seite mit
  `gesund=…`, „Offen – bitte prüfen (N)“ (gestrichelt, Link auf `/pruefen?offen=gesundheit`), „Ignoriert“ und
  „Noch nicht eingestuft“ getrennt mit Betrag (Ignoriertes mit seinen Kategorien),
  Verlauf der letzten sechs Monate als 100-%-Säulen (Antippen wählt den Monat), „Nach Kategorie“ mit Satz,
  wo „Nicht bevorzugt“ steckt, „Am meisten nicht bevorzugt“ (Produkte nach `rule_key`; der Name öffnet das
  Detail des jüngsten Kaufs, die Auswahl daneben ändert die Einstufung direkt und merkt sie) und „So wird
  eingestuft“. Ab 1100 px zweispaltig. Leerzustand ohne Eingestuftes mit dem Nachtrag-Knopf. **In der
  Übersicht** unter den Kategorien: Balken und beide Anteile aus `StatsResponse.health`, dazu Tendenz und
  Trend-Graph aus `GET /health/trend` (Anteil „nicht bevorzugt“ je Woche bzw. Monat, PLAN.md Abschnitt 15).
  **Ändern:** im Positions-Detail (drei Knöpfe, ein Tippen speichert, „Für diesen Bon-Text merken“
  vorausgewählt), im Bon-Detail an jeder Artikelzeile (`HealthSelect`, gemerkt wie die Kategorie dort) und in
  „Am meisten nicht bevorzugt“. Solange etwas fehlt, steht
  dort und in der Prüfliste der Knopf „Gesundheit und Produktart nachtragen (N Bons)“ mit geschätzten Kosten
  (Schnitt der bisherigen Einordnen-Aufrufe). Nach dem Start zeigt die Karte den Auftrag (`useHealthFill`
  fragt `GET /health/fill` jede Sekunde, solange er läuft): „3 von 7 Bons“ mit Balken und Kosten bisher, eine
  Zeile je Bon (wartet, läuft, fertig mit „18 Artikel · 2 offen · Kosten“, Fehler mit Meldung), am Ende die
  Zusammenfassung mit „N offene Artikel prüfen“ und „Ausblenden“ (je Gerät im `localStorage`); dann lädt die
  Seite ihre Zahlen neu. Wer die Seite verlässt und zurückkommt, sieht den laufenden Auftrag wieder; die
  Warteschlange zeigt ihn oben als „Gesundheit nachtragen · 3 von 7“ mit Link auf „Gesundheit“. Positionen-Seite: Filter `gesund=bevorzugt|nicht|ignoriert|pruefen|offen`
  (Gruppe „Gesundheit“, ODER; `pruefen` = offen mit Vorschlag, `offen` = noch nicht eingestuft) und unter
  „Besonderheiten“ `nur=offen` („Kategorie offen“) und `nur=gesundheit` („Gesundheit offen“); die Schnellabfrage
  „Offen oder unsicher“ setzt beide und „unsicher gelesen“. `PATCH /items/:id` mit `health` setzt die Einstufung von Hand und merkt sie
  standardmäßig für den Bon-Text (`remember: false` = nur diese Position).
- **Druckausgabe** (`/druck?monat=YYYY-MM`, `GET /report`): erreichbar über „Drucken“ unter „Mehr“ in Übersicht und
  Bon-Liste, mit dem gewählten Monat bzw. dem letzten Monat des Zeitraums (höchstens dem laufenden); „Übersicht“ in
  der Leiste führt mit dem gemerkten Zeitraum zurück. Aufbau siehe „Druckausgabe“ unten.
- **Prognosen** (`/prognosen`, `GET /forecast`): gilt immer für heute, im Kopf steht der Name statt eines
  Zeitraums (Links zu den Positionen nehmen den gemerkten Zeitraum). Hochrechnung mit Spanne und Diagramm (SVG, Breite per `ResizeObserver`), je Kategorie,
  Einkaufsliste, Nachkaufen (Filter-Chips nach Zustand, Zeilen zum Aufklappen mit Zeitstrahl und Kauftagen),
  nächster Wocheneinkauf, wiederkehrende Ausgaben; Aufbau siehe „Prognosen“ unten. Übersicht, solange der Zeitraum
  heute enthält: „bis 31.12. etwa 1.059 €“ im Satz des Helden (nur bei einem Monat), Aufsatz in hellerer Tönung auf
  der Säule des laufenden Monats im Monatsverlauf (nur mit Hochrechnung und nicht am letzten Tag; `ProjectionCap`)
  und die Karte „Dezember läuft“ mit demselben Diagramm wie die Seite (`ProjectionChart`); dazu die Zeile
  „Prognosen“ (`ForecastTeaser`).
- **Übersicht als Dashboard** (`/auswertung?von&bis`, `pages/Dashboard.tsx`, PLAN.md Abschnitt 26): eine Antwort von
  `/stats` für den Zeitraum im Kopf. Held = `totalCents`, Satz = Schnitt je Monat (`average`, sonst „Schnitt ab …“ aus
  `recordedFrom`) bzw. bei einem Monat Hochrechnung und Vormonat (`previous`), bei mehreren Monaten der Vergleich mit
  `yearBefore` (nur `complete`). Monatsverlauf aus `months` (ohne `outside`, außer beim einzelnen Monat; Monate
  `before` vorne weg): Säulen in Tinte, Schnitt als Linie, angeschnittene Monate (`part`) nur mit ihren Tagen;
  Antippen setzt den Zeitraum über `usePeriod().setRange` auf diesen Monat bzw. seine Tage im Zeitraum (ersetzt den
  Verlaufseintrag wie der Kopf). Die Summe der Säulen des Zeitraums und die der Händler (`merchants`, unter „Mehr“,
  Link `/positionen?haendler=…`) sind genau die Summe im Helden.
- **Auswertung:** Ausgaben ohne Pfand, Zeilen „Durch Rabatte gespart“, „Pfand: x € bezahlt,
  y € zurück“ und „API-Kosten im November“ (darunter Ø pro Bon und Summe seit Beginn der
  Erfassung; keine Ausgabe), Kacheln nach Bereich. Kategorie-Kacheln und „Häufigste Produkte“ führen auf die
  Positionen-Seite (`?kat=` bzw. `?produkt=`), „Unklassifiziert“ auf die Prüfliste.
- **Positionen** (`/positionen?von&bis&kat&haendler&suche&min&max&nur&gesund&produkt&gruppe&sort&ausgeschlossen`): Der
  ganze Zustand steht in der Adresse (`parseQuery`/`toSearch` in `shared/positions.ts`;
  Standardwerte fehlen, Ungültiges wird still entfernt). `GET /items?from&to` liefert alle
  Positionen des Zeitraums – im Monatsmodus ab dem Vormonat, für den Vergleich –, gefiltert,
  gezählt, sortiert und gruppiert wird im Browser. Eine Position ist ein Artikel mit
  zugerechneten Rabatten (`paidCents`, „statt“), dazu Rabatte ohne Artikel (Bezug offen, zählen
  wie in `/stats` als unklassifiziert). Pfand und Leergut sind keine Positionen; zugeordnetes
  Pfand steht als `depositCents` beim Artikel. Ausgeschlossenes (`ItemRow.excluded`) ist unsichtbar,
  auch in Zählern und Schnellabfragen; der Filter „Ausgeschlossen“ (`ausgeschlossen=1`, eigene
  Gruppe „Nicht im Haushaltsbuch“) zeigt nur Ausgeschlossenes mit eigener Summe „nicht im
  Haushaltsbuch“. Filter: UND zwischen den Gruppen, ODER innerhalb;
  die Zähler zeigen, was ein Eintrag bei sonst gleichen Filtern bringt. Unter 700 px wird die
  Tabelle per CSS zu Zeilen, ab 1100 px steht die Filterspalte links. Die Liste zeigt erst 100
  Zeilen („Weitere … zeigen“).
- **Detail einer Position** (`/positionen/:id`, `GET /items/:id`): Bon-Zeile mit eingerückten
  Rabatten und Pfand (Bon-Rabatte anteilig), Kategorie als Auswahlfelder, „Für diesen Bon-Text
  merken“ (`PATCH /items/:id` mit `remember` und `applyToSameText`: Regel speichern und alle
  anderen Käufe mit demselben `rule_key` umstellen, auch schon zugeordnete, nie ausgeschlossene; sie
  bekommen `category_source = rule`), Karte „Haushaltsbuch“ mit „Ausschließen“ / „Wieder
  einbeziehen“ (bei „Ausgeschlossen“ kein Merken), Speichern per Knopf, „Gleicher Bon-Text“ und das Foto. Zurück und
  Blättern („4 von 19“) beziehen sich auf die Liste, aus der man kam (`list-context.ts`, übersteht
  Neuladen); ohne Liste blättert man in den Zeilen desselben Bons.

## Druckausgabe (PLAN.md Abschnitt 18)

**Daten:** `GET /report?month=YYYY-MM` (Standard: laufender Monat, 400 bei ungültigem Monat) liefert in einer Antwort
(`ReportResponse`):

- `stats` – genau `statsFor(db, from, to, today)`, also dieselben Zahlen wie `/stats` (Übersicht, Kategorien,
  Gesundheit, Vormonat bis zum gleichen Tag, häufigste Produkte, sechs Monate).
- `receipts` – alle Bons mit Kaufdatum im Monat (ohne Datum der Upload-Tag), älteste zuerst, auch die, die nicht
  zählen. Je Bon `bookCents` (im Haushaltsbuch: Anteile aus `attribute` ohne Pfand und ohne Ausgeschlossenes),
  `depositCents` (Pfand minus Leergut der zählenden Zeilen), `excludedCents` (wie `StatsResponse.excludedCents`)
  und die Kennzeichen „Datum geschätzt“, „Datum?“, „doppelt?“, „nicht in Euro“, „ausgeschlossen“, „Summe weicht ab“.
- `items` – `listItemRows` ohne Ausgeschlossenes.

`report.test.ts` prüft mit erfundenen Bons (Rabatt, Pfand, Leergut, Coupon, ausgeschlossene Artikel mit Pfand,
ganz ausgeschlossener Bon, Duplikat, Fremdwährung mit und ohne Umrechnung, Rabatt ohne Bezug, Leergut-Bon,
Monatsränder): `stats` = `statsFor`; Summe `bookCents` = `totalCents`; zählende Bons = `receiptCount`; Summe
`depositCents` = Pfand bezahlt − zurück; Summe `excludedCents` = `excludedCents`; Summe `paidCents` der Positionen
und je Kategorie = `totalCents` bzw. `byCategory`.

**Seite** `/druck?monat` (`web/src/pages/Druck.tsx`, außerhalb des Layouts der App, ohne Topbar und Tabbar): Leiste
mit „Übersicht“ (zurück), Monat (Blättern und Auswahl der letzten zwei Jahre), Inhalt an/aus (Übersicht, Bons; je Gerät im `localStorage` unter `hb-druck-inhalt`), Seitenzahl und „Drucken“ (`window.print()`).
Der Monat steht immer in der Adresse; der Seitentitel heißt „Haushaltsbuch 2026-11“ (Dateiname beim Speichern als PDF).

**Umbruch selbst gemacht:** Der Inhalt besteht aus Blöcken – unteilbar (Kopf, Kennzahlen, Gesundheit, Listen) oder
Tabellen (Kategorien, Bons, Positionen), deren Zeilen Gruppenkopf und „klebt an der nächsten“ kennen. Die Seite
rendert alle Blöcke ganz in einem unsichtbaren Blatt (`.druck-measure`), misst Kopf, Zeilen und Fuß mit
`getBoundingClientRect` und verteilt sie mit `paginate` auf Blätter (Höhe des Satzspiegels minus Fußzeile, 3 px
Luft). Gemessen wird beim Rendern und noch einmal, wenn die Schrift geladen ist. Jedes Blatt (`.sheet`, 178 × 270
mm) trägt seine Fußzeile „Haushaltsbuch · November 2026 · Seite x von y“ und „erstellt am …“. Passt die Übersicht
nicht auf Seite 1, fällt „Letzte 6 Monate“ weg (Block in zwei Fassungen `full`/`lean`). Die Bon-Liste beginnt auf
einer neuen Seite, die Positionen folgen ihr direkt (ohne Bon-Liste auf einer neuen Seite).

**Druck-CSS** (`druck.css`): `@page { size: A4; margin: 14mm 16mm 12mm }`; im Druck verschwinden Leiste und
Messplatz, jedes Blatt füllt eine Seite (`break-after: page`), `html.is-druck` (nur solange die Seite offen ist)
erzwingt Weiß. Am Bildschirm steht jedes Blatt als weißes A4 auf grauem Grund (`--press`), am Handy per `zoom`
verkleinert.

## Prognosen (PLAN.md Abschnitt 16)

Gerechnet wird **ohne Modell** in `shared/forecast.ts`. `GET /forecast?today` (Standard: heute in `TZ`) lädt
in `server/forecast-api.ts` die Positionen der letzten 365 Tage über `listItemRows` – also nach der zentralen
Zählregel: ohne Duplikate und nicht umgerechnete Fremdwährung, Rabatte beim Artikel (auch Bon-Rabatte
anteilig), Pfand nie im Betrag. Ausgeschlossenes (Kategorie oder ganzer Bon) ist weder Ausgabe noch Kauf noch
Termin. Rabatte ohne Artikel zählen als Ausgabe (wie in `/stats`), sind aber kein Kauf. Die Gesundheit spielt
keine Rolle. Ergänzt wird je Zeile nur Schlüssel und Bereich der Kategorie und `units` (Stück laut Bon,
Gewichtsware 1). Käufe nach heute zählen nicht.

- **Hochrechnung** (`projectMonth`): bisher Ausgegebenes plus der Rest aus allen gleich langen Zeiträumen des
  letzten halben Jahres (gleitende Fenster, nie vor dem ersten Bon). Median = Hochrechnung, 10.–90. Perzentil
  = Spanne, für jeden Tag bis Monatsende ein Punkt des Fächers (nie fallend). Ab 14 Tagen seit dem ersten Bon
  (`minDays`), darunter `status: none` mit Grund (`no_data`, `few_days`, `few_windows` bei weniger als fünf
  Vergleichszeiträumen) und `availableFrom` (erster Tag, an dem es mit den heutigen Daten eine gäbe); bis 55
  Tage `little` („wenig Daten“). Wiederkehrende Posten mit Termin (Tanken & Auto, Tabak, ab 40 € je Kauf)
  fehlen in den Fenstern und werden zu ihrem Termin eingeplant, wenn er in den Rest des Monats fällt. Je
  Kategorie wird der Rest nach den Anteilen im Vergleichszeitraum verteilt (größte Reste, Summe =
  Hochrechnung). `spentCents` ist dieselbe Zahl wie `totalCents` von `/stats` für den Monat bis heute (Test in
  `forecast-api.test.ts`). Vormonat kumuliert und bis zum gleichen Tag; „complete“ nur, wenn seit seinem
  Anfang erfasst.
- **Nachkaufen** (`restock`): gruppiert nach `items.product_type` (Kleinschreibung, ohne Leerzeichen am Rand),
  ohne Produktart nach `rule_key`; ein Kauf = ein Tag. Ab drei Kauftagen: Verbrauch = Abstände ÷ Stück, Vorrat
  Kauf für Kauf fortgeschrieben, Median der Abweichung = Verzug, 1,4826 × MAD = Zeitfenster; Lücken über
  2,5 × Median zählen nicht. Zustände `due`, `overdue`, `later`, `irregular`, `few`, `dormant`. Unter 0,20 €
  je Stück keine Prognose (Tüten). Die Antwort enthält je Produkt die letzten neun Kauftage
  (`purchaseCount` = alle) und die jüngste Position (`latestItemId`, Link „Letzter Kauf“).
- **Einkaufsliste** (`shoppingSuggestions`, in der Antwort nur Schlüssel): fällig oder höchstens eine Reichweite
  überfällig, nie wiederkehrende Ausgaben. Abhaken, von Hand Dazunehmen und Entfernen stehen nur im Browser
  (`localStorage` `hb-prognosen-liste`, jeder Zugriff in `try/catch`), je Produkt mit dem Tag des letzten
  Kaufs: Kommt ein neuer Kauf dazu, verfällt die Markierung.
- **Wocheneinkauf** (`nextTrip`): Tage mit mindestens 40 % der üblichen Lebensmittel-Woche (mindestens 20 €);
  ab vier solchen Tagen nächster Termin auf dem häufigsten Wochentag, Betrag 25.–75. Perzentil.
- **Wiederkehrende Ausgaben**: Produkte mit `recurring`, mindestens zwei Kauftage, nicht ruhend.
- `items`/`itemsWithoutProductType` zählen die Artikel der Grundlage; fehlt bei mindestens 10 % die Produktart,
  zeigt die Seite einen Hinweis mit Link auf „Gesundheit“ (dort steht der Knopf zum Nachtragen).

## Bekannte Grenzen

- Wird ein fehlgeschlagenes Foto später erneut gelesen, kann die automatische Zuordnung zu
  den Nachbarfotos verloren sein; dann von Hand zusammenführen.
- Trennen und Zusammenführen leiten Händler und Summe neu aus den Fotos ab und überschreiben
  dabei von Hand geänderte Angaben (ein vom Nutzer gesetztes Datum bleibt). Eine Umrechnung in
  Euro wird dabei zurückgenommen.
- Eine Überlappung von nur einer Zeile wird nur vorgeschlagen (bei „Fortsetzung“ und beim
  Zusammenführen von Hand entfernt); steht an der Schnittkante zufällig zweimal dasselbe Produkt zum
  selben Preis, fehlt danach eine Position. Die Summenprüfung macht das sichtbar.
- Bei einer Zeile, die auf beiden Fotos leicht anders gelesen ist, zählt die Lesung des oberen Fotos, auch
  wenn die untere sicherer ist. Ausnahme ist nur die letzte Zeile oben: Ist sie unsicher und ihr Paar unten sicher
  gelesen, gilt die Zeile unten, wenn oben der Preis unsicher ist oder beide Preise gleich sind (und es noch ein
  weiteres Paar gibt). Verwirft die exakte Überlappung eine angeschnittene letzte Zeile oben, gilt die Zeile danach,
  auch wenn sie unlesbar ist oder eine andere Zeile (dann fehlt ein sicher gelesener Preis); passt eine angeschnittene
  Zeile zu nichts, zählen beide. Beides wie vor PLAN.md Abschnitt 22.
- Nachlesen (PLAN.md Abschnitt 22): Eine Randzeile wartet auf jedes Foto, das später im Upload noch kommen kann,
  auch wenn es nicht passt. Übernimmt es die Zeile nicht, wird am Ende des Uploads nachgeholt – nur für diese Zeile,
  die übrigen bleiben aus der ersten Lesung. Bis dahin kann die Summe am Foto darunter abweichen, und es wird selbst
  nachgelesen. Die Anzeige sagt dann, dass später nachgelesen wurde, welche Zeile welchen Preis bekam und dass die
  übrigen Zeilen aus der ersten Lesung stammen (`PhotoReading.catchUp`). Fotos,
  die vor Schritt 14 gewartet haben, werden nicht nachgeholt. Bei nur 2 gemeinsamen Zeilen und einem falschen
  Randpreis, den auch das Nachholen nicht korrigiert, zählen beide Teile, bis der Vorschlag bestätigt ist. Setzt die
  App ein weiteres Foto an, überschreibt sie eine von Hand korrigierte Summe; das kann ein zusätzliches Nachlesen
  auslösen.
- Die Suche nach passenden Teilen vergleicht nach jedem Foto mit allen offenen Teilen (ohne Kopf oder
  ohne Summe); bei sehr vielen offenen Teilen wird das langsamer. Der Dialog „Mit anderem Bon
  zusammensetzen“ vergleicht mit allen Bons ohne Duplikat.
- Duplikate Stufe 1 erkennt nur bytegleiche Dateien; ob das iPhone dieselbe Aufnahme zweimal
  bytegleich schickt, ist nicht geprüft. Stufe 2 läuft nach Änderungen an Positionen nicht neu.
- Stufe 2 ist nur mit erzeugten Zweitfotos gemessen (PLAN.md Abschnitt 5). Ein identischer zweiter
  Einkauf wenige Minuten später, bei dem nur eine Ziffer der Uhrzeit anders ist und keine
  Bon-Nummer gelesen wurde, gilt als „möglicherweise doppelt“ (nicht von einer verlesenen Uhrzeit zu
  unterscheiden). Nach dem Löschen eines Originals wird der älteste übrige Bon mit Summe Original,
  nicht unbedingt der vollständigste.
- Für Fotos von vor Schritt 5 fehlen Hash und Aufnahmedatum; Lesungen von vor Schema v3 haben
  keinen gedruckten Datumstext, eine abgeschnittene Ziffer bleibt dort unerkannt.
- Bei Fremdwährung rechnet die App nur mit dem eingetragenen Euro-Betrag; Positionen, die nach
  dem Umrechnen von Hand hinzukommen, gelten als Euro.
- Gemerkte Regeln hängen am Bon-Text. Liest das Modell ein Zeichen anders als beim letzten Mal
  (etwa „l“ statt „I“ oder „ll“ statt „ü“ bei Druckfehlern), greift die Regel nicht; eine
  unscharfe Suche gibt es bewusst nicht, damit eine Regel nie auf ein anderes Produkt
  überspringt.
- Der gelernte Rabatt-Aufbau eines Händlers (dritte Stimme in `linkLines`) ist vorgesehen,
  aber noch nicht gespeichert; es stimmen nur Modell und Aufbau des Bons ab.
- „Sonstiges neu prüfen“ fragt das Modell während der Anfrage (höchstens drei Bons zugleich);
  bei vielen Bons dauert der Knopf entsprechend.
- Gleichzeitig lesen: Ein Foto, das auf seinen Vorgänger wartet, behält seinen Platz; ein langes Nachlesen
  bremst die Fotos danach. Fotos, die beim Beenden schon gelesen auf ihr Zuordnen warteten, werden nach dem
  Neustart noch einmal gelesen (die Kosten fallen doppelt an).
- Die Zähler-Anzeige „Prüfen“ lädt die ganze Prüfliste.
