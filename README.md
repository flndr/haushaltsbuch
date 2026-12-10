<h1 align="center">Haushaltsbuch</h1>

<p align="center">
  <b>Take photos. Upload. Done.</b><br>
  A self-hosted household ledger that reads shopping receipts with a vision model,<br>
  sorts every item and asks only when it is unsure.
</p>

<p align="center">
  <img src="landing/public/screens/desktop-uebersicht.webp" width="880" alt="The overview on a desktop with the sidebar open, over the whole history: total spent and monthly average, receipts to check, health and forecast tiles, monthly bars with average and forecast, the running month’s chart and the categories.">
</p>
<p align="center">
  <img src="landing/public/screens/phone-uebersicht.webp" width="220" alt="The overview on a phone for this year: a dark card with the total spent and the monthly average, a note about three questions to review, monthly bars with an average line and a lighter forecast for the running month, and the start of the running month’s chart.">
  &nbsp;
  <img src="landing/public/screens/phone-pruefen.webp" width="220" alt="A review card: an unclear abbreviation from a receipt with the matching cut-out of the photo and the line marked, a suggested category and the option to remember the answer.">
  &nbsp;
  <img src="landing/public/screens/phone-bon.webp" width="220" alt="A receipt as read: shop, date and total with the check that the lines add up to the printed total, the spending by category, and items with a discount and a bottle deposit linked to them.">
</p>
<p align="center">
  <sub>"Übersicht" on the desktop; "Übersicht", "Prüfen" and "Bon" on the phone. Real screens of the app with invented demo data.</sub>
</p>

**Haushaltsbuch** (German for *household ledger*) answers one question: what does our household spend its money
on, per month or any time span, by category? You photograph your shopping receipts with your phone, upload any number
of photos at once, and a vision model reads every line. The app files what it is sure about and puts everything else
into a short review queue, with a suggestion.

It is a **personal project**, built for one household sharing one ledger, and runs on a Linux machine
at home that the phones reach over [Tailscale](#access-over-tailscale). Everything is stored in one SQLite file and
a folder of photos on that machine. **The user interface is German**, and so are the docs in [`docs/`](docs/); this
README is in English.

[Features](#features) · [Screenshots](#screenshots) · [How it works](#how-it-works) ·
[Requirements](#requirements) · [Installation](#installation) · [Configuration](#configuration) ·
[Commands](#commands) · [Tailscale](#access-over-tailscale) · [Privacy](#privacy-and-data) ·
[Development](#development) · [Status](#status-and-limitations)

## Features

### Capture and reading

- **A week of shopping in one upload.** Any number of photos, from the camera or the photo library, in any order.
  The app works out which photo belongs to which receipt; there is deliberately no "create a receipt, then assign
  photos" step.
- **Photos are prepared in the browser.** Each photo is turned upright, scaled down only above 12 MP and re-encoded as
  JPEG, so the phone's EXIF data (including the location) never leaves the phone. Before that, the browser reads
  the capture time and hashes the original file (SHA-256). The server keeps the prepared original and derives a
  *model image* (at most 2000 × 4000 px) and a small preview.
- **Structured reading.** The vision model (default `gpt-6.1-terra` with low reasoning) answers with a Zod-validated
  schema: the header (merchant, kind of shop, date as printed and as ISO date with a status, receipt and TSE number,
  currency, total) and every line with its kind (`item`, `discount`, `deposit`, `deposit_return`), its reference to
  another line, the printed text, an expanded product name with its source (`printed`, `expanded` or `guess`) and a
  separate read status for text and price.
- **Discounts count with their item.** Discounts and deposits are linked to their article by text, arithmetic, the
  model's hint and the layout of the receipt. Coupons on the whole purchase are spread over the articles to the cent
  (largest remainder). Deposits and returned bottles are a separate balance, never spending.
- **Lines must add up.** A receipt counts as read correctly when its lines add up to the printed total to the cent;
  otherwise it is flagged for a look.
- **A second opinion for uncertain prices.** If a price is uncertain, the total does not match, or the last photo of
  an upload has no total, a second model (default `gpt-6.2-astra`) reads the same photo independently. The reading
  whose total matches wins, otherwise the one with fewer uncertain lines. If the only uncertain price is in a cut-off
  line at the edge of a photo, it first waits for the neighbouring photo of the same upload, which may show it whole.
- **The line in question, marked on the photo.** Only for photos with an open question, a separate call locates every
  line on the photo, so "Prüfen" can show the exact line instead of an estimated cut-out (about 0.8 US cents per
  photo; checked for plausibility, never retried; when in doubt, no mark).

### Long receipts, duplicates, dates, currencies

- **Long receipts across several photos.** Overlapping photos of one long receipt are joined automatically only if at
  least two article lines in a row match at the seam (tolerant of small reading errors), the upper part has no total,
  the lower part has no header and the merchant does not contradict. Weaker matches become suggestions. Every seam is
  stored with its evidence; a pair you split is never joined again.
- **Duplicates are caught, not counted twice.** The same file is skipped on upload (SHA-256 of the phone's original).
  After reading, receipts are compared by TSE number, receipt number, total, date and time, merchant and lines, and
  marked "sure" or "possible". A duplicate counts in no sum until you decide; nothing is deleted automatically.
- **The server decides the date, not the model.** A possibly cut-off digit ("6.11." could be the 16th or 26th) becomes
  a choice; a missing date is estimated from the capture time, the file date or the upload day, in the configured
  time zone. A date you set is never overwritten.
- **Foreign currency.** A receipt in, say, Czech koruna does not count until you enter the amount charged in euros;
  then every line is converted proportionally, to the cent.
- **Excluded items and receipts.** Tobacco or a gift card can be kept out of the ledger, per item or per receipt, and
  stay visible on the receipt.

### Sorting and review

- **Fourteen categories** in two areas: food (Obst & Gemüse, Fleisch & Fisch, Milchprodukte & Eier, Backwaren, Süßes &
  Snacks, Getränke, Vorräte & Fertiges) and other spending (Essen auswärts, Haushalt & Drogerie, Hausstand, Baby &
  Kind, Tanken & Auto, Tabak, Sonstiges).
- **Rules first, then two models.** Remembered rules match the normalised receipt text. Everything else goes to the
  classifier with the whole receipt as context. By default an LLM (`gpt-6-luna`) and the OpenAI Decisions API vote in
  parallel; an item is filed automatically only if Decisions is at least 70 % sure, or both agree and the LLM is at
  least 70 % sure.
- **Unclassified, not "Other".** Uncertain answers and guessed product names are never filed automatically, and
  "Sonstiges" (other) is never assigned by itself. These items wait in "Prüfen" with a suggestion.
- **"Prüfen": one question per card.** Unclear categories and health ratings with the cut-out of the photo, discounts
  without a clear article, receipts to check (duplicate, currency, date) and suggested joins of long receipts.
  "Für diesen Bon-Text merken" (remember) turns an answer into a rule and updates earlier purchases of the same text.

### Overview, items, health, forecasts

- **A dashboard over any time span** ("Übersicht"). One time span for the whole app (this month, the last 12 months,
  this year, everything, any month or year, or a custom range): total and monthly average, monthly bars with an
  average line and the projection of the running month, categories, merchants, and the comparison with the previous
  month or year.
- **Every item, searchable** ("Positionen"). Every line of every receipt with filters (category, shop, health, price,
  special cases), quick queries, search, sorting and grouping by product or shop. The whole state lives in the URL,
  and the sum of all items is exactly the total of the dashboard.
- **Health** ("Gesundheit"). Each food item is rated preferred, not preferred or ignored, in the same model call as
  the category and with its own confidence threshold. Sweets, snacks, sugary drinks and alcohol are not preferred. A
  trend of the not-preferred share sits on the dashboard; ratings can be filled in later for older receipts as a
  background job.
- **Forecasts** ("Prognosen"), computed from the purchase history alone, without a model: where the month is heading
  (median and range from sliding windows of the last half year), when products are due again, a shopping list, the
  next weekly shop and recurring expenses. No budgets.

### Around it

- **API costs per call.** Tokens and price of every model call are stored at the time of the call and shown per
  receipt and per period. Unknown prices stay unknown, never estimated.
- **Print view** (`/druck`). A monthly A4 report, paginated in the browser, with the same sums as the dashboard.
- **Navigation.** A sticky header with the time span, a full-screen menu from the left on the phone (with the number
  of open questions and a spinner while photos are being read) and a sidebar that folds away on the desktop.
- **Photo viewer** with zoom by wheel, keys and pinch; **light, dark or system** appearance; self-hosted fonts.
- **Optional login** with fixed accounts from the `.env`.
- **Mock mode.** `AI_PROVIDER=mock` returns fixed readings picked by file name: try the whole flow without a model
  and without costs.

### Measured, not guessed

Changes to prompts, models or the classifier are measured with the evaluation scripts in [`scripts/`](scripts/)
(see [`docs/BEWERTUNG.md`](docs/BEWERTUNG.md), German). The samples are small, and stated as such:

| What | Result | Context |
| --- | --- | --- |
| Reading | all prices and totals exact in 16 of 16 readings; 17 s on average, 38 s max; about 1.3 US cents per receipt | 8 receipts (7 real, 1 generated hard one), 2 runs each, `gpt-6.1-terra` with low reasoning |
| Sorting | 95 % filed automatically, none of those wrong; every suggestion right | 127 items, 2 runs, LLM plus Decisions API |
| Marking the line | 79 of 79 lines right (checked by eye) | 2 photos with 50 and 29 lines, `gpt-6.1-terra`; `gpt-6-luna` drifted by whole lines |
| Duplicates | 40 of 40 pairs of the same receipt found (28 sure, 12 possible), 0 false among 334 other pairs | generated second photos (rotated, darker, blurred, cropped) of 4 real receipts |
| Long receipts | 18 of 18 receipts right every time, nothing joined wrongly | an anonymised real upload of 20 photos replayed through the mock in the real, the reversed and 12 shuffled orders |
| Reading in parallel | 20 photos in 160.7 s with 1, 56.3 s with 3, 24.1 s with 8 at once | mock with 4 s per reading and 4 s per classification |
| Tests | 676 automated tests | `bun run test`, December 2026 |

## Screenshots

All screenshots show the real app with **invented demo data** (shops in a fictional "Musterstadt"), generated by
[`scripts/demo-data.ts`](scripts/demo-data.ts) through the app in mock mode and captured with headless Chromium by
[`scripts/landing-screens.ts`](scripts/landing-screens.ts). "Menü", "Übersicht" and "Bon" are shown in light and dark
mode side by side. The same screenshots are on the [landing page](https://flndr.github.io/haushaltsbuch/).

<table>
  <tr>
    <td align="center" width="33%"><img src="landing/public/screens/phone-hochladen.webp" width="220" alt="The upload screen with three receipt photos selected and the button to upload them."><br><sub><b>Hochladen</b><br>Three photos selected</sub></td>
    <td align="center" width="33%"><img src="landing/public/screens/phone-warteschlange.webp" width="220" alt="The queue while photos are being read: two of five read, three being read at the same time, and the two receipts recognised so far, each with a matching total."><br><sub><b>Warteschlange</b><br>Photos being read, three at once</sub></td>
    <td align="center" width="33%"><img src="landing/public/screens/phone-foto.webp" width="220" alt="The photo viewer showing the whole receipt photo, with zoom controls below."><br><sub><b>Foto</b><br>The photo, full screen</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="landing/public/screens/phone-menue.webp" width="220" alt="The full-screen menu on a phone: photograph a receipt, review with three open questions, the queue while photos are being read (2 of 5), then overview, items, receipts, health, forecasts and settings."><br><sub><b>Menü</b><br>Full-screen menu</sub></td>
    <td align="center"><img src="landing/public/screens/phone-menue-dunkel.webp" width="220" alt="The full-screen menu on a phone in dark mode: “Prüfen” with 3 open questions, the queue reading 2 of 5 photos, and every page of the app."><br><sub><b>Menü</b><br>Dark mode</sub></td>
    <td align="center"><img src="landing/public/screens/phone-zeitraum.webp" width="220" alt="Choosing the time span: the last twelve months selected among the quick choices (this month, last twelve months, this year, everything), below them every month with its total."><br><sub><b>Zeitraum</b><br>Choosing the time span</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="landing/public/screens/phone-positionen.webp" width="220" alt="The items screen searching for milk within one category: quick queries, the total for three months, and the items grouped by day."><br><sub><b>Positionen</b><br>Search with filters</sub></td>
    <td align="center"><img src="landing/public/screens/phone-gesundheit.webp" width="220" alt="The health screen for one month: the share of preferred food, two uncertain ratings to check, and the split into preferred, not preferred, ignored and open."><br><sub><b>Gesundheit</b><br>Share of preferred food</sub></td>
    <td align="center"><img src="landing/public/screens/phone-prognosen.webp" width="220" alt="Forecasts on a phone: where the month is heading with its range, the course of the month so far against the previous month, and the next weekly shop."><br><sub><b>Prognosen</b><br>Where the month lands</sub></td>
  </tr>
</table>

<table>
  <tr>
    <td align="center" width="50%"><img src="landing/public/screens/desktop-positionen.webp" width="420" alt="The item table on a desktop with the sidebar collapsed: date, shop, item, category and health rating, reading, discount and amount for every line."><br><sub><b>Positionen</b> · Item table, sidebar collapsed</sub></td>
    <td align="center" width="50%"><img src="landing/public/screens/desktop-prognosen.webp" width="420" alt="Forecasts on a desktop: the projection for the month and its daily course next to the next weekly shop and the shopping list."><br><sub><b>Prognosen</b> · Forecast on the desktop</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="landing/public/screens/phone-uebersicht.webp" width="220" alt="The overview on a phone for this year: a dark card with the total spent and the monthly average, a note about three questions to review, monthly bars with an average line and a lighter forecast for the running month, and the start of the running month’s chart."><br><sub><b>Übersicht</b> · Dashboard, this year</sub></td>
    <td align="center"><img src="landing/public/screens/phone-uebersicht-dunkel.webp" width="220" alt="The same overview on a phone in dark mode."><br><sub><b>Übersicht</b> · Dark mode</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="landing/public/screens/desktop-bon.webp" width="420" alt="A long receipt on a desktop, joined from two photos: total with “Summe stimmt”, category totals and every line as read, next to the first photo."><br><sub><b>Bon</b> · A long receipt joined from two photos</sub></td>
    <td align="center"><img src="landing/public/screens/desktop-bon-dunkel.webp" width="420" alt="A long receipt on a desktop in dark mode, joined from two photos: the lines as read next to the first photo."><br><sub><b>Bon</b> · Dark mode</sub></td>
  </tr>
</table>

## How it works

A single TypeScript project on **Bun** (runtime, package manager and test runner). In production **one process**
serves the built web app, answers the API and works through the reading queue. No ORM, no chart library, no CSS
framework: SQL is written directly against `bun:sqlite`, charts are built from `div`s and SVG.

| Layer | Technology |
| --- | --- |
| Server | [Hono](https://hono.dev/) on `Bun.serve`, static files via `hono/bun` |
| Database | SQLite through `bun:sqlite` (WAL), numbered migrations |
| Images | [sharp](https://sharp.pixelplumbing.com/) for the model image and the preview |
| Models | [Vercel AI SDK](https://ai-sdk.dev/) 7 with structured output (`generateText` + `Output.object`, Zod schemas); OpenAI, any OpenAI-compatible server (e.g. Ollama) or the built-in mock |
| Web app | React 19, React Router, Vite; no state library |
| Hashing | `js-sha256` in the browser (works without a secure context) |

```mermaid
flowchart LR
  browser["Phone or desktop browser<br/>React app"]
  subgraph proc ["One Bun process"]
    api["Hono API<br/>also serves dist/"]
    worker["Queue worker<br/>up to AI_PARALLEL photos"]
  end
  db[("SQLite<br/>haushaltsbuch.sqlite")]
  files[("Photos<br/>originals/ uploads/ previews/")]
  ai["Vercel AI SDK<br/>OpenAI, OpenAI-compatible or mock"]
  browser -- "HTTP: app and /api" --> api
  api --> db
  worker --> db
  api --> files
  worker --> files
  worker -- "model image and text only" --> ai
```

### From photo to ledger

```mermaid
flowchart TD
  A["Browser: upright, at most 12 MP, JPEG,<br/>SHA-256 and capture time of the phone's file"] -- "POST /api/uploads" --> B["Server: validate, skip known files,<br/>store original, model image and preview"]
  B --> C["Queue: read and classify up to AI_PARALLEL photos at once"]
  C --> D["Read: vision model, structured output"]
  D --> E{"Uncertain price,<br/>total off or missing?"}
  E -- yes --> F["Re-read with a second model,<br/>keep the more consistent reading"]
  E -- no --> G
  F --> G["Place, strictly in upload order: attach to the previous photo or start a receipt,<br/>join parts of long receipts, then look for duplicates"]
  G --> H["Classify articles: remembered rules first,<br/>then LLM and Decisions API; health and product type"]
  H --> I{"Open question<br/>on this photo?"}
  I -- yes --> J["Locate the lines on the photo"]
  I -- no --> K["Dashboard, items and the review queue"]
  J --> K
```

Model calls run in parallel, but placing photos into receipts happens one photo at a time in upload order, so the
result is the same as reading one after another (tested with 1, 3 and 8 parallel photos). Transient errors such as
HTTP 429 are retried by the AI SDK (up to four attempts per call); a photo that still fails shows "Neu lesen" (read
again) in the queue. After a restart, interrupted photos go back into the queue.

### Data folder

Everything lives in `DATA_DIR` (default `./data`, created on first start, ignored by git):

```text
data/
├── haushaltsbuch.sqlite   database (plus -wal and -shm files while running)
├── originals/             photos as sent by the browser: upright, at most 12 MP, JPEG 90
├── uploads/               model images (at most 2000 × 4000 px, JPEG 82): the only image a model ever sees
├── previews/              small previews for lists (recreated on demand if missing)
└── backups/               database copies written before each migration
```

**Migrations** are numbered steps in [`server/migrations.ts`](server/migrations.ts); the reached step is stored in
`PRAGMA user_version`. On start, before the first pending step, the server copies the database to
`backups/haushaltsbuch-v<old>-<time>.sqlite` (`VACUUM INTO`). Each step runs in its own transaction; if one fails,
the database stays as it was, the server does not start, and the message names the backup. The backups contain no
images, so back up the whole `DATA_DIR`. How to restore a backup is described in
[`docs/ARCHITEKTUR.md`](docs/ARCHITEKTUR.md) ("Sicherung wiederherstellen").

### Documentation (German)

| Document | Content |
| --- | --- |
| [`docs/VISION.md`](docs/VISION.md) | What the app is for and the owner's fixed decisions |
| [`docs/ARCHITEKTUR.md`](docs/ARCHITEKTUR.md) | Architecture, data model, processing of an upload, models, costs, login |
| [`docs/DESIGN.md`](docs/DESIGN.md) | Visual design: rules, typefaces, tokens, components, category colours |
| [`docs/PLAN.md`](docs/PLAN.md) | Plans, decisions and measurements, section by section |
| [`docs/BEWERTUNG.md`](docs/BEWERTUNG.md) | The evaluation scripts and their test data format |
| [`AGENTS.md`](AGENTS.md) | Rules for contributors and AI agents, the mock, and what is not tested yet |

## Requirements

- **[Bun](https://bun.sh/) 1.4 or newer.** The project is developed on Bun 1.4 (`@types/bun` 1.4.5 in `bun.lock`).
  Everything runs through Bun; there is no Node.js or npm step.
- **Linux or macOS.** It runs on a Linux machine at home. `sharp` is a native module and brings prebuilt binaries for
  common platforms with `bun install`. Windows has not been tried.
- **A model provider**, one of:
  - an **OpenAI API key** with access to the default models (`gpt-6.1-terra`, `gpt-6.2-astra`, `gpt-6-luna`) and
    the Decisions API, or
  - an **OpenAI-compatible server** such as Ollama with a vision model that handles structured JSON output (supported,
    but not tested with the current reading schema), or
  - **nothing**, with `AI_PROVIDER=mock` to try the app.
- **Disk space** for photos: about 2.5 to 3.2 MB per photo in total (original 1.7 to 2.4 MB, model image about
  0.8 MB, preview about 26 KB; measured with generated 12 MP photos). At 40 photos a month that is roughly 1.5 GB a
  year.
- **Memory:** the server peaked at 374 MB while taking a 20-photo upload (measured).
- **A browser on the phone.** The main device is an iPhone with Safari; the interface works from 320 px wide up to the
  desktop.

## Installation

### 1. Get the code

```bash
git clone https://github.com/flndr/haushaltsbuch.git
cd haushaltsbuch
bun install
cp .env.example .env
```

### 2. Try it without a model

The mock reads nothing and costs nothing. Start it on a throw-away data folder, so test receipts never mix with real
ones (variables set in the shell take precedence over the `.env`):

```bash
bun run build
AI_PROVIDER=mock DATA_DIR=/tmp/haushaltsbuch-demo bun run start
```

Open <http://localhost:3000> and upload any JPEGs: in mock mode the file name decides what is "read". A name
containing `rabatt` gives a receipt with discounts, deposit and a coupon, `doppelt` a duplicate, `teil1` and `teil2`
two parts of a long receipt, `czk` a receipt in koruna; any other name gives a receipt with an open question. The
full list is in [`AGENTS.md`](AGENTS.md) ("Ohne Modell und ohne Kosten testen").

### 3. Configure for real use

Edit `.env` (all settings are listed under [Configuration](#configuration)):

```dotenv
AI_PROVIDER=openai
# your OpenAI API key
OPENAI_API_KEY=
# the time zone for "today" and the upload day
TZ=Europe/Berlin
# optional login, see below
AUTH_USERS=
```

The defaults are the measured setup: reading with `gpt-6.1-terra`, re-reading with `gpt-6.2-astra`, locating lines
with `gpt-6.1-terra`, classifying with `gpt-6-luna` plus the Decisions API, three photos at once.

For an optional login, create one entry per person and put them into `AUTH_USERS`, separated by commas:

```bash
bun run hash-password <name>    # asks for the password (at least 10 characters) without echoing it
```

Only scrypt hashes end up in the `.env`. All accounts see the same shared ledger.

<details>
<summary>Using a local model (OpenAI-compatible server, e.g. Ollama)</summary>

```dotenv
AI_PROVIDER=openai-compatible
AI_BASE_URL=http://localhost:11434/v1
AI_API_KEY=ollama
AI_VISION_MODEL=<a vision model that handles structured JSON output>
```

With this provider, re-reading and locating lines are off unless `AI_REREAD_MODEL` or `AI_LOCATE_MODEL` is set, and
classification always uses the LLM (the Decisions API exists only at OpenAI). How well a model reads can be measured
with `bun scripts/eval-extraction.ts` against your own reference receipts ([`docs/BEWERTUNG.md`](docs/BEWERTUNG.md)).
Local models have not been tested with the current reading schema.

</details>

### 4. Build and start

```bash
bun run build
bun run start
```

`bun run start` sets `NODE_ENV=production` and serves the app and the API on port 3000. The log shows
`Haushaltsbuch läuft auf http://0.0.0.0:3000 (KI: openai, 3 Fotos gleichzeitig)`. Start it from the project folder:
`.env`, `dist/` and the default `DATA_DIR=./data` are resolved relative to the working directory. With
`NODE_ENV=production`, Bun also reads a `.env.production` if there is one.

### 5. Run it permanently (systemd user service)

```ini
# ~/.config/systemd/user/haushaltsbuch.service
[Unit]
Description=Haushaltsbuch

[Service]
WorkingDirectory=%h/haushaltsbuch
ExecStart=%h/.bun/bin/bun run start
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
```

Adjust `WorkingDirectory` to your clone and `ExecStart` to the output of `which bun`. Then:

```bash
systemctl --user daemon-reload
systemctl --user enable --now haushaltsbuch
sudo loginctl enable-linger "$USER"        # keep it running while you are logged out
journalctl --user -u haushaltsbuch -f      # follow the log
```

### 6. Update

```bash
cd ~/haushaltsbuch
git pull
bun install
bun run build
systemctl --user restart haushaltsbuch
```

Restart after every build: the server reads `dist/index.html` once at start. Pending database migrations run on
start, after an automatic backup to `DATA_DIR/backups/`.

**Backups:** copy the whole `DATA_DIR`. If you copy the database by hand, stop the server first and take
`haushaltsbuch.sqlite`, `-wal` and `-shm` together. The originals cannot be recreated; the previews can.

## Configuration

All settings come from environment variables; Bun loads `.env` from the working directory by itself.
[`.env.example`](.env.example) lists them with German comments. Empty values count as unset, except where noted.

<details open>
<summary><b>AI provider and models</b></summary>

| Variable | Default | Meaning |
| --- | --- | --- |
| `AI_PROVIDER` | `openai` | `openai`, `openai-compatible` (e.g. Ollama) or `mock` (fixed readings, no model, no costs) |
| `OPENAI_API_KEY` | – | Required for `openai` |
| `AI_BASE_URL` | – | Required for `openai-compatible`, e.g. `http://localhost:11434/v1` |
| `AI_API_KEY` | – | Key for an OpenAI-compatible server (often any value) |
| `AI_VISION_MODEL` | `gpt-6.1-terra` with `openai` | Model that reads the photos; required for `openai-compatible` |
| `AI_VISION_REASONING` | `low` with `openai`, else the model's default | `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max` or `provider-default` |
| `AI_REREAD_MODEL` | `gpt-6.2-astra` with `openai`, off otherwise | Reads a photo a second time when a price is uncertain or the total is off or missing. **Set but empty = off** |
| `AI_LOCATE_MODEL` | `gpt-6.1-terra` with `openai`, off otherwise | Locates the lines on photos with an open question, for the mark in "Prüfen". **Set but empty = off** (the cut-out is then estimated). Do not change without measuring: `gpt-6-luna` marks wrong lines |
| `AI_CLASSIFY_MODEL` | `gpt-6-luna` with `openai`, else `AI_VISION_MODEL` | LLM for categories, health rating and product type |

</details>

<details>
<summary><b>Classification</b></summary>

| Variable | Default | Meaning |
| --- | --- | --- |
| `CLASSIFIER` | `both` | `both`: LLM plus OpenAI Decisions API as a cross-check (measured as the most accurate); `llm`: LLM only (works with every provider); `decisions`: Decisions API only. Without `openai`, `both` behaves like `llm`, and `decisions` refuses to start |
| `DECISION_MODEL` | `gpt-6-luna` | Model for the Decisions API |
| `CLASSIFY_MIN_CONFIDENCE` | `0.7` | From this confidence (0 to 1) a category is filed without asking; below it the item waits in "Prüfen" with a suggestion |
| `HEALTH_MIN_CONFIDENCE` | `0.7` | The same for the health rating; below it the rating stays open with a suggestion. A guessed product name is always uncertain |

</details>

<details>
<summary><b>Queue</b></summary>

| Variable | Default | Meaning |
| --- | --- | --- |
| `AI_PARALLEL` | `3` | Photos read and classified at the same time, 1 to 8. Placing into receipts still happens one by one in upload order, so the result does not change. More is faster but hits the account's rate limits sooner. An invalid value counts as 3 (with a note in the log) |

</details>

<details>
<summary><b>Login and server</b></summary>

| Variable | Default | Meaning |
| --- | --- | --- |
| `AUTH_USERS` | empty = no login | Accounts as `name:hash`, comma-separated, created with `bun run hash-password <name>`. Five failed attempts lock a name for 15 minutes; sessions last 30 days |
| `PORT` | `3000` | HTTP port |
| `HOST` | `0.0.0.0` | Address to listen on (`0.0.0.0` = all interfaces) |
| `DATA_DIR` | `./data` | Database and photos, relative to the working directory. Back up this folder |
| `TZ` | `Europe/Berlin` | Time zone for "today" and the upload day (SQLite stores UTC). Empty or invalid = `Europe/Berlin` |
| `NODE_ENV` | set to `production` by `bun run start` | In production the server also serves `dist/` |

</details>

<details>
<summary><b>Mock, demo and scripts</b></summary>

| Variable | Default | Meaning |
| --- | --- | --- |
| `DEMO_TODAY` | – | Mock only: a fixed "today" (`YYYY-MM-DD`) for demo data and screenshots; ignored with a note otherwise |
| `MOCK_RATE_DELAY_MS` | `0` | Mock only: delay per receipt when filling in health ratings, to watch the progress |
| `EVAL_DIR` | `data/eval` | Evaluation scripts: folder with the reference receipts (never in the repository) |
| `CHROMIUM` | `/usr/bin/chromium` | `scripts/landing-screens.ts`: the Chromium binary |

</details>

## Commands

| Command | What it does |
| --- | --- |
| `bun install` | Install dependencies (lockfile `bun.lock`) |
| `bun run dev` | Development: API server with `--watch` on port 3000 and Vite on port 5173 (proxies `/api`); open <http://localhost:5173> |
| `bun run build` | Build the web app into `dist/` |
| `bun run start` | Production: serve API and `dist/` on `PORT` |
| `bun run test` | `bun test` over `server/` and `shared/` (676 tests, about 35 s); always uses the mock and a temporary data folder |
| `bun run typecheck` | `tsc --noEmit` over `server/`, `web/`, `shared/` and `scripts/` |
| `bun run hash-password <name>` | Print an `AUTH_USERS` entry; asks for the password twice |

Before each commit, `bun run typecheck`, `bun run test` and `bun run build` must pass.

<details>
<summary><b>Evaluation, demo data and screenshots</b></summary>

The evaluation scripts call the same functions as the app, but never write to the app's database, so their runs
never show up as API costs. They need reference data in `EVAL_DIR`, which is not part of the repository.
`--max-calls` is required for real models and caps the paid calls of one run.

| Command | What it does |
| --- | --- |
| `bun scripts/eval-extraction.ts variants \| run \| score` | Reading: run a variant against the reference receipts and score saved runs (`score` makes no model calls) |
| `bun scripts/eval-classify.ts variants \| run \| score` | Classification and health rating against confirmed categories |
| `bun scripts/eval-duplicates.ts photos \| read \| score` | Duplicate detection: generate second photos with sharp, read them once, score |
| `bun scripts/eval-parts-fixture.ts` | Regenerate the anonymised long-receipt fixture `server/fixtures/teile-upload.json` from saved readings |
| `bun scripts/demo-data.ts [folder] [--today=YYYY-MM-DD] [--port=3171] [--force]` | Invented demo data (14 months, about 10 receipts a month) in `.demo-data/`, created through the real app in mock mode |
| `bun scripts/landing-screens.ts [folder] [--only=name,…] [--no-build] [--port=3172] [--cdp-port=9242]` | Screenshots of the demo data with headless Chromium into `landing/public/screens/` |

</details>

<details>
<summary><b>Landing page</b> (run in <code>landing/</code>)</summary>

A separate static page that presents the app, live at <https://flndr.github.io/haushaltsbuch/>, with its own
`package.json`; see [`landing/README.md`](landing/README.md) (German).

| Command | What it does |
| --- | --- |
| `bun install` | Install its dependencies |
| `bun run dev` | Development server on port 5180 |
| `bun run build` | Static build into `landing/dist/` (relative paths, works in any subfolder) |
| `bun run preview` | Serve the build locally |
| `bun run typecheck` | `tsc --noEmit` |
| `bun run check` | List remaining placeholders such as `[YOUR NAME]`; exit 1 while any is left |

**Publishing on GitHub Pages.** The workflow [`.github/workflows/landing-pages.yml`](.github/workflows/landing-pages.yml)
builds `landing/` and publishes only `landing/dist/` to GitHub Pages, on every push to `develop` that changes
`landing/` (or the workflow) and on demand (Actions → “Landingpage auf GitHub Pages” → Run workflow). It does not check
for placeholders; run `bun run check` in `landing/` before pushing if nothing like `[YOUR NAME]` should go online.
One-time setup: Settings → Pages → Source “GitHub Actions” (for a private repository GitHub
Pages needs a paid plan; the page itself is public either way), and set `pageUrl` in `landing/src/site.ts` to
`https://<user>.github.io/<repo>/`. Details in the section “Veröffentlichen mit GitHub Pages” of
[`landing/README.md`](landing/README.md).

</details>

**Tests with a memory limit (recommended for development).** On the development machine, a runaway test once filled
12 GB within two minutes and `systemd-oomd` killed the whole terminal. The project therefore runs every test and
every new script inside a memory-limited scope:

```bash
systemd-run --user --scope --quiet --collect -p MemoryMax=2G -p MemorySwapMax=0 -- timeout 300 bun run test
```

Exit code 137 then means the limit hit (a loop or a leak), 124 the time limit. The full suite needs about 0.7 GB.

## Access over Tailscale

Haushaltsbuch is made for one household, not for the open internet. The setup it was built for:

1. Run the app on a machine at home, as described under [Installation](#installation).
2. Install [Tailscale](https://tailscale.com/) on that machine and on every phone that should use the app, all in
   the same tailnet.
3. On the phone, open `http://<machine-name>:3000` (MagicDNS) or `http://<tailscale-ip>:3000`.

Things worth knowing:

- **Plain HTTP is fine here.** Traffic between phone and machine is encrypted by Tailscale (WireGuard). The app is
  built to work without a secure context: photos are prepared in the browser, and the browser hashes them with
  `js-sha256` because `crypto.subtle` only exists over HTTPS or on localhost.
- **Who can reach the port.** `HOST=0.0.0.0` (the default) listens on every interface, including your home network.
  To limit it to the tailnet, set `HOST` to the machine's Tailscale address (the service then needs Tailscale up
  before it starts; `Restart=on-failure` in the unit above retries) or block port 3000 on the other interfaces.
- **Login.** Without `AUTH_USERS`, everyone who reaches the port can see and change everything, and the server says so
  in its log at start. On a tailnet only you and your household use, that can be acceptable; otherwise set accounts.
- **Writes check the origin.** The server rejects any `POST`, `PATCH` or `DELETE` whose `Origin` header does not
  match the `Host` header (HTTP 403, "Änderung abgelehnt …"). A reverse proxy in front of the app must pass the
  original `Host` header through.
- **Cookies.** The session cookie is `HttpOnly` and `SameSite=Lax`. It gets `Secure` only when the request is HTTPS:
  the URL is `https:` or a proxy sends `X-Forwarded-Proto: https`.
- **HTTPS on the tailnet.** `tailscale serve` can put a Tailscale-issued HTTPS certificate in front of the app
  (`tailscale serve --bg http://127.0.0.1:3000`, see `tailscale serve --help` for your version); with
  `HOST=127.0.0.1` only that proxy reaches the app. Checked with Tailscale 1.104 as a Tailscale Service: the proxy
  passes the `Host` header through and sends `X-Forwarded-Proto: https`, so saving works and the session cookie gets
  `Secure`. Not checked yet: uploads from a phone over this address, and the login.
- **Do not expose it publicly** (Tailscale Funnel, port forwarding). Without a login, anyone could read your receipts
  and spend your API budget with uploads; even with one, public hosting is not what the app has been built and
  checked for.

## Privacy and data

- **Your machine.** The database and all photos live in `DATA_DIR`. There is no account with any service except the
  model provider you configure.
- **What leaves the machine:** only the model calls. A model gets the model image (never the original) and, for
  classification, the lines of the receipt as text. Reading, re-reading, locating and LLM calls to OpenAI are sent
  with `store: false`, so OpenAI does not keep the responses (the Decisions API call has no such setting). With
  `AI_PROVIDER=mock`, nothing leaves the machine at all.
- **No location.** Photos are re-encoded in the browser; the phone's EXIF block, including GPS, is never uploaded.
  Only the capture time and the file's hash are read beforehand and sent along.
- **Nothing thrown away.** The prepared original of every photo, the model's structured reading (and the second reading
  when a photo was re-read) and the tokens and price of every call are kept, so every number can be traced back.
- **Deleting deletes.** Deleting a photo or a receipt removes all three images of it. The server never deletes files
  on its own. Cost records stay, without a link to the deleted receipt.
- **No outside services in the browser.** No analytics, no CDNs, no Google services; the typefaces (Geist Sans,
  Barlow Semi Condensed, Helix Mono, OFL 1.1) are self-hosted from `web/public/fonts/`.
- **Secrets** stay in `.env`, which is never committed. `AUTH_USERS` holds scrypt hashes; the database stores only
  hashes of session tokens.

## Development

```bash
bun run dev      # API on :3000 with --watch, Vite on :5173 with hot reload
```

| Folder | Content |
| --- | --- |
| [`server/`](server/) | Hono API, queue worker, model access including the mock ([`ai.ts`](server/ai.ts)), SQLite and migrations; pure logic without database or model in [`logic.ts`](server/logic.ts), [`lines.ts`](server/lines.ts) and [`counting.ts`](server/counting.ts), with tests |
| [`web/`](web/) | The React app: one file per page in `web/src/pages/`, components in `ui.tsx`, styles per area in `web/src/styles/` |
| [`shared/`](shared/) | Code used by server and browser: API types and the endpoint list ([`types.ts`](shared/types.ts)), filters, time spans, forecasts, EXIF parser, photo limits, SHA-256 |
| [`scripts/`](scripts/) | Password hash, evaluation tools, demo data and screenshots |
| [`landing/`](landing/) | The landing page, a separate project |
| [`docs/`](docs/) | Vision, architecture, design, plan and evaluation (German); `docs/design/` holds the original mock-ups |

Conventions in short (the full rules, in German, are in [`AGENTS.md`](AGENTS.md), which is written for contributors
and AI agents alike):

- **German** for the interface, error messages, comments and docs; **English** for identifiers and commit messages.
  This README is the exception.
- **Money** is always whole cents, never floating-point euros. Dates are ISO strings (`YYYY-MM-DD`).
- **The API contract** lives in `shared/types.ts`; errors are `{ error: string }` with a German message.
- **Schema changes** only as a new numbered migration step, with a test.
- **No new dependencies** without need; no ORM, no chart or CSS library.
- **Measure, don't guess:** prompt, model or classifier changes go through the evaluation scripts.
- **Tests use invented data only**, the mock or a fake OpenAI server (`server/fake-openai.ts`), never the real API.
- **Look at UI changes in a browser** at phone width (390 px) and on the desktop, not just in the build.

## Status and limitations

- **A personal project** for one household, used with real receipts since October 2026. It is not a product: one
  shared ledger, German only, and no promise of support.
- **Small samples.** The measurements above come from a handful of receipts and are stated with their context.
- **Not tested yet** (excerpt; the full, dated list is in [`AGENTS.md`](AGENTS.md), "Was noch nicht geprüft ist"):
  - the newest interface (navigation, dashboard, photo preparation in the browser) on an iPhone in Safari; it has
    been checked in headless Chromium at phone and desktop widths only;
  - screen readers such as VoiceOver;
  - local models with the current reading schema;
  - new long receipts across several real photos with the real model (only replayed readings);
  - the real rate limits of an OpenAI account with several photos at once;
  - `tailscale serve` or any other HTTPS proxy in front of the app.

## License

Haushaltsbuch is licensed under the [GNU Affero General Public License v3.0](LICENSE) (`AGPL-3.0-only`), including
the landing page in `landing/`. In short: you may use, change and share it; if you run a modified version for other
people, including as a website or service, you must offer them its source code under the same license.

The bundled fonts in `web/public/fonts/` and `landing/public/fonts/` keep their own license, the SIL Open Font License
1.1 (license files next to them).
