// Vorführdaten für die Bildschirmfotos der Landing-Page (AGENTS.md „Vorführdaten und Bildschirmfotos“).
//
//   bun scripts/demo-data.ts [ordner] [--today=JJJJ-MM-TT] [--port=3171] [--force]
//
// Legt in einem neuen Datenordner (Standard .demo-data/, in .gitignore) einen vollständigen, erfundenen Bestand an –
// nur über die echte App: Server mit AI_PROVIDER=mock und DEMO_TODAY starten, erzeugte Bon-Fotos mit gespeicherten
// Lesungen hochladen (`lesung-<key>`, `<DATA_DIR>/mock-lesungen/`), Antworten des Mocks aus
// `<DATA_DIR>/mock-einordnung.json`, dann über die API tun, was ein Nutzer tut: offene Kategorien und Gesundheit in
// „Prüfen“ beantworten (mit „merken“), „Sonstiges“ ausdrücklich merken, eine Geschenkkarte ausschließen. Am Ende bleiben
// genau drei Fragen offen. Kein Modellaufruf, nichts aus data/; SQL nur für die Upload-Zeiten (`uploadTimes`).
//
// Stichtag („heute“ der Vorführung): Standard ist der letzte 18. bis heute – Übersicht und Prognosen stehen dann
// mitten im Monat. Er steht mit den IDs für die Bildschirmfotos in `<ordner>/demo.json`.
import { Database } from 'bun:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import type { Category, QueueResponse, ReceiptSummary, ReviewResponse, StatsResponse, UploadResponse } from '../shared/types.ts'
import { addDays, buildSchedule, mockRatings, productByRaw, random, reading, renderPhoto, shotFor, type DemoReceipt, type Photo } from './demo-receipts.ts'

const root = path.resolve(import.meta.dir, '..')

/** Vor dem Start des Servers: abbrechen. */
function fail(message: string): never {
  console.error(`Fehler: ${message}`)
  process.exit(1)
}

/** Während der Server läuft: werfen (der Server wird dann beendet). */
function need(message: string): never {
  throw new Error(message)
}

// ---- Aufruf ----------------------------------------------------------------------------------------

const args = process.argv.slice(2)
const flag = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const dir = path.resolve(args.find((a) => !a.startsWith('--')) ?? path.join(root, '.demo-data'))
const port = Number(flag('port') ?? 3171)
const force = args.includes('--force')

/** Letzter 18. bis heute (Europe/Berlin). */
function defaultToday(): string {
  const now = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  if (Number(now.slice(8)) >= 18) return `${now.slice(0, 8)}18`
  const prev = new Date(Date.UTC(Number(now.slice(0, 4)), Number(now.slice(5, 7)) - 2, 18))
  return prev.toISOString().slice(0, 10)
}
const today = flag('today') ?? defaultToday()
if (!/^\d{4}-\d{2}-\d{2}$/.test(today) || new Date(`${today}T00:00:00Z`).toISOString().slice(0, 10) !== today) fail(`--today=${today} ist kein Datum`)
if (today > new Date().toISOString().slice(0, 10)) fail('Der Stichtag darf nicht in der Zukunft liegen (die App verwirft sonst die Aufnahmezeit der Fotos).')

// Nie in den echten Daten des Besitzers
for (const real of [path.join(root, 'data'), path.resolve('data')]) {
  if (dir === real || dir.startsWith(real + path.sep)) fail(`${dir} liegt in data/ – dort liegen echte Bons. Bitte einen anderen Ordner nehmen.`)
}
if (fs.existsSync(dir) && fs.readdirSync(dir).length > 0) {
  if (!fs.existsSync(path.join(dir, 'demo.json')) && !fs.existsSync(path.join(dir, 'mock-einordnung.json'))) {
    fail(`${dir} ist nicht leer und stammt nicht von diesem Skript – nichts gelöscht.`)
  }
  if (!force) fail(`${dir} gibt es schon. Mit --force wird er gelöscht und neu angelegt.`)
  fs.rmSync(dir, { recursive: true, force: true })
}
fs.mkdirSync(path.join(dir, 'mock-lesungen'), { recursive: true })

// ---- Server -------------------------------------------------------------------------------------------

const base = `http://127.0.0.1:${port}/api`

async function api<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(base + url, {
    method,
    headers: body === undefined || body instanceof FormData ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`${method} ${url}: HTTP ${res.status} ${text}`)
  return JSON.parse(text) as T
}

if (await fetch(`${base}/categories`).then(() => true, () => false)) fail(`Port ${port} ist belegt (--port=… wählen).`)

const log = fs.openSync(path.join(dir, 'demo-server.log'), 'w')
const server = Bun.spawn(['bun', '--no-env-file', 'server/index.ts'], {
  cwd: root,
  // Nur das Nötige: keine Schlüssel und kein AUTH_USERS aus der Umgebung
  env: {
    PATH: process.env.PATH ?? '',
    HOME: process.env.HOME ?? '',
    TZ: 'Europe/Berlin',
    NODE_ENV: 'development',
    HOST: '127.0.0.1',
    PORT: String(port),
    DATA_DIR: dir,
    AI_PROVIDER: 'mock',
    AI_REREAD_MODEL: 'mock-nachlesen',
    AI_LOCATE_MODEL: 'mock-lage',
    AI_PARALLEL: '3',
    DEMO_TODAY: today,
  },
  stdout: log,
  stderr: log,
})
const stop = () => {
  if (server.exitCode === null) server.kill('SIGTERM')
}
process.on('SIGINT', () => {
  stop()
  process.exit(130)
})

let meta: Awaited<ReturnType<typeof run>> | null = null
try {
  meta = await run()
} catch (err) {
  console.error(err instanceof Error ? err.message : err)
  console.error(`Server-Log: ${path.join(dir, 'demo-server.log')}`)
  process.exitCode = 1
} finally {
  stop()
  await server.exited
}
if (meta) {
  uploadTimes()
  fs.writeFileSync(path.join(dir, 'demo.json'), JSON.stringify(meta, null, 2))
  console.log(`Ordner: ${dir}`)
}

/**
 * Die einzige Änderung ohne API (der Server ist schon beendet): Upload-Zeiten. Der Server setzt `created_at` beim
 * Hochladen auf die echte Uhrzeit; hier wird jedes Foto kurz nach seiner Aufnahme hochgeladen, wie im Alltag – sonst
 * stünden alle 14 Monate in der Warteschlange unter „Heute“ (sie zeigt die Uploads der letzten 24 Stunden) und die
 * Teile des langen Bons wären „am“ echten Tag zusammengesetzt. Bons und Verbindungen folgen ihren Fotos.
 */
function uploadTimes(): void {
  const db = new Database(path.join(dir, 'haushaltsbuch.sqlite'), { strict: true })
  const photos = db.query('SELECT id, taken_at AS takenAt FROM photos').all() as Array<{ id: number; takenAt: string | null }>
  const set = db.prepare('UPDATE photos SET created_at = ? WHERE id = ?')
  db.transaction(() => {
    for (const p of photos) if (p.takenAt) set.run(berlinToUtc(p.takenAt, 4), p.id)
    db.run('UPDATE receipts SET created_at = (SELECT min(created_at) FROM photos WHERE receipt_id = receipts.id) WHERE EXISTS (SELECT 1 FROM photos WHERE receipt_id = receipts.id)')
    db.run('UPDATE part_links SET created_at = (SELECT max(created_at) FROM photos WHERE id IN (part_links.upper_photo_id, part_links.lower_photo_id))')
  })()
  db.close()
}

/** Ortszeit Europe/Berlin „YYYY-MM-DDTHH:MM:SS“ plus `minutes` als UTC im Format von SQLite. */
function berlinToUtc(local: string, minutes: number): string {
  const asUtc = Date.parse(`${local}Z`)
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(asUtc))
  const get = (t: string) => parts.find((x) => x.type === t)!.value
  const offset = Date.parse(`${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}Z`) - asUtc
  return new Date(asUtc - offset + minutes * 60_000).toISOString().slice(0, 19).replace('T', ' ')
}

// ---- Ablauf --------------------------------------------------------------------------------------------

async function run() {
  for (let i = 0; ; i++) {
    if (await fetch(`${base}/categories`).then((r) => r.ok, () => false)) break
    if (server.exitCode !== null || i > 100) throw new Error('Der Server startet nicht.')
    await Bun.sleep(100)
  }
  const categories = await api<Category[]>('GET', '/categories')
  const categoryId = (key: string) => categories.find((c) => c.key === key)?.id ?? need(`Kategorie ${key} fehlt`)

  const schedule = buildSchedule(today)
  fs.writeFileSync(path.join(dir, 'mock-einordnung.json'), JSON.stringify(mockRatings(), null, 1))
  console.log(`Stichtag ${today}: ${schedule.receipts.length} Bons vom ${schedule.start} bis ${today}, Server auf Port ${port}`)

  const rnd = random(4711)
  const days = [...new Set(schedule.receipts.map((r) => r.date))].sort()
  const lastDay = days.at(-1)!
  const duplicateOf = schedule.receipts.find((r) => r.role === 'duplicate-source')!
  let photos = 0
  const answered = { categories: 0, health: 0, excluded: 0, links: 0 }

  for (const day of days) {
    const uploads: Array<{ name: string; photo: Photo; takenAt: string }> = []
    for (const r of schedule.receipts.filter((x) => x.date === day)) {
      const parts = r.splitAt === undefined ? ([null] as const) : ([0, 1] as const)
      for (const part of parts) uploads.push(await photoOf(r, part, part === null ? r.key : `${r.key}${part === 0 ? 'a' : 'b'}`, r.takenAt, part ?? 0))
    }
    if (day === lastDay) {
      // Derselbe Getränkebon noch einmal fotografiert (anderes Foto, gleicher Inhalt): ein Duplikat zum Prüfen
      uploads.push(await photoOf(duplicateOf, null, `${duplicateOf.key}x`, `${day}T10:40:10`, 0))
    }
    photos += uploads.length
    await upload(uploads)
    await idle()
    await answerReview(day === lastDay)
    if (day === lastDay || day.slice(0, 7) !== days[days.indexOf(day) + 1]?.slice(0, 7)) console.log(`  bis ${day}: ${photos} Fotos hochgeladen`)
  }

  async function photoOf(r: DemoReceipt, part: 0 | 1 | null, key: string, takenAt: string, seconds: number) {
    const photo = await renderPhoto(r, part, shotFor(r, part, rnd))
    fs.writeFileSync(path.join(dir, 'mock-lesungen', `${key}.json`), JSON.stringify({ ...reading(r, part), positions: photo.positions }))
    return { name: `lesung-${key}.jpg`, photo, takenAt: takenAt.slice(0, 17) + String(Number(takenAt.slice(17)) + seconds * 12).padStart(2, '0') }
  }

  async function upload(list: Array<{ name: string; photo: Photo; takenAt: string }>): Promise<void> {
    const form = new FormData()
    for (const u of list) form.append('photos', new File([new Uint8Array(u.photo.original)], u.name, { type: 'image/jpeg' }))
    form.append('hints', JSON.stringify(list.map(() => 'auto')))
    form.append('sha256', JSON.stringify(list.map((u) => u.photo.sha256)))
    form.append('takenAt', JSON.stringify(list.map((u) => u.takenAt)))
    form.append('lastModified', JSON.stringify(list.map(() => null)))
    const res = await api<UploadResponse>('POST', '/uploads', form)
    if (res.skipped.length > 0) throw new Error(`Upload übersprungen: ${res.skipped.map((s) => s.name).join(', ')}`)
  }

  async function idle(): Promise<void> {
    for (let i = 0; i < 600; i++) {
      const q = await api<QueueResponse>('GET', '/queue')
      if (!q.busy) {
        const failed = q.entries.filter((e) => e.kind === 'photo' && e.photo.status === 'error')
        if (failed.length > 0) throw new Error(`Foto nicht gelesen: ${failed.map((e) => (e.kind === 'photo' ? e.photo.error : '')).join('; ')}`)
        return
      }
      await Bun.sleep(150)
    }
    throw new Error('Die Warteschlange wird nicht fertig.')
  }

  /** Was ein Nutzer in „Prüfen“ tut; am letzten Tag bleiben die zwei Fragen und das Duplikat offen. */
  async function answerReview(last: boolean): Promise<void> {
    const review = await api<ReviewResponse>('GET', '/review')
    for (const group of review.groups) {
      const product = productByRaw(group.items[0]!.rawText) ?? need(`Unbekannter Bon-Text in Prüfen: ${group.items[0]!.rawText}`)
      if (product.id === 'kraeuterstange' || product.id === 'skyrfrucht') continue
      if (product.id === 'geschenkkarte') {
        for (const item of group.items) await api('PATCH', `/items/${item.id}`, { excluded: true })
        answered.excluded += group.items.length
        continue
      }
      const openCategory = group.items.filter((i) => i.categoryId === null).map((i) => i.id)
      if (openCategory.length > 0) {
        await api('POST', '/review/assign', { itemIds: openCategory, categoryId: categoryId(product.cat), remember: true })
        answered.categories += openCategory.length
      }
      const openHealth = group.items.filter((i) => i.health === null && i.suggestedHealth !== null).map((i) => i.id)
      if (openHealth.length > 0) {
        await api('POST', '/review/assign', { itemIds: openHealth, health: product.health, remember: true })
        answered.health += openHealth.length
      }
    }
    for (const link of review.links) {
      if (!link.previous) throw new Error(`Rabattfrage ohne Artikel davor: ${link.discount.rawText}`)
      await api('PATCH', `/items/${link.discount.id}`, { link: { scope: 'item', parentId: link.previous.id } })
      answered.links++
    }
    if (review.joins.length > 0) throw new Error(`Unerwarteter Vorschlag zum Zusammensetzen (${review.joins.length})`)
    const receipts = review.receipts.filter((r) => !(last && r.reasons.includes('duplicate')))
    if (receipts.length > 0) throw new Error(`Unerwartete Bons in Prüfen: ${receipts.map((r) => `${r.merchant} ${r.date} ${r.reasons.join(',')}`).join('; ')}`)
  }

  // ---- Prüfen und festhalten ---------------------------------------------------------------------------
  const review = await api<ReviewResponse>('GET', '/review')
  const stats = await api<StatsResponse>('GET', `/stats?from=${schedule.start}&to=${today}`)
  const receipts = await api<ReceiptSummary[]>('GET', `/receipts?from=${schedule.start}&to=${today}`)
  const problems: string[] = []
  if (review.openCount !== 3) problems.push(`${review.openCount} statt 3 offene Fragen`)
  if (review.healthMissing.items > 0) problems.push(`${review.healthMissing.items} Artikel ohne Gesundheit oder Produktart`)
  const used = new Set(stats.byCategory.map((c) => c.categoryId))
  const missing = categories.filter((c) => c.area !== 'excluded' && !used.has(c.id)).map((c) => c.name)
  if (missing.length > 0) problems.push(`Kategorien ohne Ausgaben: ${missing.join(', ')}`)
  if (stats.excludedCount < 1) problems.push('nichts ausgeschlossen')
  if (stats.unclassifiedCount !== 1) problems.push(`${stats.unclassifiedCount} statt 1 Position ohne Kategorie`)
  const checks = receipts.filter((r) => r.status === 'check' && !r.reasons.includes('duplicate'))
  if (checks.length > 0) problems.push(`Bons zum Nachsehen: ${checks.map((r) => `${r.merchant} ${r.date} ${r.statusReason}`).join('; ')}`)
  if (problems.length > 0) throw new Error(`Vorführdaten stimmen nicht: ${problems.join(' · ')}`)

  const find = (role: DemoReceipt['role']) => {
    const r = schedule.receipts.find((x) => x.role === role)!
    const hit = receipts.find((x) => x.merchant === r.shop && x.date === r.date && x.printedTotalCents === r.totalCents && x.duplicateOf === null)
    return hit?.id ?? need(`Bon „${role}“ nicht gefunden`)
  }
  const meta = {
    today,
    start: schedule.start,
    receipts: receipts.length,
    photos,
    items: stats.itemCount,
    totalCents: stats.totalCents,
    answered,
    screens: { showcaseReceiptId: find('showcase'), longReceiptId: find('long') },
  }
  await writeExtras()
  const months = new Set(receipts.map((r) => r.date?.slice(0, 7))).size
  console.log(
    `Fertig: ${receipts.length} Bons (davon 1 doppelt) aus ${photos} Fotos in ${months} Monaten, ${stats.itemCount} Artikel, ${(stats.totalCents / 100).toFixed(2)} € ` +
      `· beantwortet: ${answered.categories} Kategorien, ${answered.health} Gesundheit, ${answered.excluded} ausgeschlossen, ${answered.links} Rabattfragen · offen: ${review.openCount}`,
  )
  return meta

  /**
   * Fotos für die Bildschirmfotos, die erst dort hochgeladen werden: drei Dateien „vom Handy“ zum Auswählen
   * (extra/hochladen) und fünf vorbereitete Fotos für die Warteschlange (extra/warteschlange): zwei schnell gelesen,
   * drei brauchen lange (`delayMs`).
   */
  async function writeExtras(): Promise<void> {
    const pick = schedule.receipts.filter((r) => !r.role && r.date < addDays(today, -10)).slice(-8)
    const select = path.join(dir, 'extra', 'hochladen')
    fs.mkdirSync(select, { recursive: true })
    for (const [i, r] of pick.slice(0, 3).entries()) {
      fs.writeFileSync(path.join(select, `IMG_${4817 + i * 3}.jpeg`), (await renderPhoto(r, null, shotFor(r, null, rnd))).phone)
    }
    const queue = path.join(dir, 'extra', 'warteschlange')
    fs.mkdirSync(queue, { recursive: true })
    const files: Array<{ file: string; sha256: string; takenAt: string }> = []
    for (const [i, r] of pick.slice(3).entries()) {
      const fresh: DemoReceipt = { ...r, key: `warte${i + 1}`, date: today, receiptNumber: String(9000 + i), tse: String(990_000 + i), takenAt: `${today}T12:0${i}:00` }
      const photo = await renderPhoto(fresh, null, shotFor(fresh, null, rnd))
      // Die ersten zwei sind nach 2 s gelesen, die anderen drei brauchen 90 s: Menü und Warteschlange zeigen „2 von 5“
      const delayMs = i < 2 ? 2_000 : 90_000
      fs.writeFileSync(path.join(dir, 'mock-lesungen', `${fresh.key}.json`), JSON.stringify({ ...reading(fresh, null), positions: photo.positions, delayMs }))
      const file = `lesung-${fresh.key}.jpg`
      fs.writeFileSync(path.join(queue, file), photo.original)
      files.push({ file, sha256: photo.sha256, takenAt: fresh.takenAt })
    }
    fs.writeFileSync(path.join(queue, 'fotos.json'), JSON.stringify(files, null, 2))
  }
}
