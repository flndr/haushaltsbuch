// Ablauf der Warteschlange mit dem Mock, gegen eine eigene Datenbank in einem temporären Ordner.
// Die Umgebung muss vor dem ersten Import von config.ts stehen, deshalb dynamische Importe.
import { afterAll, describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import type {
  ApiCostSummary,
  Category,
  HealthFillStatus,
  HealthResponse,
  Item,
  ItemsResponse,
  MergeCandidate,
  MergePreview,
  PartLink,
  QueueResponse,
  ReceiptApiCost,
  ReceiptDetail,
  ReceiptSummary,
  ReviewResponse,
  StatsResponse,
  UploadResponse,
} from '../shared/types.ts'
import { decisionsReply, responsesReply, startFakeOpenAI, type FakeOpenAI, type FakeReply, type FakeRequest } from './fake-openai.ts'
import type { Extraction } from './ai.ts'
import { normalizePhoto, previewPhoto } from './image.ts'
import { addDays, dayInZone } from './logic.ts'

// Mock und eigener Datenordner kommen aus server/test-env.ts (bunfig.toml lädt es vor allen Tests): Lädt
// eine andere Testdatei config.ts zuerst, gälte sonst deren Umgebung.
if (process.env.AI_PROVIDER !== 'mock' || !process.env.DATA_DIR?.startsWith(os.tmpdir())) {
  throw new Error('worker.test.ts braucht die Testumgebung aus server/test-env.ts (bun test mit bunfig.toml)')
}

const { db, originalDir, previewDir, requeueInterrupted, uploadDir } = await import('./db.ts')
const { config } = await import('./config.ts')
const { api, healthFill } = await import('./api.ts')
const { wakeWorker, workerActive, workerIdle } = await import('./worker.ts')
const store = await import('./store.ts')
const dataDir = config.dataDir

afterAll(() => {
  db.close()
})

async function getJson<T>(url: string): Promise<T> {
  const res = await api.request(url)
  expect(res.status).toBe(200)
  return (await res.json()) as T
}

async function send<T>(method: 'POST' | 'PATCH', url: string, body: unknown, status = 200): Promise<T> {
  const res = await api.request(url, { method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })
  expect(res.status).toBe(status)
  // Fehlertexte setzt erst index.ts als JSON; hier zählt nur der Status.
  return (res.ok ? await res.json() : null) as T
}

const categoryId = async (key: string) => (await getJson<Category[]>('/categories')).find((c) => c.key === key)!.id

function addPhoto(originalName: string, status: 'queued' | 'classifying', batch = crypto.randomUUID(), seq = 0, prev: number | null = null): number {
  const file = `${crypto.randomUUID()}.jpg`
  fs.writeFileSync(path.join(uploadDir, file), 'kein echtes Bild, der Mock liest es nicht')
  const result = db
    .prepare('INSERT INTO photos (batch_id, seq, file, original_name, status, prev_photo_id) VALUES (?, ?, ?, ?, ?, ?)')
    .run(batch, seq, file, originalName, status, prev)
  return Number(result.lastInsertRowid)
}

async function runPhotos(...names: string[]): Promise<number[]> {
  const batch = crypto.randomUUID()
  const ids: number[] = []
  names.forEach((n, seq) => ids.push(addPhoto(n, 'queued', batch, seq, ids.at(-1) ?? null)))
  wakeWorker()
  await workerIdle()
  return ids
}

const receiptOf = (photoId: number) =>
  (db.prepare('SELECT receipt_id FROM photos WHERE id = ?').get(photoId) as { receipt_id: number }).receipt_id

/** „Heute“ wie der Server (Mock-Bons tragen dieses Datum). */
const today = () => dayInZone(new Date(), 'Europe/Berlin')

const photoStatus = (id: number) => (db.prepare('SELECT status FROM photos WHERE id = ?').get(id) as { status: string }).status

/** Adresse eines Bildes wie vom Server: mit dem Dateinamen als `v` (`photoUrl` in store.ts). */
const urlOf = (id: number, kind: 'image' | 'preview' = 'image') =>
  `/api/photos/${id}/${kind}?v=${(db.prepare('SELECT file FROM photos WHERE id = ?').get(id) as { file: string }).file.replace(/\.jpg$/, '')}`

describe('Worker', () => {
  it('liest, ordnet zu und klassifiziert ein Foto', async () => {
    const photoId = addPhoto('bon.jpg', 'queued')
    wakeWorker()
    await workerIdle()
    expect(photoStatus(photoId)).toBe('done')
    const items = db
      .prepare('SELECT raw_text, category_id, suggested_category_id FROM items WHERE photo_id = ? ORDER BY line_no')
      .all(photoId) as Array<{ raw_text: string; category_id: number | null; suggested_category_id: number | null }>
    expect(items.length).toBe(4)
    expect(items.filter((i) => i.category_id !== null).length).toBe(3)
    const queue = await getJson<QueueResponse>('/queue')
    expect(queue.busy).toBe(false)
  })

  it('ordnet nach einem Neustart die offenen Positionen eines Fotos in "classifying" ein', async () => {
    // Zustand nach einem Absturz mitten im Einordnen: Positionen angelegt, keine Kategorie.
    const photoId = addPhoto('neustart.jpg', 'classifying')
    const receiptId = store.createReceipt()
    const line = { kind: 'item' as const, nameSource: 'expanded' as const, quantity: null, textStatus: 'ok' as const, priceStatus: 'ok' as const, belongsTo: null, appliesToReceipt: false, note: null }
    store.attachPhoto(photoId, receiptId, {
      isReceipt: true,
      hasHeader: true,
      hasTotal: true,
      merchant: 'Testmarkt',
      merchantType: 'supermarket',
      dateText: '15.01.2026',
      date: '2026-01-15',
      dateStatus: 'ok',
      time: '10:00',
      receiptNumber: null,
      tseTransactionNumber: null,
      currency: 'EUR',
      total: 4.08,
      lines: [
        { ...line, rawText: 'BIO BANANEN', name: 'Bio-Bananen', price: 1.79 },
        { ...line, rawText: 'VOLLKORNBROT', name: 'Vollkornbrot', price: 2.29 },
      ],
    })

    const before = await getJson<QueueResponse>('/queue')
    expect(before.busy).toBe(true)
    const entry = before.entries.find((e) => e.kind === 'receipt' && e.receipt.id === receiptId)
    expect(entry).toMatchObject({ kind: 'receipt', classifying: true })
    const review = await getJson<ReviewResponse>('/review')
    expect(review.groups.some((g) => g.items.some((i) => i.receiptId === receiptId))).toBe(false)

    wakeWorker()
    await workerIdle()

    expect(photoStatus(photoId)).toBe('done')
    const open = db.prepare('SELECT count(*) AS n FROM items WHERE photo_id = ? AND category_id IS NULL').get(photoId)
    expect(open).toEqual({ n: 0 })
    const after = await getJson<QueueResponse>('/queue')
    expect(after.busy).toBe(false)
    expect(after.entries.find((e) => e.kind === 'receipt' && e.receipt.id === receiptId)).toMatchObject({ classifying: false })
  })

  it('legt ein Foto ohne Bon in den Fehlerzustand', async () => {
    const photoId = addPhoto('unscharf.jpg', 'queued')
    wakeWorker()
    await workerIdle()
    expect(photoStatus(photoId)).toBe('error')
  })
})

describe('Nachlesen', () => {
  it('liest bei abweichender Summe nach und übernimmt die stimmige zweite Lesung', async () => {
    const [photoId] = await runPhotos('nachlesen.jpg')
    const detail = await getJson<ReceiptDetail>(`/receipts/${receiptOf(photoId!)}`)
    expect(detail.status).toBe('ok')
    expect(detail.photos[0]!.reading).toMatchObject({
      model: 'mock-nachlesen',
      rereadModel: 'mock-nachlesen',
      rereadReasons: ['sum_mismatch', 'price_uncertain'],
      winner: 'reread',
      rereadError: null,
      catchUp: null,
    })
    const gouda = detail.items.find((i) => i.rawText === 'GOUDA JUNG')!
    expect(detail.photos[0]!.reading.differences).toEqual([
      { kind: 'price', itemId: gouda.id, rawText: 'GOUDA JUNG', cents: 299, otherCents: 269 },
    ])
  })

  it('liest nicht nach, wenn die Summe erst auf dem nächsten Foto des Uploads steht', async () => {
    const [first, second] = await runPhotos('teil1.jpg', 'teil2.jpg')
    expect(receiptOf(first!)).toBe(receiptOf(second!))
    const detail = await getJson<ReceiptDetail>(`/receipts/${receiptOf(first!)}`)
    expect(detail.status).toBe('ok')
    expect(detail.photos.map((p) => p.reading.rereadModel)).toEqual([null, null])
    expect(detail.photos.map((p) => p.reading.model)).toEqual(['mock', 'mock'])
  })

  it('liest nach, wenn am Ende des Uploads die Summe fehlt', async () => {
    const [photoId] = await runPhotos('teil1.jpg')
    const detail = await getJson<ReceiptDetail>(`/receipts/${receiptOf(photoId!)}`)
    expect(detail.photos[0]!.reading.rereadReasons).toEqual(['total_missing'])
  })
})

describe('Schema v3', () => {
  it('speichert Zeilenart, Bezug und Herkunft des Namens', async () => {
    const [photoId] = await runPhotos('rabatt.jpg')
    const rows = db
      .prepare('SELECT line_no, kind, ref_line_no, applies_to_receipt FROM items WHERE photo_id = ? ORDER BY line_no')
      .all(photoId!) as Array<{ line_no: number; kind: string; ref_line_no: number | null; applies_to_receipt: number }>
    expect(rows.map((r) => [r.kind, r.ref_line_no, r.applies_to_receipt])).toEqual([
      ['item', null, 0],
      ['discount', 0, 0],
      ['item', null, 0],
      ['deposit', 2, 0],
      ['discount', 2, 0],
      ['item', null, 0],
      ['deposit_return', null, 0],
      ['discount', null, 1],
    ])
    const detail = await getJson<ReceiptDetail>(`/receipts/${receiptOf(photoId!)}`)
    expect(detail.status).toBe('ok')
    expect(detail).toMatchObject({ merchantType: 'supermarket', currency: 'EUR', receiptNumber: expect.stringMatching(/^\d+$/), dateStatus: 'ok' })
  })

  it('speichert das Datum wie gedruckt', async () => {
    const [photoId] = await runPhotos('datum6.jpg')
    const detail = await getJson<ReceiptDetail>(`/receipts/${receiptOf(photoId!)}`)
    expect(detail.dateText).toMatch(/^6\.\d{2}\.\d{4}$/)
    expect(detail.date).toMatch(/-06$/)
  })

  it('ordnet einen nur vermuteten Namen nicht automatisch zu', async () => {
    const [photoId] = await runPhotos('bon.jpg')
    const guess = db.prepare("SELECT name_source, category_id FROM items WHERE photo_id = ? AND raw_text = 'KNOBL.BAG 2ST'").get(photoId!)
    expect(guess).toEqual({ name_source: 'guess', category_id: null })
  })
})

describe('Zeilenarten', () => {
  it('verknüpft Rabatt, Pfand und Coupon und ordnet nur Artikel ein', async () => {
    const [photoId] = await runPhotos('rabatt.jpg')
    const detail = await getJson<ReceiptDetail>(`/receipts/${receiptOf(photoId!)}`)
    expect(detail.status).toBe('ok')
    const byText = new Map(detail.items.map((i) => [i.rawText, i]))
    const id = (raw: string) => byText.get(raw)!.id
    expect(detail.items.map((i) => [i.rawText, i.kind, i.parentId, i.linkScope, i.categoryId === null])).toEqual([
      ['HAEHNCHENBRUST 1KG', 'item', null, null, false],
      ['Rabatt 20%', 'discount', id('HAEHNCHENBRUST 1KG'), 'item', true],
      ['MINERALW. 6X1,5L', 'item', null, null, false],
      ['EW-Pfand', 'deposit', id('MINERALW. 6X1,5L'), 'item', true],
      ['Preisvorteil', 'discount', id('MINERALW. 6X1,5L'), 'item', true],
      ['BIO-JOGHURT NATUR', 'item', null, null, false],
      ['Leergut', 'deposit_return', null, null, true],
      ['Coupon Einkauf', 'discount', null, 'receipt', true],
    ])
    expect(detail.itemCount).toBe(3)
    expect(detail.unclassifiedCount).toBe(0)
    expect(byText.get('HAEHNCHENBRUST 1KG')!.categorySource).toBe('model')
  })

  it('wertet Rabatte beim Artikel aus, Pfand als eigenen Saldo, den Coupon anteilig', async () => {
    const day = today()
    const before = await getJson<StatsResponse>(`/stats?from=${day}&to=${day}`)
    await runPhotos('rabatt.jpg')
    const after = await getJson<StatsResponse>(`/stats?from=${day}&to=${day}`)
    // 9,98 − 2,00 + 2,94 − 0,44 + 0,99 − 0,50 Coupon; Pfand 1,50 und Leergut 0,75 zählen nicht
    expect(after.totalCents - before.totalCents).toBe(1097)
    expect(after.depositPaidCents - before.depositPaidCents).toBe(150)
    expect(after.depositReturnedCents - before.depositReturnedCents).toBe(75)
    expect(after.savedCents - before.savedCents).toBe(294)
    const meat = await categoryId('fleisch-fisch')
    const amount = (s: StatsResponse) => s.byCategory.find((c) => c.categoryId === meat)?.cents ?? 0
    // 9,98 − 2,00, dazu der Anteil am Coupon: −0,35 von −0,50 (nach Anteil 7,98 von 11,47 €, größte Reste)
    expect(amount(after) - amount(before)).toBe(998 - 200 - 35)
    const product = after.topProducts.find((p) => p.key === 'HAEHNCHENBRUST 1KG')!
    expect(product.savedCents).toBe(product.count * 235)
  })

  it('fragt bei unklarem Bezug in der Prüfliste nach und übernimmt die Antwort', async () => {
    const [photoId] = await runPhotos('rabattfrage.jpg')
    const receiptId = receiptOf(photoId!)
    const review = await getJson<ReviewResponse>('/review')
    const question = review.links.find((l) => l.discount.receiptId === receiptId)!
    expect(question.previous!.rawText).toBe('VOLLKORNBROT')
    expect(question.next!.rawText).toBe('MINERALW. 6X1,5')
    expect(question.suggestion).toBeNull()
    expect(question.discount.before!.rawText).toBe('VOLLKORNBROT')

    await send('PATCH', `/items/${question.discount.id}`, { link: { scope: 'item', parentId: question.next!.id } })
    const detail = await getJson<ReceiptDetail>(`/receipts/${receiptId}`)
    const discount = detail.items.find((i) => i.kind === 'discount')!
    expect([discount.parentId, discount.linkScope, discount.linkSource]).toEqual([question.next!.id, 'item', 'user'])
    const again = await getJson<ReviewResponse>('/review')
    expect(again.links.some((l) => l.discount.id === discount.id)).toBe(false)
  })

  it('lehnt eine Kategorie für Rabatte ab', async () => {
    const discount = db.prepare("SELECT id FROM items WHERE kind = 'discount' LIMIT 1").get() as { id: number }
    await send('PATCH', `/items/${discount.id}`, { categoryId: await categoryId('backwaren') }, 400)
  })
})

describe('Einordnen und Prüfliste', () => {
  it('vergibt „Sonstiges“ nie automatisch, schlägt es aber vor', async () => {
    const [photoId] = await runPhotos('rabattfrage.jpg')
    const bag = db.prepare("SELECT category_id, suggested_category_id FROM items WHERE photo_id = ? AND raw_text = 'TRAGETASCHE'").get(photoId!)
    expect(bag).toEqual({ category_id: null, suggested_category_id: await categoryId('sonstiges') })
  })

  it('fasst gleiche Bon-Texte zusammen und zeigt Händlerart und Nachbarzeilen', async () => {
    await runPhotos('bon.jpg')
    const review = await getJson<ReviewResponse>('/review')
    const group = review.groups.find((g) => g.items[0]!.rawText === 'KNOBL.BAG 2ST')!
    expect(group.items.length).toBeGreaterThanOrEqual(2)
    expect(group.items[0]).toMatchObject({ merchantType: 'supermarket', before: { rawText: 'BIO BANANEN' }, after: { rawText: 'GOUDA JUNG' } })
    expect(review.openCount).toBe(review.groups.reduce((n, g) => n + g.items.length, 0) + review.links.length + review.receipts.length)
  })

  it('liefert Foto und Zeilennummer für den Ausschnitt, nicht bei von Hand angelegten Positionen', async () => {
    const [photoId] = await runPhotos('bon.jpg')
    const receiptId = receiptOf(photoId!)
    const photo = { id: photoId, url: urlOf(photoId!), lineCount: 4, hasHeader: true, hasTotal: true }
    const own = (r: ReviewResponse) => r.groups.flatMap((g) => g.items).filter((i) => i.receiptId === receiptId)
    // Standard-Mock: Zeile 1 „KNOBL.BAG 2ST“ hat einen vermuteten Namen und bleibt offen.
    expect(own(await getJson<ReviewResponse>('/review')).find((i) => i.rawText === 'KNOBL.BAG 2ST')).toMatchObject({ lineNo: 1, photo })

    const added = await send<Item>('POST', `/receipts/${receiptId}/items`, { name: 'NACHGETRAGEN', priceCents: 100 })
    const handmade = own(await getJson<ReviewResponse>('/review')).find((i) => i.id === added.id)!
    expect(added.photoId).toBe(photoId!)
    expect([handmade.lineNo, handmade.photo]).toEqual([null, null])
    await api.request(`/items/${added.id}`, { method: 'DELETE' })

    // Bons zum Nachsehen bringen alle Fotos mit, von oben nach unten.
    const [lone] = await runPhotos('ohnedatum.jpg')
    const entry = (await getJson<ReviewResponse>('/review')).receipts.find((r) => r.id === receiptOf(lone!))!
    expect(entry.photos).toEqual([{ id: lone!, url: urlOf(lone!), lineCount: 4, hasHeader: true, hasTotal: true }])
    const [upper, lower] = await runPhotos('teil1.jpg', 'teil2.jpg')
    db.prepare("UPDATE receipts SET date_issue = 'missing' WHERE id = ?").run(receiptOf(upper!))
    const long = (await getJson<ReviewResponse>('/review')).receipts.find((r) => r.id === receiptOf(upper!))!
    expect(receiptOf(lower!)).toBe(receiptOf(upper!))
    expect(long.photos.map((p) => [p.id, p.lineCount, p.hasHeader, p.hasTotal])).toEqual([
      [upper!, 3, true, false],
      [lower!, 4, false, true],
    ])
    db.prepare('UPDATE receipts SET date_issue = NULL WHERE id = ?').run(receiptOf(upper!))
  })

  it('ordnet eine Gruppe auf einmal zu und merkt sich die Regel, „Sonstiges“ standardmäßig nicht', async () => {
    const review = await getJson<ReviewResponse>('/review')
    const bread = await categoryId('backwaren')
    const group = review.groups.find((g) => g.items[0]!.rawText === 'KNOBL.BAG 2ST')!
    await send('POST', '/review/assign', { itemIds: group.items.map((i) => i.id), categoryId: bread })
    expect(db.prepare('SELECT category_id FROM rules WHERE rule_key = ?').get(group.key)).toEqual({ category_id: bread })
    const sources = db.prepare(`SELECT DISTINCT category_source FROM items WHERE id IN (${group.items.map((i) => i.id).join(',')})`).all()
    expect(sources).toEqual([{ category_source: 'user' }])

    const bags = review.groups.find((g) => g.items[0]!.rawText === 'TRAGETASCHE')!
    await send('POST', '/review/assign', { itemIds: bags.items.map((i) => i.id), categoryId: await categoryId('sonstiges') })
    expect(db.prepare("SELECT 1 FROM rules WHERE rule_key = 'TRAGETASCHE'").get()).toBeNull()
  })

  it('aktualisiert beim Merken auch Positionen, die ihre Kategorie aus einer Regel haben', async () => {
    const [photoId] = await runPhotos('bon.jpg')
    const viaRule = db.prepare("SELECT id, category_source FROM items WHERE photo_id = ? AND raw_text = 'KNOBL.BAG 2ST'").get(photoId!) as {
      id: number
      category_source: string
    }
    expect(viaRule.category_source).toBe('rule')
    const other = db.prepare("SELECT id FROM items WHERE raw_text = 'KNOBL.BAG 2ST' AND category_source = 'user' LIMIT 1").get() as { id: number }
    const veg = await categoryId('obst-gemuese')
    await send('PATCH', `/items/${other.id}`, { categoryId: veg })
    expect(db.prepare('SELECT category_id FROM items WHERE id = ?').get(viaRule.id)).toEqual({ category_id: veg })
  })

  it('legt Sonstiges-Positionen mit neuem Vorschlag zurück in die Prüfliste, ohne umzuordnen', async () => {
    const other = await categoryId('sonstiges')
    const [photoId] = await runPhotos('teil1.jpg')
    // Zustand aus der Zeit vor dem neuen Set: Modell hatte „Sonstiges“ vergeben.
    db.prepare("UPDATE items SET category_id = ?, category_source = 'model' WHERE photo_id = ? AND raw_text = 'TOMATEN RISPE'").run(other, photoId!)
    const before = await getJson<ReviewResponse>('/review')
    expect(before.otherRecheckCount).toBe(1)
    const { count } = await send<{ count: number }>('POST', '/review/recheck-other', {})
    expect(count).toBe(1)
    const row = db.prepare("SELECT category_id, suggested_category_id FROM items WHERE photo_id = ? AND raw_text = 'TOMATEN RISPE'").get(photoId!)
    expect(row).toEqual({ category_id: null, suggested_category_id: await categoryId('obst-gemuese') })
    const after = await getJson<ReviewResponse>('/review')
    expect(after.otherRecheckCount).toBe(0)
    expect(after.groups.some((g) => g.items.some((i) => i.rawText === 'TOMATEN RISPE'))).toBe(true)
  })
})

// ---- Phase 3: Datum, Duplikate, Fremdwährung ----------------------------------------------------

const bytesOf = (b: Buffer) => new Uint8Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)

/**
 * Kleines JPEG aus Zufallspixeln, so wie der Browser ein Original vorbereitet (höchstens 12 MP, ohne
 * EXIF-Drehung) – jede Datei ist anders (anderer SHA-256).
 */
async function jpeg(_seed: number): Promise<Uint8Array<ArrayBuffer>> {
  const pixels = crypto.getRandomValues(new Uint8Array(32 * 24 * 3))
  return bytesOf(await sharp(Buffer.from(pixels), { raw: { width: 32, height: 24, channels: 3 } }).jpeg().toBuffer())
}

const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')

let seedCounter = 1
interface UploadFile {
  name: string
  /** vorbereitetes Original (web/src/photo-prep.ts); ohne Angabe ein kleines JPEG aus Zufallspixeln */
  data?: Uint8Array<ArrayBuffer>
  lastModified?: number
  /** SHA-256 der Datei vom Handy, wie der Browser ihn schickt; ohne Angabe der Hash von `data`, null = keiner */
  sha256?: string | null
  takenAt?: string | null
}

/** Formular wie aus web/src/api.ts. */
async function uploadForm(files: UploadFile[]): Promise<FormData> {
  const form = new FormData()
  const shas: Array<string | null> = []
  for (const f of files) {
    const data = f.data ?? (await jpeg(seedCounter++))
    form.append('photos', new File([data], f.name, { type: 'image/jpeg' }))
    shas.push(f.sha256 === undefined ? sha(data) : f.sha256)
  }
  form.append('lastModified', JSON.stringify(files.map((f) => f.lastModified ?? null)))
  form.append('sha256', JSON.stringify(shas))
  form.append('takenAt', JSON.stringify(files.map((f) => f.takenAt ?? null)))
  return form
}

async function upload(files: UploadFile[]): Promise<UploadResponse> {
  const res = await api.request('/uploads', { method: 'POST', body: await uploadForm(files) })
  expect(res.status).toBe(200)
  const out = (await res.json()) as UploadResponse
  await workerIdle()
  return out
}

const summaryOf = async (id: number) => (await getJson<ReceiptSummary[]>('/receipts')).find((r) => r.id === id)!

/**
 * Erfundene Lesung für den Mock-Dateinamen „lesung-<name>“ (server/ai.ts); `delayMs` = so lange dauert das Lesen,
 * `reread` = die zweite Lesung (Nachlesen), sonst dieselbe.
 */
function storeReading(name: string, extraction: Extraction, delayMs = 0, reread?: Extraction): void {
  const dir = path.join(dataDir, 'mock-lesungen')
  fs.mkdirSync(dir, { recursive: true })
  const content = delayMs > 0 || reread ? { output: extraction, ...(delayMs > 0 ? { delayMs } : {}), ...(reread ? { reread } : {}) } : extraction
  fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(content))
}

/** Vollständiger, erfundener Bon von heute; Preise 1,11 €, 2,22 € … nach der Zeile. */
function reading(texts: string[], extra: Partial<Extraction> = {}): Extraction {
  const lines = texts.map((rawText, i) => ({
    kind: 'item' as const,
    rawText,
    name: rawText,
    nameSource: 'printed' as const,
    quantity: null,
    price: ((i + 1) * 111) / 100,
    textStatus: 'ok' as const,
    priceStatus: 'ok' as const,
    belongsTo: null,
    appliesToReceipt: false,
    note: null,
  }))
  const [y, m, d] = today().split('-')
  return {
    isReceipt: true,
    hasHeader: true,
    hasTotal: true,
    merchant: 'Testladen Duplikat',
    merchantType: 'supermarket',
    dateText: `${d}.${m}.${y}`,
    date: today(),
    dateStatus: 'ok',
    time: '12:00',
    receiptNumber: null,
    tseTransactionNumber: null,
    currency: 'EUR',
    total: texts.reduce((s, _, i) => s + (i + 1) * 111, 0) / 100,
    lines,
    ...extra,
  }
}

describe('Upload: gleiche Datei (Duplikate Stufe 1)', () => {
  it('überspringt eine schon hochgeladene Datei und meldet den Bon', async () => {
    const data = await jpeg(9001)
    const first = await upload([{ name: 'bon-a.jpg', data }])
    expect(first.skipped).toEqual([])
    const receiptId = receiptOf(first.photoIds[0]!)
    const again = await upload([{ name: 'bon-a-nochmal.jpg', data }, { name: 'bon-b.jpg' }])
    expect(again.photoIds.length).toBe(1)
    expect(again.skipped).toEqual([{ name: 'bon-a-nochmal.jpg', photoId: first.photoIds[0]!, previewUrl: urlOf(first.photoIds[0]!, 'preview'), receiptId }])
  })

  it('überspringt dieselbe Datei auch innerhalb eines Uploads, ohne die Serie zu zerreißen', async () => {
    const part1 = await jpeg(9002)
    const out = await upload([{ name: 'teil1.jpg', data: part1 }, { name: 'teil1-kopie.jpg', data: part1 }, { name: 'teil2.jpg' }])
    expect(out.photoIds.length).toBe(2)
    expect(out.skipped).toEqual([{ name: 'teil1-kopie.jpg', photoId: out.photoIds[0]!, previewUrl: urlOf(out.photoIds[0]!, 'preview'), receiptId: null }])
    // teil2 setzt teil1 fort: Vorgänger ist das vorige eingereihte Foto.
    const rows = db.prepare('SELECT id, prev_photo_id, file_sha256 FROM photos WHERE id IN (?, ?) ORDER BY id').all(...out.photoIds) as Array<{
      id: number
      prev_photo_id: number | null
      file_sha256: string
    }>
    expect(rows[1]!.prev_photo_id).toBe(rows[0]!.id)
    expect(rows[0]!.file_sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(receiptOf(out.photoIds[0]!)).toBe(receiptOf(out.photoIds[1]!))
  })
})

describe('Upload: Original vom Browser, Modellfassung und Vorschau vom Server', () => {
  const photoRow = (id: number) =>
    db.prepare('SELECT file, original_file, preview_file, file_sha256, taken_at, seq, original_name FROM photos WHERE id = ?').get(id) as {
      file: string
      original_file: string | null
      preview_file: string | null
      file_sha256: string
      taken_at: string | null
      seq: number
      original_name: string
    }
  const photoCount = () => (db.prepare('SELECT count(*) AS n FROM photos').get() as { n: number }).n
  const fileCount = () => [uploadDir, originalDir, previewDir].reduce((n, dir) => n + fs.readdirSync(dir).length, 0)
  /** Ein Handyfoto: 12 MP, quer gespeichert mit EXIF-Drehung und Aufnahmezeit. */
  async function phoneOriginal(): Promise<Uint8Array<ArrayBuffer>> {
    const pixels = crypto.getRandomValues(new Uint8Array(64 * 48 * 3))
    const img = sharp(Buffer.from(pixels), { raw: { width: 64, height: 48, channels: 3 } })
      .resize(4032, 3024, { kernel: 'nearest' })
      .withMetadata({ orientation: 6 })
      .withExif({ IFD2: { DateTimeOriginal: '2026:09:14 15:00:00', OffsetTimeOriginal: '+01:00' } })
    return bytesOf(await img.jpeg({ quality: 90 }).toBuffer())
  }
  /** Was der Browser daraus macht: richtig herum gedreht (3024 × 4032, nicht verkleinert), JPEG 90, ohne EXIF. */
  async function prepared(original: Uint8Array, quality = 90): Promise<Uint8Array<ArrayBuffer>> {
    return bytesOf(await sharp(original).rotate().resize({ width: 3024, height: 4032, fit: 'inside', withoutEnlargement: true }).jpeg({ quality }).toBuffer())
  }
  async function rejected(files: UploadFile[]): Promise<string> {
    const photos = photoCount()
    const stored = fileCount()
    const res = await api.request('/uploads', { method: 'POST', body: await uploadForm(files) })
    expect(res.status).toBe(400)
    // nichts gespeichert, nichts eingereiht – auch nicht die passenden Fotos davor
    expect([photoCount(), fileCount()]).toEqual([photos, stored])
    // Text der HTTPException; die App macht daraus { error } (server/index.ts)
    return res.text()
  }
  const image = async (url: string) => {
    const res = await api.request(url)
    return { status: res.status, type: res.headers.get('Content-Type'), bytes: Buffer.from(await res.arrayBuffer()) }
  }

  it('speichert das Original Byte für Byte und macht Modellfassung (wie normalizePhoto) und Vorschau dazu', async () => {
    const original = await phoneOriginal()
    const sent = await prepared(original)
    expect(await sharp(sent).metadata()).toMatchObject({ width: 3024, height: 4032 })
    const out = await upload([{ name: 'IMG_5131.jpeg', data: sent, sha256: sha(original).toUpperCase(), takenAt: '2026-09-14T15:00:00+01:00' }])
    const row = photoRow(out.photoIds[0]!)
    expect(row).toMatchObject({ file_sha256: sha(original), taken_at: '2026-09-14T15:00:00+01:00', original_name: 'IMG_5131.jpeg' })
    expect(row.original_file).not.toBeNull()
    expect(row.preview_file).not.toBeNull()
    // Original: Byte für Byte, was der Browser geschickt hat
    const stored = fs.readFileSync(path.join(originalDir, row.original_file!))
    expect(sha(stored)).toBe(sha(sent))
    // Modellfassung: genau, was normalizePhoto (auch die Bewertungsskripte) daraus macht
    const model = fs.readFileSync(path.join(uploadDir, row.file))
    expect(sha(model)).toBe(sha(await normalizePhoto(Buffer.from(sent))))
    expect(await sharp(model).metadata()).toMatchObject({ format: 'jpeg', width: 2000, height: 2667 })
    // Vorschau: deckt 320 × 420 ab
    const preview = fs.readFileSync(path.join(previewDir, row.preview_file!))
    expect(sha(preview)).toBe(sha(await previewPhoto(Buffer.from(sent))))
    expect(await sharp(preview).metadata()).toMatchObject({ format: 'jpeg', width: 320, height: 427 })
    expect(preview.length).toBeLessThan(100_000)

    // über die API: image = Modellfassung, preview = Vorschau, original = Original
    const id = out.photoIds[0]!
    expect(await image(`/photos/${id}/image`)).toEqual({ status: 200, type: 'image/jpeg', bytes: model })
    expect(await image(`/photos/${id}/preview`)).toEqual({ status: 200, type: 'image/jpeg', bytes: preview })
    expect(await image(`/photos/${id}/original`)).toEqual({ status: 200, type: 'image/jpeg', bytes: stored })
    const photo = (await getJson<ReceiptDetail>(`/receipts/${receiptOf(id)}`)).photos[0]!
    const v = row.file.replace(/\.jpg$/, '')
    expect([photo.imageUrl, photo.previewUrl]).toEqual([`/api/photos/${id}/image?v=${v}`, `/api/photos/${id}/preview?v=${v}`])
  })

  it('nimmt dasselbe Handyfoto aus zwei gleichzeitigen Uploads nur einmal', async () => {
    const data = await jpeg(0)
    const forms = [await uploadForm([{ name: 'gleichzeitig-a.jpg', data }]), await uploadForm([{ name: 'gleichzeitig-b.jpg', data }])]
    const filesBefore = fileCount()
    const answers = await Promise.all(forms.map((body) => api.request('/uploads', { method: 'POST', body })))
    expect(answers.map((r) => r.status)).toEqual([200, 200])
    const out = (await Promise.all(answers.map((r) => r.json()))) as UploadResponse[]
    await workerIdle()
    // Welcher Upload zuerst speichert, ist offen – genau einer speichert, der andere meldet dieses Foto als übersprungen.
    const stored = out.find((o) => o.photoIds.length > 0)!
    const other = out.find((o) => o !== stored)!
    expect(out.map((o) => o.photoIds.length).sort()).toEqual([0, 1])
    expect([stored.skipped, other.skipped.map((s) => s.photoId)]).toEqual([[], stored.photoIds])
    const rows = db.prepare('SELECT file, original_file, preview_file FROM photos WHERE file_sha256 = ?').all(sha(data)) as Array<{
      file: string
      original_file: string
      preview_file: string
    }>
    expect(rows.length).toBe(1)
    const name = rows[0]!.file
    expect(rows[0]).toEqual({ file: name, original_file: name, preview_file: name })
    // je Art genau eine Datei dieses Fotos, und sonst nichts: Der zweite Upload hat nichts geschrieben.
    for (const dir of [uploadDir, originalDir, previewDir]) expect(fs.existsSync(path.join(dir, name))).toBe(true)
    expect(fileCount()).toBe(filesBefore + 3)
  })

  it('antwortet ohne Fotos oder ohne Formular mit 400', async () => {
    const empty = new FormData()
    empty.append('sha256', '[]')
    for (const init of [
      { method: 'POST', body: empty },
      { method: 'POST', body: JSON.stringify({ photos: [] }), headers: { 'Content-Type': 'application/json' } },
      { method: 'POST' },
    ]) {
      const res = await api.request('/uploads', init)
      expect([res.status, await res.text()]).toEqual([400, 'Keine Fotos erhalten'])
    }
  })

  it('lehnt nicht vorbereitete Fotos mit 400 ab, den ganzen Upload', async () => {
    const ok = { name: 'gut.jpg', data: await jpeg(9100) }
    const big = bytesOf(await sharp({ create: { width: 4284, height: 5712, channels: 3, background: '#fff' } }).jpeg().toBuffer())
    expect(await rejected([ok, { name: 'IMG_1.jpeg', data: big }])).toBe(
      'Foto 2 („IMG_1.jpeg“) ist nicht vorbereitet (größer als 12 MP, 3024 × 4032 px). Bitte über die App hochladen.',
    )
    const wide = bytesOf(await sharp({ create: { width: 4033, height: 1000, channels: 3, background: '#fff' } }).jpeg().toBuffer())
    expect(await rejected([{ name: 'breit.jpg', data: wide }])).toContain('(größer als 12 MP, 3024 × 4032 px)')
    // das Handyfoto selbst: quer gespeichert mit EXIF-Drehung
    expect(await rejected([{ name: 'gedreht.jpg', data: await phoneOriginal() }])).toContain('(noch nicht richtig herum gedreht)')
    const png = bytesOf(await sharp({ create: { width: 40, height: 30, channels: 3, background: '#fff' } }).png().toBuffer())
    expect(await rejected([{ name: 'bild.png', data: png }])).toContain('(PNG statt JPEG)')
    expect(await rejected([{ name: 'kaputt.jpg', data: new TextEncoder().encode('kein Bild') }])).toContain('(kein lesbares Bild)')
  })

  it('lehnt ein Foto ab, das sich nur im Kopf lesen lässt – auch die schon gespeicherten Fotos davor verschwinden', async () => {
    const whole = await sharp({ create: { width: 600, height: 800, channels: 3, background: '#fff' } }).jpeg().toBuffer()
    const cut = bytesOf(whole.subarray(0, Math.floor(whole.length / 2)))
    expect(await sharp(cut).metadata()).toMatchObject({ format: 'jpeg', width: 600, height: 800 }) // der Kopf ist heil
    expect(await rejected([{ name: 'gut-1.jpg' }, { name: 'gut-2.jpg' }, { name: 'halb.jpg', data: cut }])).toBe(
      'Foto 3 („halb.jpg“) ist nicht vorbereitet (kein lesbares Bild). Bitte über die App hochladen.',
    )
  })

  it('lehnt Fotos ohne gültigen Hash des Originals ab (alte Clients, Skripte)', async () => {
    expect(await rejected([{ name: 'ohne.jpg', sha256: null }])).toBe(
      'Foto 1 („ohne.jpg“) ist nicht vorbereitet (Prüfsumme des Originals fehlt). Bitte über die App hochladen.',
    )
    expect(await rejected([{ name: 'kurz.jpg', sha256: 'abc' }])).toContain('(Prüfsumme des Originals fehlt)')
    // ganz ohne das Feld, wie früher
    const form = new FormData()
    form.append('photos', new File([await jpeg(9101)], 'alt.jpg', { type: 'image/jpeg' }))
    const res = await api.request('/uploads', { method: 'POST', body: form })
    expect(res.status).toBe(400)
    expect(await res.text()).toContain('Foto 1 („alt.jpg“) ist nicht vorbereitet')
  })

  it('nimmt die Aufnahmezeit nur vom Browser; unbrauchbare Werte gelten als keine', async () => {
    // Das JPEG trägt selbst ein Datum, der Server liest es aber nicht mehr.
    const withExif = bytesOf(
      await sharp({ create: { width: 40, height: 30, channels: 3, background: '#fff' } })
        .withExif({ IFD2: { DateTimeOriginal: '2026:11:12 10:00:00' } })
        .jpeg()
        .toBuffer(),
    )
    const out = await upload([
      { name: 'a.jpg', data: withExif },
      { name: 'b.jpg', takenAt: 'gestern' },
      { name: 'c.jpg', takenAt: '2026-09-14 15:00' },
    ])
    expect(out.photoIds.map((id) => photoRow(id).taken_at)).toEqual([null, null, null])
  })

  it('erkennt ein schon hochgeladenes Handyfoto am mitgeschickten Hash, auch anders kodiert', async () => {
    const original = await phoneOriginal()
    const first = await upload([{ name: 'IMG_0001.jpeg', data: await prepared(original), sha256: sha(original) }])
    // anderes Gerät, andere Kodierung: andere Bytes, aber derselbe Hash des Originals
    const again = await upload([{ name: 'IMG_0001.jpeg', data: await prepared(original, 70), sha256: sha(original) }])
    expect(again.photoIds).toEqual([])
    expect(again.skipped).toEqual([
      { name: 'IMG_0001.jpeg', photoId: first.photoIds[0]!, previewUrl: urlOf(first.photoIds[0]!, 'preview'), receiptId: receiptOf(first.photoIds[0]!) },
    ])
  })

  it('erkennt ein vor der Umstellung hochgeladenes Handyfoto (Hash der Datei vom Handy in der Datenbank)', async () => {
    const original = await phoneOriginal()
    const old = addPhoto('IMG_0002.jpeg', 'queued')
    db.prepare("UPDATE photos SET file_sha256 = ?, status = 'done' WHERE id = ?").run(sha(original), old)
    const out = await upload([{ name: 'IMG_0002.jpeg', data: await prepared(original), sha256: sha(original) }])
    expect(out.photoIds).toEqual([])
    expect(out.skipped.map((s) => s.photoId)).toEqual([old])
  })

  it('erkennt dasselbe Handyfoto im selben Upload', async () => {
    const original = await phoneOriginal()
    const out = await upload([
      { name: 'IMG_0003.jpeg', data: await prepared(original), sha256: sha(original) },
      { name: 'IMG_0003-kopie.jpeg', data: await prepared(original, 75), sha256: sha(original) },
    ])
    expect(out.photoIds.length).toBe(1)
    expect(out.skipped).toEqual([{ name: 'IMG_0003-kopie.jpeg', photoId: out.photoIds[0]!, previewUrl: urlOf(out.photoIds[0]!, 'preview'), receiptId: null }])
  })

  it('reiht Fotos aus der Mediathek nach der mitgeschickten Aufnahmezeit ein', async () => {
    const out = await upload([
      { name: 'x-spaet.jpg', takenAt: '2026-11-13T12:05:00+01:00' },
      { name: 'x-frueh.jpg', takenAt: '2026-11-13T12:01:00+01:00' },
      { name: 'x-mitte.jpg', takenAt: '2026-11-13T12:03:00+01:00' },
    ])
    expect(out.photoIds.map((id) => photoRow(id).seq)).toEqual([2, 0, 1])
  })
})

describe('Datum', () => {
  it('schätzt ohne Datum auf dem Bon das Aufnahmedatum aus EXIF (vom Browser mitgeschickt)', async () => {
    const taken = addDays(today(), -3)
    const out = await upload([{ name: 'ohnedatum.jpg', takenAt: `${taken}T15:00:00` }])
    const id = receiptOf(out.photoIds[0]!)
    const detail = await getJson<ReceiptDetail>(`/receipts/${id}`)
    expect(detail).toMatchObject({ date: taken, dateSource: 'photo', dateIssue: 'missing', capturedOn: taken, capturedSource: 'photo', counted: true })
    expect(detail.reasons).toContain('date_missing')
    expect(db.prepare('SELECT taken_at FROM photos WHERE id = ?').get(out.photoIds[0]!)).toEqual({ taken_at: `${taken}T15:00:00` })
  })

  it('nimmt ohne EXIF das Dateidatum aus dem Browser', async () => {
    const modified = addDays(today(), -2)
    const out = await upload([{ name: 'ohnedatum-datei.jpg', lastModified: Date.parse(`${modified}T10:00:00Z`) }])
    const detail = await getJson<ReceiptDetail>(`/receipts/${receiptOf(out.photoIds[0]!)}`)
    expect(detail).toMatchObject({ date: modified, dateSource: 'file', dateIssue: 'missing' })
  })

  it('bietet bei einstelligem Tag alle Lesarten an; ein gesetztes Datum bleibt beim Neuberechnen', async () => {
    const [photoId] = await runPhotos('datum6.jpg')
    const id = receiptOf(photoId!)
    const detail = await getJson<ReceiptDetail>(`/receipts/${id}`)
    const month = detail.date!.slice(0, 8)
    expect(detail).toMatchObject({ dateIssue: 'uncertain', dateSource: 'printed', dateText: `6.${month.slice(5, 7)}.${month.slice(0, 4)}` })
    expect(detail.dateCandidates).toEqual([`${month}06`, `${month}16`, `${month}26`])
    expect(detail.status).toBe('check')

    const fixed = await send<ReceiptDetail>('PATCH', `/receipts/${id}`, { date: `${month}16` })
    expect(fixed).toMatchObject({ date: `${month}16`, dateSource: 'user', dateIssue: null, status: 'ok', dateCandidates: [] })
    store.refreshReceiptMeta(id)
    expect((await getJson<ReceiptDetail>(`/receipts/${id}`)).date).toBe(`${month}16`)

    // null = wieder automatisch
    const auto = await send<ReceiptDetail>('PATCH', `/receipts/${id}`, { date: null })
    expect(auto).toMatchObject({ date: `${month}06`, dateSource: 'printed', dateIssue: 'uncertain' })

    // Unplausibel von Hand: zweistelliges Jahr (Datumsfeld macht aus „26“ 0026) und weit in der Zukunft – 400, nichts geändert
    await send('PATCH', `/receipts/${id}`, { date: '0026-11-12' }, 400)
    await send('PATCH', `/receipts/${id}`, { date: '2999-01-01' }, 400)
    expect((await getJson<ReceiptDetail>(`/receipts/${id}`)).date).toBe(`${month}06`)
  })

  it('zeigt Bons mit Datumsproblem in der Prüfliste', async () => {
    const [photoId] = await runPhotos('datum6.jpg')
    const review = await getJson<ReviewResponse>('/review')
    const entry = review.receipts.find((r) => r.id === receiptOf(photoId!))!
    expect(entry.reasons).toContain('date_uncertain')
    expect(entry.dateCandidates.length).toBe(3)
    expect(entry.photoUrl).toBe(urlOf(photoId!))
  })
})

describe('Doppelte Bons (Stufe 2)', () => {
  it('markiert den zweiten Bon als doppelt, zählt ihn nicht und fragt in der Prüfliste nach', async () => {
    const day = today()
    const before = await getJson<StatsResponse>(`/stats?from=${day}&to=${day}`)
    // Zwei Uploads: Im selben Upload sähe das zweite Foto wie die Fortsetzung des ersten aus.
    const [a] = await runPhotos('doppelt-1.jpg')
    const [b] = await runPhotos('doppelt-2.jpg')
    const first = receiptOf(a!)
    const second = receiptOf(b!)
    expect(first).not.toBe(second)
    const detail = await getJson<ReceiptDetail>(`/receipts/${second}`)
    expect(detail).toMatchObject({ duplicateOf: first, counted: false, status: 'check' })
    expect(detail.duplicate).toMatchObject({ receiptId: first, match: 'sure', totalCents: 1001 })
    expect(detail.statusReason).toBe('Doppelt – zählt nicht mit')
    expect((await summaryOf(first)).counted).toBe(true)

    const after = await getJson<StatsResponse>(`/stats?from=${day}&to=${day}`)
    expect(after.totalCents - before.totalCents).toBe(1001)
    expect(after.receiptCount - before.receiptCount).toBe(1)

    const review = await getJson<ReviewResponse>('/review')
    expect(review.receipts.some((r) => r.id === second && r.reasons.includes('duplicate'))).toBe(true)
    // Positionen des doppelten Bons stehen nicht in der Prüfliste
    expect(review.groups.some((g) => g.items.some((i) => i.receiptId === second))).toBe(false)

    // „Kein Duplikat – mitzählen“ hält auch beim Neuberechnen
    const kept = await send<ReceiptDetail>('PATCH', `/receipts/${second}`, { notDuplicate: true })
    expect(kept).toMatchObject({ duplicateOf: null, counted: true })
    await send('PATCH', `/receipts/${second}`, { merchant: 'Testmarkt' })
    expect((await summaryOf(second)).duplicateOf).toBeNull()
  })

  it('löscht nie automatisch; bei drei Fotos und gelöschtem Original zählt genau eines der übrigen', async () => {
    storeReading('dreifach', reading(['DREIFACH A', 'DREIFACH B', 'DREIFACH C'], { receiptNumber: '7730001', time: '11:02' }))
    const [a] = await runPhotos('lesung-dreifach_1.jpg')
    const [b] = await runPhotos('lesung-dreifach_2.jpg')
    const [c] = await runPhotos('lesung-dreifach_3.jpg')
    const [first, second, third] = [receiptOf(a!), receiptOf(b!), receiptOf(c!)]
    // Beide Kopien zeigen auf das Original, keine auf die andere Kopie.
    expect((await summaryOf(second)).duplicateOf).toBe(first)
    expect((await summaryOf(third)).duplicateOf).toBe(first)
    const res = await api.request(`/receipts/${first}`, { method: 'DELETE' })
    expect(res.status).toBe(200)
    // Ohne Neuprüfung zählten jetzt beide übrigen (ON DELETE SET NULL).
    expect(await summaryOf(second)).toMatchObject({ duplicateOf: null, counted: true })
    expect(await summaryOf(third)).toMatchObject({ duplicateOf: second, counted: false })
  })

  it('macht aus demselben Bon zweimal im selben Upload zwei Bons; der zweite ist doppelt', async () => {
    const day = today()
    const before = await getJson<StatsResponse>(`/stats?from=${day}&to=${day}`)
    storeReading('gleicherupload', reading(['UPLOAD A', 'UPLOAD B', 'UPLOAD C', 'UPLOAD D'], { time: '09:40' }))
    const [a, b] = await runPhotos('lesung-gleicherupload_1.jpg', 'lesung-gleicherupload_2.jpg')
    const [first, second] = [receiptOf(a!), receiptOf(b!)]
    expect(first).not.toBe(second)
    expect((await getJson<ReceiptDetail>(`/receipts/${second}`)).duplicate).toMatchObject({ receiptId: first, match: 'sure' })
    const after = await getJson<StatsResponse>(`/stats?from=${day}&to=${day}`)
    expect(after.receiptCount - before.receiptCount).toBe(1)
  })

  it('lässt zwei Einkäufe mit gleichem Inhalt im selben Upload als zwei Bons zählen', async () => {
    const day = today()
    const before = await getJson<StatsResponse>(`/stats?from=${day}&to=${day}`)
    const lines = ['BROETCHEN HELL', 'BREZEL']
    storeReading('frueh', reading(lines, { time: '07:42', receiptNumber: '50101' }))
    storeReading('abend', reading(lines, { time: '18:15', receiptNumber: '50187' }))
    const [a, b] = await runPhotos('lesung-frueh.jpg', 'lesung-abend.jpg')
    // Früher wurde das zweite Foto als Überlappung angehängt und der Einkauf verschwand.
    expect(receiptOf(a!)).not.toBe(receiptOf(b!))
    expect((await summaryOf(receiptOf(b!))).duplicateOf).toBeNull()
    const after = await getJson<StatsResponse>(`/stats?from=${day}&to=${day}`)
    expect(after.receiptCount - before.receiptCount).toBe(2)
  })

  it('zählt ein früheres Teilfoto ohne Summe nicht mehr, sobald der ganze Bon kommt', async () => {
    const day = today()
    const before = await getJson<StatsResponse>(`/stats?from=${day}&to=${day}`)
    const names = ['TEIL A', 'TEIL B', 'TEIL C', 'TEIL D', 'TEIL E', 'TEIL F', 'TEIL G', 'TEIL H']
    const whole = reading(names, { time: '16:20' })
    storeReading('teil-oben', { ...whole, hasTotal: false, total: null, dateText: null, date: null, dateStatus: 'missing', time: null, lines: whole.lines.slice(0, 5) })
    storeReading('teil-ganz', whole)
    const [a] = await runPhotos('lesung-teil-oben.jpg')
    const partial = receiptOf(a!)
    expect(await summaryOf(partial)).toMatchObject({ duplicateOf: null, counted: true })
    const [b] = await runPhotos('lesung-teil-ganz.jpg')
    const complete = receiptOf(b!)
    // Das Original ist der Bon mit Summe, auch wenn er später kam.
    expect(await summaryOf(complete)).toMatchObject({ duplicateOf: null, counted: true })
    expect(await summaryOf(partial)).toMatchObject({ duplicateOf: complete, counted: false })
    expect((await getJson<ReceiptDetail>(`/receipts/${partial}`)).duplicate).toMatchObject({ receiptId: complete, match: 'possible' })
    const after = await getJson<StatsResponse>(`/stats?from=${day}&to=${day}`)
    expect(after.totalCents - before.totalCents).toBe(Math.round(whole.total! * 100))
  })
})

describe('Fremdwährung', () => {
  it('zählt einen Bon in Kronen erst nach dem Euro-Betrag und rechnet anteilig um', async () => {
    const day = today()
    const before = await getJson<StatsResponse>(`/stats?from=${day}&to=${day}`)
    const [photoId] = await runPhotos('czk.jpg')
    const id = receiptOf(photoId!)
    let detail = await getJson<ReceiptDetail>(`/receipts/${id}`)
    expect(detail).toMatchObject({ currency: 'CZK', counted: false, printedTotalCents: 158800, itemsTotalCents: 158800 })
    expect(detail.reasons).toContain('foreign_currency')
    expect(detail.reasons).not.toContain('sum_mismatch')
    expect(detail.statusReason).toBe('Beträge in CZK – bitte den abgebuchten Euro-Betrag eintragen')
    expect((await getJson<StatsResponse>(`/stats?from=${day}&to=${day}`)).totalCents).toBe(before.totalCents)
    expect((await getJson<ReviewResponse>('/review')).receipts.some((r) => r.id === id && r.reasons.includes('foreign_currency'))).toBe(true)

    await send('PATCH', `/receipts/${id}`, { euroCents: -5 }, 400)
    detail = await send<ReceiptDetail>('PATCH', `/receipts/${id}`, { euroCents: 6352 })
    expect(detail).toMatchObject({ counted: true, status: 'ok', euroCents: 6352, originalTotalCents: 158800, printedTotalCents: 6352, itemsTotalCents: 6352 })
    const cents = detail.items.map((i) => [i.rawText, i.priceCents, i.originalPriceCents])
    expect(cents).toEqual([
      ['NAFTA DIESEL', 6000, 150000],
      ['KAVA LATTE', 392, 9800],
      ['SLEVA 10%', -39, -980],
      ['ZALOHA', 12, 300],
      ['VRACENI ZALOHY', -13, -320],
    ])
    const after = await getJson<StatsResponse>(`/stats?from=${day}&to=${day}`)
    // Ausgaben ohne Pfand: 60,00 + 3,92 − 0,39
    expect(after.totalCents - before.totalCents).toBe(6353)
    expect(after.depositPaidCents - before.depositPaidCents).toBe(12)

    // zurücknehmen: wieder Kronen, zählt nicht mehr
    detail = await send<ReceiptDetail>('PATCH', `/receipts/${id}`, { euroCents: null })
    expect(detail).toMatchObject({ counted: false, euroCents: null, printedTotalCents: 158800, originalTotalCents: null })
    expect(detail.items[0]).toMatchObject({ priceCents: 150000, originalPriceCents: null })
  })

  it('lehnt einen Euro-Betrag für Bons in Euro ab', async () => {
    const [photoId] = await runPhotos('rabatt.jpg')
    await send('PATCH', `/receipts/${receiptOf(photoId!)}`, { euroCents: 500 }, 400)
  })
})

// ---- Ausgeschlossene Positionen und Bons (PLAN.md Abschnitt 14) -----------------------------------

describe('Ausgeschlossen', () => {
  const stats = () => getJson<StatsResponse>(`/stats?from=${today()}&to=${today()}`)
  const items = () => getJson<ItemsResponse>(`/items?from=${today()}&to=${today()}`)
  const excludedRules = () =>
    (db.prepare("SELECT count(*) AS n FROM rules ru JOIN categories c ON c.id = ru.category_id WHERE c.area = 'excluded'").get() as { n: number }).n

  /** Auswertung und Positionen-Seite liefern dieselben Summen, für Haushaltsbuch und Ausgeschlossenes. */
  async function expectStatsMatchItems(): Promise<StatsResponse> {
    const s = await stats()
    const rows = (await items()).items
    expect(rows.filter((r) => r.excluded === null).reduce((n, r) => n + r.paidCents, 0)).toBe(s.totalCents)
    expect(rows.filter((r) => r.excluded !== null).reduce((n, r) => n + r.paidCents, 0)).toBe(s.excludedCents)
    expect(rows.filter((r) => r.excluded !== null).length).toBe(s.excludedCount)
    return s
  }

  it('schließt eine Position mit Rabatt, Pfand und Coupon-Anteil aus; „Summe stimmt“ bleibt; zurück mit einem Klick', async () => {
    const [photoId] = await runPhotos('rabatt.jpg')
    const receiptId = receiptOf(photoId!)
    const before = await expectStatsMatchItems()
    const detail = await getJson<ReceiptDetail>(`/receipts/${receiptId}`)
    const water = detail.items.find((i) => i.rawText === 'MINERALW. 6X1,5L')!
    const drinks = await categoryId('getraenke')
    expect(water.categoryId).toBe(drinks)

    const patched = await send<Item>('PATCH', `/items/${water.id}`, { excluded: true })
    expect(patched.categoryId).toBe(await categoryId('ausgeschlossen'))
    const after = await expectStatsMatchItems()
    // 2,94 − 0,44 Preisvorteil − 0,11 Anteil am Coupon; Pfand 1,50 fällt aus dem Saldo
    expect(after.totalCents).toBe(before.totalCents - 239)
    expect(after.excludedCents - before.excludedCents).toBe(239)
    expect(after.excludedCount - before.excludedCount).toBe(1)
    expect(after.savedCents).toBe(before.savedCents - 55)
    expect(after.depositPaidCents).toBe(before.depositPaidCents - 150)
    expect(after.receiptCount).toBe(before.receiptCount)

    const bon = await getJson<ReceiptDetail>(`/receipts/${receiptId}`)
    expect(bon.status).toBe('ok') // Summenprüfung weiter über alle Zeilen
    expect(bon.itemsTotalCents).toBe(detail.itemsTotalCents)
    expect(bon).toMatchObject({ excluded: false, fullyExcluded: false, excludedCents: 294 + 150 - 44 - 11, excludedItemCount: 1 })
    const summary = await summaryOf(receiptId)
    expect(summary.excludedCents).toBe(bon.excludedCents)
    expect(excludedRules()).toBe(0)

    await send('PATCH', `/items/${water.id}`, { excluded: false })
    const restored = db.prepare('SELECT category_id, category_source FROM items WHERE id = ?').get(water.id)
    expect(restored).toEqual({ category_id: drinks, category_source: 'model' })
    expect(await expectStatsMatchItems()).toEqual(before)
  })

  it('merkt „Ausgeschlossen“ nie', async () => {
    const [photoId] = await runPhotos('bon.jpg')
    const gouda = db.prepare("SELECT id FROM items WHERE photo_id = ? AND raw_text = 'GOUDA JUNG'").get(photoId!) as { id: number }
    const excluded = await categoryId('ausgeschlossen')
    const rules = (db.prepare('SELECT count(*) AS n FROM rules').get() as { n: number }).n
    await send('PATCH', `/items/${gouda.id}`, { categoryId: excluded, remember: true }, 400)
    await send('PATCH', `/items/${gouda.id}`, { excluded: true, applyToSameText: true }, 400)
    await send('PATCH', `/items/${gouda.id}`, { categoryId: excluded, applyToSameText: true }, 400)
    await send('POST', '/review/assign', { itemIds: [gouda.id], categoryId: excluded }, 400)
    await send('PATCH', `/items/${gouda.id}`, { categoryId: excluded })
    expect((db.prepare('SELECT count(*) AS n FROM rules').get() as { n: number }).n).toBe(rules)
    expect(excludedRules()).toBe(0)
    expect(db.prepare('SELECT category_id, category_source FROM items WHERE id = ?').get(gouda.id)).toEqual({
      category_id: excluded,
      category_source: 'user',
    })
  })

  it('eine gemerkte Regel überschreibt keine ausgeschlossene Position', async () => {
    const excluded = await categoryId('ausgeschlossen')
    const bread = await categoryId('backwaren')
    const [photoId] = await runPhotos('bon.jpg')
    const mine = db.prepare("SELECT id FROM items WHERE photo_id = ? AND raw_text = 'GOUDA JUNG'").get(photoId!) as { id: number }
    await send('PATCH', `/items/${mine.id}`, { excluded: true })
    const other = db.prepare("SELECT id FROM items WHERE raw_text = 'GOUDA JUNG' AND category_id <> ? LIMIT 1").get(excluded) as { id: number }
    await send('PATCH', `/items/${other.id}`, { categoryId: bread, remember: true, applyToSameText: true })
    const [next] = await runPhotos('bon.jpg')
    expect(db.prepare("SELECT category_id, category_source FROM items WHERE photo_id = ? AND raw_text = 'GOUDA JUNG'").get(next!)).toEqual({
      category_id: bread,
      category_source: 'rule',
    })
    expect(db.prepare('SELECT category_id FROM items WHERE id = ?').get(mine.id)).toEqual({ category_id: excluded })
    expect((await getJson<ReviewResponse>('/review')).groups.some((g) => g.items.some((i) => i.id === mine.id))).toBe(false)
  })

  it('ganzer Bon: zählt nicht, auch nicht als Bon, nicht in der Prüfliste, auch nicht mit später angehängten Fotos', async () => {
    const batch = crypto.randomUUID()
    const first = addPhoto('teil1.jpg', 'queued', batch, 0)
    wakeWorker()
    await workerIdle()
    const receiptId = receiptOf(first)
    const [question] = await runPhotos('rabattfrage.jpg')
    const questionReceipt = receiptOf(question!)
    const before = await expectStatsMatchItems()
    const review = await getJson<ReviewResponse>('/review')
    expect(review.links.some((l) => l.discount.receiptId === questionReceipt)).toBe(true)
    expect(review.groups.some((g) => g.items.some((i) => i.receiptId === questionReceipt))).toBe(true)

    const switched = await send<ReceiptDetail>('PATCH', `/receipts/${questionReceipt}`, { excluded: true })
    expect(switched).toMatchObject({ excluded: true, fullyExcluded: true, unclassifiedCount: 0, excludedCents: switched.itemsTotalCents })
    await send('PATCH', `/receipts/${receiptId}`, { excluded: true })
    // Fortsetzung ohne Kopf: wird an den ausgeschlossenen Bon angehängt und zählt ebenfalls nicht.
    addPhoto('teil2.jpg', 'queued', batch, 1, first)
    wakeWorker()
    await workerIdle()
    expect((await getJson<ReceiptDetail>(`/receipts/${receiptId}`)).photoCount).toBe(2)

    const off = await expectStatsMatchItems()
    // teil1: 1,79 + 2,49 + 2,29; rabattfrage: 2,29 − 0,30 + 2,94 + 0,20; teil2 kam erst danach dazu
    expect(off.totalCents).toBe(before.totalCents - 657 - 513)
    expect(off.receiptCount).toBe(before.receiptCount - 2)
    expect(off.excludedReceiptCount).toBe(before.excludedReceiptCount + 2)
    const again = await getJson<ReviewResponse>('/review')
    expect(again.links.some((l) => l.discount.receiptId === questionReceipt)).toBe(false)
    expect(again.groups.some((g) => g.items.some((i) => i.receiptId === questionReceipt || i.receiptId === receiptId))).toBe(false)
    const rows = (await items()).items.filter((r) => r.receiptId === receiptId)
    expect(rows.length).toBe(5)
    expect(rows.every((r) => r.excluded === 'receipt' && r.categoryId !== null)).toBe(true)

    await send('PATCH', `/receipts/${receiptId}`, { excluded: false })
    await send('PATCH', `/receipts/${questionReceipt}`, { excluded: false })
    const back = await expectStatsMatchItems()
    // zurück: beide Bons zählen wieder, jetzt mit den Zeilen des angehängten Fotos
    const teil2 = 115 + 299 // H-Milch und Gouda; das Vollkornbrot ist die Überlappung
    expect(back.totalCents).toBe(before.totalCents + teil2)
    expect(back.receiptCount).toBe(before.receiptCount)
    expect(back.excludedReceiptCount).toBe(before.excludedReceiptCount)
    expect((await getJson<ReviewResponse>('/review')).links.some((l) => l.discount.receiptId === questionReceipt)).toBe(true)
  })

  it('zeigt einen ausgeschlossenen Bon nicht unter „Bons nachsehen“, aber in der Bon-Liste mit Kennzeichen', async () => {
    const [photoId] = await runPhotos('ohnedatum.jpg')
    const receiptId = receiptOf(photoId!)
    expect((await getJson<ReviewResponse>('/review')).receipts.some((r) => r.id === receiptId)).toBe(true)
    await send('PATCH', `/receipts/${receiptId}`, { excluded: true })
    expect((await getJson<ReviewResponse>('/review')).receipts.some((r) => r.id === receiptId)).toBe(false)
    expect(await summaryOf(receiptId)).toMatchObject({ excluded: true, fullyExcluded: true })
  })

  it('„Sonstiges neu prüfen“ lässt ausgeschlossene Bons aus', async () => {
    const other = await categoryId('sonstiges')
    const [photoId] = await runPhotos('teil1.jpg')
    db.prepare("UPDATE items SET category_id = ?, category_source = 'model' WHERE photo_id = ? AND raw_text = 'TOMATEN RISPE'").run(other, photoId!)
    const before = (await getJson<ReviewResponse>('/review')).otherRecheckCount
    await send('PATCH', `/receipts/${receiptOf(photoId!)}`, { excluded: true })
    expect((await getJson<ReviewResponse>('/review')).otherRecheckCount).toBe(before - 1)
    await send('POST', '/review/recheck-other', {})
    expect(db.prepare("SELECT category_id FROM items WHERE photo_id = ? AND raw_text = 'TOMATEN RISPE'").get(photoId!)).toEqual({ category_id: other })
  })

  it('das Modell bekommt „Ausgeschlossen“ nie angeboten – weder Sprachmodell noch Decisions', async () => {
    const { classifyItems, modelCategories } = await import('./ai.ts')
    const { allCategories } = await import('./db.ts')
    const all = allCategories()
    expect(all.some((c) => c.key === 'ausgeschlossen')).toBe(true)
    expect(modelCategories(all).some((c) => c.area === 'excluded')).toBe(false)

    // Kein Netz und kein Modell: ein eigener fetch liest die Anfragen mit und lehnt sie ab.
    const sent: Array<{ url: string; body: string }> = []
    const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input)
      const body = typeof init?.body === 'string' ? init.body : input instanceof Request ? await input.text() : String(init?.body ?? '')
      sent.push({ url, body })
      return new Response(JSON.stringify({ error: { message: 'Test ohne Modell', type: 'invalid_request_error' } }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch
    const request = {
      merchant: 'Testtankstelle',
      merchantType: 'gas_station' as const,
      lines: [{ rawText: 'ZIGARETTEN TESTMARKE', name: 'Zigaretten', priceCents: 900, kind: 'item' as const }],
      ask: [0],
    }
    const base = {
      apiKey: 'test',
      baseUrl: 'http://127.0.0.1:9/v1',
      fetch: fakeFetch,
      model: 'test-llm',
      decisionModel: 'test-decide',
      minConfidence: 0.7,
      healthMinConfidence: 0.7,
    }
    await expect(classifyItems(request, all, { ...base, provider: 'openai', classifier: 'both' })).rejects.toThrow()
    await expect(classifyItems(request, all, { ...base, provider: 'openai-compatible', classifier: 'llm' })).rejects.toThrow()
    expect(sent.map((s) => new URL(s.url).pathname).sort()).toEqual(['/v1/chat/completions', '/v1/decisions', '/v1/responses'])
    for (const s of sent) {
      expect(s.body).toContain('Tabak')
      expect(s.body).not.toContain('Ausgeschlossen')
      expect(s.body).not.toContain('ausgeschlossen')
    }
    // Der Mock vergibt sie ebenso nie (Worker oben): keine Position mit „Ausgeschlossen“ vom Modell.
    expect(
      db.prepare("SELECT count(*) AS n FROM items i JOIN categories c ON c.id = i.category_id WHERE c.area = 'excluded' AND i.category_source <> 'user'").get(),
    ).toEqual({ n: 0 })
  })
})

// ---- API-Kosten (Tabelle ai_usage) ---------------------------------------------------------------
// Der Mock erzeugt keine Zeilen. Für echte Aufzeichnungen wird die App für die Dauer eines Tests auf
// OpenAI mit einer nachgestellten API auf 127.0.0.1 umgestellt (fake-openai.ts): Der Weg durch das
// AI SDK ist echt, Antworten und Tokenzahlen sind erfunden. Es gibt keinen echten Modellaufruf.

/** Erfundene Tokenzahlen und die Kosten daraus (Millionstel US-$, Preise aus pricing.ts). */
const TOKENS = {
  terra: { input: 3000, output: 900, reasoning: 400 }, // 3000 × 1 + 900 × 5 = 7500
  astra: { input: 3000, output: 2000, reasoning: 1500 }, // 3000 × 8 + 2000 × 40 = 104 000
  luna: { input: 1500, output: 120 }, // 1500 × 0,1 + 120 × 0,5 = 210
  decide: { input: 800, cached: 200, cacheWrite: 200, output: 30 }, // 400 × 0,1 + 200 × 0,01 + 200 × 0,125 + 30 × 0,5 = 82
}
const COST = { terra: 7500, astra: 104_000, luna: 210, decide: 82 }

const CATEGORY_FOR: Array<[RegExp, string]> = [
  [/BANAN/, 'Obst & Gemüse'],
  [/BROT/, 'Backwaren'],
  [/MILCH|GOUDA/, 'Milchprodukte & Eier'],
]
const pickCategory = (text: string) => CATEGORY_FOR.find(([re]) => re.test(text))?.[1] ?? 'Vorräte & Fertiges'

const fakeLine = (rawText: string, name: string, price: number, extra: object = {}) => ({
  kind: 'item',
  rawText,
  name,
  nameSource: 'expanded',
  quantity: null,
  price,
  textStatus: 'ok',
  priceStatus: 'ok',
  belongsTo: null,
  appliesToReceipt: false,
  note: null,
  ...extra,
})

function fakeReceipt(merchant: string, lines: object[], total: number | null, extra: object = {}) {
  const [y, m, d] = today().split('-')
  return {
    isReceipt: true,
    hasHeader: true,
    hasTotal: total !== null,
    merchant,
    merchantType: 'supermarket',
    dateText: `${d}.${m}.${y}`,
    date: today(),
    dateStatus: 'ok',
    time: null,
    receiptNumber: `K-${crypto.randomUUID().slice(0, 8)}`,
    tseTransactionNumber: null,
    currency: 'EUR',
    total,
    lines,
    ...extra,
  }
}

const NOT_A_RECEIPT = {
  ...fakeReceipt('', [], null),
  isReceipt: false,
  hasHeader: false,
  merchant: null,
  dateText: null,
  date: null,
  dateStatus: 'missing',
  receiptNumber: null,
}

/** Statt einer Antwort: Fehler der nachgestellten API, z. B. 429 mit retry-after. */
class FakeHttpError {
  constructor(readonly reply: FakeReply) {}
}
const httpError = (status: number, headers: Record<string, string> = {}, code = 'rate_limit_exceeded') =>
  new FakeHttpError({ status, headers, json: { error: { message: `Testfehler ${status}`, type: code === 'insufficient_quota' ? code : 'requests', param: null, code } } })

/**
 * Antworten der nachgestellten API: Lesen nach `read(model)` (null = HTTP-Fehler 400, `httpError` = dieser
 * Fehler), Einordnen mit dem Sprachmodell und mit Decisions nach Stichwörtern im Bon-Text. `intercept`
 * kann jede Anfrage vorher mit einem Fehler beantworten.
 */
function fakeApp(read: (model: string) => unknown, intercept?: (req: FakeRequest) => FakeHttpError | null) {
  return (req: FakeRequest): FakeReply => {
    const error = (status: number) => ({ status, json: { error: { message: 'Testfehler', type: 'invalid_request_error', param: null, code: 'test' } } })
    const failure = intercept?.(req)
    if (failure) return failure.reply
    if (req.path === '/v1/decisions') return decisionsReply(req.body.model, req.body.questions, (text) => pickCategory(text), TOKENS.decide)
    if (req.path !== '/v1/responses') return error(404)
    const model = req.body.model as string
    if (model === 'gpt-6-luna') {
      const prompt = req.body.input[0].content[0].text as string
      const lines = new Map([...prompt.matchAll(/^(\d+): ([^|]+) \|/gm)].map((m) => [Number(m[1]), m[2]!]))
      const rate = /Stufe genau diese Zeilen ein: ([\d, ]+)/.exec(prompt)
      const ask = (rate ?? /Ordne genau diese Zeilen zu: ([\d, ]+)/.exec(prompt)!)[1]!.split(',').map((s) => Number(s.trim()))
      // Gesundheit und Produktart nach Stichwort (wie die Kategorie); beim Nachtragen ohne Kategorie.
      // Bei „JOGHURT“ ist das Modell unsicher (unter der Schwelle).
      const health = (text: string) => ({
        health: /SCHOKO|CHIPS|COLA/.test(text) ? 'nicht bevorzugt' : 'bevorzugt',
        healthConfidence: /JOGHURT/.test(text) ? 0.6 : 0.95,
        productType: `Art ${text.trim()}`,
      })
      const result = (nr: number) => {
        const text = lines.get(nr) ?? ''
        return rate ? { nr, ...health(text) } : { nr, category: pickCategory(text), confidence: 0.95, ...health(text) }
      }
      return responsesReply(model, { results: ask.map(result) }, TOKENS.luna)
    }
    const output = read(model)
    if (output === null) return error(400)
    if (output instanceof FakeHttpError) return output.reply
    return responsesReply(model, output, model === 'gpt-6.2-astra' ? TOKENS.astra : TOKENS.terra)
  }
}

/** Stellt die App für `fn` auf OpenAI mit der nachgestellten API um und danach zurück auf den Mock. */
async function withFakeOpenAI<T>(
  read: (model: string) => unknown,
  fn: (fake: FakeOpenAI) => Promise<T>,
  intercept?: (req: FakeRequest) => FakeHttpError | null,
): Promise<T> {
  const fake = startFakeOpenAI(fakeApp(read, intercept))
  const saved = { ...config.ai }
  Object.assign(config.ai, {
    provider: 'openai',
    apiKey: 'test-kein-echter-schluessel',
    baseUrl: fake.baseUrl,
    visionModel: 'gpt-6.1-terra',
    visionReasoning: 'low',
    rereadModel: 'gpt-6.2-astra',
    // Zeilen suchen nur, wo ein Test es einschaltet (sonst ein Aufruf mehr je Foto mit Frage).
    locateModel: null,
    classifyModel: 'gpt-6-luna',
    classifier: 'both',
    decisionModel: 'gpt-6-luna',
  })
  try {
    return await fn(fake)
  } finally {
    Object.assign(config.ai, saved)
    fake.stop()
  }
}

interface UsageRow {
  kind: string
  model: string
  photo_id: number | null
  receipt_id: number | null
  input_tokens: number | null
  cache_read_tokens: number | null
  cache_write_tokens: number | null
  output_tokens: number | null
  reasoning_tokens: number | null
  cost_micro_usd: number | null
  failed: number
}

const usageRows = (where: string, ...params: number[]) =>
  (db.prepare(`SELECT * FROM ai_usage WHERE ${where} ORDER BY kind, id`).all(...params) as Array<UsageRow & { id: number; created_at: string }>).map(
    ({ id: _id, created_at: _at, ...rest }) => rest as UsageRow,
  )

function usageRow(kind: string, model: string, anchor: { photo_id?: number; receipt_id?: number }, tokens: Partial<UsageRow>, cost: number | null): UsageRow {
  return {
    kind,
    model,
    photo_id: anchor.photo_id ?? null,
    receipt_id: anchor.receipt_id ?? null,
    input_tokens: null,
    cache_read_tokens: null,
    cache_write_tokens: null,
    output_tokens: null,
    reasoning_tokens: null,
    cost_micro_usd: cost,
    failed: 0,
    ...tokens,
  }
}

const terraRow = (photo_id: number) =>
  usageRow('read', 'gpt-6.1-terra', { photo_id }, { input_tokens: 3000, cache_read_tokens: 0, cache_write_tokens: 0, output_tokens: 900, reasoning_tokens: 400 }, COST.terra)
const lunaRow = (anchor: { photo_id?: number; receipt_id?: number }) =>
  usageRow('classify', 'gpt-6-luna', anchor, { input_tokens: 1500, cache_read_tokens: 0, cache_write_tokens: 0, output_tokens: 120, reasoning_tokens: 0 }, COST.luna)
const decideRow = (anchor: { photo_id?: number; receipt_id?: number }) =>
  usageRow('decide', 'gpt-6-luna', anchor, { input_tokens: 800, cache_read_tokens: 200, cache_write_tokens: 200, output_tokens: 30, reasoning_tokens: 0 }, COST.decide)

const apiCost = (receiptId: number) => getJson<ReceiptApiCost>(`/receipts/${receiptId}/api-cost`)

describe('API-Kosten', () => {
  it('der Mock erzeugt keine Zeilen (alle Tests oben liefen mit dem Mock, auch „Sonstiges neu prüfen“)', async () => {
    expect(db.prepare('SELECT count(*) AS n FROM ai_usage').get()).toEqual({ n: 0 })
    const [photoId] = await runPhotos('nachlesen.jpg')
    // Im Mock gelesen: keine Aufzeichnung, aber auch kein Foto „vor der Kostenerfassung“.
    expect(await apiCost(receiptOf(photoId!))).toEqual({
      calls: [],
      totalMicroUsd: 0,
      readMicroUsd: 0,
      rereadMicroUsd: 0,
      classifyMicroUsd: 0,
      locateMicroUsd: 0,
      unknownCount: 0,
      unrecordedPhotos: 0,
    })
  })

  it('zeichnet Lesen und Einordnen (Sprachmodell und Decisions) mit Tokens und Kosten am Foto auf', async () => {
    await withFakeOpenAI(
      () => fakeReceipt('Kostenmarkt A', [fakeLine('BIO BANANEN', 'Bio-Bananen', 1.79), fakeLine('VOLLKORNBROT', 'Vollkornbrot', 2.29)], 4.08),
      async (fake) => {
        const [photoId] = await runPhotos('kosten-a.jpg')
        expect(photoStatus(photoId!)).toBe('done')
        // eingeordnet wie von der nachgestellten API vorgeschlagen
        const cats = db.prepare('SELECT category_id FROM items WHERE photo_id = ? ORDER BY line_no').all(photoId!)
        expect(cats).toEqual([{ category_id: await categoryId('obst-gemuese') }, { category_id: await categoryId('backwaren') }])

        expect(usageRows('photo_id = ?', photoId!)).toEqual([lunaRow({ photo_id: photoId }), decideRow({ photo_id: photoId }), terraRow(photoId!)])

        // Kein Cache-Schreiben beim Lesen und beim Einordnen mit gpt-6.x; Decisions kennt die Option nicht.
        const responses = fake.requests.filter((r) => r.path === '/v1/responses').map((r) => r.body)
        expect(responses.map((b) => b.model).sort()).toEqual(['gpt-6-luna', 'gpt-6.1-terra'])
        for (const b of responses) expect(b).toMatchObject({ store: false, prompt_cache_options: { mode: 'explicit' } })
        expect(fake.requests.find((r) => r.path === '/v1/decisions')!.body.prompt_cache_options).toBeUndefined()

        const cost = await apiCost(receiptOf(photoId!))
        expect(cost).toMatchObject({
          totalMicroUsd: COST.terra + COST.luna + COST.decide,
          readMicroUsd: COST.terra,
          rereadMicroUsd: 0,
          classifyMicroUsd: COST.luna + COST.decide,
          unknownCount: 0,
          unrecordedPhotos: 0,
        })
        expect(cost.calls[0]).toMatchObject({
          kind: 'read',
          model: 'gpt-6.1-terra',
          photoId,
          inputTokens: 3000,
          outputTokens: 900,
          reasoningTokens: 400,
          costMicroUsd: COST.terra,
          failed: false,
        })
        expect(cost.calls.map((c) => c.kind).sort()).toEqual(['classify', 'decide', 'read'])
      },
    )
  })

  it('weist das Nachlesen getrennt aus; ein gescheitertes Nachlesen zählt mit unbekannten Kosten', async () => {
    // erste Lesung: unsicherer, falscher Preis, Summe weicht ab → astra liest nach
    const first = fakeReceipt('Kostenmarkt N', [fakeLine('GOUDA JUNG', 'Gouda jung', 2.69, { priceStatus: 'uncertain' }), fakeLine('BIO BANANEN', 'Bio-Bananen', 1.79)], 4.78)
    const second = fakeReceipt('Kostenmarkt N', [fakeLine('GOUDA JUNG', 'Gouda jung', 2.99), fakeLine('BIO BANANEN', 'Bio-Bananen', 1.79)], 4.78)
    await withFakeOpenAI(
      (model) => (model === 'gpt-6.2-astra' ? second : first),
      async () => {
        const [photoId] = await runPhotos('kosten-n.jpg')
        expect(usageRows("photo_id = ? AND kind IN ('read', 'reread')", photoId!)).toEqual([
          terraRow(photoId!),
          usageRow(
            'reread',
            'gpt-6.2-astra',
            { photo_id: photoId },
            { input_tokens: 3000, cache_read_tokens: 0, cache_write_tokens: 0, output_tokens: 2000, reasoning_tokens: 1500 },
            COST.astra,
          ),
        ])
        expect(await apiCost(receiptOf(photoId!))).toMatchObject({ readMicroUsd: COST.terra, rereadMicroUsd: COST.astra, classifyMicroUsd: COST.luna + COST.decide })
      },
    )
    await withFakeOpenAI(
      (model) => (model === 'gpt-6.2-astra' ? null : first),
      async () => {
        const [photoId] = await runPhotos('kosten-n2.jpg')
        expect(photoStatus(photoId!)).toBe('done')
        expect(usageRows("photo_id = ? AND kind = 'reread'", photoId!)).toEqual([usageRow('reread', 'gpt-6.2-astra', { photo_id: photoId }, { failed: 1 }, null)])
        expect(await apiCost(receiptOf(photoId!))).toMatchObject({ rereadMicroUsd: 0, unknownCount: 1, totalMicroUsd: COST.terra + COST.luna + COST.decide })
      },
    )
  })

  it('behält die Kosten eines Fotos ohne Bon nach dem Löschen in der Gesamtsumme', async () => {
    await withFakeOpenAI(
      () => NOT_A_RECEIPT,
      async () => {
        const before = await getJson<ApiCostSummary>('/api-cost')
        const [photoId] = await runPhotos('kosten-kein-bon.jpg')
        expect(photoStatus(photoId!)).toBe('error')
        expect(usageRows('photo_id = ?', photoId!)).toEqual([terraRow(photoId!)])
        const res = await api.request(`/photos/${photoId}`, { method: 'DELETE' })
        expect(res.status).toBe(200)
        const orphan = db.prepare("SELECT photo_id, receipt_id, cost_micro_usd FROM ai_usage WHERE kind = 'read' ORDER BY id DESC LIMIT 1").get()
        expect(orphan).toEqual({ photo_id: null, receipt_id: null, cost_micro_usd: COST.terra })
        const after = await getJson<ApiCostSummary>('/api-cost')
        expect(after.totalMicroUsd - before.totalMicroUsd).toBe(COST.terra)
        expect(after.periodMicroUsd - before.periodMicroUsd).toBe(COST.terra)
        // keinem Bon zugeordnet: zählt nicht im Ø pro Bon
        expect(after.periodReceipts).toBe(before.periodReceipts)
      },
    )
  })

  it('„Sonstiges neu prüfen“ hängt am Bon; Zusammenführen zieht alles mit, Trennen nimmt die Fotos mit', async () => {
    const other = await categoryId('sonstiges')
    await withFakeOpenAI(
      () => fakeReceipt(`Kostenmarkt ${crypto.randomUUID().slice(0, 4)}`, [fakeLine('BIO BANANEN', 'Bio-Bananen', 1.79), fakeLine('H-MILCH', 'H-Milch', 1.15)], 2.94),
      async () => {
        const [photoA] = await runPhotos('kosten-m1.jpg')
        const [photoB] = await runPhotos('kosten-m2.jpg')
        const a = receiptOf(photoA!)
        const b = receiptOf(photoB!)
        expect(a).not.toBe(b)
        // Zustand wie vor dem neuen Kategorien-Set: das Modell hatte „Sonstiges“ vergeben
        db.prepare("UPDATE items SET category_id = ?, category_source = 'model' WHERE photo_id = ? AND raw_text = 'H-MILCH'").run(other, photoA!)
        await send('POST', '/review/recheck-other', {})
        expect(usageRows('receipt_id = ?', a)).toEqual([lunaRow({ receipt_id: a }), decideRow({ receipt_id: a })])
        const costA = await apiCost(a)
        expect(costA.calls.filter((c) => c.photoId === null).map((c) => c.kind).sort()).toEqual(['classify', 'decide'])
        expect(costA.totalMicroUsd).toBe(COST.terra + 2 * (COST.luna + COST.decide))

        // a an b anhängen: Foto-Zeilen folgen dem Foto, die Bon-Zeilen zieht mergeReceipts mit
        await send('POST', `/receipts/${a}/merge`, { intoReceiptId: b })
        expect(usageRows('receipt_id = ?', b)).toEqual([lunaRow({ receipt_id: b }), decideRow({ receipt_id: b })])
        const merged = await apiCost(b)
        expect(merged.totalMicroUsd).toBe(costA.totalMicroUsd + COST.terra + COST.luna + COST.decide)
        expect(merged.calls.length).toBe(costA.calls.length + 3)

        // wieder trennen: das Foto nimmt Lesen und Einordnen mit, „Sonstiges neu prüfen“ bleibt am Bon
        const { receiptId: split } = await send<{ receiptId: number }>('POST', `/receipts/${b}/split`, { photoId: photoA })
        expect((await apiCost(split)).totalMicroUsd).toBe(COST.terra + COST.luna + COST.decide)
        expect((await apiCost(b)).totalMicroUsd).toBe(COST.terra + 2 * (COST.luna + COST.decide))
      },
    )
  })

  it('Summen der Auswertung: gesamt, im Zeitraum (Tag des Aufrufs) und Ø pro Bon mit Aufzeichnung', async () => {
    const all = db.prepare('SELECT coalesce(sum(cost_micro_usd), 0) AS cost, count(*) AS calls, sum(cost_micro_usd IS NULL) AS unknown FROM ai_usage').get() as {
      cost: number
      calls: number
      unknown: number
    }
    const day = today()
    const s = await getJson<ApiCostSummary>(`/api-cost?from=${day}&to=${day}`)
    expect(s).toMatchObject({ from: day, to: day, since: day, totalMicroUsd: all.cost, periodMicroUsd: all.cost, periodCalls: all.calls, periodUnknown: all.unknown })
    const attributed = db
      .prepare(
        `SELECT count(DISTINCT r) AS n, coalesce(sum(c), 0) AS cost FROM (
           SELECT CASE WHEN u.photo_id IS NOT NULL THEN p.receipt_id ELSE u.receipt_id END AS r, u.cost_micro_usd AS c
           FROM ai_usage u LEFT JOIN photos p ON p.id = u.photo_id) WHERE r IS NOT NULL`,
      )
      .get() as { n: number; cost: number }
    expect(s.periodReceipts).toBe(attributed.n)
    expect(s.perReceiptMicroUsd).toBe(Math.round(attributed.cost / attributed.n))

    const yesterday = addDays(day, -1)
    expect(await getJson<ApiCostSummary>(`/api-cost?from=${yesterday}&to=${yesterday}`)).toMatchObject({
      totalMicroUsd: all.cost,
      periodMicroUsd: 0,
      periodCalls: 0,
      periodReceipts: 0,
      perReceiptMicroUsd: null,
    })
    expect((await api.request(`/api-cost?from=${day}&to=${yesterday}`)).status).toBe(400)
  })

  it('zeigt alte Bons als „vor der Kostenerfassung gelesen“', async () => {
    const [photoId] = await runPhotos('bon.jpg')
    // wie ein Foto, das ein echtes Modell vor der Kostenerfassung gelesen hat
    db.prepare("UPDATE photos SET read_model = 'gpt-6.1-terra' WHERE id = ?").run(photoId!)
    expect(await apiCost(receiptOf(photoId!))).toMatchObject({ calls: [], totalMicroUsd: 0, unrecordedPhotos: 1 })
    expect((await api.request('/receipts/999999/api-cost')).status).toBe(404)
  })
})

// ---- Zu viele Anfragen und andere vorübergehende Fehler ---------------------------------------------
// Wiederholt wird im AI SDK (`maxRetries` = MODEL_RETRIES in ai.ts); `retry-after-ms` hält die Tests schnell.

describe('Zu viele Anfragen (429) und andere vorübergehende Fehler', () => {
  const okRead = () => fakeReceipt('Wiederholmarkt', [fakeLine('BIO BANANEN', 'Bio-Bananen', 1.79), fakeLine('VOLLKORNBROT', 'Vollkornbrot', 2.29)], 4.08)
  const readRequests = (fake: FakeOpenAI) => fake.requests.filter((r) => r.body?.model === 'gpt-6.1-terra').length

  it('wartet bei 429 die genannte Zeit, versucht es erneut und erfasst die Kosten des gelungenen Aufrufs', async () => {
    let n = 0
    await withFakeOpenAI(
      () => (++n <= 2 ? httpError(429, { 'retry-after-ms': '150' }) : okRead()),
      async (fake) => {
        const started = performance.now()
        const [photoId] = await runPhotos('wiederholt-429.jpg')
        // zweimal 150 ms gewartet, wie vom Anbieter verlangt (nur eine Untergrenze: kein Flackern)
        expect(performance.now() - started).toBeGreaterThanOrEqual(290)
        expect(photoStatus(photoId!)).toBe('done')
        expect(readRequests(fake)).toBe(3)
        // abgelehnte Versuche liefern keine Tokens; erfasst ist der Aufruf mit seinen Tokens, einmal
        expect(usageRows("photo_id = ? AND kind = 'read'", photoId!)).toEqual([terraRow(photoId!)])
      },
    )
  })

  it('scheitert erst nach vier Versuchen; das Foto zeigt eine verständliche Meldung, „Neu lesen“ geht danach', async () => {
    let fail = true
    await withFakeOpenAI(
      () => (fail ? httpError(429, { 'retry-after-ms': '0' }) : okRead()),
      async (fake) => {
        const [photoId] = await runPhotos('immer-429.jpg')
        expect(photoStatus(photoId!)).toBe('error')
        expect(db.prepare('SELECT error FROM photos WHERE id = ?').get(photoId!)).toEqual({
          error: 'Fehler beim Lesen: Zu viele Anfragen oder Guthaben aufgebraucht (4 Versuche)',
        })
        expect(readRequests(fake)).toBe(4)
        expect(usageRows('photo_id = ?', photoId!)).toEqual([usageRow('read', 'gpt-6.1-terra', { photo_id: photoId }, { failed: 1 }, null)])

        fail = false
        await send('POST', `/photos/${photoId}/retry`, {})
        await workerIdle()
        expect(photoStatus(photoId!)).toBe('done')
      },
    )
  })

  it('wiederholt auch bei 503 und beim Einordnen (Sprachmodell und Decisions); aufgebrauchtes Guthaben heißt so', async () => {
    let read503 = 1
    let luna500 = 1
    let decide429 = 1
    await withFakeOpenAI(
      () => (read503-- > 0 ? httpError(503, { 'retry-after-ms': '0' }) : okRead()),
      async (fake) => {
        const [photoId] = await runPhotos('wiederholt-503.jpg')
        expect(photoStatus(photoId!)).toBe('done')
        expect(readRequests(fake)).toBe(2)
        expect(fake.requests.filter((r) => r.path === '/v1/decisions').length).toBe(2)
        const cats = db.prepare('SELECT category_id FROM items WHERE photo_id = ? ORDER BY line_no').all(photoId!)
        expect(cats).toEqual([{ category_id: await categoryId('obst-gemuese') }, { category_id: await categoryId('backwaren') }])
        expect(usageRows('photo_id = ?', photoId!)).toEqual([lunaRow({ photo_id: photoId }), decideRow({ photo_id: photoId }), terraRow(photoId!)])
      },
      (req) => {
        if (req.path === '/v1/decisions' && decide429-- > 0) return httpError(429, { 'retry-after-ms': '0' })
        if (req.body?.model === 'gpt-6-luna' && req.path === '/v1/responses' && luna500-- > 0) return httpError(500, { 'retry-after-ms': '0' })
        return null
      },
    )
    await withFakeOpenAI(
      () => httpError(429, { 'retry-after-ms': '0' }, 'insufficient_quota'),
      async () => {
        const [photoId] = await runPhotos('kein-guthaben.jpg')
        expect(db.prepare('SELECT status, error FROM photos WHERE id = ?').get(photoId!)).toEqual({
          status: 'error',
          error: 'Fehler beim Lesen: Guthaben beim Anbieter aufgebraucht (4 Versuche)',
        })
      },
    )
  })
})

describe('Gesundheit und Produktart (PLAN.md Abschnitt 15)', () => {
  const health = (photoId: number) =>
    db.prepare('SELECT raw_text, health, health_source, product_type FROM items WHERE photo_id = ? AND kind = ? ORDER BY line_no').all(photoId, 'item') as Array<{
      raw_text: string
      health: string | null
      health_source: string | null
      product_type: string | null
    }>

  it('kommen im selben Einordnen mit (Mock); „Ignoriert“ ändert nur die Gesundheits-Zahlen', async () => {
    const [photoId] = await runPhotos('gesund.jpg')
    const rows = health(photoId!)
    expect(rows.map((r) => [r.raw_text, r.health, r.health_source])).toEqual([
      ['BIO BANANEN', 'preferred', 'model'],
      ['H-MILCH 3,5%', 'preferred', 'model'],
      ['SCHOKOLADE ZARTB.', 'not_preferred', 'model'],
      ['CHIPS PAPRIKA', 'not_preferred', 'model'],
      ['COLA 1,5L', 'not_preferred', 'model'],
      ['BIER PILS 0,5L', 'not_preferred', 'model'],
      ['BABYBREI APFEL', 'ignored', 'model'],
      ['ZAHNCREME', 'ignored', 'model'],
      ['VOLLKORNBROT', 'preferred', 'model'],
    ])
    expect(rows.every((r) => r.product_type)).toBe(true)

    const day = today()
    const before = await getJson<StatsResponse>(`/stats?from=${day}&to=${day}`)
    const h = await getJson<HealthResponse>(`/health?from=${day}&to=${day}`)
    expect(h.totals).toEqual(before.health)
    const sum = h.totals.preferredCents + h.totals.notPreferredCents + h.totals.ignoredCents + h.totals.uncertainCents + h.totals.openCents
    expect(sum).toBe(before.totalCents)

    const choc = (db.prepare("SELECT id FROM items WHERE photo_id = ? AND raw_text = 'SCHOKOLADE ZARTB.'").get(photoId!) as { id: number }).id
    const item = await send<Item>('PATCH', `/items/${choc}`, { health: 'ignored' })
    expect(item).toMatchObject({ health: 'ignored', healthSource: 'user', categoryId: await categoryId('suesses-snacks') })
    const after = await getJson<StatsResponse>(`/stats?from=${day}&to=${day}`)
    expect({ ...after, health: null }).toEqual({ ...before, health: null })
    expect(after.health.ignoredCents).toBe(before.health.ignoredCents + 115)
    expect(after.health.notPreferredCents).toBe(before.health.notPreferredCents - 115)
    // gemerkt: die Regel kennt nur die Gesundheit, ein neuer Kauf übernimmt sie vor dem Modell
    const key = (db.prepare('SELECT rule_key FROM items WHERE id = ?').get(choc) as { rule_key: string }).rule_key
    expect(db.prepare('SELECT category_id, health FROM rules WHERE rule_key = ?').get(key)).toEqual({ category_id: null, health: 'ignored' })
    const [again] = await runPhotos('gesund-2.jpg')
    const repeated = health(again!).find((r) => r.raw_text === 'SCHOKOLADE ZARTB.')!
    expect(repeated).toMatchObject({ health: 'ignored', health_source: 'rule' })
    // die Kategorie kam trotzdem vom Modell
    expect(db.prepare("SELECT category_id FROM items WHERE photo_id = ? AND raw_text = 'SCHOKOLADE ZARTB.'").get(again!)).toEqual({
      category_id: await categoryId('suesses-snacks'),
    })
    await send('PATCH', `/items/${choc}`, { health: 'gesund' }, 400)
    const discount = (db.prepare("SELECT id FROM items WHERE photo_id = ? AND kind = 'discount'").get(photoId!) as { id: number }).id
    await send('PATCH', `/items/${discount}`, { health: 'preferred' }, 400)
  })

  it('nachtragen: ein Aufruf je Bon, nur leere Felder, Kategorien bleiben; Kosten am Bon', async () => {
    await withFakeOpenAI(
      () => fakeReceipt('Nachtragmarkt', [fakeLine('BIO BANANEN', 'Bio-Bananen', 1.79), fakeLine('CHIPS PAPRIKA', 'Chips', 1.99)], 3.78),
      async () => {
        const [photoId] = await runPhotos('nachtragen.jpg')
        expect(health(photoId!).map((r) => [r.health, r.product_type])).toEqual([
          ['preferred', 'Art BIO BANANEN'],
          ['not_preferred', 'Art CHIPS PAPRIKA'],
        ])
        const receiptId = receiptOf(photoId!)
        const categories = db.prepare('SELECT id, category_id FROM items WHERE photo_id = ? ORDER BY id').all(photoId!)
        // wie ein Bon von vor dem Einbau
        db.prepare('UPDATE items SET health = NULL, health_source = NULL, product_type = NULL WHERE photo_id = ?').run(photoId!)
        const review = await getJson<ReviewResponse>('/review')
        expect(review.healthMissing.receipts).toBeGreaterThanOrEqual(1)
        const started = await send<HealthFillStatus>('POST', '/health/fill', {})
        expect(started.job).toMatchObject({ running: true, total: review.healthMissing.receipts, finished: 0 })
        await healthFill.idle()
        const result = (await getJson<HealthFillStatus>('/health/fill')).job!
        expect(result).toMatchObject({ running: false, failed: 0, finished: review.healthMissing.receipts, costIncomplete: false })
        expect(result.receipts.find((r) => r.receiptId === receiptId)).toMatchObject({
          merchant: 'Nachtragmarkt',
          state: 'done',
          items: 2,
          rated: 2,
          uncertain: 0,
          costMicroUsd: COST.luna,
        })
        expect(health(photoId!).map((r) => [r.health, r.health_source, r.product_type])).toEqual([
          ['preferred', 'model', 'Art BIO BANANEN'],
          ['not_preferred', 'model', 'Art CHIPS PAPRIKA'],
        ])
        expect(db.prepare('SELECT id, category_id FROM items WHERE photo_id = ? ORDER BY id').all(photoId!)).toEqual(categories)
        expect(usageRows('receipt_id = ? AND photo_id IS NULL', receiptId)).toEqual([lunaRow({ receipt_id: receiptId })])
        expect((await getJson<ReviewResponse>('/review')).healthMissing).toEqual({ receipts: 0, items: 0, estimateMicroUsd: null })
      },
    )
  })
})

describe('Unsichere Einstufungen in der Prüfliste (PLAN.md Abschnitt 15)', () => {
  const rowsOf = (photoId: number) =>
    db
      .prepare(
        `SELECT raw_text, category_id, suggested_category_id, health, health_source, suggested_health, health_confidence
         FROM items WHERE photo_id = ? AND kind = 'item' ORDER BY line_no`,
      )
      .all(photoId) as Array<{
      raw_text: string
      category_id: number | null
      suggested_category_id: number | null
      health: string | null
      health_source: string | null
      suggested_health: string | null
      health_confidence: number | null
    }>
  const idOf = (photoId: number, raw: string) => (db.prepare('SELECT id FROM items WHERE photo_id = ? AND raw_text = ?').get(photoId, raw) as { id: number }).id

  it('Grenzfälle bleiben offen mit Vorschlag; eine Karte je Bon-Text; der Zähler zählt jede Position einmal', async () => {
    const [photoId] = await runPhotos('grenzfall.jpg')
    const backwaren = await categoryId('backwaren')
    expect(rowsOf(photoId!).map((r) => [r.raw_text, r.category_id === null, r.health, r.suggested_health])).toEqual([
      ['FRUCHTJOGHURT ERDB.', false, null, 'preferred'],
      ['NUSSSCHNECKE', false, null, 'not_preferred'],
      // vermuteter Name: Kategorie und Gesundheit offen, obwohl die Gesundheit sonst sicher genug wäre
      ['BACKW.MIX 4ST', true, null, 'preferred'],
      ['KNUSPERMUESLI', false, null, 'preferred'],
      ['BIO BANANEN', false, 'preferred', null],
      ['H-MILCH 3,5%', false, 'preferred', null],
    ])
    expect(rowsOf(photoId!)[2]).toMatchObject({ suggested_category_id: backwaren, health_confidence: 0.6 })
    // Bon-Liste: „4 offen“ – jede Position einmal, auch wenn Kategorie und Gesundheit offen sind
    expect(await getJson<ReceiptDetail>(`/receipts/${receiptOf(photoId!)}`)).toMatchObject({ unclassifiedCount: 1, openCount: 4 })

    const review = await getJson<ReviewResponse>('/review')
    const receiptId = receiptOf(photoId!)
    const mine = review.groups.filter((g) => g.items.some((i) => i.receiptId === receiptId))
    expect(mine.map((g) => g.items[0]!.rawText).sort()).toEqual(['BACKW.MIX 4ST', 'FRUCHTJOGHURT ERDB.', 'KNUSPERMUESLI', 'NUSSSCHNECKE'])
    const mix = mine.find((g) => g.items[0]!.rawText === 'BACKW.MIX 4ST')!.items[0]!
    expect(mix).toMatchObject({ categoryId: null, suggestedCategoryId: backwaren, health: null, suggestedHealth: 'preferred', healthConfidence: 0.6 })
    const positions = review.groups.reduce((n, g) => n + g.items.length, 0)
    expect(review.openCount).toBe(positions + review.links.length + review.receipts.length)
    const all = review.groups.flatMap((g) => g.items)
    expect(review.categoryOpenCount).toBe(all.filter((i) => i.categoryId === null).length)
    expect(review.healthOpenCount).toBe(all.filter((i) => i.health === null && i.suggestedHealth !== null).length)

    // Gesundheit übernehmen: Summe und Kategorien bleiben, nur die Gesundheit ändert sich
    const day = today()
    const before = await getJson<StatsResponse>(`/stats?from=${day}&to=${day}`)
    const yogurt = idOf(photoId!, 'FRUCHTJOGHURT ERDB.')
    await send('POST', '/review/assign', { itemIds: [yogurt], health: 'not_preferred' })
    const after = await getJson<StatsResponse>(`/stats?from=${day}&to=${day}`)
    expect({ ...after, health: null }).toEqual({ ...before, health: null })
    expect(after.health.uncertainCents).toBe(before.health.uncertainCents - 49)
    expect(after.health.notPreferredCents).toBe(before.health.notPreferredCents + 49)
    expect(db.prepare('SELECT health, health_source, suggested_health FROM items WHERE id = ?').get(yogurt)).toEqual({
      health: 'not_preferred',
      health_source: 'user',
      suggested_health: null,
    })
    // gemerkt: ein neuer Kauf übernimmt die Regel statt des unsicheren Vorschlags
    const [again] = await runPhotos('grenzfall-2.jpg')
    expect(rowsOf(again!)[0]).toMatchObject({ health: 'not_preferred', health_source: 'rule', suggested_health: null })

    // beides offen: erst die Kategorie, dann bleibt die Karte für die Gesundheit
    const mixId = idOf(photoId!, 'BACKW.MIX 4ST')
    await send('POST', '/review/assign', { itemIds: [mixId], categoryId: backwaren })
    let item = (await getJson<ReviewResponse>('/review')).groups.flatMap((g) => g.items).find((i) => i.id === mixId)
    expect(item).toMatchObject({ categoryId: backwaren, health: null, suggestedHealth: 'preferred' })
    await send('POST', '/review/assign', { itemIds: [mixId], health: 'not_preferred', remember: false })
    item = (await getJson<ReviewResponse>('/review')).groups.flatMap((g) => g.items).find((i) => i.id === mixId)
    expect(item).toBeUndefined()
    expect(db.prepare('SELECT health FROM rules WHERE rule_key = (SELECT rule_key FROM items WHERE id = ?)').get(mixId)).toEqual({ health: null })

    await send('POST', '/review/assign', { itemIds: [mixId] }, 400)
    await send('POST', '/review/assign', { itemIds: [mixId], categoryId: backwaren, health: 'preferred' }, 400)
    const discount = (db.prepare("SELECT id FROM items WHERE kind = 'discount' LIMIT 1").get() as { id: number }).id
    await send('POST', '/review/assign', { itemIds: [discount], health: 'preferred' }, 400)
  })

  it('ausgeschlossene Positionen und ganz ausgeschlossene Bons erscheinen auch mit offener Gesundheit nicht', async () => {
    const [photoId] = await runPhotos('grenzfall-aus.jpg')
    const receiptId = receiptOf(photoId!)
    const snail = idOf(photoId!, 'NUSSSCHNECKE')
    await send('PATCH', `/items/${snail}`, { excluded: true })
    const ids = async () =>
      (await getJson<ReviewResponse>('/review')).groups
        .flatMap((g) => g.items)
        .filter((i) => i.receiptId === receiptId)
        .map((i) => i.rawText)
    expect((await ids()).includes('NUSSSCHNECKE')).toBe(false)
    expect((await ids()).length).toBeGreaterThan(0)
    await send('PATCH', `/receipts/${receiptId}`, { excluded: true })
    expect(await ids()).toEqual([])
  })

  it('nachtragen: Unsicheres bleibt offen mit Vorschlag und liegt in der Prüfliste', async () => {
    await withFakeOpenAI(
      () => fakeReceipt('Grenzmarkt', [fakeLine('BIO BANANEN', 'Bio-Bananen', 1.79), fakeLine('FRUCHTJOGHURT', 'Fruchtjoghurt', 0.49)], 2.28),
      async () => {
        const [photoId] = await runPhotos('grenz-nachtragen.jpg')
        expect(rowsOf(photoId!).map((r) => [r.health, r.suggested_health, r.health_confidence])).toEqual([
          ['preferred', null, 0.95],
          [null, 'preferred', 0.6],
        ])
        db.prepare('UPDATE items SET health = NULL, health_source = NULL, suggested_health = NULL, health_confidence = NULL, product_type = NULL WHERE photo_id = ?').run(
          photoId!,
        )
        await send<HealthFillStatus>('POST', '/health/fill', {})
        await healthFill.idle()
        expect((await getJson<HealthFillStatus>('/health/fill')).job).toMatchObject({ running: false, failed: 0, uncertain: 1 })
        expect(rowsOf(photoId!).map((r) => [r.health, r.suggested_health])).toEqual([
          ['preferred', null],
          [null, 'preferred'],
        ])
        const review = await getJson<ReviewResponse>('/review')
        expect(review.groups.flatMap((g) => g.items).some((i) => i.photoId === photoId && i.rawText === 'FRUCHTJOGHURT' && i.suggestedHealth === 'preferred')).toBe(true)
        expect(review.healthMissing.items).toBe(0)
      },
    )
  })
})

// ---- Teile langer Bons zusammensetzen (PLAN.md Abschnitt 19) ----------------------------------------

type PartLine = [text: string, cents: number]

/** Erfundener Teil eines langen Bons: mit oder ohne Kopf und Summe; Preise in Cent. */
function partReading(lines: PartLine[], opts: { header: boolean; totalCents: number | null; merchant?: string | null }): Extraction {
  const [y, m, d] = today().split('-')
  return {
    ...reading([]),
    hasHeader: opts.header,
    hasTotal: opts.totalCents !== null,
    total: opts.totalCents === null ? null : opts.totalCents / 100,
    merchant: opts.merchant === undefined ? 'Testmarkt Teile' : opts.merchant,
    dateText: opts.totalCents === null ? null : `${d}.${m}.${y}`,
    date: opts.totalCents === null ? null : today(),
    dateStatus: opts.totalCents === null ? 'missing' : 'ok',
    time: null,
    lines: lines.map(([rawText, cents]) => ({
      kind: 'item' as const,
      rawText,
      name: rawText,
      nameSource: 'printed' as const,
      quantity: null,
      price: cents / 100,
      textStatus: 'ok' as const,
      priceStatus: 'ok' as const,
      belongsTo: null,
      appliesToReceipt: false,
      note: null,
    })),
  }
}

let partCounter = 0
/**
 * Langer Bon in zwei Teilen mit eigenen Texten (sonst passten Teile anderer Tests über Uploads hinweg):
 * oben 5 Zeilen mit Kopf, unten `overlap` Zeilen Wiederholung plus 3 neue und die Summe.
 */
function longBon(overlap: number, opts: { misreadPrice?: boolean; delayMs?: { top?: number; bottom?: number } } = {}) {
  const n = ++partCounter
  const tag = `T${n}`
  const top: PartLine[] = [1, 2, 3, 4, 5].map((i) => [`${tag} OBEN ARTIKEL ${'ABCDE'[i - 1]}`, 100 * i + n])
  const fresh: PartLine[] = [6, 7, 8].map((i) => [`${tag} UNTEN ARTIKEL ${'FGH'[i - 6]}`, 100 * i + n])
  const repeated = top.slice(top.length - overlap).map(([t, c], i): PartLine => [t, opts.misreadPrice && i === 0 ? c + 10 : c])
  const total = [...top, ...fresh].reduce((s, [, c]) => s + c, 0)
  storeReading(`oben${n}`, partReading(top, { header: true, totalCents: null }), opts.delayMs?.top)
  storeReading(`unten${n}`, partReading([...repeated, ...fresh], { header: false, totalCents: total }), opts.delayMs?.bottom)
  return { total, files: { top: `lesung-oben${n}.jpg`, bottom: `lesung-unten${n}.jpg` } }
}

const photosOf = (receiptId: number) =>
  (db.prepare('SELECT id FROM photos WHERE receipt_id = ? ORDER BY position').all(receiptId) as Array<{ id: number }>).map((p) => p.id)
const hiddenOf = (receiptId: number) => (db.prepare('SELECT count(*) AS n FROM items WHERE receipt_id = ? AND overlap = 1').get(receiptId) as { n: number }).n
const suggestions = () => getJson<PartLink[]>('/links?status=suggested')

describe('Teile langer Bons zusammensetzen', () => {
  it('setzt den unteren Teil vor dem oberen hochgeladen richtig herum zusammen, auch mit einem fremden Foto dazwischen', async () => {
    const bon = longBon(2)
    const out = await upload([{ name: bon.files.bottom }, { name: 'bon.jpg' }, { name: bon.files.top }])
    const [bottom, , top] = out.photoIds
    const receiptId = receiptOf(top!)
    expect(receiptOf(bottom!)).toBe(receiptId)
    // es bleibt der ältere Bon (der des unteren Teils), oben steht der Teil mit Kopf
    expect(photosOf(receiptId)).toEqual([top!, bottom!])
    const detail = await getJson<ReceiptDetail>(`/receipts/${receiptId}`)
    expect(detail).toMatchObject({ status: 'ok', printedTotalCents: bon.total, itemsTotalCents: bon.total })
    expect(hiddenOf(receiptId)).toBe(2)
    expect(detail.composition.photoIds).toEqual([top!, bottom!])
    expect(detail.composition.seams).toEqual([
      expect.objectContaining({
        upperPhotoId: top!,
        lowerPhotoId: bottom!,
        origin: 'auto',
        strength: 'sure',
        reasons: expect.arrayContaining(['header_top', 'total_bottom', 'same_merchant', 'same_upload']),
      }),
    ])
    expect(detail.composition.seams[0]!.pairs.map((p) => [p.upper.lineNo, p.lower.lineNo, p.exact])).toEqual([
      [3, 0, true],
      [4, 1, true],
    ])
    // Der untere Teil stand zuerst allein: nicht wegen der Summe nachgelesen (sie gilt für Zeilen oben).
    expect(detail.photos.map((p) => p.reading.rereadModel)).toEqual([null, null])
    const links = await getJson<PartLink[]>('/links?status=auto')
    expect(links.find((l) => l.lower.photoId === bottom)).toMatchObject({ status: 'auto', matchedLines: 2, sumCheck: { differenceCents: 0, hiddenLines: 2 } })
  })

  it('reiht nach Aufnahmezeit ein: rückwärts hochgeladen, mit Dateidatum', async () => {
    const bon = longBon(3)
    const t = Date.parse('2026-10-20T08:00:00Z')
    const out = await upload([
      { name: bon.files.bottom, lastModified: t + 20_000 },
      { name: bon.files.top, lastModified: t },
    ])
    const rows = db.prepare('SELECT id, seq, prev_photo_id FROM photos WHERE id IN (?, ?) ORDER BY seq').all(...out.photoIds) as Array<{
      id: number
      seq: number
      prev_photo_id: number | null
    }>
    // photoIds bleiben in Upload-Reihenfolge, eingereiht wird der obere Teil zuerst
    expect(rows.map((r) => r.id)).toEqual([out.photoIds[1]!, out.photoIds[0]!])
    expect(rows[1]!.prev_photo_id).toBe(out.photoIds[1]!)
    expect(receiptOf(out.photoIds[0]!)).toBe(receiptOf(out.photoIds[1]!))
    expect(hiddenOf(receiptOf(out.photoIds[0]!))).toBe(3)
  })

  it('verbindet Teile über Uploads hinweg; ein noch einmal hochgeladener Teil wird zum Duplikat statt angehängt', async () => {
    const bon = longBon(2)
    const [top] = (await upload([{ name: bon.files.top }])).photoIds
    const [bottom] = (await upload([{ name: bon.files.bottom }])).photoIds
    const receiptId = receiptOf(top!)
    expect(photosOf(receiptId)).toEqual([top!, bottom!])
    const again = await upload([{ name: bon.files.bottom.replace('.jpg', '_2.jpg') }])
    const copy = receiptOf(again.photoIds[0]!)
    expect(copy).not.toBe(receiptId)
    expect(await summaryOf(copy)).toMatchObject({ duplicateOf: receiptId, counted: false })
  })

  it('hängt ohne gemeinsame Zeile nicht mehr an, auch wenn oben die Summe fehlt; „Fortsetzung“ hängt trotzdem an', async () => {
    const n = ++partCounter
    storeReading(`ohne${n}a`, partReading([[`T${n} BROT`, 199], [`T${n} BUTTER`, 249]], { header: true, totalCents: null, merchant: 'Laden A' }))
    storeReading(`ohne${n}b`, partReading([[`T${n} KAESE`, 349]], { header: false, totalCents: 797, merchant: null }))
    const auto = await upload([{ name: `lesung-ohne${n}a.jpg` }, { name: `lesung-ohne${n}b.jpg` }])
    expect(receiptOf(auto.photoIds[0]!)).not.toBe(receiptOf(auto.photoIds[1]!))
    expect((await suggestions()).some((l) => l.upper.photoId === auto.photoIds[0])).toBe(false)

    const batch = crypto.randomUUID()
    const first = addPhoto(`lesung-ohne${n}a_2.jpg`, 'queued', batch, 0)
    const second = addPhoto(`lesung-ohne${n}b_2.jpg`, 'queued', batch, 1, first)
    db.prepare("UPDATE photos SET hint = 'continue' WHERE id = ?").run(second)
    wakeWorker()
    await workerIdle()
    expect(receiptOf(second)).toBe(receiptOf(first))
    const seam = (await getJson<ReceiptDetail>(`/receipts/${receiptOf(first)}`)).composition.seams[0]!
    expect(seam).toMatchObject({ origin: 'user_no_overlap', pairs: [], reasons: expect.arrayContaining(['continue_hint']) })
  })

  it('schlägt bei nur einer gleichen Zeile vor; „Prüfen“ zählt den Vorschlag; Bestätigen setzt richtig herum zusammen', async () => {
    const bon = longBon(1)
    const out = await upload([{ name: bon.files.bottom }, { name: bon.files.top }])
    const [bottom, top] = out.photoIds
    expect(receiptOf(top!)).not.toBe(receiptOf(bottom!))
    const before = await getJson<ReviewResponse>('/review')
    const link = before.joins.find((l) => l.upper.photoId === top && l.lower.photoId === bottom)!
    expect(link).toMatchObject({
      status: 'suggested',
      strength: 'weak',
      matchedLines: 1,
      upper: { receiptId: receiptOf(top!), imageUrl: urlOf(top!), previewUrl: urlOf(top!, 'preview'), printedTotalCents: null },
      lower: { receiptId: receiptOf(bottom!), printedTotalCents: bon.total },
      sumCheck: { printedCents: bon.total, linesCents: bon.total, differenceCents: 0, hiddenLines: 1 },
    })
    expect(link.reasons).toEqual(expect.arrayContaining(['header_top', 'total_bottom', 'same_merchant', 'same_upload']))
    expect(link.pairs).toEqual([{ upper: expect.objectContaining({ lineNo: 4 }), lower: expect.objectContaining({ lineNo: 0 }), exact: true, sameText: true, samePrice: true }])
    expect((await getJson<ReceiptDetail>(`/receipts/${receiptOf(top!)}`)).composition.suggestedLinkIds).toEqual([link.id])

    const older = Math.min(receiptOf(top!), receiptOf(bottom!))
    const { receiptId } = await send<{ receiptId: number }>('POST', `/links/${link.id}/confirm`, {})
    expect(receiptId).toBe(older)
    expect(photosOf(receiptId)).toEqual([top!, bottom!])
    expect(await summaryOf(receiptId)).toMatchObject({ status: 'ok', itemsTotalCents: bon.total })
    const after = await getJson<ReviewResponse>('/review')
    expect(after.joins.some((l) => l.id === link.id)).toBe(false)
    // Der Vorschlag zählt nicht mehr; dazu fallen die doppelte Zeile und „Datum fehlt“ des oberen Teils weg.
    expect(after.joins.length).toBe(before.joins.length - 1)
    expect(after.openCount).toBeLessThan(before.openCount)
    const seam = (await getJson<ReceiptDetail>(`/receipts/${receiptId}`)).composition.seams[0]!
    expect(seam).toMatchObject({ linkId: link.id, origin: 'user', strength: 'weak' })
    // schon zusammengesetzt: kein zweites Mal
    await send('POST', `/links/${link.id}/confirm`, {}, 400)
  })

  it('schlägt bei einem anders gelesenen Preis in kurzer Überlappung vor; ab 8 Zeilen wird trotzdem zusammengesetzt', async () => {
    const short = longBon(3, { misreadPrice: true })
    const out = await upload([{ name: short.files.top }, { name: short.files.bottom }])
    expect(receiptOf(out.photoIds[0]!)).not.toBe(receiptOf(out.photoIds[1]!))
    const link = (await suggestions()).find((l) => l.lower.photoId === out.photoIds[1])!
    expect(link).toMatchObject({ strength: 'weak', matchedLines: 2 })
    expect(link.pairs.map((p) => p.exact)).toEqual([false, true, true])

    // langer Bon: 10 Zeilen Überlappung, eine davon mit anderem Preis
    const n = ++partCounter
    const top: PartLine[] = Array.from({ length: 12 }, (_, i): PartLine => [`T${n} LANG ARTIKEL ${String.fromCharCode(65 + i)}`, 101 + i * 37])
    const bottom: PartLine[] = [...top.slice(2).map(([t, c], i): PartLine => [t, i === 4 ? c + 10 : c]), [`T${n} LANG ENDE`, 333]]
    const total = top.reduce((s, [, c]) => s + c, 0) + 333
    storeReading(`lang${n}o`, partReading(top, { header: true, totalCents: null }))
    storeReading(`lang${n}u`, partReading(bottom, { header: false, totalCents: total }))
    const long = await upload([{ name: `lesung-lang${n}u.jpg` }, { name: `lesung-lang${n}o.jpg` }])
    const receiptId = receiptOf(long.photoIds[0]!)
    expect(receiptOf(long.photoIds[1]!)).toBe(receiptId)
    expect(hiddenOf(receiptId)).toBe(10)
    // Die Lesung oben bleibt: Summe stimmt.
    expect(await summaryOf(receiptId)).toMatchObject({ status: 'ok', itemsTotalCents: total })
    const seam = (await getJson<ReceiptDetail>(`/receipts/${receiptId}`)).composition.seams[0]!
    expect(seam.strength).toBe('sure')
    expect(seam.pairs.filter((p) => !p.exact).length).toBe(1)
  })

  it('„Zwei Einkäufe“: der Vorschlag kommt nie wieder; Bestätigen geht danach trotzdem', async () => {
    const bon = longBon(1)
    const out = await upload([{ name: bon.files.top }, { name: bon.files.bottom }])
    const link = (await suggestions()).find((l) => l.lower.photoId === out.photoIds[1])!
    await send('POST', `/links/${link.id}/reject`, {})
    expect((await suggestions()).some((l) => l.id === link.id)).toBe(false)
    expect((await getJson<PartLink[]>('/links?status=rejected')).find((l) => l.id === link.id)).toMatchObject({ status: 'rejected', decidedAt: expect.any(String) })
    // Eine neue Suche (wie nach jedem gelesenen Foto) findet das Paar nicht mehr.
    const parts = await import('./parts.ts')
    const again = parts.seamCandidates(db, parts.partOf(db, receiptOf(out.photoIds[0]!))!)
    expect(again.some((c) => c.lower.first.photoId === out.photoIds[1])).toBe(false)
    await send('POST', `/links/${link.id}/confirm`, {})
    expect(receiptOf(out.photoIds[0]!)).toBe(receiptOf(out.photoIds[1]!))
  })

  it('Trennen merkt die Nahtstelle als abgelehnt; sie wird nicht wieder automatisch verbunden', async () => {
    const bon = longBon(2)
    const out = await upload([{ name: bon.files.top }, { name: bon.files.bottom }])
    const receiptId = receiptOf(out.photoIds[0]!)
    expect(photosOf(receiptId)).toEqual(out.photoIds)
    const { receiptId: split } = await send<{ receiptId: number }>('POST', `/receipts/${receiptId}/split`, { photoId: out.photoIds[1] })
    expect(hiddenOf(receiptId) + hiddenOf(split)).toBe(0)
    expect((await getJson<PartLink[]>('/links?status=rejected')).some((l) => l.upper.photoId === out.photoIds[0] && l.lower.photoId === out.photoIds[1])).toBe(true)
    expect((await suggestions()).some((l) => l.lower.photoId === out.photoIds[1])).toBe(false)
    // Ein weiteres gelesenes Foto lässt die Suche laufen: Die getrennten Teile bleiben getrennt.
    await upload([{ name: 'bon.jpg' }])
    expect(receiptOf(out.photoIds[1]!)).toBe(split)
    expect(receiptOf(out.photoIds[0]!)).toBe(receiptId)
    const parts = await import('./parts.ts')
    expect(parts.seamCandidates(db, parts.partOf(db, split)!).some((c) => c.upper.receiptId === receiptId)).toBe(false)
  })

  it('Zusammenführen von Hand: die Vorschau erkennt die Richtung, der obere Teil kommt nach oben', async () => {
    const bon = longBon(2)
    const [topPhoto] = (await upload([{ name: bon.files.top }])).photoIds
    const top = receiptOf(topPhoto!)
    // unterer Teil als eigener Bon: das Paar ist abgelehnt, sonst würde er gleich angesetzt
    const bottomPhoto = addPhoto(bon.files.bottom.replace('.jpg', '_x.jpg'), 'queued')
    db.prepare("INSERT INTO part_links (upper_photo_id, lower_photo_id, status) VALUES (?, ?, 'rejected')").run(topPhoto!, bottomPhoto)
    wakeWorker()
    await workerIdle()
    const bottom = receiptOf(bottomPhoto)
    expect(bottom).not.toBe(top)
    // Geöffnet ist der obere Teil: Früher hängte „Zusammenführen“ ihn hinten an – jetzt kommt er nach oben.
    const preview = await getJson<MergePreview>(`/receipts/${top}/merge-preview?with=${bottom}`)
    expect(preview).toMatchObject({
      receiptId: top,
      withReceiptId: bottom,
      upperReceiptId: top,
      lowerReceiptId: bottom,
      placement: 'above',
      basis: 'overlap',
      matchedLines: 2,
      strength: 'sure',
      sumCheck: { printedCents: bon.total, linesCents: bon.total, differenceCents: 0, hiddenLines: 2 },
    })
    expect(await getJson<MergePreview>(`/receipts/${bottom}/merge-preview?with=${top}`)).toMatchObject({
      upperReceiptId: top,
      lowerReceiptId: bottom,
      placement: 'below',
    })
    await send('POST', `/receipts/${top}/merge`, { intoReceiptId: bottom })
    expect(photosOf(bottom)).toEqual([topPhoto!, bottomPhoto])
    expect(await summaryOf(bottom)).toMatchObject({ status: 'ok', itemsTotalCents: bon.total, photoCount: 2 })
    const seam = (await getJson<ReceiptDetail>(`/receipts/${bottom}`)).composition.seams[0]!
    expect(seam).toMatchObject({ origin: 'user', upperPhotoId: topPhoto!, lowerPhotoId: bottomPhoto })
  })

  it('lehnt unbekannte Zustände und veraltete Vorschläge ab', async () => {
    expect((await api.request('/links?status=vielleicht')).status).toBe(400)
    const bon = longBon(1)
    const out = await upload([{ name: bon.files.top }, { name: bon.files.bottom }])
    const link = (await suggestions()).find((l) => l.lower.photoId === out.photoIds[1])!
    // Der obere Teil wird von Hand mit einem anderen Bon zusammengeführt: Der Vorschlag ist nicht mehr aktuell.
    const [other] = (await upload([{ name: 'bon.jpg' }])).photoIds
    await send('POST', `/receipts/${receiptOf(other!)}/merge`, { intoReceiptId: receiptOf(out.photoIds[0]!) })
    expect((await suggestions()).some((l) => l.id === link.id)).toBe(false)
    await send('POST', `/links/${link.id}/confirm`, {}, 400)
    await send('POST', '/links/999999/reject', {}, 400)
  })

  it('liefert, was die Oberfläche braucht: Teil fehlt, Kopf und Summe je Foto, Summen mit und ohne Doppelte, Upload', async () => {
    const bon = longBon(1)
    const t = Date.parse('2026-10-20T08:00:00Z')
    const out = await upload([
      { name: bon.files.top, lastModified: t },
      { name: bon.files.bottom, lastModified: t + 24_000 },
    ])
    const [top, bottom] = out.photoIds.map((id) => receiptOf(id))
    expect((await summaryOf(top!)).missingPart).toBe('bottom')
    expect((await summaryOf(bottom!)).missingPart).toBe('top')
    const detail = await getJson<ReceiptDetail>(`/receipts/${top}`)
    const batch = detail.photos[0]!.batchId
    expect(batch).toMatch(/^[0-9a-f-]{36}$/)
    expect(detail.photos[0]).toMatchObject({ hasHeader: true, hasTotal: false, capturedAt: new Date(t).toISOString(), takenAt: null })
    const link = (await getJson<PartLink[]>(`/links?status=suggested,auto&batch=${batch}`)).find((l) => l.upper.photoId === out.photoIds[0])!
    expect(link).toMatchObject({
      origin: null,
      upper: { hasHeader: true, hasTotal: false, batchId: batch, lineCount: 5, missingPart: 'bottom' },
      lower: { hasHeader: false, hasTotal: true, missingPart: 'top', capturedAt: new Date(t + 24_000).toISOString() },
    })
    expect(link.reasons).toContain('capture_time')
    const repeated = link.pairs[0]!.lower.priceCents
    expect(link.sumCheck).toMatchObject({ hiddenLines: 1, hiddenCents: repeated, hiddenSpendingCents: repeated, spendingCents: bon.total })
    expect(await getJson<PartLink[]>('/links?status=suggested&batch=keiner')).toEqual([])

    await send('POST', `/links/${link.id}/confirm`, {})
    const merged = await getJson<ReceiptDetail>(`/receipts/${Math.min(top!, bottom!)}`)
    expect(merged.missingPart).toBeNull()
    expect(merged.composition.sumCheck).toMatchObject({ printedCents: bon.total, linesCents: bon.total, differenceCents: 0, hiddenLines: 1, hiddenCents: repeated })
    expect(merged.composition.seams[0]).toMatchObject({ origin: 'user', hiddenLines: 1, createdAt: expect.any(String), decidedAt: expect.any(String) })
  })

  it('setzt drei Teile zusammen, auch wenn der Mittelteil zuletzt kommt', async () => {
    const n = ++partCounter
    const line = (i: number): PartLine => [`T${n} DREI ARTIKEL ${String.fromCharCode(65 + i)}`, 101 + i * 13]
    const all = Array.from({ length: 12 }, (_, i) => line(i))
    const total = all.reduce((s, [, c]) => s + c, 0)
    storeReading(`drei${n}o`, partReading(all.slice(0, 5), { header: true, totalCents: null }))
    storeReading(`drei${n}m`, partReading(all.slice(3, 9), { header: false, totalCents: null }))
    storeReading(`drei${n}u`, partReading(all.slice(7), { header: false, totalCents: total }))
    const out = await upload([{ name: `lesung-drei${n}u.jpg` }, { name: `lesung-drei${n}o.jpg` }, { name: `lesung-drei${n}m.jpg` }])
    const [bottom, top, middle] = out.photoIds
    const receiptId = receiptOf(top!)
    expect(photosOf(receiptId)).toEqual([top!, middle!, bottom!])
    expect(hiddenOf(receiptId)).toBe(4)
    expect(await summaryOf(receiptId)).toMatchObject({ status: 'ok', itemsTotalCents: total, missingPart: null })
    const seams = (await getJson<ReceiptDetail>(`/receipts/${receiptId}`)).composition.seams
    expect(seams.map((s) => [s.upperPhotoId, s.lowerPhotoId, s.pairs.length, s.origin])).toEqual([
      [top!, middle!, 2, 'auto'],
      [middle!, bottom!, 2, 'auto'],
    ])
  })

  it('„Rückgängig“ öffnet den Vorschlag wieder; die Warteschlange zeigt die Verbindungen ihrer Uploads', async () => {
    const bon = longBon(1)
    const out = await upload([{ name: bon.files.top }, { name: bon.files.bottom }])
    const link = (await suggestions()).find((l) => l.lower.photoId === out.photoIds[1])!
    const queue = await getJson<QueueResponse>('/queue')
    expect(queue.joins.find((l) => l.id === link.id)).toMatchObject({ status: 'suggested' })

    const { receiptId } = await send<{ receiptId: number }>('POST', `/links/${link.id}/confirm`, {})
    await send('POST', `/links/${link.id}/reopen`, {})
    expect(receiptOf(out.photoIds[0]!)).not.toBe(receiptOf(out.photoIds[1]!))
    expect(hiddenOf(receiptId)).toBe(0)
    expect((await suggestions()).find((l) => l.id === link.id)).toMatchObject({ status: 'suggested', decidedAt: null })

    await send('POST', `/links/${link.id}/reject`, {})
    expect((await getJson<QueueResponse>('/queue')).joins.find((l) => l.id === link.id)).toMatchObject({ status: 'rejected' })
    await send('POST', `/links/${link.id}/reopen`, {})
    expect((await suggestions()).some((l) => l.id === link.id)).toBe(true)

    const auto = longBon(2)
    const joined = await upload([{ name: auto.files.top }, { name: auto.files.bottom }])
    const autoLink = (await getJson<PartLink[]>('/links?status=auto')).find((l) => l.lower.photoId === joined.photoIds[1])!
    await send('POST', `/links/${autoLink.id}/reopen`, {}, 400)
  })

  it('Dialog „Mit anderem Bon zusammensetzen“: Kandidaten, passende zuerst; die gezeigte Reihenfolge gilt', async () => {
    const bon = longBon(2)
    const [topPhoto] = (await upload([{ name: bon.files.top }])).photoIds
    const top = receiptOf(topPhoto!)
    const bottomPhoto = addPhoto(bon.files.bottom.replace('.jpg', '_k.jpg'), 'queued')
    db.prepare("INSERT INTO part_links (upper_photo_id, lower_photo_id, status) VALUES (?, ?, 'rejected')").run(topPhoto!, bottomPhoto)
    wakeWorker()
    await workerIdle()
    const bottom = receiptOf(bottomPhoto)
    const [other] = (await upload([{ name: 'bon.jpg' }])).photoIds
    const candidates = await getJson<MergeCandidate[]>(`/receipts/${top}/merge-candidates`)
    expect(candidates[0]).toMatchObject({ receiptId: bottom, placement: 'above', matchedLines: 2, strength: 'sure', rejected: true, missingPart: 'top' })
    expect(candidates.some((c) => c.receiptId === top)).toBe(false)
    expect(candidates.find((c) => c.receiptId === receiptOf(other!))).toMatchObject({ matchedLines: 0, strength: null })

    // ohne gemeinsame Zeile: Reihenfolge vom Nutzer
    const swapped = await getJson<MergePreview>(`/receipts/${receiptOf(other!)}/merge-preview?with=${top}&upper=${receiptOf(other!)}`)
    expect(swapped).toMatchObject({ basis: 'user', placement: 'above', upperReceiptId: receiptOf(other!), strength: null, matchedLines: 0 })
    expect((await api.request(`/receipts/${top}/merge-preview?with=${bottom}&upper=999999`)).status).toBe(400)
    await send('POST', `/receipts/${bottom}/merge`, { intoReceiptId: top, upperReceiptId: top })
    expect(photosOf(top)).toEqual([topPhoto!, bottomPhoto])
    expect(await summaryOf(top)).toMatchObject({ status: 'ok', itemsTotalCents: bon.total })
  })
})

// ---- Gleichzeitig lesen (AI_PARALLEL) -------------------------------------------------------------
// Die Mock-Lesungen dauern so lange wie in `storeReading` angegeben. Alle Fotos, die `wakeWorker` holt,
// beginnen im selben Takt zu lesen; eine kürzere Lesung ist also sicher zuerst fertig.

/** Führt `fn` mit `n` Fotos gleichzeitig aus (wie AI_PARALLEL) und stellt danach zurück. */
async function withParallel<T>(n: number, fn: () => Promise<T>): Promise<T> {
  await workerIdle()
  const saved = config.ai.parallel
  config.ai.parallel = n
  try {
    return await fn()
  } finally {
    await workerIdle()
    config.ai.parallel = saved
  }
}

const statusCount = (status: string, ids: number[]) =>
  (db.prepare(`SELECT count(*) AS n FROM photos WHERE status = ? AND id IN (${ids.map(() => '?').join(',')})`).get(status, ...ids) as { n: number }).n
const photoReceipt = (id: number) => (db.prepare('SELECT receipt_id FROM photos WHERE id = ?').get(id) as { receipt_id: number | null }).receipt_id

/** Upload wie aus der App, ohne auf den Worker zu warten. */
async function uploadNoWait(files: UploadFile[]): Promise<number[]> {
  const res = await api.request('/uploads', { method: 'POST', body: await uploadForm(files) })
  expect(res.status).toBe(200)
  return ((await res.json()) as UploadResponse).photoIds
}

let ownCounter = 0
/** Ein vollständiger Bon mit eigener Bon-Nummer (weder Duplikat noch Teil eines anderen); Dateiname für den Mock. */
function ownBon(delayMs: number): string {
  const n = ++ownCounter
  storeReading(`eigen${n}`, reading([`E${n} BROT`, `E${n} GOUDA`, `E${n} MILCH`], { merchant: `Eigenmarkt ${n}`, receiptNumber: String(70_000 + n) }), delayMs)
  return `lesung-eigen${n}.jpg`
}

describe('Gleichzeitig lesen (AI_PARALLEL)', () => {
  it('holt bis zu N Fotos auf einmal, jedes genau einmal; ein neuer Upload kommt im laufenden Durchgang dran', async () => {
    await withParallel(3, async () => {
      const batch = crypto.randomUUID()
      const first: number[] = []
      for (let seq = 0; seq < 5; seq++) first.push(addPhoto(ownBon(250), 'queued', batch, seq, first.at(-1) ?? null))
      wakeWorker()
      // Status processing steht, bevor das nächste Foto gewählt wird: drei geholt, zwei warten
      expect([statusCount('processing', first), statusCount('queued', first), workerActive()]).toEqual([3, 2, 3])
      wakeWorker()
      wakeWorker()
      expect([statusCount('processing', first), workerActive()]).toEqual([3, 3])
      expect(await getJson<QueueResponse>('/queue')).toMatchObject({ busy: true, photosActive: 3, parallel: 3 })

      const second = await uploadNoWait([{ name: ownBon(10) }, { name: ownBon(10) }])
      await workerIdle()
      const all = [...first, ...second]
      expect(all.map(photoStatus)).toEqual(all.map(() => 'done'))
      // jedes Foto genau einmal gelesen und zugeordnet: seine drei Positionen, ein eigener Bon
      for (const id of all) expect(db.prepare('SELECT count(*) AS n FROM items WHERE photo_id = ?').get(id)).toEqual({ n: 3 })
      expect(new Set(all.map(receiptOf)).size).toBe(7)
      for (const id of all) expect(await summaryOf(receiptOf(id))).toMatchObject({ status: 'ok', duplicateOf: null, itemsTotalCents: 666 })
      expect(await getJson<QueueResponse>('/queue')).toMatchObject({ busy: false, photosActive: 0 })
    })
    await withParallel(1, async () => {
      const ids = [addPhoto(ownBon(0), 'queued'), addPhoto(ownBon(0), 'queued')]
      wakeWorker()
      expect([statusCount('processing', ids), workerActive()]).toEqual([1, 1])
    })
  })

  it('langer Bon, der untere Teil ist zuerst gelesen: wartet aufs Zuordnen; mit N = 1, 3 und 8 dasselbe Ergebnis', async () => {
    for (const n of [1, 3, 8]) {
      await withParallel(n, async () => {
        // oben langsam, ein fremder Bon dazwischen, unten sofort fertig
        const bon = longBon(2, { delayMs: { top: 300 } })
        const batch = crypto.randomUUID()
        const top = addPhoto(bon.files.top, 'queued', batch, 0)
        const other = addPhoto(ownBon(0), 'queued', batch, 1, top)
        const bottom = addPhoto(bon.files.bottom, 'queued', batch, 2, other)
        const role = new Map([
          [top, 'oben'],
          [other, 'fremd'],
          [bottom, 'unten'],
        ])
        wakeWorker()
        await Bun.sleep(100)
        // Der obere Teil liest noch. Gleichzeitig gelesen sind die beiden anderen schon fertig, aber noch nicht
        // zugeordnet: Sie warten, bis das Foto vor ihnen zugeordnet ist.
        expect(photoStatus(top)).toBe('processing')
        expect([photoStatus(other), photoStatus(bottom)]).toEqual(n === 1 ? ['queued', 'queued'] : ['processing', 'processing'])
        expect([photoReceipt(other), photoReceipt(bottom)]).toEqual([null, null])
        await workerIdle()

        const receiptIds = [...new Set([top, other, bottom].map(receiptOf))]
        const receipts = await Promise.all(
          receiptIds.map(async (id) => {
            const detail = await getJson<ReceiptDetail>(`/receipts/${id}`)
            return {
              photos: photosOf(id).map((p) => role.get(p)),
              status: detail.status,
              printed: detail.printedTotalCents,
              items: detail.itemsTotalCents,
              hidden: hiddenOf(id),
              seams: detail.composition.seams.map((s) => [role.get(s.upperPhotoId), role.get(s.lowerPhotoId), s.origin, s.pairs.length]),
              reread: detail.photos.map((p) => p.reading.rereadModel),
            }
          }),
        )
        // für jedes N genau dasselbe wie nacheinander (N = 1)
        expect({ n, receipts }).toEqual({
          n,
          receipts: [
          { photos: ['oben', 'unten'], status: 'ok', printed: bon.total, items: bon.total, hidden: 2, seams: [['oben', 'unten', 'auto', 2]], reread: [null, null] },
          { photos: ['fremd'], status: 'ok', printed: 666, items: 666, hidden: 0, seams: [], reread: [null] },
          ],
        })
      })
    }
  })

  it('„Fortsetzung“ ohne gemeinsame Zeile hängt auch an, wenn das zweite Foto zuerst gelesen ist', async () => {
    // Hier hilft das Zusammensetzen in beide Richtungen nicht (keine gemeinsame Zeile): nur die Reihenfolge.
    await withParallel(3, async () => {
      const n = ++partCounter
      storeReading(`fort${n}a`, partReading([[`T${n} BROT`, 199], [`T${n} BUTTER`, 249]], { header: true, totalCents: null, merchant: 'Laden F' }), 150)
      storeReading(`fort${n}b`, partReading([[`T${n} KAESE`, 349]], { header: false, totalCents: 797, merchant: null }))
      const batch = crypto.randomUUID()
      const first = addPhoto(`lesung-fort${n}a.jpg`, 'queued', batch, 0)
      const second = addPhoto(`lesung-fort${n}b.jpg`, 'queued', batch, 1, first)
      db.prepare("UPDATE photos SET hint = 'continue' WHERE id = ?").run(second)
      wakeWorker()
      expect(statusCount('processing', [first, second])).toBe(2)
      await workerIdle()
      expect(photosOf(receiptOf(first))).toEqual([first, second])
      expect(await summaryOf(receiptOf(first))).toMatchObject({ itemsTotalCents: 797, printedTotalCents: 797 })
    })
  })

  it('nach einem Neustart: Fotos, die mitten im Lesen waren, kommen zurück in die Schlange und werden fertig', async () => {
    await workerIdle()
    // Zustand nach einem Absturz: zwei Fotos in processing, ohne dass ein Durchgang sie hat
    const ids = [addPhoto(ownBon(0), 'queued'), addPhoto(ownBon(0), 'queued')]
    db.prepare(`UPDATE photos SET status = 'processing' WHERE id IN (?, ?)`).run(...ids)
    wakeWorker()
    expect(workerActive()).toBe(0)
    // beim Start (db.ts) …
    expect(requeueInterrupted()).toBe(2)
    wakeWorker()
    await workerIdle()
    expect(ids.map(photoStatus)).toEqual(['done', 'done'])
    expect(new Set(ids.map(receiptOf)).size).toBe(2)
  })
})

describe('Nachlesen: Regeln aus PLAN.md Abschnitt 22', () => {
  /** Zeile mit unsicherem Preis; `cents` = falsch gelesen. */
  interface Doubt {
    cents?: number
    status?: 'uncertain' | 'unreadable'
  }
  interface TestPhoto {
    extraction: Extraction
    hint?: 'continue' | 'new'
    delayMs?: number
    /** zweite Lesung (Nachlesen), sonst dieselbe */
    reread?: Extraction
  }

  /** Erfundener Bon mit eigenen Texten und Preisen (passt zu keinem anderen). */
  function bon(count = 10) {
    const n = ++partCounter
    const all = Array.from({ length: count }, (_, i): PartLine => [`W${n} ARTIKEL ${String.fromCharCode(65 + i)}`, 1000 * n + 37 * i])
    const total = all.reduce((s, [, c]) => s + c, 0)
    const cents = (i: number) => all[i]![1]
    const sum = (from: number, to: number) => all.slice(from, to).reduce((s, [, c]) => s + c, 0)
    /** Foto mit den Zeilen [from, to): Kopf, wenn es oben anfängt, Summe, wenn es unten aufhört; `doubts` nach Zeile des Bons. */
    const photo = (from: number, to: number, doubts: Record<number, Doubt> = {}): Extraction => {
      const r = partReading(all.slice(from, to), { header: from === 0, totalCents: to === count ? total : null })
      const lines = r.lines.map((l, i) => {
        const doubt = doubts[from + i]
        return doubt ? { ...l, price: (doubt.cents ?? cents(from + i)) / 100, priceStatus: doubt.status ?? ('uncertain' as const) } : l
      })
      return { ...r, lines }
    }
    return { total, cents, sum, photo }
  }

  /** Ein fremder, vollständiger Bon: Danach ist das Foto davor nicht mehr das letzte des Uploads. */
  function foreign(): Extraction {
    const n = ++ownCounter
    return reading([`F${n} BROT`], { merchant: `Fremdmarkt ${n}`, receiptNumber: String(90_000 + n) })
  }

  let stored = 0
  /** Fotos eines Uploads mit diesen Lesungen in dieser Reihenfolge, noch nicht gelesen. */
  function queue(...photos: Array<Extraction | TestPhoto>): number[] {
    const batch = crypto.randomUUID()
    const ids: number[] = []
    photos.forEach((p, seq) => {
      const { extraction, hint = 'auto', delayMs = 0, reread } = 'extraction' in p ? p : ({ extraction: p } as TestPhoto)
      const name = `wenig${++stored}`
      storeReading(name, extraction, delayMs, reread)
      const id = addPhoto(`lesung-${name}.jpg`, 'queued', batch, seq, ids.at(-1) ?? null)
      db.prepare('UPDATE photos SET hint = ? WHERE id = ?').run(hint, id)
      ids.push(id)
    })
    return ids
  }
  /** Ein Upload mit diesen Lesungen in dieser Reihenfolge. */
  async function read(...photos: Array<Extraction | TestPhoto>): Promise<number[]> {
    const ids = queue(...photos)
    wakeWorker()
    await workerIdle()
    return ids
  }

  /** Gründe, aus denen nachgelesen wurde; leer = nicht nachgelesen. */
  function reasons(photoId: number): string[] {
    const { reread } = db.prepare('SELECT reread FROM photos WHERE id = ?').get(photoId) as { reread: string | null }
    return reread ? (JSON.parse(reread) as { reasons: string[] }).reasons : []
  }
  const stateOf = (photoId: number, lineNo: number) =>
    db.prepare('SELECT price_cents AS cents, price_status AS price, read_status AS read, overlap FROM items WHERE photo_id = ? AND line_no = ?').get(photoId, lineNo)
  /** Nachlesen nachholen: Zustand am Foto (PLAN.md Abschnitt 22). */
  const catchUpOf = (photoId: number) => (db.prepare('SELECT catch_up FROM photos WHERE id = ?').get(photoId) as { catch_up: string | null }).catch_up

  describe('Regel 1 ist verworfen: Eine stimmige Summe ersetzt kein Nachlesen', () => {
    it('ein unsicherer Preis, Summe stimmt: zwei Leseaufrufe, die zweite Lesung gilt', async () => {
      const b = bon()
      await withFakeOpenAI(
        () => b.photo(0, 10, { 3: {} }),
        async (fake) => {
          const [id] = await runPhotos('wenig.jpg')
          expect(usageRows("photo_id = ? AND kind IN ('read', 'reread')", id!).map((r) => r.model)).toEqual(['gpt-6.1-terra', 'gpt-6.2-astra'])
          expect(fake.requests.filter((r) => r.body?.model === 'gpt-6.2-astra').length).toBe(1)
          expect(reasons(id!)).toEqual(['price_uncertain'])
          expect(await summaryOf(receiptOf(id!))).toMatchObject({ status: 'ok', itemsTotalCents: b.total, problemCount: 1 })
        },
      )
    })

    it('auch unlesbar, auf einem langen Bon in beiden Reihenfolgen und auf drei Teilen', async () => {
      const zero = bon()
      const unreadable = { ...zero.photo(0, 10, { 3: { cents: 0, status: 'unreadable' } }), total: (zero.total - zero.cents(3)) / 100 }
      expect(reasons((await read(unreadable))[0]!)).toEqual(['price_uncertain'])
      // Die Summe des unteren Teils stimmt für den ganzen Bon, oben ist ein Preis im Inneren unsicher.
      for (const bottomFirst of [false, true]) {
        const b = bon()
        const [top, bottom] = [b.photo(0, 7, { 2: {} }), b.photo(3, 10)]
        const ids = await read(...(bottomFirst ? [bottom, top] : [top, bottom]))
        expect({ bottomFirst, reasons: ids.map(reasons) }).toEqual({ bottomFirst, reasons: bottomFirst ? [[], ['price_uncertain']] : [['price_uncertain'], []] })
        expect(await summaryOf(receiptOf(ids[0]!))).toMatchObject({ status: 'ok', itemsTotalCents: b.total })
      }
      const c = bon(18)
      const [bottom, top, middle] = await read(c.photo(11, 18), c.photo(0, 7), c.photo(4, 14, { 9: {} }))
      expect(photosOf(receiptOf(middle!))).toEqual([top!, middle!, bottom!])
      expect([bottom, top, middle].map((id) => reasons(id!))).toEqual([[], [], ['price_uncertain']])
      expect(await summaryOf(receiptOf(middle!))).toMatchObject({ status: 'ok', itemsTotalCents: c.total })
    })

    it('eine unsichere Zeile, die die Überlappung ausblendet, zählt nicht mit (wie vor Abschnitt 22)', async () => {
      const hidden = bon()
      const [top, bottom] = await read(hidden.photo(0, 7), hidden.photo(3, 10, { 5: {} }))
      expect(stateOf(bottom!, 2)).toMatchObject({ price: 'uncertain', overlap: 1 })
      expect([top, bottom].map((id) => reasons(id!))).toEqual([[], []])
      // Eine abweichende Summe erklärt sie nicht weg.
      const wrong = bon()
      const photo = wrong.photo(3, 10, { 5: {} })
      const off = await read(wrong.photo(0, 7), { ...photo, total: photo.total! + 0.1 })
      expect(off.map(reasons)).toEqual([[], ['sum_mismatch']])
    })
  })

  describe('Regel 2: Randzeile, die erst das Nachbarfoto ganz zeigt', () => {
    it('beide Randzeilen falsch oder unlesbar: In jeder Reihenfolge ersetzt sie das Nachbarfoto, ohne Nachlesen', async () => {
      for (const bottomFirst of [false, true]) {
        for (const status of ['uncertain', 'unreadable'] as const) {
          const b = bon()
          const wrong = (i: number) => (status === 'unreadable' ? 0 : b.cents(i) + 10)
          const upper = b.photo(0, 7, { 6: { cents: wrong(6), status } })
          const lower = b.photo(3, 10, { 3: { cents: wrong(3), status } })
          const ids = await read(...(bottomFirst ? [lower, upper] : [upper, lower]), foreign())
          const [top, bottom] = bottomFirst ? [ids[1]!, ids[0]!] : [ids[0]!, ids[1]!]
          expect({ bottomFirst, status, reasons: ids.map(reasons) }).toEqual({ bottomFirst, status, reasons: [[], [], []] })
          expect(photosOf(receiptOf(top))).toEqual([top, bottom])
          expect(await summaryOf(receiptOf(top))).toMatchObject({ status: 'ok', itemsTotalCents: b.total, problemCount: 0 })
          // Ausgeblendet, nicht gelöscht und weiter als unsicher markiert; sichtbar sind die ganzen Zeilen daneben.
          expect(stateOf(top, 6)).toEqual({ cents: wrong(6), price: status, read: status, overlap: 1 })
          expect(stateOf(bottom, 0)).toEqual({ cents: wrong(3), price: status, read: status, overlap: 1 })
          expect(stateOf(bottom, 3)).toEqual({ cents: b.cents(6), price: 'ok', read: 'ok', overlap: 0 })
          expect(stateOf(top, 3)).toEqual({ cents: b.cents(3), price: 'ok', read: 'ok', overlap: 0 })
        }
      }
    })

    it('ersetzt die Randzeile auch, wenn dazu in der Überlappung ein Preis anders gelesen ist; Trennen holt sie zurück', async () => {
      const b = bon(24)
      const lower = b.photo(2, 24)
      const misread = { ...lower, lines: lower.lines.map((l, i) => (i === 8 ? { ...l, price: l.price + 0.1 } : l)) }
      const [top, bottom] = await read(b.photo(0, 20, { 19: { cents: b.cents(19) + 10 } }), misread)
      const receiptId = receiptOf(top!)
      expect([top, bottom].map((id) => reasons(id!))).toEqual([[], []])
      expect(await summaryOf(receiptId)).toMatchObject({ status: 'ok', itemsTotalCents: b.total, photoCount: 2 })
      expect([stateOf(top!, 19), stateOf(bottom!, 17)]).toMatchObject([{ overlap: 1 }, { cents: b.cents(19), overlap: 0 }])
      await send('POST', `/receipts/${receiptId}/split`, { photoId: bottom })
      expect(stateOf(top!, 19)).toMatchObject({ cents: b.cents(19) + 10, price: 'uncertain', overlap: 0 })
    })

    it('ein weiterer unsicherer Preis löst aus: im Inneren und in der Randzeile gegenüber', async () => {
      const [a, b, c] = [bon(), bon(), bon()]
      expect(reasons((await read(a.photo(0, 7, { 2: {}, 6: {} }), foreign()))[0]!)).toEqual(['price_uncertain'])
      expect(reasons((await read(b.photo(3, 10, { 3: {}, 8: {} }), foreign()))[0]!)).toEqual(['price_uncertain'])
      expect(reasons((await read(c.photo(3, 8, { 3: {}, 7: {} }), foreign()))[0]!)).toEqual(['price_uncertain'])
    })

    it('gewartet wird, sobald später im Upload ein Foto kommen kann; übernimmt es die Zeile nicht, wird am Ende nachgeholt', async () => {
      const b = bon()
      const wrong = b.photo(0, 7, { 6: { cents: b.cents(6) + 10 } })
      const [top, other] = await read({ extraction: wrong, reread: b.photo(0, 7) }, foreign())
      expect([top, other].map((id) => reasons(id!))).toEqual([['price_uncertain'], []])
      expect(catchUpOf(top!)).toBe('done')
      // Die zweite Lesung hat den Preis sicher und richtig: Er gilt, „unsicher“ ist weg.
      expect(stateOf(top!, 6)).toEqual({ cents: b.cents(6), price: 'ok', read: 'ok', overlap: 0 })
      expect(await summaryOf(receiptOf(top!))).toMatchObject({ status: 'check', missingPart: 'bottom', reasons: ['no_total', 'date_missing'], problemCount: 0 })
      // Erste Zeile ohne Kopf; die zweite Lesung ist dort genauso unsicher: nachgelesen, die Zeile bleibt unsicher.
      const c = bon()
      const [bottom] = await read(c.photo(3, 10, { 3: { cents: c.cents(3) + 10 } }), foreign())
      expect(reasons(bottom!)).toEqual(['price_uncertain'])
      expect(stateOf(bottom!, 0)).toMatchObject({ cents: c.cents(3) + 10, price: 'uncertain' })
      expect(await summaryOf(receiptOf(bottom!))).toMatchObject({ status: 'check', missingPart: 'top', problemCount: 1 })
    })

    it('kein offener Rand: einzelnes und letztes Foto, „Neuer Bon“ danach oder davor, neben Kopf oder Summe', async () => {
      const [end, middle, fresh, header, total, single, last] = [bon(), bon(), bon(), bon(), bon(), bon(), bon()]
      expect(reasons((await read(end.photo(0, 7, { 6: {} })))[0]!)).toEqual(['price_uncertain', 'total_missing'])
      expect(reasons((await read(middle.photo(3, 8, { 7: {} })))[0]!)).toEqual(['price_uncertain'])
      expect(reasons((await read({ extraction: fresh.photo(3, 10, { 3: {} }), hint: 'new' }, foreign()))[0]!)).toEqual(['price_uncertain'])
      expect(reasons((await read(header.photo(0, 7, { 0: {} }), foreign()))[0]!)).toEqual(['price_uncertain'])
      expect(reasons((await read(total.photo(3, 10, { 9: {} })))[0]!)).toEqual(['price_uncertain'])
      // Die erste Zeile ohne Kopf auf einem einzelnen oder dem letzten Foto des Uploads: Darüber kommt nichts mehr.
      expect(reasons((await read(single.photo(3, 10, { 3: {} })))[0]!)).toEqual(['price_uncertain'])
      expect(reasons((await read(foreign(), last.photo(3, 10, { 3: {} })))[1]!)).toEqual(['price_uncertain'])
      // Die Summe ist zu sehen, aber nicht lesbar: Unten ist nichts abgeschnitten.
      const blurred = bon()
      expect(reasons((await read({ ...blurred.photo(0, 7, { 6: {} }), hasTotal: true }, foreign()))[0]!)).toEqual(['price_uncertain'])
    })

    it('Kamera: wartet nur auf eine „Fortsetzung“ direkt danach, nicht auf „Neuer Bon“', async () => {
      const [next, cont] = [bon(), bon()]
      const ids = await read({ extraction: next.photo(0, 7, { 6: { cents: next.cents(6) + 10 } }), hint: 'new' }, { extraction: foreign(), hint: 'new' })
      expect(ids.map(reasons)).toEqual([['price_uncertain'], []])
      const series = await read(
        { extraction: cont.photo(0, 7, { 6: { cents: cont.cents(6) + 10 } }), hint: 'new' },
        { extraction: cont.photo(3, 10), hint: 'continue' },
      )
      expect(series.map(reasons)).toEqual([[], []])
      expect(await summaryOf(receiptOf(series[0]!))).toMatchObject({ status: 'ok', itemsTotalCents: cont.total, photoCount: 2 })
    })

    it('„Erneut versuchen“: Ist das spätere Foto schon zugeordnet, kommt es nicht mehr, und es wird nachgelesen', async () => {
      const b = bon()
      const [top, other] = queue(b.photo(0, 7, { 6: { cents: b.cents(6) + 10 } }), foreign())
      // Die erste Lesung scheitert (Datei für den Mock fehlt), das Foto danach wird zugeordnet.
      const name = (db.prepare('SELECT original_name AS n FROM photos WHERE id = ?').get(top!) as { n: string }).n.replace(/^lesung-|\.jpg$/g, '')
      const file = path.join(dataDir, 'mock-lesungen', `${name}.json`)
      const content = fs.readFileSync(file)
      fs.rmSync(file)
      wakeWorker()
      await workerIdle()
      expect([photoStatus(top!), photoStatus(other!)]).toEqual(['error', 'done'])
      fs.writeFileSync(file, content)
      await send('POST', `/photos/${top}/retry`, {})
      await workerIdle()
      expect(reasons(top!)).toEqual(['price_uncertain'])
    })

    it('„Fortsetzung“ ohne gemeinsame Zeile ersetzt die Randzeile nicht: Das Foto unten wird wegen der Summe nachgelesen, das obere nachgeholt', async () => {
      const b = bon()
      const [top, bottom] = await read(
        { extraction: b.photo(0, 7, { 6: { cents: b.cents(6) + 10 } }), reread: b.photo(0, 7) },
        { extraction: b.photo(7, 10), hint: 'continue' },
      )
      expect(receiptOf(top!)).toBe(receiptOf(bottom!))
      // Unten weicht die Summe ab, solange oben der falsche Preis steht; danach holt das obere Foto nach.
      expect([top, bottom].map((id) => reasons(id!))).toEqual([['price_uncertain'], ['sum_mismatch']])
      expect(await summaryOf(receiptOf(top!))).toMatchObject({ status: 'ok', itemsTotalCents: b.total, problemCount: 0 })
      expect(stateOf(top!, 6)).toEqual({ cents: b.cents(6), price: 'ok', read: 'ok', overlap: 0 })

      // Bleibt die zweite Lesung oben falsch, bleibt auch die Abweichung („Summe weicht ab“, „unsicher“).
      const c = bon()
      const both = await read(c.photo(0, 7, { 6: { cents: c.cents(6) + 10 } }), { extraction: c.photo(7, 10, { 8: { cents: c.cents(8) - 10 } }), hint: 'continue' })
      expect(both.map(reasons)).toEqual([['price_uncertain'], ['price_uncertain']])
    })

    it('„Fortsetzung“ ohne gemeinsame Zeile: Über der ersten Zeile unten kommt kein Foto mehr, sie zählt wie jede andere', async () => {
      const [wrong, right, middle] = [bon(), bon(), bon()]
      const below = (b: ReturnType<typeof bon>, to: number, doubt: Doubt): TestPhoto => ({ extraction: b.photo(7, to, { 7: doubt }), hint: 'continue' })
      expect((await read(wrong.photo(0, 7), below(wrong, 10, { cents: wrong.cents(7) + 10 }))).map(reasons)).toEqual([[], ['sum_mismatch', 'price_uncertain']])
      expect((await read(right.photo(0, 7), below(right, 10, {}))).map(reasons)).toEqual([[], ['price_uncertain']])
      expect((await read(middle.photo(0, 7), below(middle, 9, {}), foreign())).map(reasons)).toEqual([[], ['price_uncertain'], []])
    })
  })

  describe('welche Lesung der letzten Zeile oben gilt (findSeam)', () => {
    it('vom Nachbarfoto bestätigt: Steht sie unten genau so und sicher, gilt sie von dort; Trennen holt sie zurück', async () => {
      const b = bon()
      const [top, bottom] = await read(b.photo(0, 7, { 6: {} }), b.photo(3, 10))
      const receiptId = receiptOf(top!)
      expect([top, bottom].map((id) => reasons(id!))).toEqual([[], []])
      expect([stateOf(top!, 6), stateOf(bottom!, 3)]).toEqual([
        { cents: b.cents(6), price: 'uncertain', read: 'uncertain', overlap: 1 },
        { cents: b.cents(6), price: 'ok', read: 'ok', overlap: 0 },
      ])
      // kein „unsicher“ mehr im Bon; die Zeile ist kein Paar, bei dem die obere zählt
      expect(await summaryOf(receiptId)).toMatchObject({ status: 'ok', itemsTotalCents: b.total, problemCount: 0 })
      const detail = await getJson<ReceiptDetail>(`/receipts/${receiptId}`)
      expect(detail.composition.seams[0]!.pairs.map((p) => p.upper.lineNo)).toEqual([3, 4, 5])
      expect(detail.composition.sumCheck).toMatchObject({ hiddenLines: 4, differenceCents: 0 })
      await send('POST', `/receipts/${receiptId}/split`, { photoId: bottom })
      expect(stateOf(top!, 6)).toMatchObject({ overlap: 0, price: 'uncertain' })
      expect(stateOf(bottom!, 0)).toMatchObject({ overlap: 0 })
      expect(await summaryOf(receiptId)).toMatchObject({ itemsTotalCents: b.sum(0, 7), problemCount: 1 })
    })

    it('Trennen unter einem Mittelteil: Dessen ersetzte letzte Zeile bleibt ausgeblendet, die Nahtstelle darunter besteht weiter', async () => {
      const b = bon(16)
      const [top, middle, bottom] = await read(b.photo(0, 7), b.photo(4, 12, { 11: {} }), b.photo(9, 16))
      const receiptId = receiptOf(top!)
      expect(photosOf(receiptId)).toEqual([top!, middle!, bottom!])
      expect(stateOf(middle!, 7)).toMatchObject({ overlap: 1 })
      await send('POST', `/receipts/${receiptId}/split`, { photoId: middle })
      const lower = receiptOf(middle!)
      expect(photosOf(lower)).toEqual([middle!, bottom!])
      expect(stateOf(middle!, 7)).toMatchObject({ overlap: 1 })
      // Die gedruckte Summe gilt für den ganzen Bon, die Zeilen nur ab Zeile 4: „Summe weicht ab“ ist hier richtig.
      expect(await summaryOf(lower)).toMatchObject({ itemsTotalCents: b.sum(4, 16), problemCount: 0 })
      expect(await summaryOf(receiptId)).toMatchObject({ itemsTotalCents: b.sum(0, 7) })
    })

    it('verwirft keinen sicheren Preis: Randzeile oben nur im Text unsicher, unten unlesbar oder fehlend', async () => {
      /** Bon-Zeilen mit eigenen Texten; `edit` ändert die gelesene Zeile. */
      const linesOf = (texts: PartLine[], edit: Record<number, Partial<Extraction['lines'][number]>> = {}) =>
        partReading(texts, { header: false, totalCents: null }).lines.map((l, i) => ({ ...l, ...edit[i] }))
      // „Fortsetzung“ (Kamera): Brot 2,29, Milch 1,15, Käse 2,99 (Text unsicher), unten Milch 1,15, Käse ohne Preis, Eier 1,99
      const n = ++partCounter
      const [brot, milch, kaese, eier]: [PartLine, PartLine, PartLine, PartLine] = [[`F${n} BROT`, 229], [`F${n} MILCH`, 115], [`F${n} KAESE`, 299], [`F${n} EIER`, 199]]
      const upper = { ...partReading([brot, milch, kaese], { header: true, totalCents: null }), lines: linesOf([brot, milch, kaese], { 2: { textStatus: 'uncertain' } }) }
      const lower = {
        ...partReading([milch, kaese, eier], { header: false, totalCents: 842 }),
        lines: linesOf([milch, kaese, eier], { 1: { price: 0, priceStatus: 'unreadable' } }),
      }
      const camera = await read({ extraction: upper, hint: 'new' }, { extraction: lower, hint: 'continue' })
      expect(await summaryOf(receiptOf(camera[0]!))).toMatchObject({ status: 'ok', itemsTotalCents: 842, printedTotalCents: 842 })
      expect(stateOf(camera[0]!, 2)).toMatchObject({ cents: 299, overlap: 0 })

      // automatisch zusammengesetzt (lange Überlappung), unten ein falscher Preis darin und die Randzeile fehlt;
      // das untere Foto zeigt keine Summe
      const b = bon(24)
      const top = b.photo(0, 20)
      const edge = { ...top, lines: top.lines.map((l, i) => (i === 19 ? { ...l, textStatus: 'uncertain' as const } : l)) }
      const below = b.photo(2, 20)
      const missing = { ...below, lines: below.lines.filter((_, i) => i !== 17).map((l, i) => (i === 8 ? { ...l, price: l.price + 0.1 } : l)) }
      const [t, m] = await read(edge, missing, foreign())
      expect(photosOf(receiptOf(t!))).toEqual([t!, m!])
      expect(stateOf(t!, 19)).toMatchObject({ cents: b.cents(19), read: 'uncertain', overlap: 0 })
      expect(await summaryOf(receiptOf(t!))).toMatchObject({ itemsTotalCents: b.sum(0, 20), problemCount: 1 })
    })

    it('Nur 2 gemeinsame Zeilen und ein falscher Randpreis: Korrigiert das Nachholen ihn, wird zusammengesetzt', async () => {
      const b = bon()
      const [top, bottom] = await read({ extraction: b.photo(0, 7, { 6: { cents: b.cents(6) + 10 } }), reread: b.photo(0, 7) }, b.photo(5, 10))
      expect([top, bottom].map((id) => reasons(id!))).toEqual([['price_uncertain'], []])
      expect(photosOf(receiptOf(top!))).toEqual([top!, bottom!])
      expect(await summaryOf(receiptOf(top!))).toMatchObject({ status: 'ok', itemsTotalCents: b.total, problemCount: 0 })
      expect(await suggestions()).not.toContainEqual(expect.objectContaining({ upper: expect.objectContaining({ photoId: top }) }))
    })

    it('Grenze: Nur 2 gemeinsame Zeilen und ein falscher Randpreis, den auch das Nachholen nicht korrigiert: nur ein Vorschlag, bis dahin zählen beide Teile', async () => {
      const b = bon()
      const wrong = b.cents(6) + 10
      const [top, bottom] = await read(b.photo(0, 7, { 6: { cents: wrong } }), b.photo(5, 10))
      expect(receiptOf(top!)).not.toBe(receiptOf(bottom!))
      expect([top, bottom].map((id) => reasons(id!))).toEqual([['price_uncertain'], []])
      const [upper, lower] = [await summaryOf(receiptOf(top!)), await summaryOf(receiptOf(bottom!))]
      expect(upper).toMatchObject({ missingPart: 'bottom', problemCount: 1 })
      expect(lower).toMatchObject({ missingPart: 'top' })
      expect(upper.itemsTotalCents + lower.itemsTotalCents).toBe(b.total + b.cents(5) + wrong)
      const [link] = (await suggestions()).filter((l) => l.upper.photoId === top && l.lower.photoId === bottom)
      expect(link).toMatchObject({ strength: 'weak' })
      // Bestätigt: Es gilt die sicher gelesene Zeile unten.
      await send('POST', `/links/${link!.id}/confirm`, {})
      expect(await summaryOf(receiptOf(top!))).toMatchObject({ status: 'ok', itemsTotalCents: b.total, problemCount: 0 })
      expect(stateOf(top!, 6)).toMatchObject({ overlap: 1 })
    })
  })

  describe('Nachholen: Übernimmt das Nachbarfoto die Randzeile nicht, wird doch nachgelesen', () => {
    /** Wartet, bis das Foto fertig ist (höchstens 2 s). */
    async function untilDone(photoId: number): Promise<void> {
      for (let i = 0; i < 200 && photoStatus(photoId) !== 'done'; i++) await Bun.sleep(10)
      expect(photoStatus(photoId)).toBe('done')
    }
    const notAReceipt = (): Extraction => ({ ...foreign(), isReceipt: false, lines: [] })

    it('verbunden, aber unten nicht sicher gelesen: nachgeholt, es gilt der sichere Preis der zweiten Lesung', async () => {
      // lange Überlappung mit einem anders gelesenen Preis; die Randzeile oben ist falsch, unten unsicher
      const b = bon(24)
      const lower = b.photo(2, 24, { 19: {} })
      const misread = { ...lower, lines: lower.lines.map((l, i) => (i === 8 ? { ...l, price: l.price + 0.1 } : l)) }
      const [top, bottom] = await read({ extraction: b.photo(0, 20, { 19: { cents: b.cents(19) + 10 } }), reread: b.photo(0, 20) }, misread)
      expect(photosOf(receiptOf(top!))).toEqual([top!, bottom!])
      expect(stateOf(bottom!, 17)).toMatchObject({ overlap: 1 })
      // Unten weicht die Summe zuerst ab (oben steht noch der falsche Preis); danach holt das obere Foto nach.
      expect([top, bottom].map((id) => reasons(id!))).toEqual([['price_uncertain'], ['sum_mismatch']])
      expect(catchUpOf(top!)).toBe('done')
      expect(stateOf(top!, 19)).toEqual({ cents: b.cents(19), price: 'ok', read: 'ok', overlap: 0 })
      expect(await summaryOf(receiptOf(top!))).toMatchObject({ status: 'ok', itemsTotalCents: b.total, problemCount: 0 })
      // Beide Lesungen bleiben; die Anzeige nennt für die Zeile den alten Preis als „andere Lesung“.
      const detail = await getJson<ReceiptDetail>(`/receipts/${receiptOf(top!)}`)
      const photo = detail.photos.find((p) => p.id === top)!
      const item = detail.items.find((i) => i.photoId === top && i.priceCents === b.cents(19))!
      expect(photo.reading).toMatchObject({
        rereadModel: 'mock-nachlesen',
        rereadReasons: ['price_uncertain'],
        winner: 'first',
        catchUp: { edge: 'bottom', itemId: item.id, rawText: item.rawText, adopted: true, firstCents: b.cents(19) + 10, secondCents: b.cents(19) },
      })
      expect(photo.reading.differences).toEqual([expect.objectContaining({ kind: 'price', cents: b.cents(19), otherCents: b.cents(19) + 10 })])
      // nicht übernommen (die zweite Lesung kann den Preis gar nicht lesen), erste Zeile ohne Kopf
      const c = bon()
      const [onlyLower] = await read(
        { extraction: c.photo(3, 10, { 3: { cents: c.cents(3) + 10 } }), reread: c.photo(3, 10, { 3: { cents: 0, status: 'unreadable' } }) },
        foreign(),
      )
      const lowerDetail = await getJson<ReceiptDetail>(`/receipts/${receiptOf(onlyLower!)}`)
      expect(lowerDetail.photos[0]!.reading.catchUp).toMatchObject({ edge: 'top', adopted: false, firstCents: c.cents(3) + 10, secondCents: 0 })
      expect(stateOf(onlyLower!, 0)).toMatchObject({ cents: c.cents(3) + 10, price: 'uncertain' })
    })

    it('vom Nachbarfoto übernommen: nichts nachzuholen', async () => {
      const b = bon()
      const [top, bottom] = await read(b.photo(0, 7, { 6: { cents: b.cents(6) + 10 } }), b.photo(3, 10))
      expect([top, bottom].map((id) => reasons(id!))).toEqual([[], []])
      expect([catchUpOf(top!), catchUpOf(bottom!)]).toEqual(['settled', null])
    })

    it('das spätere Foto scheitert oder gehört zu einem anderen Bon: nachgeholt, sobald es an der Reihe war', async () => {
      for (const later of [notAReceipt(), foreign()]) {
        const b = bon()
        const [top, other] = await read({ extraction: b.photo(0, 7, { 6: { cents: b.cents(6) + 10 } }), reread: b.photo(0, 7) }, later)
        expect(photoStatus(other!)).toBe(later.isReceipt ? 'done' : 'error')
        expect(reasons(top!)).toEqual(['price_uncertain'])
        expect(stateOf(top!, 6)).toMatchObject({ cents: b.cents(6), price: 'ok' })
      }
      // Mitten im Upload: erst nach dem letzten Foto, auch wenn ein späteres scheitert.
      const c = bon()
      const ids = await read({ extraction: c.photo(0, 7, { 6: { cents: c.cents(6) + 10 } }), reread: c.photo(0, 7) }, notAReceipt(), foreign(), foreign())
      expect(ids.map(reasons)).toEqual([['price_uncertain'], [], [], []])
    })

    it('hat der Nutzer den Preis inzwischen bestätigt oder geändert, wird nicht nachgeholt; sein Wert bleibt', async () => {
      for (const patch of [{ readStatus: 'ok' }, { priceCents: 4321 }] as const) {
        const b = bon()
        const wrong = b.cents(6) + 10
        await withParallel(1, async () => {
          const [top, other] = queue({ extraction: b.photo(0, 7, { 6: { cents: wrong } }), reread: b.photo(0, 7) }, { extraction: foreign(), delayMs: 300 })
          wakeWorker()
          // Das obere Foto ist fertig, das letzte wird noch gelesen.
          await untilDone(top!)
          expect(photoStatus(other!)).toBe('processing')
          const item = db.prepare('SELECT id FROM items WHERE photo_id = ? AND line_no = 6').get(top!) as { id: number }
          await send('PATCH', `/items/${item.id}`, patch)
          await workerIdle()
          expect({ patch, reasons: reasons(top!), catchUp: catchUpOf(top!) }).toEqual({ patch, reasons: [], catchUp: 'skipped' })
          expect(stateOf(top!, 6)).toMatchObject({ cents: 'priceCents' in patch ? 4321 : wrong })
        })
      }
    })

    it('mit der nachgestellten API: Kosten am Foto; bestätigt der Nutzer während des Aufrufs, bleibt sein Wert', async () => {
      for (const confirmMeanwhile of [false, true]) {
        const b = bon()
        const wrong = b.photo(0, 7, { 6: { cents: b.cents(6) + 10 } })
        let terraCalls = 0
        let photoId = 0
        await withParallel(1, () =>
          withFakeOpenAI(
            (model) => {
              if (model === 'gpt-6.1-terra') return ++terraCalls === 1 ? wrong : foreign()
              // Nachholen: Während des Aufrufs bestätigt der Nutzer den Preis („passt so“).
              if (confirmMeanwhile) {
                db.prepare("UPDATE items SET read_status = 'ok' WHERE line_no = 6 AND photo_id = (SELECT id FROM photos WHERE catch_up = 'queued')").run()
              }
              return b.photo(0, 7)
            },
            async (fake) => {
              const ids = await runPhotos('nachholen-a.jpg', 'nachholen-b.jpg')
              photoId = ids[0]!
              expect(fake.requests.filter((r) => r.body?.model === 'gpt-6.2-astra').length).toBe(1)
              expect(usageRows("photo_id = ? AND kind IN ('read', 'reread')", photoId)).toEqual([
                terraRow(photoId),
                usageRow(
                  'reread',
                  'gpt-6.2-astra',
                  { photo_id: photoId },
                  { input_tokens: 3000, cache_read_tokens: 0, cache_write_tokens: 0, output_tokens: 2000, reasoning_tokens: 1500 },
                  COST.astra,
                ),
              ])
            },
          ),
        )
        expect({ confirmMeanwhile, catchUp: catchUpOf(photoId), reasons: reasons(photoId) }).toEqual({ confirmMeanwhile, catchUp: 'done', reasons: ['price_uncertain'] })
        expect(stateOf(photoId, 6)).toMatchObject(confirmMeanwhile ? { cents: b.cents(6) + 10, read: 'ok', price: 'uncertain' } : { cents: b.cents(6), read: 'ok', price: 'ok' })
      }
    })

    it('nach einem Neustart: Liegen gebliebenes wird genau einmal nachgeholt, auch ein noch nicht entschiedenes Warten', async () => {
      let astra = 0
      const b = bon()
      const wrong = b.photo(0, 7, { 6: { cents: b.cents(6) + 10 } })
      let terraCalls = 0
      await withParallel(1, () =>
        withFakeOpenAI(
          (model) => {
            if (model === 'gpt-6.1-terra') return ++terraCalls === 1 ? wrong : foreign()
            astra++
            return b.photo(0, 7)
          },
          async () => {
            const [top] = await runPhotos('neustart-a.jpg', 'neustart-b.jpg')
            expect(astra).toBe(1)
            const reset = (state: string) => {
              db.prepare('UPDATE photos SET catch_up = ?, reread = NULL, reread_model = NULL WHERE id = ?').run(state, top!)
              db.prepare("UPDATE items SET price_cents = ?, price_status = 'uncertain', read_status = 'uncertain' WHERE photo_id = ? AND line_no = 6").run(b.cents(6) + 10, top!)
            }
            // beendet, während nachgelesen wurde: queued; beendet, bevor entschieden war: waiting
            for (const [state, calls] of [
              ['queued', 2],
              ['waiting', 3],
            ] as const) {
              reset(state)
              wakeWorker()
              await workerIdle()
              expect({ state, astra, catchUp: catchUpOf(top!) }).toEqual({ state, astra: calls, catchUp: 'done' })
              expect(stateOf(top!, 6)).toMatchObject({ cents: b.cents(6), price: 'ok' })
              // ein weiteres Anstoßen holt nichts noch einmal nach
              wakeWorker()
              await workerIdle()
              expect(astra).toBe(calls)
            }
          },
        ),
      )
    })
  })

  it('mit N = 1, 3 und 8 und vertauschter Lesedauer dieselben Entscheidungen', async () => {
    const run = (n: number, seed: number) =>
      withParallel(n, async () => {
        const [a, b, c, d, e] = [bon(), bon(), bon(), bon(), bon()]
        const photos: TestPhoto[] = [
          { extraction: a.photo(0, 7, { 6: { cents: a.cents(6) + 10 } }) }, // Randzeile, ersetzt
          { extraction: b.photo(3, 10, { 8: {} }) }, // unten zuerst, unsicher im Inneren
          { extraction: e.photo(0, 7, { 6: { cents: e.cents(6) + 10 } }), reread: e.photo(0, 7) }, // Randzeile, nachgeholt
          { extraction: a.photo(3, 10, { 8: {} }) }, // unsicher im Inneren
          { extraction: c.photo(0, 7, { 6: {} }) }, // Randzeile, unten genau so und sicher
          { extraction: b.photo(0, 7, { 2: {} }) }, // unsicher im Inneren
          { extraction: c.photo(3, 10) }, // ersetzt die Randzeile oben
          { extraction: d.photo(0, 10) }, // ganzer Bon ohne Zweifel
        ]
        const ids = await read(...photos.map((p, i) => ({ ...p, delayMs: ((i * 5 + seed * 3) % 7) * 12 })))
        // Am Ende stimmt die Summe aller Bons; der falsche Randpreis des ersten ist ausgeblendet, der von e nachgeholt.
        for (const id of ids) expect(await summaryOf(receiptOf(id))).toMatchObject(id === ids[2] ? { problemCount: 0, itemsTotalCents: e.sum(0, 7) } : { status: 'ok' })
        return { reasons: ids.map(reasons), catchUp: ids.map(catchUpOf) }
      })
    const expected = {
      reasons: [[], ['price_uncertain'], ['price_uncertain'], ['price_uncertain'], [], ['price_uncertain'], [], []],
      catchUp: ['settled', null, 'done', null, 'settled', null, null, null],
    }
    for (const seed of [0, 1, 2]) for (const n of [1, 3, 8]) expect({ n, seed, ...(await run(n, seed)) }).toEqual({ n, seed, ...expected })
  }, 20_000)

  it('bewertet nur probeweise: Während des Nachlesens ist von der ersten Lesung nichts gespeichert', async () => {
    const b = bon()
    // Der obere Teil steht schon da; probeweise wird der untere angehängt und wieder gelöst.
    const [top] = await read(b.photo(0, 7), foreign())
    const snapshot = () => ({
      photos: db.prepare('SELECT id, receipt_id, position, extraction IS NULL AS unread FROM photos ORDER BY id').all(),
      receipts: db.prepare('SELECT * FROM receipts ORDER BY id').all(),
      items: db.prepare('SELECT * FROM items ORDER BY id').all(),
      links: db.prepare('SELECT * FROM part_links ORDER BY id').all(),
    })
    const seen: Array<ReturnType<typeof snapshot>> = []
    await withFakeOpenAI(
      () => {
        seen.push(snapshot())
        return { ...b.photo(3, 10), total: (b.total + 10) / 100 }
      },
      async () => {
        const [bottom] = await runPhotos('wenig-probe.jpg')
        expect(reasons(bottom!)).toEqual(['sum_mismatch'])
        expect(photosOf(receiptOf(top!))).toEqual([top!, bottom!])
      },
    )
    // zwei Aufrufe: erste Lesung und Nachlesen; dazwischen hat sich nichts geändert
    expect(seen.length).toBe(2)
    expect(seen[1]).toEqual(seen[0]!)
  })

  it('scheitert die Bewertung nach der ersten Lesung, stehen deren Tokens und Kosten am Foto', async () => {
    const b = bon()
    // Nachgestellter Fehler beim probeweisen Zuordnen (in `judge`): Keine Zeile mit diesem Text lässt sich anlegen.
    db.exec(`CREATE TEMP TRIGGER kaputt BEFORE INSERT ON items WHEN NEW.raw_text = 'KAPUTT' BEGIN SELECT RAISE(ABORT, 'nachgestellt'); END`)
    try {
      await withFakeOpenAI(
        () => {
          const e = b.photo(0, 10)
          return { ...e, lines: [...e.lines, { ...e.lines[0]!, rawText: 'KAPUTT', name: 'Kaputt', price: 0 }] }
        },
        async (fake) => {
          const [id] = await runPhotos('wenig-kaputt.jpg')
          expect(photoStatus(id!)).toBe('error')
          expect(fake.requests.filter((r) => r.path === '/v1/responses').map((r) => r.body?.model)).toEqual(['gpt-6.1-terra'])
          expect(usageRows('photo_id = ?', id!)).toEqual([terraRow(id!)])
        },
      )
    } finally {
      db.exec('DROP TRIGGER kaputt')
    }
  })

  it('mit unsichtbaren Zeichen dieselben Entscheidungen, auch unter einem älteren Foto, das sie noch hat (PLAN.md Abschnitt 23)', async () => {
    const unclean = (e: Extraction, c: string): Extraction => ({
      ...e,
      merchant: [...e.merchant!].join(c),
      lines: e.lines.map((l) => ({ ...l, rawText: [...l.rawText].join(c) })),
    })
    for (const older of [false, true]) {
      // Die unsichere Randzeile oben steht unten sicher, gleich oder mit anderem Preis: Es gilt die Zeile unten.
      for (const wrongBy of [0, 10]) {
        const b = bon(24)
        const upper = unclean(b.photo(0, 20, { 19: { cents: b.cents(19) + wrongBy } }), '\u00AD')
        const [top] = await read(upper, foreign())
        if (older) {
          // gespeichert wie vor der Bereinigung
          db.prepare('UPDATE photos SET extraction = ? WHERE id = ?').run(JSON.stringify(upper), top!)
          db.prepare('UPDATE receipts SET merchant = ? WHERE id = ?').run(upper.merchant, receiptOf(top!))
          upper.lines.forEach((l, i) => db.prepare('UPDATE items SET raw_text = ? WHERE photo_id = ? AND line_no = ?').run(l.rawText, top!, i))
        }
        // dazu in der Überlappung ein anders gelesener Preis und unten ein unsicherer Preis im Inneren
        const lower = b.photo(2, 24, { 22: {} })
        const misread = { ...lower, lines: lower.lines.map((l, i) => (i === 8 ? { ...l, price: l.price + 0.1 } : l)) }
        const [bottom] = await read(unclean(misread, '\u200B'))
        expect({ older, wrongBy, photos: photosOf(receiptOf(top!)) }).toEqual({ older, wrongBy, photos: [top!, bottom!] })
        // Oben wird am Ende des ersten Uploads nachgeholt (die zweite Lesung ist dieselbe), das Foto darunter kommt
        // erst danach und übernimmt die Zeile.
        expect({ older, wrongBy, reasons: [top!, bottom!].map(reasons) }).toEqual({ older, wrongBy, reasons: [['price_uncertain'], ['price_uncertain']] })
        expect(stateOf(top!, 19)).toEqual({ cents: b.cents(19) + wrongBy, price: 'uncertain', read: 'uncertain', overlap: 1 })
        expect(stateOf(bottom!, 17)).toMatchObject({ cents: b.cents(19), overlap: 0 })
        expect(await summaryOf(receiptOf(top!))).toMatchObject({ status: 'ok', itemsTotalCents: b.total })
      }
    }
  })

  it('judgeAlone (Bewertungswerkzeug) bewertet wie vor Abschnitt 22: Jeder unsichere Preis löst aus', async () => {
    const { judgeAlone } = await import('./ai.ts')
    const { rereadReasons } = await import('./logic.ts')
    const b = bon()
    const judged = (e: Extraction) => rereadReasons(judgeAlone(e))
    expect(judged(b.photo(0, 10))).toEqual([])
    expect(judged(b.photo(0, 10, { 3: {} }))).toEqual(['price_uncertain'])
    expect(judged(b.photo(0, 10, { 3: { cents: b.cents(3) + 10 } }))).toEqual(['sum_mismatch', 'price_uncertain'])
    expect(judged(b.photo(0, 7, { 6: {} }))).toEqual(['price_uncertain', 'total_missing'])
    expect(judgeAlone(b.photo(0, 7, { 6: {} })).waitsForNeighbor).toBe(false)
  })
})

describe('Zeile auf dem Foto markieren (PLAN.md Abschnitt 21)', () => {
  const located = (id: number) =>
    db.prepare('SELECT line_positions AS positions, locate_status AS status FROM photos WHERE id = ?').get(id) as { positions: string | null; status: string | null }
  const marks = async (photoId: number) =>
    (await getJson<ReviewResponse>('/review')).groups
      .flatMap((g) => g.items)
      .filter((i) => i.photoId === photoId)
      .map((i) => i.mark)

  /** Nachgestellte API mit eingeschalteter Suche; `answer` antwortet auf die Suche (Zeilenzahl) oder liefert einen Fehler. */
  async function withLocate<T>(
    read: () => unknown,
    answer: (lineCount: number) => number[][] | FakeHttpError,
    fn: (locateRequests: () => FakeRequest[], fake: FakeOpenAI) => Promise<T>,
  ): Promise<T> {
    const isLocate = (r: FakeRequest) => r.path === '/v1/responses' && String(r.body?.input?.[0]?.content?.[0]?.text).startsWith('Auf dem Foto ist ein Kassenzettel')
    let pending: number[][] | null = null
    return withFakeOpenAI(
      () => {
        const positions = pending
        pending = null
        return positions ? { positions } : read()
      },
      (fake) => {
        config.ai.locateModel = 'gpt-6.1-terra'
        return fn(() => fake.requests.filter(isLocate), fake)
      },
      (req) => {
        if (!isLocate(req)) return null
        const lines = [...(req.body.input[0].content[0].text as string).matchAll(/^\d+: .+ \| -?\d+,\d\d$/gm)].length
        const reply = answer(lines)
        if (reply instanceof FakeHttpError) return reply
        pending = reply
        return null
      },
    )
  }

  const straight = (n: number) => Array.from({ length: n }, (_, i) => [i, 250, 300 + i * 20, 750, 305 + i * 20])
  /** Name nur vermutet: Die erste Zeile bleibt offen und damit eine Frage. */
  const withQuestion = (merchant: string) => () =>
    fakeReceipt(merchant, [fakeLine('KNOBL.BAG 2ST', 'Knoblauchbaguette', 1.79, { nameSource: 'guess' }), fakeLine('VOLLKORNBROT', 'Vollkornbrot', 2.29)], 4.08)

  it('sucht die Zeilen nur für Fotos mit einer Frage und liefert die Markierung in der Prüfliste', async () => {
    const [asked] = await runPhotos('bon.jpg')
    expect(located(asked!).status).toBe('done')
    const own = await marks(asked!)
    expect(own.length).toBeGreaterThan(0)
    // gerade, zweite von vier Zeilen (Mock: erste bei y = 280, Abstand 30)
    expect(own[0]).toMatchObject({ x1: 250 / 999, y1: 310 / 999, x2: 750 / 999, y2: 310 / 999 })

    const [tilted] = await runPhotos('bon-schief.jpg')
    const [mark] = await marks(tilted!)
    expect(mark!.y2 - mark!.y1).toBeCloseTo(40 / 999, 6)
  })

  it('bleibt bei der Schätzung, wenn die Suche scheitert oder Unsinn liefert – ohne neuen Versuch', async () => {
    for (const name of ['bon-ohnelage.jpg', 'bon-wirr.jpg']) {
      const [id] = await runPhotos(name)
      expect([name, located(id!), photoStatus(id!)]).toEqual([name, { positions: null, status: 'error' }, 'done'])
      expect(new Set(await marks(id!))).toEqual(new Set([null]))
      // Fehler im Hintergrund stört nichts und wird nicht wiederholt
      wakeWorker()
      expect(workerActive()).toBe(0)
      await workerIdle()
      expect(located(id!).status).toBe('error')
    }
  })

  it('ein eigener Aufruf nach dem Einordnen, mit dem Foto und den gelesenen Zeilen; Kosten getrennt', async () => {
    await withLocate(withQuestion('Suchmarkt A'), straight, async (requests) => {
      const [id] = await runPhotos('suche-a.jpg')
      expect(requests()).toHaveLength(1)
      const body = requests()[0]!.body
      expect(body).toMatchObject({ model: 'gpt-6.1-terra', store: false, prompt_cache_options: { mode: 'explicit' }, reasoning: { effort: 'low' } })
      const [text, image] = body.input[0].content as [{ text: string }, { type: string }]
      expect(text.text).toEndWith('0: KNOBL.BAG 2ST | 1,79\n1: VOLLKORNBROT | 2,29')
      expect(image.type).toBe('input_image')
      expect(JSON.parse(located(id!).positions!)).toEqual([
        [250, 300, 750, 305],
        [250, 320, 750, 325],
      ])
      expect(usageRows("photo_id = ? AND kind = 'locate'", id!)).toEqual([{ ...terraRow(id!), kind: 'locate' }])
      expect(await apiCost(receiptOf(id!))).toMatchObject({ locateMicroUsd: COST.terra, readMicroUsd: COST.terra, totalMicroUsd: 2 * COST.terra + COST.luna + COST.decide })
    })
  })

  it('kostet nichts ohne Frage, bei doppelten und ausgeschlossenen Bons und wenn es abgeschaltet ist', async () => {
    const clean = () => fakeReceipt('Suchmarkt B', [fakeLine('BIO BANANEN', 'Bio-Bananen', 1.79), fakeLine('VOLLKORNBROT', 'Vollkornbrot', 2.29)], 4.08)
    await withLocate(clean, straight, async (requests) => {
      const [id] = await runPhotos('suche-b.jpg')
      expect([located(id!).status, requests().length]).toEqual([null, 0])
    })
    const twice = withQuestion('Suchmarkt C')()
    await withLocate(() => ({ ...twice, time: '10:00' }), straight, async (requests) => {
      const [first] = await runPhotos('suche-c1.jpg')
      const [copy] = await runPhotos('suche-c2.jpg')
      const duplicate = db.prepare('SELECT duplicate_of FROM receipts WHERE id = ?').get(receiptOf(copy!)) as { duplicate_of: number | null }
      expect(duplicate.duplicate_of).toBe(receiptOf(first!))
      expect([located(first!).status, located(copy!).status, requests().length]).toEqual(['done', null, 1])
    })
    await withLocate(withQuestion('Suchmarkt D'), straight, async (requests) => {
      config.ai.locateModel = null
      const [id] = await runPhotos('suche-d.jpg')
      expect([located(id!).status, requests().length]).toEqual([null, 0])

      // Wartet noch, aber der Bon wurde inzwischen ausgeschlossen: kein Aufruf.
      config.ai.locateModel = 'gpt-6.1-terra'
      db.prepare("UPDATE photos SET locate_status = 'queued' WHERE id = ?").run(id!)
      db.prepare('UPDATE receipts SET excluded = 1 WHERE id = ?').run(receiptOf(id!))
      wakeWorker()
      await workerIdle()
      expect([located(id!).status, requests().length]).toEqual([null, 0])
      db.prepare('UPDATE receipts SET excluded = 0 WHERE id = ?').run(receiptOf(id!))
    })
  })

  it('entfällt, wenn die Frage inzwischen beantwortet ist; nach einem Neustart geht es weiter', async () => {
    const bakery = await categoryId('backwaren')
    await withLocate(withQuestion('Suchmarkt E'), straight, async (requests) => {
      config.ai.locateModel = null
      const ids = await runPhotos('suche-e1.jpg', 'suche-e2.jpg')
      expect(requests()).toHaveLength(0)
      // Zustand nach einem Absturz: beide warten noch, beim ersten ist alles beantwortet
      db.prepare(`UPDATE photos SET locate_status = 'queued' WHERE id IN (?, ?)`).run(...(ids as [number, number]))
      db.prepare("UPDATE items SET category_id = ?, category_source = 'user', health = 'preferred', health_source = 'user' WHERE photo_id = ? AND kind = 'item'").run(bakery, ids[0]!)
      config.ai.locateModel = 'gpt-6.1-terra'
      wakeWorker()
      await workerIdle()
      expect(ids.map((id) => located(id).status)).toEqual([null, 'done'])
      expect(requests()).toHaveLength(1)
    })
  })

  it('ein gescheiterter Aufruf steht bei den Kosten und wird nicht wiederholt', async () => {
    await withLocate(withQuestion('Suchmarkt F'), () => httpError(400), async (requests) => {
      const [id] = await runPhotos('suche-f.jpg')
      expect(located(id!)).toEqual({ positions: null, status: 'error' })
      expect(photoStatus(id!)).toBe('done')
      expect(usageRows("photo_id = ? AND kind = 'locate'", id!)).toEqual([usageRow('locate', 'gpt-6.1-terra', { photo_id: id! }, { failed: 1 }, null)])
      wakeWorker()
      await workerIdle()
      expect(requests()).toHaveLength(1)
    })
  })

  it('kommt erst dran, wenn kein Foto mehr wartet, und verwirft die Lage beim neuen Lesen', async () => {
    const parallel = config.ai.parallel
    config.ai.parallel = 1
    try {
      await withLocate(withQuestion('Suchmarkt G'), straight, async (_requests, fake) => {
        await runPhotos('suche-g1.jpg', 'suche-g2.jpg')
        const kinds = fake.requests
          .filter((r) => r.path === '/v1/responses' && r.body.model === 'gpt-6.1-terra')
          .map((r) => (String(r.body.input[0].content[0].text).startsWith('Auf dem Foto') ? 'suchen' : 'lesen'))
        expect(kinds).toEqual(['lesen', 'lesen', 'suchen', 'suchen'])
      })
    } finally {
      config.ai.parallel = parallel
    }
    const [id] = await runPhotos('bon.jpg')
    expect(located(id!).status).toBe('done')
    db.prepare('DELETE FROM items WHERE photo_id = ?').run(id!)
    db.prepare("UPDATE photos SET status = 'error', receipt_id = NULL, original_name = 'bon-ohnelage.jpg' WHERE id = ?").run(id!)
    await api.request(`/photos/${id}/retry`, { method: 'POST' })
    await workerIdle()
    expect(located(id!)).toEqual({ positions: null, status: 'error' })
  })
})

describe('Unsichtbare Zeichen (PLAN.md Abschnitt 23)', () => {
  const INVISIBLE = /[\u00AD\u200B\u2060\uFEFF]/
  const storedReading = (id: number) => db.prepare('SELECT extraction, reread FROM photos WHERE id = ?').get(id) as { extraction: string; reread: string | null }
  const itemsOf = (photoId: number) =>
    db
      .prepare('SELECT id, raw_text, rule_key, name, note, category_id, category_source, health, health_source FROM items WHERE photo_id = ? ORDER BY line_no')
      .all(photoId) as Array<{ id: number; raw_text: string; rule_key: string }>
  const asked = async (photoId: number) => (await getJson<ReviewResponse>('/review')).groups.flatMap((g) => g.items).filter((i) => i.photoId === photoId)

  it('bereinigt eine Lesung vor dem Speichern; die Prüfliste findet die Zeile auf dem Foto und markiert sie', async () => {
    const bon = reading(['BIO BA\u00ADNANEN', 'Mus\u00ADter\u200Bsaft\t0,5\u00A0L'], { merchant: 'Saft\u00ADladen', time: '08:01' })
    // Nur vermutet: bleibt offen und damit eine Frage.
    Object.assign(bon.lines[1]!, { name: 'Muster\u200Bsaft', nameSource: 'guess', note: 'Kürzel\nver\u2060mutet' })
    storeReading('uz-bereinigt', bon)
    const [photoId] = await runPhotos('lesung-uz-bereinigt.jpg')

    const { extraction } = storedReading(photoId!)
    expect(extraction).not.toMatch(INVISIBLE)
    const texts = ['BIO BANANEN', 'Mustersaft 0,5 L']
    expect((JSON.parse(extraction) as Extraction).lines.map((l) => l.rawText)).toEqual(texts)
    expect(itemsOf(photoId!).map((i) => i.raw_text)).toEqual(texts)
    expect(itemsOf(photoId!)[1]).toMatchObject({ rule_key: 'MUSTERSAFT 0 5 L', name: 'Mustersaft', note: 'Kürzel vermutet' })
    expect((await summaryOf(receiptOf(photoId!))).merchant).toBe('Saftladen')

    const [question, ...more] = await asked(photoId!)
    expect(more).toEqual([])
    expect(question).toMatchObject({ rawText: 'Mustersaft 0,5 L', lineNo: 1, photo: { id: photoId!, lineCount: 2 } })
    // zweite von zwei Zeilen (Mock: erste bei y = 280, Abstand 30)
    expect(question!.mark).toMatchObject({ y1: 310 / 999, y2: 310 / 999 })
  })

  it('findet die Zeile auch auf älteren Fotos, deren Lesung und Position das Zeichen noch haben', async () => {
    const [photoId] = await runPhotos('bon.jpg')
    const [before] = await asked(photoId!)
    expect(before!.lineNo).toBeNumber()
    expect(before!.mark).not.toBeNull()
    const old = 'KNOBL.\u00ADBAG 2ST'
    db.prepare(`UPDATE photos SET extraction = json_set(extraction, '$.lines[' || ? || '].rawText', ?) WHERE id = ?`).run(before!.lineNo!, old, photoId!)
    db.prepare('UPDATE items SET raw_text = ? WHERE id = ?').run(old, before!.id)
    const still = (await asked(photoId!)).find((i) => i.id === before!.id)!
    expect(still).toMatchObject({ rawText: old, lineNo: before!.lineNo, mark: before!.mark })

    // Deshalb bleibt der Bestand, wie er ist: Nur an einer Stelle bereinigt, fehlte der Ausschnitt.
    db.prepare('UPDATE items SET raw_text = ? WHERE id = ?').run('KNOBL.BAG 2ST', before!.id)
    expect((await asked(photoId!)).find((i) => i.id === before!.id)).toMatchObject({ lineNo: null, photo: null, mark: null })
    db.prepare('UPDATE items SET raw_text = ? WHERE id = ?').run(old, before!.id)
  })

  it('eine gemerkte Regel gilt, egal mit welchem unsichtbaren Zeichen der Text gelesen wird', async () => {
    storeReading('uz-regel-a', reading(['Regel\u00ADschorle 1L'], { merchant: 'Kiosk Alpha', time: '08:11' }))
    storeReading('uz-regel-b', reading(['Regelschor\u200Ble 1L'], { merchant: 'Bude Beta', time: '17:45' }))
    const [first] = await runPhotos('lesung-uz-regel-a.jpg')
    const [item] = itemsOf(first!)
    const drinks = await categoryId('getraenke')
    await send('PATCH', `/items/${item!.id}`, { categoryId: drinks, remember: true })
    await send('PATCH', `/items/${item!.id}`, { health: 'not_preferred' })

    const [second] = await runPhotos('lesung-uz-regel-b.jpg')
    expect(itemsOf(second!)).toEqual([
      expect.objectContaining({ rule_key: 'REGELSCHORLE 1L', category_id: drinks, category_source: 'rule', health: 'not_preferred', health_source: 'rule' }),
    ])
    expect(db.prepare("SELECT count(*) AS n FROM rules WHERE rule_key LIKE 'REGEL%SCHOR%LE%'").get()).toEqual({ n: 1 })
  })

  it('bereinigt auch das Nachlesen, bevor beide Lesungen bewertet und verglichen werden', async () => {
    // Derselbe Text mit anderen unsichtbaren Zeichen; wirklich verschieden ist nur der Preis.
    const first = fakeReceipt('Nachlese\u00ADladen', [fakeLine('Gou\u00ADda jung', 'Gou\u200Bda', 2.69, { priceStatus: 'uncertain' }), fakeLine('BIO BANANEN', 'Bio-Bananen', 1.79)], 4.78)
    const second = fakeReceipt('Nachleseladen\uFEFF', [fakeLine('Gouda\u2060 jung', 'Gouda\u00AD jung', 2.99), fakeLine('BIO BANA\u00ADNEN', 'Bio-Bananen', 1.79)], 4.78)
    await withFakeOpenAI(
      (model) => (model === 'gpt-6.2-astra' ? second : first),
      async () => {
        const [photoId] = await runPhotos('uz-nachlesen.jpg')
        const { extraction, reread } = storedReading(photoId!)
        expect(extraction + reread!).not.toMatch(INVISIBLE)
        expect(JSON.parse(extraction)).toMatchObject({ merchant: 'Nachleseladen', lines: [{ rawText: 'Gouda jung', name: 'Gouda jung' }, { rawText: 'BIO BANANEN' }] })
        expect(JSON.parse(reread!)).toMatchObject({ winner: 'reread', other: { merchant: 'Nachleseladen', lines: [{ rawText: 'Gouda jung', name: 'Gouda' }, {}] } })
        const [gouda] = itemsOf(photoId!)
        expect(gouda!.raw_text).toBe('Gouda jung')
        expect((await getJson<ReceiptDetail>(`/receipts/${receiptOf(photoId!)}`)).photos[0]!.reading.differences).toEqual([
          { kind: 'price', itemId: gouda!.id, rawText: 'Gouda jung', cents: 299, otherCents: 269 },
        ])
      },
    )

    const { readReceipt } = await import('./ai.ts')
    storeReading('uz-bewerten', reading(['Mus\u00ADtersaft']))
    const judged: string[] = []
    await readReceipt(Buffer.alloc(0), 'lesung-uz-bewerten.jpg', { provider: 'mock', model: 'mock', rereadModel: 'mock-nachlesen' }, (e) => {
      judged.push(e.lines[0]!.rawText)
      return { sumOk: false, uncertainPrices: 0, uncertainLines: 0, totalExpected: true }
    })
    expect(judged).toEqual(['Mustersaft', 'Mustersaft'])
  })

  it('bereinigt eingegebene Namen und lehnt einen Namen nur aus unsichtbaren Zeichen ab', async () => {
    storeReading('uz-hand', reading(['Handbon Zeile'], { merchant: 'Handladen', time: '19:03' }))
    const [photoId] = await runPhotos('lesung-uz-hand.jpg')
    const receiptId = receiptOf(photoId!)
    const item = await send<Item>('POST', `/receipts/${receiptId}/items`, { name: ' Hand\u00ADsaft\u200B  klein ', priceCents: 100 })
    expect(item).toMatchObject({ rawText: 'Handsaft klein', name: 'Handsaft klein' })
    expect(db.prepare('SELECT rule_key FROM items WHERE id = ?').get(item.id)).toEqual({ rule_key: 'HANDSAFT KLEIN' })
    expect(await send<Item>('PATCH', `/items/${item.id}`, { name: 'Hand\u2060saft' })).toMatchObject({ rawText: 'Handsaft klein', name: 'Handsaft' })
    await send('POST', `/receipts/${receiptId}/items`, { name: '\u00AD \u200B', priceCents: 100 }, 400)
    await send('PATCH', `/items/${item.id}`, { name: '\uFEFF' }, 400)
    expect((await send<ReceiptDetail>('PATCH', `/receipts/${receiptId}`, { merchant: ' Hand\u00ADladen Nord ' })).merchant).toBe('Handladen Nord')
    expect((await send<ReceiptDetail>('PATCH', `/receipts/${receiptId}`, { merchant: '\u200B' })).merchant).toBeNull()
  })
})

// ---- Ein Upload, drei Bilder (PLAN.md Abschnitt 24) -------------------------------------------------

describe('Ein Upload, drei Bilder (PLAN.md Abschnitt 24)', () => {
  type Files = { file: string; original_file: string | null; preview_file: string | null }
  const filesOf = (id: number) => db.prepare('SELECT file, original_file, preview_file FROM photos WHERE id = ?').get(id) as Files
  /** Pfade aller Bilder eines Fotos, die laut Datenbank da sein sollen. */
  const pathsOf = (f: Files) => [
    path.join(uploadDir, f.file),
    ...(f.original_file ? [path.join(originalDir, f.original_file)] : []),
    ...(f.preview_file ? [path.join(previewDir, f.preview_file)] : []),
  ]
  const exist = (paths: string[]) => paths.map((p) => fs.existsSync(p))

  /** Original, wie der Browser es von einem 12-MP-Handyfoto schickt: 3024 × 4032, JPEG 90, ohne EXIF. */
  async function browserOriginal(): Promise<Uint8Array<ArrayBuffer>> {
    const pixels = crypto.getRandomValues(new Uint8Array(48 * 64 * 3))
    const img = sharp(Buffer.from(pixels), { raw: { width: 48, height: 64, channels: 3 } }).resize(3024, 4032, { kernel: 'nearest' })
    return bytesOf(await img.jpeg({ quality: 90 }).toBuffer())
  }

  it('schickt dem Modell nur die Modellfassung, mit imageDetail original (Lesen, Nachlesen, Zeilen suchen)', async () => {
    const isLocate = (r: FakeRequest) => String(r.body?.input?.[0]?.content?.[0]?.text).startsWith('Auf dem Foto ist ein Kassenzettel')
    const sent = await browserOriginal()
    await withFakeOpenAI(
      // Summe weicht ab (Nachlesen), ein Name ist nur vermutet (Frage, also Zeilen suchen)
      () => fakeReceipt('Bildermarkt', [fakeLine('KNOBL.BAG 2ST', 'Knoblauchbaguette', 1.79, { nameSource: 'guess' }), fakeLine('VOLLKORNBROT', 'Vollkornbrot', 2.29)], 5.08),
      async (fake) => {
        config.ai.locateModel = 'gpt-6.1-terra'
        const out = await upload([{ name: 'IMG_7001.jpeg', data: sent }])
        const files = filesOf(out.photoIds[0]!)
        const model = fs.readFileSync(path.join(uploadDir, files.file))
        const images = fake.requests.flatMap((r) =>
          r.path === '/v1/responses'
            ? (r.body.input[0].content as Array<{ type: string; image_url?: string; detail?: string }>)
                .filter((c) => c.type === 'input_image')
                .map((c) => ({ model: r.body.model as string, locate: isLocate(r), detail: c.detail, bytes: Buffer.from(c.image_url!.split(',')[1]!, 'base64') }))
            : [],
        )
        expect(images.map(({ model, locate, detail }) => ({ model, locate, detail }))).toEqual([
          { model: 'gpt-6.1-terra', locate: false, detail: 'original' },
          { model: 'gpt-6.2-astra', locate: false, detail: 'original' },
          { model: 'gpt-6.1-terra', locate: true, detail: 'original' },
        ])
        for (const i of images) expect(sha(i.bytes)).toBe(sha(model))
        expect(sha(model)).not.toBe(sha(sent))
        expect(await sharp(images[0]!.bytes).metadata()).toMatchObject({ width: 2000, height: 2667 })
      },
    )
  })

  it('setzt imageDetail original nur bei OpenAI und Modellen, die heute schon so lesen', async () => {
    const { imagePart } = await import('./ai.ts')
    const detail = (provider: 'openai' | 'openai-compatible' | 'mock', model: string) =>
      (imagePart(Buffer.from('x'), { provider, model }).providerOptions?.openai as { imageDetail?: string } | undefined)?.imageDetail ?? null
    expect(['gpt-6.1-terra', 'gpt-6.2-astra', 'gpt-6-luna', 'gpt-5.6', 'gpt-7'].map((m) => detail('openai', m))).toEqual(Array(5).fill('original'))
    // gpt-5.4 ist ohne gemessen, ältere kennen es nicht, andere Anbieter auch nicht
    expect(['gpt-5.4', 'gpt-5.2', 'gpt-5.1', 'gpt-5', 'gpt-4.1', 'gpt-4o', 'o3'].map((m) => detail('openai', m))).toEqual(Array(7).fill(null))
    expect([detail('openai-compatible', 'gpt-6.1-terra'), detail('mock', 'mock')]).toEqual([null, null])
  })

  it('löscht mit einem Foto und mit einem Bon alle Bilder; Zusammensetzen und Trennen behalten sie', async () => {
    const a = (await upload([{ name: 'drei-bilder-a.jpg' }])).photoIds[0]!
    const b = (await upload([{ name: 'drei-bilder-b.jpg' }])).photoIds[0]!
    const paths = [...pathsOf(filesOf(a)), ...pathsOf(filesOf(b))]
    expect(paths.length).toBe(6)
    expect(exist(paths)).toEqual(Array(6).fill(true))

    await send('POST', `/receipts/${receiptOf(a)}/merge`, { intoReceiptId: receiptOf(b) })
    expect(receiptOf(a)).toBe(receiptOf(b))
    expect(exist(paths)).toEqual(Array(6).fill(true))
    const merged = receiptOf(b)
    const lower = photosOf(merged)[1]!
    const { receiptId: split } = await send<{ receiptId: number }>('POST', `/receipts/${merged}/split`, { photoId: lower })
    expect(split).not.toBe(merged)
    expect(exist(paths)).toEqual(Array(6).fill(true))

    // Bon löschen: alle Bilder seiner Fotos, die des anderen Bons bleiben
    const gone = pathsOf(filesOf(lower))
    const kept = paths.filter((p) => !gone.includes(p))
    expect((await api.request(`/receipts/${split}`, { method: 'DELETE' })).status).toBe(200)
    expect([exist(gone), exist(kept)]).toEqual([[false, false, false], [true, true, true]])

    // Foto ohne Bon (nicht lesbar) löschen
    const [failed] = (await upload([{ name: 'drei-bilder-unscharf.jpg' }])).photoIds
    expect(photoStatus(failed!)).toBe('error')
    const failedPaths = pathsOf(filesOf(failed!))
    expect(exist(failedPaths)).toEqual([true, true, true])
    expect((await api.request(`/photos/${failed}`, { method: 'DELETE' })).status).toBe(200)
    expect(exist(failedPaths)).toEqual([false, false, false])
  })

  it('ein neues Foto mit der ID eines gelöschten bekommt neue Bildadressen (der Browser speichert Bilder einen Tag)', async () => {
    const queuePhoto = async (id: number) =>
      (await getJson<QueueResponse>('/queue')).entries.flatMap((e) => (e.kind === 'photo' && e.photo.id === id ? [e.photo] : []))[0]!
    const [first] = (await upload([{ name: 'drei-bilder-weg-unscharf.jpg' }])).photoIds
    const before = await queuePhoto(first!)
    expect((await api.request(`/photos/${first}`, { method: 'DELETE' })).status).toBe(200)
    // das neueste Foto gelöscht: SQLite vergibt seine ID wieder
    const [second] = (await upload([{ name: 'drei-bilder-neu-unscharf.jpg' }])).photoIds
    expect(second).toBe(first!)
    const after = await queuePhoto(second!)
    expect(after.imageUrl).not.toBe(before.imageUrl)
    expect(after.previewUrl).not.toBe(before.previewUrl)
    expect([after.imageUrl, after.previewUrl]).toEqual([urlOf(second!), urlOf(second!, 'preview')])
    // die Adresse mit `v` liefert die Bilder des neuen Fotos, weiter mit Zwischenspeicher
    const files = filesOf(second!)
    for (const [url, file] of [
      [after.imageUrl, path.join(uploadDir, files.file)],
      [after.previewUrl, path.join(previewDir, files.preview_file!)],
    ] as const) {
      const res = await api.request(url.replace(/^\/api/, ''))
      expect([res.status, res.headers.get('Cache-Control')]).toEqual([200, 'private, max-age=86400'])
      expect(Buffer.from(await res.arrayBuffer()).equals(fs.readFileSync(file))).toBe(true)
    }
  })

  it('ältere Fotos: kein Original (404), die Vorschau entsteht beim ersten Abruf aus der Modellfassung', async () => {
    const [old] = await runPhotos('drei-bilder-alt.jpg')
    // Wie vor Schritt 15: nur die Modellfassung in uploads/, ein echtes Bild
    const model = await sharp({ create: { width: 2000, height: 2667, channels: 3, background: '#f4f4f0' } }).jpeg({ quality: 82 }).toBuffer()
    fs.writeFileSync(path.join(uploadDir, filesOf(old!).file), model)
    expect(filesOf(old!)).toMatchObject({ original_file: null, preview_file: null })

    const original = await api.request(`/photos/${old}/original`)
    expect(original.status).toBe(404)
    expect(await original.text()).toBe('Zu diesem Foto gibt es kein Original')

    const [first, second] = await Promise.all([api.request(`/photos/${old}/preview`), api.request(`/photos/${old}/preview`)])
    const bytes = Buffer.from(await first!.arrayBuffer())
    expect(Buffer.from(await second!.arrayBuffer()).equals(bytes)).toBe(true)
    expect(await sharp(bytes).metadata()).toMatchObject({ format: 'jpeg', width: 320, height: 426 })
    const files = filesOf(old!)
    expect(files.preview_file).toBe(files.file)
    expect(fs.readFileSync(path.join(previewDir, files.preview_file!)).equals(bytes)).toBe(true)
    // Modellfassung unverändert, kein Original erfunden
    expect(fs.readFileSync(path.join(uploadDir, files.file)).equals(model)).toBe(true)
    expect(files.original_file).toBeNull()

    // Lässt sich keine Vorschau machen, kommt die Modellfassung (und nichts wird vermerkt).
    const [broken] = await runPhotos('drei-bilder-kaputt.jpg')
    const res = await api.request(`/photos/${broken}/preview`)
    expect(res.status).toBe(200)
    expect(Buffer.from(await res.arrayBuffer()).equals(fs.readFileSync(path.join(uploadDir, filesOf(broken!).file)))).toBe(true)
    expect(filesOf(broken!).preview_file).toBeNull()

    // Löschen nimmt auch die nachträglich gemachte Vorschau mit
    const paths = pathsOf(filesOf(old!))
    expect(exist(paths)).toEqual([true, true])
    expect((await api.request(`/receipts/${receiptOf(old!)}`, { method: 'DELETE' })).status).toBe(200)
    expect(exist(paths)).toEqual([false, false])
  })
})

describe('Auswertung über beliebige Zeiträume (PLAN.md Abschnitt 26)', () => {
  it('/stats: Monate bis heute in TZ, Händler und Grenze von 100 Jahren', async () => {
    await runPhotos('startseite.jpg') // Mock-Bon von heute
    const day = today()
    const s = await getJson<StatsResponse>('/stats')
    expect([s.from, s.to]).toEqual([`${day.slice(0, 7)}-01`, day])
    expect(s.months.length).toBe(6)
    expect(s.months.at(-1)).toMatchObject({ month: day.slice(0, 7), coverage: 'running' })
    expect(s.months.at(-1)!.totalCents).toBe(s.totalCents)
    expect(s.merchants.reduce((n, m) => n + m.cents, 0)).toBe(s.totalCents)
    expect(s.recordedFrom! <= day).toBe(true)

    const all = await getJson<StatsResponse>('/stats?from=2000-01-01&to=2099-12-31')
    expect(all.months.length).toBe(1200)
    expect(all.months.filter((m) => m.coverage === 'running').map((m) => m.month)).toEqual([day.slice(0, 7)])
    expect(all.months.reduce((n, m) => n + m.totalCents, 0)).toBe(all.totalCents)
    expect((await api.request('/stats?from=1999-12-31&to=2099-12-31')).status).toBe(400)
  })
})

describe('Einkauf ohne Bon von Hand eintragen (PLAN.md Abschnitt 27)', () => {
  const create = (body: unknown, status = 200) => send<ReceiptDetail>('POST', '/receipts', body, status)

  it('legt einen Bon ohne Fotos an, der sofort zählt und nichts zu klären hat', async () => {
    const day = addDays(today(), -1)
    const backwaren = await categoryId('backwaren')
    const before = await getJson<StatsResponse>(`/stats?from=${day}&to=${day}`)
    const r = await create({ merchant: 'Bäckerei Korn', date: day, items: [{ priceCents: 400, categoryId: backwaren }] })
    expect(r).toMatchObject({
      origin: 'manual',
      merchant: 'Bäckerei Korn',
      date: day,
      dateSource: 'user',
      dateIssue: null,
      printedTotalCents: null,
      itemsTotalCents: 400,
      itemCount: 1,
      photoCount: 0,
      photos: [],
      status: 'ok',
      statusReason: null,
      reasons: [],
      counted: true,
      missingPart: null,
      openCount: 0,
      duplicateOf: null,
    })
    expect(r.items).toMatchObject([{ rawText: 'Backwaren', name: 'Backwaren', priceCents: 400, categoryId: backwaren, categorySource: 'user', photoId: null, kind: 'item' }])
    expect(await summaryOf(r.id)).toMatchObject({ origin: 'manual', status: 'ok', counted: true })

    const after = await getJson<StatsResponse>(`/stats?from=${day}&to=${day}`)
    expect(after.totalCents - before.totalCents).toBe(400)
    expect(after.receiptCount - before.receiptCount).toBe(1)
    expect((after.byCategory.find((c) => c.categoryId === backwaren)?.cents ?? 0) - (before.byCategory.find((c) => c.categoryId === backwaren)?.cents ?? 0)).toBe(400)
    // Positionen-Seite: dieselbe Zeile, ohne Foto
    const rows = await getJson<ItemsResponse>(`/items?from=${day}&to=${day}`)
    expect(rows.items.some((i) => i.receiptId === r.id && i.paidCents === 400)).toBe(true)
    // Kein Modellaufruf, also auch keine API-Kosten
    expect((await getJson<ReceiptApiCost>(`/receipts/${r.id}/api-cost`)).calls).toEqual([])
    expect(await getJson<string[]>('/merchants')).toContain('Bäckerei Korn')
    // Fotografierte Bons tragen die Herkunft photo.
    const [photoId] = await runPhotos('vonhand-vergleich.jpg')
    expect((await summaryOf(receiptOf(photoId!))).origin).toBe('photo')
  })

  it('ohne Händler und mit mehreren Positionen; eine Position ohne Kategorie und ohne Regel liegt in der Prüfliste, ohne Foto', async () => {
    const day = addDays(today(), -2)
    const r = await create({
      date: day,
      items: [
        { name: 'Marktstand Honigglas', priceCents: 650 },
        { name: 'Marktstand Tomaten', priceCents: 250, categoryId: await categoryId('obst-gemuese') },
      ],
    })
    expect(r).toMatchObject({ merchant: null, itemsTotalCents: 900, itemCount: 2, openCount: 1, unclassifiedCount: 1, status: 'ok' })
    const review = await getJson<ReviewResponse>('/review')
    const open = review.groups.flatMap((g) => g.items).find((i) => i.receiptId === r.id)!
    expect(open).toMatchObject({ rawText: 'Marktstand Honigglas', photo: null, lineNo: null, mark: null, after: { rawText: 'Marktstand Tomaten' } })
    // In der Prüfliste eingeordnet, zählt sie wie jede andere.
    await send('POST', '/review/assign', { itemIds: [open.id], categoryId: await categoryId('vorraete-fertiges'), remember: true })
    expect((await getJson<ReceiptDetail>(`/receipts/${r.id}`)).openCount).toBe(0)
  })

  it('merkt sich eine gewählte Kategorie zum Namen – nicht „Sonstiges“ und nicht für Positionen ohne Namen', async () => {
    const day = addDays(today(), -3)
    const backwaren = await categoryId('backwaren')
    const sonstiges = await categoryId('sonstiges')
    await create({ merchant: 'Bäckerei Korn', date: day, items: [{ name: 'Vonhand Laugenbrezel', priceCents: 120, categoryId: backwaren }] })
    await create({ merchant: 'Kiosk', date: day, items: [{ name: 'Vonhand Parkschein', priceCents: 300, categoryId: sonstiges }] })
    await create({ merchant: 'Bäckerei Korn', date: day, items: [{ priceCents: 400, categoryId: backwaren }] })
    const again = await create({
      merchant: 'Bäckerei Korn',
      date: addDays(day, -1),
      items: [
        { name: 'Vonhand Laugenbrezel', priceCents: 120 },
        { name: 'Vonhand Parkschein', priceCents: 300 },
        { name: 'Backwaren', priceCents: 400 },
      ],
    })
    expect(again.items.map((i) => [i.categoryId, i.categorySource])).toEqual([
      [backwaren, 'rule'],
      [null, null],
      [null, null],
    ])
  })

  it('lehnt unbrauchbare Eingaben mit 400 ab und legt nichts an', async () => {
    const count = () => (db.prepare("SELECT count(*) AS n FROM receipts WHERE origin = 'manual'").get() as { n: number }).n
    const before = count()
    const day = today()
    const item = { name: 'Zeitung', priceCents: 250 }
    await create({ merchant: 'Kiosk', date: addDays(day, 5), items: [item] }, 400)
    await create({ merchant: 'Kiosk', date: '0026-11-20', items: [item] }, 400)
    await create({ merchant: 'Kiosk', date: 'gestern', items: [item] }, 400)
    await create({ merchant: 'Kiosk', items: [item] }, 400)
    await create({ merchant: 'Kiosk', date: day, items: [] }, 400)
    await create({ merchant: 'Kiosk', date: day, items: [{ name: 'Zeitung', priceCents: 0 }] }, 400)
    await create({ merchant: 'Kiosk', date: day, items: [{ priceCents: 250 }] }, 400)
    await create({ merchant: 'Kiosk', date: day, items: [{ name: '   ', priceCents: 250 }] }, 400)
    await create({ merchant: 'Kiosk', date: day, items: [{ name: 'Zeitung', priceCents: 2.5 }] }, 400)
    await create({ merchant: 'Kiosk', date: day, items: [{ name: 'Zeitung', priceCents: 250, categoryId: 999999 }] }, 400)
    await create({ merchant: 'Kiosk', date: day, items: Array.from({ length: 51 }, () => item) }, 400)
    expect(count()).toBe(before)
    // übermorgen geht noch (wie beim Datum eines Bons)
    await create({ merchant: 'Kiosk', date: addDays(day, 2), items: [item] })
    expect(count()).toBe(before + 1)
  })

  it('lässt sich ändern wie ein Bon, aber nicht ohne Datum, nicht mit gedruckter Summe und nie zusammensetzen', async () => {
    const day = addDays(today(), -4)
    const r = await create({ merchant: 'Wochenmarkt Südplatz', date: day, items: [{ name: 'Vonhand Blumenstrauß', priceCents: 800 }] })
    await send('PATCH', `/receipts/${r.id}`, { date: null }, 400)
    await send('PATCH', `/receipts/${r.id}`, { printedTotalCents: 800 }, 400)
    const moved = await send<ReceiptDetail>('PATCH', `/receipts/${r.id}`, { merchant: 'Wochenmarkt', date: addDays(day, -1) })
    expect(moved).toMatchObject({ merchant: 'Wochenmarkt', date: addDays(day, -1), dateSource: 'user', status: 'ok' })
    // Positionen wie an jedem Bon: hinzufügen (ohne Foto), ändern, löschen
    const added = await send<Item>('POST', `/receipts/${r.id}/items`, { name: 'Vonhand Blumentopf', priceCents: 450 })
    expect(added.photoId).toBeNull()
    await send('PATCH', `/items/${added.id}`, { priceCents: 500 })
    expect((await getJson<ReceiptDetail>(`/receipts/${r.id}`)).itemsTotalCents).toBe(1300)
    for (const item of (await getJson<ReceiptDetail>(`/receipts/${r.id}`)).items) await api.request(`/items/${item.id}`, { method: 'DELETE' })
    expect(await getJson<ReceiptDetail>(`/receipts/${r.id}`)).toMatchObject({ status: 'check', statusReason: 'Keine Positionen eingetragen', reasons: ['no_items'] })

    // Zusammensetzen: weder als Kandidat noch als Ziel noch als Quelle
    const [photoId] = await runPhotos('vonhand-zusammensetzen.jpg')
    const photographed = receiptOf(photoId!)
    expect(await getJson<MergeCandidate[]>(`/receipts/${r.id}/merge-candidates`)).toEqual([])
    expect((await getJson<MergeCandidate[]>(`/receipts/${photographed}/merge-candidates`)).some((c) => c.receiptId === r.id)).toBe(false)
    await send('POST', `/receipts/${r.id}/merge`, { intoReceiptId: photographed }, 400)
    await send('POST', `/receipts/${photographed}/merge`, { intoReceiptId: r.id }, 400)
    expect((await api.request(`/receipts/${photographed}/merge-preview?with=${r.id}`)).status).toBe(400)
    expect((await getJson<ReceiptDetail>(`/receipts/${photographed}`)).photoCount).toBe(1)

    expect((await api.request(`/receipts/${r.id}`, { method: 'DELETE' })).status).toBe(200)
    expect((await api.request(`/receipts/${r.id}`)).status).toBe(404)
  })

  it('ein Foto hängt sich nie an einen Eintrag von Hand, auch nicht eine Fortsetzung ohne Kopf', async () => {
    // Der Mock-Teil „teil2“ hat keinen Kopf und sucht einen offenen Bon darüber; ein Eintrag von Hand hat keine Summe.
    const r = await create({ merchant: 'Testmarkt', date: today(), items: [{ name: 'BIO BANANEN', priceCents: 179 }, { name: 'VOLLKORNBROT', priceCents: 229 }] })
    const [photoId] = await runPhotos('teil2-vonhand.jpg')
    expect(receiptOf(photoId!)).not.toBe(r.id)
    expect(await getJson<ReceiptDetail>(`/receipts/${r.id}`)).toMatchObject({ photoCount: 0, itemCount: 2, itemsTotalCents: 408 })
    expect((await getJson<ReviewResponse>('/review')).joins.some((j) => j.upper.receiptId === r.id || j.lower.receiptId === r.id)).toBe(false)
  })

  it('wird der Bon doch noch fotografiert, zählt der Eintrag nicht mehr, bis der Nutzer entscheidet', async () => {
    const day = today()
    const before = await getJson<StatsResponse>(`/stats?from=${day}&to=${day}`)
    const manual = await create({ merchant: 'Bäckerei Vonhand', date: day, items: [{ priceCents: 333, categoryId: await categoryId('backwaren') }] })
    // Zwei gleiche Einträge am selben Tag zählen beide.
    const second = await create({ merchant: 'Bäckerei Vonhand', date: day, items: [{ priceCents: 333, categoryId: await categoryId('backwaren') }] })
    expect([manual.counted, second.counted]).toEqual([true, true])
    await api.request(`/receipts/${second.id}`, { method: 'DELETE' })

    storeReading('vonhand', reading(['VONHAND BROT', 'VONHAND KUCHEN'], { merchant: 'Bäckerei Vonhand', total: 3.33, receiptNumber: '5550001', time: '08:15' }))
    const [photoId] = await runPhotos('lesung-vonhand.jpg')
    const photographed = receiptOf(photoId!)
    expect(await summaryOf(photographed)).toMatchObject({ duplicateOf: null, counted: true })
    const flagged = await getJson<ReceiptDetail>(`/receipts/${manual.id}`)
    expect(flagged).toMatchObject({ duplicateOf: photographed, counted: false, status: 'check', statusReason: 'Möglicherweise doppelt – zählt nicht mit' })
    expect(flagged.duplicate).toMatchObject({ receiptId: photographed, match: 'possible', totalCents: 333, ownPhotoUrl: null })
    const stats = await getJson<StatsResponse>(`/stats?from=${day}&to=${day}`)
    expect(stats.totalCents - before.totalCents).toBe(333)
    const review = await getJson<ReviewResponse>('/review')
    expect(review.receipts.find((x) => x.id === manual.id)).toMatchObject({ origin: 'manual', photos: [], photoUrl: null })

    // Ein dritter Eintrag kommt gleich als mögliches Duplikat zurück.
    const late = await create({ merchant: 'Bäckerei Vonhand', date: day, items: [{ priceCents: 333, categoryId: await categoryId('backwaren') }] })
    expect(late).toMatchObject({ duplicateOf: photographed, counted: false })
    // „Kein Duplikat“: zwei Einkäufe mit gleichem Betrag – beide zählen.
    const kept = await send<ReceiptDetail>('PATCH', `/receipts/${late.id}`, { notDuplicate: true })
    expect(kept).toMatchObject({ duplicateOf: null, counted: true, status: 'ok' })
    await api.request(`/receipts/${manual.id}`, { method: 'DELETE' })
    expect((await getJson<StatsResponse>(`/stats?from=${day}&to=${day}`)).totalCents - before.totalCents).toBe(666)
  })
})

describe('Falscher Alarm am Bon: „Teil fehlt?“ und „Summe weicht ab“', () => {
  it('„Teil fehlt?“ nicht, wenn ohne Kopf die Zeilen genau die gedruckte Summe ergeben', async () => {
    storeReading('ohnekopf', reading(['OHNEKOPF BROT', 'OHNEKOPF MILCH', 'OHNEKOPF EIER'], { hasHeader: false, time: '09:31' }))
    const [whole] = await runPhotos('lesung-ohnekopf.jpg')
    expect(await getJson<ReceiptDetail>(`/receipts/${receiptOf(whole!)}`)).toMatchObject({ missingPart: null, status: 'ok', reasons: [] })
    // Weicht die Summe ab, bleibt die Frage: Oben kann etwas fehlen.
    storeReading('ohnekopfteil', reading(['KOPFLOS KAESE', 'KOPFLOS WURST', 'KOPFLOS SENF'], { hasHeader: false, total: 9.99, time: '09:44' }))
    const [part] = await runPhotos('lesung-ohnekopfteil.jpg')
    expect(await getJson<ReceiptDetail>(`/receipts/${receiptOf(part!)}`)).toMatchObject({ missingPart: 'top', reasons: ['sum_mismatch'] })
  })

  it('„Rabatte sind schon abgezogen“: erhöht die Artikelpreise um ihren Rabatt, danach stimmt die Summe', async () => {
    // Preis, Nachlass und Summe stehen nebeneinander; gelesen ist die Summe als Preis und der Nachlass dazu als Rabatt.
    const base = reading(['BABYSAUGER GR 2', 'x', 'RINGELBLUMENCREME', 'y', 'APFELSCHORLE 0,5'], { merchant: 'Drogerie Lilie', time: '10:07' })
    const line = (k: number, kind: 'item' | 'discount', rawText: string, price: number, belongsTo: number | null) => ({ ...base.lines[k]!, kind, rawText, name: rawText, price, belongsTo })
    const lines = [
      line(0, 'item', 'BABYSAUGER GR 2', 2.8, null),
      line(1, 'discount', 'Coupon Sauger', -0.7, 0),
      line(2, 'item', 'RINGELBLUMENCREME', 6.76, null),
      line(3, 'discount', 'Coupon Ringelblumencreme', -1.69, 2),
      line(4, 'item', 'APFELSCHORLE 0,5', 1.49, null),
    ]
    storeReading('nachlass', { ...base, lines, total: 11.05 })
    const day = today()
    const before = await getJson<StatsResponse>(`/stats?from=${day}&to=${day}`)
    const [photoId] = await runPhotos('lesung-nachlass.jpg')
    const id = receiptOf(photoId!)
    const read = await getJson<ReceiptDetail>(`/receipts/${id}`)
    expect(read).toMatchObject({ printedTotalCents: 1105, itemsTotalCents: 866, reasons: ['sum_mismatch'], discountsIncluded: { cents: 239, count: 2 } })

    const fixed = await send<ReceiptDetail>('POST', `/receipts/${id}/discounts-included`, {})
    expect(fixed).toMatchObject({ printedTotalCents: 1105, itemsTotalCents: 1105, status: 'ok', reasons: [], discountsIncluded: null })
    expect(fixed.items.map((i) => [i.rawText, i.priceCents])).toEqual([
      ['BABYSAUGER GR 2', 350],
      ['Coupon Sauger', -70],
      ['RINGELBLUMENCREME', 845],
      ['Coupon Ringelblumencreme', -169],
      ['APFELSCHORLE 0,5', 149],
    ])
    const after = await getJson<StatsResponse>(`/stats?from=${day}&to=${day}`)
    expect(after.totalCents - before.totalCents).toBe(1105)
    expect(after.savedCents - before.savedCents).toBe(239)
    // Ein zweites Mal geht nicht – die Rechnung geht nicht mehr auf.
    await send('POST', `/receipts/${id}/discounts-included`, {}, 400)
    expect((await getJson<ReceiptDetail>(`/receipts/${id}`)).itemsTotalCents).toBe(1105)
    expect((await api.request('/receipts/999999/discounts-included', { method: 'POST' })).status).toBe(404)
  })

  it('„Die Zeilen stimmen so“ ist die Summe der Zeilen als Summe laut Bon', async () => {
    storeReading('zeilenstimmen', reading(['ZEILEN A', 'ZEILEN B'], { total: 4.44, merchant: 'Kiosk am Eck', time: '10:21' }))
    const [photoId] = await runPhotos('lesung-zeilenstimmen.jpg')
    const id = receiptOf(photoId!)
    const read = await getJson<ReceiptDetail>(`/receipts/${id}`)
    expect(read).toMatchObject({ itemsTotalCents: 333, reasons: ['sum_mismatch'], discountsIncluded: null })
    await send('POST', `/receipts/${id}/discounts-included`, {}, 400)
    expect(await send<ReceiptDetail>('PATCH', `/receipts/${id}`, { printedTotalCents: read.itemsTotalCents })).toMatchObject({ printedTotalCents: 333, status: 'ok', reasons: [] })
  })
})

// ---- Nachgespielt: ein echter Upload mit langen Bons (anonymisiert) ---------------------------------
//
// server/fixtures/teile-upload.json: 20 Lesungen eines echten Uploads (18 Bons, zwei lange Bons eines Discounters auf je
// zwei Fotos mit 26 und 19 Zeilen Überlappung, Aufnahmezeit und Dateinummer), 7 ältere Bons und 20
// Gegenproben aus früheren Messungen (Originale und erzeugte Teilfotos). Alle Texte, Preise, Händler, Daten
// und Nummern sind ersetzt (scripts/eval-parts-fixture.ts), die Struktur ist erhalten. Der Mock spielt die
// Lesungen über „lesung-<key>“ ab. Muss der letzte Block sein: Jeder Durchlauf leert die Datenbank.

interface FixtureReading extends Omit<Extraction, 'lines'> {
  lines: Array<Omit<Extraction['lines'][number], 'name' | 'quantity' | 'note'>>
}
interface Fixture {
  uploads: Array<{ name: string; photos: Array<{ key: string; file: string; takenAt: string | null; modifiedAt: string | null }> }>
  bons: Array<{ photos: string[]; overlapLines: number }>
  readings: Record<string, FixtureReading>
}

describe('Nachgespielt: echter Upload mit langen Bons (anonymisiert)', async () => {
  const fixture = (await Bun.file(path.join(import.meta.dir, 'fixtures/teile-upload.json')).json()) as Fixture
  for (const [key, r] of Object.entries(fixture.readings)) {
    storeReading(key, { ...r, lines: r.lines.map((l) => ({ ...l, name: l.rawText, quantity: null, note: null })) } as Extraction)
  }
  const main = fixture.uploads.find((u) => u.name === 'upload')!.photos
  const older = fixture.uploads.find((u) => u.name === 'aelter')!.photos
  const probes = fixture.uploads.filter((u) => u.name.startsWith('gegenprobe')).map((u) => u.photos)
  // eine eigene Bilddatei je Foto (sonst überspringt der Upload sie als schon bekannt); nach dem Leeren wieder frei
  const images = new Map<string, Uint8Array<ArrayBuffer>>()
  for (const key of Object.keys(fixture.readings)) images.set(key, await jpeg(0))

  type Photo = (typeof main)[number]
  const wipe = () => db.exec('DELETE FROM receipts; DELETE FROM photos;')
  /** Ein Upload; `times` = Dateidatum mitschicken, `numbers` = Dateinummer im Namen lassen. */
  const send = (photos: Photo[], opts: { times: boolean; numbers: boolean }) =>
    upload(
      photos.map((p) => ({
        name: opts.numbers ? `lesung-${p.key}_${p.file}` : `lesung-${p.key}.jpg`,
        data: images.get(p.key)!,
        lastModified: opts.times && p.modifiedAt ? Date.parse(p.modifiedAt) : undefined,
      })),
    )
  const keyOf = new Map<number, string>()
  const remember = (out: UploadResponse, photos: Photo[]) => out.photoIds.forEach((id, i) => keyOf.set(id, photos[i]!.key))

  /** Wie im Prototyp: alle 18 Bons richtig gruppiert, in richtiger Reihenfolge, mit der richtigen Überlappung; nichts falsch verbunden. */
  function check(label: string) {
    const receipts = db.prepare('SELECT id, printed_total_cents AS printed, duplicate_of AS dup FROM receipts').all() as Array<{
      id: number
      printed: number | null
      dup: number | null
    }>
    const bonOf = new Map(fixture.bons.flatMap((b) => b.photos.map((k) => [k, b])))
    const problems: string[] = []
    if (receipts.length !== fixture.bons.length) problems.push(`${receipts.length} statt ${fixture.bons.length} Bons`)
    for (const r of receipts) {
      const keys = photosOf(r.id).map((id) => keyOf.get(id)!)
      if (keys.length === 0 || keys.some((k) => !k)) problems.push(`Bon ${r.id} mit unbekanntem Foto`)
      const bon = bonOf.get(keys[0]!)
      const expected = bon?.photos ?? [keys[0]!]
      if (keys.join('+') !== expected.join('+')) problems.push(`${keys.join('+')} statt ${expected.join('+')}`)
      if (!bon) continue
      if (hiddenOf(r.id) !== bon.overlapLines) problems.push(`${keys.join('+')}: ${hiddenOf(r.id)} statt ${bon.overlapLines} doppelte Zeilen`)
      const lines = (db.prepare('SELECT coalesce(sum(price_cents), 0) AS s FROM items WHERE receipt_id = ? AND overlap = 0').get(r.id) as { s: number }).s
      if (r.printed !== null && lines !== r.printed) problems.push(`${keys.join('+')}: Zeilen ${lines} statt Summe ${r.printed}`)
      if (r.dup !== null) problems.push(`${keys.join('+')}: als Duplikat markiert`)
    }
    const suggested = db.prepare("SELECT count(*) AS n FROM part_links WHERE status = 'suggested'").get() as { n: number }
    if (suggested.n > 0) problems.push(`${suggested.n} Vorschläge`)
    expect({ label, problems }).toEqual({ label, problems: [] })
  }

  const shuffle = <T>(xs: T[], seed: number): T[] => {
    let s = seed
    const random = () => ((s = (s * 1664525 + 1013904223) >>> 0), s / 2 ** 32)
    const out = [...xs]
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      ;[out[i], out[j]] = [out[j]!, out[i]!]
    }
    return out
  }

  it('in der echten Upload-Reihenfolge (iPhone, ungefähr rückwärts) mit Aufnahmezeit: 18 von 18, Summen stimmen', async () => {
    wipe()
    remember(await send(main, { times: true, numbers: true }), main)
    check('echte Reihenfolge')
    expect((await getJson<StatsResponse>('/stats?from=2000-01-01&to=2099-12-31')).receiptCount).toBe(18)
    // nach Aufnahmezeit eingereiht: oben vor unten, beide Male über das vorige Foto angehängt
    const auto = await getJson<PartLink[]>('/links?status=auto')
    // u12 endet mit einer unsicher gelesenen Zeile, die u11 sicher und mit demselben Preis zeigt: Dort gilt die Zeile
    // unten, oben ist sie ausgeblendet und kein Paar mehr (26 doppelte Zeilen wie vorher, PLAN.md Abschnitt 22).
    expect(auto.map((l) => [keyOf.get(l.upper.photoId), keyOf.get(l.lower.photoId), l.matchedLines]).sort()).toEqual([
      ['u12', 'u11', 25],
      ['u23', 'u21', 19],
    ])
    // Kein Foto wurde nachgelesen: Die unteren Teile hingen gleich am oberen, ihre Summe stimmt. Der einzige
    // unsichere Preis oben (u12) steht in der abgeschnittenen letzten Zeile (PLAN.md Abschnitt 22).
    const reread = db.prepare('SELECT id, reread FROM photos WHERE reread_model IS NOT NULL').all() as Array<{ id: number; reread: string }>
    expect(reread.map((r) => [keyOf.get(r.id), JSON.parse(r.reread).reasons])).toEqual([])
  })

  it('rückwärts und gemischt, ohne Aufnahmezeit und ohne Dateinummer: immer 18 von 18, nie falsch verbunden', async () => {
    wipe()
    const reversed = [...main].reverse()
    remember(await send(reversed, { times: false, numbers: false }), reversed)
    check('rückwärts')
    for (let seed = 1; seed <= 12; seed++) {
      wipe()
      const order = shuffle(main, seed * 7919 + 13)
      remember(await send(order, { times: seed % 2 === 0, numbers: false }), order)
      check(`gemischt ${seed}`)
    }
  })

  it('auf zwei Uploads verteilt, jeweils gemischt', async () => {
    for (let seed = 1; seed <= 4; seed++) {
      wipe()
      const order = shuffle(main, seed * 104729)
      const half = 5 + seed * 2
      remember(await send(order.slice(0, half), { times: false, numbers: false }), order.slice(0, half))
      remember(await send(order.slice(half), { times: false, numbers: false }), order.slice(half))
      check(`zwei Uploads ${seed}`)
    }
  })

  it('mit älteren Bons und Gegenproben (Originale und Teilfotos) in eigenen Uploads: nichts davon wird angesetzt', async () => {
    wipe()
    remember(await send(older, { times: false, numbers: false }), older)
    for (const probe of probes) remember(await send(probe, { times: false, numbers: false }), probe)
    const order = shuffle(main, 4242)
    remember(await send(order, { times: false, numbers: false }), order)
    const bonOf = new Map(fixture.bons.flatMap((b) => b.photos.map((k) => [k, b])))
    for (const r of db.prepare('SELECT id FROM receipts').all() as Array<{ id: number }>) {
      const keys = photosOf(r.id).map((id) => keyOf.get(id)!)
      const expected = bonOf.get(keys[0]!)?.photos ?? [keys[0]!]
      expect(keys).toEqual(expected)
    }
    expect((await suggestions()).filter((l) => keyOf.get(l.upper.photoId)?.startsWith('u') || keyOf.get(l.lower.photoId)?.startsWith('u'))).toEqual([])
  })

  it('ein kurzer oberer Teil wird angesetzt, nicht als Duplikat ausgeblendet', async () => {
    wipe()
    // Wie im Prototyp: der obere Teil des ersten langen Bons erst ab Zeile 9 (26 von 28 Zeilen wiederholt)
    const top = fixture.readings.u12!
    storeReading('kurz', { ...top, lines: top.lines.slice(9).map((l) => ({ ...l, name: l.rawText, quantity: null, note: null })) } as Extraction)
    const photos: Photo[] = [{ ...main.find((p) => p.key === 'u11')!, key: 'u11' }, { ...main.find((p) => p.key === 'u12')!, key: 'kurz' }]
    const out = await send(photos, { times: false, numbers: false })
    const receiptId = receiptOf(out.photoIds[0]!)
    expect(receiptOf(out.photoIds[1]!)).toBe(receiptId)
    expect(photosOf(receiptId)).toEqual([out.photoIds[1]!, out.photoIds[0]!])
    expect(await summaryOf(receiptId)).toMatchObject({ duplicateOf: null, counted: true, status: expect.any(String) })
    expect(hiddenOf(receiptId)).toBe(26)
  })

  it('gleichzeitig gelesen (N = 1, 3, 8), Lesungen in wechselnder Reihenfolge fertig: genau dasselbe wie nacheinander', async () => {
    const asReading = (r: FixtureReading) => ({ ...r, lines: r.lines.map((l) => ({ ...l, name: l.rawText, quantity: null, note: null })) }) as Extraction
    /** Lesedauer je Foto 0–35 ms, je Durchlauf anders verteilt: Spätere Fotos sind oft vor früheren fertig. */
    const delay = (key: string, seed: number) => [...key].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, (seed * 2654435761) >>> 0) % 36
    const setDelays = (seed: number | null) => {
      for (const [key, r] of Object.entries(fixture.readings)) storeReading(key, asReading(r), seed === null ? 0 : delay(key, seed))
    }
    /** Alles, was von der Reihenfolge abhängen könnte, nach Schlüsseln der Testdatei statt IDs. */
    const snapshot = () => {
      const key = (id: number | null) => (id === null ? null : (keyOf.get(id) ?? `?${id}`))
      const receipts = (
        db.prepare('SELECT id, printed_total_cents AS printed, duplicate_of AS dup, duplicate_match AS m FROM receipts').all() as Array<{
          id: number
          printed: number | null
          dup: number | null
          m: string | null
        }>
      )
        .map((r) => ({
          photos: photosOf(r.id).map(key).join('+'),
          printed: r.printed,
          hidden: hiddenOf(r.id),
          dup: r.dup === null ? null : photosOf(r.dup).map(key).join('+'),
          match: r.m,
        }))
        .sort((a, b) => a.photos.localeCompare(b.photos))
      type Row = Record<string, string | number | null>
      const rows = (sql: string, f: (r: Row) => unknown[]) => (db.prepare(sql).all() as Row[]).map((r) => f(r).join(' ')).sort()
      return {
        receipts,
        photos: rows('SELECT id, status, read_model, reread_model, reread FROM photos', (p) => [
          key(p.id as number),
          p.status,
          p.read_model,
          p.reread_model,
          p.reread && JSON.parse(p.reread as string).reasons,
        ]),
        items: rows('SELECT photo_id, line_no, overlap, kind, price_cents, category_id, health, link_scope FROM items', (i) => [
          key(i.photo_id as number),
          i.line_no,
          i.overlap,
          i.kind,
          i.price_cents,
          i.category_id,
          i.health,
          i.link_scope,
        ]),
        links: rows('SELECT upper_photo_id AS u, lower_photo_id AS l, status, strength, reasons, score FROM part_links', (l) => [
          key(l.u as number),
          'über',
          key(l.l as number),
          l.status,
          l.strength,
          l.reasons,
          l.score,
        ]),
      }
    }
    try {
      for (const seed of [1, 2, 3]) {
        const order = shuffle(main, seed * 6151)
        const run = (n: number, delays: boolean) =>
          withParallel(n, async () => {
            setDelays(delays ? seed : null)
            wipe()
            remember(await send(order, { times: seed % 2 === 0, numbers: false }), order)
            check(`N = ${n}, Durchlauf ${seed}`)
            return snapshot()
          })
        const sequential = await run(1, false)
        for (const n of [1, 3, 8]) expect({ n, seed, result: await run(n, true) }).toEqual({ n, seed, result: sequential })
      }
    } finally {
      setDelays(null)
    }
    // 240 Fotos in 12 Uploads; je Foto macht der Server Modellfassung und Vorschau (PLAN.md Abschnitt 24, etwa 6 ms)
  }, 20_000)

  it('ein später noch einmal hochgeladener Teil wird nicht angehängt, sondern als Duplikat erkannt', async () => {
    wipe()
    remember(await send(main, { times: true, numbers: true }), main)
    const combined = receiptOf([...keyOf].find(([, k]) => k === 'u12')![0])
    const again = (key: string) => ({ ...main.find((p) => p.key === key)! })
    images.set('u11', await jpeg(0))
    images.set('u12', await jpeg(0))
    const lower = await send([again('u11')], { times: false, numbers: false })
    expect(photosOf(combined).length).toBe(2)
    expect(await summaryOf(receiptOf(lower.photoIds[0]!))).toMatchObject({ duplicateOf: combined })
    expect((db.prepare('SELECT duplicate_match AS m FROM receipts WHERE id = ?').get(receiptOf(lower.photoIds[0]!)) as { m: string }).m).toBe('sure')
    const upper = await send([again('u12')], { times: false, numbers: false })
    expect(photosOf(combined).length).toBe(2)
    expect(await summaryOf(receiptOf(upper.photoIds[0]!))).toMatchObject({ duplicateOf: combined })
  })
})
