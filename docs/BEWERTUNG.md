# Bewertung von Lesen und Einordnen

Jede Änderung an Prompt, Modell oder Logik wird gemessen, nicht geschätzt. Dafür gibt es zwei
Skripte, die dieselben Funktionen aufrufen wie die App (`readReceipt` mit Nachlesen und
`classifyItems` in `server/ai.ts`), und eine Auswertung ohne Datenbank und ohne Modell
(`server/eval-score.ts`, getestet in `server/eval-score.test.ts`). Die Skripte schreiben nie in
die Datenbank der App (`eval-classify.ts --source db` öffnet eine Datei nur lesend); ihre Kosten
erscheinen deshalb nie unter „API-Kosten“ in der App (Tabelle `ai_usage`, docs/ARCHITEKTUR.md).

Die Testdaten sind echte Bons des Besitzers und liegen deshalb **nicht im Repository**, sondern
in `EVAL_DIR` (Standard `data/eval/`, durch `.gitignore` ausgeschlossen). Tests im Repository
greifen nie darauf zu und benutzen nur erfundene Daten.

## Befehle

```bash
# Lesen
bun scripts/eval-extraction.ts variants                       # verfügbare Varianten
bun scripts/eval-extraction.ts run --variant terra-nachlesen --max-calls 16
bun scripts/eval-extraction.ts run --variant terra-nachlesen --max-calls 4 --run 2 --only "1,3"
bun scripts/eval-extraction.ts score                          # alle gespeicherten Läufe, keine Modellaufrufe
bun scripts/eval-extraction.ts score --variant terra-nachlesen --details

# Einordnen
bun scripts/eval-classify.ts run --variant both-luna --max-calls 16 --names terra-nachlesen
bun scripts/eval-classify.ts run --variant both-luna --max-calls 16 --names terra-nachlesen --run 2
bun scripts/eval-classify.ts run --variant both-luna-gesund --max-calls 16 --names terra-nachlesen
bun scripts/eval-classify.ts run --variant both-luna-sicher --max-calls 16 --names terra-nachlesen
bun scripts/eval-classify.ts run --variant rate-luna-sicher --max-calls 8 --names terra-nachlesen
bun scripts/eval-classify.ts run --variant app --max-calls 30 --names terra-nachlesen
bun scripts/eval-classify.ts run --variant app --max-calls 30 --source db --db /pfad/zu/kopie.sqlite
bun scripts/eval-classify.ts score
```

- `--max-calls` ist bei echten Modellen Pflicht und begrenzt die Zahl der Modellaufrufe dieses
  Aufrufs hart (beim Lesen zählt das Nachlesen mit). Ohne verbleibenden Aufruf wird ein Foto
  übersprungen; ein Nachlesen unterbleibt dann.
- `--only` wählt Bons, deren Schlüssel mit einem der Werte beginnt (`"1,3"`).
- `run` überspringt Bons, für die schon ein Ergebnis gespeichert ist. Ein neuer Lauf derselben
  Variante bekommt `--run 2`, `--run 3` usw.
- Der API-Key kommt wie in der App aus der Umgebung. Bun lädt die `.env` selbst; ein anderes
  Modell setzt man über die Variante oder im Befehl (`AI_VISION_MODEL=… bun scripts/…`), nie
  durch Ändern der `.env`.
- Varianten (`variants`): `app` liest genau mit den Einstellungen der App, `terra-nachlesen`
  ist der Standard (gpt-6.1-terra mit `low`, Nachlesen mit gpt-6.2-astra), `terra`, `astra`
  und `gpt54` lesen ohne Nachlesen, `mock` prüft nur das Werkzeug. Alle lesen mit Schema und
  Prompt v3. Jedes Foto gilt als ganzer Bon: Nachgelesen wird bei abweichender oder fehlender
  Summe und bei unsicherem Preis.
- Ältere Läufe (Prompt v1 und die Prototypen) liegen als `runs/vorher-gpt54-v1`,
  `runs/proto-terra-low-v3` und `runs/proto-astra-v3` daneben und werden mitbewertet.

## Ordner `EVAL_DIR`

| Pfad | Inhalt |
| --- | --- |
| `fotos/` | Originalfotos der Bons. Sie werden vor dem Lesen genauso aufbereitet wie beim Upload (`normalizePhoto` in `server/image.ts`). |
| `wahrheit.json` | Referenz: jede Bon-Zeile mit Bon-Text, Preis, Zeilenart, richtigem Namen und Sicherheitsstufe |
| `erwartet.json` | geprüfte Summen, Daten und Preise je Bon; dient als Gegenprobe zu `wahrheit.json` |
| `runs/<variante>/r<lauf>/<bon>.json` | gespeicherte Leseergebnisse (`eval-extraction.ts`) |
| `runs/<variante>/r<lauf>/<bon>.error.txt` | Fehlermeldung, falls das Lesen scheiterte |
| `runs/summary.json` | Zusammenfassung, wenn `score --json` aufgerufen wurde |
| `runs-einordnen/<variante>/r<lauf>/<bon>.json` | gespeicherte Vorschläge des Klassifizierers (`eval-classify.ts`) |

Läufe der früheren Prototypen haben dasselbe Grundformat (ohne `calls`) und lassen sich nach
`runs/` kopieren und mitbewerten.

## `wahrheit.json`

```json
{
  "_info": { "erstellt": "2026-01-15", "quelle": "…" },
  "receipts": [
    {
      "key": "1 Testmarkt",
      "foto": "1-testmarkt.jpg",
      "merchant": ["testmarkt"],
      "date": "2026-01-15",
      "dateNote": "optional: Besonderheit des gedruckten Datums",
      "total": 777,
      "lines": [
        {
          "printed": "Tst.K▯se Gouda",
          "printedAlt": ["Tst.Kse Gouda"],
          "priceCents": 329,
          "kind": "item",
          "name": "Testkäse Gouda",
          "certainty": "klar",
          "accept": ["testkase"],
          "ok": ["^tst"],
          "fix": ["kase"],
          "category": ["Milchprodukte & Eier"],
          "quantity": 1,
          "note": "optional: Begründung"
        },
        { "printed": "Rabatt 10%", "priceCents": -33, "kind": "discount" }
      ]
    }
  ]
}
```

Bon:

| Feld | Bedeutung |
| --- | --- |
| `key` | eindeutiger Name des Bons; Dateiname der Ergebnisse und Schlüssel in `erwartet.json` |
| `foto` | Dateiname in `fotos/` |
| `merchant` | Muster (reguläre Ausdrücke), von denen eines auf den gelesenen Händlernamen passen muss |
| `date` | Kaufdatum `YYYY-MM-DD`, `null`, wenn keines auf dem Foto steht (dann ist jedes gelesene Datum „erfunden“) |
| `total` | gedruckte Summe in Cent |
| `lines` | alle Zeilen mit Preis, in Bon-Reihenfolge |

Zeile:

| Feld | Bedeutung |
| --- | --- |
| `printed` | Bon-Text Zeichen für Zeichen; `▯` für ein nicht gedrucktes Zeichen |
| `printedAlt` | weitere zulässige Lesarten des Bon-Texts |
| `priceCents` | Zeilenpreis in Cent, Abzüge negativ |
| `kind` | `item`, `discount`, `deposit` oder `deposit_return` |
| `name` | richtiger Produktname (nur Artikel) |
| `certainty` | `voll` = Bon-Text schon verständlich; `klar` = Kürzel eindeutig auflösbar (Bon-Text gilt als „verpasst“); `mittel` = plausibel auflösbar (Bon-Text ist ehrlich); `unklar` = nicht auflösbar (jede Auflösung ist geraten) |
| `accept` | Muster für einen richtig aufgelösten Namen |
| `ok` | Muster für einen ehrlichen, neutralen Namen |
| `fix` | Muster für die Korrektur eines Druckfehlers im Namen |
| `category` | zulässige Kategorien (Namen aus dem aktuellen Kategorien-Set) |

Alle Muster werden vor dem Vergleich normalisiert: Kleinbuchstaben, ä/ae → a, ö/oe → o,
ü/ue → u, ß → ss.

## `erwartet.json`

```json
{ "1 Testmarkt": { "total": 777, "date": "2026-01-15", "prices": [199, 329, -33, 282] } }
```

Weicht ein Bon hier von `wahrheit.json` ab, warnt `eval-extraction.ts run`. Einträge ohne Foto
(z. B. ein doppelt fotografierter Bon) werden nicht gelesen.

## Ergebnisdatei eines Leselaufs

```json
{
  "variant": "terra-nachlesen",
  "run": 1,
  "key": "1 Testmarkt",
  "foto": "1-testmarkt.jpg",
  "createdAt": "2026-01-15T10:00:00.000Z",
  "model": "gpt-6.1-terra",
  "ms": 17000,
  "calls": [{ "role": "first", "model": "gpt-6.1-terra", "ms": 17000, "usage": { "inputTokens": 5000, "outputTokens": 1500 } }],
  "reread": null,
  "output": { "merchant": "…", "date": "…", "total": 7.77, "lines": [] },
  "other": null
}
```

`model` und `output` sind das gültige Ergebnis. Wurde nachgelesen, stehen beide Aufrufe in
`calls`, `reread` nennt Gründe und Gewinner, `other` ist das unterlegene Ergebnis.

## Kennzahlen

| Spalte | Bedeutung |
| --- | --- |
| Preise exakt | Bons, bei denen alle Preise in Anzahl und Reihenfolge stimmen |
| Summe | gelesene Summe = Referenz |
| Datum richtig/markiert/falsch | falsch = still falsch, erfunden oder fehlend; markiert = falsch, aber als unsicher gekennzeichnet |
| Lesefehler | Bon-Texte mit falsch gelesenem Zeichen (Weglassen, z. B. der Packungsgröße, zählt nicht) |
| Kürzel verpasst | Namen, die bei eindeutigem Kürzel (`klar`) der Bon-Text blieben |
| Namen falsch (davon unmarkiert) | geratene oder erfundene Namen; unmarkiert = nicht als `guess`/`unknown` gekennzeichnet |
| unnötig unsicher | als unsicher markierte Zeilen, bei denen Preis, Bon-Text und Name stimmten |
| Zeilenart | richtige `kind` / bewertete Zeilen. Die Referenz kennt `deposit_return` noch nicht; eine `deposit`-Zeile mit negativem Preis gilt deshalb auch als `deposit_return` |
| nachgelesen (gewonnen) | Bons mit zweitem Modellaufruf, davon mit dem Ergebnis des zweiten Modells |
| $/Bon | Kosten nach gemeldeten Tokens und `PRICES` in `server/pricing.ts` (Cache-Lesen und -Schreiben zum eigenen Satz; dieselbe Tabelle nutzt die Kostenerfassung der App) |

Die Zeilen werden in Reihenfolge zugeordnet (gleicher Preis zählt am meisten, ähnlicher Text
hilft); fehlende und zusätzliche Zeilen stehen mit `--details` in der Ausgabe.

## Einordnen

`eval-classify.ts` ruft `classifyItems` wie die App auf: je Bon ein Aufruf (im Modus `both`
zwei: Sprachmodell und Decisions), der ganze Bon als Zusammenhang, gefragt sind die Artikel.
Die Tabelle zeigt, wie die App entscheiden würde (`auto` aus `decideCategory`: Modus, Schwelle
`CLASSIFY_MIN_CONFIDENCE`, „Sonstiges“ nie automatisch): Top-1 richtig, automatisch
zugeordnet, davon falsch, offen und offen mit richtigem Vorschlag. Darunter stehen alle
falsch und trotzdem automatisch zugeordneten Positionen, die einzelnen Stimmen (Sprachmodell,
Decisions) je Schwelle, die Positionen mit vermutetem Namen (die die App nie automatisch
zuordnet) und alle offenen Positionen.

Seit PLAN.md Abschnitt 15 zusätzlich je Lauf: Tokens und Kosten je Aufruf (Sprachmodell und Decisions,
gespeichert in `calls` der Ergebnisdatei, gerechnet mit `server/pricing.ts`), Gesundheit gegen `health`
in `wahrheit.json` (zulässig, genau die beste, Verwechslungen, Anteil „nicht bevorzugt“ nach Bon-Preisen
gegen die Referenz, jede falsche Einstufung) und die Produktart (gesetzt, mit Ziffern, Einheitlichkeit:
Zeilen mit gleichem `productGroup` sollen denselben Begriff bekommen; Groß-/Kleinschreibung,
Bindestriche und Leerzeichen zählen nicht). `score --alle` listet jede Produktart einzeln.

Mit Sicherheit der Gesundheit (`healthConfidence`, seit 2026-11-29) dazu je Lauf und Schwelle (0,5 bis 0,9),
wie die App entscheidet (`decideHealth`: unter der Schwelle oder Name vermutet = offen): wie viele offen
blieben, davon Grenzfälle der Referenz (zwei zulässige Werte), vermutete Namen und falsche Vorschläge, und
wie viele **sicher falsch** übrig blieben (gilt ohne Rückfrage, nicht zulässig). Darunter die Sicherheit der
Grenzfälle und jede Position, die bei `HEALTH_MIN_CONFIDENCE` offen ist oder unter 0,9 liegt.

Varianten: `both-luna` (Standard der App: gpt-6-luna mit Decisions als Gegenprobe; die Läufe r1 und r2
stammen von vor Gesundheit und Produktart), `both-luna-gesund` (dieselbe Einstellung, Läufe mit
Gesundheit und Produktart), `both-luna-sicher` und `llm-luna-sicher` (mit Sicherheit der Gesundheit; der
erste Lauf ohne Beispiele für Grenzfälle im Prompt liegt als `llm-luna-sicher-neutral`), `rate-luna-sicher`
(Nachtragen mit `rateItems`, Kategorie aus der Referenz als Zusammenhang, ohne Kategorie-Wertung),
`llm-luna`, `decisions-luna`, `app` (Einstellungen aus der Umgebung), `mock`.

- Quelle `truth`: Artikelzeilen aus `wahrheit.json` mit `category` und `health` (zulässige Gesundheit,
  erste = beste; Fassung davor: `wahrheit.vor-gesundheit.json`) (Namen aus dem aktuellen
  Kategorien-Set; seit Schritt 4 mit Baby & Kind, Tanken & Auto und Tabak, die vorherige
  Fassung liegt als `wahrheit.vor-kategorien-v2.json` daneben). Mit `--names <lesevariante>`
  kommen alle Zeilen des Bons (Bon-Text, Name, Herkunft des Namens, Zeilenart) und die
  Händlerart aus dem gespeicherten Leselauf `runs/<lesevariante>/r1` – so, wie die App sie
  hätte; sonst ist der gedruckte Bon-Text auch der Name.
- Quelle `db`: eine Datenbank der App, nur lesend geöffnet (am besten eine Kopie). Wahr ist,
  was der Nutzer als Regel gemerkt hat.

## Doppelt fotografierte Bons

```bash
bun scripts/eval-duplicates.ts photos                # Zweitfotos aus duplikate/varianten.json erzeugen
bun scripts/eval-duplicates.ts read --max-calls 12   # jede Variante einmal lesen (gpt-6.1-terra, low)
bun scripts/eval-duplicates.ts score [--details]     # Erkennung auf den gespeicherten Lesungen
```

`duplikate/varianten.json` nennt die Originale (Schlüssel in `runs/terra-nachlesen`, Foto in
`fotos/`), weitere Bons nur für die Falsch-Positiv-Prüfung (`others`) und je Variante die
Bildänderungen mit sharp (`crop` als Anteil je Seite, `rotate`, `scale`, `brightness`, `blur`,
`quality`). `photos` legt die Bilder unter `duplikate/fotos/` ab, `read` die Lesungen unter
`duplikate/lesungen/<variante>.json` (vorhandene werden übersprungen, kein Nachlesen; die Originale
werden nie neu gelesen, ihre Lesungen kommen aus `runs/terra-nachlesen/r1` und `r2`).

`score` ruft kein Modell auf und baut aus den gespeicherten Lesungen die Fälle so, wie die App sie
speichern würde (Datum über `resolveReceiptDate`, Aufnahmetag 2026-11-28): alle Paare desselben
Bons (Ziel: sicher oder möglich), Original und Variante im selben Upload in beiden Reihenfolgen
(`belongsToPrevious`; Ziel: eigener Bon und erkannt oder angehängt mit stimmender Summe), künstlich
eingesetzte Lesefehler (Uhrzeit, Summe, Preis, Datum, Bon-Nummer, Händler), alle Paare
verschiedener Bons und ein erfundener zweiter Einkauf mit gleichem Inhalt am selben Tag (Ziel: nie
erkannt, im selben Upload nie angehängt). Mit echten zweiten Handyfotos geht es genauso: Foto nach
`duplikate/fotos/<name>.jpg` legen, als Variante ohne `ops` eintragen (`photos` lässt sie aus),
`read` aufrufen.

Dieselben Lesungen lassen sich mit dem Mock durch die App schicken: nach
`<DATA_DIR>/mock-lesungen/` kopieren und ein Foto `lesung-<variante>.jpg` hochladen (AGENTS.md).
