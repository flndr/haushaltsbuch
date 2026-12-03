# Vision

## Wozu es die App gibt

Der Besitzer will wissen, **wofür sein Haushalt Geld ausgibt** – pro Monat oder für einen
frei gewählten Zeitraum, aufgeschlüsselt nach Produktkategorien wie Obst & Gemüse,
Backwaren oder Getränke. Grundlage sind die Kassenzettel vom Einkaufen.

Das Erfassen darf dabei keine Arbeit machen. Der Maßstab ist: **Fotos machen, hochladen,
fertig.** Alles, was die App selbst erkennen kann, soll sie selbst erkennen; der Mensch
greift nur ein, wo sie unsicher ist – und sieht auf einen Blick, wo das der Fall ist.

## Wer sie benutzt

Mehrere Personen eines Haushalts. Sie führen **ein gemeinsames** Haushaltsbuch. Hochgeladen
wird vom iPhone, ausgewertet am Handy oder am Rechner.

## Leitlinien

Diese Punkte hat der Besitzer ausdrücklich so gewollt. Sie gelten, bis er etwas anderes sagt.

1. **So wenig Handgriffe wie möglich.** Beliebig viele Fotos in einem Upload, egal wie sie
   sich auf Bons verteilen. Es gibt bewusst keinen Schritt „Bon anlegen, dann Fotos
   zuordnen“ – das wäre bei fünf Bons mit je einem Foto zu umständlich.
2. **Lange Bons über mehrere Fotos** setzt die App selbst zusammen. Sie erkennt das an
   Bon-Kopf, Summe und überlappenden Zeilen. Korrigieren (Trennen, Zusammenführen) ist die
   Ausnahme, nicht der Normalweg.
3. **Unklassifiziert statt Sonstiges.** Wenn nicht erkennbar ist, was ein Produkt ist
   (etwa bei Abkürzungen wie `KNOBL.BAG 2ST`), wird nicht geraten und nicht in eine
   Sammelkategorie geschoben. Die Position bleibt offen und landet in einer Prüfliste.
4. **Die App lernt aus Korrekturen.** Eine manuelle Zuordnung gilt künftig automatisch für
   denselben Bon-Text.
5. **Vertrauen durch Nachprüfbarkeit.** Der Nutzer soll einfach erkennen können, ob ein Bon
   richtig gelesen wurde. Hauptsignal ist der Vergleich der gelesenen Positionen mit der
   gedruckten Summe; unsichere und unlesbare Zeilen werden grün/orange/rot markiert. Das
   Originalfoto steht immer daneben.
6. **Eigene Daten, eigener Rechner.** Die App läuft selbst gehostet und speichert in einer
   lokalen Datenbank. Zunächst auf einem Linux-Rechner, erreichbar über Tailscale; später
   soll sie auch öffentlich gehostet werden können.
7. **Lokale Modelle als Ziel.** Der Start mit einem OpenAI-Key ist die einfache Lösung für
   den Anfang. Die App soll aber auch vollständig mit lokalen Modellen laufen können –
   Funktionen dürfen deshalb nicht von einem einzelnen Anbieter abhängen.
8. **Zugangsdaten nie im Repository.** Konten und API-Keys kommen aus der `.env`.

## Technische Vorgaben des Besitzers

TypeScript, Vite, Hono, das Vercel AI SDK und eine Datenbank waren vorgegeben. Später kam
Bun als Laufzeit und Paketmanager dazu, statt Node und npm. React,
SQLite und der Verzicht auf weitere Bibliotheken sind Ergänzungen aus der Umsetzung und
können hinterfragt werden.

Der Besitzer interessiert sich für die **OpenAI Decisions API** zum Klassifizieren, weil
sie aus festen Optionen wählt und eine Wahrscheinlichkeit liefert. Sie ist als Option
eingebaut (`CLASSIFIER=decisions`), aber nicht der Standard, weil es sie lokal nicht gibt.

## Stand und nächste Schritte

Fertig: Upload, Warteschlange, Lesen, automatisches Gruppieren, Klassifizieren mit Regeln,
Prüfliste, Bon-Detail mit Korrekturen, Trennen und Zusammenführen, Auswertung, optionaler
Login.

Offen, ungefähr in dieser Reihenfolge:

1. **Erprobung mit echten Bons.** Bisher lief alles mit Testdaten und erzeugten Bon-Bildern
   (mit OpenAI: Summen, Gruppierung und Prüfliste stimmten). Erst echte Fotos zeigen, wie
   gut Lesen, Kopf-/Summenerkennung und Gruppierung funktionieren, und welche Prompts und
   Schwellen angepasst werden müssen.
2. **Markierung direkt auf dem Foto.** Gewünscht ist, dass die Zeilen auf dem Bon-Foto
   selbst grün/orange/rot eingefärbt sind. Dafür braucht die App die Position jeder Zeile
   im Bild. Offen ist, ob das Vision-Modell diese genau genug liefert oder ob eine
   zusätzliche lokale Texterkennung nötig ist. Bisher ist nur die Liste eingefärbt.
3. **Doppelt hochgeladene Bons erkennen** (gleicher Händler, Datum, Uhrzeit, Summe).
4. **Öffentliches Hosting**: HTTPS davor, Dauerbetrieb als Dienst, Datensicherung.
5. **Lokale Modelle ausprobieren** und dokumentieren, welche taugen.

Ideen ohne Auftrag (erst fragen): Kategorien selbst verwalten, Auswertung nach Händler,
Budgets, Export, Anzeige, wer einen Bon hochgeladen hat.

## Design

Die ursprünglichen Entwürfe liegen in `docs/design/` (Mockup-Format mit `{{platzhaltern}}`,
nur als Vorlage für Aufbau, Farben und Texte gedacht). Der Arbeitstitel dort war
„Zettelkasse“; die App heißt „Haushaltsbuch“.
