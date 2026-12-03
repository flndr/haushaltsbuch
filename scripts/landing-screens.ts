// Bildschirmfotos der Landing-Page aus den Vorführdaten (AGENTS.md „Vorführdaten und Bildschirmfotos“).
//
//   bun scripts/landing-screens.ts [ordner] [--only=name,name] [--no-build] [--port=3172] [--cdp-port=9242]
//
// Baut die App, startet den Server im Betrieb (Mock, DEMO_TODAY aus `<ordner>/demo.json`) auf einer Kopie des
// Ordners (Standard .demo-data/, erzeugt mit scripts/demo-data.ts), steuert headless Chromium über das
// DevTools-Protokoll (scripts/cdp.ts) und schreibt WebP nach landing/public/screens/. Handy: 390 × 844 px, Desktop:
// 1440 × 900 px, je doppelte Pixeldichte. Bricht mit Exit 1 ab, wenn eine Seite einen Fehlerkasten zeigt oder die
// Konsole Fehler meldet. Jede Aufnahme ist unten ein kleiner Schritt (Adresse, Darstellung, Klicks, Warten).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import type { Category, ReviewResponse } from '../shared/types.ts'
import { Browser, type Page } from './cdp.ts'

const root = path.resolve(import.meta.dir, '..')
const args = process.argv.slice(2)
const flag = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const demoDir = path.resolve(args.find((a) => !a.startsWith('--')) ?? path.join(root, '.demo-data'))
const only = flag('only')?.split(',').map((s) => s.trim())
const port = Number(flag('port') ?? 3172)
const cdpPort = Number(flag('cdp-port') ?? 9242)
const outDir = path.join(root, 'landing', 'public', 'screens')
const CHROMIUM = process.env.CHROMIUM ?? '/usr/bin/chromium'

function fail(message: string): never {
  console.error(`Fehler: ${message}`)
  process.exit(1)
}

const metaFile = path.join(demoDir, 'demo.json')
if (!fs.existsSync(metaFile)) fail(`${metaFile} fehlt – zuerst bun scripts/demo-data.ts`)
const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8')) as { today: string; start: string; screens: { showcaseReceiptId: number; longReceiptId: number } }

// ---- Zeitraum und Größen ---------------------------------------------------------------------------------

const monthFrom = `${meta.today.slice(0, 7)}-01`
const monthTo = new Date(Date.UTC(Number(meta.today.slice(0, 4)), Number(meta.today.slice(5, 7)), 0)).toISOString().slice(0, 10)
const month = `von=${monthFrom}&bis=${monthTo}`

/** Erster eines Monats `n` Monate später (früher) */
function shiftMonths(first: string, n: number): string {
  return new Date(Date.UTC(Number(first.slice(0, 4)), Number(first.slice(5, 7)) - 1 + n, 1)).toISOString().slice(0, 10)
}
/** Stichtag 14 Uhr Berliner Zeit (Winter; im Sommer 15 Uhr) als Uhr der Seite – nach den Uploads des Tages */
const pageNow = Date.parse(`${meta.today}T13:00:00Z`)

const DEVICES = {
  phone: { width: 390, height: 844, scale: 2, mobile: true, maxKb: 250 },
  desktop: { width: 1440, height: 900, scale: 2, mobile: false, maxKb: 600 },
} as const

interface Ctx {
  page: Page
  base: string
  categories: Category[]
  /** Bon, der in „Prüfen“ als Duplikat offen ist */
  duplicateId: number
}

interface Screen {
  name: string
  device: keyof typeof DEVICES
  dark?: boolean
  /** Adresse ohne Server */
  url: string | ((ctx: Omit<Ctx, 'page'>) => string)
  /** läuft vor jedem Skript der Seite (sessionStorage, localStorage) */
  init?: (ctx: Omit<Ctx, 'page'>) => string
  /** fertig geladen, wenn dieser Ausdruck im Browser wahr ist */
  ready: string
  /** Klicks und Warten nach dem Laden */
  steps?: (ctx: Ctx) => Promise<void>
}

// Zeiträume wie die Schnellwahlen im Panel „Zeitraum“ (shared/period.ts): Dieses Jahr, Letzte 12 Monate (die zwölf
// ganzen Monate vor dem laufenden)
const year = `von=${meta.today.slice(0, 4)}-01-01&bis=${meta.today.slice(0, 4)}-12-31`
const last12 = `von=${shiftMonths(monthFrom, -12)}&bis=${new Date(Date.parse(`${monthFrom}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)}`

const all = `von=${meta.start.slice(0, 8)}01&bis=${monthTo}`

const DASHBOARD_READY = `document.querySelector('.ov-hero .hero-big .amount') && document.querySelector('.ov-mc-box') && document.querySelector('.ov-cats .tiles')`
const BON_READY = `document.querySelector('.bn-hero .hero-big') && document.querySelector('.bn-shots img')`

// ---- Die Aufnahmen ----------------------------------------------------------------------------------------

const SCREENS: Screen[] = [
  {
    // Dieses Jahr: Monatsverlauf mit Schnitt, Hochrechnung des laufenden Monats und die Karte „November läuft“
    name: 'phone-uebersicht',
    device: 'phone',
    url: `/auswertung?${year}`,
    ready: DASHBOARD_READY,
  },
  {
    name: 'phone-uebersicht-dunkel',
    device: 'phone',
    dark: true,
    url: `/auswertung?${year}`,
    ready: DASHBOARD_READY,
  },
  {
    name: 'phone-zeitraum',
    device: 'phone',
    url: `/auswertung?${last12}`,
    ready: DASHBOARD_READY,
    steps: async ({ page }) => {
      // Im Kopf öffnet der Name des Zeitraums das Panel; „Letzte 12 Monate“ ist gewählt
      await page.click('header button.hd-pick', true)
      await page.waitFor(`document.querySelector('dialog.pn-span[open] .sp-q[aria-pressed="true"]') && document.querySelector('dialog.pn-span[open] .sp-grid')`, 'Zeitraum-Panel')
    },
  },
  {
    name: 'phone-hochladen',
    device: 'phone',
    url: '/',
    ready: `document.querySelector('input[type=file][multiple]')`,
    steps: async ({ page }) => {
      const dir = path.join(demoDir, 'extra', 'hochladen')
      const files = fs.readdirSync(dir).filter((f) => f.endsWith('.jpeg')).sort().map((f) => path.join(dir, f))
      await page.setFiles('input[type=file][multiple]', files)
      await page.waitFor(`[...document.querySelectorAll('.up-tile img')].filter((i) => i.complete && i.naturalWidth > 0).length === ${files.length}`, 'drei Kacheln')
    },
  },
  {
    name: 'phone-bon',
    device: 'phone',
    url: `/bons/${meta.screens.showcaseReceiptId}`,
    ready: `document.querySelector('.bn-hero .hero-big') && document.querySelector('.bn-list')`,
  },
  {
    name: 'phone-foto',
    device: 'phone',
    url: `/bons/${meta.screens.showcaseReceiptId}`,
    ready: `document.querySelector('.bn-hero .hero-big') && document.querySelector('button.bn-thumbs')`,
    steps: async ({ page }) => {
      // Der Fotobetrachter markiert keine Zeile – das tut nur der Ausschnitt in „Prüfen“.
      await page.click('button.bn-thumbs', true)
      await page.waitFor(`document.querySelector('dialog.pv[open] img.pv-img')?.complete && !document.querySelector('.pv-msg')`, 'Fotobetrachter')
    },
  },
  {
    name: 'phone-pruefen',
    device: 'phone',
    url: '/pruefen',
    // Das Duplikat stünde vorn; „Später“ schiebt es nach hinten, vorn steht die Frage mit markierter Zeile.
    init: ({ duplicateId }) => `sessionStorage.setItem('hb-pruefen-spaeter', JSON.stringify(['dup:${duplicateId}']))`,
    ready: `document.querySelector('.rv-hero .rv-crop-mark polygon')`,
  },
  {
    name: 'phone-positionen',
    device: 'phone',
    // Suche „milch“ mit Kategorie-Filter, die letzten drei Monate
    url: ({ categories }) => `/positionen?von=${shiftMonths(monthFrom, -2)}&bis=${monthTo}&kat=${categories.find((c) => c.key === 'milch-eier')!.id}&suche=milch`,
    ready: `document.querySelector('.pos-hero .hero-big .amount') && document.querySelector('.pos-results a.row')`,
  },
  {
    name: 'phone-gesundheit',
    device: 'phone',
    url: `/gesundheit?${month}`,
    ready: `document.querySelector('.ov-hero .hero-big') && document.querySelector('.ht-card')`,
  },
  {
    name: 'phone-prognosen',
    device: 'phone',
    url: '/prognosen',
    ready: `document.querySelector('.ov-hero .hero-big') && document.querySelector('.fc-chart svg')`,
  },
  {
    // „Alles“ am Desktop (das Handy zeigt „Dieses Jahr“): ein anderer Zeitraum, dasselbe Dashboard
    name: 'desktop-uebersicht',
    device: 'desktop',
    url: `/auswertung?${all}`,
    ready: DASHBOARD_READY,
  },
  {
    name: 'desktop-positionen',
    device: 'desktop',
    url: `/positionen?${month}`,
    // Seitenleiste eingeklappt (gemerkte Wahl, wie nach einem Klick auf „Seitenleiste einklappen“)
    init: () => `localStorage.setItem('hb-sidebar', 'closed')`,
    ready: `document.querySelector('nav.sb.sb-closed') && document.querySelector('.pos-hero .hero-big .amount') && document.querySelector('table.pos-table tbody tr.pos-row')`,
  },
  {
    name: 'desktop-prognosen',
    device: 'desktop',
    url: '/prognosen',
    ready: `document.querySelector('.ov-hero .hero-big') && document.querySelector('.fc-chart svg')`,
  },
  // Band „Design“ der Landing-Page: Jeder Bildschirm dort gibt es hell und dunkel, als Paar mit gleichem Zustand (nur
  // die Darstellung unterscheidet sich); der Regler im Band wechselt alle zugleich.
  {
    name: 'desktop-bon',
    device: 'desktop',
    url: `/bons/${meta.screens.longReceiptId}`,
    ready: BON_READY,
  },
  {
    name: 'desktop-bon-dunkel',
    device: 'desktop',
    dark: true,
    url: `/bons/${meta.screens.longReceiptId}`,
    ready: BON_READY,
  },
  // Zuletzt, während Fotos gelesen werden: lädt fünf Fotos hoch (die Kopie ändert sich danach)
  {
    name: 'phone-menue',
    device: 'phone',
    url: `/auswertung?${year}`,
    ready: DASHBOARD_READY,
    steps: openMenuWithQueue,
  },
  {
    name: 'phone-menue-dunkel',
    device: 'phone',
    dark: true,
    url: `/auswertung?${year}`,
    ready: DASHBOARD_READY,
    steps: openMenuWithQueue,
  },
  {
    name: 'phone-warteschlange',
    device: 'phone',
    url: '/queue',
    ready: `document.querySelector('.q-hero')`,
    steps: async ({ page, base }) => {
      await uploadQueuePhotos(base)
      await page.waitFor(
        `[...document.querySelectorAll('.q-photo')].filter((r) => /Wird gelesen/.test(r.textContent)).length === 3 && /2 von 5/.test(document.querySelector('.q-hero').textContent)`,
        'zwei gelesen, drei beim Lesen',
      )
    },
  },
]

/** Menü öffnen, während die Warteschlange liest: Prüfen mit „3 offen“, Warteschlange mit Bogen „2 von 5“ (der Bogen
 *  steht still, die Seite läuft mit reduzierter Bewegung). Die drei langsamen Fotos brauchen 90 s, beide Aufnahmen
 *  des Menüs zeigen also denselben Stand. */
async function openMenuWithQueue({ page, base }: Ctx): Promise<void> {
  await uploadQueuePhotos(base)
  await page.click('header button.hd-menu', true)
  await page.waitFor(
    `/2 von 5/.test(document.querySelector('dialog.pn-menu[open] .pn-run')?.textContent ?? '') && /3 offen/.test(document.querySelector('dialog.pn-menu[open]').textContent)`,
    'Menü mit Warteschlange „2 von 5“',
  )
}

let queueUpload: Promise<void> | null = null

/**
 * Fünf vorbereitete Fotos aus `extra/warteschlange` hochladen, einmal je Lauf: zwei sind nach 2 s gelesen, drei
 * brauchen 90 s (`delayMs`, scripts/demo-data.ts). Wartet, bis die zwei fertig sind.
 */
function uploadQueuePhotos(base: string): Promise<void> {
  queueUpload ??= (async () => {
    const dir = path.join(demoDir, 'extra', 'warteschlange')
    const list = JSON.parse(fs.readFileSync(path.join(dir, 'fotos.json'), 'utf8')) as Array<{ file: string; sha256: string; takenAt: string }>
    const form = new FormData()
    for (const p of list) form.append('photos', new File([new Uint8Array(fs.readFileSync(path.join(dir, p.file)))], p.file, { type: 'image/jpeg' }))
    form.append('hints', JSON.stringify(list.map(() => 'auto')))
    form.append('sha256', JSON.stringify(list.map((p) => p.sha256)))
    form.append('takenAt', JSON.stringify(list.map((p) => p.takenAt)))
    const res = await fetch(`${base}/api/uploads`, { method: 'POST', body: form })
    if (!res.ok) throw new Error(`Upload für die Warteschlange: HTTP ${res.status} ${await res.text()}`)
    for (let i = 0; i < 100; i++) {
      const q = (await (await fetch(`${base}/api/queue`)).json()) as { photosDone: number }
      if (q.photosDone >= 2) return
      await Bun.sleep(200)
    }
    throw new Error('Die zwei schnellen Fotos der Warteschlange werden nicht fertig')
  })()
  return queueUpload
}

// ---- Ablauf ------------------------------------------------------------------------------------------------

const screens = SCREENS.filter((s) => !only || only.includes(s.name))
if (only) for (const name of only) if (!SCREENS.some((s) => s.name === name)) fail(`Unbekannte Aufnahme: ${name}`)

if (!args.includes('--no-build')) {
  console.log('Baue die App …')
  const build = Bun.spawnSync(['bun', 'run', 'build'], { cwd: root, stdout: 'inherit', stderr: 'inherit' })
  if (build.exitCode !== 0) fail('bun run build ist gescheitert')
}

for (const p of [port, cdpPort]) {
  if (await fetch(`http://127.0.0.1:${p}/`).then(() => true, () => false)) fail(`Port ${p} ist belegt`)
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-landing-'))
const dataDir = path.join(work, 'daten')
fs.cpSync(demoDir, dataDir, { recursive: true })
const log = fs.openSync(path.join(work, 'server.log'), 'w')
const server = Bun.spawn(['bun', '--no-env-file', 'server/index.ts'], {
  cwd: root,
  env: {
    PATH: process.env.PATH ?? '',
    HOME: process.env.HOME ?? '',
    TZ: 'Europe/Berlin',
    NODE_ENV: 'production',
    HOST: '127.0.0.1',
    PORT: String(port),
    DATA_DIR: dataDir,
    AI_PROVIDER: 'mock',
    AI_REREAD_MODEL: 'mock-nachlesen',
    AI_LOCATE_MODEL: 'mock-lage',
    AI_PARALLEL: '3',
    DEMO_TODAY: meta.today,
  },
  stdout: log,
  stderr: log,
})
const chromium = Bun.spawn(
  [
    CHROMIUM,
    '--headless=new',
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${path.join(work, 'chromium')}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    '--hide-scrollbars',
    '--force-color-profile=srgb',
    '--lang=de-DE',
    'about:blank',
  ],
  { stdout: 'ignore', stderr: 'ignore' },
)

let browser: Browser | null = null
const failures: string[] = []
try {
  const base = `http://127.0.0.1:${port}`
  await waitUntil(() => fetch(`${base}/api/categories`).then((r) => r.ok, () => false), 'Server')
  await waitUntil(() => fetch(`http://127.0.0.1:${cdpPort}/json/version`).then((r) => r.ok, () => false), 'Chromium')
  browser = await Browser.connect(cdpPort)
  const categories = (await (await fetch(`${base}/api/categories`)).json()) as Category[]
  const review = (await (await fetch(`${base}/api/review`)).json()) as ReviewResponse
  const duplicateId = review.receipts.find((r) => r.reasons.includes('duplicate'))?.id ?? 0
  fs.mkdirSync(outDir, { recursive: true })
  console.log(`Stichtag ${meta.today}, ${screens.length} Aufnahmen nach ${path.relative(root, outDir)}/`)

  for (const screen of screens) {
    const device = DEVICES[screen.device]
    const page = await browser.page({ ...device, dark: !!screen.dark, now: pageNow, init: screen.init?.({ base, categories, duplicateId }) })
    try {
      await page.goto(base + (typeof screen.url === 'string' ? screen.url : screen.url({ base, categories, duplicateId })))
      await page.waitFor(screen.ready, `${screen.name}: Seite geladen`)
      await screen.steps?.({ page, base, categories, duplicateId })
      await page.settle()
      const problem = await page.eval<string | null>(`(() => {
        const alert = document.querySelector('.alert[role=alert], form.login-form, .up-tile-err')
        if (alert) return 'Fehlerkasten: ' + alert.textContent.trim().slice(0, 160)
        const h1 = document.querySelector('h1')
        if (h1 && /Nicht gefunden/.test(h1.textContent)) return 'Seite nicht gefunden'
        const pv = document.querySelector('.pv-msg')
        if (pv && /nicht geladen/.test(pv.textContent)) return 'Foto nicht geladen'
        return null
      })()`)
      const errors = page.takeErrors()
      if (problem || errors.length > 0) throw new Error([problem, ...errors].filter(Boolean).join(' · '))
      const png = await page.screenshot()
      const { kb, quality, width, height } = await writeWebp(png, path.join(outDir, `${screen.name}.webp`), device.maxKb)
      console.log(`  ${screen.name.padEnd(24)} ${width} × ${height}  ${String(kb).padStart(4)} KB  (WebP ${quality})`)
    } catch (err) {
      failures.push(screen.name)
      console.error(`  ${screen.name.padEnd(24)} FEHLER: ${err instanceof Error ? err.message : err}`)
    } finally {
      await page.close()
    }
  }
} catch (err) {
  failures.push('Ablauf')
  console.error(err instanceof Error ? err.message : err)
} finally {
  browser?.close()
  chromium.kill('SIGTERM')
  server.kill('SIGTERM')
  await Promise.all([chromium.exited, server.exited])
  if (failures.length > 0) console.error(`Server-Log: ${path.join(work, 'server.log')} (bleibt liegen)`)
  else fs.rmSync(work, { recursive: true, force: true })
}
if (failures.length > 0) {
  console.error(`Fehlgeschlagen: ${failures.join(', ')}`)
  process.exit(1)
}

async function waitUntil(check: () => Promise<boolean>, what: string): Promise<void> {
  for (let i = 0; i < 150; i++) {
    if (await check()) return
    if (server.exitCode !== null) throw new Error('Der Server ist beendet – siehe Log')
    await Bun.sleep(100)
  }
  throw new Error(`${what} startet nicht`)
}

/** WebP mit der höchsten Qualität, die unter der Größengrenze bleibt (sonst die kleinste versuchte). */
async function writeWebp(png: Buffer, file: string, maxKb: number) {
  const { width = 0, height = 0 } = await sharp(png).metadata()
  let out: Buffer | null = null
  let quality = 0
  for (quality of [90, 86, 82, 78, 74, 70, 66, 62]) {
    out = await sharp(png).webp({ quality, effort: 6 }).toBuffer()
    if (out.length <= maxKb * 1024) break
  }
  fs.writeFileSync(file, out!)
  return { kb: Math.round(out!.length / 1024), quality, width, height }
}
