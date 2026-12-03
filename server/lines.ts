// Zeilenarten: Rabatt, Pfand und Leergut einem Artikel zuordnen und Beträge den Kategorien
// zurechnen. Reine Logik ohne Datenbank und ohne Modell – getestet in lines.test.ts.
//
// Das Modell schlägt beim Lesen Zeilenart und Bezug (als Zeilenindex) vor; die Logik hier prüft
// den Vorschlag gegen Text, Rechnung und Aufbau des Bons (docs/PLAN.md Abschnitt 2).
import { stripInvisible } from '../shared/text.ts'
import type { LineKind, LinkScope, LinkSource } from '../shared/types.ts'

/**
 * Hinweis des Modells, auf welchen Artikel sich eine Rabatt- oder Pfandzeile bezieht – aus
 * `belongsTo`/`appliesToReceipt` umgerechnet (`refHint`). 'line' = ein anderer, benannter Artikel.
 * Gespeichert als `items.ref_hint`, weil eine Richtung das Zusammensetzen mehrerer Fotos übersteht.
 */
export type RefHint = 'previous' | 'next' | 'line' | 'receipt' | 'unclear'
export type Direction = 'previous' | 'next'

// ---- Zeilenart --------------------------------------------------------------

const DEPOSIT_RETURN = /\b(LEERGUT\w*|PFANDBON\w*|PFANDR(Ü|UE)CK\w*|PFANDGUTSCHRIFT|R(Ü|UE)CKGABE PFAND)\b/
const DEPOSIT = /(^|\s)(EW |MW |EINWEG|MEHRWEG|FLASCHEN|KASTEN|KISTEN|DOSEN|BECHER)?PFAND(\s|$)/
const DISCOUNT = /(RABATT|PREISVORTEIL|COUPON|NACHLASS|ERM(Ä|AE)SSIGUNG|GUTSCHEIN|PREISREDUZIERUNG|SLEVA)/

/** Großbuchstaben ohne unsichtbare Zeichen und Satzzeichen, Umlaute erhalten – für die Schlüsselwörter oben. */
function words(rawText: string): string {
  return stripInvisible(rawText)
    .toUpperCase()
    .replace(/[^A-Z0-9ÄÖÜß]+/g, ' ')
    .trim()
}

/**
 * Sicherheitsnetz hinter dem Modell: korrigiert die Zeilenart nur, wenn Vorzeichen und
 * eindeutige Schlüsselwörter dem Modell widersprechen. Liefert auch, ob das Vorzeichen
 * umgedreht werden muss (Minus beim Lesen verloren). Gesucht wird nur im Bon-Text, nie im Namen –
 * sonst würde aus „Wasser still 1L+ 0,25“ eine Pfandzeile.
 */
export function normalizeKind(
  modelKind: LineKind | null | undefined,
  rawText: string,
  priceCents: number,
): { kind: LineKind; flipSign: boolean } {
  const key = words(rawText)
  const isReturn = DEPOSIT_RETURN.test(key)
  const isDeposit = !isReturn && DEPOSIT.test(key)
  const isDiscountWord = DISCOUNT.test(key)
  if (priceCents < 0) {
    if (isReturn || isDeposit || modelKind === 'deposit_return' || modelKind === 'deposit') return { kind: 'deposit_return', flipSign: false }
    // Jede andere negative Zeile zieht vom Einkauf ab, auch Storno und unbekannte Wörter.
    return { kind: 'discount', flipSign: false }
  }
  if (priceCents > 0) {
    // Netto druckt das Pfand auf einen Kasten als „Leergut 2,25 EUR EW“: Liest das Modell eine positive
    // Zeile als Pfand, bleibt sie Pfand, auch mit „Leergut“ im Text. Gedreht wird nur, wenn das Modell
    // sie nicht als Pfand liest (Minus beim Lesen verloren).
    if (isReturn) return modelKind === 'deposit' ? { kind: 'deposit', flipSign: false } : { kind: 'deposit_return', flipSign: true }
    if (isDeposit) return { kind: 'deposit', flipSign: false }
    if (isDiscountWord && (modelKind === 'discount' || /^(RABATT|PREISVORTEIL|COUPON|NACHLASS)\b/.test(key))) {
      return { kind: 'discount', flipSign: true }
    }
    if (modelKind === 'discount' || modelKind === 'deposit_return') return { kind: 'item', flipSign: false }
  }
  return { kind: modelKind ?? 'item', flipSign: false }
}

/**
 * "Rabatt 15%" -> 15, "-20 % MHD" -> 20. Nur mit Rabattwort oder Minus davor – sonst ist es eher
 * der Fettgehalt einer Storno-Zeile ("H-MILCH 1,5%").
 */
export function discountPercent(rawText: string): number | null {
  const m = stripInvisible(rawText).match(/(-\s*)?(\d{1,2}(?:[.,]\d{1,2})?)\s*%/)
  if (!m || (!m[1] && !DISCOUNT.test(words(rawText)))) return null
  const p = Number(m[2]!.replace(',', '.'))
  return p > 0 && p <= 100 ? p : null
}

/** Stückzahl aus `quantity`, nur wenn ganzzahlig (Gewichte zählen als 1). */
export function units(quantity: number | null): number {
  return quantity !== null && Number.isInteger(quantity) && quantity > 1 ? quantity : 1
}

/**
 * Passt ein Prozentrabatt zum Preis? Kassen runden unterschiedlich (15 % von 20,07 € sind 3,0105 €,
 * gedruckt kann 3,02 € stehen), bei Stückrabatten je Stück. Daher 1 Cent Toleranz je Stück.
 */
export function percentFits(baseCents: number, percent: number, discountCents: number, unitCount = 1): boolean {
  const exact = (baseCents * percent) / 100
  return Math.abs(Math.abs(discountCents) - exact) <= Math.max(1, unitCount) + 1e-9
}

// ---- Bezug ------------------------------------------------------------------

/**
 * Rechnet den Index aus dem Modell (Zeile im selben Foto) in eine Richtung um. Die Richtung
 * überlebt das Zusammensetzen mehrerer Fotos; ein Index allein nicht.
 */
export function refHint(
  kinds: LineKind[],
  index: number,
  belongsTo: number | null,
  appliesToReceipt: boolean,
): { hint: RefHint | null; target: number | null } {
  const kind = kinds[index]
  if (kind !== 'discount' && kind !== 'deposit') return { hint: null, target: null }
  if (belongsTo === null) return { hint: appliesToReceipt ? 'receipt' : 'unclear', target: null }
  if (kinds[belongsTo] !== 'item' || belongsTo === index) return { hint: 'unclear', target: null }
  const near = (step: -1 | 1) => {
    for (let i = index + step; i >= 0 && i < kinds.length; i += step) if (kinds[i] === 'item') return i
    return null
  }
  if (belongsTo === near(-1)) return { hint: 'previous', target: null }
  if (belongsTo === near(1)) return { hint: 'next', target: null }
  return { hint: 'line', target: belongsTo }
}

export interface LinkLine {
  kind: LineKind
  rawText: string
  priceCents: number
  quantity: number | null
  refersTo: RefHint | null
  /** Bei refersTo 'line': Index des vom Modell genannten Artikels in `lines`. */
  refTarget?: number | null
  /** Nur bei Artikeln: aktuelle Kategorie (für „gleiche Kategorie, keine Rückfrage“). */
  categoryId?: number | null
  /** Vom Nutzer festgelegt; wird nie überschrieben. */
  manual?: { parentIndex: number | null; scope: 'item' | 'receipt' } | null
}

export interface LinkResult {
  parentIndex: number | null
  scope: LinkScope | null
  source: LinkSource | null
  /** Bei scope 'open': Artikel davor und danach (Index), zwischen denen der Nutzer wählen soll. */
  candidates: number[]
  /** Bei scope 'open': Vorschlag der App (Index eines Kandidaten oder ganzer Einkauf). */
  suggestion: number | 'receipt' | null
}

const NONE: LinkResult = { parentIndex: null, scope: null, source: null, candidates: [], suggestion: null }

function nearestItem(lines: LinkLine[], from: number, step: -1 | 1): number | null {
  for (let i = from + step; i >= 0 && i < lines.length; i += step) if (lines[i]!.kind === 'item') return i
  return null
}

const STOP_WORDS = new Set(['RABATT', 'PREISVORTEIL', 'COUPON', 'NACHLASS', 'LIDL', 'PLUS', 'AKTION', 'STORNO', 'EUR', 'AUF'])
function nameTokens(rawText: string): string[] {
  return words(rawText)
    .split(' ')
    .filter((t) => t.length >= 4 && !/^\d+$/.test(t) && !STOP_WORDS.has(t))
}

const linked = (parent: number, source: LinkSource): LinkResult => ({ ...NONE, parentIndex: parent, scope: 'item', source })
const wholeReceipt = (source: LinkSource): LinkResult => ({ ...NONE, scope: 'receipt', source })
const open = (candidates: Array<number | null>, suggestion: LinkResult['suggestion']): LinkResult => ({
  ...NONE,
  scope: 'open',
  candidates: candidates.filter((c): c is number => c !== null),
  suggestion,
})

/**
 * Ordnet Rabatt- und Pfandzeilen eines Bons (sichtbare Zeilen in Bon-Reihenfolge) einem Artikel
 * zu. Prüfreihenfolge (PLAN.md Abschnitt 2):
 *
 * 1. Zuordnung des Nutzers gilt immer.
 * 2. Rabatttext nennt den Artikel und der Betrag passt.
 * 3. Rechnung: Prozentsatz (±1 ct je Stück) oder Betrag (nie größer als der Preis) passt zu genau
 *    einem Nachbarn; gibt es nur einen Nachbarn, entscheidet die Position.
 * 4. Passen beide Nachbarn: Modell, Aufbau dieses Bons (Richtung der sicher zugeordneten Rabatte)
 *    und bekannter Aufbau des Händlers stimmen ab. Einig → zuordnen; Widerspruch → nachfragen,
 *    außer beide Kandidaten haben dieselbe Kategorie.
 * 5. Bon-Ende ohne Bezug oder Prozentsatz auf die Gesamtsumme: Rabatt auf den ganzen Einkauf.
 *
 * Sagt das Modell „ganzer Einkauf“ für einen Rabatt mitten im Bon und spricht keine Rechnung für
 * einen Artikel, wird nachgefragt. Pfand folgt dem Modell, sonst dem Artikel davor, und ist nie offen.
 */
export function linkLines(lines: LinkLine[], merchantDirection: Direction | null = null): LinkResult[] {
  const out: LinkResult[] = lines.map(() => NONE)
  const itemIdx = lines.map((l, i) => (l.kind === 'item' ? i : -1)).filter((i) => i >= 0)
  const itemSum = itemIdx.reduce((s, i) => s + lines[i]!.priceCents, 0)
  const weak: Array<{ i: number; prev: number; next: number }> = []
  const dirOf = (d: number, p: number): Direction => (p < d ? 'previous' : 'next')
  const fits = (d: number, c: number | null): boolean => {
    if (c === null) return false
    const line = lines[d]!
    const target = lines[c]!
    const amount = -line.priceCents
    if (amount <= 0 || amount > target.priceCents) return false
    const pct = discountPercent(line.rawText)
    return pct === null || percentFits(target.priceCents, pct, amount, units(target.quantity))
  }

  lines.forEach((line, i) => {
    if (line.kind !== 'discount') return
    // 1. Nutzer
    if (line.manual) {
      out[i] = { ...NONE, parentIndex: line.manual.parentIndex, scope: line.manual.scope, source: 'user' }
      return
    }
    const prev = nearestItem(lines, i, -1)
    const next = nearestItem(lines, i, 1)
    const pct = discountPercent(line.rawText)
    const fp = fits(i, prev)
    const fn = fits(i, next)

    // 2. Text: Nennt die Zeile einen Artikel ("RABATT 10% GOUDA", Storno "MILCH -1,15"), gilt der Name.
    const tokens = nameTokens(line.rawText)
    const named = itemIdx.filter((c) => fits(i, c) && tokens.some((t) => words(lines[c]!.rawText).includes(t)))
    if (named.length === 1) {
      out[i] = linked(named[0]!, 'name')
      return
    }

    // Prozentsatz auf die Summe aller Artikel, zu keinem Nachbarn passend: ganzer Einkauf (Rechnung).
    if (pct !== null && !fp && !fn && percentFits(itemSum, pct, -line.priceCents)) {
      out[i] = wholeReceipt('math')
      return
    }
    // Das Modell sagt „ganzer Einkauf“: am Bon-Ende gilt das, solange kein Prozentsatz zum Artikel
    // davor passt; mitten im Bon ohne Prozentsatz wird nachgefragt.
    if (line.refersTo === 'receipt') {
      if (next === null && !(pct !== null && fp)) {
        out[i] = wholeReceipt('model')
        return
      }
      if (pct === null && next !== null) {
        out[i] = open([prev, next], 'receipt')
        return
      }
    }

    // 3. Rechnung oder Position: genau ein Nachbar kommt in Frage.
    if (fp !== fn) {
      const other = fp ? next : prev
      out[i] = linked(fp ? prev! : next!, other === null ? 'position' : 'math')
      return
    }

    // Das Modell nennt einen Artikel weiter weg (z. B. Rabatt am Bon-Ende): gilt, wenn der Betrag passt.
    if (line.refersTo === 'line' && line.refTarget != null && lines[line.refTarget]?.kind === 'item' && fits(i, line.refTarget)) {
      out[i] = linked(line.refTarget, 'model')
      return
    }

    // 4. Beide Nachbarn passen: Abstimmung weiter unten, wenn der Aufbau des Bons bekannt ist.
    if (fp && fn) {
      weak.push({ i, prev: prev!, next: next! })
      return
    }

    // 5. Kein Nachbar passt. Ohne Prozent am Bon-Ende (Betrag größer als der letzte Artikel): Coupon
    //    auf den Einkauf. Ein Prozentsatz, der zu nichts passt, deutet auf einen Lesefehler -> offen.
    if (pct === null && (line.refersTo === 'receipt' || next === null)) {
      out[i] = wholeReceipt(line.refersTo === 'receipt' ? 'model' : 'position')
      return
    }
    out[i] = open([prev, next], null)
  })

  // Aufbau dieses Bons: Richtung aller sicher zugeordneten Rabatte, wenn einheitlich
  const sure = out
    .map((r, i) =>
      r.scope === 'item' && r.parentIndex !== null && (r.source === 'math' || r.source === 'position' || r.source === 'user')
        ? dirOf(i, r.parentIndex)
        : null,
    )
    .filter((d): d is Direction => d !== null)
  const layout: Direction | null = sure.length > 0 && sure.every((d) => d === sure[0]) ? sure[0]! : null
  // Hat der Nutzer auf diesem Bon dem Modell schon einmal widersprochen, zählen dessen Hinweise
  // nicht mehr – eine Antwort pro Bon soll genügen.
  const modelRefuted = lines.some(
    (l, i) =>
      l.manual?.scope === 'item' &&
      l.manual.parentIndex !== null &&
      (l.refersTo === 'previous' || l.refersTo === 'next') &&
      l.refersTo !== dirOf(i, l.manual.parentIndex),
  )

  // 4. Beide Nachbarn passen rechnerisch: Modell, Aufbau des Bons und des Händlers müssen sich
  //    einig sein. Widersprechen sie sich, wird nachgefragt (mit Vorschlag), statt zu raten.
  for (const { i, prev, next } of weak) {
    const hint = lines[i]!.refersTo
    const model: Direction | null = !modelRefuted && (hint === 'previous' || hint === 'next') ? hint : null
    const votes = [model, layout, merchantDirection].filter((d): d is Direction => d !== null)
    const target = (d: Direction) => (d === 'previous' ? prev : next)
    const sameCategory = lines[prev]!.categoryId != null && lines[prev]!.categoryId === lines[next]!.categoryId
    if (votes.length > 0 && votes.every((d) => d === votes[0])) {
      out[i] = linked(target(votes[0]!), model ? 'model' : layout ? 'layout' : 'merchant')
    } else if (sameCategory) {
      // Richtung unklar, für die Auswertung aber egal
      out[i] = linked(target(layout ?? model ?? 'previous'), 'same_category')
    } else {
      const suggestion = layout ?? merchantDirection ?? model
      out[i] = open([prev, next], suggestion ? target(suggestion) : null)
    }
  }

  // Pfand: folgt dem Modellhinweis, sonst dem Artikel darüber. Nie offen – der Bezug dient nur
  // der Anzeige; Pfand zählt als eigener Saldo.
  lines.forEach((line, i) => {
    if (line.kind !== 'deposit') return
    if (line.manual) {
      out[i] = { ...NONE, parentIndex: line.manual.parentIndex, scope: line.manual.scope, source: 'user' }
      return
    }
    if (line.refersTo === 'receipt') {
      out[i] = wholeReceipt('model')
      return
    }
    const prev = nearestItem(lines, i, -1)
    const next = nearestItem(lines, i, 1)
    const parent = line.refersTo === 'next' ? (next ?? prev) : (prev ?? next)
    out[i] =
      parent === null
        ? wholeReceipt('position')
        : linked(parent, line.refersTo === 'previous' || line.refersTo === 'next' ? 'model' : 'position')
  })
  return out
}

// ---- Auswertung ---------------------------------------------------------------

/** Verteilt einen Betrag centgenau nach Gewichten (Verfahren der größten Reste). */
export function allocate(totalCents: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + Math.max(0, b), 0)
  if (sum <= 0 || weights.length === 0) return weights.map(() => 0)
  const raw = weights.map((w) => (totalCents * Math.max(0, w)) / sum)
  const parts = raw.map((r) => Math.trunc(r))
  let rest = totalCents - parts.reduce((a, b) => a + b, 0)
  const order = raw
    .map((r, i) => ({ i, frac: Math.abs(r - parts[i]!) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i)
  const step = Math.sign(rest)
  for (let k = 0; rest !== 0; k++) {
    parts[order[k % order.length]!.i]! += step
    rest -= step
  }
  return parts
}

export interface AmountLine {
  id: number
  receiptId: number
  kind: LineKind
  parentId: number | null
  linkScope: LinkScope | null
  categoryId: number | null
  priceCents: number
  /** Artikel in einer Kategorie des Bereichs „excluded“ („Ausgeschlossen“, PLAN.md Abschnitt 14) */
  excluded?: boolean
  /** Schalter „Ganzen Bon ausschließen“ des Bons; gilt für alle Zeilen des Bons */
  receiptExcluded?: boolean
}

export interface AttributeOptions {
  /** separate = Pfand und Leergut zählen nicht als Ausgabe, sondern als eigener Saldo. */
  deposits: 'separate' | 'with_item'
  /** allocate = Bon-Rabatte anteilig auf die Artikel; separate = eigener Posten. */
  receiptDiscounts: 'allocate' | 'separate'
}

/** So rechnet die App (Entscheidung des Besitzers, PLAN.md Abschnitt 12 Punkt 3 und 4). */
export const ATTRIBUTION: AttributeOptions = { deposits: 'separate', receiptDiscounts: 'allocate' }

export interface Share {
  receiptId: number
  /** Artikel, dem der Betrag zugerechnet wird (für „Häufigste Produkte“); null bei Sammelposten. */
  itemId: number | null
  categoryId: number | null
  bucket: 'spend' | 'deposit' | 'receipt_discount'
  cents: number
  /** durch Rabatte gespart (positiv); Stornozeilen zählen nicht als Ersparnis */
  savedCents: number
  /** geht nicht ins Haushaltsbuch: ausgeschlossener Artikel, sein Rabatt oder Pfand, ganz ausgeschlossener Bon */
  excluded: boolean
}

export interface Attribution {
  shares: Share[]
  /**
   * Je Zeile der Teil ihres Betrags, der nicht ins Haushaltsbuch geht (fehlt = zählt ganz): ganze
   * Zeile bei ausgeschlossenen Artikeln, ihren Rabatten und ihrem Pfand; bei Rabatten auf den ganzen
   * Einkauf der Anteil, der auf ausgeschlossene Artikel fällt (nur wenn ≠ 0); im ganz
   * ausgeschlossenen Bon jede Zeile.
   */
  excludedCents: Map<number, number>
  /** Bons, die ganz ausgeschlossen sind: Schalter an oder alle Artikel ausgeschlossen */
  fullyExcluded: Set<number>
}

/**
 * Rechnet alle sichtbaren Zeilen in Beträge je Artikel/Kategorie um: Artikelrabatte zählen beim
 * Artikel, offene Rabatte als unklassifiziert, Bon-Rabatte anteilig oder als eigener Posten,
 * Pfand und Leergut je nach Einstellung. Die Summe aller Anteile ist immer die Summe der Zeilen.
 *
 * Ausschließen (PLAN.md Abschnitt 14) entscheidet ebenfalls hier, damit keine Ansicht es vergisst:
 * Rabatte und Pfand gehen mit ihrem Artikel, der Anteil eines Bon-Rabatts mit dem Artikel, auf den
 * er verteilt wurde. Ist der Schalter am Bon an oder sind alle Artikel ausgeschlossen, ist der
 * ganze Bon ausgeschlossen, auch Leergut, offene Rabatte und Pfand ohne Artikel.
 */
export function attribute(lines: AmountLine[], opts: AttributeOptions = ATTRIBUTION): Attribution {
  const shares: Share[] = []
  const excludedCents = new Map<number, number>()
  const fullyExcluded = new Set<number>()
  const byReceipt = new Map<number, AmountLine[]>()
  for (const l of lines) {
    const list = byReceipt.get(l.receiptId)
    if (list) list.push(l)
    else byReceipt.set(l.receiptId, [l])
  }
  for (const [receiptId, rl] of byReceipt) {
    const items = rl.filter((l) => l.kind === 'item')
    const whole = rl.some((l) => l.receiptExcluded) || (items.length > 0 && items.every((l) => l.excluded))
    if (whole) fullyExcluded.add(receiptId)
    const out = (l: AmountLine) => whole || (l.kind === 'item' && Boolean(l.excluded))
    const net = new Map(items.map((l) => [l.id, l.priceCents]))
    const saved = new Map(items.map((l) => [l.id, 0]))
    const byId = new Map(rl.map((l) => [l.id, l]))
    const parentOf = (l: AmountLine): AmountLine | null => {
      const p = l.parentId !== null ? byId.get(l.parentId) : undefined
      return p && net.has(p.id) ? p : null
    }
    // Ganze Zeilen stehen immer in der Liste (auch mit 0 €), Anteile an Bon-Rabatten nur, wenn ≠ 0.
    const exclude = (l: AmountLine, cents: number) => excludedCents.set(l.id, (excludedCents.get(l.id) ?? 0) + cents)
    const receiptLines: AmountLine[] = []
    let receiptDiscount = 0
    for (const l of rl) {
      if (l.kind === 'item') {
        if (out(l)) exclude(l, l.priceCents)
      } else if (l.kind === 'discount') {
        const parent = l.linkScope === 'item' ? parentOf(l) : null
        if (parent) {
          net.set(parent.id, net.get(parent.id)! + l.priceCents)
          if (!isStorno(l.priceCents, parent.priceCents)) saved.set(parent.id, saved.get(parent.id)! - l.priceCents)
          if (out(parent)) exclude(l, l.priceCents)
        } else if (l.linkScope === 'receipt') {
          receiptDiscount += l.priceCents
          receiptLines.push(l)
          if (whole) exclude(l, l.priceCents)
        } else {
          shares.push({ receiptId, itemId: null, categoryId: null, bucket: 'spend', cents: l.priceCents, savedCents: -l.priceCents, excluded: whole })
          if (whole) exclude(l, l.priceCents)
        }
      } else if (l.kind === 'deposit') {
        const parent = parentOf(l)
        const excluded = whole || (parent !== null && out(parent))
        if (excluded) exclude(l, l.priceCents)
        if (opts.deposits === 'with_item' && parent) net.set(parent.id, net.get(parent.id)! + l.priceCents)
        else shares.push({ receiptId, itemId: null, categoryId: null, bucket: 'deposit', cents: l.priceCents, savedCents: 0, excluded })
      } else if (l.kind === 'deposit_return') {
        shares.push({ receiptId, itemId: null, categoryId: null, bucket: 'deposit', cents: l.priceCents, savedCents: 0, excluded: whole })
        if (whole) exclude(l, l.priceCents)
      }
    }
    if (receiptDiscount !== 0) {
      if (opts.receiptDiscounts === 'allocate' && items.some((l) => net.get(l.id)! > 0)) {
        const parts = allocate(receiptDiscount, items.map((l) => net.get(l.id)!))
        let excludedPart = 0
        items.forEach((l, k) => {
          net.set(l.id, net.get(l.id)! + parts[k]!)
          saved.set(l.id, saved.get(l.id)! - parts[k]!)
          if (out(l)) excludedPart += parts[k]!
        })
        // Der Anteil ausgeschlossener Artikel verteilt sich wie der Rabatt selbst auf die Rabattzeilen.
        const byLine = allocate(excludedPart, receiptLines.map((d) => -d.priceCents))
        if (!whole) receiptLines.forEach((d, k) => byLine[k] !== 0 && exclude(d, byLine[k]!))
      } else {
        // Eigener Posten je Rabattzeile (zählt wie in der Auswertung als Ausgabe ohne Kategorie).
        for (const d of receiptLines) {
          shares.push({ receiptId, itemId: null, categoryId: null, bucket: 'receipt_discount', cents: d.priceCents, savedCents: -d.priceCents, excluded: whole })
        }
      }
    }
    for (const l of items) {
      shares.push({ receiptId, itemId: l.id, categoryId: l.categoryId, bucket: 'spend', cents: net.get(l.id)!, savedCents: saved.get(l.id)!, excluded: out(l) })
    }
  }
  return { shares, excludedCents, fullyExcluded }
}

/** Nur die Anteile (siehe `attribute`). */
export function attributeAmounts(lines: AmountLine[], opts: AttributeOptions = ATTRIBUTION): Share[] {
  return attribute(lines, opts).shares
}

/**
 * Ein Rabatt, der den ganzen Preis seines Artikels aufhebt, ist eine Stornozeile und keine
 * Ersparnis („durch Rabatte gespart“).
 */
export function isStorno(discountCents: number, parentCents: number | null): boolean {
  return parentCents !== null && parentCents > 0 && -discountCents === parentCents
}
