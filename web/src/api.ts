import { useEffect, useState } from 'react'
import type {
  ApiCostSummary,
  ForecastResponse,
  Category,
  GroupHint,
  HealthFillStatus,
  HealthResponse,
  HealthTrendResponse,
  Item,
  ItemCreate,
  ManualReceiptCreate,
  ItemDetail,
  ItemPatch,
  ItemsResponse,
  MergeCandidate,
  MergePreview,
  MonthTotal,
  PartLink,
  PartLinkStatus,
  QueueResponse,
  ReceiptApiCost,
  ReceiptDetail,
  ReceiptPatch,
  ReceiptSummary,
  ReportResponse,
  ReviewAssign,
  ReviewResponse,
  StatsResponse,
  UploadFields,
  UploadResponse,
} from '../../shared/types.ts'

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE'

async function request<T>(method: Method, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, headers: { Accept: 'application/json' } }
  if (body instanceof FormData) {
    init.body = body
  } else if (body !== undefined) {
    init.body = JSON.stringify(body)
    init.headers = { ...init.headers, 'Content-Type': 'application/json' }
  }
  let res: Response
  try {
    res = await fetch('/api' + path, init)
  } catch {
    throw new Error(UNREACHABLE)
  }
  return answer<T>(path, res.status, res.statusText, await res.text())
}

const UNREACHABLE = 'Server nicht erreichbar. Bist du im Heimnetz?'

/** Wertet die Antwort aus (fetch und XMLHttpRequest): Daten, sonst Fehler mit dem Text der API. */
function answer<T>(path: string, status: number, statusText: string, text: string): T {
  let data: unknown = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = null
    }
  }
  if (status === 401 && path !== '/login') window.dispatchEvent(new Event('hb:logged-out'))
  if (status < 200 || status >= 300) {
    const msg =
      data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
        ? data.error
        : `Fehler ${status}${statusText ? ' – ' + statusText : ''}`
    throw new Error(msg)
  }
  return data as T
}

/**
 * POST mit FormData über XMLHttpRequest – fetch meldet keinen Fortschritt beim Senden.
 * `onProgress(loaded, total)` in Bytes des ganzen Requests.
 */
function postForm<T>(path: string, body: FormData, onProgress?: (loaded: number, total: number) => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', '/api' + path)
    xhr.setRequestHeader('Accept', 'application/json')
    if (onProgress) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress(e.loaded, e.total)
      }
    }
    xhr.onload = () => {
      // Bun lehnt zu große Uploads selbst ab, ohne Text der API (MAX_UPLOAD_BYTES in shared/photo.ts).
      if (xhr.status === 413) return reject(new Error('Zu viel auf einmal für den Server – bitte weniger Fotos auf einmal hochladen.'))
      try {
        resolve(answer<T>(path, xhr.status, xhr.statusText, xhr.responseText))
      } catch (e) {
        reject(e)
      }
    }
    xhr.onerror = xhr.onabort = xhr.ontimeout = () => reject(new Error(UNREACHABLE))
    xhr.send(body)
  })
}

/**
 * Ein Foto für `POST /uploads`: das vorbereitete Original (richtig herum, höchstens 12 MP; PLAN.md Abschnitt 24) und
 * was der Browser vorher aus der Datei vom Handy las.
 */
export interface UploadPhoto {
  file: File
  /** `File.lastModified` der Datei vom Handy */
  lastModified: number | null
  /** SHA-256 der Datei vom Handy */
  sha256: string
  /** Aufnahmezeit aus dem EXIF der Datei vom Handy; null ohne EXIF */
  takenAt: string | null
}

function qs(params: Record<string, string | undefined>): string {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v)
  const s = p.toString()
  return s ? '?' + s : ''
}

type Ok = { ok: true }

export interface Me {
  authEnabled: boolean
  user: string | null
}

export const api = {
  me: () => request<Me>('GET', '/me'),
  login: (username: string, password: string) => request<Me>('POST', '/login', { username, password }),
  logout: () => request<Ok>('POST', '/logout'),
  mergeReceipt: (id: number, intoReceiptId: number, upperReceiptId?: number) =>
    request<{ receiptId: number }>('POST', `/receipts/${id}/merge`, { intoReceiptId, upperReceiptId }),
  mergeCandidates: (id: number) => request<MergeCandidate[]>('GET', `/receipts/${id}/merge-candidates`),
  mergePreview: (id: number, withId: number, upper?: number) =>
    request<MergePreview>('GET', `/receipts/${id}/merge-preview` + qs({ with: String(withId), upper: upper === undefined ? undefined : String(upper) })),
  // Teile langer Bons (PLAN.md Abschnitt 19)
  links: (status: PartLinkStatus | PartLinkStatus[] = 'suggested', batch?: string) =>
    request<PartLink[]>('GET', '/links' + qs({ status: [status].flat().join(','), batch })),
  confirmLink: (id: number) => request<{ receiptId: number }>('POST', `/links/${id}/confirm`),
  rejectLink: (id: number) => request<Ok>('POST', `/links/${id}/reject`),
  reopenLink: (id: number) => request<Ok>('POST', `/links/${id}/reopen`),
  categories: () => request<Category[]>('GET', '/categories'),
  upload: (photos: UploadPhoto[], hints: GroupHint[], onProgress?: (loaded: number, total: number) => void) => {
    const fd = new FormData()
    for (const p of photos) fd.append('photos', p.file, p.file.name)
    const fields: UploadFields = {
      hints,
      // Ersatz für das Aufnahmedatum, wenn das Foto kein EXIF mitbringt (PLAN.md Abschnitt 4).
      lastModified: photos.map((p) => p.lastModified),
      sha256: photos.map((p) => p.sha256),
      takenAt: photos.map((p) => p.takenAt),
    }
    for (const [name, value] of Object.entries(fields)) fd.append(name, JSON.stringify(value))
    return postForm<UploadResponse>('/uploads', fd, onProgress)
  },
  queue: () => request<QueueResponse>('GET', '/queue'),
  retryPhoto: (id: number) => request<Ok>('POST', `/photos/${id}/retry`),
  deletePhoto: (id: number) => request<Ok>('DELETE', `/photos/${id}`),
  receipts: (from?: string, to?: string) => request<ReceiptSummary[]>('GET', '/receipts' + qs({ from, to })),
  receipt: (id: number) => request<ReceiptDetail>('GET', `/receipts/${id}`),
  /** Einkauf ohne Bon von Hand eintragen (PLAN.md Abschnitt 27) */
  createReceipt: (input: ManualReceiptCreate) => request<ReceiptDetail>('POST', '/receipts', input),
  merchants: () => request<string[]>('GET', '/merchants'),
  patchReceipt: (id: number, patch: ReceiptPatch) => request<ReceiptDetail>('PATCH', `/receipts/${id}`, patch),
  deleteReceipt: (id: number) => request<Ok>('DELETE', `/receipts/${id}`),
  /** „Rabatte sind schon abgezogen“: Artikelpreise um ihren Rabatt erhöhen (nur wenn `discountsIncluded` gilt) */
  discountsIncluded: (id: number) => request<ReceiptDetail>('POST', `/receipts/${id}/discounts-included`),
  splitReceipt: (id: number, photoId: number) =>
    request<{ receiptId: number }>('POST', `/receipts/${id}/split`, { photoId }),
  addItem: (receiptId: number, item: ItemCreate) => request<Item>('POST', `/receipts/${receiptId}/items`, item),
  patchItem: (id: number, patch: ItemPatch) => request<Item>('PATCH', `/items/${id}`, patch),
  deleteItem: (id: number) => request<Ok>('DELETE', `/items/${id}`),
  review: () => request<ReviewResponse>('GET', '/review'),
  assignReview: (input: ReviewAssign) => request<Ok>('POST', '/review/assign', input),
  recheckOther: () => request<{ count: number }>('POST', '/review/recheck-other'),
  stats: (from: string, to: string) => request<StatsResponse>('GET', '/stats' + qs({ from, to })),
  months: () => request<MonthTotal[]>('GET', '/months'),
  health: (from: string, to: string) => request<HealthResponse>('GET', '/health' + qs({ from, to })),
  startHealthFill: () => request<HealthFillStatus>('POST', '/health/fill'),
  healthFill: () => request<HealthFillStatus>('GET', '/health/fill'),
  healthTrend: (from: string, to: string) => request<HealthTrendResponse>('GET', '/health/trend' + qs({ from, to })),
  items: (from: string, to: string) => request<ItemsResponse>('GET', '/items' + qs({ from, to })),
  item: (id: number) => request<ItemDetail>('GET', `/items/${id}`),
  receiptApiCost: (id: number) => request<ReceiptApiCost>('GET', `/receipts/${id}/api-cost`),
  apiCost: (from: string, to: string) => request<ApiCostSummary>('GET', '/api-cost' + qs({ from, to })),
  forecast: (today?: string) => request<ForecastResponse>('GET', '/forecast' + qs({ today })),
  report: (month: string) => request<ReportResponse>('GET', '/report' + qs({ month })),
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** Lädt Daten beim Mounten und wenn sich `deps` ändern. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let alive = true
    setLoading(true)
    load().then(
      (d) => {
        if (!alive) return
        setData(d)
        setError(null)
        setLoading(false)
      },
      (e: unknown) => {
        if (!alive) return
        setError(errorText(e))
        setLoading(false)
      },
    )
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick])

  return { data, setData, error, loading, reload: () => setTick((t) => t + 1) }
}
