// Prognosen ohne Modell (PLAN.md Abschnitt 16): Hochrechnung des laufenden Monats, Nachkaufprognose mit
// Einkaufsliste, nächster Wocheneinkauf, wiederkehrende Ausgaben. Reine Funktionen ohne Datenbank und ohne
// Browser (wie positions.ts); Tests in forecast.test.ts. Den Endpunkt baut server/forecast-api.ts.
//
// Eingabe sind die gezählten Zeilen der zentralen Zählregel (server/counting.ts über `listItemRows`): ohne
// Duplikate, ohne nicht umgerechnete Fremdwährung, Rabatte beim Artikel, Pfand nie im Betrag. Ausgeschlossenes
// ist gekennzeichnet und zählt hier nirgends – weder als Ausgabe noch als Kauf. Die Gesundheit spielt keine
// Rolle. Gerechnet wird in ganzen Cent und mit Kalendertagen (UTC, ohne Uhrzeit).
import type {
  CategoryProjection,
  FanPoint,
  ForecastResponse,
  MonthProjection,
  PlannedExpense,
  ProjectionReason,
  Purchase,
  RestockItem,
  RestockState,
  TripForecast,
} from './types.ts'

/** Eine gezählte Zeile, wie sie der Server aus `listItemRows` baut. */
export interface ForecastLine {
  itemId: number
  /** Kaufdatum YYYY-MM-DD */
  date: string
  /** item = Artikel; discount = Rabatt ohne Artikel (zählt als Ausgabe, ist aber kein Kauf) */
  kind: 'item' | 'discount'
  merchant: string | null
  /** normalisierter Bon-Text */
  ruleKey: string
  /** grobe Produktart aus dem Einordnungs-Aufruf; null = keine */
  productType: string | null
  name: string
  /** null = unklassifiziert */
  categoryId: number | null
  /** Schlüssel der Kategorie (palette.ts), für Tanken & Auto und Tabak */
  categoryKey: string | null
  area: 'food' | 'other' | null
  /** Stück laut Bon, Gewichtsware 1 */
  units: number
  /** bezahlt nach Rabatten, ohne Pfand */
  paidCents: number
  /** zählt nicht (Kategorie „Ausgeschlossen“ oder ganzer Bon ausgeschlossen) */
  excluded: boolean
}

// ---- Datum und Statistik ---------------------------------------------------------------------------

const DAY = 86_400_000

/** Tage seit 1970 (Kalendertag, ohne Zeitzone) */
export function dayNum(iso: string): number {
  return Math.round(Date.parse(iso + 'T00:00:00Z') / DAY)
}

export function isoOf(n: number): string {
  return new Date(n * DAY).toISOString().slice(0, 10)
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

export function prevMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7)
}

/** Wochentag 0 = Sonntag … 6 = Samstag */
export function weekday(iso: string): number {
  return new Date(iso + 'T00:00:00Z').getUTCDay()
}

/** Quantil mit linearer Interpolation (wie R Typ 7); leere Liste = NaN. */
export function quantile(values: number[], q: number): number {
  if (values.length === 0) return NaN
  const s = values.slice().sort((a, b) => a - b)
  const pos = (s.length - 1) * q
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  return s[lo]! + (s[hi]! - s[lo]!) * (pos - lo)
}

export const median = (values: number[]) => quantile(values, 0.5)

/** Häufigster Wert und sein Anteil; bei Gleichstand der zuerst gesehene. */
function mode<T>(values: T[]): { value: T; share: number } | null {
  if (values.length === 0) return null
  const counts = new Map<T, number>()
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1)
  let best: [T, number] | null = null
  for (const entry of counts) if (!best || entry[1] > best[1]) best = entry
  return { value: best![0], share: best![1] / values.length }
}

/** Ganze Cent so verteilen, dass die Summe genau stimmt (Methode der größten Reste). */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0)
  if (sum <= 0 || total === 0) return weights.map(() => 0)
  const raw = weights.map((w) => (total * w) / sum)
  const out = raw.map((r) => Math.floor(r))
  let rest = total - out.reduce((a, b) => a + b, 0)
  const order = raw.map((r, i) => [r - Math.floor(r), i] as const).sort((a, b) => b[0] - a[0])
  for (let k = 0; rest > 0; k = (k + 1) % order.length, rest--) out[order[k]![1]]! += 1
  return out
}

/** Zählende Zeilen bis heute, nach Datum (stabil, also in Bon-Reihenfolge innerhalb eines Tages). */
function counted(lines: ForecastLine[], today: string): ForecastLine[] {
  return lines.filter((l) => !l.excluded && l.date <= today).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}

// ---- 1. Monats-Hochrechnung --------------------------------------------------------------------------

export interface ProjectionOptions {
  /** so viele Tage bis heute dienen als Vergleich (Standard: ein halbes Jahr) */
  basisDays?: number
  /** darunter keine Hochrechnung (Tage seit dem ersten Bon) */
  minDays?: number
  /** darunter „wenig Daten“ */
  fullDays?: number
  /**
   * Große wiederkehrende Posten mit Termin (Tanken, Tabak, ab 40 €; aus `restock`): Sie fehlen in den
   * Vergleichsfenstern und kommen mit ihrem typischen Betrag dazu, wenn ihr Termin in den Rest des Monats
   * fällt. Sonst verteilt der Anteil am Halbjahr z. B. Zigaretten auf jeden Monat.
   */
  planned?: { group: Grouping; items: RestockItem[] }
}

/** Mindestzahl vergleichbarer Zeiträume für eine Spanne */
const MIN_WINDOWS = 5

/**
 * Wo landet der laufende Monat? Bisher Ausgegebenes plus der Rest, wie er in vergleichbaren Zeiträumen
 * tatsächlich anfiel: Für die k verbleibenden Tage werden alle k-Tage-Fenster des letzten halben Jahres
 * summiert (gleitend, nie vor dem ersten Bon). Median dieser Summen = Hochrechnung, 10. und 90. Perzentil
 * = Spanne. Klumpige Einkäufe stecken so schon in der Verteilung: Ein 2-Tage-Fenster enthält meist keinen
 * Wocheneinkauf, ein 7-Tage-Fenster fast immer.
 */
export function projectMonth(lines: ForecastLine[], today: string, opts: ProjectionOptions = {}): MonthProjection {
  const basisDays = opts.basisDays ?? 182
  const minDays = opts.minDays ?? 14
  const fullDays = opts.fullDays ?? 56
  const month = today.slice(0, 7)
  const dim = daysInMonth(month)
  const day = Number(today.slice(8, 10))
  const daysLeft = dim - day
  const t = dayNum(today)
  const monthStart = dayNum(month + '-01')
  const monthEnd = monthStart + dim - 1
  const rows = counted(lines, today)

  // Wiederkehrende Posten mit Termin: aus den Fenstern nehmen, im Rest des Monats einplanen.
  const plannedKeys = new Set<string>()
  const planned: PlannedExpense[] = []
  for (const i of opts.planned?.items ?? []) {
    if (!i.recurring || !i.nextDate || !['due', 'later', 'overdue'].includes(i.state)) continue
    plannedKeys.add(i.key)
    // Überfälliges kommt morgen; was heute schon gekauft wurde, steckt in „bisher“.
    const d = Math.max(dayNum(i.nextDate), t + 1)
    if (d <= monthEnd) planned.push({ key: i.key, name: i.name, categoryId: i.categoryId, date: isoOf(d), cents: i.typicalCents })
  }
  const group = opts.planned?.group ?? 'productType'
  const isPlanned = (l: ForecastLine) => plannedKeys.size > 0 && l.kind === 'item' && plannedKeys.has(groupKey(l, group))

  type CatKey = number | null
  const daily = new Map<number, number>()
  const dailyBase = new Map<number, number>()
  const dailyCat = new Map<CatKey, Map<number, number>>()
  const dailyCatBase = new Map<CatKey, Map<number, number>>()
  const catArea = new Map<CatKey, 'food' | 'other' | null>()
  const addTo = (map: Map<CatKey, Map<number, number>>, ck: CatKey, d: number, c: number) => {
    const m = map.get(ck) ?? new Map<number, number>()
    m.set(d, (m.get(d) ?? 0) + c)
    map.set(ck, m)
  }
  for (const l of rows) {
    const d = dayNum(l.date)
    if (!catArea.has(l.categoryId)) catArea.set(l.categoryId, l.area)
    daily.set(d, (daily.get(d) ?? 0) + l.paidCents)
    addTo(dailyCat, l.categoryId, d, l.paidCents)
    if (isPlanned(l)) continue
    dailyBase.set(d, (dailyBase.get(d) ?? 0) + l.paidCents)
    addTo(dailyCatBase, l.categoryId, d, l.paidCents)
  }
  const dataFromNum = rows.length ? dayNum(rows[0]!.date) : null
  const lastNum = rows.length ? dayNum(rows.at(-1)!.date) : null

  const cumulative: number[] = []
  let run = 0
  for (let d = 1; d <= day; d++) {
    run += daily.get(monthStart + d - 1) ?? 0
    cumulative.push(run)
  }
  const spent = run

  // Vormonat zum Vergleich (gleicher Tag im Monat, bei kürzerem Monat dessen letzter Tag)
  const pm = prevMonth(month)
  const pmStart = dayNum(pm + '-01')
  const pmDays = daysInMonth(pm)
  let previous: MonthProjection['previous'] = null
  if (dataFromNum !== null && dataFromNum < monthStart) {
    const cum: number[] = []
    let r = 0
    for (let d = 0; d < pmDays; d++) {
      r += daily.get(pmStart + d) ?? 0
      cum.push(r)
    }
    previous = {
      month: pm,
      days: pmDays,
      cumulative: cum,
      sameDayCents: cum[Math.min(day, pmDays) - 1]!,
      totalCents: r,
      complete: dataFromNum <= pmStart,
    }
  }

  const base: MonthProjection = {
    status: 'none',
    reason: null,
    availableFrom: null,
    minDays,
    fullDays,
    month,
    daysInMonth: dim,
    day,
    daysLeft,
    dataFrom: dataFromNum === null ? null : isoOf(dataFromNum),
    lastDataDay: lastNum === null ? null : isoOf(lastNum),
    basisFrom: null,
    basisDays: 0,
    windows: 0,
    spentCents: spent,
    projectedCents: spent,
    lowCents: spent,
    highCents: spent,
    cumulative,
    fan: [],
    previous,
    byCategory: [],
    planned: [],
  }
  if (dataFromNum === null) return { ...base, reason: 'no_data' }

  const from = Math.max(dataFromNum, t - basisDays + 1)
  const span = t - from + 1
  base.basisFrom = isoOf(from)
  base.basisDays = span
  // Ab wann gäbe es mit den heutigen Daten eine Hochrechnung? Jeder Tag bringt einen Tag Daten und
  // nimmt einen Tag Rest weg (nur bis Monatsende; nach einem halben Jahr Daten wächst nichts mehr).
  const ready = (k: number) => {
    const s = Math.min(span + k, basisDays)
    const left = daysLeft - k
    return s >= minDays && (left === 0 || s - left + 1 >= MIN_WINDOWS)
  }
  const availableFrom = () => {
    for (let k = 1; k <= daysLeft; k++) if (ready(k)) return isoOf(t + k)
    return null
  }
  if (span < minDays) return { ...base, reason: 'few_days', availableFrom: availableFrom() }

  // Präfixsummen über den Vergleichszeitraum
  const prefix = [0]
  for (let d = from; d <= t; d++) prefix.push(prefix.at(-1)! + (dailyBase.get(d) ?? 0))
  const windowSums = (k: number) => {
    const out: number[] = []
    for (let s = 0; s + k <= span; s++) out.push(prefix[s + k]! - prefix[s]!)
    return out
  }

  let rest = 0
  let low = 0
  let high = 0
  const fan: FanPoint[] = []
  let windows = span
  if (daysLeft > 0) {
    const sums = windowSums(daysLeft)
    windows = sums.length
    if (windows < MIN_WINDOWS) return { ...base, reason: 'few_windows', availableFrom: availableFrom() }
    // Fächer: für jeden weiteren Tag j die Verteilung der j-Tage-Fenster, nie fallend. Der letzte Punkt
    // (j = verbleibende Tage) ist die Hochrechnung.
    let pl = 0
    let pmid = 0
    let ph = 0
    for (let j = 1; j <= daysLeft; j++) {
      const s = j === daysLeft ? sums : windowSums(j)
      pl = Math.max(pl, Math.round(quantile(s, 0.1)))
      pmid = Math.max(pmid, Math.round(quantile(s, 0.5)))
      ph = Math.max(ph, Math.round(quantile(s, 0.9)))
      const plan = planned.filter((p) => dayNum(p.date) <= t + j).reduce((n, p) => n + p.cents, 0)
      fan.push({ day: day + j, low: spent + pl + plan, mid: spent + pmid + plan, high: spent + ph + plan })
    }
    low = pl
    rest = pmid
    high = ph
  }

  // Rest nach den Anteilen der Kategorien im Vergleichszeitraum verteilen; eingeplante Posten in ihrer Kategorie.
  const sumIn = (m: Map<number, number>, a: number, b: number) => {
    let s = 0
    for (const [d, c] of m) if (d >= a && d <= b) s += c
    return s
  }
  const catTotals = new Map<CatKey, number>()
  for (const [ck, m] of dailyCatBase) catTotals.set(ck, sumIn(m, from, t))
  const prevCat = new Map<CatKey, number>()
  if (previous?.complete) for (const [ck, m] of dailyCat) prevCat.set(ck, sumIn(m, pmStart, pmStart + pmDays - 1))
  const spentCat = new Map<CatKey, number>()
  for (const [ck, m] of dailyCat) spentCat.set(ck, sumIn(m, monthStart, t))
  const plannedSum = planned.reduce((n, p) => n + p.cents, 0)
  const plannedCat = new Map<CatKey, number>()
  for (const p of planned) plannedCat.set(p.categoryId, (plannedCat.get(p.categoryId) ?? 0) + p.cents)

  const keys = [...new Set<CatKey>([...catTotals.keys(), ...spentCat.keys(), ...plannedCat.keys()])]
  const restParts = allocate(
    rest,
    keys.map((k) => Math.max(0, catTotals.get(k) ?? 0)),
  )
  const byCategory: CategoryProjection[] = keys
    .map((k, i) => {
      const s = spentCat.get(k) ?? 0
      const r = restParts[i]! + (plannedCat.get(k) ?? 0)
      return { categoryId: k, area: catArea.get(k) ?? null, spentCents: s, restCents: r, projectedCents: s + r, previousCents: prevCat.get(k) ?? 0 }
    })
    .filter((c) => c.projectedCents !== 0 || c.previousCents !== 0 || c.spentCents !== 0)
    .sort((a, b) => b.projectedCents - a.projectedCents)

  return {
    ...base,
    status: span < fullDays ? 'little' : 'ok',
    windows,
    projectedCents: spent + rest + plannedSum,
    lowCents: spent + low + plannedSum,
    highCents: spent + high + plannedSum,
    fan,
    byCategory,
    planned,
  }
}

// ---- 2. Nachkaufprognose ---------------------------------------------------------------------------

/** Zusammenfassen nach Produktart (entschieden 2026-11-29), ohne Produktart nach Bon-Text */
export type Grouping = 'productType' | 'ruleKey'

export interface RestockOptions {
  group?: Grouping
  /** „bald fällig“ = erwarteter Kauf in höchstens so vielen Tagen */
  horizonDays?: number
  /** nur die letzten n Abstände zählen */
  maxGaps?: number
  /** Produkte darunter (Tüten, Beutel) werden nicht vorhergesagt */
  minUnitCents?: number
  /** ab dieser relativen Streuung „unregelmäßig“ */
  irregularSpread?: number
  /** ab diesem Betrag je Kauf „wiederkehrende Ausgabe“ (Standard 40 €) */
  recurringCents?: number
}

/** Kategorien, deren Käufe immer wiederkehrende Ausgaben sind (nie auf der Einkaufsliste) */
export const RECURRING_CATEGORY_KEYS: ReadonlySet<string> = new Set(['tanken-auto', 'tabak'])

/** Ab so vielen Kauftagen gibt es einen Termin */
export const MIN_PURCHASE_DAYS = 3

export function groupKey(l: Pick<ForecastLine, 'productType' | 'ruleKey'>, group: Grouping): string {
  const type = l.productType?.trim()
  return group === 'productType' && type ? 'pt:' + type.toLocaleLowerCase('de') : 'rk:' + l.ruleKey
}

/** Nachkaufprognose je Produkt (Produktart oder Bon-Text). Überfälliges und Fälliges zuerst. */
export function restock(lines: ForecastLine[], today: string, opts: RestockOptions = {}): RestockItem[] {
  const group = opts.group ?? 'productType'
  const horizon = opts.horizonDays ?? 7
  const maxGaps = opts.maxGaps ?? 8
  const minUnit = opts.minUnitCents ?? 20
  const irregular = opts.irregularSpread ?? 0.6
  const recurringCents = opts.recurringCents ?? 4000
  const t = dayNum(today)

  const groups = new Map<string, ForecastLine[]>()
  for (const l of counted(lines, today)) {
    if (l.kind !== 'item' || l.paidCents <= 0 || l.units <= 0 || !l.ruleKey) continue
    const k = groupKey(l, group)
    const g = groups.get(k)
    if (g) g.push(l)
    else groups.set(k, [l])
  }

  const out: RestockItem[] = []
  for (const [key, ls] of groups) {
    // Ein Kauf = ein Tag: mehrere Zeilen und Bons am selben Tag zählen zusammen.
    const byDay = new Map<string, ForecastLine[]>()
    for (const l of ls) {
      const list = byDay.get(l.date)
      if (list) list.push(l)
      else byDay.set(l.date, [l])
    }
    const days = [...byDay.keys()]
    const purchases: Purchase[] = days.map((d, i) => {
      const dl = byDay.get(d)!
      return {
        date: d,
        units: dl.reduce((n, l) => n + l.units, 0),
        paidCents: dl.reduce((n, l) => n + l.paidCents, 0),
        merchants: [...new Set(dl.map((l) => l.merchant ?? 'Unbekannt'))],
        names: [...new Set(dl.map((l) => l.name))],
        gapDays: i === 0 ? null : dayNum(d) - dayNum(days[i - 1]!),
        gapOutlier: false,
      }
    })
    const recent = purchases.slice(-6)
    const unitCents = Math.round(median(recent.map((p) => p.paidCents / p.units)))
    if (unitCents < minUnit) continue
    const typicalUnits = Math.max(1, Math.round(median(recent.map((p) => p.units))))
    const typicalCents = Math.round(median(recent.map((p) => p.paidCents)))
    const byProductType = key.startsWith('pt:')
    const category = mode(ls.map((l) => l.categoryId))!.value
    const categoryKey = ls.find((l) => l.categoryId === category)?.categoryKey ?? null
    const name = byProductType ? ls.at(-1)!.productType!.trim() : mode(ls.slice(-6).map((l) => l.name))!.value
    const recentDays = new Set(recent.map((p) => p.date))
    const merchantMode = mode(ls.filter((l) => recentDays.has(l.date)).map((l) => l.merchant ?? 'Unbekannt'))
    const byMerchant = new Map<string, number[]>()
    for (const l of ls) {
      if (dayNum(l.date) <= t - 90) continue
      const m = l.merchant ?? 'Unbekannt'
      byMerchant.set(m, [...(byMerchant.get(m) ?? []), l.paidCents / l.units])
    }
    const cheapest =
      byMerchant.size > 1
        ? [...byMerchant].map(([merchant, u]) => ({ merchant, unitCents: Math.round(median(u)) })).sort((a, b) => a.unitCents - b.unitCents)[0]!
        : null
    const last = purchases.at(-1)!
    const sinceLast = t - dayNum(last.date)

    const item: RestockItem = {
      key,
      byProductType,
      name,
      categoryId: category,
      ruleKeys: [...new Set(ls.map((l) => l.ruleKey))],
      purchases,
      purchaseCount: purchases.length,
      state: 'few',
      recurring: (categoryKey !== null && RECURRING_CATEGORY_KEYS.has(categoryKey)) || typicalCents >= recurringCents,
      medianGapDays: null,
      daysPerUnit: null,
      spread: null,
      gapRange: null,
      lastDate: last.date,
      expectedGapDays: null,
      nextDate: null,
      nextFrom: null,
      nextTo: null,
      daysUntil: null,
      typicalUnits,
      unitCents,
      typicalCents,
      merchant: merchantMode?.value ?? null,
      cheapest,
      latestItemId: ls.at(-1)!.itemId,
    }

    const used = purchases.slice(-(maxGaps + 1))
    const gaps = used.slice(1).map((p) => p.gapDays!)
    if (gaps.length > 0) {
      item.medianGapDays = median(gaps)
      item.gapRange = [Math.round(quantile(gaps, 0.25)), Math.round(quantile(gaps, 0.75))]
    }
    if (purchases.length < MIN_PURCHASE_DAYS) {
      out.push(item)
      continue
    }

    // Lücken (Abstand über 2,5 × Median und mehr als eine Woche länger): vermutlich ohne Bon gekauft oder
    // verreist. Sie zählen weder für den Verbrauch noch für die Streuung.
    const medianGap = item.medianGapDays!
    for (const p of used.slice(1)) p.gapOutlier = p.gapDays! > 2.5 * medianGap && p.gapDays! > medianGap + 7
    // Verbrauch: Summe der Abstände geteilt durch die Stück, die zu Beginn jedes Abstands gekauft wurden.
    // Robust gegen Zwischeneinkäufe (1 Stück am Dienstag, 4 am Samstag), weil alle Stück zählen.
    let gapSum = 0
    let bought = 0
    used.slice(1).forEach((p, i) => {
      if (p.gapOutlier) return
      gapSum += p.gapDays!
      bought += used[i]!.units
    })
    const dpu = bought > 0 ? gapSum / bought : medianGap
    // Vorrat Kauf für Kauf fortschreiben: Wann wäre er leer gewesen, wann wurde gekauft? Der Median der
    // Abweichung ist der übliche Verzug, ihre Streuung die Unsicherheit. Nach einer Lücke beginnt er neu.
    let stockUnits = 0
    const errors: number[] = []
    used.forEach((p, i) => {
      if (i > 0) {
        const gap = p.gapDays!
        if (p.gapOutlier) stockUnits = 0
        else {
          errors.push(gap - stockUnits * dpu)
          stockUnits = Math.max(0, stockUnits - gap / dpu)
        }
      }
      stockUnits += p.units
    })
    const bias = errors.length ? median(errors) : 0
    const mad = errors.length ? median(errors.map((e) => Math.abs(e - bias))) : 0
    const spread = medianGap > 0 ? (1.4826 * mad) / medianGap : Infinity
    item.daysPerUnit = dpu
    item.spread = Number.isFinite(spread) ? spread : null
    // Verzug höchstens ±50 % der Reichweite, sonst wird aus „bald gekauft, obwohl noch da“ ein Tag später fällig
    const reach = stockUnits * dpu
    const expected = Math.max(1, reach + Math.min(Math.max(bias, -0.5 * reach), 0.5 * reach))
    item.expectedGapDays = expected

    if (!(spread <= irregular)) {
      item.state = sinceLast > Math.max(3 * medianGap, 28) ? 'dormant' : 'irregular'
      out.push(item)
      continue
    }
    const width = Math.min(Math.max(1, Math.round(1.4826 * mad)), Math.max(1, Math.round(medianGap * 0.6)))
    const next = dayNum(last.date) + Math.max(1, Math.round(expected))
    item.nextDate = isoOf(next)
    item.nextFrom = isoOf(Math.max(dayNum(last.date) + 1, next - width))
    item.nextTo = isoOf(next + width)
    item.daysUntil = next - t
    if (sinceLast > Math.max(3 * expected, 28)) item.state = 'dormant'
    else if (t > next + width) item.state = 'overdue'
    else if (next - t <= horizon) item.state = 'due'
    else item.state = 'later'
    out.push(item)
  }

  const rank: Record<RestockState, number> = { overdue: 0, due: 1, later: 2, irregular: 3, few: 4, dormant: 5 }
  return out.sort(
    (a, b) =>
      rank[a.state] - rank[b.state] ||
      (a.daysUntil ?? 999) - (b.daysUntil ?? 999) ||
      b.purchaseCount - a.purchaseCount ||
      a.name.localeCompare(b.name, 'de'),
  )
}

/**
 * Vorschlag für die Einkaufsliste: fällig oder überfällig, ohne große wiederkehrende Ausgaben.
 * Überfälliges nur, solange es höchstens eine Reichweite drüber ist (sonst eher nicht mehr gebraucht).
 */
export function shoppingSuggestions(items: RestockItem[]): RestockItem[] {
  return items.filter(
    (i) => !i.recurring && (i.state === 'due' || (i.state === 'overdue' && -(i.daysUntil ?? 0) <= (i.expectedGapDays ?? 0))),
  )
}

// ---- 3. Nächster Wocheneinkauf ------------------------------------------------------------------------

export const MIN_TRIPS = 4

/**
 * Wocheneinkäufe des letzten halben Jahres: Tage mit mindestens 40 % der üblichen Lebensmittel-Ausgaben
 * einer Woche (mindestens 20 €). Liefert die Tage (älteste zuerst) und die Schwelle.
 */
export function tripDays(lines: ForecastLine[], today: string): { days: number[]; thresholdCents: number; all: Map<number, number>; merchants: Map<number, Set<string>> } {
  const t = dayNum(today)
  const from = t - 181
  const food = new Map<number, number>()
  const all = new Map<number, number>()
  const merchants = new Map<number, Set<string>>()
  for (const l of counted(lines, today)) {
    const d = dayNum(l.date)
    if (d < from) continue
    all.set(d, (all.get(d) ?? 0) + l.paidCents)
    if (l.area === 'food') {
      food.set(d, (food.get(d) ?? 0) + l.paidCents)
      merchants.set(d, (merchants.get(d) ?? new Set()).add(l.merchant ?? 'Unbekannt'))
    }
  }
  const empty = { days: [], thresholdCents: 2000, all, merchants }
  if (food.size === 0) return empty
  const first = Math.min(...food.keys())
  const weekly: number[] = []
  for (let s = first; s + 7 <= t + 1; s++) {
    let sum = 0
    for (let d = s; d < s + 7; d++) sum += food.get(d) ?? 0
    weekly.push(sum)
  }
  if (weekly.length === 0) return empty
  const thresholdCents = Math.max(2000, Math.round(0.4 * median(weekly)))
  const days = [...food]
    .filter(([, c]) => c >= thresholdCents)
    .map(([d]) => d)
    .sort((a, b) => a - b)
  return { days, thresholdCents, all, merchants }
}

/** Nächster Wocheneinkauf: letzter + Median der Abstände, auf den üblichen Wochentag gelegt. */
export function nextTrip(lines: ForecastLine[], today: string, minTrips = MIN_TRIPS): TripForecast | null {
  const t = dayNum(today)
  const { days: big, all, merchants } = tripDays(lines, today)
  if (big.length < minTrips) return null
  const recent = big.slice(-11)
  const gaps = recent.slice(1).map((d, i) => d - recent[i]!)
  const gap = Math.max(1, Math.round(median(gaps)))
  const wd = mode(recent.map((d) => weekday(isoOf(d))))
  const last = big.at(-1)!
  let next = Math.max(last + gap, t + (last === t ? gap : 1))
  if (wd && wd.share >= 0.5) {
    for (let delta = 0; delta <= 3; delta++) {
      const cand = [next + delta, next - delta].find((c) => c > t && weekday(isoOf(c)) === wd.value)
      if (cand !== undefined) {
        next = cand
        break
      }
    }
  }
  const amounts = recent.map((d) => all.get(d) ?? 0)
  const counts = new Map<string, number>()
  for (const d of recent) for (const m of merchants.get(d) ?? []) counts.set(m, (counts.get(m) ?? 0) + 1)
  return {
    date: isoOf(next),
    weekday: wd && wd.share >= 0.5 ? wd.value : null,
    medianGapDays: gap,
    lowCents: Math.round(quantile(amounts, 0.25)),
    highCents: Math.round(quantile(amounts, 0.75)),
    merchants: [...counts]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([m]) => m),
    lastDate: isoOf(last),
  }
}

// ---- Gesamtergebnis -----------------------------------------------------------------------------------

/** So viele Kauftage je Produkt gehen in die Antwort (die Seite zeigt höchstens acht). */
const PURCHASES_IN_RESPONSE = 9

/** Alle Prognosen für `today`. `lines` sollten das letzte Jahr bis heute abdecken. */
export function forecast(lines: ForecastLine[], today: string, group: Grouping = 'productType'): ForecastResponse {
  const items = restock(lines, today, { group })
  const trim = (i: RestockItem): RestockItem => ({ ...i, purchases: i.purchases.slice(-PURCHASES_IN_RESPONSE) })
  const trips = tripDays(lines, today)
  const articles = counted(lines, today).filter((l) => l.kind === 'item')
  return {
    today,
    month: projectMonth(lines, today, { planned: { group, items } }),
    restock: items.filter((i) => !i.recurring).map(trim),
    shopping: shoppingSuggestions(items).map((i) => i.key),
    recurring: items.filter((i) => i.recurring && i.purchaseCount >= 2 && i.state !== 'dormant').map(trim),
    trip: nextTrip(lines, today),
    tripDays: trips.days.length,
    minTrips: MIN_TRIPS,
    tripThresholdCents: trips.thresholdCents,
    items: articles.length,
    itemsWithoutProductType: articles.filter((l) => !l.productType?.trim()).length,
  }
}
