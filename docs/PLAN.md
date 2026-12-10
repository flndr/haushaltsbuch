# Plan: Lesen, Einordnen und Auswerten verbessern

Stand 2026-11-28. Grundlage ist ein Test mit 8 echten Kassenbons des Besitzers sowie fünf
Analysen mit Messungen (zusammen etwa 160 Modellaufrufe bei OpenAI, rund 3–4 US-$). Noch ist
nichts davon umgesetzt. Zur Bedeutung der Kennzeichnungen: **gemessen** heißt auf diesen Bons
ausprobiert, **angenommen** heißt nicht geprüft.

Testdaten, Referenz und Prototypen liegen in `data/eval/` (nicht im Repository, siehe Abschnitt 9). Beträge,
Bon-Texte und Händler aus echten Bons sind in diesem Dokument durch erfundene ersetzt (Beträge in derselben
Größenordnung, sie gehen weiter richtig auf); Anzahlen, Anteile, Kosten der Modellaufrufe und Messwerte sind die
gemessenen.

**Stand der Umsetzung (2026-11-28):** Alle Phasen 0–5 aus Abschnitt 11 sind umgesetzt
(Phase 3 und 5 parallel gebaut und danach zusammengeführt). Einzelheiten und Messungen stehen
bei Abschnitt 11. Abschnitt 14 (Ausgeschlossene Positionen und Bons) ist ebenfalls umgesetzt; der
Stand steht dort. Abschnitt 19 (Teile langer Bons zusammensetzen) ist umgesetzt (2026-11-29), Stand dort.
Abschnitt 21 (Zeile auf dem Foto markieren) ist umgesetzt (2026-11-30), Messungen und Stand dort.
Abschnitt 22 (Weniger nachlesen) ist umgesetzt (2026-11-30) und nach einer Prüfung korrigiert (2026-12-02: Regel 1
verworfen), Befund, Grenzen und Stand dort.
Abschnitt 23 (Unsichtbare Zeichen) ist umgesetzt (2026-11-30), Regeln und Stand dort.
Abschnitt 24 (Ein Upload, drei Bilder) ist umgesetzt (2026-12-02), Messungen und Stand dort.
Abschnitt 25 (Neue Navigation: Kopf mit Zeitraum, Menü, Seitenleiste) ist umgesetzt (2026-12-03), Entscheidungen
und Stand dort.

## Ausgangslage

Der Test mit den echten Bons war beim Geld schon gut: Alle 180 Preise, alle Zeilenzahlen, die
Reihenfolge und alle 8 Summen stimmten (gemessen). Die Schwächen liegen bei allem, was danach
kommt:

| Problem | Ursache | Lösung (Abschnitt) |
| --- | --- | --- |
| Rabattzeilen ohne Kategorie, App-Rabatte in Sonstiges | Rabatte werden wie Artikel behandelt | Zeilenarten mit Bezug auf den Artikel (2) |
| 47 % der Ausgaben in „Sonstiges“ (etwa Diesel und Drogerieartikel) | Kategorien nur für Lebensmittel | neues Kategorien-Set, besserer Klassifizierer (3) |
| Druckerfehler und Kürzel nicht aufgelöst, kleine Lesefehler | Prompt zu vorsichtig, schwächeres Modell | Prompt/Schema v3, gpt-6.1-terra (1) |
| Datum fehlt oder ist abgeschnitten, Bon gilt trotzdem als „ok“ | Status prüft kein Datum, Modell merkt fehlende Ziffern nicht | Server entscheidet über das Datum (4) |
| Doppelt hochgeladener Bon zählt doppelt | keine Erkennung | Datei-Hash und Inhaltsvergleich (5) |
| Beleg nur in Kč würde als Euro gezählt | Schema kennt keine Währung | Währung lesen, erst nach Euro-Betrag zählen (6) |
| Neustart während des Einordnens lässt Positionen dauerhaft ohne Kategorie | Status „fertig“ vor dem Einordnen | eigener Status „wird eingeordnet“ (7) |

## 1. Lesen der Bons

**Messung** (Auszug, 7 echte Bons plus ein erzeugter schwieriger Bon; volle Tabelle in
`data/eval/prototypen/lesen/summary.json`):

| Variante | Preise exakt | Lesefehler im Bon-Text | Klare Kürzel verpasst | Datum still falsch | Unnötige „unsicher“ | Ø Zeit | $/Bon |
| --- | --- | --- | --- | --- | --- | --- | --- |
| heute: gpt-5.4, Prompt v1 | 16/16 | 11 | 17 | 2 | 20 | 9 s | 0,021 |
| gpt-5.4, Prompt v3 | 8/8 | 5 | 0 | 1 | 4 | 12 s | 0,027 |
| gpt-5.4, v3, Bilddetail `original` | **7/8** | 8 | 0 | 1 | 1 | 12 s | 0,029 |
| **gpt-6.1-terra, `low`, v3** | 12/12 | 0 | 0 | 0 | 1 | 17 s | **0,012** |
| gpt-6.2-astra, v3 | 8/8 | 0 | 0 | 0 | 0 | 19 s | 0,102 |
| fester Prüf-Durchgang (terra prüft terra) | 4/4 | 0 | 0 | 0 | 0 | 28 s | 0,022 |

Wichtigste Erkenntnisse (gemessen):

- Der größte Hebel ist der Prompt, nicht die Auflösung. Bilddetail `original` hat bei gpt-5.4
  nichts gebracht, auf dem längsten Bon sogar zwei Preise verschlechtert. Die 6.x-Modelle
  verarbeiten das Foto ohnehin in voller Auflösung.
- gpt-6.x liest Thermodruck sichtbar besser (etwa „GB“ statt „6B“, „Nat.“ statt „Hat.“ in Kürzeln).
  gpt-6-luna ist zum Lesen zu ungenau (falsche Preise).
- Ein fester zweiter Prüf-Durchgang bringt nichts und hat einmal ein richtiges Datum als
  unsicher markiert. Selbstkorrektur durch dasselbe oder ein anderes Modell ist laut Literatur
  schwach; ein bekannter Fehler ist, Preise an die Summe anzupassen.
- Mit getrennten Feldern für die Herkunft des Namens hält sich das Modell an „nicht erfinden“:
  Von 1.206 Namen, die als „vom Bon“ oder „aufgelöst“ gekennzeichnet waren, war keiner falsch.
  Als „vermutet“ gekennzeichnete Namen stimmten zu etwa 70 %.

**Empfehlung**

1. Modell `gpt-6.1-terra` mit `reasoningEffort: 'low'` (präzisestes gemessenes Modell bei
   etwa der Hälfte der heutigen Kosten). Preis: längere Wartezeit (Ø 17 s, der längste Bon mit 50 Zeilen
   33 s).
2. **Nachlesen bei Auffälligkeiten:** Weicht die Summe ab, ist ein Preis nicht sicher gelesen
   oder fehlt die Summe, liest `gpt-6.2-astra` dasselbe Foto unabhängig neu, ohne das erste
   Ergebnis und ohne die Abweichung zu kennen. Das Ergebnis mit stimmiger Summe und weniger
   unsicheren Zeilen gewinnt; ein Unterschied bei Preisen wird in der Oberfläche sichtbar.
   (Beide Modelle einzeln gemessen, der Ablauf selbst ist angenommen.) Nur der unsichere Preis einer
   abgeschnittenen Randzeile wartet seit 2026-11-30 auf das Nachbarfoto (Abschnitt 22).
3. Neues Lese-Schema „v3“ (Entwurf in `data/eval/prototypen/lesen/schemas.ts`), in **einem**
   Schritt zusammen mit den Feldern aus den Abschnitten 2–6:

   | Feld | Bedeutung |
   | --- | --- |
   | `lines[].kind` | `item` / `discount` / `deposit` / `deposit_return` (Abschnitt 2) |
   | `lines[].belongsTo`, `appliesToReceipt` | Index der Artikelzeile eines Rabatts oder Pfands; Rabatt auf den ganzen Einkauf |
   | `lines[].rawText` | zeichengetreu inklusive Packungsgröße, fehlendes Zeichen als `?` |
   | `lines[].name`, `nameSource` | `printed` / `expanded` / `guess` / `unknown` |
   | `lines[].textStatus` | `ok` / `inferred` (fehlendes Zeichen aus Kontext ergänzt) / `uncertain` / `unreadable` |
   | `lines[].priceStatus` | `ok` / `uncertain` / `unreadable`, getrennt vom Text |
   | `merchantType` | Discounter/Supermarkt, Drogerie, Bäckerei, Metzgerei, Tankstelle, Getränkemarkt, Apotheke, Sonstiges (Abschnitt 3) |
   | `dateText`, `dateStatus` | Datum wie gedruckt; `ok` / `inferred` / `uncertain` / `missing` (Abschnitt 4) |
   | `receiptNumber`, `tseTransactionNumber` | für die Duplikaterkennung (Abschnitt 5) |
   | `currency` | ISO-Code, Beträge nie umrechnen (Abschnitt 6) |

   Regeln, die v3 gegenüber heute ergänzt (gemessen wirksam): Die Summe ist nie der gegebene
   Betrag („Bar 50,00“); Tag und Monat sind auf Bons zweistellig, eine einzelne Ziffer heißt
   „eine fehlt“; der Lesestatus betrifft nur die Zeichen, nie die Bedeutung; unbekannte Marken-
   oder Siegelkürzel (GF, F&G, GQB) machen den Namen nicht unsicher; Druckerfehler wie „ll“
   statt ü/ö werden im Namen korrigiert, im Bon-Text nicht.
4. Bestehende Spalte `read_status` aus den neuen Feldern ableiten:
   `priceStatus ≠ ok` → dieser Wert, sonst `textStatus` mit `inferred` → `ok` plus Hinweis
   „ergänzt“.
5. Cache-Schreiben der 6.x-Modelle (+25 % auf den Input) mit
   `promptCacheOptions: { mode: 'explicit' }` abschalten (laut SDK-Doku, angenommen).
6. Bildaufbereitung bleibt (max. 2000×4000, JPEG 82). Mit echten iPhone-Fotos in voller
   Auflösung noch einmal messen. **Seit 2026-12-02** (Abschnitt 24) bleibt diese Fassung genau so das Bild fürs
   Modell; dazu hebt die App das Original (bis 12 MP) auf, damit sich das später messen lässt.

**Später, nicht jetzt:** Ein zweiter Anbieter (Gemini 4 liegt in allgemeinen OCR-Benchmarks
vorn, bräuchte `@ai-sdk/google` und einen Google-Key) und eine lokale Lösung (GLM-OCR oder
Qwen3.5 über llama-server; auf dem M1 Pro unter Asahi nur mit Vulkan und langsam) erst
angehen, wenn das Bewertungswerkzeug (Abschnitt 9) steht; dann ist jeder Wechsel messbar.
Zeilen-Boxen für die Markierung direkt auf dem Foto liefert verlässlich nur eine OCR wie
PP-OCRv6 (neue Abhängigkeit, Python/ONNX).

## 2. Rabatte, Pfand und Leergut

**Muster auf den echten Bons:** Netto druckt den Rabatt in die Zeile unter dem Artikel
(„Rabatt 15% −3,02“), Lidl eingerückt („Preisvorteil −0,50“, einen Rabatt aus der Kunden-App
„… Rabatt −0,20“), ohne Prozent. Bei Netto steht ein Rabatt auch einmal unter dem Pfand und gehört trotzdem zum
Getränk darüber. Pfand kommt in vielen Formen vor („EW-Pfand 0,25 EUR“, „12345678 Pfand“ mit
„6 x 0,25“ darüber, „5x 0,25 Einwegpfand“). Der Besitzer hat darauf hingewiesen, dass sich ein
Rabatt auch auf die Zeile danach beziehen kann; der Plan deckt beide Richtungen ab.

**Empfehlung: Modell schlägt vor, Logik prüft.** Das Modell liefert beim Lesen `kind` und den
Bezug als **Zeilenindex** (gemessen: 9 Läufe, 0 Fehler; mit „davor/danach“ statt Index lag es
bei Netto „Rabatt −0,40“ in beiden Läufen falsch). `linkLines` in `logic.ts` prüft gegen:

1. Zuordnung des Nutzers gilt immer.
2. Rabatttext nennt den Artikel und der Betrag passt.
3. Prozentsatz passt zu genau einem Nachbarn (±1 ct je Stück, weil Kassen unterschiedlich
   runden: 15 % von 20,07 € = 3,01 €, gedruckt 3,02 €) – die Rechnung schlägt das Modell.
4. Passen beide Nachbarn: Modell, Layout dieses Bons (alle sicheren Rabatte zeigen in dieselbe
   Richtung) und später das gelernte Layout des Händlers stimmen ab. Einig → zuordnen;
   Widerspruch → **in der Prüfliste fragen** („Zu welchem Artikel gehört der Rabatt?“ mit
   davor / danach / ganzer Einkauf und Vorschlag). Haben beide Kandidaten dieselbe Kategorie,
   wird ohne Rückfrage zugeordnet.
5. Rabatt am Bon-Ende ohne Bezug oder mit Prozentsatz auf die Gesamtsumme: Rabatt auf den
   ganzen Einkauf, anteilig auf die Artikel verteilt (centgenau, größte Reste).

Pfand und Leergut werden nie vorgelegt. Schlüsselwörter werden nur im Bon-Text gesucht, nie im
Namen (sonst wird „Wasser still 1L+ 0,25“ zu Pfand).

**Datenmodell:** `items.kind`, `parent_id`, `ref_hint`, `ref_line_no`, `link_scope`
(`item`/`receipt`/`open`), `link_source`. Rabatte und Pfand haben selbst keine Kategorie; sie
werden **zur Abfragezeit** ihrem Artikel zugerechnet (`attributeAmounts`). Ändert der Nutzer die
Kategorie des Artikels, wandert der Rabatt mit, ohne dass etwas synchron gehalten werden muss.
`/stats` rechnet dafür in TypeScript statt in SQL; für einen Haushalt unkritisch.

**Wechselwirkungen:** `sameLine` darf Zeilen verschiedener Art und Rabattzeilen mit nur
ähnlichem Text nicht gleichsetzen („Rabatt 5%“ und „Rabatt 10%“ liegen innerhalb der heutigen
Toleranz). `belongsToPrevious` zählt nur Artikel als Überlappungsbeleg. Nach Anhängen, Trennen,
Zusammenführen und jeder Änderung läuft `relinkReceipt`. Regeln lernen nur aus Artikeln.

**Oberfläche:** Rabatt eingerückt unter dem Artikel mit Text-Badge („Rabatt“, „Pfand“,
„Leergut“) und „auf Hähnchenbrust 1 kg“; am Artikel „9,98 € − 2,00 € Rabatt = 7,98 €
bezahlt“; Kategorie beim Rabatt „wie Artikel: Fleisch & Fisch“. Dashboard: Ausgaben ohne Pfand,
Zeile „Pfand: x € bezahlt, y € zurück“, optional „Durch Rabatte gespart“.

**Wirkung** (gerechnet auf den Bons dreier Discounter): Prüfliste −13 Rabattzeilen; Fleisch & Fisch
58,40 → 52,10 €; gespart 8,75 €.

Prototyp mit 39 grünen Tests: `data/eval/prototypen/zeilenarten/proto/` (`lines.ts`,
`overlap.ts`, `lines.test.ts`); Schema-Zusatz `KIND_PROMPT_F` in `test-schema.ts`.

## 3. Kategorien und Einordnen

**Befund (gemessen):** Der heutige Decisions-Aufruf ordnete mit dem heutigen Set nichts falsch
ein; das Problem ist das Set. In den 7 Bons fielen 282,10 von 600,20 € (47 %) in „Sonstiges“.

**Neues Set: flach, mit Bereich.** Jede Kategorie bekommt `area` und einen stabilen `key`.

| Bereich | Kategorien |
| --- | --- |
| Lebensmittel | Obst & Gemüse, Fleisch & Fisch, Milchprodukte & Eier, Getränke, Süßes & Snacks, Backwaren, Vorräte & Fertiges |
| Weitere Ausgaben | Haushalt & Drogerie (auch Küchen- und Haushaltswaren), **Baby & Kind**, **Tanken & Auto**, **Tabak**, Sonstiges |

Im Monatsdiagramm bleiben die 7 Lebensmittel einzeln (heutige Farben), „Weitere Ausgaben“
wird ein violetter Block mit Aufteilung im Detail. So bleibt es bei 8 Farben; Reihenfolge mit
dem Palettenprüfer validiert (schlechtester Nachbar bei Farbsehschwäche ΔE 12,6). Hinweistexte
in `data/eval/prototypen/kategorien/run.ts` (`NEU`). „Pfand“ fliegt aus dem Hinweis von
Getränke (Abschnitt 2).

**„Sonstiges“** heißt künftig: sicher erkannt, passt nirgends. Das Modell darf es nur
vorschlagen, nie selbst vergeben. „Merken“ ist bei Sonstiges standardmäßig aus – im Testbetrieb
sind sonst dauerhafte Regeln wie „Gemllsemix → Sonstiges“ entstanden.

**Klassifizierer (gemessen auf 126 Artikelzeilen):**

| Variante | Top-1 richtig | falsch und trotzdem automatisch zugeordnet | offen | Kosten/Bon |
| --- | --- | --- | --- | --- |
| heute: Decisions, altes Set | 120 | 0 | 12 | ≈ 0,1 ct |
| gpt-5.4-mini, neuer Prompt | 118 | **8** (z. B. Diesel → Getränke 0,97) | 0 | 0,25 ct |
| Decisions, neues Set, ganzer Bon als Kontext | 125 | 0 | 12 | 0,12 ct |
| **gpt-6-luna, neuer Prompt, ganzer Bon (2 Läufe)** | **126** | **0** | 3–4 | 0,05 ct |

Empfehlung: `AI_CLASSIFY_MODEL=gpt-6-luna` mit neuem Prompt (Kategorien nach Bereich, Händler
und Händlerart, alle Zeilen des Bons, „das Produkt zählt, nicht der Laden“, immer eine beste
Kategorie mit ehrlicher Sicherheit) plus Decisions als Gegenprobe: neuer Modus
`CLASSIFIER=both` – automatisch zuordnen, wenn Decisions ≥ 0,7 liefert oder beide
übereinstimmen und das Sprachmodell ≥ 0,7 angibt; sonst Prüfliste mit Vorschlag. Mit lokalen
Modellen gilt nur der Sprachmodell-Pfad. Decisions-Aufruf verbessern: Kategorienamen statt
`k{id}`, ein Aufruf pro Bon statt 10er-Stücke, der ganze Bon als Kontext. Schwelle 0,7 bleibt.

**Prüfliste schneller:** jede Position mit Vorschlag und Knopf „Übernehmen: Backwaren“, darunter
Händlerart und zwei Nachbarzeilen; gleiche Bon-Texte zusammengefasst („3× Bio-H-Vollmilch“).

**Bestand:** Spalten `categories.area`, `categories.key`, `items.category_source`
(`rule`/`model`/`user`), `receipts.merchant_type`. Kategorien per `key` abgleichen, IDs bleiben.
Nachklassifizieren nicht beim Start, sondern über einen Knopf „Sonstiges neu prüfen (N)“.
`rememberRule` aktualisiert künftig auch Positionen mit `category_source = 'rule'`.

## 4. Datum

**Befund (gemessen):** Das Modell merkt nicht, dass eine Ziffer abgeschnitten ist – auch auf
gezielte Nachfrage nicht („alle Ziffern vollständig sichtbar“). Ein zweiter Modellaufruf hilft
nicht. Zweistellige Jahre („21.11.26“) liest es richtig. Der Upload entfernt EXIF; `created_at`
ist UTC, ein Upload kurz nach Mitternacht landet am Vortag.

**Empfehlung: Der Server entscheidet** (`resolveReceiptDate` in `logic.ts`):

- Aus `dateText` Kandidaten bilden: `?` steht für jede Ziffer; ein einstelliger Tag bei
  zweistelligem Monat („6.11.2026“) ergibt zusätzlich den 16. und 26.
- Kandidaten filtern: nicht nach dem Aufnahmedatum des Fotos (+1 Tag), nicht älter als 400
  Tage. Bleibt einer übrig, ist das Datum sicher.
- Kein Datum: Aufnahmedatum (EXIF `DateTimeOriginal`, vor sharp gelesen, kleiner Parser ohne
  Abhängigkeit), sonst lokaler Upload-Tag; Quelle wird gespeichert.
- Bon geht mit Grund auf „Nachsehen“, zählt aber auf dem besten Datum mit („geschätzt“).
- Ein vom Nutzer gesetztes Datum überschreibt `refreshReceiptMeta` nicht mehr.

Oberfläche: Hinweis oben im Bon („Auf dem Bon: 6.11.2026 – erste Ziffer evtl. abgeschnitten“)
mit einem Knopf je Kandidat (06.11. / 16.11. / 26.11.), „Stimmt so“, „Anderes Datum“. Spalten:
`photos.taken_at`, `photos.client_modified_at`, `receipts.date_source`, `date_text`,
`date_issue`, `date_candidates`. Im Betrieb `TZ=Europe/Berlin`.

Offen auf dem iPhone: ob Safari bei Auswahl aus der Mediathek das Aufnahmedatum mitschickt
(laut WebKit-Bug 207088 seit iOS 16.4 ja, bei Kamera-Aufnahme im Browser nein – dort ist der
Upload-Tag ohnehin richtig).

## 5. Doppelte Bons

- **Stufe 1, beim Upload:** SHA-256 der Originaldatei. Bekannte Datei wird übersprungen, auch
  innerhalb desselben Uploads; Hinweis „2 Fotos waren schon hochgeladen“ mit Link zum Bon.
- **Stufe 2, nach dem Lesen:** Inhaltsvergleich (`duplicateMatch` in `logic.ts`) gegen alle Bons,
  ohne Zeitfenster. Ein **Widerspruch** schlägt jede Gemeinsamkeit: zwei verschiedene Summen, die
  jeweils zu ihren Zeilen passen; zwei verschiedene sichere Daten; Uhrzeiten mehr als 2 min und in
  mehr als einer Ziffer auseinander; verschiedene TSE-Nummern. **Kein Widerspruch** sind einzelne
  Lesefehler: eine Summe, die nicht zu ihren eigenen Zeilen passt (dann zählt auch die Summe der
  Zeilen), eine Ziffer der Uhrzeit (10:41/10:47), eine fehlende Summe (Teilfoto), ein fehlender oder
  anders gelesener Händler.
  - **Sicher doppelt:** gleiche TSE-Nummer; gleiche Bon-Nummer (auch wenn eine Lesung weitere Ziffern
    mitnimmt, so gemessen; Beispiel mit erfundenen Ziffern: „4711002233“/„4711002233 0012 0007“)
    und passender Betrag; gleicher Betrag, Tag und Minute bei gleichem Händler oder gleichen Zeilen (nicht bei zwei verschiedenen
    Bon-Nummern); gleicher Betrag und ≥ 90 % der Zeilen des kleineren Bons in Reihenfolge (ab 8
    Zeilen, nicht bei einer Uhrzeit mit anderer Ziffer). Nummern unter 4 Zeichen (Filiale, Kasse)
    zählen nicht.
  - **Möglicherweise doppelt** (nie bei zwei verschiedenen Bon-Nummern): gleicher Betrag bei
    gleichem Händler oder mindestens der Hälfte gleicher Zeilen; **Teilfoto ohne Summe**, dessen
    Zeilen zu ≥ 90 % in Reihenfolge im anderen Bon stehen (ab 6 Zeilen, ab 3 bei gleichem Händler);
    gleiche Bon-Nummer beim gleichen Händler.
- **Original** ist der Bon mit gelesener Summe vor einem Teilfoto ohne Summe, sonst der ältere
  (`ranksBefore`). Kommt der vollständige Bon nach dem Teilfoto, wird das Teilfoto zum Duplikat
  (`adoptPartials`), nicht umgekehrt. Ein Duplikat ist nie selbst Original: Drei Kopien zeigen alle
  auf das Original. Wird das Original gelöscht oder in einen anderen Bon zusammengeführt, suchen
  seine Duplikate ein neues – es zählt genau eins.
- **Im selben Upload** wird ein Foto nicht mehr an einen Bon mit Summe angehängt, wenn es einen
  Kopf zeigt oder alle Artikelzeilen des vorherigen Fotos wiederholt (`belongsToPrevious`). Vorher
  wurde es als Überlappung angehängt: Ein zweites Foto desselben Bons verschwand still im ersten,
  und ein zweiter Einkauf mit gleichem Inhalt (morgens und abends dieselben Brötchen) ging verloren.
- Treffer werden als „Doppelt?“ markiert (`receipts.duplicate_of`), **nicht mitgezählt**, nie
  automatisch gelöscht. Im Bon und in der Prüfliste stehen **beide Fotos nebeneinander**, darunter
  „Doppelt – diesen Bon löschen“ / „Kein Duplikat – mitzählen“.
- Migration Schritt 8 prüft alle Bons nach diesen Regeln neu (markiert nur; „Kein Duplikat“ bleibt).
- Gemessen im Prototyp: Bon-Nummern wurden auf 3 von 3 Fotos gelesen, TSE-Nummern auf 0 von
  3 (unten abgeschnitten). Ein Wahrnehmungs-Hash lohnt sich derzeit nicht (findet nur Kopien
  derselben Aufnahme, die Stufe 2 ohnehin erkennt); er lässt sich später aus `data/uploads`
  nachrechnen.
- `photos.prev_photo_id` statt `(batch_id, seq − 1)`, damit ein übersprungenes Foto eine Serie
  nicht zerreißt.

**Messung mit erzeugten Zweitfotos (2026-11-28, `scripts/eval-duplicates.ts`):** Aus 4 echten Fotos
(Discounter mit 9 und 27 Zeilen, Bäckerei mit 6, Tankstelle mit 3) je drei Varianten mit sharp:
gedreht ±3–7°, heller/dunkler, unscharf, halbe Auflösung, oben oder unten abgeschnitten. 12
Lesungen mit gpt-6.1-terra (low), 0,10 $; die Originale aus `runs/terra-nachlesen` (je 2 Lesungen).
Wo sie zu sehen waren, las das Modell Summe, Datum und Uhrzeit auf allen 12 Varianten wie auf dem
Original; verschieden waren Händlername (an der Tankstelle drei verschiedene Namen), Format der
Bon-Nummer, Schreibweise einzelner Zeilen und bei abgeschnittenen Fotos fehlende Summe, Datum,
Uhrzeit und Kopf.
Lesefehler bei Uhrzeit, Summe und Preisen kamen nicht vor; sie wurden deshalb zusätzlich künstlich in
die gespeicherten Lesungen eingesetzt. Ergebnis:

| Fall | Paare | erkannt vorher | erkannt nachher |
| --- | --- | --- | --- |
| Derselbe Bon, verschiedene Uploads | 40 | 32 (24 sicher, 8 möglich) | 40 (28 sicher, 12 möglich) |
| davon Teilfoto ohne Summe (unten abgeschnitten) | 8 | 0 | 8 (möglich) |
| Derselbe Bon im selben Upload | 24 | 20 still angehängt (Summe richtig, ohne Hinweis), 2 angehängt (Teilfoto zuerst, richtig), 2 doppelt gezählt | 22 eigener Bon und erkannt (18 sicher, 4 möglich), 2 angehängt (Teilfoto zuerst, richtig) |
| Lesefehler künstlich eingesetzt (Uhrzeit, Summe, Preis, Datum, Nummer, Händler) | 28 | 17 | 28 (25 sicher, 3 möglich) |
| Verschiedene Bons (Falsch-Positive) | 334 | 0 | 0 |
| Zweiter Einkauf mit gleichem Inhalt, verschiedene Uploads | 27 | 0 | 6 „möglich“: 10 min später, nur eine Ziffer der Uhrzeit anders, ohne Bon-Nummer |
| Zweiter Einkauf mit gleichem Inhalt, im selben Upload | 27 | 27 angehängt (Einkauf verschwand) | 0 angehängt |

Die 6 „möglich“ sind der Preis dafür, eine verlesene Ziffer der Uhrzeit zu verzeihen: Ohne Bon-Nummer
ist ein identischer Einkauf 10 Minuten später nicht von einer verlesenen Uhrzeit zu unterscheiden.
Mit verschiedenen Bon-Nummern, mehr als einer anderen Ziffer (morgens/abends, 23 min später) oder
verschiedenen Summen wird nichts gemeldet.

**Mehr Merkmale lesen?** Uhrzeit mit Sekunden, Kassen- oder Bediener-Nummer, Terminal-ID,
Trace-/Beleg-Nummer und TSE-Signaturzähler stehen meist im unteren Teil (Zahlung, TSE), den die Fotos
oft abschneiden; TSE-Nummern wurden auf 0 von 3 Fotos gelesen. Summe, Datum und Uhrzeit waren in der
Messung stabil und genügen zusammen mit den Zeilen. Das Lese-Schema bleibt deshalb unverändert
(Prompt-Balance, AGENTS.md). Erst wenn echte Zweitfotos Fälle zeigen, die nur so zu trennen sind,
mit Messung ergänzen; am ehesten die Sekunden der Uhrzeit (der Prototyp las sie ungefragt mit).

Prototypen: `data/eval/prototypen/duplikate-datum/` (`exif.ts`, `dhash.ts`, Modelltests); Varianten,
Fotos und Lesungen der Messung: `data/eval/duplikate/`.

## 6. Fremdwährung

`currency` lesen, Beträge in Belegwährung speichern (dann stimmt die Summenprüfung). Nicht-Euro
zählt nicht mit und steht auf „Nachsehen“: „Beträge in CZK – bitte den abgebuchten Euro-Betrag
eintragen“. Danach werden die Positionen anteilig umgerechnet (`convertToEuro`, centgenau,
Originalwerte bleiben gespeichert). Kein Wechselkursdienst.

## 7. Status „wird eingeordnet“

`worker.ts` setzt das Foto heute vor dem Einordnen auf „fertig“. Bei einem Neustart in diesem
Fenster bleiben die Positionen dauerhaft ohne Kategorie (echter Datenfehler). Lösung: Status
`classifying` in derselben Transaktion wie `attachPhoto`; der Worker nimmt danach das älteste
Foto mit `queued` oder `classifying` und ordnet nur noch offene Positionen ein. Warteschlange
zeigt „Wird eingeordnet …“, `/queue` liefert `busy`, die Prüfliste blendet diese Positionen aus.

Gemeinsam mit 4–6: `receiptStatus` liefert eine Liste von Gründen (`pending`, `duplicate`,
`foreign_currency`, `no_items`, `no_total`, `sum_mismatch`, `date_missing`, `date_uncertain`,
`date_implausible`); `status` und `statusReason` bleiben für die bestehende Oberfläche.

## 8. Datenbank-Migrationen

Heute gibt es keine Migrationen (`CREATE TABLE IF NOT EXISTS`). Die Abschnitte 2–7 brauchen
Schemaänderungen an einer Datenbank, in der schon echte Daten des Besitzers liegen können.

- `server/migrations.ts`: nummerierte Schritte `{ version, name, up(db) }`; der Stand steht in
  `PRAGMA user_version`. Schritt 1 ist das heutige Schema (bestehende Datenbanken werden als
  Version 1 erkannt).
- Vor dem ersten ausstehenden Schritt eine Sicherung mit `VACUUM INTO
  'data/backups/haushaltsbuch-v<alt>-<Zeit>.sqlite'`.
- Jeder Schritt in einer Transaktion; schlägt er fehl, startet der Server nicht und nennt die
  Sicherung.
- Der Kategorien-Seed wird selbst eine Migration (Abgleich per `key`), damit neue Kategorien
  auch in bestehenden Datenbanken ankommen.
- `openDatabase(path)` ohne Abhängigkeit von `config`, damit Migrationen mit einer
  In-Memory-Datenbank getestet werden können (`server/migrations.test.ts`).
- Die Tabelle `sessions` aus `auth.ts` wird Teil des Basisschemas.

## 9. Bewertungswerkzeug und Testdaten

Jede Änderung an Prompt, Modell oder Logik wird künftig gemessen, nicht geschätzt.

- `scripts/eval-extraction.ts` (`run --variant … --max-calls N`, `score`) ruft dieselbe
  Funktion wie die App auf; dafür nehmen `extractReceipt` und `classifyItems` Modell und
  Optionen als Parameter. `score` wertet gespeicherte Läufe ohne neue Aufrufe aus.
- `server/eval-score.ts` mit Tests: Zeilenzuordnung, Namensklassen (richtig aufgelöst / ehrlich
  roh / erfunden), Kosten.
- `scripts/eval-classify.ts`: Vorschläge des Modells gegen Bestätigungen des Nutzers, Fehlerquote
  je Schwelle. Pflicht vor jedem Modellwechsel.
- Testdaten **außerhalb des Repositorys** in `EVAL_DIR` (Standard `data/eval/`): `fotos/`,
  `erwartet.json` (geprüfte Summen und alle 180 Preise), `wahrheit.json` (150 Zeilen mit Bon-Text,
  richtigem Namen und Sicherheitsstufe), `runs/`. Das Format wird in `docs/` beschrieben.
- Neue Mock-Dateinamen: `rabatt`, `doppelt`, `ohnedatum`, `datum6`, `langsam`; die Tabelle in
  AGENTS.md wird ergänzt.

## 10. Oberfläche

**Positionen-Seite und Detailseite: vom Besitzer am 2026-11-28 abgenommen, so wie in der
Vorschau gezeigt** (damit gelten die Entscheidungen 13–16 in Abschnitt 12 wie dort umgesetzt).

Ausführlicher Plan: `data/eval/prototypen/oberflaeche/plan.md`. Dazu gab es eine klickbare Vorschau (nicht im
Repository) im damaligen Stil: Positionen-Seite mit Filtern, Schnellabfragen und Gruppen, Detailseite mit Korrektur,
jeweils am Handy und am Desktop. Es ging um Aufbau und Bedienung, nicht um das Aussehen.

**Eine Seite „Positionen“** unter `/positionen?von&bis&kat&haendler&suche&min&max&nur&produkt&gruppe&sort`.
Die Kategorieansicht ist dieselbe Seite mit `kat=<id>`; Einstieg über Kategorien und Produkte im
Dashboard. Der ganze Zustand steht in der Adresse (Zurück, Neuladen und Lesezeichen funktionieren).

- Kopf: Titel (Kategorie mit Farbfeld), Zeitraum (dieselbe Auswahl wie im Dashboard), Summe der
  Auswahl in einer Zeile mit Anzahl, Anteil an allen Ausgaben, „durch Rabatte gespart“ und
  Vergleich zum Vormonat (nur wenn es dort Daten gibt).
- Schnellabfragen als Knöpfe: „Teuerste dieses Jahr“, „Häufigste Produkte“, „Größte Ersparnis“,
  „Offen oder unsicher“; nochmal antippen nimmt sie zurück.
- Filter: Kategorien (Mehrfachauswahl, mit Zählern), Händler, Betrag von/bis, Besonderheiten
  (unklassifiziert, unsicher gelesen, mit Rabatt, Bon ohne Datum), Suche; aktive Filter als
  entfernbare Chips. Ansicht: einzeln, nach Produkt oder nach Händler gruppiert.
- Handy (390 px): Filter klappen auf, die Tabelle wird per CSS zu Zeilen (Name und Betrag, darunter
  Händler und Datum, „statt 6,99 €“ bei Rabatt) – keine seitlich scrollende Tabelle. Desktop ab
  1100 px: Filterspalte links, echte Tabelle mit sortierbaren Spaltenköpfen (`aria-sort`) und
  Summenzeile.
- Produktansicht: gleiche Bon-Texte zusammengefasst (Stück, Ø-Preis, Spanne, Summe), darunter die
  Preisentwicklung.

**Detailseite** `/positionen/:id`: Zurück zur Herkunftsliste und Blättern („4 von 19“); „Auf dem
Bon“ mit Bon-Text, eingerückten Rabatten und „Bezahlt“; Händler, Datum, Menge, Lesestatus; Link zum
Bon; Kategorie als große Auswahlfelder mit Farbfeld und Namen; „Für diesen Bon-Text merken“ mit
Erklärung, was passiert (auch wie viele frühere Käufe umgestellt werden); Speichern per Knopf mit
Rückmeldung und „Nächste Position“; Liste „Gleicher Bon-Text“ mit früheren Käufen; Foto rechts
(Desktop) bzw. unten.

**Technik:** `GET /api/items?from&to` liefert alle Positionen des Zeitraums, gefiltert wird im
Browser (ein Jahr ≈ 2 MB, gezippt ≈ 250 KB; Filter und Zähler reagieren sofort). `GET
/api/items/:id`, `PATCH /items/:id` mit `applyToSameText`. Filter- und Gruppierlogik in
`shared/positions.ts` mit Tests (Test-Befehl wird `bun test ./server ./shared`). Der Zeitraum lebt
heute nur im Zustand von `Dashboard.tsx` und geht beim Seitenwechsel verloren; künftig
`web/src/period.ts` mit `usePeriod()` über die Adresse. `/stats` gruppiert Produkte nach `rule_key`.

**Erste Version:** Positionen-Seite mit allen Filtern, Adress-Zustand, Einstiegen, Detail mit
Korrektur, Schnellabfragen, Produktgruppen. Später: Händler- und Monatsgruppierung,
Preisdiagramm, Vorjahresvergleich. Nur auf Nachfrage: CSV-Export, gespeicherte Ansichten.

**Umgesetzt (Phase 5, 2026-11-28)** wie in der Vorschau, im Aussehen von V1 (docs/DESIGN.md).
Abweichungen und Ergänzungen:

- Die Händler-Gruppierung ist schon dabei (dieselbe Gruppierlogik wie für Produkte, Spalten
  Positionen, Bons, Anteil, Summe). Monatsgruppierung, Preisdiagramm und Vorjahresvergleich fehlen;
  beim Drill-down auf ein Produkt steht statt des Diagramms eine Kennzahl-Zeile (Stück, Ø pro
  Stück, Spanne, zuletzt).
- Am Handy steht der Umschalter „Übersicht | Positionen“ in der Zeile mit dem Blättern des
  Zeitraums, statt des Schriftzugs „Haushaltsbuch“ (auch in der Übersicht).
- Schnellabfragen als große Rahmenknöpfe wie in V1 (mit Zähler bei „Größte Ersparnis“ und
  „Offen oder unsicher“); am Handy ohne Beschreibung. Filter-Einträge sind Filter-Chips mit
  Zählern statt Checkboxen; Kategorien als Chips in der Kategoriefarbe.
- Tabelle mit den V1-Spalten Datum, Händler, Position (mit Bon-Text), Kategorie, Lesung, Rabatt,
  Betrag (mit „statt …“); statt einer Tabellen-Fußzeile die invertierte Leiste „Summe der
  Auswahl“ (vor Rabatt, Rabatte, bezahlt). Die Liste zeigt erst 100 Zeilen.
- Pfand und Leergut sind keine Positionen; Pfand am Artikel steht dort als „+ 1,50 € Pfand“ und im
  Detail. Ein Rabatt ohne Artikel (Bezug offen) ist eine eigene, unklassifizierte Position; seine
  Detailseite verweist auf die Prüfliste. Bon-Rabatte (Coupon) sind anteilig im Betrag und im
  Detail als „Anteil am Rabatt auf den Einkauf“.
- Detail ohne Herkunftsliste: Zurück zu „Alle Positionen“ im Monat der Position, Blättern in den
  Zeilen desselben Bons („2 von 4 auf dem Bon“). Den Pfeil je Zeile auf der Bon-Seite gibt es noch
  nicht (Receipt.tsx wird parallel in Phase 3 geändert).
- „Kategorie speichern“ ist nur aktiv, wenn eine andere Kategorie gewählt ist. „Merken“ ist
  vorausgewählt, bei „Sonstiges“ nicht. Merken stellt alle anderen Käufe mit demselben Bon-Text
  um (`applyToSameText`); sie folgen dann der Regel (`category_source = rule`).
- Vergleich mit dem Vormonat mit dem Betrag des Vormonats in Klammern, nur wenn beide Monate
  Ausgaben haben.

**Redesign:** Drei Stilrichtungen auf einer Design-Leinwand (nicht im Repository), je mit Handy-Auswertung,
Handy-Bon und Desktop-Positionen. Quelldateien in `data/eval/prototypen/redesign/`.

| Richtung | Leitidee | Schrift | Aufwand |
| --- | --- | --- | --- |
| A · Bonrolle | Die App ist selbst eine Kassenrolle: Papierstreifen mit Abrisskante auf stempelkissenblauem Grund, Summen in Nadeldrucker-Ziffern, Prüfungen als Stempel, Filter als Kassentasten. | Doto (nur Summen), Martian Mono | mittel bis hoch, 2–3 Tage |
| B · Kassensturz | Der Monat als Plakat: riesige schmale Zahlen, Kategorien als Farbflächen, 3-px-Linien, einziger Akzent Signalgelb. | Archivo (variable Breite) | gering, 1–2 Tage |
| C · Prüfstand | Dunkles Profi-Werkzeug: jede Zahl zeigt ihren Nachweis (Abgleichtabelle, Prüfbalken), Lupe und Übersicht auf dem Foto, dicht und tabellarisch. | Chivo, Chivo Mono | mittel, 2–3 Tage |

**Entscheidung des Besitzers (2026-11-28): Richtung B, A und C verworfen.** Vorgaben für die
Verfeinerung: bunte Farben nur für Kategorien, alles andere Schwarz/Weiß/Grau (Status über Form,
Symbol und Text: „Summe stimmt“ als schwarzer Block, „unsicher“ gestrichelt mit „?“, „Datum
fehlt“ als Umriss mit „!“); Monospace- oder DIN-artige Schrift; Hell und Dunkel; **keine Google
Fonts**, alle Schriften selbst gehostet (später unter `web/public/fonts/`). Vier Varianten auf
der Leinwand: V1 Helix Mono, V2 JetBrains Mono, V3 Barlow Semi Condensed + JetBrains Mono, V4
Geist Mono (mit Prüfstempel). Kategorienpalette Hell/Dunkel mit geprüftem Kontrast (≥ 5,2:1).
Schriftdateien (OFL 1.1) in `data/eval/prototypen/redesign/fonts/`. Helix Mono ist eine Ableitung
von JetBrains Mono.

Die Farbtokens je Richtung stehen im Bericht des Agenten und in den Artboards. Für alle gilt:
Kategoriefarben liegen heute in der Tabelle `categories`, eine neue Palette braucht eine Migration
(Abschnitt 8). Die Markierungen auf den Fotos sind von Hand gesetzte Vorschläge für die
geplante Markierung direkt auf dem Foto, keine App-Daten. Die Entwürfe zeigen noch das alte
Kategorien-Set und die Lesewerte vor Prompt v3.

## 11. Reihenfolge der Umsetzung

Jede Phase endet mit `bun run typecheck`, `bun run test`, `bun run build`, einem Blick im
Browser (390 px und Desktop) und einem Commit.

0. **Grundlagen:** Migrationen (8), Status „wird eingeordnet“ (7), Bewertungswerkzeug (9).
1. **Lesen:** Schema v3 mit allen neuen Feldern, gpt-6.1-terra `low`, Nachlesen mit astra,
   Mock. Vorher und nachher mit dem Bewertungswerkzeug messen.
2. **Zeilenarten und Kategorien:** `linkLines`/`attributeAmounts` aus dem Prototyp, neues
   Kategorien-Set, Klassifizierer `both`, Bestand migrieren, Prüfliste mit Vorschlägen.
   **Umgesetzt** (Migrationsschritt 4, `server/lines.ts`, `server/relink.ts`). Gemessen mit
   `scripts/eval-classify.ts` (Variante `both-luna`, Namen aus dem Leselauf, 2 Läufe auf 121
   Artikelzeilen der 7 echten Bons plus 6 des erzeugten Bons): Vorschlag 254/254 richtig,
   242 automatisch, davon 0 falsch, 12 offen mit richtigem Vorschlag (davon 4 echte
   „Sonstiges“). Die 5 Pfandzeilen der früheren 126 werden nicht mehr eingeordnet. Ganzer Ablauf
   in der App mit echten Modellen (8 Fotos in einem Upload): 8 Bons, alle Summen stimmen, alle
   17 Rabatt-/Pfand-/Leergutzeilen verknüpft (am Foto geprüft), 120 von 127 Artikeln
   automatisch und richtig, 7 offen mit richtigem Vorschlag, „durch Rabatte gespart“ 8,75 €.
   Abweichungen vom Plan: Prüfreihenfolge in `linkLines` wie in Abschnitt 2 (ein vom Modell
   genannter, weiter entfernter Artikel zählt erst nach der Rechnung mit den Nachbarn); der
   gelernte Aufbau des Händlers ist vorbereitet, aber noch nicht gespeichert. Das Gebäck vom
   Bäcker, das in Phase 1 mit 0,82 in Obst & Gemüse landete, kommt mit Händlerart jetzt in
   Backwaren (0,99).
3. **Datum, Duplikate, Währung:** Bon-Status mit Gründen, Prüfen-Tab auch für Bons.
   **Umgesetzt** (Migrationsschritt 5, `server/checks.ts`, EXIF-Parser heute in `shared/exif.ts`, Logik in
   `server/logic.ts`, Oberfläche in `web/src/receipt-checks.tsx`), mit den Empfehlungen aus
   Abschnitt 12, Punkte 9–12. Ein Lauf mit echten Modellen (8 Fotos, dazu eine bytegleiche Datei
   und eine beschnittene, neu kodierte Kopie): Datei übersprungen, Kopie sicher doppelt und nicht
   mitgezählt; die Tankquittung druckt Euro und Kronen, gelesen wurde `EUR` und das Datum mit
   „?“ für die abgeschnittene erste Ziffer, also drei Lesarten (06./16./26.); die zwei Bons ohne
   Datum zählen geschätzt. Fremdwährung ist nur mit dem Mock geprüft (keine echte Quittung nur in Kronen).
   Abweichungen vom Plan: Ein einstelliger Tag ergibt auch den 3x. (wenn es ihn gibt);
   „möglicherweise doppelt“ nie bei zwei verschiedenen Bon-Nummern; meldet das Modell selbst
   `uncertain`, bleibt das Datum unsicher, auch wenn nur eine Lesart übrig bleibt; bei Altbestand
   ohne gedruckten Datumstext (vor Schema v3) wird keine abgeschnittene Ziffer erkannt.
4. **Redesign:** Stilrichtung wählen, Design-Tokens in `styles.css`, bestehende Seiten umstellen.
5. **Positionen-Seite und Detailseite** im neuen Stil. **Umgesetzt** (`server/items.ts`,
   `shared/positions.ts`, `web/src/period.ts`, `web/src/pages/Positionen.tsx`,
   `PositionDetail.tsx`; Abweichungen in Abschnitt 10). Geprüft mit dem Mock und einer Kopie der
   Testbetrieb-Datenbank in headless Chromium (390 und 1440 px, hell und dunkel): Summe aller
   Positionen im November = Ausgaben der Auswertung (655,40 €, gespart 12,60 €), Filter,
   Schnellabfragen, Gruppen, Sortierköpfe, Suche, Zurück, Neuladen, Blättern, Speichern mit
   „merken“. Nicht auf einem iPhone geprüft.

Phasen 1–3 hängen am Lese-Schema und werden deshalb nacheinander gebaut; 4 kann parallel zu 2–3
laufen, 5 braucht 2 (Rabatte, Kategorien) und 4.

## 12. Entscheidungen für den Besitzer

Empfehlung jeweils zuerst. **Stand 2026-11-28:** Der Besitzer hat die Umsetzung des ganzen
Plans beauftragt, ohne die Punkte 1–12 einzeln zu beantworten. Umgesetzt wird deshalb jeweils
die Empfehlung (die erste Option); wer davon abweichen will, ändert es danach. Punkt 17 ist
entschieden: Richtung B in der Variante **V1 mit Helix Mono**.

1. **Lesen:** gpt-6.1-terra plus Nachlesen mit astra bei Auffälligkeiten (≈ 1,2–2 ct/Bon) –
   oder immer astra (≈ 10 ct/Bon, ≈ 4 $/Monat bei 40 Bons) – oder terra allein.
2. **Vermutete Namen:** anzeigen mit Kennzeichnung „vermutet“ (≈ 70 % richtig) – oder den
   Bon-Text zeigen und die Vermutung nur als Vorschlag.
3. **Pfand und Leergut:** eigener Saldo, zählt nicht als Ausgabe – oder beim Getränk – oder
   eigene Kategorie.
4. **Rabatt auf den ganzen Einkauf:** anteilig verteilen – oder eigener Posten.
5. **Kategorien:** Babynahrung und Babywasser unter „Baby & Kind“ – oder unter Lebensmittel;
   Bereichsname „Weitere Ausgaben“; Tabak allein (nicht „Tabak & Alkohol“); weitere Kategorien
   (Kleidung, Tierbedarf, Apotheke) erst, wenn sie vorkommen; Verwaltung eigener Kategorien
   später.
6. **Einordnen:** `CLASSIFIER=both` – oder nur gpt-6-luna.
7. **Sonstiges** nie automatisch vergeben und standardmäßig nicht merken – ja/nein.
8. **Bestehende Sonstiges-Positionen:** über die Prüfliste neu vorlegen – oder automatisch
   umordnen.
9. **Duplikate:** exakt gleiche Datei überspringen mit Hinweis – oder vorher fragen; „möglicherweise
   doppelt“ nicht mitzählen, bis geklärt – oder mitzählen.
10. **Datum:** Bons mit geschätztem Datum mitzählen – oder ausblenden, bis bestätigt;
    einstelliger Tag gilt als verdächtig (kostet bei manchen Auslandsbons einen Tipp).
11. **Fremdwährung:** Euro-Betrag vom Kontoauszug von Hand eintragen – oder Kurse aus dem Netz.
12. **Prüfen-Tab** zeigt auch Bons (Datum, Duplikat, Währung) – der Zähler in der Navigation
    bedeutet dann mehr als heute.
13. ~~Positionen am Handy~~ – entschieden mit der Vorschau: Umschalter „Übersicht | Positionen“
    unter dem Tab „Auswertung“.
14. ~~„Merken“ in der Detailseite~~ – entschieden: stellt auch frühere Käufe mit gleichem Bon-Text
    um, die Anzahl steht vorher im Erklärtext.
15. ~~Kategorie ändern~~ – entschieden: Speichern per Knopf.
16. ~~Einstieg über eine Kategorie~~ – entschieden: neueste Positionen zuerst.
17. ~~Stilrichtung~~ – entschieden: B, Variante V1 (Helix Mono, neutrale Grautöne, 2-px-Linien).

## 13. Was noch nicht geprüft ist

- Alles mit nur 7 echten Bons, meist von Discountern; je Variante 1–2 Läufe.
  Referenz und Hinweistexte entstanden mit Kenntnis dieser Bons, die Werte sind eher optimistisch.
- Tankquittung: Ob der 6. oder der 16. des Monats gedruckt ist, weiß nur der Besitzer; die
  Referenz nimmt den 16. an.
- „Rabatt bezieht sich auf die Zeile danach“, Coupons, Leergut und Pfandbon auf echten Bons;
  Rabatte an der Schnittkante zweier echter Fotos (nur als Logiktest).
- Nachlesen mit astra als Ablauf; `promptCacheOptions: explicit`; echte iPhone-Auflösung.
- iPhone: EXIF und `lastModified` aus Safari, Kamera-Knöpfe, ob dieselbe Aufnahme zweimal
  bytegleich ankommt.
- Lokale Modelle für das neue Schema.
- Duplikate: nur mit erzeugten Zweitfotos (sharp) von 4 Bons gemessen, nicht mit echten zweiten
  Handyfotos (anderer Schattenwurf, Knicke, Glanz, Thermopapier verblasst). Verlesene Uhrzeiten,
  Summen und Preise wurden nur künstlich eingesetzt. Keine Messung mit Bons von Kartenzahlung oder
  mit gelesener TSE-Nummer.

## 14. Ausgeschlossene Positionen und Bons

Hintergrund (Besitzer, 2026-11-28): Mehrere Personen führen das Haushaltsbuch gemeinsam. Manche
Positionen sind persönliche Ausgaben einer Person (Beispiel: gemeinsam getankt, eine Geschenkkarte auf
demselben Bon ist ein privater Kauf). Solche Positionen und ganze Bons sollen sich aus der Abrechnung
nehmen lassen.

**Entscheidungen des Besitzers (2026-11-28):**

1. Einzelne Positionen bekommen die eigene Kategorie **„Ausgeschlossen“** (eine einzige, nicht
   pro Person).
2. Ein **ganzer Bon** wird über einen **Schalter am Bon** ausgeschlossen („Ganzen Bon
   ausschließen“). Die Kategorien der Positionen bleiben erhalten; der Bon zählt nicht mit; ein
   Klick nimmt es zurück, auch für später angehängte Fotos.
3. „Ausgeschlossen“ wird **nie gemerkt**: keine Regel, kein „Für diesen Bon-Text merken“, kein
   „Gleiche Bon-Texte umstellen“. Jede Position wird einzeln ausgeschlossen.
4. Auffindbar bleibt Ausgeschlossenes **im Bon-Detail** (ausgegraut, mit Kennzeichen), auf der
   **Positionen-Seite nur über den Filter „Ausgeschlossen“** und über eine **Hinweiszeile in der
   Auswertung** („Ausgeschlossen: 50,00 € (1 Position)“ mit Link), die in keine Summe und kein
   Diagramm eingeht.

**Regeln:**

- Kategorie mit `key = 'ausgeschlossen'` und eigenem Bereich `area = 'excluded'` (Gruppe „Nicht im
  Haushaltsbuch“ in jeder Kategorieauswahl). Keine Kategoriefarbe: graue, schraffierte Fläche
  (Status nie nur über Farbe). Das Modell bekommt sie nie zur Auswahl und vergibt sie nie.
- Ausgeschlossene Positionen zählen nirgends: Gesamtsumme, Kategorien, Bereiche, Monatsdiagramm,
  häufigste Produkte, Positionen-Seite (Summen, Zähler, Schnellabfragen), Vormonatsvergleich,
  „Ø pro Bon“. Ein ganz ausgeschlossener Bon (Schalter, oder alle Artikel ausgeschlossen) zählt
  auch nicht als Bon.
- **Rabatte und Pfand gehen mit ihrem Artikel:** Ein Rabatt auf einen ausgeschlossenen Artikel
  ist mit ausgeschlossen (auch nicht in „durch Rabatte gespart“), Pfand eines ausgeschlossenen
  Artikels fällt aus dem Pfand-Saldo. Der Anteil eines Coupons auf den ganzen Einkauf, der auf
  ausgeschlossene Artikel fällt, ist mit ausgeschlossen. Gerechnet wird nach `attributeAmounts`,
  damit Bon-Rabatte richtig verteilt sind.
- Die Summenprüfung eines Bons („Summe stimmt“) vergleicht weiter **alle** Zeilen mit der
  gedruckten Summe. Der Bon zeigt zusätzlich „davon ausgeschlossen x € · im Haushaltsbuch y €“.
- Ausgeschlossene Positionen müssen nie eingeordnet werden und erscheinen nicht in der
  Prüfliste (auch nicht bei „Sonstiges neu prüfen“). Ein ausgeschlossener Bon erscheint nicht
  unter „Bons nachsehen“ (Datum, Duplikat, Währung), bleibt aber in der Bon-Liste mit Kennzeichen
  „ausgeschlossen“.
- Eine gemerkte Regel überschreibt eine ausgeschlossene Position nie; Positionen mit
  `category_source = 'user'` bleiben ohnehin unberührt.

**Oberfläche:** Knopf „Ausschließen“ / „Wieder einbeziehen“ direkt an jeder Zeile im Bon-Detail,
in der Prüfliste und im Positions-Detail (dort ohne „merken“); Schalter „Ganzen Bon ausschließen“
im Bon-Detail; Kennzeichen in Bon-Liste und Warteschlange; Filter „Ausgeschlossen“ auf der
Positionen-Seite (Standard: ausgeblendet); Hinweiszeile in der Auswertung.

**Technik:** Migrationsschritt 6 (Kategorie per `syncCategories`, `receipts.excluded`). Eine
zentrale Stelle entscheidet, was zählt (Bon-Bedingung wie `COUNTED_SQL` plus Artikel-Bedingung
nach `attributeAmounts`), damit keine Ansicht das Ausschließen vergisst. Tests prüfen, dass
Auswertung, Positionen-Seite und Bon-Anzeige dieselben Summen liefern.

**Stand (2026-11-28): umgesetzt.** Die zentrale Stelle ist `server/counting.ts` (Zeilen laden,
`receiptExclusions`, `statsFor`) mit `attribute` in `server/lines.ts`; Einzelheiten in
docs/ARCHITEKTUR.md („Was zählt“). Migrationsschritt 6 ersetzt die Spalte `categories.area`, damit
der Bereich `excluded` erlaubt ist (IDs, Regeln und Kategorien der Positionen bleiben), legt
„Ausgeschlossen“ an (`CATEGORIES_V3`), ergänzt `receipts.excluded` sowie
`items.category_before_exclusion`/`source_before_exclusion` und zwei Trigger, mit denen die
Regeltabelle „Ausgeschlossen“ ablehnt. Eigene Entscheidungen, wo der Abschnitt nichts sagt:

- „Wieder einbeziehen“ gibt einer Position die Kategorie (und deren Herkunft) von vor dem
  Ausschließen zurück; dafür die zwei Spalten an `items`. Gab es keine, ist sie wieder offen.
- Ein Bon, dessen Artikel alle ausgeschlossen sind, ist „ganz ausgeschlossen“ wie mit dem Schalter:
  Leergut, offene Rabatte, Pfand ohne Artikel und Bon-Rabatte gehen dann mit.
- „davon ausgeschlossen x €“ im Bon enthält das Pfand ausgeschlossener Artikel (x + y = Zeilen-Summe,
  angezeigt als „mit 1,50 € Pfand“); die Hinweiszeile der Auswertung und die Positionen-Seite
  rechnen wie immer ohne Pfand.
- Trennen vererbt den Schalter an den neuen Bon, Zusammenführen behält ihn, wenn einer der beiden
  ausgeschlossen war.
- Bei mehreren gleichen Bon-Texten in der Prüfliste heißt der Knopf „Einzeln ausschließen“ und
  öffnet eine Liste der Käufe; `/review/assign` lehnt „Ausgeschlossen“ ab.
- Im Bon-Detail fehlen die Knöpfe an den Zeilen, solange der Schalter am Bon an ist; der Zeilenfilter
  bekommt „Ausgeschlossen n“.

Geprüft auf einer Kopie der echten Datenbank (Mock, ohne Modellaufrufe): November 612,40 € →
562,40 € nach Ausschließen der privaten Position (50,00 €), ihre Kategorie sinkt um genau diesen Betrag, der Bon
zeigt „davon ausgeschlossen 50,00 € · im Haushaltsbuch 61,30 €“, „Summe stimmt“ bleibt;
ganzer Bon aus und wieder ein ergibt dieselbe Auswertung. Nicht auf einem iPhone geprüft.

## 15. Gesundheit: Bevorzugt, Nicht bevorzugt, Ignoriert

Wunsch und Entscheidungen des Besitzers (2026-11-29): Ihm geht es nur um **bevorzugt / nicht
bevorzugt**; die drei Einstufungen heißen in der Oberfläche **Bevorzugt**, **Nicht bevorzugt** und
**Ignoriert**, nicht um einen Nutri-Score und nicht um mehrere Stufen. Kein Verarbeitungsgrad (der
erste Entwurf mit Grundnahrung/Alltag/Naschen und NOVA-Stufen ist damit verworfen; er lag als Vorschau vor,
nicht im Repository).

- **Nicht bevorzugt:** Süßigkeiten, Schokolade, Gummibärchen, Kekse, süßes Gebäck und Kuchen, Eis,
  Chips und salzige Snacks, Süßgetränke, Limonade, Cola, Energydrinks, gesüßte Fruchtsaftgetränke,
  **Alkohol**.
- **Bevorzugt:** alle übrige Nahrung, auch Brot, Brötchen, Toast, Käse, Wurst, Kaffee, Saft ohne
  Zuckerzusatz.
- **Ignoriert:** keine Nahrung (Drogerie, Haushalt, Tanken, Tabak, Kleidung, Tierfutter),
  **Babynahrung** und alles, was der Nutzer von Hand auf „Ignoriert“ stellt. Der Besitzer will
  „generell eine Möglichkeit, aus diesen beiden Kategorien Dinge auszuschließen“.
- Positionen mit der Kategorie „Ausgeschlossen“ (Abschnitt 14) zählen auch hier nie.

**Kennzahl:** Anteil „nicht bevorzugt“ (und „bevorzugt“) an den bewerteten Lebensmittel-Ausgaben;
Rabatte zählen beim Artikel, Pfand nie. „Ignoriert“ wird getrennt mit Betrag gezeigt.

**Woher:** ein Feld `health` (`preferred` / `not_preferred` / `unrated`) im **selben**
Einordnungs-Aufruf mit gpt-6-luna, dazu `productType` (Abschnitt 16); kein zusätzlicher Aufruf pro
Bon. Korrektur pro Position mit drei Knöpfen, „Für diesen Bon-Text merken“ wie bei Kategorien
(Regel per `rule_key`). Vorhandene Bons einmalig per Knopf nachtragen (geschätzt < 1 ct).
Vor dem Einschalten Genauigkeit messen: Referenz aus
`data/eval/prototypen/gesundheit/referenz.json` (Naschen → nicht bevorzugt, Grundnahrung und Alltag →
bevorzugt, Babynahrung und keine Nahrung → Ignoriert); die Kategorien dürfen dabei nicht
schlechter werden.

**Seite `/gesundheit`:** zwei große Anteile (bevorzugt / nicht bevorzugt), Balken, Verlauf der
letzten Monate, Aufteilung nach Kategorie, „am meisten nicht bevorzugt“, Ignoriertes getrennt,
Einstieg in die Positionen-Seite mit Filter. Teaser in der Übersicht. Stufen ohne Farbe (Schwarz,
Grau, Raster), bunt bleiben nur Kategorien.

**Gemessen (2026-11-29)** mit `scripts/eval-classify.ts` auf den 8 Testbons (127 Artikel, Namen aus dem
Leselauf `terra-nachlesen`), Gesundheit und Produktart im selben gpt-6-luna-Aufruf, Decisions wie bisher
als Gegenprobe. Referenz: `referenz.json` umgesetzt (Naschen → nicht bevorzugt, Grundnahrung und Alltag →
bevorzugt, Babynahrung und keine Nahrung → ignoriert), von Hand geprüft: Saft ohne Zuckerzusatz
nur bevorzugt; vier Grenzfälle mit beiden Werten zulässig (Fruchtjoghurt, süßes Gebäck vom Bäcker,
ein Hörnchen, ein Knäckebrot-Snack). Gespeichert in `wahrheit.json` (`health`, `productGroup`; vorher
`wahrheit.vor-gesundheit.json`).

| | vorher (`both-luna`, 2 Läufe vom 28.11.) | nachher (`both-luna-gesund`, 2 Läufe) |
| --- | --- | --- |
| Kategorie Top-1 richtig | 254/254 | 254/254 |
| automatisch zugeordnet, davon falsch | 242, 0 | 242, 0 |
| offen (Vorschlag richtig) | 12 (12) | 12 (12) |
| Sprachmodell allein Top-1 | 253/254 | 254/254 |
| Gesundheit zulässig | – | 254/254 (253 genau die beste Einstufung) |
| Verwechslung bevorzugt ↔ nicht bevorzugt außerhalb der Grenzfälle | – | 0 |
| Anteil „nicht bevorzugt“ (Bon-Preise) | Referenz 12,5 % | 13,7 % und 12,5 % |
| Produktart gesetzt, ohne Ziffern | – | 254/254 |
| gleiches Produkt → gleicher Begriff (18 Produkte mit mehreren Käufen) | – | 16/18 und 17/18 |
| Kosten Sprachmodell je Bon | ≈ 0,05 ct (Prototyp, Abschnitt 3) | 0,068 ct (davon ≈ 470 Denk-Tokens) |
| Kosten je Bon mit Decisions | – | 0,17 ct |

Abweichende Produktarten: „Körniger Frischkäse“ | „Frischkäse“ (ein Lauf), „Brötchen“ | „Weizenbrötchen“
(beide Läufe). Zwischen den Läufen wechselten einzelne Begriffe („Gemüse“ / „Gemüsesortiment“, „Lachs mit
Topping“ / „Lachsfilet“); dagegen stehen in der App die 50 häufigsten schon verwendeten Produktarten im
Prompt (in der Messung nicht, sie beginnt ohne Bestand). Nachtragen (`rateItems`, ohne Kategorien-Liste,
Kategorie als Zusammenhang): 127/127 zulässig, 0,333 ct für 8 Bons (≈ 0,04 ct je Bon). Messung zusammen
3,0 ct. Läufe in `data/eval/runs-einordnen/both-luna-gesund/`.

**Stand (2026-11-29): Grundlage umgesetzt.** Migrationsschritt 9 (`items.health` mit `preferred` /
`not_preferred` / `ignored`, `health_source`, `product_type`; `rules` ohne Pflicht-Kategorie, mit `health`
und `product_type`), Einordnen und Nachtragen (`server/health.ts`, `rateItems`), `GET /health`,
`POST /health/fill`, `PATCH /items/:id` mit `health`, Filter `gesund=bevorzugt|nicht|ignoriert|offen` auf der
Positionen-Seite, Knopf „Gesundheit und Produktart nachtragen (N Bons)“ auf der Seite „Gesundheit“ und in
„Prüfen“. Namen in der Oberfläche (Besitzer, 2026-11-29): „Bevorzugt“, „Nicht bevorzugt“, „Ignoriert“.
**Stand (2026-11-29): Seite „Gesundheit“ umgesetzt** wie in der Vorschau, nur zweistufig: zwei große
Anteile, Balken, Zeilen mit Link auf die Positionen-Seite, „Ignoriert“ und „Noch nicht eingestuft“ getrennt
mit Betrag, Verlauf der letzten sechs Monate, „Nach Kategorie“, „Am meisten nicht bevorzugt“, „So wird
eingestuft“, Leerzustand mit Nachtrag-Knopf; Teaser in der Übersicht. Ändern lässt sich die Einstufung im
Positions-Detail (drei Knöpfe und „Für diesen Bon-Text merken“), im Bon-Detail an jeder Artikelzeile und in
der Liste „Am meisten nicht bevorzugt“ (Auswahl direkt an der Zeile, der Name öffnet das Detail). Geprüft
nur in headless Chromium (390 und 1440 px, hell und dunkel) mit dem Mock und einer Kopie der echten
Datenbank, in der die Einstufung aus der Referenz von Hand gesetzt war (November: 87 % bevorzugt, 13 %
nicht bevorzugt von 281,50 €; ignoriert 330,90 €).

**Stand (2026-11-29): Nachtragen im Hintergrund.** Auf Wunsch des Besitzers („Können wir hier auch eine Queue
anzeigen?“) läuft das Nachtragen als Auftrag auf dem Server (`server/health-fill.ts`), und die Karte zeigt je Bon,
ob er wartet, läuft, fertig ist (eingestufte und offene Artikel, Kosten) oder gescheitert ist, mit Fortschritt
und Kosten bisher; der Lade-Bogen dreht sich jetzt überall, auch im Knopf.

Eigene Entscheidungen: Eine von Hand gesetzte Einstufung merkt sich standardmäßig für den Bon-Text (wie
Kategorien); „merken“ stellt andere Käufe um, aber nie von Hand eingestufte. Eine nicht gemerkte
Entscheidung des Nutzers wird nicht an spätere Käufe vererbt (nur Werte des Modells). Rabatte ohne
Artikel gelten als „noch nicht eingestuft“. Das Modell stuft unabhängig von der Kategorie ein; der Server
gleicht beides nicht ab.

**Unsichere Einstufungen (Besitzer, 2026-11-29):** „Wenn die KI sich nicht sicher ist, wie ein Artikel
einsortiert werden soll (egal ob Produktkategorie oder Gesundheit), dann soll das gekennzeichnet sein und ich
will das überprüfen und selbst sortieren.“ Bei der Kategorie galt das schon (Schwelle 0,7, Vorschlag in der
Prüfliste, Abschnitt 3); neu ist dasselbe für die Gesundheit:

- Das Modell gibt im **selben** luna-Aufruf `healthConfidence` (0–1) mit. Unter `HEALTH_MIN_CONFIDENCE`
  (**0,7**) oder bei nur vermutetem Namen bleibt die Gesundheit **offen** (`health` `NULL`); Vorschlag und
  Sicherheit stehen in `suggested_health` und `health_confidence` (Migrationsschritt 10). Regeln und
  Eingaben des Nutzers sind sicher. Das Nachtragen entscheidet genauso.
- Offenes zählt in keinem Prozent der Seite „Gesundheit“ (eigene Zeile „Offen – bitte prüfen (N)“ mit Link
  in die Prüfliste), ändert aber nichts an Gesamtsummen und Kategorien (Tests in `health.test.ts` und
  `worker.test.ts`). Was der Nutzer setzt, überschreibt das Modell nie.
- Prüfliste: eine Karte je Bon-Text mit allem, was offen ist (Kategorie, Gesundheit oder beides), je Teil
  „Übernehmen: <Vorschlag>“ und die Auswahl (Kategorien bzw. Bevorzugt / Nicht bevorzugt / Ignoriert),
  „Für diesen Bon-Text merken“ je Karte vorausgewählt (außer „Sonstiges“, „Ausgeschlossen“ nie); Filter
  `/pruefen?offen=kategorie|gesundheit`. Der Zähler in der Navigation zählt jede offene Position einmal.
- Kennzeichnung überall gleich, gestrichelt mit „?“ und dem Vorschlag: Bon-Zeile (mit „Übernehmen“),
  Positions-Detail, Positionen-Seite (Gesundheit unter der Kategorie, Filter „Kategorie offen“ / „Gesundheit offen“ als
  `nur=offen|gesundheit` und `gesund=pruefen`), Seite „Gesundheit“, Bon-Liste („N offen“).

**Gemessen (2026-11-29)** mit `scripts/eval-classify.ts` auf den 8 Testbons (127 Artikel, Namen aus
`terra-nachlesen`). „Offen“ wie die App (`decideHealth`: unter der Schwelle oder Name vermutet), „sicher
falsch“ = gilt ohne Rückfrage und ist laut Referenz nicht zulässig:

| | Prompt ohne Beispiele | mit Beispielen, Sprachmodell | mit Beispielen, wie die App (`both`) | Nachtragen |
| --- | --- | --- | --- | --- |
| Lauf | `llm-luna-sicher-neutral` | `llm-luna-sicher` | `both-luna-sicher` | `rate-luna-sicher` |
| Gesundheit zulässig | 127/127 | 127/127 | 127/127 | 127/127 |
| offen bei Schwelle 0,6 / **0,7** / 0,8 / 0,9 | 4 / **5** / 10 / 13 | 4 / **8** / 12 / 16 | 5 / **6** / 10 / 15 | 4 / **8** / 13 / 16 |
| davon Name vermutet | 4 | 4 | 4 | 4 |
| davon Grenzfall der Referenz (bei 0,7) | 1 von 4 | 3 von 4 | 2 von 4 | 3 von 4 |
| offen mit falschem Vorschlag | 0 | 0 | 0 | 0 |
| **sicher falsch** (bei jeder Schwelle) | **0** | **0** | **0** | **0** |
| Sicherheit Fruchtjoghurt | 0,98 | 0,65 | 0,64 | 0,63 |
| Kategorie Top-1 / automatisch, davon falsch | 127 / 125, 0 (allein) | 127 / 124, 0 (allein) | 127 / 121, 0 | – |
| Kosten | 0,59 ct | 0,57 ct | 1,40 ct | 0,40 ct |

Zusammen 2,95 US-ct. Läufe in `data/eval/runs-einordnen/`. Ergebnis:

- Ohne Beispiele war das Modell beim Fruchtjoghurt zu sicher (0,98, „Joghurt“ steht unter „bevorzugt“). Mit
  dem Satz „unter 0,7 bei echten Grenzfällen … etwa gezuckerte Milchprodukte wie Fruchtjoghurt oder Pudding,
  Gebäck, das süß sein kann, Müsli mit Zucker oder Schokolade“ landen die Grenzfälle bei 0,57–0,66, sichere,
  aber nicht eindeutige Produkte (Gewürzmühle, Saft, Fertiggericht) bei 0,72–0,88.
- **Schwelle 0,7:** offen bleiben die echten Grenzfälle (Fruchtjoghurt, süßes Gebäck vom Bäcker, je nach Lauf
  ein Hörnchen und ein Fruchtsnack) und die 4 vermuteten Namen. Bei 0,8 kämen 3–5 richtige Einstufungen dazu,
  bei 0,6 fielen die Grenzfälle heraus. Keine sicher falsche Einstufung bei irgendeiner Schwelle.
- In der App (`both`, Lauf `both-luna-sicher`) sind von 127 Artikeln 10 bei der Kategorie offen (die 4
  vermuteten Namen eingerechnet) und 6 bei der Gesundheit, zusammen **11 Positionen**; die Gesundheit bringt
  nur eine Karte dazu. Die Kategorien sind so gut wie vorher (127/127, 121 automatisch, 0 falsch).
- Für den Bestand des Besitzers (dieselben 7 Bons, 121 Artikel) heißt das beim Nachtragen: etwa **6 bis 8
  Artikel** mit offener Gesundheit (Nachtragen 8 von 127; eine Kopie der Datenbank mit den gemessenen
  Antworten ergab 6), alle mit richtigem Vorschlag.

Eigene Entscheidungen: Gleicher Bon-Text übernimmt ein offenes Ergebnis des Modells als offen (ein sicheres
als sicher, bei vermutetem Namen offen). Ein offener Vorschlag gilt nicht als „fehlt“ – das Nachtragen fragt
nicht noch einmal. Die Sicherheit steht in der Oberfläche als Prozent am Vorschlag; bei vermutetem Namen steht
in der Prüfliste der Grund dabei. Ausschließen erledigt eine offene Gesundheit (Ausgeschlossenes zählt nie).

**Stand (2026-11-29): Trend in der Übersicht.** Wunsch des Besitzers: „Auf dem Dashboard zu Gesundheit will
ich einen Graphen sehen, damit ich erkenne, wie der Trend ist.“ Der Block „Gesundheit“ zeigt links die
Anteile im Zeitraum und die Tendenz als Satz mit Pfeil („Tendenz: weniger nicht Bevorzugtes – Nicht
bevorzugt in den letzten 4 Wochen 9 %, in den 4 davor 14 %“), rechts (am Handy darunter) den Anteil „nicht
bevorzugt“ je Woche bzw. Monat als Säulen im Punktraster (`GET /health/trend`, Rechnung in
`shared/health-trend.ts`, Zählregel wie `/health`).

- **Wochen** (Montag bis Sonntag), wenn der Zeitraum höchstens einen Monat lang ist oder es weniger als drei
  Monate Einstufungen gibt, sonst **Monate**; je 12 bis zum Ende des Zeitraums, höchstens bis heute. Es zählen
  ganze Wochen, die letzte kann deshalb in den Folgemonat reichen.
- Ein Punkt mit weniger als **10 €** Eingestuftem ist **unsicher** (gestrichelt, blass) und bestimmt den
  Maßstab nicht: Eine Woche mit nur einem Kuchen steht nicht als „100 % nicht bevorzugt“ da.
- **Tendenz:** die letzten 4 Wochen (3 Monate) gegen die 4 (3) davor, nach Betrag gewichtet, nur über Punkte
  ab der ersten Einstufung; mit weniger Daten kürzer, aber mindestens 2 Wochen (1 Monat) je Seite und im
  Schnitt 10 € je Punkt. Unterscheiden sich die **gerundeten** Prozente um weniger als 3 Punkte:
  „gleichbleibend“. Sonst „Noch keine Tendenz“ mit dem Tag, ab dem es eine gibt. Beide Vergleichszeiträume
  stehen als Linie im Graphen und als Klammer unter der Achse.
- Hover, Fokus oder Antippen zeigt Woche, Anteil, Beträge und Zahl der Positionen; ein Klick (am Handy das
  zweite Antippen) öffnet die Seite „Gesundheit“ für diese Woche, daneben ein Link auf die nicht bevorzugten
  Positionen. Ohne Einstufung der bisherige Hinweis mit dem Nachtrag-Knopf statt eines leeren Graphen.
- **Offene Gesundheit** (das Modell war unsicher, `health` NULL mit Vorschlag, siehe „Unsichere
  Einstufungen“) zählt wie auf der Seite „Gesundheit“ und in `/stats` nicht mit, auch nicht für den Tag der
  ersten Einstufung. Sie zählt, sobald der Nutzer den Vorschlag übernimmt oder selbst wählt (Test in
  `server/health-trend.test.ts`).
- Mit den echten Daten (9. bis 28.11.) sind es drei Wochen; eine Tendenz (2 gegen 2 Wochen) gibt es ab dem
  30.11.

## 16. Prognosen

Wunsch des Besitzers (2026-11-28): Hochrechnung, wo der Monat voraussichtlich landet – **ohne
Budget oder Limit** – und Nachkaufprognose mit Einkaufsliste auf einer eigenen Seite. Gerechnet wird
**ohne Modell**. Plan, Prototyp mit 24 Tests und Vorschau: `data/eval/prototypen/prognosen/`
(`plan.md`, `plan-abschnitt.md`, `proto/forecast.ts`).

- **Hochrechnung:** bisher Ausgegebenes plus der Rest aus gleich langen Zeiträumen des letzten
  halben Jahres (gleitende Fenster); Median = Hochrechnung, 10.–90. Perzentil = Spanne. Tanken,
  Tabak und Käufe ab 40 € werden zu ihrem erwarteten Termin eingeplant. Ab 14 Tagen mit Bons, bis
  55 Tage als „wenig Daten“. Je Kategorie bisher und erwarteter Rest.
- **Nachkaufprognose:** gruppiert nach **Produktart** (entschieden 2026-11-29: ja), sonst
  `rule_key`; ab drei Kauftagen ein Termin mit Zeitfenster; Zustände bald fällig, überfällig?,
  später, unregelmäßig, zu wenig Daten, ruht. Einkaufsliste aus fälligen Produkten (Abhaken nur im
  Browser), nächster Wocheneinkauf, wiederkehrende Ausgaben.
- **Produktart `items.product_type`:** grober Gattungsbegriff ohne Marke, Siegel und Menge („H-Milch“)
  aus demselben Einordnungs-Aufruf wie `health`; per Regel eingeordnete Positionen übernehmen sie.
- **Übersicht:** Zeile „Hochrechnung November: ~690 € (670–760 €)“ unter der Summe, gestrichelter
  Aufsatz im Monatsdiagramm. **Vormonatsvergleich bis zum gleichen Tag** (entschieden 2026-11-29).
- **Navigation (entschieden 2026-11-29):** Desktop-Topbar Auswertung · Positionen · Gesundheit ·
  Prognosen · Bons · Prüfen · Warteschlange. Handy: Tabbar unverändert; unter „Auswertung“ vier
  Text-Reiter Übersicht · Positionen · Gesundheit · Prognosen, der aktive fett mit Unterstrich (wie in
  der Gesundheits-Vorschau), statt schwarz gefüllter Kästen.
- **Grenzen:** Mit wenigen Wochen Daten gibt es noch keine Nachkauftermine (ein Produkt braucht drei
  Kauftage); Packungsgrößen werden nicht verglichen.

**Stand (2026-11-29):** Navigation (Topbar und die vier Reiter am Handy), Produktart (`items.product_type`,
siehe Abschnitt 15) und der Vormonatsvergleich bis zum gleichen Tag in der Übersicht (vor dem 7. ohne
Prozentzahl, nur der Betrag) sind umgesetzt.

**Stand (2026-11-29, später): Prognosen umgesetzt.** Logik aus dem Prototyp in `shared/forecast.ts` (die 24
Prototyp-Tests plus 10 neue in `forecast.test.ts`), Endpunkt `GET /forecast?today` in
`server/forecast-api.ts` (Tests mit eigener Datenbank, darunter „bisher“ = `/stats`), Seite `/prognosen` mit
Hochrechnung, je Kategorie, Einkaufsliste, Nachkaufen, Wocheneinkauf und wiederkehrenden Ausgaben, dazu Zeile
und gestrichelter Aufsatz in der Übersicht. Einzelheiten in docs/ARCHITEKTUR.md („Prognosen“) und
docs/DESIGN.md. Eigene Entscheidungen, wo der Plan nichts sagt:

- „Ab 14 Tagen mit Bons“ heißt wie im Prototyp 14 Tage seit dem ersten Bon (nicht 14 Tage, an denen es Bons
  gab). Mit den echten Bons (9.–28.11.) gibt es deshalb am 29.11. schon eine Hochrechnung mit „wenig Daten“
  (~612 €, 612–705 €). Ohne Hochrechnung nennt die Seite den Grund und den Tag, ab dem es eine gibt
  (`availableFrom`), dazu das bisher Ausgegebene.
- Ein Rabatt ohne Artikel zählt als Ausgabe (wie in der Auswertung), ist aber kein Kauf.
- Die Einkaufsliste merkt sich Abhaken, Dazunehmen und Entfernen je Produkt mit dem Tag des letzten Kaufs;
  kommt ein neuer Kauf dazu, verfällt die Markierung (sonst stünde H-Milch nächste Woche schon abgehakt da).
- Fehlt bei mindestens 10 % der Käufe die Produktart (heute bei allen 121 echten), steht über „Nachkaufen“ ein
  Hinweis mit Link auf „Gesundheit“, wo der Knopf zum Nachtragen ist; die Prognosen-Seite selbst löst keinen
  Modellaufruf aus.
- Die Übersicht zeigt Zeile und Aufsatz nur im laufenden Monat, mit Hochrechnung und nicht am letzten Tag des
  Monats (dann ist die Hochrechnung das bisher Ausgegebene). Der Aufsatz erscheint nur, wenn die Hochrechnung
  über der Monatssumme liegt.
- Die Antwort enthält je Produkt die letzten neun Kauftage; die Seite zeigt acht.

Mit den echten Daten heute: Hochrechnung „wenig Daten“, alle 105 Produkte „zu wenig Daten“ (keins an zwei
Tagen, ohne Produktart nur gleicher Bon-Text), keine Einkaufsliste, kein Wocheneinkauf (3 von 4), keine
wiederkehrenden Ausgaben. Geprüft mit einer Kopie der echten Datenbank und mit der Beispielhistorie des
Prototyps (Mock, keine Modellaufrufe), Handy und Desktop, hell und dunkel; nicht auf einem iPhone.

## 17. Fotobetrachter

Wunsch des Besitzers (2026-11-29): „Wenn ich einen Bon öffne, dann will ich nicht die Grafik alleine
als URL und geöffnet. Ich will so was wie einen modalen Dialog über den ganzen Bildschirm. Ich will
mit dem Mausrad zoomen, und wenn ich die Maus bewege, soll die Grafik automatisch in diese Richtung
verschoben werden. Esc schließt.“

**Umgesetzt (2026-11-29):** `web/src/photo-viewer.tsx` (`openPhotoViewer(fotos, start, auslöser)`),
Rechnen in `shared/zoom.ts` mit Tests. Statt eines neuen Tabs öffnen ihn: die Fotos im Bon-Detail
(alle Fotos des Bons zum Blättern), das Vorschaubild in der Warteschlange, das Foto einer Bon-Karte in
der Prüfliste, der Duplikat-Vergleich (beide Fotos, „Dieser Bon“ / „Anderer Bon“) und auf der
Positionsseite das Foto und „Ganzes Foto zeigen“ (klappt nicht mehr auf).

- **Aufbau:** natives `<dialog>` mit `showModal()` über den ganzen Bildschirm, in beiden Modi schwarz;
  die Seite dahinter scrollt nicht. Leiste: „Foto 2 von 3“ und Name (Händler bzw. „Dieser Bon“),
  Zoom in Prozent der eingepassten Größe, Verkleinern / Vergrößern / Einpassen, Zurück / Weiter (nur
  bei mehreren Fotos), Schließen. Ab 700 px eine Leiste oben; am Handy oben Titel und Schließen,
  unten Zurück, Zoom und Weiter in Daumennähe. Safe-Area am iPhone, `theme-color` solange schwarz.
- **Maus:** Beim Öffnen eingepasst. Das Rad zoomt stufenlos von 100 bis 800 % zum Mauszeiger.
  Gezoomt folgt der Ausschnitt der Maus, ohne Ziehen: Maus am linken Rand zeigt den linken Bildrand,
  rechts den rechten, oben den oberen, unten den unteren (Randzone je 6 %), sanft nachgezogen.
  Gerechnet wird mit der Bewegung, anteilig zum Weg bis zur Randzone – so springt nach einem Zoom
  nichts, und der Rand ist trotzdem immer erreichbar. Doppelklick wechselt zwischen eingepasst und
  250 % an dieser Stelle.
- **Tasten:** Esc schließt (Fokus zurück auf das Foto bzw. den Knopf; mit Finger oder Maus geschlossen
  ohne sichtbaren Fokusring), + / − zoomen in Schritten
  von 1,5×, 0 passt ein, ← / → blättern.
- **Finger:** zwei Finger zoomen (der Punkt zwischen den Fingern bleibt), ein Finger verschiebt,
  Doppeltipp wechselt wie der Doppelklick. Ungezoomt blättert waagerechtes Wischen, nach unten
  Wischen schließt (das Foto folgt dem Finger, der Grund wird durchsichtig). `touch-action: none`
  auf dem Dialog, dazu `gesturestart` abgefangen, damit Safari die Seite nicht selbst zoomt.
- **Weniger Bewegung** (`prefers-reduced-motion`): kein Nachziehen, kein Zurückfedern.

**Grenzen:** Ist der Bon schmaler als der Bildschirm (hochkant am Rechner), bleibt er ganz im Bild;
solange er dabei an den Rand stößt, zoomt das Rad waagerecht nicht ganz genau zum Zeiger (senkrecht
schon). Das Bild ist das vom Server verkleinerte (höchstens 2000 × 4000 px); bei 800 % auf einem
großen Bildschirm wird es unscharf. Kein Schwung nach dem Verschieben mit dem Finger. Nicht
abgefangen ist die Zurück-Geste vom linken Bildschirmrand in Safari; vermutlich blättert sie die Seite
dahinter zurück, während der Betrachter offen bleibt (nicht ausprobiert).

## 18. Druckausgabe

Wunsch des Besitzers (2026-11-29): „Eine Druckausgabe pro Monat DIN A4 erzeugen.“ Zum Abheften, für alle im
Haushalt.

**Umgesetzt (2026-11-29):** Seite `/druck?monat=YYYY-MM`, erreichbar über „Drucken“ im Kopf der Übersicht, wenn ein
Monat gewählt ist. Oben eine Leiste, die nicht mitgedruckt wird (Monat, Inhalt an/aus, „Drucken“), darunter die
Seiten als weiße A4-Blätter. Daten aus `GET /report?month` mit derselben Zählregel wie die Übersicht (Rabatte beim
Artikel, Pfand nie als Ausgabe, Ausgeschlossenes, Duplikate und nicht umgerechnete Fremdwährung nie); Tests zeigen,
dass Bon-Liste, Positionen und Übersicht dieselben Summen ergeben wie `/stats`.

- **Seite 1, Übersicht:** Ausgaben, Bons, Ø pro Bon, Artikel, Vergleich zum Vormonat (läuft der Monat noch, bis
  zum gleichen Tag), durch Rabatte gespart, Pfand bezahlt/zurück, Ausgeschlossenes als Hinweiszeile, Bons, die
  nicht mitzählen; Kategorien als Tabelle mit Betrag, Anteil und Balken nach Lebensmittel, Weitere Ausgaben und
  ohne Kategorie; Gesundheit (Anteil bevorzugt/nicht bevorzugt); letzte sechs Monate; häufigste Produkte und
  größte Posten.
- **Bons:** alle Bons des Monats mit Datum und Wochentag, Händler, Zahl der Artikel, Kennzeichen („Datum
  geschätzt“, „Datum?“, „doppelt?“, „nicht in Euro“, „ausgeschlossen“, „Summe weicht ab“), Bon-Summe, Pfand und
  Betrag im Haushaltsbuch; Summe = Ausgaben des Monats.
- **Keine einzelnen Artikel** (Wunsch des Besitzers, 2026-11-29): Die erste Fassung hatte noch alle Positionen
  nach Kategorie; die stehen nur in der App (Positionen-Seite).
- **Fußzeile** auf jedem Blatt: „Haushaltsbuch · November 2026 · Seite x von y“ und das Erstellungsdatum.

Eigene Entscheidungen:

- Die Seiten bricht die App selbst um (`shared/paginate.ts`), statt die Fußzeile über `@page`-Randfelder zu setzen:
  Die kann nur neueres Chromium; Safari (iPhone) nach unserem Wissensstand nicht (nicht ausprobiert). So stimmen
  „Seite x von y“ und die Vorschau in jedem Browser. Der
  Browser kann trotzdem eigene Kopf- und Fußzeilen drucken (Chrome: Häkchen „Kopf- und Fußzeilen“); die Leiste
  weist darauf hin.
- Farbflächen der Kategorien sind Rahmen und SVG statt Hintergrund: Sie drucken auch ohne „Hintergrundgrafiken“.
- „Letzte 6 Monate“ steht nur auf Seite 1, wenn alles andere noch daraufpasst (bei sehr vielen Kategorien und
  Hinweisen fällt es weg).
- Die Positionen folgen direkt auf die Bon-Liste (spart Papier); November 2026 mit den echten Daten: 10 Seiten.
- Ausgeschlossenes steht nur als Betrag in der Übersicht und als Kennzeichen am Bon, nicht als eigene Liste.

Geprüft: mit einer Kopie der echten Datenbank (Mock, keine Modellaufrufe) in headless Chromium als PDF
(`Page.printToPDF`, A4) und am Bildschirm bei 390 und 1440 px, hell und dunkel; dazu eine Kopie mit Duplikat,
Bon in Kronen und ganz ausgeschlossenem Bon, ein Monat mit zwei Bons und einer ohne. **Nicht geprüft:** Drucken aus
Safari (iPhone und Mac) und Firefox, der Druckdialog von Chrome selbst (nur `printToPDF`), ein echter Drucker.

## 19. Teile zusammensetzen

Anlass (2026-11-29): Der Besitzer hat 20 Fotos in einem Upload hochgeladen und meldet, dass abgeschnittene,
lange Bons nicht zusammengesetzt wurden. Seine Idee: an der Überlappung der Artikelzeilen und Preise erkennen,
und „ich will das angezeigt bekommen in der UI, wenn so was erkannt wird“. Jedes Foto von Hand angesehen,
Referenz in `data/eval/neu-2026-11-29/wahrheit.json`, Datenbank-Kopie daneben. Prototyp und Tests in
`data/eval/prototypen/zusammensetzen/` (`pruefen.ts`, `zusammensetzen.test.ts`, `echt.ts`), Gestaltung in
`ux-plan.md` daneben. Keine Modellaufrufe: alles mit den gespeicherten Lesungen (`photos.extraction`).

**Befund (gemessen):** 20 Fotos, 18 Bons. Zwei lange Bons eines Discounters auf je zwei Fotos (hier „Bon A“ mit
26 und „Bon B“ mit 19 doppelten Zeilen), kein Bon doppelt fotografiert (auch nicht gegenüber den 7 älteren). Das
Modell hat Kopf und Summe auf allen 20 Fotos richtig erkannt, und die Überlappung stand in beiden Lesungen Zeile
für Zeile gleich da. Trotzdem wurde keiner der beiden Bons zusammengesetzt: Bon A blieb zwei Bons (26 Zeilen
doppelt gezählt, der Monat 15,20 € zu hoch), Bon B wurde vom Besitzer von Hand zusammengeführt.

**Ursachen**

1. **Reihenfolge:** Die Fotos kamen aus der iPhone-Mediathek ungefähr rückwärts. Der Upload verkettete sie in
   dieser Reihenfolge (`prev_photo_id`), der Worker las nach `id`: Der untere Teil mit der Summe kam vor dem
   oberen.
2. **Nur eine Richtung:** Angehängt wurde nur ein neues Foto *unter* das vorige (`belongsToPrevious`,
   `findOverlap(Ende des Bons, Anfang des neuen Fotos)`). Ein oberer Teil, der nach dem unteren kommt, zeigt einen
   Kopf, und der vorige Bon hat schon eine Summe: neuer Bon.
3. **Nachbar ist nicht immer der Partner:** Bei Bon B lag ein Foto eines anderen Bons zwischen den Teilen;
   verglichen wurde nur mit dem direkten Vorgänger.
4. **Von Hand nur in einer Richtung:** „Mit anderem Bon zusammenführen“ hängte den geöffneten Bon *hinten* an.
   Öffnet man den oberen Teil, findet sich zwischen Summe und Kopf keine Überlappung: Alle 26 Zeilen blieben
   doppelt.

**Weitere Funde (gemessen)**

- **Anhängen ohne gemeinsame Zeile klebt fremde Bons zusammen.** `belongsToPrevious` hängte ein Foto ohne Kopf an,
  wenn der vorige Bon keine Summe hatte – auch ohne eine einzige gleiche Zeile. In 500 zufälligen Reihenfolgen
  dieses Uploads geschah das in 93 (ein Bon, dessen Summe unter dem abgeschnittenen Zahlungsblock stand, bekam den
  unteren Teil eines fremden Bons; der obere Teil von Bon A den unteren von Bon B).
- **Kurzer oberer Teil wird zum Duplikat.** Stehen ≥ 90 % der Zeilen des oberen Teils auch auf dem unteren, meldet
  `duplicateMatch` ihn als „möglicherweise doppelt“ (Teilfoto ohne Summe) und zählt ihn nicht mit. Im Prototyp mit
  einem gekürzten oberen Foto nachgestellt.
- **Überlappung verzeiht keinen Lesefehler.** `findOverlap` verlangt, dass jede Zeile der Überlappung passt. Mit
  einem eingesetzten Fehler in einer der 45 überlappenden Zeilen (Preis +0,10 €, Zeile fehlt, Text unleserlich)
  wurde nur in 2–3 von 45 Fällen die ganze Überlappung erkannt.
- **Unnötiges Nachlesen:** Die unteren Teile wurden allein geprüft (gedruckte Summe gegen nur ihre eigenen Zeilen)
  und deshalb mit astra nachgelesen. Nachlesen kostete 0,92 $ von 1,27 $ dieses Uploads.
- **Pfand-Vorzeichen:** Ein Discounter druckt Pfand auf einen Kasten als „Leergut x,xx EUR EW“. Das Modell liest
  richtig „deposit +x,xx“; `normalizeKind` (`DEPOSIT_RETURN` und `if (isReturn) … flipSign: true` in
  `server/lines.ts`) machte daraus eine Rückgabe −x,xx. Drei Bons zeigten deshalb „Summe weicht ab“, drei
  Nachlesungen (0,54 $) waren unnötig. Die Ausgaben stimmten trotzdem (Pfand zählt nicht).
- **Datum:** 10 der 18 Bons zeigen kein Datum (unten abgeschnitten). Sie zählen am Aufnahmetag, nicht am Kauftag;
  die App meldet „Datum fehlt“ (unverändert, nicht Teil dieses Abschnitts).

**Empfehlung des Prototyps** (gespeicherte Lesungen; „richtig“ = alle 18 Bons richtig gruppiert, in richtiger
Reihenfolge, mit der richtigen Zahl überlappender Zeilen)

| Regel | echter Upload | 500 Reihenfolgen mit Aufnahmezeit | 500 Reihenfolgen ohne Aufnahmezeit | falsch verbunden |
| --- | --- | --- | --- | --- |
| vorher | 16/18 | 0/500 | 0/500 | 93 Läufe |
| A: nach Aufnahmezeit sortieren | 18/18 | 500/500 | 0/500 | 0 / 93 Läufe |
| B: Nahtstellen in beide Richtungen, schwaches Anhängen wie vorher | 18/18 | 427/500 | 427/500 | 73 Läufe |
| B streng: nur mit gemeinsamen Zeilen | 18/18 | 500/500 | 500/500 | 0 |
| **A + B streng + tolerante Überlappung** | **18/18** | **500/500** | **500/500** | **0** |

Dazu je Variante die 7 älteren Bons und 20 frühere Lesungen (8 Originale, 12 erzeugte Zweit- und Teilfotos aus
Abschnitt 5) als eigene Uploads: nichts davon wurde mit einem anderen Bon verbunden.

1. **Reihenfolge beim Upload (A).** Sind alle Fotos eines Uploads `auto` (Mediathek), vor dem Einreihen nach
   Aufnahmezeit sortieren: `taken_at`, sonst `lastModified`, sonst Nummer im Dateinamen, sonst wie hochgeladen.
   Kamera-Serien mit „Fortsetzung“ bleiben in Aufnahme-Reihenfolge. Allein genügt es nicht: ohne Aufnahmezeit
   0/500, und wer den unteren Teil zuerst fotografiert, hat dasselbe Problem.
2. **Anhängen nur mit Beleg.** Ohne gemeinsame Artikelzeile nur noch anhängen, wenn der Nutzer „Fortsetzung“
   gewählt hat.
3. **Nahtstellen in beide Richtungen (B).** Nach jedem gelesenen Foto: Gibt es einen Bon ohne Summe, dessen letztes
   Foto mit dem Anfang eines Bons ohne Kopf mindestens 2 gleiche Artikelzeilen teilt, und widerspricht der Händler
   nicht (fehlender Name ist kein Widerspruch)? Dann den unteren an den oberen anhängen; `mergeReceipts`
   entscheidet selbst, welcher Teil oben ist. Bei mehreren Kandidaten gewinnt die längste Überlappung; danach
   erneut suchen (Mittelteile). Über alle Uploads, ohne Duplikate. Ein vom Nutzer getrenntes Paar wird nie wieder
   verbunden.
4. **Tolerante Überlappung:** Ab 8 Zeilen darf je angefangene 8 Zeilen eine Zeile abweichen, fehlen oder
   zusätzlich sein (längste gemeinsame Teilfolge, Fenster an beiden Enden verankert); kürzere Überlappungen wie
   bisher exakt. Gilt auch für Anhängen und Zusammenführen von Hand.
5. **Erst zusammensetzen, dann Duplikate prüfen.** So wird ein kurzer oberer Teil angesetzt statt ausgeblendet. Ein
   später noch einmal hochgeladener Teil wird nicht angehängt (der zusammengesetzte Bon hat Kopf und Summe) und als
   Duplikat erkannt.
6. **Oberfläche:** jede Verbindung zeigen (Warteschlange, Bon, Prüfen), Vorschläge mit Beleg und zwei
   Entscheidungen, „Teil fehlt?“, Zusammenführen von Hand als Dialog mit Vorschau (`ux-plan.md`).
7. **Nachlesen:** Ein Foto ohne Kopf, das (noch) an keinem Bon hängt, wird nicht wegen der Summe nachgelesen.
8. **Pfand-Vorzeichen:** Eine positive Zeile, die das Modell als `deposit` liest, bleibt Pfand, auch mit
   „Leergut“ im Text; gedreht wird nur, wenn das Modell sie nicht als Pfand liest. Im Prototyp stimmen damit 42
   von 42 Bons mit Summe (vorher 39).
9. **Bestand:** einmal alle offenen Teile durchsuchen und Treffer nur als Vorschlag anlegen.

**Stand der Umsetzung (2026-11-29):** Alle neun Punkte sind umgesetzt (`server/parts.ts`, `findSeam` und
`captureOrder` in `server/logic.ts`, Worker, Migrationsschritt 11, `web/src/parts-ui.tsx`). Abweichungen und
Ergänzungen zum Entwurf:

- **Sicher und schwach:** Automatisch zusammengesetzt (`auto`) wird nur bei mindestens 2 gleichen Artikelzeilen in
  Folge (ab 8 Zeilen tolerant), wenn der Aufbau passt (oben keine Summe, unten kein Kopf) und der Händler nicht
  widerspricht. Schwächere Treffer – nur eine gleiche Zeile, oder eine kurze Überlappung mit einem anders
  gelesenen Preis – werden nur vorgeschlagen (`suggested`), und auch das nur mit gleichem Händler, gleichem Upload
  oder naher Aufnahmezeit. Punkt 2 ist strenger als im Prototyp („ohne Überlappung nur mit Aufnahmezeit“): ohne
  gemeinsame Zeile nie, außer „Fortsetzung“.
- **Jede Nahtstelle wird gespeichert** (Tabelle `part_links`: oberes und unteres Foto, Zustand `auto` /
  `suggested` / `confirmed` / `rejected`, Zeilenpaare mit `sameText`/`samePrice`, Gründe, Punktzahl, Zeitpunkt).
  Ein abgelehnter Vorschlag und eine getrennte Nahtstelle kommen nie wieder; „Rückgängig“ öffnet einen Vorschlag
  erneut.
- **Tolerante Überlappung genau an der Schnittkante:** Liegt der Lesefehler in der letzten Zeile der Überlappung,
  gewann im Prototyp das um eine Zeile kürzere Fenster (die falsch gelesene Wiederholung blieb sichtbar). Jetzt
  zählt dort eine Zeile mit gleichem Text halb bzw. ganz mit (`tolerantOverlap`): auf den (anonymisierten)
  Lesungen 44/45 bei falschem Preis und unleserlichem Text, 45/45 bei fehlender Zeile. Der übrige Fall: ein
  falscher Preis in der allerletzten Zeile, die zugleich die letzte Zeile des oberen Fotos ist; dort weicht danach
  die Summe ab, die App meldet es.
- **Reihenfolge beim Upload:** Zeit nur, wenn alle Fotos eine haben (sonst Nummer im Dateinamen, sonst wie
  hochgeladen) – ein Vergleich „Zeit nur, wenn beide eine haben“ wäre nicht transitiv.
- **„Teil fehlt?“** (`ReceiptSummary.missingPart`: `top`, `bottom`, `both`) ersetzt in Listen „Summe weicht ab“
  und „keine Summe“. „Der Bon ist vollständig“ gibt es nur bei fehlender Summe (führt zum Feld „Summe laut Bon“);
  einen fehlenden Kopf kann man nicht bestätigen.
- **Pfand im Bestand:** Migration 11 korrigiert Kasten-Pfand, das noch genau so gespeichert ist (Lesung sagt
  Pfand, Position ist Rückgabe mit umgedrehtem Vorzeichen, nicht umgerechnet).

**Gemessen nach der Umsetzung** (keine Modellaufrufe):

- **Echter Upload nachgespielt** (`server/worker.test.ts`, „Nachgespielt“): die 20 Lesungen als erfundene,
  anonymisierte Testdatei (`server/fixtures/teile-upload.json`, Texte, Preise, Händler, Daten und Nummern ersetzt,
  Struktur erhalten), durch Upload, Worker und Mock: echte Reihenfolge mit Aufnahmezeit, rückwärts, 12 gemischte
  Reihenfolgen mit und ohne Zeit (ohne Dateinummer), 4 Aufteilungen auf zwei Uploads, mit den älteren Bons und den
  20 Gegenproben davor – jedes Mal 18/18 Bons richtig, 26 und 19 doppelte Zeilen, Summen stimmen, nichts falsch
  verbunden, kein Vorschlag. Nachgelesen wurde nur ein Foto wegen eines unsicheren Preises, keins wegen der Summe
  (mit Abschnitt 22 keins mehr).
- **Kopie der echten Datenbank** (Stand 29.11.): Migration 11 legt genau einen Vorschlag an – oberer Teil von Bon A
  über dem unteren, 26 gleiche Zeilen (zwei davon im Text leicht anders gelesen), Gründe Kopf oben, Summe unten,
  gleicher Händler, 13 Sekunden nacheinander, gleicher Upload; danach Summe 78,40 € = Zeilen. Der von Hand
  zusammengeführte Bon B ist als `confirmed` festgehalten. Bestätigen ergibt 78,40 € mit 26 doppelten Zeilen,
  der November sinkt um 15,20 €. Mit korrigiertem Pfand stimmen alle Bons des Discounters (Bon B 96,30 €, der
  Bon mit 8,70 €). Integrität ok.
- **Oberfläche** nach `ux-plan.md` (Warteschlange, Prüfen, Bon-Detail, Bon-Liste, Dialog) in headless Chromium bei
  390 und 1440 px, hell und dunkel, auf der Kopie und mit dem Mock; Bestätigen, „Rückgängig“, Trennen mit
  Rückfrage in der Seite und der Dialog mit und ohne Treffer per Skript im Browser ausgelöst.

**Nicht geprüft:** Mittelteile (drei und mehr Fotos) nur mit einem erfundenen Test (Mittelteil zuletzt hochgeladen), nicht mit echten Fotos; die tolerante
Überlappung nur mit eingesetzten, nicht mit echten Lesefehlern; ob die Mediathek in Safari die Aufnahmezeit immer
mitschickt; neue echte Uploads langer Bons mit dem echten Modell; die Oberfläche auf einem echten iPhone.

## 20. Neue Gestaltung, Richtung C

**Entscheidung des Besitzers (2026-11-29):** Richtung C „Ein Held pro Bildschirm“ mit **Amber** als Signalfarbe
(`#FFC21A`, Schrift darauf `#1A1300`) löst „Kassensturz V1“ ab. Seine Kritik an der Handyansicht: Das Wichtigste
stand nicht zuerst, überall Erklärungen, Legenden und Filter, Helix Mono machte Fließtext zu breit (gut nur für
Hervorhebungen, Überschriften, farbige Kacheln), und es fehlte eine Gewichtung. Vorlage ist eine statische
Vorschau mit echten Zahlen (`mobil-c.html`, fünf Bildschirme: Übersicht, Bon, Prüfen, Positionen, Hochladen; nicht
im Repository). Fest entschieden:

- Amber heißt ausschließlich „braucht dich“ (zu prüfen, offen, Datum fehlt, Fehler im Ablauf) und steht immer mit
  „!“ und Text, nie als bloßer Punkt (Verwechslung mit Backwaren und Vorräte). Die Umschalter „Lime“ und „aus“ der
  Vorschau entfallen. Bunt sind sonst nur Kategorien; Kategorienfarben bleiben wie in `palette.ts`.
- Drei Schriften, selbst gehostet: Barlow Semi Condensed (Überschriften, große Zahlen, Kachelbeträge), Geist Sans
  (Text), Helix Mono nur für Beträge in Listen und Bon-Text, wie er gedruckt ist. Die Druckausgabe bleibt bei
  Helix Mono und unverändert.
- Gesundheit heißt überall genau „Bevorzugt“, „Nicht bevorzugt“, „Ignoriert“ (die Vorschau sagt teils „Zählt
  nicht“ – falsch).
- Optik geht vor Barrierefreiheit; die Regeln aus AGENTS.md (echte Bedienelemente, 44 px, Status nie nur über
  Farbe, keine Emojis) gelten weiter. URLs und Routen bleiben.

**Phase 1 – Fundament (erledigt, 2026-11-29):**

1. `styles.css` (6464 Zeilen) samt `parts.css` und `forecast.css` aufgeteilt in `styles/base.css` und je Bereich
   eine Datei, als reine Verschiebung: Zuordnung je Regel per Skript danach, auf welchen Seiten alle Klassen eines
   Selektors zusammen vorkommen können (geteilte Komponenten nach Funktion aufgelöst). Geprüft: alle 1444 Regeln
   genau einmal vorhanden; berechnete Stile und Lage jedes Elements (mit `::before`/`::after`) auf 31 Zuständen
   (Seiten, Filter, Dialog, Fotobetrachter) bei 390 und 1440 px, hell und dunkel, vorher und nachher gleich. Einzige
   Abweichung war der Abstand der Prognosen-Seite am Desktop, den vorher die Reihenfolge der Dateien bestimmt hatte
   (jetzt ausdrücklich gesetzt).
2. Schriften Geist Sans und Barlow Semi Condensed mit OFL-Lizenzen; Render-Test aller Sonderzeichen.
3. Tokens Hell/Dunkel nach der Vorlage; alte Rollen darauf abgebildet, damit nicht umgebaute Seiten lesbar bleiben.
   **Held im Dunkelmodus:** statt des hellen Helden der Vorlage eine dunkle Karte (`#282826`) mit feinem hellem Rand
   – nach Vergleich von fünf Varianten; die hellen blendeten auf dem schwarzen Grund.
4. Bausteine in `ui.tsx` (Held, Sheet, Signal-Aktion, Signal-Marke, Abschnittskopf, Kacheln, Liste/Zeile,
   Aufklapper, Suchfeld, Filterknopf, Fortschritt, Kopfzeile, Angaben-Liste) und die vorhandenen (Knöpfe, Chips,
   Status, Unsicher, Kategorie- und Gesundheitsauswahl) im neuen Stil; Musterseite `/bausteine` (nicht verlinkt).
5. Rahmen: Tab-Leiste am Handy (bis 760 px: Übersicht, Bons, Kamera, Prüfen mit Zähler, Positionen), Kopfleiste
   mit allen Seiten darüber.
6. `docs/DESIGN.md` neu geschrieben.

**Phase 2 – fünf Bereiche, gleichzeitig:** Jeder Bereich baut seine Seiten aus den Bausteinen um und ändert nur
seine eigenen Dateien. Gemeinsame Dateien (`ui.tsx`, `styles/base.css`, `main.tsx`, `health-ui.tsx`,
`photo-viewer.tsx`, `palette.ts`, `format.ts`) nur nach Absprache; eine Anpassung nur für eine Seite gehört mit
Seitenklasse in die Bereichsdatei.

| Bereich | Seiten und Dateien | Stylesheet |
| --- | --- | --- |
| Übersicht | `pages/Dashboard.tsx`, `pages/Gesundheit.tsx`, `pages/Prognosen.tsx`, `forecast-ui.tsx`, `health-trend.tsx`, `period-ui.tsx` (Zeitraum; Positionen benutzt ihn mit), `api-cost.tsx` (`ApiCostLine`) | `styles/uebersicht.css` |
| Bon | `pages/Receipts.tsx`, `pages/Receipt.tsx`, `pages/PositionDetail.tsx`, `receipt-checks.tsx`, `api-cost.tsx` (Bon), `parts-ui.tsx` außer `JoinCard`/`JoinsSection` und `QueueJoins`, `list-context.ts` | `styles/bon.css` |
| Prüfen | `pages/Review.tsx`, `JoinCard`/`JoinsSection` in `parts-ui.tsx` | `styles/pruefen.css` |
| Positionen | `pages/Positionen.tsx` (Logik in `shared/positions.ts` mit Tests) | `styles/positionen.css` |
| Hochladen | `pages/Upload.tsx`, `pages/Queue.tsx`, `QueueJoins` in `parts-ui.tsx`, `HealthFillQueueEntry` in `health-ui.tsx` | `styles/hochladen.css` |

`parts-ui.tsx` teilen sich drei Bereiche; jeder ändert nur seine Funktionen. Gesundheit und Prognosen sind am Handy
über die Übersicht erreichbar, die Warteschlange über Hochladen – das bauen die Bereiche (die Routen gibt es).

**Prüfen – Ausschnitt vom Foto:** Die Vorschau zeigt beim Prüfen den Ausschnitt des Fotos um die fragliche Zeile mit
einem Markierungsbalken. Die App kennt die Lage der Zeilen auf dem Foto aber nicht: Das Modell liefert nur Text,
Preis und Reihenfolge. Der Ausschnitt wird deshalb **nur aus der Zeilennummer geschätzt** (Anteil der Zeile an
allen Zeilen des Fotos, großzügig zugeschnitten) und **ohne Markierungsbalken** gezeigt; Tippen öffnet den
Fotobetrachter. Eine genaue Markierung bräuchte Zeilenpositionen vom Modell (Begrenzungsrahmen je Zeile im Schema)
– ein eigener Schritt mit Messläufen (`scripts/eval-extraction.ts`), weil zusätzliche Ausgaben das Lesen
verschlechtern oder verteuern können.

Umgesetzt (2026-11-29, `shared/review-crop.ts` mit Tests): `GET /review` liefert dafür rein additiv je Position das
Foto (`ReviewItem.photo`: Adresse, Zeilen der Lesung, Kopf und Summe laut Lesung) und die Zeilennummer
(`ReviewItem.lineNo`; null bei von Hand angelegten Positionen – sie hängen am letzten Foto, stehen aber nicht
darauf, erkannt am Bon-Text der Lesung an dieser Stelle), je Bon alle Fotos (`ReviewReceipt.photos`). Geschätzt wird
in Zeilenhöhen: Kopf 6, Fuß mit Summe, Zahlung und Datum 8, dazu je 4 % Rand; der Ausschnitt zeigt gut ein Drittel
der Fotohöhe (34 %), ist am Bildrand angehalten und nie schmaler als das Foto. Von Auge an sieben echten Fotos (9 bis
50 Zeilen, mit und ohne Kopf bzw. Summe) nachgemessen: Die Schätzung lag bis zu 20 % der Fotohöhe daneben, die erste
und letzte Artikelzeile lag immer im Ausschnitt. In der App auf einer Kopie der echten Datenbank angesehen (Positionen
dort wieder offen gemacht, je Foto oben, Mitte, unten): 21 von 21 Zeilen auf diesen sieben Fotos und 27 von 29 Zeilen
auf zehn anderen Fotos (sechs Händler) standen im Ausschnitt; daneben lagen zwei Zeilen eines
Drogerie-Bons mit langem Fuß (Payback-Text), der Ausschnitt zeigte die Zeilen knapp darunter. Ohne Kopf (Fortsetzung)
beginnt der Bon oben am Foto, ohne Summe läuft er unten weiter. Für Datum und Währung zeigt die Karte Kopf bzw. Fuß des Bons (Datum fehlt: Kopf des ersten
Fotos; Datum unsicher und Währung: Fuß des letzten), für zwei Teile eines langen Bons die Zeilen an der Nahtstelle.
Nicht geprüft: Fotos mit viel Tisch über oder unter dem Bon, schräg fotografierte Bons, sehr lange Fotos.

**Offen:**

- Alles nur in headless Chromium angesehen (390, 760/761, 768, 1000, 1440 px, hell und dunkel), nicht auf einem
  iPhone: Sheet als `<dialog>` mit `showModal()` (Safari ab 15.4), Sperre des Scrollens über `overflow: hidden`
  am `<html>` (älteres iOS scrollt trotzdem), Container-Einheiten der großen Zahl, `:has()`, Unschärfe der
  Leisten, Safe-Area der Tab-Leiste, Wischen am Griff (gibt es noch nicht – geschlossen wird mit „Fertig“, Esc
  oder Tippen daneben).
- Die alten Seiten sehen bis zum Umbau gemischt aus (neue Schrift, Knöpfe und Marken, alter Aufbau); die
  Positionen-Tabelle läuft bei 768 px wie schon vorher wenige Pixel über.
- Ob „!“ in der Signal-Aktion neben der großen Zahl stört, ob der Fortschritt beim Prüfen ohne Amber reicht und ob
  der Zähler an „Prüfen“ (Zahl im Amber-Kreis, ohne „!“) so bleiben soll, hat der Besitzer noch nicht gesehen.

## 21. Zeile auf dem Foto markieren

**Umgesetzt am 2026-11-30.** Beim Prüfen zeigt der Ausschnitt die fragliche Zeile und markiert sie, statt die Stelle
aus der Zeilennummer zu schätzen (Abschnitt 20). **Entscheidung des Besitzers (2026-11-30):** ein eigener Modellaufruf
nach dem Einordnen, nur für Fotos mit einer Frage. Er kostet mehr als die Lage in der Leseanfrage, lässt das Lesen aber
unverändert.

### Was die API liefert

Ein eigenes Feld für die Lage gibt es nicht. Das Modell kann Koordinaten aber als Teil der strukturierten Ausgabe
schreiben. OpenAI empfiehlt dafür (Anleitung für GPT-5.4) ein festes Raster 0–999 mit Ursprung oben links und volle
Auflösung; die Bilder-Doku nennt genaue räumliche Angaben zugleich als Schwäche. Für gpt-6.1-terra nennt OpenAI weder
Bildgrößen noch Genauigkeit. Quellen: developers.openai.com/api/docs/guides/images-vision,
developers.openai.com/cookbook/examples/multimodal/document_and_multimodal_understanding_tips (abgerufen 2026-11-30).

**Auflösung (gemessen):** terra bekommt unsere Fotos in voller Auflösung, ohne `imageDetail`. Die gemeldeten
Eingabe-Tokens passen genau zu ⌈Breite/32⌉ × ⌈Höhe/32⌉ × 1,2 ohne Verkleinern (1512 × 2016 → 3629, 898 × 903 → 1010;
Differenz 2619 wie gemeldet).

### Messungen

Alle mit gpt-6.1-terra (`low`), Prompt und Schema v3, ohne Nachlesen; zusammen 20 Aufrufe für 30,1 US-ct (4 für die
Vorab-Prüfung, 16 in der Messphase mit freigegebenen 18 Aufrufen und rund 26 ct). Vier Testbons mit 3, 11, 27 und 50
Zeilen, zusammen 91; der lange ist teils schräg und gewölbt. Preise, Summen und Zeilenarten waren in allen Leseläufen
richtig.

| Variante | Läufe | Lage | Lesen |
| --- | --- | --- | --- |
| Rechteck je Zeile, in der Leseanfrage | 4 Bons | 91/91 bei der richtigen Zeile (von Auge), bei Schräglage auch mit dem Preis der Nachbarzeile: 5 von 49 Nachbarpaaren des langen Bons überlappen sich um mehr als 40 % | +9,5 % Kosten, +18 % Dauer; auf dem langen Bon zwei Namen schlechter als in den alten Läufen, auf einem anderen einer besser |
| Strecke je Zeile, in der Leseanfrage | 4 Bons | 91/91, schräg mitlaufend, jeweils mit dem eigenen Preis (von Auge) | Lesefehler im Bon-Text des langen Bons (Kürzel im Bon-Text ausgeschrieben) |
| Strecke, eigene Liste nach allen Zeilen | 4 Bons, der lange zweimal | vollständig und plausibel, nicht am Foto nachgesehen | Lesefehler auf dem langen Bon in **2 von 2** Läufen |
| **Kontrolle: unverändert, am selben Tag** | langer Bon, dreimal | – | Lesefehler in **1 von 3** Läufen, derselbe wie in einem Listen-Lauf |
| **Eigener Aufruf, terra** | langer Bon und ein Handyfoto (2000 × 2667, 29 Zeilen, schräg) | **79/79** (von Auge) | kann sich nicht ändern |
| Eigener Aufruf, gpt-6-luna | dieselben zwei Fotos | **unbrauchbar:** Zeilen um bis zu mehrere Zeilen verrutscht | – |

**Warum nicht in der Leseanfrage:** Die Bedingung war „nicht schlechter“, und sie ist nicht erfüllt. 2 von 2 gegen
1 von 3 sind zu wenige Läufe für einen Beweis. Die Kontrolle zeigt auch, dass der lange Bon ohne Koordinaten nicht
fehlerfrei bleibt. Die früheren 28 Lesungen mit Prompt v3 hatten keinen Lesefehler; ob Prompt und Modell damals
genau dieselben waren, lässt sich nicht belegen. Deshalb zählt nur die Kontrolle vom selben Tag. Ein falscher Bon-Text
hätte Folgen, weil gemerkte Regeln an ihm hängen. Der ursprünglich geplante Vergleich (alle 8 Bons, zwei Läufe)
wurde nach diesem Ergebnis nicht mehr gemacht.

**Kosten des eigenen Aufrufs (gemessen):** 0,74 US-ct beim langen Testbon und 0,87 ct beim Handyfoto, Dauer 9,0 und
5,4 s. gpt-6-luna kostet mit 0,09 und 0,10 ct etwa ein Achtel.

**Hochrechnung auf 40 Fotos im Monat** (gerechnet aus `ai_usage` vom 29.11. mit 25 gelesenen Fotos, also aus einem
einzigen Tag; keine gemessenen Monatskosten). Ursprünglich standen hier 2,41 $ im Monat. Darin steckten drei
Nachlesungen, die durch inzwischen behobene Fehler der App ausgelöst wurden (53,9 ct an diesem Tag, Abschnitt 22):

| Dieselben Tagesdaten, auf 40 Fotos hochgerechnet | alle Aufrufe ohne Zeilensuche | Zeilensuche, etwa 21 ct | Frage auf jedem Foto, etwa 32 ct |
| --- | --- | --- | --- |
| wie ursprünglich gerechnet, mit allen sechs Nachlesungen | 2,41 $ | +9 % | +13 % |
| **ohne die drei Nachlesungen durch behobene Fehler** | **1,55 $** | **+14 %** | +21 % |
| **dazu mit Regel 2 aus Abschnitt 22** (von den sechs nur noch Foto 30 für 15,3 ct) | **0,95 $** | **+22 %** | +34 % |

Mit `bebff60` stand in der letzten Zeile „mit beiden Regeln, keine Nachlesung mehr: 0,70 $, +30 %, +45 %“. Das setzte
Regel 1 voraus, die nach der Prüfung verworfen ist (Abschnitt 22).

Die etwa 21 ct (0,8 ct je Aufruf) gelten für 21 von 32 Fotos: So viele hatten eine Frage oder eine von Hand gesetzte
Einstufung (Obergrenze, denn nicht jede davon kam aus der Prüfliste). Im Leseaufruf wären es nach der Rechteck-Messung
nur etwa 4 ct gewesen (mit allen sechs Nachlesungen etwa 19 ct, dort angenommen wie bei terra).

**Nebenbei aufgefallen:** Von 150,9 ct an diesem Tag entfielen 106,9 ct (71 %) auf 6 Nachlesungen mit astra, je etwa
17,8 ct. Alle sechs galten danach. Ob sie wirklich besser waren, steht in Abschnitt 22.

### Umsetzung

- **Ablauf:** Nach dem Einordnen wird das Foto `done`. Hat es eine Frage (Kategorie, Gesundheit oder Rabatt offen,
  Bon nicht doppelt und nicht ganz ausgeschlossen), bekommt es `locate_status = 'queued'`. Der Worker sucht die Zeilen
  erst, wenn kein Foto mehr aufs Lesen oder Einordnen wartet, und prüft direkt davor noch einmal, ob es die Frage noch
  gibt. Mehr in docs/ARCHITEKTUR.md.
- **Kosten begrenzt:** Ein Foto wird nach einem Fehler oder einer unplausiblen Antwort nie von selbst noch einmal
  gesucht (`error`). Nur die üblichen Wiederholungen des AI SDK bei 429 und Störungen gibt es auch hier. Bei einem
  Neustart mitten im Aufruf wird er wiederholt. `AI_LOCATE_MODEL=` (leer) schaltet die Suche ab; bei
  `openai-compatible` ist sie aus, solange nichts eingetragen ist. Das Modell **nicht ohne Messung wechseln**, siehe
  nächster Punkt.
- **Plausibilität** (`checkPositions` in `shared/line-positions.ts`): Passen die Nummern nicht oder stehen die Zeilen
  nicht von oben nach unten, wird alles verworfen. Eine einzelne unplausible Zeile (zu kurz, zu steil, schräger als ihre
  Nachbarn) verliert nur ihre eigene Lage; stehen zwei Zeilen fast aufeinander, verlieren beide ihre Lage. Verglichen
  wird immer an derselben Stelle, damit eingerückte und kurze schräge Zeilen nicht stören. Auf allen gespeicherten
  terra-Antworten mit Strecke (311 Zeilen) bleibt jede Zeile erhalten. **Gleichmäßig verrutschte Zeilen erkennt die
  Prüfung nicht:** Von den falschen luna-Antworten blieben 78 von 79 Zeilen übrig.
- **Daten:** Migration 12 ergänzt `photos.line_positions` und `locate_status` und erlaubt in `ai_usage` die Art
  `locate`. Die Tabelle wird dafür neu angelegt, alle Zeilen behalten ihre ID. Der Plan kam ohne Datenbankänderung
  aus, weil er die Lage in der Lesung speichern wollte. Für den eigenen Aufruf braucht es den Zustand und die Kosten.
- **Oberfläche:** `ReviewItem.mark` (`lineMark`) liefert Strecke, Balkenhöhe (85 % des Zeilenabstands, mit Grenzen)
  und den Rand aller Zeilen. `markView` (`shared/review-crop.ts`) zeigt die Zeile in der Mitte und in der Breite alle
  Zeilen samt Preis. Der Balken in `--sig-mark` läuft schräg mit, multipliziert mit dem Foto, und erscheint erst,
  wenn das Foto geladen ist. Ohne Lage bleibt der geschätzte Ausschnitt ohne Balken wie bisher.
- **Nicht umgesetzt:** Ausschnitte für Nahtstellen, Datum, Duplikat und Währung bleiben geschätzt (kein Aufruf nur
  dafür). Auch der Fotobetrachter und das Positions-Detail zeigen keinen Balken. Ältere Fotos bleiben ohne Lage.
  Dasselbe gilt für Fragen, die erst später dazukommen, zum Beispiel durch „Kein Duplikat“, Nachtragen oder Trennen,
  wenn das Foto bis dahin ohne Frage war.

### Geprüft und nicht geprüft

Tests in `shared/line-positions.test.ts`, `shared/review-crop.test.ts`, `server/migrations.test.ts`,
`server/usage.test.ts` und `server/worker.test.ts`, darunter wann ein Aufruf stattfindet und wann nicht
(nachgestellte API). Auf einer Kopie der echten Datenbank lief Migration 12 mit Sicherung: 86 Kosten-Zeilen, Bons,
Positionen und Fotos unverändert, Integrität ok, kein Aufruf für die 32 vorhandenen Fotos (im Mock gestartet). Die
bezahlten Antworten liefen mit `lesung-<name>` durch die App (Mock): 55 Fragen auf zwei Fotos, alle mit Markierung.
Einige davon sind in headless Chromium angesehen, bei 390 und 1440 px, in Karten und Liste, einzelne dunkel: schräge
Stellen, eine Rabattfrage, der Preis in der nächsten Zeile, Antippen öffnet den Betrachter. Ohne Lage sind die
Ausschnitte auf 30 von 30 Karten bei 390 px so groß und so platziert wie vorher (auf ganze Pixel gemessen).

**Nicht geprüft:** der eigene Aufruf mit dem echten Modell **in der App** (gemessen ist derselbe Prompt in einem
Skript), mehr als zwei Fotos, quer oder stark schräg fotografierte Bons, zerknitterte Bons, Teile langer Bons, die Zuordnung zu
den Zeilen nach einem Nachlesen (die Suche bekommt die gültige Lesung), die Grenzen des OpenAI-Kontos mit dem zusätzlichen
Aufruf, die tatsächlichen Kosten im Alltag und iPhone Safari (`mix-blend-mode` auf dem SVG, verzögertes Laden im
verschobenen Ausschnitt). Die Lage ist nur von Auge geprüft, ohne Referenz.

Antworten, Fotos mit eingezeichneten Linien, Prompt-Varianten (`ai-*.patch`) und Skripte liegen in
`data/eval/prototypen/zeilenlage/` (nicht im Repository).

## 22. Weniger nachlesen

**Umgesetzt am 2026-11-30 (`bebff60`), nach einer unabhängigen Prüfung am 2026-12-02 korrigiert.** Bei Auffälligkeiten
liest astra ein Foto noch einmal (Abschnitt 1), im Schnitt für 17,8 US-ct.

**Entscheidung des Besitzers (2026-11-30, nach der Prüfung):** Regel 1 entfällt, Regel 2 bleibt mit Korrekturen. Im
Zweifel nachlesen, Präzision geht vor Kosten. **Ergänzt am 2026-12-02:** Übernimmt das Nachbarfoto die Zeile nicht, wird
das Nachlesen nachgeholt – „spart Geld, wo das Warten klappt, und nichts bleibt ohne zweite Lesung unsicher“.

1. ~~Nur ein Preis ist unsicher, aber die Bonsumme stimmt: nicht nachlesen.~~ **Geprüft und verworfen**, siehe unten.
2. **Nur der Preis einer abgeschnittenen Zeile am Rand ist unsicher** (letzte Zeile eines Fotos ohne Summe oder erste
   Zeile eines Fotos ohne Kopf): nicht sofort nachlesen, sondern auf das Nachbarfoto warten, auf dem die Zeile ganz zu
   sehen ist – aber nur, solange ein solches Foto später im selben Upload noch kommen kann. Übernimmt es die Zeile bis
   zum Ende des Uploads nicht, wird das Foto doch nachgelesen (**Nachholen**, siehe unten).

Stimmt eine Summe nicht, wird weiter nachgelesen. Die Markierung als unsicher (`price_status`, `read_status`) und die
Wahl zwischen beiden Lesungen (`preferReread`) bleiben. Getrennt davon regelt `findSeam`, welche Lesung der letzten
Zeile eines oberen Fotos gilt, wenn das untere sie auch zeigt; das ändert Beträge, nicht das Nachlesen.

### Befund: die ersten 6 Nachlesungen

Alle vom 29.11., alle Bons aus derselben Filiale eines Discounters, zusammen 106,9 ct. Beide Lesungen wurden Feld für
Feld verglichen, die Unterschiede von Hand am vergrößerten Foto beurteilt (ohne Modellaufruf):

- **Kein Betrag hat sich geändert:** 196 Zeilen, kein Unterschied bei Preis, Zeilenart, Menge, Bezug, Datum, Uhrzeit
  oder Summe, keine Zeile fehlte oder kam dazu. 195 Preise wurden am Foto abgelesen, keiner war falsch, weder in der
  ersten noch in der zweiten Lesung; ein Preis ist dort nicht ganz lesbar. Alle vier Bons ergeben schon mit den ersten
  Lesungen die gedruckte Summe.
- **Auslöser:** Bei drei Fotos (53,9 ct) wich die Summe nur durch Fehler der App ab: untere Teile allein geprüft und
  Pfand-Vorzeichen, beides in Abschnitt 19 behoben. (Auf einem davon war auch der Preis der ersten Zeile unsicher; sie
  wiederholt eine Zeile des oberen Fotos.) Bei den anderen drei (53,0 ct) war genau ein Preis unsicher: zweimal in der
  abgeschnittenen letzten Zeile oben, einmal mitten in einem Bon mit stimmiger Summe. Nach Aufnahmezeit sortiert hätte
  die App vor diesen Regeln nur noch diese drei nachgelesen.
- **Was ohne Nachlesen wegfällt:** Den **Bon-Text** las astra öfter richtig. Von 33 Unterschieden war 26-mal die zweite
  Lesung richtig (18-mal hatte die erste nur einen verklecksten Buchstaben als „?“ gelesen) und 2-mal die erste; 2-mal
  waren beide falsch, 3-mal ist die Stelle nicht lesbar. Von 52 inhaltlich verschiedenen **Produktnamen** waren 29
  gleichwertig und einer nicht zu entscheiden. Bei 16 war die zweite Lesung etwas klarer, bei 4 richtig statt falsch,
  bei 2 die erste besser. Mit den ersten Lesungen hätte die App bei 4 Texten zusätzlich nachgefragt, bei 2 weiteren
  Zeilen nur zusätzlich nach der Kategorie, dafür bei einer Zeile nicht mehr nach der Kategorie.

Sechs Fotos eines Händlers sind wenig. Dass astra nie einen Betrag korrigiert, folgt daraus nicht.

### Regel 1: geprüft und verworfen

Regel 1 galt mit `bebff60` vom 30.11. bis zur Prüfung (`priceSettledBy`, `priceInDoubt` in `server/logic.ts`). Sie ist
samt Code und Tests entfernt; `judgeAlone` und die Bewertungsskripte bewerten wieder wie vor `bebff60` (`ecbef35`). Gründe:

- **Eine stimmige Summe prüft einen einzelnen Preis nicht unabhängig.** Zwei vertauschte Preise oder zwei zu einer
  verschmolzene Zeilen ergeben trotzdem die richtige Summe.
- **Der unsichere Preis kann aus der Summe hergeleitet sein.** Auf dem einzigen der 6 Fotos, auf das die Regel zutraf,
  begründen beide Modelle ihn in der Notiz mit der Summe der Steuergruppe. Ist dann eine andere Zeile falsch gelesen
  oder übersehen, gleicht der hergeleitete Preis genau diesen Fehler aus.
- **Stand `bebff60`, mit absichtlich eingesetzten Fehlern gemessen:** In 21 Fällen hob ein als sicher gelesener
  Fehler den unsicheren Preis genau auf; es wurde nicht nachgelesen, und der Bon zeigte keinen Hinweis. Diese und die
  übrigen Zahlen der damaligen Messung gelten für den verworfenen Stand und stehen deshalb nicht mehr hier.

### Regel 2: Randzeile wartet auf das Nachbarfoto

Sie steht in `checkReading`/`rereadReasons` (`waitsForNeighbor`, `server/logic.ts`), den Zusammenhang liefert `judge`
(`server/worker.ts`):

- **Probeweise zuordnen:** `judge` ordnet das Foto mit denselben Schritten zu wie danach wirklich (`placePhoto`,
  `joinParts`), liest die sichtbaren Zeilen und rollt alles zurück. So zählt genau das, was später sichtbar ist.
  `placePhoto` und `joinParts` dürfen deshalb nur die Datenbank ändern.
- **Nur genau ein** unsicherer oder unlesbarer Preis unter den sichtbaren Zeilen des Fotos, und er steht in einer
  **offenen Randzeile**: die erste Zeile eines Fotos ohne Kopf, über dem (auch probeweise) kein Foto hängt, oder die
  letzte Zeile eines Fotos ohne Summe, unter dem keins hängt und dessen Bon keine Summe hat. Ist die Summe zu sehen,
  aber nicht lesbar, ist unten nichts abgeschnitten. Ein unlesbarer Preis wartet ebenfalls, astra bekäme dasselbe
  angeschnittene Foto. Sind beide Randzeilen unsicher, wird nachgelesen.
- **Das Nachbarfoto kann noch kommen** (`neighborsToCome`): Gefragt wird, wenn alle Fotos davor zugeordnet oder
  gescheitert sind. Es zählen nur Fotos, die später im selben Upload stehen und noch keinem Bon gehören; ihr Status
  zählt nicht, sonst hinge das Ergebnis davon ab, wie schnell ein späteres Foto gelesen wurde.
  - unter der letzten Zeile: ein Foto aus der Mediathek (`auto`, `joinParts` setzt in beide Richtungen an) oder eine
    „Fortsetzung“ direkt nach diesem Foto. Eine „Fortsetzung“ weiter hinten hängt an ihrem eigenen Vorgänger, ein
    „Neuer Bon“ kommt nie unter ein anderes Foto.
  - über der ersten Zeile: nur wenn dieses Foto `auto` ist und später ein `auto`-Foto kommt. Über einen „Neuer Bon“
    setzt `joinParts` nichts, eine „Fortsetzung“ kommt unter ihr voriges Foto. Ein späteres Kamerafoto über einem Foto
    aus der Mediathek ist möglich, aber selten; dort wird nachgelesen.
  - `lastInUpload` (Summe fehlt am Ende des Uploads) ist unverändert.
- **Was die Prüfung an `bebff60` fand, jetzt behoben** (je ein Test in `server/worker.test.ts`): Die erste Zeile ohne
  Kopf wartete auch auf einem einzelnen oder dem letzten Foto eines Uploads, die letzte Zeile, wenn das nächste
  Kamerafoto „Neuer Bon“ war, und nach „Erneut versuchen“ beide, obwohl die späteren Fotos schon zugeordnet waren.
  Jetzt wird in allen drei Fällen nachgelesen.
- **Ersetzt das Nachbarfoto die Zeile nicht** (nicht verbunden, nur vorgeschlagen, dort nicht sicher gelesen, oder es
  kommt keins mehr), wird das Nachlesen nachgeholt.

### Nachholen (seit 2026-12-02)

Wie bei `ecbef35` bekommt jeder unsichere Preis eine zweite Lesung, nur später: erst, wenn feststeht, dass das
Nachbarfoto ihn nicht übernommen hat (`server/worker.ts`, Abschnitt „Nachlesen nachholen“; Datenbank Schritt 14).

- **Merken:** Wird ein Foto nur wegen Regel 2 nicht nachgelesen (`readReceipt` meldet `waited`), steht in derselben
  Transaktion wie das Zuordnen `photos.catch_up = 'waiting'` und die wartende Zeile in `catch_up_line`.
- **Wann entschieden wird:** wenn das letzte Foto des Uploads an der Reihe war – zugeordnet oder gescheitert, hinter
  `await turn`. „Letztes“ heißt: Kein anderes Foto des Uploads ist noch in der Schlange oder wird gelesen. Dann kann
  kein Nachbarfoto mehr kommen, auch nicht, wenn spätere Fotos gescheitert, gelöscht oder einem anderen Bon zugeordnet
  sind. Beim zugeordneten Foto in der Transaktion des Zuordnens, beim gescheiterten in einer eigenen.
  - Die Zeile ist ausgeblendet (`overlap = 1`), das Nachbarfoto hat sie übernommen: `settled`, nichts zu tun.
  - Der Nutzer hat den Preis bestätigt („passt so“), geändert, die Position gelöscht oder den Bon in Euro umgerechnet,
    oder Nachlesen ist ausgeschaltet: `skipped`, kein Nachholen, kein Aufruf.
  - Sonst `queued`: Das Foto, mit dem der Upload endet, liest es nach, **bevor es seinen Platz in der Reihenfolge
    freigibt**. Niemand ordnet dazwischen zu; das Ergebnis hängt deshalb nicht davon ab, wie schnell gelesen wird oder
    wie viele Fotos gleichzeitig (Test mit 1, 3 und 8). Die Fotos danach warten so lange mit dem Zuordnen, wie bei
    jedem Nachlesen.
- **Was die zweite Lesung ändert:** nur die wartende Zeile. Ihre Entsprechung wird über ähnlichen Bon-Text gesucht,
  bei angeschnittenem Text über die Stelle (`catchUpCounterpart`); gleiche Zeilenart vorausgesetzt. Welcher Preis gilt,
  entscheidet `catchUpPrefersSecond` wie `preferReread`: Stimmt die Bonsumme mit genau einem der beiden, dieser; sonst
  der sicherer gelesene; bei Gleichstand der zweite. Gilt der zweite, ändern sich an der Position nur `price_cents`,
  `price_status` und `read_status`; Text, Name, Kategorie, Gesundheit, Bezug, Ausschluss und Datum bleiben, auch alles
  andere vom Nutzer. Der Nutzer wird kurz vor dem Übernehmen noch einmal gefragt: Hat er inzwischen bestätigt oder
  geändert, bleibt sein Wert. Die übrigen Zeilen bleiben aus der ersten Lesung – sie sind schon eingeordnet und
  vielleicht bearbeitet.
- **Danach:** `relinkReceipt`, dann `joinParts` (mit dem richtigen Preis passt eine Nahtstelle vielleicht sicher, die
  vorher nur ein Vorschlag war) und die Prüfung auf Duplikate, wie nach dem Zuordnen. Überlappungen und die
  gespeicherten Zeilenpaare (`part_links`) bleiben, wie sie beim Zusammensetzen waren (wie nach einer Änderung von Hand).
- **Gespeichert:** `photos.extraction` bleibt die erste Lesung unverändert (so verwirft die Zeilensuche ihr Ergebnis
  nicht). `photos.reread` hat Grund „Preis unsicher“, die zweite Lesung vollständig und unter `catchUp` die Zeile, ob
  ihr Preis übernommen wurde und die Werte davor; `reread_model` ist das Nachlese-Modell.
- **Anzeige** (Bon, „Fotos“, `PhotoReading.catchUp`): „Gelesen mit terra, später nachgelesen mit astra“, darunter „Die
  letzte Zeile war angeschnitten und ihr Preis unsicher; kein Foto darunter hat sie übernommen. Deshalb wurde dieses
  Foto später noch einmal gelesen.“ (bei der ersten Zeile „… kein Foto darüber …“) und „Für „GOUDA JUNG“ gilt der Preis
  der zweiten Lesung: 2,49 € statt 2,59 €. Alle anderen Zeilen stammen aus der ersten Lesung (terra).“ Gewinnt der erste
  Preis: „Für „…“ bleibt der Preis der ersten Lesung: 2,59 €.“ Weitere Preisunterschiede der zweiten Lesung folgen als
  Liste. Ohne Amber (bloße Auskunft); an der Zeile selbst steht wie bei jedem Nachlesen mit verschiedenen Preisen
  „Preis prüfen“. In headless Chromium bei 390 und 1280 px, hell und dunkel, neben einem gewöhnlich nachgelesenen Foto
  angesehen.
- **Kosten:** am Foto als `reread` (`recordCalls` im Worker), auch ein gescheiterter Aufruf. Scheitert er, gilt die
  erste Lesung, und es wird nicht von selbst wiederholt.
- **Neustart:** Ein `queued` bleibt stehen und wird beim nächsten Holen (`takeNext`, mit eigenem Platz in der
  Reihenfolge) genau einmal nachgeholt; danach steht `done`. Wartende Fotos eines Uploads, in dem nichts mehr läuft
  (nach einem Neustart zwischen Scheitern und Entscheiden, oder wenn das letzte Foto noch in der Schlange gelöscht
  wurde), entscheidet `sweepWaiting` beim nächsten Holen. Nur wenn der Server mitten im Aufruf beendet wird, läuft
  der Aufruf noch einmal (Kosten doppelt), wie beim ersten Lesen.

### Welche Lesung der letzten Zeile oben gilt (`findSeam`)

Grundsatz wie vor `bebff60`: Je Zeilenpaar an der Nahtstelle zählt die Lesung oben, die Wiederholung unten wird
ausgeblendet; eine angeschnittene letzte Zeile oben, die die exakte Überlappung verwirft (`dropPrevLast`), ersetzt die
Zeile danach. `bebff60` ließ eine unsichere letzte Zeile oben **immer** der Zeile unten weichen, außer beide waren gleich.
Dabei gingen sicher gelesene Preise verloren (`readStatus` ist auch bei nur unsicherem Text nicht `ok`):

| Nachgestellter Fall | `ecbef35` | `bebff60` | jetzt |
| --- | --- | --- | --- |
| „Fortsetzung“ oder bestätigter Vorschlag: oben Brot 2,29, Milch 1,15, Käse 2,99 (nur Text unsicher), unten Milch 1,15, Käse ohne Preis, Eier 1,99; gedruckt 8,42 | 8,42 | 5,43 | 8,42 |
| automatisch zusammengesetzt (lange Überlappung), letzte Zeile oben nur im Text unsicher, unten ein falscher Preis darin und dieselbe Zeile mit 0 € | richtig | ihr Preis fehlt (Beispiel der Prüfung: 26,81 statt 28,00 €) | richtig |
| wie davor, die Zeile fehlt unten, das untere Foto hat keine Summe | richtig | Preis und Markierung fehlen | richtig |

**Jetzt** (`lowerReadingCounts`) gilt die Lesung unten nur, wenn alles zutrifft: Die letzte Zeile oben hat ein Paar in der
Überlappung, und es gibt mindestens ein weiteres Paar (eine einzelne gleiche Zeile kann zufällig passen: zweimal
gekauft, Pfand); unten sind Text und Preis sicher gelesen, oben nicht; der Nutzer hat an der Zeile oben nichts
entschieden (Kategorie, Gesundheit, Bezug, „passt so“); und entweder ist der Preis oben unsicher oder unlesbar, oder
beide Preise sind gleich. Im zweiten Fall bestätigt das Nachbarfoto die Zeile: Es gilt die sichere Lesung, „unsicher“
verschwindet aus dem Bon (auch im nachgespielten Upload, dort hat ein oberes Foto genau so eine letzte Zeile).

- Stärke, Paare und `matchedItems` werden vorher bestimmt und sind wie bei `ecbef35`. Ob und mit welchem Teil verbunden
  wird, ändert sich nicht; auch der Rang (`seamScore`) rechnet mit allen Paaren.
- Gespeichert wird die ersetzte Zeile nicht als Paar (`pairsOf`), wie eine angeschnittene Zeile: Die Gegenüberstellung
  zeigt dann ein Paar weniger, als Zeilen ausgeblendet sind.
- Trennen holt sie zurück (`upper_dropped_line`). Neu: Wird über einem Mittelteil getrennt, bleibt dessen ersetzte
  letzte Zeile ausgeblendet, denn die Nahtstelle darunter besteht weiter (vorher zählte sie danach doppelt).
- Die erste Zeile unten bleibt wie bei `ecbef35`: Eine unsichere erste Zeile gilt als Wiederholung, wenn die exakte
  Überlappung sie überspringt (`skipNext`).

### Kosten bei gescheiterter Bewertung

Scheitert `judge`, nachdem die erste Lesung bezahlt ist, wirft `readReceipt` einen `JudgeError` mit dieser Lesung, und
der Worker speichert ihre Tokens und Kosten. Vorher stand dort ein gescheiterter Aufruf ohne Kosten. Das Foto geht auf
`error` wie zuvor.

### Prüfung am 2026-12-02

Alles ohne Modellaufruf. Vergleichsskripte im Scratchpad, nicht im Repository.

- **`findSeam` gegen `ecbef35`,** 297 145 zufällige Fälle (3 × 100 000 mit festem Startwert): erfundene Bons mit 4–32
  Zeilen, Pfand, Rabatt und zweimal gekauften Artikeln, zwei Fotos mit 0–22 Zeilen Überlappung; Lesefehler innen
  (falscher oder unlesbarer Preis, unsicherer Text, fehlende Zeile, 1 % falsch, aber als sicher gelesen) und häufiger an
  den Rändern (angeschnittener Text, unsicherer, falscher oder unlesbarer Preis, fehlende Zeile). Gleiche Zeilen
  (zweimal gekauft) gelten als austauschbar.
  - Stärke und Paare sind in **allen** Fällen gleich.
  - Anders ausgeblendet wird in 19 476 Fällen (15 336 sichere, 4 120 schwache Nahtstellen, 20 ohne). **In keinem** geht
    ein sicher gelesener Preis verloren oder zählt eine Zeile doppelt, die bei `ecbef35` einmal zählte.
  - 11 228 besser (eine sichere Lesung ersetzt eine unsichere, davon 1 715 mit weniger falschen Beträgen), 8 245 ohne
    Folge für die Beträge (meist ein besser gelesener Text). **3 schlechter gegenüber der Wahrheit:** unten war der
    Preis falsch, aber als sicher gelesen, oben unsicher, aber richtig. Die Regel vertraut der sicheren Lesung.
  - Fehler, die `ecbef35` genauso hat, sind unter „Grenzen“ beschrieben.
- **Worker gegen `ecbef35`:** 200 erfundene Uploads mit 657 Fotos (lange Bons in 2 oder 3 Teilen, 40 % ohne Lesefehler,
  fremde Bons dazwischen, oben zuerst, rückwärts oder gemischt, ein Viertel auf zwei Uploads verteilt, einige als
  Kamera-Serie), je mit 1, 3 und 8 gleichzeitigen Fotos. Bons, Verbindungen (Zustand und Stärke) und alle Beträge sind
  wie bei `ecbef35`, bei 1, 3 und 8 gleichzeitig dasselbe. Ohne Lesefehler gibt es keinen Unterschied.
  - **Mit Nachholen (2026-12-02):** 190 Nachlesungen (`ecbef35` 206, ohne Nachholen 166). 39 Fotos haben gewartet: Bei 15
    hat das Nachbarfoto die Zeile übernommen, 24 wurden nachgeholt (17-mal war das Nachbarfoto nicht verbunden, 3-mal
    nur vorgeschlagen, 4-mal verbunden, die Zeile unten aber nicht sicher). **Kein Foto** hat am Ende einen unsicheren
    Preis, der weder nachgelesen noch vom Nachbarfoto übernommen ist. „Preis unsicher“ fehlt als Grund nur noch bei 23
    Fotos: bei den 15 übernommenen, bei einem, dessen Zeile das schon zugeordnete Foto darunter gleich beim Zuordnen
    übernahm, und bei 7, die aus einem anderen Grund (Summe) ohnehin nachgelesen wurden. Bons, Verbindungen und Beträge
    bleiben wie bei `ecbef35`; der Mock liest beim Nachlesen dasselbe, Unterschiede durch eine bessere zweite Lesung
    zeigt der Vergleich deshalb nicht (dafür die Tests).
  - Stand `df14cf5`, ohne Nachholen: 166 Nachlesungen; in 24 der 47 Fälle blieb der Preis ohne Nachlesen unsicher.
- **Die 6 Fotos mit ihrer ersten Lesung** (`data/eval/prototypen/nachlesen/lesungen.json`, über den Mock durch Worker
  und Datenbank, je mit 1, 3 und 8 gleichzeitigen Fotos, überall dasselbe):

  | Reihenfolge | `ecbef35` | `bebff60` | jetzt |
  | --- | --- | --- | --- |
  | ein Upload, nach Aufnahmezeit; Foto 30 in einem eigenen | 3 Fotos | keins | nur Foto 30 |
  | ein Upload, rückwärts | 4 | keins | nur Foto 30 |
  | jedes Foto einzeln, nach Aufnahmezeit | 3 | 2 (obere Teile: Summe fehlt) | dieselben 2 und Foto 30 |
  | jedes Foto einzeln, rückwärts (unten zuerst) | 4 | keins | ein unterer Teil (darüber kommt nichts mehr) und Foto 30 |

  Alle vier Bons haben in jedem Lauf die richtige Summe. In beiden langen Bons ersetzt jetzt das untere Foto die
  unsichere letzte Zeile des oberen; sichtbar ist dort keine unsichere Zeile mehr (vorher je eine). Mit Nachholen
  (2026-12-02) dasselbe: Beide wartenden Fotos übernimmt ihr Nachbarfoto, nachgeholt wird keins.
- Tests: `server/logic.test.ts` (Regeln, `findSeam` mit den nachgestellten Fällen, Nachholen) und
  `server/worker.test.ts` („Nachlesen: Regeln aus PLAN.md Abschnitt 22“, darin „Nachholen“: nicht verbunden, verbunden
  ohne Übernahme, übernommen, spätere Fotos gescheitert oder fremd, Nutzer bestätigt oder ändert vorher und während des
  Aufrufs, Kosten mit der nachgestellten API, Neustart mit `queued` und `waiting`, 1, 3 und 8 gleichzeitig) sowie
  `server/migrations.test.ts` (Schritt 14). Gegen den Stand `0ccc41f` (mit `bebff60`) liefen 23 der damals neuen und
  geänderten Tests rot, darunter jeder oben genannte Fehler.

### Kosten (Hochrechnung)

Von den 6 Fotos vom 29.11. würde nach Aufnahmezeit nur noch Foto 30 nachgelesen (15,30 ct). Mit den Tagesdaten vom
29.11. (25 gelesene Fotos, 150,9 ct, davon 106,9 ct für die 6 Nachlesungen) sind das (150,9 − 106,9 + 15,3) / 25 × 40
≈ **0,95 $ bei 40 Fotos im Monat**, ohne Zeilensuche. Die Zeilensuche mit etwa 21 ct sind dann rund 22 % mehr
(Abschnitt 21). Das ist eine Hochrechnung aus einem einzigen Tag, kein gemessener Monat. Das Nachholen ändert daran
nichts: Bei den beiden wartenden Fotos dieses Tages übernimmt das Nachbarfoto die Zeile. Wo es das nicht tut, kostet
jedes nachgeholte Foto eine Nachlesung wie bei `ecbef35` (etwa 17,8 ct). Die 0,70 $ von `bebff60` setzten Regel 1
voraus und gelten nicht mehr.

### Grenzen

Bewusst nicht gebaut, vom Besitzer so entschieden:

- **Genau 2 gemeinsame Zeilen und ein falscher Randpreis:** Die kurze Überlappung mit einem anders gelesenen Preis ist
  nur ein Vorschlag. Korrigiert das Nachholen den Preis, wird danach zusammengesetzt (Test). Sonst zählen beide Teile,
  bis der Besitzer bestätigt (im Beispiel 11,66 statt 8,42 €); hingewiesen wird mit dem Vorschlag, „Teil fehlt?“ und
  „1 unsicher“. Nach dem Bestätigen gilt die sichere Zeile unten (Test).
- **„Fortsetzung“, bei der nur die abgeschnittene Zeile überlappt:** Sie kann doppelt zählen (10,51 statt 8,42 €), „Summe
  weicht ab“ erscheint. Foto 2 wird deshalb nachgelesen, Foto 1 wird nachgeholt, wenn seine Randzeile gewartet hat.
- **Eine von Hand korrigierte Summe** wird beim Ansetzen eines weiteren Fotos überschrieben (alter Fehler in
  `refreshReceiptMeta`) und kann dann ein zusätzliches Nachlesen auslösen.

Weitere Grenzen:

- **Nachholen ist später als Nachlesen:** Solange oben noch der falsche Preis steht, kann die Summe am Foto darunter
  abweichen; es wird dann selbst nachgelesen (Test „verbunden, aber unten nicht sicher gelesen“). Das ist ein Aufruf mehr
  als bei `ecbef35`, wenn erst die zweite Lesung oben den Preis korrigiert.
- **Nachgeholt wird nur die wartende Zeile.** `ecbef35` hätte bei gewonnenem Nachlesen die ganze zweite Lesung genommen,
  auch besser gelesene Texte und Namen; hier bleiben die anderen Zeilen aus der ersten (sie sind dann schon eingeordnet).
  Lässt die zweite Lesung die Zeile weg oder ist sie dort nicht zuzuordnen, bleibt die Zeile, wie sie war; nachgelesen
  ist sie trotzdem (Grund und zweite Lesung stehen am Foto).
- **Nachbarfoto in einem späteren Upload:** Regel 2 wartet nur auf Fotos desselben Uploads; nachgeholt wird am Ende des
  eigenen Uploads, auch wenn ein späterer Upload die Zeile noch übernimmt.
- **Fotos, die vor Schritt 14 gewartet haben** (Regel 2 ohne Nachholen, seit `bebff60`), haben keinen Vermerk und werden
  nicht nachgeholt.
- **Trennt der Besitzer später** an der Nahtstelle, die die Zeile übernommen hat, kommt sie unsicher zurück, ohne
  Nachlesen.
- **Die sichere Lesung unten gilt, auch wenn sie falsch ist** (3 von 297 145 Zufallsfällen, nur mit einem Lesefehler,
  den das Modell als sicher meldet).
- **Wie bei `ecbef35`** (in den Zufallsfällen genauso häufig wie dort): Verwirft die exakte Überlappung eine
  angeschnittene letzte Zeile oben, deren Preis sicher gelesen ist, und ist diese Zeile unten unlesbar oder fehlt sie,
  geht ihr Preis verloren (im Beispiel 5,43 statt 8,42 €). Passt eine angeschnittene letzte Zeile oben weder im Text
  noch im Preis zu ihrer Zeile unten, zählen beide; die obere ist als unsicher markiert. Fehlt unten in einer langen
  Überlappung die letzte Zeile des oberen Fotos, kann die Zeile danach als Wiederholung ausgeblendet werden.

### Nicht geprüft

Echte Modellaufrufe (auch beim Nachholen), ob astra in den übersprungenen Fällen etwas gefunden hätte, andere Händler
als in den 6 Fotos, wie oft Regel 2 im Alltag greift und wie oft das Nachbarfoto die Zeile dann wirklich ersetzt, ein
echter Neustart mitten im Nachholen (nur nachgestellt), die Anzeige eines nachgeholten Fotos in Safari, echte falsch gelesene
Randpreise (alle beobachteten waren richtig), echte Mittelteile mit unsicheren Preisen und die Gegenüberstellung der
Zeilenpaare in der Oberfläche mit einer ersetzten Zeile (nur über die API geprüft).

Beide Lesungen der 6 Fotos, das Auswertungsskript und die Urteile liegen in `data/eval/prototypen/nachlesen/` (nicht
im Repository).

## 23. Unsichtbare Zeichen

**Umgesetzt am 2026-11-30**, vom Besitzer freigegeben.

### Der Fehler

terra und astra schreiben manchmal Zeichen in Bon-Text und Namen, die niemand sieht. Auf einer Kopie der echten
Datenbank (Version 11, 596 Positionen) sind es ein U+00AD (weiches Trennzeichen) in einem Bon-Text und zwei U+200B in
einem Namen. `displayText` entfernte solche Zeichen für die Anzeige. `ruleKey` machte daraus aber ein Leerzeichen,
wie aus jedem Satzzeichen. Derselbe gedruckte Text bekam so zwei Schlüssel: „Mustersaft“ wurde `MUSTERSAFT`, mit
U+00AD in der Mitte aber `MUSTER SAFT`. Eine gemerkte Regel galt dann nicht für beide Lesungen, und derselbe Artikel
konnte zwei Regeln haben, die sich widersprechen. In der echten Datenbank gibt es genau einen solchen Fall; beide
Regeln stammen aus Entscheidungen des Besitzers.

### Welche Zeichen

Die Liste steht nur in `shared/text.ts` (`stripInvisible`), für Server und Browser gemeinsam.

| Zeichen | Behandlung | Warum |
| --- | --- | --- |
| alles ohne Anzeige laut Unicode (`Default_Ignorable_Code_Point`): U+00AD, Zeichen ohne Breite (U+200B–200D, U+2060, U+FEFF), Schreibrichtung (U+061C, U+200E/F, U+202A–202E, U+2066–2069), Varianten-Auswahl (U+FE00–FE0F), Tags (ab U+E0000) | fallen ersatzlos weg | Auf dem Bon ist dort keine Lücke. |
| Steuerzeichen (Cc) außer Umbrüchen | fallen ersatzlos weg | Sie zeigen nichts. |
| Tab und Zeilenumbrüche (auch U+0085, U+2028/9) | Leerraum | Sie trennen Wörter, die sonst zusammenkleben. |
| geschützte und schmale Leerzeichen (U+00A0, U+202F, U+2007 …) | Leerraum | Man sieht die Lücke. |
| zerlegte Buchstaben („a“ + U+0308) | zusammengesetzt (NFC) | Sie sehen aus wie „ä“, hatten aber einen anderen Schlüssel. |
| Buchstaben, Umlaute, Satzzeichen, Platzhalter („?“, „▯“, U+FFFD) | bleiben | Man sieht sie. |

Es ist eine feste Liste statt der Unicode-Abfrage `\p{…}`, damit ein neues Bun oder ein anderer Browser nicht anders
entscheidet. Ein Test vergleicht sie mit den Unicode-Daten. Zusammengesetzte Emojis enthalten solche Zeichen und
zerfallen in eingegebenen Namen in ihre Teile. Das ist in Kauf genommen, auf Bons gibt es sie nicht.

`displayText` macht danach aus jedem Leerraum ein einfaches Leerzeichen und entfernt ihn am Rand. `ruleKey` beginnt
jetzt mit `displayText`. Der Schlüssel hängt also nur davon ab, wie der Text angezeigt wird.

### Umsetzung

- **Neue Lesungen** bereinigt nur `extractReceipt` (`server/ai.ts`), und zwar alle Texte der Antwort mit
  `displayText`. Jede Lesung kommt dort vorbei, bevor sie bewertet, verglichen oder gespeichert wird: die erste
  Lesung, das Nachlesen, der Mock (auch `lesung-<name>`) und die Bewertungsskripte. `rawText` in `photos.extraction`
  und `items.raw_text` sind dadurch gleich, und die Prüfliste findet Ausschnitt und Markierung. Auch die Zeilensuche
  bekommt den bereinigten Text. Prompt, Schema und Modelle sind unverändert. Neue Läufe der Bewertungsskripte
  enthalten ebenfalls keine unsichtbaren Zeichen mehr.
- **Andere Vergleiche:** Händler (`sameMerchant`), Schlüsselwörter und Prozente (`server/lines.ts`) und die Suche auf
  der Positionen-Seite (`normalizeSearch`) beginnen jetzt mit `stripInvisible`. Die Gegenüberstellung an
  Nahtstellen benutzt `displayText` statt einer eigenen Kopie. Zusammensetzen, Duplikate und der Vergleich zweier
  Lesungen rechnen mit `ruleKey`; Regeln, Gesundheit und „gleicher Bon-Text“ mit dem gespeicherten `rule_key`.
  Produktarten des Modells und eingegebene Namen und Händler speichert der Server bereinigt. Einen Namen nur aus
  unsichtbaren Zeichen lehnt er ab.
- **Migration 13** (`rebuildRuleKeys`) rechnet `rule_key` aller Positionen und Regeln neu. Aus dem alten Schlüssel
  einer Regel lässt sich der neue nicht rechnen, weil das unsichtbare Zeichen dort schon ein Leerzeichen ist. Eine
  Regel folgt deshalb den Artikeln, für die sie bisher galt. Haben deren Texte jetzt verschiedene Schlüssel, gilt sie
  für jeden davon. Eine Regel ohne Artikel bleibt, wie sie ist. Treffen sich mehrere Regeln, zählt jede Spalte
  (Kategorie, Gesundheit, Produktart) für sich: Fehlt ein Wert, gilt der andere. Widersprechen sich die Werte, wird
  **nur dieser Wert leer**, auch bei zwei gegen einen. Eine Regel ohne einen Wert entfällt. Unveränderte Regeln fasst
  der Schritt nicht an.
- **Bestand:** `raw_text`, `name`, `photos.extraction` sowie Kategorie und Gesundheit der Positionen bleiben, nichts
  wird neu eingeordnet. Alte Texte sehen auch so richtig aus und werden jetzt richtig verglichen. Wer sie doch
  bereinigt, muss Lesung und Position gemeinsam ändern, sonst fehlt in der Prüfliste der Ausschnitt.
- **Eingefrorene Schlüssel** (`server/rule-keys.ts`): Schritt 4 rechnet die Schlüssel mit `ruleKey` neu und nimmt bei
  einem Widerspruch die jüngste Regel. Mit dem neuen `ruleKey` hätte er in Datenbanken vor Version 4 Widersprüche
  entschieden, die Schritt 13 leer lassen soll. Der Code von Schritt 4 ist unverändert, sein `ruleKey` ist jetzt aber
  die eingefrorene alte Fassung `ruleKeyV4`. Schritt 13 benutzt `ruleKeyV13`, damit auch er nach späteren Änderungen
  dasselbe tut. Wer `ruleKey` ändert, friert eine neue Fassung ein und rechnet die Schlüssel in einem neuen Schritt
  neu. Solange das fehlt, schlägt `rule-keys.test.ts` fehl.
- **Nicht eingefroren:** Die Schritte 4, 5, 8 und 11 prüfen Zeilenarten, Duplikate und Nahtstellen wie bisher mit der
  aktuellen Logik. Sie erkennen jetzt auch Texte mit unsichtbaren Zeichen; Regelschlüssel berechnet davon nur Schritt 4.

**Der Widerspruch im Bestand:** Migration 13 lässt ihn offen. Für die Entscheidung des Besitzers gibt es ein
einmaliges Skript außerhalb des Repositorys (`data/eval/prototypen/unsichtbare-zeichen/`), das vor und nach der
Migration zum selben Ergebnis führt. Ohne das Skript bleibt die Gesundheit in der zusammengeführten Regel leer, und
neue Käufe bekommen sie nicht mehr aus der Regel. Die bisherigen Käufe behalten ihre Werte.

### Geprüft und nicht geprüft

Tests in `shared/text.test.ts`, `shared/positions.test.ts`, `server/rule-keys.test.ts`, `server/migrations.test.ts`,
`server/logic.test.ts`, `server/lines.test.ts` und `server/worker.test.ts` (Lesung, Nachlesen, Regel, Ausschnitt und
Markierung auch auf älteren Fotos, eingegebene Namen). `ruleKeyV4` stimmte in 259.079 Vergleichen mit dem bisherigen
`ruleKey` überein.

Auf einer Kopie der echten Datenbank ändert Schritt 13 genau einen Schlüssel und führt zwei Regeln zusammen
(50 → 49). Der einzige Widerspruch betrifft die Gesundheit; Kategorie und Produktart waren gleich und bleiben. Alle
anderen Werte sind unverändert, Integrität und Fremdschlüssel sind in Ordnung, und eine Wiederholung ändert nichts.
Das Skript ergibt auf Version 11, 12 und 13 nach allen Schritten in jeder Tabelle dasselbe. Im Mock-Server auf der
Kopie traf ein neues Foto mit anderen unsichtbaren Zeichen im selben Text die zusammengeführte Regel.

**Nicht geprüft:** eine neue Lesung, in die ein echtes Modell unsichtbare Zeichen schreibt (kein Modellaufruf), und
die Oberfläche im Browser. Dort sind nur die Suche und die Gegenüberstellung an Nahtstellen geändert; für die Suche
gibt es Tests, für die Gegenüberstellung nur den Build.

## 24. Ein Upload, drei Bilder

**Entscheidung des Besitzers (2026-12-02):** Ein Upload, drei Bilder, alle werden aufgehoben.

| Bild | Macht | Größe | Wofür |
| --- | --- | --- | --- |
| Original | Browser: richtig herum gedreht, JPEG 0,90 | so groß wie das Handyfoto, höchstens 12 MP: lange Seite 4032 px, kurze 3024 px (ein 3024 × 4032-iPhone-Foto bleibt so, 24- und 48-MP-Fotos werden auf 3024 × 4032 verkleinert) | aufgehoben für später (z. B. noch einmal größer oder mit einem besseren Modell lesen); wird nirgends gezeigt |
| Modellfassung | Server, aus dem Original, mit sharp | genau wie bisher: höchstens 2000 × 4000 px, JPEG 82 | alles, was das Modell bekommt (Lesen, Nachlesen, nachgeholtes Nachlesen, Zeilen suchen); Fotobetrachter, Ausschnitte beim Prüfen, Duplikat-Vergleich, große Fotos |
| Vorschau | Server, aus dem Original | deckt 320 × 420 px ab (`fit: outside`), JPEG 70 | Warteschlange, Fotostapel im Bon, kleine Vorschaubilder |

Warum so:

- **Ein Upload:** Ein früherer Versuch mit einem zweiten Upload eines eigens bereinigten Originals war zu kompliziert
  und ist verworfen. Jetzt geht genau ein JPEG je Foto zum Server.
- **Das Original bleibt:** Bisher lag nach dem Upload nur die 2000-px-Fassung vor; ein späteres Neulesen mit mehr
  Auflösung oder einem besseren Modell war unmöglich.
- **Die Modellfassung bleibt genau wie gemessen:** Alle Messungen (Lesegenauigkeit, Kosten, Zeilen markieren) gelten
  weiter. Der Server macht sie mit `normalizePhoto` (`server/image.ts`), demselben Code, mit dem die Bewertungsskripte
  ihre Bilder machen. Ein Unterschied bleibt: Die Skripte nehmen die Datei vom Handy, die App das Original des
  Browsers – eine JPEG-Stufe (0,90) mehr. Vorher war die Modellfassung der App ein Canvas-JPEG des Browsers
  (anderes Verkleinern, 0,82); sie ist den Messungen jetzt also näher als vorher. Ob das das Lesen ändert, ist nicht
  gemessen (kein Modellaufruf).

### Was die API mit Bildern macht (gemessen 2026-12-02)

Mit leeren Testbildern: Ohne `imageDetail` (so fragte die App bisher) sehen gpt-6.1-terra und gpt-6.2-astra jedes
Pixel. Abgerechnet werden genau ⌈Breite/32⌉ × ⌈Höhe/32⌉ × 1,2 Bild-Tokens: 1024 × 1024 → 1.229, 2000 × 2667 → 6.351,
3024 × 4032 → 14.365, 4284 × 5712 → 28.784 (terra; astra bei 3024 × 4032 genauso). Mit `imageDetail: 'high'` hat terra
3024 × 4032 auf 2.942 Tokens verkleinert (etwa 2.450 Kacheln); `'original'` ist dasselbe wie keine Angabe. Laut
OpenAI-Doku werden Bilder mit mehr als 30.000 Kacheln (nach dem Verkleinern) abgelehnt; Regeln für die Größe nennt die
Doku für gpt-6.1 und gpt-6.2 nicht. Preise: terra 1 $, astra 8 $ je Million Eingabe-Tokens.

**Die App schickt deshalb jetzt `imageDetail: 'original'` mit** (`imagePart` in `server/ai.ts`), damit ein geänderter
Standard bei OpenAI das Bild nie still verkleinert – nur beim Anbieter OpenAI und nur an Modelle, die heute schon so
lesen (ab GPT-5.6, also auch alle 6.x; `pinsOriginalDetail`). gpt-5.2, gpt-5.1 und gpt-4.x kennen `original` laut
Doku nicht, und gpt-5.4 (Variante `gpt54` der Bewertung) ist ohne gemessen; sie bekommen weiter nichts. Ein Test mit
der nachgestellten API (`server/fake-openai.ts`) zeigt: Lesen, Nachlesen und Zeilen suchen schicken die Modellfassung
(Byte für Byte die Datei in `uploads/`, 2000 × 2667) mit `detail: 'original'`, nie das Original.

**Kosten je Lesung, nur für das Bild** (für später; Prompt und Antwort kommen dazu und ändern sich nicht):

| Bild | Bild-Tokens | Kacheln | terra | astra |
| --- | --- | --- | --- | --- |
| Modellfassung 2000 × 2667 (heute) | 6.351 | 5.292 | 0,64 US-ct | 5,08 US-ct |
| Original 3024 × 4032 (12 MP) | 14.365 | 11.970 | 1,44 US-ct | 11,49 US-ct |
| 4284 × 5712 (24 MP, wird nicht aufgehoben) | 28.784 | 23.986 | 2,88 US-ct | 23,03 US-ct |

Ein ganzer Bon kostet mit terra gemessen etwa 1,3 US-ct; das 12-MP-Original zu lesen, käme also auf etwa 2,1 US-ct.
48-MP-Fotos lägen mit 47.628 Kacheln über der Grenze von OpenAI – auch deshalb hebt die App höchstens 12 MP auf.

### Ablauf und Ablage

- **Browser** (`web/src/photo-prep.ts`): Hash und Aufnahmezeit der Datei vom Handy lesen (Duplikate, Datum), richtig
  herum dekodieren, nur über 12 MP verkleinern (`fitOriginal` in `shared/photo.ts`, gerundet wie sharp), JPEG 0,90.
  Über 12 MP bittet er den Browser, gleich kleiner zu dekodieren (`createImageBitmap` mit `resizeWidth`, nur die
  Breite – so fällt eine nicht angewendete Drehung an der Höhe auf); kann der Browser das nicht, dekodiert er wie
  bisher in voller Größe. Neu kodiert wird immer, so geht auch das EXIF des Handys (mit Ort) nicht mit.
- **Upload** (`POST /api/uploads`): wie bisher ein Request, eine Prüfung (jetzt: JPEG, höchstens 12 MP, keine
  EXIF-Drehung; geprüft wird nur der Kopf der Datei), `skipped`, Duplikate Stufe 1, eine Transaktion. Neu: Uploads
  speichern nacheinander (`nextUploadTurn`), sonst kämen zwei gleichzeitige Uploads desselben Fotos beide durch. Je
  neues Foto macht der Server Modellfassung und Vorschau, bevor es in die Warteschlange kommt; das Lesen wartet nie
  darauf. Lässt sich ein Foto nur im Kopf lesen, gibt es 400 („kein lesbares Bild“). Jede Datei wird unter einem
  vorläufigen Namen geschrieben und dann umbenannt, erst danach kommt die Zeile in die Datenbank; scheitert etwas,
  löscht der Server alle Dateien dieses Uploads wieder. Bricht der Server mittendrin ab, können Dateien ohne Zeile
  liegen bleiben – sie stören nicht und werden nicht von selbst gelöscht.
- **Ablage** (`server/photo-files.ts`): `uploads/` bleibt die Modellfassung (`photos.file`), damit alte Fotos ohne
  Umzug weiter gehen; dazu `originals/` (`photos.original_file`) und `previews/` (`photos.preview_file`), alle drei
  unter demselben Dateinamen. Migrationsschritt 15 legt nur die beiden Spalten an.
- **Ältere Fotos** behalten ihre Datei als Modellfassung und haben kein Original (`GET /photos/:id/original` → 404);
  nichts wird erfunden. Ihre Vorschau entsteht beim ersten Abruf von `GET /photos/:id/preview` aus der Modellfassung
  und wird vermerkt (nicht beim Start im Hintergrund: So entsteht nur, was jemand ansieht). Lässt sie sich nicht
  machen, kommt die Modellfassung.
- **Löschen** eines Fotos oder Bons löscht alle drei Bilder; Zusammensetzen und Trennen löschen nichts. Sonst wird
  nie eine Datei gelöscht, auch nicht beim Start. Nach dem Zurückspielen einer älteren Datenbank-Sicherung bleiben
  Dateien neuerer Fotos einfach liegen.
- **Oberfläche:** Warteschlange (Zeilen, „Schon hochgeladen“, „Aus mehreren Fotos“) und der Fotostapel im Bon laden
  die Vorschau; Fotobetrachter, Ausschnitte beim Prüfen, Duplikat-Vergleich, Positions-Detail, „Fotos“ im Bon und
  die großen Fotos am Desktop die Modellfassung. Das Original zeigt die Oberfläche nicht. Der Hinweis „58 MB → 14 MB“
  ist weg (er stimmte nicht mehr): Die Kachel zeigt die Größe, die gesendet wird, danach „34 MB übertragen“.
- **Größter Upload** 256 MB (`MAX_UPLOAD_BYTES`, `maxRequestBodySize` von Bun, sonst 128 MB): 20 Fotos reinen Rauschens
  (der schlimmste Fall) sind 192 MB. Darüber antwortet Bun mit 413 ohne Text; die Web-App sagt dann „Zu viel auf
  einmal … bitte weniger Fotos auf einmal hochladen“ und prüft die Summe schon vor dem Senden.

### Gemessen (2026-12-02, Entwicklungsrechner, erfundene Fotos, Mock)

Testfotos mit sharp erzeugt: ein Bon mit Text auf einem Tisch mit grober Struktur (12 MP, JPEG 90: 1,7 MB), dazu als
obere Grenze eine unruhige Fläche (4,0 MB) und reines Rauschen (9,6 MB). Keine echten Fotos des Besitzers.

| | Ergebnis |
| --- | --- |
| Original aus dem Browser (headless Chromium, JPEG 0,90) | 12 MP: 1,73–1,78 MB; aus 24 MP: 2,0 MB; aus 48 MP: 2,4 MB (alle 3024 × 4032, richtig herum; ein quer gespeichertes Foto mit EXIF-Drehung 6 kam aufrecht an) |
| Modellfassung (2000 × 2667) | 776–1047 KB, Ø 0,78 MB |
| Vorschau (320 × 427) | 21–27 KB, Ø 26 KB |
| 20 Fotos in einem Upload | 34 MB gesendet (vorher mit anderen Testfotos 58 MB → 14 MB); Platz auf dem Server je Foto etwa 2,6 MB statt 0,8 MB |
| Vorbereiten im Browser | headless Chromium 1,7–2,3 s je Foto, 20 Fotos 42 s. Davon etwa 1,1 s in `toBlob`; die alte Fassung (2000 × 2667, 0,82) brauchte in derselben Messung genauso lange (1,03 s), auch mit `OffscreenCanvas` – vermutlich eine Eigenheit von headless Chromium. Dekodieren 70–90 ms, Zeichnen 16 ms (1:1; das alte Verkleinern 78 ms). Die 0,3 s je Foto vom 29.11. ließen sich hier nicht wiederholen |
| Server: Modellfassung und Vorschau | 185 ms je Foto (Bon), 402 ms (Rauschen); sharp rechnet hier mit einem Thread (glibc ohne jemalloc) |
| Server: 20 Fotos, 34 MB | Antwort nach 2,3 s; Speicher des Prozesses vorher 95 MB, Spitze 374 MB (mit `parseBody` statt `formData()` waren es 456 MB) |
| Server: 20 Fotos Rauschen, 192 MB | Antwort nach 6,0 s; Spitze 498 MB (mit `parseBody` 634 MB) |
| Testsuite | 636 Tests, 35 s, 0,7 GB (vorher 15–22 s): Jeder Test-Upload rechnet jetzt zwei Bilder |

Angesehen in headless Chromium bei 390 und 1440 px, hell und dunkel: Hochladen (Auswahl, Vorbereiten, Senden, „Schon
hochgeladen“), Warteschlange (lädt nur Vorschauen), Bon (Fotostapel: Vorschau, scharf bei dreifacher Pixeldichte;
Fotobetrachter und große Fotos am Desktop: Modellfassung), Prüfen (Ausschnitt: Modellfassung). Der Weg von Hand mit
`bun -e` und curl (AGENTS.md) lief auch.

### Nicht geprüft

- **iPhone mit Safari:** ob WebKit `createImageBitmap` mit `resizeWidth` und `imageOrientation` zusammen beachtet, ob
  es 48-MP-Fotos überhaupt dekodiert, wie viel Speicher ein 12-MP-Canvas dort braucht (Grenze etwa 16,7 MP, 12 MP
  liegen darunter), wie groß WebKit-JPEGs bei 0,90 werden, wie lange ein Foto dauert und wie lange 20 Fotos über WLAN
  zum Server brauchen.
- Echte iPhone-Fotos (auch HEIC, das das iPhone beim Auswählen in JPEG umwandelt) und echte unruhige Fotos.
- Ein echter Modellaufruf mit der neuen Modellfassung und `imageDetail: 'original'` (nur mit der nachgestellten API).
- Die Prüfung „zu viel auf einmal“ im Browser vor dem Senden (nur die 413 des Servers mit einem Skript).
- Speicher und Dauer auf dem Server des Besitzers; eine Datenbank-Sicherung mit den drei Ordnern zurückspielen.

## 25. Neue Navigation: Kopf mit Zeitraum, Menü von links, Seitenleiste am Desktop

Stand 2026-12-03, vom Besitzer freigegeben (Vorschau) und umgesetzt; offene Fragen entschieden (unten). **Wunsch des Besitzers:** Am Handy findet er nicht alles, was er braucht (etwa
Warteschlange und Prognosen). Oben auf jeder Seite ein klebender Kopf mit dem Zeitraum und Knöpfen zum Ändern; statt
der Tab-Leiste ein Knopf, der ein Menü über den ganzen Bildschirm öffnet, von links hereingleitend, mit allen
Seiten wie am Desktop. Zeitraum und Menü im selben Aufbau. Am Desktop eine Seitenleiste zum Ein- und Ausklappen.
Die Vorschau (Design-Leinwand „Haushaltsbuch – neue Navigation“) zeigt das mit erfundenen Daten.

### Heute

| Seite | Adresse | Handy heute | Desktop heute | Zeitraum |
| --- | --- | --- | --- | --- |
| Hochladen | `/` | Kamera-Knopf in der Mitte der Tab-Leiste | „Bon fotografieren“ rechts in der Kopfleiste | – |
| Übersicht | `/auswertung` | Reiter | Pille | `?von&bis`, im Helden „November 2026 ⌄“ mit Sheet, am Desktop dazu ‹ › |
| Positionen | `/positionen` | Reiter | Pille | `?von&bis` als Teil des eigenen Zustands (`parseQuery`), geändert im Filter-Sheet (`PeriodPicker` Monat · Jahr · Frei) |
| Gesundheit | `/gesundheit` | nur über die Zeile „Gesundheit“ der Übersicht | Pille | `?von&bis`, im Helden |
| Prognosen | `/prognosen` | nur über die Zeile „Prognosen“ der Übersicht | Pille | rechnet immer für heute; `?von&bis` nur für den Weg zurück |
| Bons | `/bons` | Reiter | Pille | eigener Monat `?monat=` (ohne: alle Bons), Sheet im Helden |
| Bon, Position | `/bons/:id`, `/positionen/:id` | aus Listen, Kopfzeile „‹ Bons“ | gleich | – |
| Prüfen | `/pruefen` | Reiter mit Zähler (Zahl im Amber-Kreis) | Pille mit Zähler | – |
| Warteschlange | `/queue` | nur über Hochladen („Was gerade passiert“, „Heute“) | Pille | – |
| Einstellungen | `/einstellungen` | Zahnrad im Helden der Übersicht | Zahnrad in der Kopfleiste | – |
| Druck | `/druck?monat=` | Link unter „Mehr“ (Übersicht, Bons) | gleich | eigener Monat, ohne App-Navigation |
| Bausteine | `/bausteine` | nicht verlinkt (gewollt) | – | – |

Am Handy liegen also vier Ziele zwei Schritte tief hinter anderen Seiten. Den Zeitraum teilen Übersicht, Positionen,
Gesundheit und Prognosen schon heute (`ANALYSIS_PATHS` in `main.tsx`, gemerkt in `sessionStorage` `hb-period`),
er steht aber an drei Stellen verschieden: im Helden, im Filter-Sheet, und die Bon-Liste hat einen eigenen.

### Handy (bis 1023 px)

**Kopf** (klebt oben auf jeder Seite, 56 px plus Safe-Area, Grund 90 % mit Unschärfe wie die alte Kopfleiste):
links der Menüknopf (drei Striche), in der Mitte der Zeitraum, rechts die Kamera.

- Zeitraum: „‹ Dezember 2026 ⌄ ›“. Antippen des Namens öffnet das Zeitraum-Panel, ‹ › blättern einen Monat bzw. ein
  Jahr. Bei „Letzte 12 Monate“, „Alles“ und einem eigenen Zeitraum gibt es kein Blättern (wie heute `PeriodStep` beim eigenen Zeitraum),
  der Name bekommt die ganze Breite. › ist am laufenden Monat aus, ‹ am ersten Monat mit Bons.
- Der Zeitraum gehört in den Kopf, nicht mehr in den Helden: Übersicht und Gesundheit verlieren „November 2026 ⌄“
  und ‹ ›, der Held sagt „Ausgaben im Dezember“. Das Zahnrad im Helden fällt weg (Einstellungen stehen im Menü).

**Menü** (Panel über den ganzen Bildschirm, gleitet von links herein; der Menüknopf wird an derselben Stelle zum
Schließen-Kreuz, damit ein Knopf auf- und zumacht). Inhalt in zwei Gruppen, große Zeilen (52 px) mit Zeichen, Name
und Stand rechts:

- **Erfassen:** Hauptknopf „Bon fotografieren“, darunter Prüfen (Amber-Marke „! 3 offen“) und Warteschlange (drehender
  Bogen und „3 von 5“, solange gelesen wird; bei Fehlern Amber „! 1 nicht gelesen“).
- **Auswerten:** Übersicht, Positionen, Bons, Gesundheit, Prognosen.
- Abgesetzt darunter: Einstellungen.

Die aktuelle Seite ist in Tinte gefüllt (`aria-current="page"`). Wählen schließt das Menü. Druck bleibt ein Link unter
„Mehr“ (Übersicht, Bons) – selten gebraucht und ohne App-Navigation; Bausteine bleiben unverlinkt.

**Zeitraum-Panel** (dasselbe Panel, von links, Titel „Zeitraum“):

- oben in einer Zeile, was gewählt ist („Dezember 2026 · 01.12. – 31.12.2026“);
- **Schnell:** Dieser Monat · Letzte 12 Monate · Dieses Jahr · Alles. „Letzte 12 Monate“ sind die zwölf ganzen Monate
  vor dem laufenden (am 03.12.2026: Dezember 2025 bis November 2026) – sonst wäre es im Dezember dasselbe wie „Dieses
  Jahr“, und ohne angefangenen Monat stimmt der Schnitt. „Alles“ beginnt beim ersten Monat mit Bons;
- **Monate nach Jahr**, neueste Jahre zuerst: je Jahr „Ganzes Jahr 2026“ und die Monate mit Bons als Kacheln mit
  Betrag (wie heute das Sheet, `ps-*`), der laufende mit „läuft“;
- **Eigener Zeitraum:** Von, Bis und „15.11. – 02.12.2026 zeigen“.

Wählen schließt das Panel. Gespeichert wird immer als `?von&bis` (Daten zum Zeitpunkt der Wahl); welche
Schnellwahl gilt, erkennt die App an den Daten (wie heute `periodOf` Monat und Jahr erkennt).

**Kamera:** Empfehlung **runder Knopf in Tinte rechts im Kopf** (44 px, führt wie heute zur Seite Hochladen; dort ist
er mit Ring markiert). Warum: Der Kopf klebt, also ist die Kamera auf jeder Seite einen Tipp entfernt; sie steht an
derselben Stelle wie am Desktop; sie verdeckt nichts (ein schwebender Knopf unten rechts läge genau über den
Beträgen der Listen, die rechtsbündig stehen) und kommt der Leiste von Safari unten nicht in die Quere. Nachteil: oben
rechts ist mit dem Daumen schwerer zu erreichen als unten in der Mitte (siehe offene Fragen). Im offenen Menü steht
„Bon fotografieren“ zusätzlich als erster, großer Knopf.

**Prüfen-Zähler bei geschlossenem Menü:** als Zahl im Amber-Kreis am Menüknopf (wie heute am Reiter „Prüfen“;
`aria-label` „Menü, 3 zu prüfen“). Das erweitert die Ausnahme in DESIGN.md Grundregel 2 („die Zahl ist das Zeichen“)
auf den Menüknopf; im Menü selbst steht der Zähler regelgerecht mit „!“ und Text. Die Signal-Aktion „Zu prüfen“ auf
Übersicht und Warteschlange bleibt.

**Kopf auf Seiten ohne Zeitraum** – eine Regel: *Menü links und Kamera rechts stehen immer da. In der Mitte steht der
Zeitraum, wenn die Seite einen hat; sonst ihr Name (nicht antippbar). Unterseiten zeigen statt des Namens den Weg
zurück.*

| Seite | Mitte des Kopfs |
| --- | --- |
| Übersicht, Positionen, Bons, Gesundheit | Zeitraum mit ‹ › |
| Prognosen (rechnet immer für heute), Prüfen, Warteschlange, Hochladen, Einstellungen | Name der Seite |
| Bon, Position | „‹ Bons“ bzw. „‹ Positionen“ links; ihre Knöpfe (Mehr, Blättern) rechts vor der Kamera |

Ein ausgegrauter Zeitraum wurde verworfen: sieht kaputt aus und lädt zum Tippen ein, ohne etwas zu tun. Die
heutigen Kopfzeilen `AppBar` und `BackToOverview` fallen damit weg; „Karten | Liste“ und „1 von 8“ beim Prüfen bleiben
auf der Seite.

### Ein Zeitraum für alle Auswertungen

Ja, ein Wert: Übersicht, Positionen, Bons und Gesundheit zeigen denselben Zeitraum, der Kopf ändert ihn. Er bleibt
`?von&bis` in der Adresse (Zurück, Neuladen, Lesezeichen gehen weiter). Ändern ersetzt den Verlaufseintrag (wie
heute), ein Seitenwechsel nimmt ihn mit. Seiten ohne Zeitraum behalten ihn im Gedächtnis (`hb-period`), damit man
beim Zurückkommen da ist, wo man war.

- **Positionen** liest `von`/`bis` schon aus derselben Adresse (`parseQuery`). Das Filter-Sheet verliert seinen
  `PeriodPicker`; „Zurücksetzen“ dort lässt den Zeitraum stehen.
- **Bons** wechseln von `?monat=` zu `?von&bis` (alte Links mit `?monat=` werden umgeschrieben). Heute zeigt die
  Liste ohne Monat alle Bons; künftig ist das „Alles“.
- **Druck** behält `?monat=` (eigene Seite); der Link nimmt den letzten Monat des Zeitraums.
- **Prognosen** rechnen weiter für heute und zeigen deshalb keinen Zeitraum.

### Desktop und Tablet

- **Umschalten bei 1024 px.** Darunter (Handys, iPad hochkant) der Kopf mit Menü wie oben; das Panel ist ab 600 px
  höchstens 420 px breit, daneben abgedunkelt. Ab 1024 px die Seitenleiste; die Kopfleiste mit den Pillen entfällt.
- **Seitenleiste links:** aufgeklappt 272 px mit Marke „Haushaltsbuch“, Knopf zum Einklappen, denselben Gruppen
  und Ständen wie das Menü, Einstellungen unten. Eingeklappt 76 px, nur Zeichen; der Prüfen-Zähler als Zahl im
  Amber-Kreis am Zeichen, die Warteschlange mit kleinem drehendem Bogen; Namen als `title` und `aria-label`. Die Wahl
  merkt sich die App (`localStorage` `hb-sidebar`). Ab 1280 px schiebt die aufgeklappte Leiste den Inhalt zur Seite;
  zwischen 1024 und 1279 px ist sie zuerst eingeklappt und legt sich aufgeklappt über den Inhalt (Abdunkeln, schließt
  nach der Wahl). So bleibt der Inhalt mindestens 948 px breit, und die Umbrüche der Seiten (761, 1000, 1100 px)
  passen weiter.
- **Kopf über dem Inhalt** wie am Handy, 64 px: links Zeitraum „‹ Dezember 2026 ⌄ ›“ (bzw. Name oder Weg zurück),
  rechts „Bon fotografieren“. Das Zeitraum-Panel klappt am Desktop unter dem Zeitraum auf (760 px breit, zwei Spalten:
  Schnell und Eigener Zeitraum links, Monate rechts), gleiche Bausteine wie am Handy.
- In der App bleiben Seitenleiste und Kopf beim Scrollen stehen (`position: sticky`, Leiste `100dvh`); in der Vorschau
  scrollen sie mit, weil die Leinwand das nicht anders zeichnen kann.

### iPhone

- **Kein Wischen vom Rand.** Der Wisch vom linken Rand ist in Safari „Zurück“. Das Menü öffnet nur der Knopf;
  geschlossen wird mit dem Kreuz an derselben Stelle, Esc, einer Wahl oder dem Zurück des Browsers (Seitenwechsel
  schließt). Kein Wischen zum Schließen nötig.
- **Safe-Areas:** Kopf und Panels mit `env(safe-area-inset-top)`, Panels unten mit `env(safe-area-inset-bottom)`, quer
  auch links und rechts (`viewport-fit=cover` ist schon gesetzt). `theme-color` bleibt der Grund.
- **Scrollen sperren:** Panels als natives `<dialog>` mit `showModal()` wie das Sheet (Seite dahinter inert, Fokus
  bleibt drin); dazu `html.sh-open` und `overscroll-behavior: contain` im Panel. Höhe `100dvh`.
- **Fokus:** beim Öffnen aufs Kreuz, beim Schließen zurück auf den Auslöser – der Ring nur nach Tastatur
  (`focusVisible: false`, wie beim Fotobetrachter), sonst zeigt Safari ihn auch nach Tippen.
- **Bewegung:** 260 ms Gleiten; mit `prefers-reduced-motion` erscheint das Panel ohne Bewegung (globale Regel in
  `base.css`). Datumsfelder 16 px, sonst zoomt Safari.

### Umsetzung

1. **`shared/period.ts`** (neu, mit Tests): Schnellwahlen (`thisMonth`, `last12`, `thisYear`, `all`), Erkennen der
   Wahl aus `von`/`bis`, Name („Letzte 12 Monate“), Blättern mit Grenzen. `period.ts` im Browser benutzt das.
2. **Ein kleiner Endpunkt** `GET /months` → Monate mit gezählten Ausgaben (`{ month, totalCents }[]`, Rechnung wie
   `/stats`) für das Panel und „Alles“. Typ und Liste in `shared/types.ts`, `web/src/api.ts`, Test.
3. **`web/src/nav.tsx`** (neu): `AppHeader`, `Panel` (gemeinsamer Rahmen, `<dialog>` wie `Sheet`), `MenuPanel`,
   `PeriodPanel` (aus `PeriodSheet` in `period-ui.tsx` umgebaut), `Sidebar`. Klassen `hd-*`, `pn-*`, `sb-*` in
   `styles/base.css` (Abschnitt App-Rahmen ersetzt `.topbar`, `.tabbar`, `.cta`). Neue Zeichen `menu`, `health`,
   `forecast`, `sidebar` in `ICONS`.
4. **`main.tsx`:** Kopf und Seitenleiste statt Kopf- und Tab-Leiste; je Seite eine Angabe Zeitraum / Name / zurück
   (Tabelle wie `sectionOf`). Der Zähler der Warteschlange kommt aus `GET /queue` (`photosDone`, `photosTotal`,
   `busy`), geholt beim Öffnen des Menüs und alle 5 s, solange gelesen wird; `/review` wie bisher.
5. **Seiten aufräumen:** `PeriodPick`/`PeriodStep` aus den Helden (Übersicht, Gesundheit), `BackToOverview`,
   `AppBar` auf Warteschlange, Einstellungen, Bon und Position (Knöpfe wandern in den Kopf), Zahnrad der Übersicht,
   `PeriodPicker` im Filter von Positionen, `?monat=` der Bon-Liste, `ViewSwitch` (falls noch benutzt). Unten Platz
   für die Tab-Leiste (`.main` `padding-bottom`) zurücknehmen.
6. **Doku und Musterseite:** DESIGN.md „Seitenaufbau“ und Grundregel 2, Bausteine auf `/bausteine`.
7. **Ansehen** in headless Chromium bei 390, 768, 1024, 1279, 1280 und 1440 px, hell und dunkel; dann am iPhone in
   Safari und Brave (Gleiten, Safe-Area, Zurück-Wisch, Sperren des Scrollens).

Wiederverwendbar: der Zeitraum in der Adresse (`usePeriod`, `rememberedRange`), das Monatsraster aus `PeriodSheet`,
`Sheet` als Vorlage für `<dialog>`, Fokus und Sperren, `.nav-count`, `StepMark`, die Unschärfe der alten Kopfleiste.

### Risiken

- Prüfen ist am Handy zwei Tipps entfernt statt einem (Menü, dann Prüfen). Abgefedert durch den Zähler am Menüknopf
  und die Signal-Aktion auf Übersicht und Warteschlange.
- Die Kamera oben rechts ist einhändig schwerer zu erreichen als heute unten in der Mitte.
- Safari: `<dialog>` über den ganzen Bildschirm, Sperren des Scrollens (älteres iOS scrollt trotzdem), Unschärfe im
  klebenden Kopf beim Scrollen, Safe-Area quer. Nur am Gerät zu prüfen.
- Dass Bons dem Zeitraum folgen, ändert eine gewohnte Seite (bisher ohne Wahl alle Bons).
- Viele Seiten werden angefasst (Schritt 5); jede verliert nur Teile, aber alle müssen danach noch einmal angesehen
  werden.

### Entschieden am 2026-12-03

1. **Kamera:** runder Knopf in Tinte oben rechts im Kopf (wie empfohlen).
2. **Bons und Zeitraum:** Die Bon-Liste folgt dem Zeitraum; „Alles“ zeigt alle Bons.
3. **Zeitraum merken:** wie bisher nur für den Tab (`sessionStorage` `hb-period`); ein neuer Besuch beginnt mit
   „Dieser Monat“.
4. **Warteschlange außerhalb des Menüs:** **Ja** (anders als empfohlen): Solange Fotos gelesen werden, dreht sich
   auch am Menüknopf ein Bogen. Der Knopf zeigt dann beides lesbar nebeneinander – der Bogen läuft um den Knopf
   (auf einer feinen Spur in `--line-2`), der Prüfen-Zähler sitzt als kleine Zahl im Amber-Kreis oben rechts mit
   einem Ring im Grund darum. Das `aria-label` nennt beides („Menü, 3 zu prüfen, 2 Fotos werden gelesen“). An der
   eingeklappten Seitenleiste gilt dasselbe (kleiner Bogen an der Warteschlange, Zahl an Prüfen).

### Umgesetzt (2026-12-03)

`shared/period.ts` (mit Tests), `GET /months` (`monthTotals` in `server/counting.ts`, mit Tests), `web/src/nav.tsx`
(`AppHeader`, `MenuButton`, `PageHeader`, `Panel`, `MenuPanel`, `PeriodPanel`, `Sidebar`), `main.tsx`, Klassen
`hd-*`, `pn-*`, `sp-*`, `sb-*` im Abschnitt „App-Rahmen“ von `styles/base.css`, neue Zeichen `menu`, `health`,
`forecast`, `sidebar`, `sidebarOpen`. Weg sind `period-ui.tsx` (`PeriodPicker`, `PeriodPick`, `PeriodSheet`,
`PeriodStep`), `AppBar`, `BackToOverview`, das Zahnrad der Übersicht, `.topbar`, `.tabbar`, `.cta` und `?monat=` der
Bon-Liste. Was dabei anders oder genauer wurde als oben:

- **Monate im Panel:** alle Monate vom ersten mit Bons bis zum laufenden, auch Lücken ohne Bons (Kachel mit „–“),
  damit das Raster dem Kalender folgt und ‹ › nie einen Monat überspringt. Ohne Bons steht nur der laufende Monat da.
  „Alles“ reicht vom ersten Monat mit Bons bis zum Ende des laufenden. `GET /months` nennt jeden Monat mit einem
  gültigen Bon (`COUNTED_SQL`), auch wenn er ganz ausgeschlossen ist (dann 0 €).
- **Zurück des Browsers:** Ein offenes Panel legt einen eigenen Verlaufseintrag mit derselben Adresse an; Zurück
  schließt es und bleibt auf der Seite. Schließen mit Kreuz, Esc oder daneben nimmt den Eintrag wieder weg; Links im
  Menü ersetzen ihn, eine Wahl im Zeitraum ändert die Adresse erst, wenn er weg ist (der Zeitraum ersetzt weiter den
  Verlaufseintrag der Seite).
- **Fehler der Warteschlange:** Im Menü und in der aufgeklappten Seitenleiste steht dann Amber „! 1 nicht gelesen“
  statt „3 von 5“, an der eingeklappten Leiste ein „!“ in Amber am Zeichen (Name und Stand im `aria-label`).
- **Helden:** Übersicht „Ausgaben im Dezember“, Gesundheit „Gesundheit im Dezember“, Bons „Bons im Dezember“ (bei
  „Alles“ „seit Oktober 2025“). Die Zeile im Helden der Positionen nennt den Zeitraum nicht mehr (sie öffnet nur noch
  die Filter); `capitalize` macht daraus Sätze wie „Seit Oktober 2025 sind keine Positionen erfasst.“
- **Position:** im Kopf „‹ Positionen“ (die Liste, aus der man kam, steht im `aria-label`), rechts das Blättern.
- **Drucken:** Die Übersicht zeigt „Drucken“ jetzt bei jedem Zeitraum, mit dem letzten Monat (höchstens dem
  laufenden), wie die Bon-Liste.
- **Prognosen** tragen keinen Zeitraum mehr in der Adresse; Links zu den Positionen nehmen den gemerkten.
- **`/bausteine`** hat wie Anmeldung und Druck keine Navigation der App mehr (vorher hing sie am Layout) und zeigt
  Kopf, Menüknopf in vier Zuständen und Zeilen des Menüs.
- Schritte 3 bis 5 sind ein Commit: Ohne `period-ui.tsx` übersetzt keine Seite mehr, ohne den neuen Kopf fehlt der
  Zeitraum.

### Durchsicht (2026-12-03)

Eine unabhängige Durchsicht fand Folgendes; behoben:

- **Jahre unter 100:** Ein Datumsfeld macht aus „26“ das Jahr 0026, `PATCH /receipts/:id` nahm es an, und `Date.UTC`
  machte daraus 1926 – „Alles“ begann 1926, das Panel zeichnete 1.202 Monate. Jetzt: Monate ganzzahlig gerechnet
  (`monthKey`, `monthRange`, `yearRange`, vierstellige Jahre), von Hand nur Daten von 2000 bis übermorgen
  (`receiptDateProblem`, 400 mit Satz), und Panel, „Alles“ und ‹ › zählen nur Monate ab 2000 bis ein Jahr nach dem
  laufenden (`plausibleMonth`).
- **„Alle Bons“** (Hochladen, Warteschlange) führen auf `/bons?zeitraum=alles`; die Bon-Liste setzt daraus „Alles“,
  sobald der erste Monat bekannt ist. **Bons, die dich brauchen,** zählt die Signal-Aktion der Bon-Liste aus allen
  Monaten; sie führt zu „Alles“ mit dem Filter „Braucht dich“ (so verschwindet keiner hinter einem anderen Zeitraum).
- **Verlauf:** Nach dem Schließen bleibt der Eintrag des Panels als Vorwärts-Eintrag stehen; Vorwärts darauf geht
  sofort wieder zurück, bevor der Router ihn sieht (sonst sprang der Zeitraum zurück). Ein Link im Menü auf die
  offene Adresse schließt nur das Menü.
- **Sprünge** (`scrollIntoView`, Anker) landen unter dem klebenden Kopf: `scroll-padding-top` am Dokument, auf den
  Positionen zusätzlich unter der klebenden Suche.
- **Schmale Handys:** `.hd-step`-Breiten wirkten nie (`.icon-btn` steht später); jetzt passen Container-Abfragen den
  Kopf an: unter 265 px Mitte der kurze Monat („Sep 2026“), ein langer eigener Zeitraum kleiner, und reicht der Platz
  nicht für „‹ Positionen“, steht nur ein Pfeil ← (44 px, Name im `aria-label`). Tippflächen bleiben 44 px.
- **Ein Name, ein Haken:** Der Kalender geht vor. Ein ganzer Monat ist immer der Monat (Kachel), ein ganzes Jahr
  immer das Jahr („Ganzes Jahr“) – auch wenn „Dieser Monat“, „Dieses Jahr“, „Letzte 12 Monate“ (im Januar = das
  Vorjahr) oder „Alles“ (Bons ab Januar) dieselben Daten ergeben. Gewählt aussehen können also nur „Letzte 12 Monate“
  und „Alles“; „Dieser Monat“ und „Dieses Jahr“ sind Abkürzungen (`quickOf` folgt `periodOf`).
- **Seitenleiste über dem Inhalt:** Rest der Seite `inert`, Fokus auf den Knopf in der Leiste, beim Schließen zurück.
- **Fokus nach einer Wahl im Menü:** nicht zurück an den Menüknopf, sondern an die Überschrift der neuen Seite, wenn
  sie eine fokussierbare hat (`#main h1[tabindex="-1"]`).
- **Drucken → Übersicht** kehrt mit dem gemerkten Zeitraum zurück, nicht mit dem gedruckten Monat.
- **Abfragen:** `/review` und `/queue` ruhen, solange der Tab im Hintergrund ist (beim Zurückkommen sofort frisch);
  überholte Antworten zählen nicht.

Angesehen in headless Chromium (AGENTS.md, „Was noch nicht geprüft ist“, Stand 2026-12-03). **Offen:** Schritt 7 am
iPhone in Safari und Brave (Gleiten, Safe-Areas, Zurück-Wisch vom Rand, Sperren des Scrollens hinter dem Panel).

## 26. Startseite als Dashboard: die Daten

**Auftrag (2026-12-03):** Die Übersicht wird ein Dashboard über jeden Zeitraum bis „Alles“ („alle Monate davor, ein
schöner Graph“). Die Vorschau mit erfundenen Daten hat der Besitzer gutgeheißen. Seine Entscheidungen: Die große Zahl
im Helden ist die **Summe des Zeitraums**, darunter der **Schnitt je Monat**; die **Händler** stehen unter „Mehr“; das
Diagramm der Prognosen kommt auf die Startseite (`GET /forecast` gibt es schon). Den einen Zeitraum für alle Seiten
(„Dieser Monat“, „Letzte 12 Monate“, „Dieses Jahr“, „Alles“, Monate, Jahre, eigener Zeitraum) baut Abschnitt 25. Dieser
Abschnitt liefert nur die Daten vom Server; die Oberfläche folgt.

### Was der Server dafür noch nicht lieferte

| Vorschau | vorher | jetzt |
| --- | --- | --- |
| Monatsverlauf über den ganzen Zeitraum, je Monat Kategorien und Bons | `months`: fest die sechs Monate bis `to` | `months`: jeder Monat des Zeitraums, mindestens sechs |
| laufender Monat „bisher“, erster Monat „erfasst ab 12.10.“, „Schnitt ab Januar“ | – | `months[].coverage`, `recordedFrom` |
| Schnitt je Monat (Held, Linie im Verlauf, „x % mehr als im Schnitt“) | – | `average`, `months[].inAverage` |
| derselbe Monat ein Jahr früher beim gewählten Monat | – | `months[].yearAgoCents` |
| Händler mit Betrag, Anteil, Bons, Ø je Bon | – | `merchants` |
| Vergleich des ganzen Zeitraums | `previous`: nur bei genau einem Monat, der Vormonat (läuft der Monat, bis zum gleichen Tag) | dazu `yearBefore`: derselbe Zeitraum ein Jahr früher |

Kleine Verläufe je Kategorie und „Veränderungen“ (letzte ganze Monate gegen den Schnitt davor) rechnet die Oberfläche
aus `months[].byCategory` und den Kennzeichen. Summe, Kategorien, Produkte, gespart, Pfand, Ausgeschlossenes und
Gesundheit lieferte `/stats` schon; den Verlauf der Gesundheit liefert `GET /health/trend` (wählt Wochen oder Monate
selbst), die letzten Bons `GET /receipts`, die API-Kosten `GET /api-cost`.

**`/stats` erweitert, kein neuer Endpunkt:** Alles kommt aus denselben Anteilen (`attribute`) wie `totalCents`; ein
zweiter Endpunkt müsste dieselben Zeilen noch einmal laden. Die Antwort bleibt klein und schnell (unten gemessen: „Alles“
über 5 erzeugte Jahre 30 KB, 0,1 s). Ein einzelner Monat liefert weiter sechs Monate, Druck und bisherige Übersicht
bleiben gleich (die Übersicht zeigt im Verlauf weiter die letzten sechs). Alle Felder, die es vorher gab, sind auf
beiden Kopien (unten) gleich wie vor der Änderung, verglichen als JSON; `months` hat jetzt mehr Monate, gleiche Monate
sind gleich.

### Wie gerechnet wird (`statsFor` in `server/counting.ts`)

- **Monate:** jeder Kalendermonat von `from` bis `to`, mindestens die sechs bis zum Monat von `to` (die davor mit
  `span: 'outside'` und als ganze Monate). Liegt ein Monat nur zum Teil im Zeitraum (eigener Zeitraum, der nicht am 1.
  beginnt oder nicht am Monatsletzten endet; `span: 'part'`), zählt er nur seine Tage im Zeitraum. So ist die Summe
  über die Monate im Zeitraum genau `totalCents` (und die Bons genau `receiptCount`), wie verlangt.
- **Erfasst ab:** `recordedFrom` = Tag des ersten gültigen Bons überhaupt (`COUNTED_SQL`). Ganz ausgeschlossene Bons
  zählen dafür mit (auch sie zeigen, dass erfasst wurde), Duplikate und Fremdwährung ohne Euro-Betrag nicht.
  `coverage` je ganzem Monat: `before` (endet vor dem ersten Bon), `started` (die Erfassung begann nach dem 1.),
  `complete`, `running` (enthält heute in `TZ`), `future`.
- **Schnitt je Monat** (`average`, `inAverage`): nur Monate ganz im Zeitraum, `complete` und mit mindestens einem Bon.
  - Der **laufende Monat** zählt nicht: Er ist noch nicht vorbei und würde den Schnitt drücken (am 3. fast nichts).
  - Der **Monat, in dem die Erfassung begann**, zählt nicht: Er ist nur zum Teil erfasst (echte Daten: ab dem 12.10.,
    vier Bons).
  - **Monate ohne Bon** zählen nicht: Ein Haushalt gibt keinen ganzen Monat 0 € aus; ohne Bon wurde vermutlich nicht
    fotografiert (Urlaub ohne Bons, Pause). Der Monat steht trotzdem mit 0 € im Verlauf.
  - Angeschnittene Monate (`part`) zählen nicht. Gerundet auf ganze Cent. null, solange es keinen solchen Monat gibt
    (heute: nur der November).
- **Vorjahresmonat** (`yearAgoCents`): der ganze Monat ein Jahr früher, nach derselben Regel wie beim Schnitt (nur
  `complete` mit Bon, sonst null) – auch wenn er vor dem Zeitraum liegt.
- **Vorjahr** (`yearBefore`): derselbe Zeitraum ein Jahr früher (29.2. → 28.2.). Läuft der Zeitraum noch, nur bis zum
  gleichen Tag (am 3.12.2026 für „Dieses Jahr“ der 1.1.–3.12.2025), wie `previous` beim Vormonat. `complete` = am
  Anfang jenes Zeitraums war schon erfasst; sonst ist der Vergleich unvollständig. null, wenn bis zu seinem Ende noch
  nichts erfasst war. `previous` bleibt unverändert: Für „Letzte 12 Monate“ und „Dieses Jahr“ wäre der gleich lange
  Zeitraum davor ohnehin das Vorjahr, für „Alles“ gibt es keinen.
- **Händler** (`merchants`): Ausgaben und Bons je Händler (`merchantOf`: Name ohne Leerzeichen am Rand, ohne Namen
  „Unbekannter Händler“ – derselbe Wert wie der Filter `haendler` der Positionen-Seite). Ein Bon nur mit Leergut steht
  mit 0 € und einem Bon da. Größte zuerst, alle Händler (keine Grenze).
- **Zählregel** wie überall: `COUNTED_SQL`, `attribute` (Rabatte beim Artikel), Pfand und Leergut keine Ausgabe,
  Ausgeschlossenes nirgends. Geladen wird ab einem Jahr vor dem ersten Monat (für Vorjahresmonat und Vorjahr) bis `to`.
- **Grenze:** `GET /stats` lehnt Zeiträume über 100 Jahre mit 400 ab („Der Zeitraum ist zu lang (höchstens 100
  Jahre)“), weil jeder Monat in der Antwort steht. 2000–2099 (in einem Test benutzt) geht noch.

### Gemessen (2026-12-03, Entwicklungsrechner, Mock)

Auf einer Kopie der echten Datenbank (29 Bons, 596 Positionen, erster Bon 12.10.2026) und auf einer daraus erzeugten
Kopie mit 5 Jahren (dieselben Bons 1 bis 59 Monate früher noch einmal: 1.740 Bons, 35.760 Positionen). Heute = 3.12.2026.

| Zeitraum | echte Kopie: `statsFor` | über HTTP (Port 3161) | 5 Jahre: vorher | 5 Jahre: jetzt | Antwort (5 Jahre) |
| --- | --- | --- | --- | --- | --- |
| Ein Monat (November) | 1,7 ms | 4,9 ms | 9,0 ms | 25,7 ms | 5 KB, 6 Monate |
| Letzte 12 Monate | 1,6 ms | 5,2 ms | 19,5 ms | 38,4 ms | 8 KB, 12 Monate |
| „Alles“ | 1,7 ms | 5,4 ms | 93,5 ms | 100,5 ms | 30 KB, 62 Monate |

Ein Monat ist auf 5 Jahren etwa dreimal so langsam wie vorher (es lädt jetzt 18 statt 6 Monate, für das Vorjahr) und
bleibt unter 30 ms. Mehr lohnt nicht.

**Tests:** 7 neue (6 in `server/counting.test.ts`, 1 über HTTP in `server/worker.test.ts`), mit erfundenen Bons: über
den Jahreswechsel mit leerem Monat, „Alles“ über 17 Monate mit laufendem Monat, ganz ausgeschlossenem Bon, Duplikat,
Kronen ohne und mit Euro-Betrag und einem ausgeschlossenen Artikel, ein einzelner Monat (sechs Monate wie früher,
Vormonat, Vorjahr bis zum gleichen Tag), ein eigener Zeitraum mitten im Monat, Beginn der Erfassung mit einem
ausgeschlossenen Bon. Jeder Monat wird dabei gegen eine eigene Auswertung genau seiner Tage geprüft, der
Vorjahresmonat und das Vorjahr ebenso; Summe der Monate und der Händler = `totalCents`.

### Für die Oberfläche

- Den Verlauf nur über die Monate mit `span !== 'outside'` zeichnen, wenn der Zeitraum gemeint ist; die davor sind
  nur für den kurzen Verlauf eines einzelnen Monats da. „Alles“ beginnt laut Abschnitt 25 im ersten Monat mit Bons –
  bei den echten Daten sind das heute drei Monate (Oktober `started`, November, Dezember `running`).
- „Dieses Jahr“ enthält Monate `future` (0 €) und vor dem Beginn der Erfassung `before`; ob sie im Diagramm stehen,
  entscheidet die Oberfläche.
- Kein Schnitt (`average` null): „Schnitt ab …“ aus `recordedFrom` und heute ableiten (der erste Monat `complete`
  muss vorbei sein). Mit nur einem Monat im Schnitt ist er gleich diesem Monat.
- Der Vergleich im Helden: bei genau einem Monat wie bisher `previous`, sonst `yearBefore` – nur zeigen, wenn
  `complete`, sonst höchstens „Vorjahr nicht ganz erfasst“.
- `merchants` kann lang werden (alle Händler); der Name ist zugleich der Wert für `/positionen?haendler=`.
- Die Monatsbeträge im Auswahl-Sheet (`PeriodPick`) kommen bei einem eigenen Zeitraum für die Randmonate jetzt nur
  aus den Tagen im Zeitraum; Abschnitt 25 liefert dafür `GET /months`.

### Umsetzung der Oberfläche (2026-12-03)

`pages/Dashboard.tsx` (Klassen `ov-mc*`, `ov-charts`, `ov-hero-cmp` in `styles/uebersicht.css`), Aufbau in DESIGN.md
„Bereich Übersicht“. Wie entschieden: Held = Summe des Zeitraums, darunter der Schnitt je Monat (bei einem Monat
Hochrechnung bzw. Bons) und der Vergleich (Vormonat bzw. Vorjahr, nur `complete`); Monatsverlauf über die Monate des
Zeitraums in Tinte mit Schnitt als Linie und der Hochrechnung als hellerer Tönung; „Dezember läuft“ mit
`ProjectionChart` (aus `Prognosen.tsx` nach `forecast-ui.tsx` verschoben, beide Seiten benutzen dasselbe Bauteil);
Händler unter „Mehr“; auf der Seite Prognosen steht das Diagramm am Handy direkt unter dem Helden. Anders oder genauer
als in der Vorschau:

- **Kein Umschalter „Alles / 12 Monate / 6 Monate“** – das macht der Zeitraum im Kopf. „Letzte 12 Monate“ sind die
  zwölf ganzen Monate vor dem laufenden (Abschnitt 25): Der Verlauf zeigt dann 12 Säulen ohne den laufenden Monat und
  ohne Hochrechnung, und es gibt keine Karte „Dezember läuft“ (die Vorschau zeigte 13 Säulen und die Karte). Die Karte
  steht, solange der Zeitraum heute enthält (Dieser Monat, Dieses Jahr, Alles, ein eigener Zeitraum bis heute).
- **Säulen in Tinte, ohne Kategorien und ohne Ablesung des gewählten Monats** (wie die neuere Vorschau mit der Karte;
  die erste Vorschau hatte graue Säulen und den gewählten Monat bunt mit Ablesung darunter). Antippen wählt den Monat
  direkt im Kopf; die Aufteilung nach Kategorien zeigen danach die Kacheln. Die frühere Aufteilung „Weitere Ausgaben“
  unter dem Verlauf (`.ov-other`) und `.mseg-none` sind weg.
- **Bei einem Monat** gibt es keinen Schnitt (der Schnitt eines einzelnen Monats wäre er selbst); der Satz bleibt
  Hochrechnung bzw. Bons mit dem Vormonat darunter.
- **Angeschnittene Monate** eines eigenen Zeitraums (15.10.–20.11.): Säule nur mit ihren Tagen, „Okt nur 15.–31.10.“ in
  der Legende und unter dem Namen; Antippen wählt genau diese Tage, damit der Held danach denselben Betrag zeigt wie die
  Säule.
- **Antippen ersetzt den Verlaufseintrag** wie der Kopf und die Monate in Gesundheit und Bons (dieselbe Funktion
  `setRange`); Zurück führt also nicht zu „Letzte 12 Monate“ zurück.
- **Tippflächen:** Jede Spalte ist so hoch wie das Diagramm (rund 190 px), aber nur so breit wie der Platz: bei 12
  Monaten am Handy etwa 27 px, bei „Alles“ über 19 Monate 17 px. Ab 28 Monaten scrollt der Verlauf seitlich (12 px je
  Spalte, ab 480 px Breite 8 px).
- **Leerzustand** (keine Bons): wie bisher, ohne Verlauf und ohne Karte (es gibt keine Hochrechnung).
- **„Alle Bons“** unter „Letzte Bons“ öffnet die Bon-Liste mit dem Zeitraum in der Adresse und nennt die Zahl („Alle 249
  Bons“); vorher führte es auf `/bons` mit dem gemerkten Zeitraum.

Geprüft in headless Chromium mit dem Mock (AGENTS.md, Stand 2026-12-03): Summe im Helden = Summe der Säulen des
Zeitraums = Summe aller Händler = `totalCents` für Dezember (kurze und lange Geschichte), November, „Letzte 12 Monate“,
„Dieses Jahr“, „Alles“ (19 und 3 Monate) und 15.10.–20.11.; fünf Tipps auf Säulen (ganzer Monat, beide angeschnittenen
Monate, Monat davor, laufender Monat) zeigten danach im Helden genau den Betrag der Säule.

### Nicht geprüft

- Echte Daten über mehrere Monate oder Jahre (erfasst wird erst seit dem 12.10.2026); die 5 Jahre sind nur Kopien
  desselben Bestands. Händler mit leicht verschieden gelesenem Namen („Testmarkt Süd“, „TESTMARKT SUED“) stehen getrennt
  da – zusammengefasst wird nur nach dem Namen wie auf der Positionen-Seite.
- Die Oberfläche am iPhone in Safari (schmale Spalten antippen, seitliches Scrollen im Verlauf, Tipp auf das Diagramm
  der Prognosen) und mit echten Daten über mehr als drei Monate.

## 27. Einkauf ohne Bon von Hand eintragen

Auftrag des Besitzers (2026-12-10): Einkäufe, für die es keinen Kassenzettel gibt (Beispiel: ein paar Euro beim
Bäcker), sollen sich von Hand eintragen lassen. Positionen an einem vorhandenen Bon nachtragen ging schon („Position
hinzufügen“, `POST /receipts/:id/items`); es fehlte der Bon ohne Foto.

### Entschieden

- **Kein Modellaufruf** für Einträge von Hand. Die Kategorie wählt man im Formular; ohne Wahl gilt eine gemerkte Regel
  zum Namen, sonst liegt die Position in der Prüfliste. Gesundheit und Produktart kommen aus Regel oder jüngstem Kauf
  mit demselben Text, sonst über das vorhandene „Nachtragen“.
- **Händler ist freiwillig.** Ohne Händler steht der Eintrag unter „Unbekannter Händler“ und wird nie als Duplikat
  eines fotografierten Bons erkannt (dafür braucht es denselben Händler).
- **Nicht in den Vorführdaten und nicht auf der Landingpage.**

### Datenmodell

Ein Eintrag von Hand ist ein gewöhnlicher Bon mit Positionen und ohne Fotos; Auswertung, Positionen, Gesundheit,
Prognosen und Druck zählen ihn deshalb ohne Änderung (alle gehen über `items JOIN receipts LEFT JOIN photos`).
Schritt 16 ergänzt `receipts.origin` (`photo`, Standard, oder `manual`) – ausdrücklich, statt es aus „keine Fotos“ zu
schließen. Ein Eintrag von Hand hat das Datum des Nutzers (`date_source = user`), keine gedruckte Summe
(`printed_total_cents` bleibt `NULL`; die Summe ist die der Positionen), keine Uhrzeit, keine Nummern, keine Währung.
Seine Positionen haben kein Foto (`photo_id = NULL`).

### Regeln (`server/manual.ts`, `POST /receipts`)

- **Position mit Namen:** wie beim Hinzufügen am Bon – „Pfand“ wird eine Pfandzeile, „Rabatt 1,00“ ein Abzug
  (`normalizeKind`). Eine gewählte Kategorie wird gemerkt wie beim Einordnen von Hand (nicht „Sonstiges“, nicht
  „Ausgeschlossen“); „Ausgeschlossen“ schließt die Position aus.
- **Position ohne Namen:** Die Kategorie ist Pflicht und steht als Text („Backwaren“). Der Regelschlüssel bleibt leer:
  Die Position lernt keine Regel und erbt weder Gesundheit noch Produktart – ein „Backwaren“ beim Bäcker sagt nichts
  über das nächste.
- **Status:** `receiptStatus` vergleicht bei `manual` keine Summe (`no_total` und `sum_mismatch` gibt es nicht); ohne
  Position bleibt `no_items` („Keine Positionen eingetragen“).
- **Duplikate (`checks.ts`):** Ein Eintrag von Hand ist nie das Original. Zwei Einträge von Hand werden nie
  verglichen – zweimal 4,00 € beim Bäcker am selben Tag hat der Nutzer beide gewollt. Wird der Bon später doch
  fotografiert (gleicher Betrag, gleicher Händler, das Datum widerspricht nicht), ist der Eintrag das mögliche
  Duplikat und zählt nicht mit, bis der Nutzer entscheidet – auch neben einem Bon ohne gelesene Summe und auch, wenn
  der Bon schon da war (dann kommt der Eintrag gleich als mögliches Duplikat zurück). „Kein Duplikat“ bleibt.
- **Ändern:** Händler, Datum, Positionen und Ausschließen wie bei jedem Bon. Nicht: Datum leeren (es gibt kein Foto,
  aus dem es sich schätzen ließe), eine „Summe laut Bon“ setzen, zusammensetzen oder trennen (alle 400). Ein Foto hängt
  sich nie an einen Eintrag von Hand: Die Suche nach offenen Teilen verlangt Fotos (`openReceiptIds`, `partOf`).
- `GET /merchants` liefert die bekannten Händlernamen (häufigste zuerst) als Vorschläge, damit derselbe Bäcker nicht
  in drei Schreibweisen in der Auswertung steht.

### Oberfläche

Formular im Sheet „Ohne Bon eintragen“ (`web/src/manual-entry.tsx`), erreichbar unter Kamera und Aus Fotos im
Hochladen-Helden und unter „Mehr“ in der Bon-Liste: Betrag (groß, Zifferntastatur), Kategorie, „Was?“ (freiwillig),
„Weitere Position“ (teilt einen Einkauf auf mehrere Kategorien, mit Summe), Händler (freiwillig, mit Vorschlägen),
Datum (heute). Danach schließt das Sheet und ein Hinweis nennt Händler und Betrag mit Weg zum Eintrag; gibt es den
Einkauf schon als Bon, sagt er das. Am Eintrag selbst: Held mit „Von Hand eingetragen“ (Stift statt Haken, kein Amber),
keine Aufklapper „Fotos“ und „API-Kosten“, „Angaben ändern“ ohne Summe laut Bon, kein Zusammensetzen, „Eintrag
löschen“. Listen zeigen „von Hand“. Die Frage in „Prüfen“ heißt „Ist das derselbe Einkauf?“ mit „Meinen Eintrag
löschen, der Bon bleibt“. Die Druckausgabe führt Einträge von Hand wie Bons, ohne eigenes Kennzeichen.

### Geprüft und nicht geprüft

Ohne Modellaufrufe. Tests: `server/manual.test.ts` (anlegen, zählen, Regeln, Pfand und Rabatt, Ausschließen,
Ablehnen, Duplikate in beiden Reihenfolgen, Händlerliste), `server/worker.test.ts` („Einkauf ohne Bon von Hand
eintragen“: der Endpunkt mit Auswertung, Prüfliste, Merken, 400ern, Ändern, Zusammensetzen, einem Foto `teil2` und
einem später fotografierten Bon), `receiptStatus`, Migration 16 (auch der ganze Weg von einer sehr alten Datenbank:
Ältere Schritte prüfen Duplikate, bevor es die Spalte gibt). In headless Chromium mit dem Mock auf erfundenen
Vorführdaten (`scripts/demo-data.ts`), 390 und 1440 px, hell und dunkel, echte Eingaben über das DevTools-Protokoll
(Tippen bzw. Klick, Text; Auswahlfeld und Datumsfeld per Skript gesetzt), 72 Prüfungen: leeres Formular, der Bäcker
(November genau 4,00 € höher, ein Bon mehr), Eintrag, Details, Menü, Bon-Liste, zwei Positionen mit einer offenen,
Prüfliste, derselbe Einkauf wie ein fotografierter Bon. Keine Meldungen in der Konsole. Migration 16 auf einer Kopie
der echten Datenbank: Sicherung angelegt, alle Zeilen aller Tabellen und die Auswertung über alles unverändert, jeder
Bon `photo`, Integrität ok.

**Nicht geprüft:** iPhone Safari (Zifferntastatur mit Komma im Betragsfeld, Vorschläge am Händlerfeld über
`<datalist>`, natives Datumsfeld, Fokus im Betragsfeld nach dem Öffnen – iOS öffnet die Tastatur ohne Tippen nicht),
VoiceOver, die Druckausgabe mit Einträgen von Hand (kein eigener Test, gleiche Abfragen wie jeder Bon), „Nachtragen“
für Positionen von Hand mit dem echten Modell.

## 28. Kategorien „Essen auswärts“ und „Hausstand“

Auftrag des Besitzers (2026-12-10): eine Kategorie für Essen, das man sich holt oder im Restaurant isst (Pizza, Döner),
und eine für Anschaffungen für Wohnung und Haus (Teppiche, Möbel). Beides stand bisher in „Sonstiges“ oder, bei
fertigem Essen, unter „Vorräte & Fertiges“.

### Entschieden bei der Umsetzung

- **Namen:** „Essen auswärts“ (`essen-auswaerts`; der Besitzer nannte „Restaurant / Essen auswärts“ – gekürzt, weil der
  Name auf Kacheln und Chips steht) und „Hausstand“ (`hausstand`).
- **Bereich „Weitere Ausgaben“, nicht „Lebensmittel“:** Die Prognose erkennt Wocheneinkäufe an den Ausgaben für
  Lebensmittel (`tripDays`); ein Restaurantbesuch sähe sonst wie ein Wocheneinkauf aus. Die Gesundheit ist davon
  unabhängig – ein Döner mit Namen wird eingestuft wie jeder Artikel.
- **Reihenfolge** in Auswahl und Prompt: Essen auswärts, Haushalt & Drogerie, Hausstand, Baby & Kind, Tanken & Auto,
  Tabak, Sonstiges.
- **Hinweise fürs Modell** grenzen gegen die Nachbarn ab: Essen auswärts ist fertig Zubereitetes aus Restaurant, Imbiss
  oder Lieferdienst, nicht Fertiggerichte, Tiefkühlpizza oder Backwaren aus dem Supermarkt; Hausstand ist Einrichtung
  und Anschaffung (Möbel, Teppiche, Lampen, Heimtextilien, Deko, Haushaltsgeräte, Werkzeug, Baumarkt, Garten), nicht
  Putzmittel und nicht Geschirr oder Töpfe (bleiben bei Haushalt & Drogerie, so ist es gemessen). „Sonstiges“ nennt
  statt „Elektrogeräte“ nur noch „Unterhaltungselektronik“.
- **Nichts wird neu eingeordnet.** Schritt 17 legt nur die Kategorien an (`CATEGORIES_V4`, IDs bleiben). Was schon in
  „Sonstiges“ steht, sortiert der Besitzer um oder lässt es mit „Sonstiges neu prüfen“ (Prüfliste) neu vorschlagen;
  gemerkte Regeln bleiben, bis er sie durch eine neue Zuordnung ersetzt.
- **Farben:** Rotbraun und Petrol, siehe DESIGN.md „Palette und Kontrast“.

### Geprüft und nicht geprüft

Ohne Modellaufrufe. Tests: Migration 17 (IDs, Positionen und Regeln bleiben, Reihenfolge, beide als Regel möglich).
In headless Chromium mit dem Mock auf erfundenen Vorführdaten, 390 und 1440 px, hell und dunkel: zwei Einträge von
Hand in den neuen Kategorien, Kacheln der Übersicht in den Farben der Palette, Auswahl im Formular (beide unter
„Weitere Ausgaben“), Eintrag, Positionen.

**Nicht gemessen:** das Einordnen mit dem echten Modell. Die neuen Kategorien und Hinweise stehen im Prompt des
Klassifizierers und in den Optionen der Decisions API – nach AGENTS.md („Messen statt schätzen“) gehört dazu ein Lauf
mit `scripts/eval-classify.ts` (das Werkzeug nimmt jetzt `CATEGORIES_V4`). Er braucht den API-Key und die Testdaten
des Besitzers und ist nicht gelaufen. Offen ist damit vor allem, ob Artikel aus dem Supermarkt (Tiefkühlpizza,
Fertiggerichte, belegte Brötchen) weiter bei Vorräte & Fertiges bzw. Backwaren landen und ob der Anteil automatischer
Zuordnungen (bisher 95 %) hält. Die Referenz enthält keinen Restaurant- und keinen Möbel-Bon; ob das Modell solche
Bons richtig einordnet, zeigt erst ein echter. Die Händlerart kennt kein Restaurant (`MerchantType`), das Modell sieht
dort „sonstiges Geschäft“. Nicht geprüft außerdem: iPhone Safari, die Druckausgabe und die Prognosen mit Positionen in
den neuen Kategorien.

## 29. Falscher Alarm am Bon: „Teil fehlt?“ und „Summe weicht ab“

Meldung des Besitzers (2026-12-10) mit zwei Bons aus dem Betrieb: beide brauchten ihn laut App, und es gab keine
Antwort „stimmt so“.

### „Teil fehlt?“ bei stimmender Summe

Das Modell meldete auf dem Foto keinen Kopf (`hasHeader = false`), obwohl Händler und Datum gelesen waren und die
Zeilen genau die gedruckte Summe ergaben. Im Betrieb waren alle drei Bons mit „Teil fehlt?“ von dieser Art. Die Regel
steht jetzt in `missingPartOf` (`logic.ts`): Stimmt die Summe, fehlt oben nichts – jede fehlende Zeile würde sie
brechen, dasselbe Argument wie bei „Summe stimmt“. Ohne gedruckte Summe (`bottom`, `both`) lässt sich das nicht
prüfen; dort bleibt die Frage, und die Antwort ist wie bisher „Summe laut Bon eintragen“. Das Zusammensetzen
(`parts.ts`) sucht weiter nach passenden Teilen, auch für solche Bons.

### „Summe weicht ab“: Rabatte doppelt abgezogen

Der zweite Bon war kein falscher Alarm, sondern ein Lesefehler, der sich rechnerisch erkennen lässt: Eine
Drogeriekette druckt je Artikel Preis, Nachlass und Summe nebeneinander. Gelesen wurde die Summe als Preis des
Artikels und der Nachlass zusätzlich als Rabattzeile – der Rabatt war zweimal abgezogen, die Auswertung zählte den
Bon um genau die Rabatte zu niedrig (das Nachlesen mit dem zweiten Modell las es genauso). Erkennung
(`discountsAlreadyDeducted`): Mit den Rabatten weicht die Summe ab, ohne sie stimmt sie auf den Cent, und jeder Rabatt
gehört zu einem Artikel.

- **Antwort „Rabatte sind schon abgezogen“** (`POST /receipts/:id/discounts-included`): Jeder Artikel bekommt den
  Preis vor seinem Rabatt, die Rabattzeilen bleiben. Danach ergeben die Zeilen die gedruckte Summe, und die Ersparnis
  stimmt. Nur für Bons in Euro; gehört ein Rabatt zu keinem Artikel (ganzer Einkauf, offen), gibt es den Vorschlag
  nicht.
- **Antwort „Die Zeilen stimmen so“** für jede andere Abweichung: Die Summe der Zeilen gilt als Summe laut Bon (ein
  Tipp statt Eintippen über „Summe laut Bon ändern“).
- **Nicht automatisch:** Die App korrigiert gelesene Preise nie von selbst. Ob sich das Muster schon beim Lesen
  erkennen ließe (vor dem Nachlesen, das hier Geld kostete und nichts fand) oder besser im Prompt beschrieben wird,
  ist eine Frage für eine Messung mit echten Fotos dieses Formats.

### Geprüft und nicht geprüft

Ohne Modellaufrufe. Tests für beide Regeln (`logic.test.ts`) und den Ablauf mit gespeicherten, erfundenen Lesungen
(`worker.test.ts`, „Falscher Alarm am Bon“). Auf einer Kopie der echten Datenbank mit dem Mock, in headless Chromium
bei 390 px dunkel: kein Bon mehr mit „Teil fehlt?“ bei stimmender Summe (vorher 3); am gemeldeten Bon der Vorschlag,
ein Tipp, danach „Summe stimmt“ und die Auswertung über alles genau um die Rabatte höher bei gleicher Ersparnis; am
zweiten Bon mit abweichender Summe kein Vorschlag zu Rabatten und „Die Zeilen stimmen so“.

**Nicht geprüft:** iPhone Safari, Desktop und heller Modus für die neuen Knöpfe (nur 390 px dunkel angesehen), Bons in
Fremdwährung (der Vorschlag ist dort abgeschaltet, nur per Test), ein Bon, bei dem die Abweichung zufällig genau den
Rabatten entspricht, obwohl etwas anderes falsch gelesen ist.
