import { describe, expect, it } from 'bun:test'
import { displayText } from '../shared/text.ts'
import type { LineKind, PriceStatus, TextStatus } from '../shared/types.ts'
import { normalizeKind } from './lines.ts'
import {
  addDays,
  belongsToPrevious,
  captureDay,
  captureOrder,
  catchUpCounterpart,
  catchUpPrefersSecond,
  checkReading,
  compareReadings,
  convertToEuro,
  dateReadings,
  dayInZone,
  decideCategory,
  decideHealth,
  deriveReadStatus,
  duplicateMatch,
  fileNumber,
  findOverlap,
  findSeam,
  foreignCurrency,
  merchantsFit,
  normalizeCurrency,
  preferReread,
  ranksBefore,
  receiptDateProblem,
  receiptStatus,
  rereadReasons,
  resolveReceiptDate,
  ruleKey,
  sameLine,
  sameMerchant,
  sqliteUtc,
  type CheckInput,
  type DateInput,
  type DuplicateFacts,
  type Line,
  type Seam,
  type ReadingCheck,
  discountsAlreadyDeducted,
  missingPartOf,
  type SumLine,
} from './logic.ts'

const line = (rawText: string, priceCents: number, readStatus: Line['readStatus'] = 'ok'): Line => ({
  rawText,
  priceCents,
  readStatus,
})

describe('ruleKey', () => {
  it('ignoriert Groß-/Kleinschreibung und Satzzeichen', () => {
    expect(ruleKey('Knobl.Bag  2ST')).toBe(ruleKey('KNOBL BAG 2ST'))
  })
  it('lässt Artikelnummern weg, wie Schema v3 sie liest', () => {
    expect(ruleKey('123456 Testkaese jung')).toBe(ruleKey('Testkaese jung'))
    expect(ruleKey('Testbody Gr-0123456')).toBe(ruleKey('Testbody Gr'))
    expect(ruleKey('12345678')).toBe('12345678')
  })
  it('behält kurze Zahlen, Größen und Marken mit Ziffern', () => {
    expect(ruleKey('4711 Testwasser 500ml')).toBe('4711 TESTWASSER 500ML')
    expect(ruleKey('Testnudeln 500')).not.toBe(ruleKey('Testnudeln'))
  })
  it('schreibt Umlaute aus und entfernt Akzente', () => {
    expect(ruleKey('Körn. Frischkäse')).toBe(ruleKey('KOERN. FRISCHKAESE'))
    expect(ruleKey('Testcafé Crème')).toBe('TESTCAFE CREME')
  })
  it('lässt eine vorangestellte Menge mit Stückpreis weg, aber keine Packungsangabe', () => {
    expect(ruleKey('5x 0,95 Testwasser 1L')).toBe(ruleKey('Testwasser 1L'))
    expect(ruleKey('5x 0,9? Testwasser 1L')).toBe(ruleKey('Testwasser 1L'))
    expect(ruleKey('6 x 1,5 L Testwasser')).toBe('6 X 1 5 L TESTWASSER')
  })
  it('ist für denselben angezeigten Text gleich, auch mit unsichtbaren Zeichen und zerlegten Umlauten', () => {
    const texts = [
      'Muster\u00ADsaft 0,5L',
      'Mu\u200Bster\u2060saft\uFEFF 0,5L',
      '\u202AMustersaft\u202C\u00A00,5L',
      'Mustersaft\t0,5L\n',
      'Mustersaft \u200B 0,5\u0000L',
    ]
    expect(texts.map(displayText)).toEqual(texts.map(() => 'Mustersaft 0,5L'))
    for (const t of texts) expect(ruleKey(t)).toBe('MUSTERSAFT 0 5L')
    expect(ruleKey('Testka\u0308se')).toBe('TESTKAESE')
    expect(ruleKey('Testka\u00AD\u0308se')).toBe('TESTKAESE')
    // auch in Menge und Artikelnummer, und bei doppelten Leerzeichen
    expect(ruleKey('5\u200Bx 0,9\u00AD5 Testwasser')).toBe('TESTWASSER')
    expect(ruleKey('5x  0,95 Testwasser')).toBe('TESTWASSER')
    expect(ruleKey('123\u00AD456 Testwasser')).toBe('TESTWASSER')
  })
  it('trennt weiter an allem, was man sieht', () => {
    for (const gap of [' ', '\u00A0', '\u202F', '\t', '\n', '\u0085', '-', '.', '?', '\u25AF']) {
      expect([gap, ruleKey(`Muster${gap}saft`)]).toEqual([gap, 'MUSTER SAFT'])
    }
  })
})

describe('sameMerchant', () => {
  it('sieht über unsichtbare Zeichen hinweg', () => {
    expect(sameMerchant('Test\u00ADmarkt', 'TESTMARKT')).toBe(true)
    expect(sameMerchant('Testmarkt\u200B', 'Testmarkt Nord')).toBe(true)
    expect(sameMerchant('Test markt', 'Testmarkt')).toBe(false)
  })
})

describe('sameLine', () => {
  it('verzeiht kleine Lesefehler bei gleichem Preis', () => {
    expect(sameLine(line('HAEHN.BRUSTFILET', 549), line('HAEHN.BRUSTF1LET', 549))).toBe(true)
  })
  it('unterscheidet gleiche Texte mit anderem Preis', () => {
    expect(sameLine(line('MILCH', 115), line('MILCH', 119))).toBe(false)
  })
})

describe('findOverlap', () => {
  const a = [line('BANANEN', 179), line('TOMATEN', 249), line('BROT', 229), line('MILCH', 115)]

  it('findet überlappende Zeilen am Übergang', () => {
    const b = [line('BROT', 229), line('MILCH', 115), line('GOUDA', 299)]
    expect(findOverlap(a, b)).toEqual({ skipNext: 2, dropPrevLast: false, matchedItems: 2 })
  })

  it('meldet keine Überlappung, wenn nichts passt', () => {
    expect(findOverlap(a, [line('GOUDA', 299), line('WASSER', 294)])).toEqual({ skipNext: 0, dropPrevLast: false, matchedItems: 0 })
  })

  it('entfernt kein Produkt, das nur an anderer Stelle doppelt vorkommt', () => {
    const b = [line('GOUDA', 299), line('BROT', 229)]
    expect(findOverlap(a, b).skipNext).toBe(0)
  })

  it('ignoriert eine angeschnittene letzte Zeile des ersten Fotos', () => {
    const cut = [...a, line('GOU', 0, 'unreadable')]
    const b = [line('MILCH', 115), line('GOUDA', 299), line('WASSER', 294)]
    expect(findOverlap(cut, b)).toEqual({ skipNext: 1, dropPrevLast: true, matchedItems: 1 })
  })

  it('ignoriert eine angeschnittene erste Zeile des zweiten Fotos', () => {
    const b = [line('BR', 0, 'unreadable'), line('MILCH', 115), line('GOUDA', 299)]
    expect(findOverlap(a, b)).toEqual({ skipNext: 2, dropPrevLast: false, matchedItems: 1 })
  })
})

describe('belongsToPrevious', () => {
  const open = { hasTotal: false, overlapLines: 0, prevItems: 6 }
  const closed = { hasTotal: true, overlapLines: 0, prevItems: 6 }
  const middle = { hint: 'auto', hasHeader: false } as const

  it('hängt ohne gemeinsame Zeile nicht mehr an, auch nicht ohne Kopf an einen Bon ohne Summe', () => {
    // Früher genügte das – in 93 von 500 Reihenfolgen eines echten Uploads klebte es fremde Bons zusammen.
    expect(belongsToPrevious(middle, open)).toBe(false)
    expect(belongsToPrevious(middle, { ...open, overlapLines: 1 })).toBe(false)
    expect(belongsToPrevious(middle, { ...open, overlapLines: 2 })).toBe(true)
  })
  it('beginnt bei einem Kopf einen neuen Bon', () => {
    expect(belongsToPrevious({ ...middle, hasHeader: true }, open)).toBe(false)
  })
  it('beginnt nach einer Summe einen neuen Bon', () => {
    expect(belongsToPrevious(middle, closed)).toBe(false)
  })
  it('vertraut einer deutlichen Überlappung mehr als einem Kopf, solange der Bon noch keine Summe hat', () => {
    // Erst der Anfang des Bons, dann der ganze Bon: Die Überlappung setzt ihn richtig zusammen.
    expect(belongsToPrevious({ ...middle, hasHeader: true }, { hasTotal: false, overlapLines: 5, prevItems: 5 })).toBe(true)
  })
  it('hängt nach einer vermeintlichen Summe an, wenn nur die Schnittkante überlappt', () => {
    // Fortsetzung ohne Kopf; das Modell hielt auf dem ersten Foto etwas für die Summe.
    expect(belongsToPrevious(middle, { hasTotal: true, overlapLines: 2, prevItems: 12 })).toBe(true)
  })
  it('beginnt nach einer Summe einen neuen Bon, wenn das neue Foto einen Kopf zeigt oder das ganze vorherige wiederholt', () => {
    // Derselbe Bon zweimal fotografiert oder ein zweiter Einkauf mit gleichem Inhalt: Als Überlappung
    // angehängt, verschwände der zweite still. Die Duplikatprüfung entscheidet danach.
    expect(belongsToPrevious({ ...middle, hasHeader: true }, { hasTotal: true, overlapLines: 4, prevItems: 4 })).toBe(false)
    expect(belongsToPrevious({ ...middle, hasHeader: true }, { hasTotal: true, overlapLines: 2, prevItems: 9 })).toBe(false)
    // Kopf abgeschnitten, aber alle Zeilen des vorherigen Fotos noch einmal
    expect(belongsToPrevious(middle, { hasTotal: true, overlapLines: 4, prevItems: 4 })).toBe(false)
  })
  it('folgt den ausdrücklichen Angaben aus der Kamera', () => {
    expect(belongsToPrevious({ hint: 'continue', hasHeader: true }, closed)).toBe(true)
    expect(belongsToPrevious({ hint: 'new', hasHeader: false }, open)).toBe(false)
  })
  it('hat ohne vorheriges Foto nichts zum Anhängen', () => {
    expect(belongsToPrevious({ hint: 'continue', hasHeader: false }, null)).toBe(false)
  })
})

describe('findSeam', () => {
  const items = (n: number, tag = 'A') => Array.from({ length: n }, (_, i) => line(`${tag} ARTIKEL ${String.fromCharCode(65 + i)}`, 100 + i * 7))

  it('erkennt mindestens 2 gleiche Artikelzeilen in Folge als sicher und paart sie Zeile für Zeile', () => {
    const top = items(6)
    const bottom = [...top.slice(4), line('NEU EINS', 333)]
    const seam = findSeam(top, bottom)
    expect(seam).toMatchObject({ strength: 'sure', exactItems: 2, overlap: { skipNext: 2, dropPrevLast: false, matchedItems: 2 } })
    expect(seam.pairs).toEqual([
      { upper: 4, lower: 0, exact: true, sameText: true, samePrice: true },
      { upper: 5, lower: 1, exact: true, sameText: true, samePrice: true },
    ])
  })

  it('nur eine gleiche Zeile ist schwach, keine gleiche Zeile nichts', () => {
    const top = items(4)
    expect(findSeam(top, [top[3]!, line('NEU', 50)])).toMatchObject({ strength: 'weak', exactItems: 1, overlap: { skipNext: 1 } })
    expect(findSeam(top, [line('NEU', 50), line('NOCH NEUER', 60)])).toMatchObject({ strength: null, pairs: [], overlap: { skipNext: 0 } })
  })

  it('Pfand und Rabatt allein sind kein Beleg', () => {
    const top = [line('A ARTIKEL', 199), { ...line('PFAND 0,25', 25), kind: 'deposit' as const }]
    const bottom = [{ ...line('PFAND 0,25', 25), kind: 'deposit' as const }, line('B ARTIKEL', 299)]
    expect(findSeam(top, bottom)).toMatchObject({ strength: null, exactItems: 0, overlap: { skipNext: 1, matchedItems: 0 } })
  })

  it('ein anders gelesener Preis in kurzer Überlappung ist schwach', () => {
    const top = items(5)
    const bottom = [{ ...top[2]!, priceCents: top[2]!.priceCents + 10 }, top[3]!, top[4]!, line('NEU', 50)]
    const seam = findSeam(top, bottom)
    expect(seam).toMatchObject({ strength: 'weak', exactItems: 2, overlap: { skipNext: 3 } })
    expect(seam.pairs.map((p) => p.exact)).toEqual([false, true, true])
  })

  it('ab 8 Zeilen verzeiht die Überlappung einen falschen Preis, eine fehlende oder eine unleserliche Zeile', () => {
    const top = items(14)
    const tail = top.slice(4) // 10 Zeilen Überlappung
    const rest = [line('NEU EINS', 333), line('NEU ZWEI', 444)]
    const price = findSeam(top, [...tail.map((l, i) => (i === 5 ? { ...l, priceCents: l.priceCents + 10 } : l)), ...rest])
    expect(price).toMatchObject({ strength: 'sure', overlap: { skipNext: 10 } })
    expect(price.pairs.filter((p) => !p.exact)).toEqual([{ upper: 9, lower: 5, exact: false, sameText: true, samePrice: false }])
    expect(findSeam(top, [...tail.filter((_, i) => i !== 5), ...rest])).toMatchObject({ strength: 'sure', overlap: { skipNext: 9 } })
    expect(findSeam(top, [...tail.map((l, i) => (i === 5 ? line('QQQQ ZZZZ XXXX', l.priceCents) : l)), ...rest])).toMatchObject({
      strength: 'sure',
      overlap: { skipNext: 10 },
    })
    // kürzer als 8 Zeilen: ein Fehler mitten darin bricht die sichere Überlappung
    const short = top.slice(9)
    expect(findSeam(top, [...short.map((l, i) => (i === 2 ? line('QQQQ ZZZZ XXXX', l.priceCents) : l)), ...rest]).strength).not.toBe('sure')
  })

  it('vergleicht Text und Preis je Paar getrennt; ein weiches Trennzeichen ist kein Unterschied', () => {
    const top = [line('A ERSTE', 100), line('Muster\u00ADsaft 0,5L', 299), line('Testpudding v.So.', 129)]
    const bottom = [line('Mustersaft 0,5L', 299), line('Testpudding u.So.', 129), line('NEU', 50)]
    const seam = findSeam(top, bottom)
    expect(seam.strength).toBe('sure')
    expect(seam.pairs.map((p) => [p.exact, p.sameText, p.samePrice])).toEqual([
      [true, true, true],
      [true, false, true],
    ])
  })

  it('verwirft eine angeschnittene letzte Zeile oben wie findOverlap', () => {
    const top = [...items(3), line('A ARTIKEL Q', 1, 'unreadable')]
    const bottom = [top[1]!, top[2]!, line('NEU', 50)]
    expect(findSeam(top, bottom)).toMatchObject({ strength: 'sure', overlap: { skipNext: 2, dropPrevLast: true, matchedItems: 2 } })
  })

  describe('welche Lesung der letzten Zeile oben gilt (PLAN.md Abschnitt 22)', () => {
    /** Summe der Zeilen, die nach dem Zusammensetzen zählen. */
    const visibleCents = (upper: Line[], lower: Line[]) => {
      const { overlap } = findSeam(upper, lower)
      const kept = overlap.dropPrevLast ? upper.slice(0, -1) : upper
      return [...kept, ...lower.slice(overlap.skipNext)].reduce((s, l) => s + l.priceCents, 0)
    }
    /** Alles außer der Frage, welche Lesung der letzten Zeile oben gilt, ist wie mit einer sicheren letzten Zeile. */
    const sameJoin = (upper: Line[], lower: Line[]) => {
      const seam = findSeam(upper, lower)
      const sure = findSeam([...upper.slice(0, -1), { ...upper.at(-1)!, readStatus: 'ok', priceStatus: 'ok' }], lower)
      expect([seam.strength, seam.pairs, seam.exactItems, seam.overlap.matchedItems]).toEqual([sure.strength, sure.pairs, sure.exactItems, sure.overlap.matchedItems])
      return seam
    }
    const all = items(20)
    const last = all[19]!
    const rest = [line('NEU EINS', 333), line('NEU ZWEI', 444)]
    const endingWith = (edge: Line) => [...all.slice(0, 19), edge]
    // 18 doppelte Zeilen, unten ein Preis mittendrin anders gelesen (tolerante Überlappung)
    const lower = [...all.slice(2).map((l, i) => (i === 8 ? { ...l, priceCents: l.priceCents + 10 } : l)), ...rest]
    const wrongPrice: Line = { ...last, priceCents: last.priceCents + 10, readStatus: 'uncertain', priceStatus: 'uncertain' }

    it('unsicherer Preis oben, die Zeile unten sicher gelesen: Es gilt die Zeile unten, Stärke und Paare bleiben', () => {
      for (const edge of [wrongPrice, { ...last, priceCents: 0, readStatus: 'unreadable' as const, priceStatus: 'unreadable' as const }]) {
        const seam = sameJoin(endingWith(edge), lower)
        expect(seam).toMatchObject({ strength: 'sure', overlap: { skipNext: 17, dropPrevLast: true } })
        expect(seam.pairs.at(-1)).toMatchObject({ upper: 19, lower: 17, exact: false })
        expect(visibleCents(endingWith(edge), lower)).toBe([...all, ...rest].reduce((s, l) => s + l.priceCents, 0))
      }
      // kurze Überlappung, nur ein Vorschlag: Beim Bestätigen gilt der Preis unten
      const short = [all[18]!, last, ...rest]
      expect(sameJoin(endingWith(wrongPrice), short)).toMatchObject({ strength: 'weak', exactItems: 1, overlap: { skipNext: 1, dropPrevLast: true } })
      // alte Lesung ohne eigenen Preisstatus: Es gilt der Lesestatus der Zeile
      expect(findSeam(endingWith({ ...wrongPrice, priceStatus: null }), lower).overlap).toMatchObject({ skipNext: 17, dropPrevLast: true })
    })

    it('sonst bleibt die Zeile oben: sicherer Preis, unten nicht sicher, vom Nutzer bestätigt oder entschieden, ohne Paar', () => {
      const keeps = (upper: Line[], below = lower) => expect(sameJoin(upper, below).overlap).toMatchObject({ skipNext: 18, dropPrevLast: false })
      // nur der Text oben ist unsicher, der Preis sicher (unten anders gelesen)
      keeps(endingWith({ ...wrongPrice, priceStatus: 'ok' }))
      keeps(endingWith({ ...wrongPrice, readStatus: 'ok', priceStatus: 'ok' }))
      // unten ebenfalls unsicher
      keeps(endingWith(wrongPrice), lower.map((l, i) => (i === 17 ? { ...l, readStatus: 'uncertain' as const } : l)))
      // „passt so“ (Lesestatus ok, Preisstatus bleibt) oder Kategorie, Gesundheit, Bezug von Hand
      keeps(endingWith({ ...wrongPrice, readStatus: 'ok' }))
      keeps(endingWith({ ...wrongPrice, decided: true }))
      // nur diese eine Zeile gleich: Sie kann zufällig passen (zweimal gekauft, Pfand)
      const single = [...items(3), { ...line('A ARTIKEL X', 150), readStatus: 'uncertain' as const }]
      expect(sameJoin(single, [line('A ARTIKEL X', 150), line('NEU', 50)])).toMatchObject({ strength: 'weak', overlap: { skipNext: 1, dropPrevLast: false } })
      // Die Zeile fehlt unten, oder oben ist auch der Text nicht zu erkennen: kein Paar, wie bisher zählt die Zeile oben
      const missing = [...lower.slice(0, 17), ...rest]
      for (const [upper, below] of [
        [endingWith(wrongPrice), missing],
        [endingWith({ ...line('QQQQ ZZZZ XXXX', 0, 'unreadable'), priceStatus: 'unreadable' }), lower],
      ]) {
        const seam = sameJoin(upper!, below!)
        expect(seam).toMatchObject({ strength: 'sure', overlap: { dropPrevLast: false } })
        expect(seam.pairs.some((p) => p.upper === 19)).toBe(false)
      }
    })

    it('vom Nachbarfoto bestätigt: Steht die unsichere Zeile unten genau so und sicher, gilt sie von dort, ohne „unsicher“', () => {
      const uncertain: Line = { ...last, readStatus: 'uncertain', priceStatus: 'ok' }
      expect(sameJoin(endingWith(uncertain), lower)).toMatchObject({ strength: 'sure', overlap: { skipNext: 17, dropPrevLast: true } })
      expect(findSeam(endingWith(uncertain), lower).pairs.at(-1)).toMatchObject({ upper: 19, lower: 17, exact: true })
      // exakte Überlappung
      const top = [...items(5), { ...line('A ARTIKEL F', 135), readStatus: 'uncertain' as const }]
      const bottom = [...items(6).slice(3), line('NEU', 50)]
      expect(sameJoin(top, bottom)).toMatchObject({ strength: 'sure', overlap: { skipNext: 2, dropPrevLast: true, matchedItems: 3 } })
      expect(visibleCents(top, bottom)).toBe(items(6).reduce((s, l) => s + l.priceCents, 0) + 50)
      // unten ebenfalls unsicher: Es bleibt die Zeile oben
      const unsure = bottom.map((l, i) => (i === 2 ? { ...l, readStatus: 'uncertain' as const } : l))
      expect(findSeam(top, unsure).overlap).toMatchObject({ skipNext: 3, dropPrevLast: false })
    })

    it('verwirft keinen sicheren Preis, wenn unten der Preis unlesbar ist oder die Zeile fehlt (nachgestellte Fälle)', () => {
      const textOnly = (text: string, cents: number): Line => ({ ...line(text, cents, 'uncertain'), priceStatus: 'ok' })
      const unreadablePrice = (text: string): Line => ({ ...line(text, 0, 'unreadable'), priceStatus: 'unreadable' })
      // „Fortsetzung“ oder bestätigter Vorschlag: Brot 2,29, Milch 1,15, Käse 2,99 (Text unsicher), unten Milch
      // 1,15, Käse ohne Preis, Eier 1,99; gedruckt 8,42
      const upper = [line('BROT', 229), line('MILCH', 115), textOnly('KAESE', 299)]
      const below = [line('MILCH', 115), unreadablePrice('KAESE'), line('EIER', 199)]
      expect(findSeam(upper, below)).toMatchObject({ strength: 'weak', overlap: { skipNext: 2, dropPrevLast: false } })
      expect(visibleCents(upper, below)).toBe(842)
      // automatisch zusammengesetzt (tolerante Überlappung), Randzeile oben nur im Text unsicher; unten in der
      // Überlappung ein falscher Preis, und dieselbe Zeile steht unten mit 0 € oder fehlt (Foto ohne Summe)
      const long = items(20)
      const top = [...long.slice(0, 17), textOnly(long[17]!.rawText, long[17]!.priceCents)]
      const misread = (lines: Line[]) => lines.map((l, i) => (i === 3 ? { ...l, priceCents: l.priceCents + 10 } : l))
      for (const [bottom, truth] of [
        [misread([...long.slice(2, 17), unreadablePrice(long[17]!.rawText), ...long.slice(18)]), long],
        [misread(long.slice(2, 17)), long.slice(0, 18)],
      ] as const) {
        expect(sameJoin(top, bottom)).toMatchObject({ strength: 'sure', overlap: { dropPrevLast: false } })
        expect(visibleCents(top, bottom)).toBe(truth.reduce((s, l) => s + l.priceCents, 0))
      }
    })

    it('Grenze wie vor dieser Regel: Verwirft schon die exakte Überlappung die Zeile oben, gilt die Zeile unten', () => {
      // Text oben angeschnitten, Preis sicher, unten derselbe Preis: richtig
      const upper = [line('BROT', 229), line('MILCH', 115), { ...line('KA', 299, 'uncertain'), priceStatus: 'ok' as const }]
      expect(visibleCents(upper, [line('BROT', 229), line('MILCH', 115), line('KAESE', 299), line('EIER', 199)])).toBe(842)
      // unten Text und Preis unlesbar oder die Zeile fehlt: Der sichere Preis oben fehlt (PLAN.md Abschnitt 22, Grenzen)
      const unreadable: Line = { ...line('???', 0, 'unreadable'), priceStatus: 'unreadable' }
      expect(findSeam(upper, [line('BROT', 229), line('MILCH', 115), unreadable, line('EIER', 199)]).overlap).toMatchObject({ dropPrevLast: true })
      expect(visibleCents(upper, [line('BROT', 229), line('MILCH', 115), unreadable, line('EIER', 199)])).toBe(543)
      expect(visibleCents(upper, [line('BROT', 229), line('MILCH', 115), line('EIER', 199)])).toBe(543)
      // Fehlt unten in einer langen Überlappung die letzte Zeile oben, gilt die Zeile danach als ihre Wiederholung.
      const long = items(20)
      const top = [...long.slice(0, 17), { ...long[17]!, readStatus: 'uncertain' as const, priceStatus: 'ok' as const }]
      const bottom = [...long.slice(2, 17), ...long.slice(18)].map((l, i) => (i === 3 ? { ...l, priceCents: l.priceCents + 10 } : l))
      expect(visibleCents(top, bottom)).toBe(long.reduce((s, l) => s + l.priceCents, 0) - long[18]!.priceCents)
    })

    it('unsichtbare Zeichen ändern nichts daran, welche Lesung gilt (PLAN.md Abschnitt 23)', () => {
      // Pfand als letzte Zeile: Sein Text muss genau gleich sein, die Toleranz für Lesefehler hilft dort nicht.
      const deposit: Line = { ...line('PFAND 0,25', 25), kind: 'deposit' }
      const lines = [...items(19), deposit]
      const below = [...lines.slice(2).map((l, i) => (i === 8 ? { ...l, priceCents: l.priceCents + 10 } : l)), line('NEU EINS', 333)]
      const unclean = (ls: Line[], c: string) => ls.map((l) => ({ ...l, rawText: [...l.rawText].join(c) }))
      const unsure: Line = { ...deposit, readStatus: 'uncertain', priceStatus: 'uncertain' }
      for (const [edge, overlap] of [
        [unsure, { skipNext: 17, dropPrevLast: true }],
        [{ ...unsure, priceCents: 35 }, { skipNext: 17, dropPrevLast: true }],
        [{ ...unsure, priceCents: 35, priceStatus: 'ok' }, { skipNext: 18, dropPrevLast: false }],
      ] as const) {
        const upper = [...lines.slice(0, 19), edge]
        const clean = findSeam(upper, below)
        expect(clean).toMatchObject({ strength: 'sure', overlap })
        // nur oben (älteres Foto, neue Lesung darunter), nur unten, beide verschieden
        expect(findSeam(unclean(upper, '\u00AD'), below)).toEqual(clean)
        expect(findSeam(upper, unclean(below, '\u200B'))).toEqual(clean)
        expect(findSeam(unclean(upper, '\u00AD'), unclean(below, '\u200B'))).toEqual(clean)
      }
    })
  })

  describe('mit den anonymisierten Lesungen eines echten Uploads (server/fixtures/teile-upload.json)', async () => {
    const fixture = (await Bun.file(new URL('./fixtures/teile-upload.json', import.meta.url)).json()) as {
      readings: Record<string, { lines: Array<{ kind: LineKind; rawText: string; price: number; textStatus: TextStatus; priceStatus: PriceStatus }> }>
    }
    const linesOf = (key: string): Line[] =>
      fixture.readings[key]!.lines.map((l) => {
        const cents = Math.round(l.price * 100)
        const { kind, flipSign } = normalizeKind(l.kind, l.rawText, cents)
        return { rawText: l.rawText, priceCents: flipSign ? -cents : cents, readStatus: deriveReadStatus(l.textStatus, l.priceStatus), kind }
      })
    const pairs = [
      { upper: 'u12', lower: 'u11', overlap: 26 },
      { upper: 'u23', lower: 'u21', overlap: 19 },
    ]

    /** So viele Zeilen blendet die Nahtstelle aus: die Wiederholungen unten und eine verworfene letzte Zeile oben. */
    const hidden = (seam: Seam) => seam.overlap.skipNext + (seam.overlap.dropPrevLast ? 1 : 0)

    it('findet beide Überlappungen ganz (26 und 19 Zeilen), in der Gegenrichtung nichts', () => {
      for (const p of pairs) {
        const seam = findSeam(linesOf(p.upper), linesOf(p.lower))
        expect({ strength: seam.strength, hidden: hidden(seam), pairs: seam.pairs.length }).toEqual({ strength: 'sure', hidden: p.overlap, pairs: p.overlap })
        expect(findSeam(linesOf(p.lower), linesOf(p.upper)).strength).toBeNull()
      }
      // Die letzte Zeile oben ist unsicher (ein Buchstabe anders gelesen), unten steht sie sicher mit demselben Preis:
      // Es gilt die Lesung unten (PLAN.md Abschnitt 22).
      expect(findSeam(linesOf('u12'), linesOf('u11')).overlap).toMatchObject({ skipNext: 25, dropPrevLast: true })
    })

    it('findet die Überlappung trotz eines falsch gelesenen Preises mitten darin', () => {
      const lower = linesOf('u11').map((l, i) => (i === 10 ? { ...l, priceCents: l.priceCents + 10 } : l))
      const seam = findSeam(linesOf('u12'), lower)
      expect({ strength: seam.strength, hidden: hidden(seam) }).toEqual({ strength: 'sure', hidden: 26 })
    })

    it('verzeiht einen eingesetzten Lesefehler an fast jeder Stelle der Überlappung (gemessen: 44 von 45 je Fehlerart)', () => {
      for (const fault of ['preis', 'fehlt', 'text'] as const) {
        let ok = 0
        for (const p of pairs) {
          for (let i = 0; i < p.overlap; i++) {
            const lower = linesOf(p.lower)
            if (fault === 'preis') lower[i] = { ...lower[i]!, priceCents: lower[i]!.priceCents + 10 }
            if (fault === 'fehlt') lower.splice(i, 1)
            if (fault === 'text') lower[i] = { ...lower[i]!, rawText: 'QQQQ ZZZZ XXXX' }
            const want = fault === 'fehlt' ? p.overlap - 1 : p.overlap
            const seam = findSeam(linesOf(p.upper), lower)
            if (seam.strength === 'sure' && hidden(seam) === want) ok++
          }
        }
        expect({ fault, ok }).toEqual({ fault, ok: expect.any(Number) })
        expect(ok).toBeGreaterThanOrEqual(44)
      }
    })
  })
})

describe('merchantsFit', () => {
  it('ein fehlender Händler ist kein Widerspruch, ein anderer schon', () => {
    expect(merchantsFit('Testmarkt Nord', null)).toBe(true)
    expect(merchantsFit(null, '')).toBe(true)
    expect(merchantsFit('ALDI', 'ALDI SÜD')).toBe(true)
    expect(merchantsFit('Testmarkt', 'Bäckerei Probe')).toBe(false)
  })
})

describe('captureOrder', () => {
  const p = (name: string, takenAt: string | null = null, modifiedAt: string | null = null, hint: 'auto' | 'continue' | 'new' = 'auto') => ({
    name,
    takenAt,
    modifiedAt,
    hint,
  })

  it('reiht Fotos aus der Mediathek nach Aufnahmezeit ein (EXIF, sonst Dateidatum)', () => {
    expect(
      captureOrder([p('IMG_0003.jpeg', '2026-10-20T10:47:31+01:00'), p('IMG_0001.jpeg', null, '2026-10-20T08:12:00.000Z'), p('IMG_0002.jpeg', '2026-10-20T09:15:00+01:00')]),
    ).toEqual([1, 2, 0])
  })
  it('ohne Zeit nach der Nummer im Dateinamen, sonst wie hochgeladen', () => {
    expect(captureOrder([p('IMG_5124.jpeg'), p('IMG_5109.jpeg', '2026-10-20T09:00:00Z'), p('IMG_5110.jpeg')])).toEqual([1, 2, 0])
    expect(captureOrder([p('image.jpg'), p('image.jpg'), p('IMG_0001.jpeg')])).toEqual([0, 1, 2])
  })
  it('lässt Kamera-Serien („Fortsetzung“, „Neuer Bon“) in Aufnahme-Reihenfolge', () => {
    expect(captureOrder([p('b.jpg', '2026-10-20T10:00:00Z', null, 'new'), p('a.jpg', '2026-10-20T09:00:00Z', null, 'continue')])).toEqual([0, 1])
  })
  it('liest die Dateinummer ab 3 Ziffern', () => {
    expect(fileNumber('IMG_5124.jpeg')).toBe(5124)
    expect(fileNumber('lesung-u08_IMG_2731.jpeg')).toBe(2731)
    expect(fileNumber('Foto 12.jpg')).toBeNull()
  })
})

describe('decideCategory', () => {
  const opts = { minConfidence: 0.7, otherCategoryId: 9 }
  const v = (categoryId: number | null, confidence: number) => ({ categoryId, confidence })

  it('both: Decisions ab 0,7 ordnet allein zu', () => {
    expect(decideCategory('both', v(3, 0.5), v(4, 0.82), opts)).toEqual({ categoryId: 4, confidence: 0.82, auto: true })
  })
  it('both: sonst nur, wenn beide übereinstimmen und das Sprachmodell ab 0,7 angibt', () => {
    expect(decideCategory('both', v(4, 0.9), v(4, 0.4), opts)).toEqual({ categoryId: 4, confidence: 0.9, auto: true })
    expect(decideCategory('both', v(4, 0.65), v(4, 0.6), opts)).toEqual({ categoryId: 4, confidence: 0.65, auto: false })
  })
  it('both: bei Widerspruch der Vorschlag des Sprachmodells, ohne automatische Zuordnung', () => {
    expect(decideCategory('both', v(1, 0.82), v(4, 0.55), opts)).toEqual({ categoryId: 1, confidence: 0.82, auto: false })
  })
  it('both: scheitert ein Aufruf, gilt nur die Regel für den anderen', () => {
    expect(decideCategory('both', null, v(4, 0.8), opts).auto).toBe(true)
    expect(decideCategory('both', v(4, 0.95), null, opts)).toEqual({ categoryId: 4, confidence: 0.95, auto: false })
  })
  it('vergibt „Sonstiges“ nie automatisch, schlägt es aber vor', () => {
    expect(decideCategory('both', v(9, 0.95), v(9, 0.97), opts)).toEqual({ categoryId: 9, confidence: 0.97, auto: false })
    expect(decideCategory('llm', v(9, 0.95), null, opts)).toEqual({ categoryId: 9, confidence: 0.95, auto: false })
  })
  it('llm und decisions: jeweils allein ab der Schwelle', () => {
    expect(decideCategory('llm', v(2, 0.7), v(3, 0.99), opts)).toEqual({ categoryId: 2, confidence: 0.7, auto: true })
    expect(decideCategory('decisions', v(2, 0.99), v(3, 0.6), opts)).toEqual({ categoryId: 3, confidence: 0.6, auto: false })
    expect(decideCategory('llm', null, null, opts)).toEqual({ categoryId: null, confidence: 0, auto: false })
  })
})

describe('decideHealth', () => {
  const opts = { minConfidence: 0.7, nameSource: 'expanded' as const }

  it('gilt ab der Schwelle, darunter offen mit Vorschlag und Sicherheit', () => {
    expect(decideHealth({ health: 'not_preferred', healthConfidence: 0.7 }, opts)).toEqual({ health: 'not_preferred', suggested: null, confidence: 0.7 })
    expect(decideHealth({ health: 'preferred', healthConfidence: 0.69 }, opts)).toEqual({ health: null, suggested: 'preferred', confidence: 0.69 })
  })
  it('ist bei nur vermutetem Namen immer offen, auch wenn das Modell sicher ist', () => {
    expect(decideHealth({ health: 'ignored', healthConfidence: 0.99 }, { ...opts, nameSource: 'guess' })).toEqual({
      health: null,
      suggested: 'ignored',
      confidence: 0.99,
    })
    expect(decideHealth({ health: 'ignored', healthConfidence: 0.99 }, { ...opts, nameSource: null })!.health).toBe('ignored')
  })
  it('ohne Sicherheit offen; ohne Antwort nichts', () => {
    expect(decideHealth({ health: 'preferred', healthConfidence: null }, opts)).toEqual({ health: null, suggested: 'preferred', confidence: null })
    expect(decideHealth({ health: null, healthConfidence: 0.9 }, opts)).toBeNull()
    expect(decideHealth(null, opts)).toBeNull()
  })
})

describe('missingPartOf', () => {
  const part = (firstHasHeader: boolean, printedTotalCents: number | null, itemsTotalCents = 1000, lineCount = 5) =>
    missingPartOf({ firstHasHeader, printedTotalCents, itemsTotalCents, lineCount })
  it('fragt nicht, wenn Kopf und Summe da sind', () => {
    expect(part(true, 1000)).toBeNull()
    expect(part(true, 1200)).toBeNull()
  })
  it('ohne Summe fehlt vielleicht das Ende, ohne Kopf und Summe beides', () => {
    expect(part(true, null)).toBe('bottom')
    expect(part(false, null)).toBe('both')
  })
  it('ohne Kopf fehlt vielleicht der Anfang – außer die Zeilen ergeben genau die gedruckte Summe', () => {
    expect(part(false, 1200)).toBe('top')
    expect(part(false, 1000)).toBeNull()
    // ohne Zeilen ist „0 = 0“ kein Beleg
    expect(part(false, 0, 0, 0)).toBe('top')
  })
})

describe('discountsAlreadyDeducted', () => {
  const item = (priceCents: number): SumLine => ({ kind: 'item', priceCents, parentId: null, linkScope: null })
  const discount = (priceCents: number, parentId: number | null = 1, linkScope: SumLine['linkScope'] = 'item'): SumLine => ({ kind: 'discount', priceCents, parentId, linkScope })
  const deposit = (priceCents: number): SumLine => ({ kind: 'deposit', priceCents, parentId: 1, linkScope: 'item' })
  // Artikel schon nach dem Nachlass gelesen (2,80 und 6,76), dazu die Nachlässe als Rabattzeilen; gedruckt 11,30
  const lines = [item(280), discount(-70), item(676), discount(-169, 3), item(149), deposit(25)]

  it('erkennt, dass die Summe genau um die Rabatte abweicht', () => {
    expect(discountsAlreadyDeducted(lines, 1130)).toEqual({ cents: 239, count: 2 })
  })
  it('nicht, wenn die Summe stimmt, anders abweicht, fehlt oder es keinen Rabatt gibt', () => {
    expect(discountsAlreadyDeducted(lines, 891)).toBeNull()
    expect(discountsAlreadyDeducted(lines, 1131)).toBeNull()
    expect(discountsAlreadyDeducted(lines, null)).toBeNull()
    expect(discountsAlreadyDeducted([item(280), item(149)], 500)).toBeNull()
  })
  it('nicht, wenn ein Rabatt zu keinem Artikel gehört (ganzer Einkauf oder offen)', () => {
    expect(discountsAlreadyDeducted([item(280), discount(-70, null, 'receipt'), item(149)], 429)).toBeNull()
    expect(discountsAlreadyDeducted([item(280), discount(-70, null, 'open'), item(149)], 429)).toBeNull()
  })
})

describe('receiptStatus', () => {
  it('ist ok, wenn die Summe stimmt – auch mit unsicheren Zeilen', () => {
    expect(receiptStatus({ printedTotalCents: 2391, itemsTotalCents: 2391, itemCount: 10, problemCount: 1 }).status).toBe('ok')
  })
  it('nennt die Abweichung', () => {
    expect(receiptStatus({ printedTotalCents: 2391, itemsTotalCents: 2232, itemCount: 9, problemCount: 2 })).toEqual({
      status: 'check',
      statusReason: 'Summe weicht um 1,59 € ab',
      reasons: ['sum_mismatch'],
    })
  })
  it('verlangt bei einem Eintrag von Hand keine gedruckte Summe, aber Positionen', () => {
    expect(receiptStatus({ printedTotalCents: null, itemsTotalCents: 400, itemCount: 1, problemCount: 0, manual: true })).toEqual({
      status: 'ok',
      statusReason: null,
      reasons: [],
    })
    expect(receiptStatus({ printedTotalCents: null, itemsTotalCents: 0, itemCount: 0, problemCount: 0, manual: true })).toEqual({
      status: 'check',
      statusReason: 'Keine Positionen eingetragen',
      reasons: ['no_items'],
    })
    // Duplikat und Fremdwährung gelten wie bei jedem Bon.
    expect(receiptStatus({ printedTotalCents: null, itemsTotalCents: 400, itemCount: 1, problemCount: 0, manual: true, duplicate: 'possible' }).reasons).toEqual(['duplicate'])
  })
  it('verlangt eine gedruckte Summe', () => {
    expect(receiptStatus({ printedTotalCents: null, itemsTotalCents: 500, itemCount: 2, problemCount: 0 }).reasons).toEqual(['no_total'])
  })
  const fine = { printedTotalCents: 1001, itemsTotalCents: 1001, itemCount: 4, problemCount: 0 }
  it('listet alle Gründe in fester Reihenfolge; der Satz nennt den wichtigsten', () => {
    const r = receiptStatus({ ...fine, itemsTotalCents: 900, pending: true, duplicate: 'possible', foreignCurrency: 'CZK', dateIssue: 'uncertain' })
    expect(r.reasons).toEqual(['pending', 'duplicate', 'foreign_currency', 'sum_mismatch', 'date_uncertain'])
    expect(r.statusReason).toBe('Möglicherweise doppelt – zählt nicht mit')
  })
  it('nennt die Währung', () => {
    expect(receiptStatus({ ...fine, foreignCurrency: 'CZK' }).statusReason).toBe('Beträge in CZK – bitte den abgebuchten Euro-Betrag eintragen')
  })
  it('prüft das Datum: fehlend, unsicher, unplausibel', () => {
    expect(receiptStatus({ ...fine, dateIssue: 'missing' })).toMatchObject({ status: 'check', reasons: ['date_missing'] })
    expect(receiptStatus({ ...fine, dateIssue: 'implausible' }).reasons).toEqual(['date_implausible'])
  })
  it('macht einen Bon allein durch die laufende Verarbeitung nicht zu „check“', () => {
    expect(receiptStatus({ ...fine, pending: true })).toEqual({ status: 'ok', statusReason: null, reasons: ['pending'] })
  })
})

describe('Zeit und Tage', () => {
  it('rechnet einen UTC-Zeitstempel in den Berliner Tag um', () => {
    // 23:30 UTC ist in Berlin schon der nächste Tag (Winterzeit +1 h, Sommerzeit +2 h).
    expect(dayInZone(sqliteUtc('2026-11-28 23:30:00'), 'Europe/Berlin')).toBe('2026-11-29')
    expect(dayInZone(sqliteUtc('2026-07-01 22:10:00'), 'Europe/Berlin')).toBe('2026-07-02')
    expect(dayInZone(sqliteUtc('2026-11-28 22:59:59'), 'Europe/Berlin')).toBe('2026-11-28')
    expect(dayInZone(sqliteUtc('2026-11-28 23:30:00'), 'UTC')).toBe('2026-11-28')
  })
  it('nimmt als Aufnahmetag EXIF, sonst das Dateidatum, sonst den Upload-Tag in Ortszeit', () => {
    const uploadedAt = '2026-11-28 23:30:00' // UTC = 29.11. in Berlin
    const tz = 'Europe/Berlin'
    expect(captureDay({ takenAt: '2026-09-14T15:00:00+01:00', clientModifiedAt: '2026-11-20T10:00:00.000Z', uploadedAt }, tz)).toEqual({
      day: '2026-09-14',
      source: 'photo',
    })
    expect(captureDay({ takenAt: null, clientModifiedAt: '2026-11-19T23:30:00.000Z', uploadedAt }, tz)).toEqual({ day: '2026-11-20', source: 'file' })
    expect(captureDay({ takenAt: null, clientModifiedAt: null, uploadedAt }, tz)).toEqual({ day: '2026-11-29', source: 'upload' })
  })
  it('übergeht ein Aufnahmedatum nach dem Upload (falsch gestellte Uhr)', () => {
    const r = captureDay({ takenAt: '2031-01-01T10:00:00', clientModifiedAt: 'kaputt', uploadedAt: '2026-11-28 10:00:00' }, 'Europe/Berlin')
    expect(r).toEqual({ day: '2026-11-28', source: 'upload' })
  })
  it('zählt Tage über Monats- und Jahresgrenzen', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
  })
})

describe('dateReadings', () => {
  it('liest gängige Formate, zweistellige Jahre als 20xx', () => {
    expect(dateReadings('21.11.26')).toEqual(['2026-11-21'])
    expect(dateReadings('14.09.2026 10:00:00')).toEqual(['2026-09-14'])
    expect(dateReadings('2026-09-14')).toEqual(['2026-09-14'])
    expect(dateReadings('14/09/2026')).toEqual(['2026-09-14'])
    expect(dateReadings('Datum unbekannt')).toBeNull()
  })
  it('setzt für "?" jede Ziffer ein', () => {
    expect(dateReadings('2?.11.2026')).toEqual(['2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29'])
    expect(dateReadings('?4.09.2026')).toEqual(['2026-09-04', '2026-09-14', '2026-09-24'])
    expect(dateReadings('3?.02.2026')).toEqual([])
  })
  it('nimmt bei einstelligem Tag und zweistelligem Monat auch den 1x., 2x. und 3x. an', () => {
    expect(dateReadings('4.09.2026')).toEqual(['2026-09-04', '2026-09-14', '2026-09-24'])
    expect(dateReadings('1.12.2026')).toEqual(['2026-12-01', '2026-12-11', '2026-12-21', '2026-12-31'])
    // einstelliger Monat: so gedruckt, kein Hinweis auf eine abgeschnittene Ziffer
    expect(dateReadings('6.1.2026')).toEqual(['2026-01-06'])
  })
  it('gibt bei zu vielen fehlenden Ziffern auf', () => {
    expect(dateReadings('??.??.20??')).toBeNull()
  })
})

describe('resolveReceiptDate', () => {
  const capture = { day: '2026-11-28', source: 'upload' as const }
  const input = (over: Partial<DateInput>): DateInput => ({ dateText: null, modelDate: null, modelStatus: null, capture, ...over })

  it('übernimmt ein eindeutiges Datum vom Bon', () => {
    expect(resolveReceiptDate(input({ dateText: '21.11.26', modelDate: '2026-11-21', modelStatus: 'ok' }))).toEqual({
      date: '2026-11-21',
      source: 'printed',
      issue: null,
      candidates: [],
    })
  })
  it('hält einen einstelligen Tag für verdächtig und bietet alle plausiblen Lesarten an', () => {
    const r = resolveReceiptDate(input({ dateText: '4.09.2026', modelDate: '2026-09-04', modelStatus: 'ok' }))
    expect(r).toEqual({ date: '2026-09-04', source: 'printed', issue: 'uncertain', candidates: ['2026-09-04', '2026-09-14', '2026-09-24'] })
  })
  it('filtert Lesarten nach dem Aufnahmetag (+1 Tag) heraus', () => {
    const early = { day: '2026-09-15', source: 'photo' as const }
    // 24.09. liegt nach der Aufnahme, 04. und 14. bleiben
    expect(resolveReceiptDate(input({ dateText: '4.09.2026', modelDate: '2026-09-04', capture: early })).candidates).toEqual(['2026-09-04', '2026-09-14'])
    // bleibt nur eine Lesart, ist das Datum sicher
    const r = resolveReceiptDate(input({ dateText: '2?.11.2026', capture: { day: '2026-11-19', source: 'photo' } }))
    expect(r).toEqual({ date: '2026-11-20', source: 'printed', issue: null, candidates: [] })
  })
  it('filtert Lesarten, die mehr als 400 Tage vor der Aufnahme liegen', () => {
    // 2006 und 2016 fallen weg, 2026 bleibt
    expect(resolveReceiptDate(input({ dateText: '21.11.20?6' }))).toMatchObject({ date: '2026-11-21', issue: null })
    // 372 Tage vorher ist noch plausibel
    expect(resolveReceiptDate(input({ dateText: '21.11.202?' })).candidates).toEqual(['2025-11-21', '2026-11-21'])
  })
  it('zählt ohne Lesart des Modells auf der jüngsten Lesart bis zum Aufnahmetag', () => {
    expect(resolveReceiptDate(input({ dateText: '2?.11.2026' })).date).toBe('2026-11-28')
  })
  it('nimmt eine eigene Unsicherheit des Modells ernst', () => {
    expect(resolveReceiptDate(input({ dateText: '21.11.26', modelDate: '2026-11-21', modelStatus: 'uncertain' }))).toMatchObject({
      issue: 'uncertain',
      candidates: ['2026-11-21'],
    })
  })
  it('schätzt ohne Datum den Aufnahmetag', () => {
    expect(resolveReceiptDate(input({ modelStatus: 'missing' }))).toEqual({ date: '2026-11-28', source: 'upload', issue: 'missing', candidates: [] })
    expect(resolveReceiptDate(input({ capture: { day: '2026-09-14', source: 'photo' } })).source).toBe('photo')
  })
  it('nimmt ohne gedruckten Text das Datum des Modells (ältere Lesungen)', () => {
    expect(resolveReceiptDate(input({ modelDate: '2026-11-21' }))).toMatchObject({ date: '2026-11-21', source: 'printed', issue: null })
  })
  it('nennt ein Datum nach der Aufnahme unplausibel und zählt am Aufnahmetag', () => {
    expect(resolveReceiptDate(input({ dateText: '21.11.2062', modelDate: '2062-11-21' }))).toEqual({
      date: '2026-11-28',
      source: 'upload',
      issue: 'implausible',
      candidates: ['2062-11-21'],
    })
    // Der Tag nach der Aufnahme ist noch erlaubt (Zeitzonen, Uhr der Kasse)
    expect(resolveReceiptDate(input({ dateText: '29.11.2026' })).issue).toBeNull()
  })
})

describe('receiptDateProblem (Datum von Hand)', () => {
  const today = '2026-12-03'
  it('nimmt Daten von 2000 bis übermorgen', () => {
    for (const d of ['2000-01-01', '2026-11-12', '2026-12-03', '2026-12-05']) expect(receiptDateProblem(d, today)).toBeNull()
  })
  it('lehnt zweistellige Jahre und die Zukunft ab, mit deutschem Satz', () => {
    expect(receiptDateProblem('0026-11-12', today)).toBe('Das Datum 12.11.0026 liegt vor 2000 – bitte das Jahr vierstellig eingeben.')
    expect(receiptDateProblem('1999-12-31', today)).toContain('vor 2000')
    expect(receiptDateProblem('2026-12-06', today)).toBe('Das Datum 06.12.2026 liegt in der Zukunft.')
    expect(receiptDateProblem('2206-11-12', today)).toContain('Zukunft')
  })
})

describe('duplicateMatch', () => {
  const lines = (n: number, offset = 0): Line[] => Array.from({ length: n }, (_, i) => line(`TESTARTIKEL ${i + offset}`, 100 + i + offset))
  const base: DuplicateFacts = {
    merchant: 'Testmarkt',
    date: '2026-09-14',
    dateSure: true,
    time: '10:15',
    printedTotalCents: 1001,
    lineTotalCents: 1001,
    receiptNumber: '4711',
    tseNumber: null,
    lines: lines(4),
  }
  /** Bon ohne Nummern und ohne Uhrzeit: nur Händler, Datum, Beträge und Zeilen */
  const plain: DuplicateFacts = { ...base, receiptNumber: null, time: null }

  it('erkennt gleiche TSE-Nummern sicher', () => {
    expect(duplicateMatch({ ...base, tseNumber: '123456', receiptNumber: null, time: null }, { ...base, tseNumber: '123456', receiptNumber: null, merchant: 'Anders' })).toBe('sure')
  })
  it('erkennt gleiche Bon-Nummer und Summe sicher, auch mit anderer Schreibweise', () => {
    expect(duplicateMatch({ ...base, time: null }, { ...base, time: null, merchant: null, receiptNumber: '0047-11' })).toBe('sure')
  })
  it('erkennt eine Bon-Nummer, zu der eine Lesung weitere Ziffern mitnimmt', () => {
    const a = { ...plain, merchant: null, receiptNumber: '4711002233' }
    expect(duplicateMatch(a, { ...a, receiptNumber: '4711002233 0012 0007' })).toBe('sure')
    // kurze Nummern (Filiale, Kasse) sind kein Beleg
    expect(duplicateMatch({ ...a, dateSure: false, receiptNumber: '0042' }, { ...a, dateSure: false, receiptNumber: '0042 12' })).toBe('possible')
    expect(duplicateMatch({ ...a, receiptNumber: '65' }, { ...a, receiptNumber: '65', date: '2026-09-18', dateSure: false, lines: lines(4, 10) })).toBeNull()
  })
  it('erkennt gleichen Händler, Tag, Minute und Summe sicher', () => {
    expect(duplicateMatch({ ...base, receiptNumber: null }, { ...base, receiptNumber: null, merchant: 'TESTMARKT GmbH', time: '10:15:59' })).toBe('sure')
  })
  it('erkennt Tag, Minute, Summe und gleiche Zeilen auch ohne Händler (Kopf abgeschnitten) sicher', () => {
    expect(duplicateMatch({ ...base, receiptNumber: null }, { ...base, receiptNumber: null, merchant: null })).toBe('sure')
  })
  it('erkennt gleiche Summe und mindestens 90 % gleiche Zeilen ab 8 Zeilen sicher', () => {
    const a = { ...plain, merchant: null, dateSure: false, lines: lines(10) }
    const b = { ...a, lines: [...lines(9), line('ANDERS GELESEN', 999)] }
    expect(duplicateMatch(a, b)).toBe('sure')
    // unter 8 Zeilen reicht der Zeilenvergleich nur für „möglicherweise“
    expect(duplicateMatch({ ...a, lines: lines(7) }, { ...a, lines: lines(7) })).toBe('possible')
  })
  it('lässt einen Widerspruch jede Gemeinsamkeit schlagen', () => {
    expect(duplicateMatch(base, { ...base, date: '2026-09-15' })).toBeNull()
    expect(duplicateMatch(base, { ...base, time: '11:45' })).toBeNull()
    expect(duplicateMatch(base, { ...base, printedTotalCents: 1002, lineTotalCents: 1002 })).toBeNull()
    expect(duplicateMatch({ ...base, tseNumber: '1' }, { ...base, tseNumber: '2' })).toBeNull()
  })
  it('lässt ein unsicheres Datum und 2 min Abstand nicht als Widerspruch gelten', () => {
    expect(duplicateMatch(base, { ...base, date: '2026-09-04', dateSure: false, time: '10:17' })).toBe('sure')
  })
  it('meldet gleiche Summe beim gleichen Händler als möglicherweise doppelt', () => {
    const a = { ...plain, lines: lines(3) }
    expect(duplicateMatch(a, { ...a, date: '2026-09-15', dateSure: false, lines: lines(3, 5) })).toBe('possible')
  })
  it('schließt „möglicherweise“ bei verschiedenen Bon-Nummern aus, „sicher“ nicht', () => {
    const a = { ...base, time: null, receiptNumber: '0815' }
    expect(duplicateMatch(a, { ...a, receiptNumber: '4711', dateSure: false })).toBeNull()
    expect(duplicateMatch({ ...a, tseNumber: '123499' }, { ...a, receiptNumber: '4711', tseNumber: '123499' })).toBe('sure')
  })
  it('meldet verschiedene Bons nicht', () => {
    expect(duplicateMatch(plain, { ...plain, time: null, merchant: 'Anderer Laden', lines: lines(4, 10) })).toBeNull()
    expect(duplicateMatch({ ...base, receiptNumber: '1' }, { ...base, receiptNumber: '2', time: '10:30' })).toBeNull()
  })

  describe('Lesefehler zwischen zwei Fotos', () => {
    it('verzeiht eine verlesene Summe, wenn sie nicht zu den eigenen Zeilen passt', () => {
      // 10,01 statt 15,01: Die Zeilen des zweiten Fotos ergeben weiter 10,01.
      expect(duplicateMatch(base, { ...base, printedTotalCents: 1501 })).toBe('sure')
      expect(duplicateMatch(plain, { ...plain, printedTotalCents: 1501 })).toBe('possible')
    })
    it('verzeiht einen verlesenen Preis, wenn die gedruckten Summen gleich sind', () => {
      expect(duplicateMatch(base, { ...base, receiptNumber: null, lineTotalCents: 1006 })).toBe('sure')
    })
    it('verzeiht eine Ziffer der Uhrzeit nur als „möglicherweise“, außer die Nummer stimmt', () => {
      expect(duplicateMatch(base, { ...base, time: '10:18' })).toBe('sure')
      expect(duplicateMatch({ ...base, receiptNumber: null }, { ...base, receiptNumber: null, time: '10:18' })).toBe('possible')
      const many = { ...plain, lines: lines(12) }
      expect(duplicateMatch({ ...many, time: '10:41' }, { ...many, time: '10:47' })).toBe('possible')
      // zwei verschiedene Bon-Nummern und eine andere Uhrzeit: zweiter Einkauf
      expect(duplicateMatch(base, { ...base, time: '10:18', receiptNumber: '4712' })).toBeNull()
    })
    it('lässt einen fehlenden oder anders gelesenen Händler nicht als Widerspruch gelten', () => {
      expect(duplicateMatch(base, { ...base, merchant: 'Filiale Nord' })).toBe('sure')
      expect(duplicateMatch({ ...plain, lines: lines(10) }, { ...plain, merchant: null, lines: lines(10) })).toBe('sure')
    })
  })

  describe('Teilfoto ohne Summe', () => {
    const whole: DuplicateFacts = { ...plain, lines: lines(10), lineTotalCents: 1045, printedTotalCents: 1045 }
    const top = (n: number, extra: Partial<DuplicateFacts> = {}): DuplicateFacts => {
      const l = lines(n)
      return { ...whole, date: '2026-09-18', dateSure: false, printedTotalCents: null, lineTotalCents: l.reduce((s, x) => s + x.priceCents, 0), lines: l, ...extra }
    }
    it('meldet den oberen Teil eines Bons als möglicherweise doppelt', () => {
      expect(duplicateMatch(whole, top(6, { merchant: null }))).toBe('possible')
      expect(duplicateMatch(top(3), whole)).toBe('possible')
    })
    it('erkennt ein Teilfoto mit gleicher Bon-Nummer sicher', () => {
      expect(duplicateMatch({ ...whole, receiptNumber: '300511477' }, top(3, { receiptNumber: '300511477' }))).toBe('sure')
    })
    it('braucht genug gleiche Zeilen', () => {
      expect(duplicateMatch(whole, top(2))).toBeNull()
      expect(duplicateMatch(whole, top(5, { merchant: null }))).toBeNull()
      expect(duplicateMatch(whole, { ...top(6), lines: [...lines(4), line('ANDERS', 5), line('AUCH ANDERS', 6)] })).toBeNull()
    })
    it('meldet zwei verschiedene Teile desselben langen Bons nicht als Duplikat', () => {
      const bottom = { ...top(6), lines: lines(6, 5), lineTotalCents: 645 }
      expect(duplicateMatch(top(6), bottom)).toBeNull()
    })
  })

  describe('zweiter Einkauf mit gleichem Inhalt am selben Tag', () => {
    const bakery: DuplicateFacts = { ...base, merchant: 'Bäckerei Test', time: '07:42', receiptNumber: null, lines: [line('BROETCHEN', 90), line('BREZEL', 110)], printedTotalCents: 200, lineTotalCents: 200 }
    it('meldet morgens und abends dieselben Brötchen nicht', () => {
      expect(duplicateMatch(bakery, { ...bakery, time: '18:15' })).toBeNull()
      expect(duplicateMatch({ ...bakery, receiptNumber: '0101' }, { ...bakery, time: '18:15', receiptNumber: '0187' })).toBeNull()
    })
    it('meldet kurz danach mit anderer Bon-Nummer nichts, ohne Nummer nur „möglicherweise“', () => {
      expect(duplicateMatch({ ...bakery, receiptNumber: '0101' }, { ...bakery, time: '07:49', receiptNumber: '0102' })).toBeNull()
      expect(duplicateMatch(bakery, { ...bakery, time: '07:49' })).toBe('possible')
    })
  })
})

describe('ranksBefore', () => {
  it('stellt Bons mit Summe vor Teilfotos ohne Summe, sonst den älteren', () => {
    expect(ranksBefore({ id: 9, printedTotalCents: 500 }, { id: 2, printedTotalCents: null })).toBe(true)
    expect(ranksBefore({ id: 2, printedTotalCents: null }, { id: 9, printedTotalCents: 500 })).toBe(false)
    expect(ranksBefore({ id: 2, printedTotalCents: 500 }, { id: 9, printedTotalCents: 700 })).toBe(true)
    expect(ranksBefore({ id: 2, printedTotalCents: null }, { id: 9, printedTotalCents: null })).toBe(true)
    expect(ranksBefore({ id: 9, printedTotalCents: 500 }, { id: 2, printedTotalCents: 500 })).toBe(false)
  })
})

describe('Fremdwährung', () => {
  it('erkennt Währungscodes und Zeichen', () => {
    expect(normalizeCurrency(' eur ')).toBe('EUR')
    expect(normalizeCurrency('€')).toBe('EUR')
    expect(normalizeCurrency('Kč')).toBe('CZK')
    expect(normalizeCurrency('')).toBeNull()
    expect(normalizeCurrency('Euronen')).toBeNull()
  })
  it('zählt nur nicht umgerechnete Fremdwährung als offen', () => {
    expect(foreignCurrency('CZK', null)).toBe('CZK')
    expect(foreignCurrency('CZK', 19333)).toBeNull()
    expect(foreignCurrency('EUR', null)).toBeNull()
    expect(foreignCurrency(null, null)).toBeNull()
  })
  it('rechnet anteilig und centgenau um; die Summe ergibt genau den Euro-Betrag', () => {
    // 1.500,50 + 98,30 + 3.123,45 = 4.722,25 Kč → 193,33 €
    const euro = convertToEuro([150050, 9830, 312345], 472225, 19333)!
    expect(euro.reduce((a, b) => a + b, 0)).toBe(19333)
    expect(euro).toEqual([6143, 402, 12788])
  })
  it('rechnet Rabatte und Pfand mit demselben Kurs um', () => {
    // Artikel 100,00, Rabatt −10,00, Pfand 3,00, Leergut −3,00 = 90,00 → 3,60 €
    const euro = convertToEuro([10000, -1000, 300, -300], 9000, 360)!
    expect(euro).toEqual([400, -40, 12, -12])
    const odd = convertToEuro([333, -111, 222], 444, 100)!
    expect(odd.reduce((a, b) => a + b, 0)).toBe(100)
    expect(odd[1]).toBeLessThan(0)
  })
  it('lässt eine abweichende Summe sichtbar: Basis ist die gedruckte Summe', () => {
    // Zeilen 90,00, gedruckt 100,00, abgebucht 10,00 € → Zeilen 9,00 €
    expect(convertToEuro([5000, 4000], 10000, 1000)).toEqual([500, 400])
  })
  it('lehnt eine Summe ohne Betrag ab', () => {
    expect(convertToEuro([100, -100], 0, 500)).toBeNull()
  })
})

describe('deriveReadStatus', () => {
  it('nimmt einen unsicheren Preis immer ernst', () => {
    expect(deriveReadStatus('ok', 'uncertain')).toBe('uncertain')
    expect(deriveReadStatus('inferred', 'unreadable')).toBe('unreadable')
  })
  it('wertet ein eindeutig ergänztes Zeichen als sicher', () => {
    expect(deriveReadStatus('inferred', 'ok')).toBe('ok')
  })
  it('übernimmt sonst den Status des Textes', () => {
    expect(deriveReadStatus('uncertain', 'ok')).toBe('uncertain')
    expect(deriveReadStatus('ok', 'ok')).toBe('ok')
  })
})

describe('Nachlesen', () => {
  const ok = { priceCents: 199, readStatus: 'ok' as const, priceStatus: 'ok' as const }
  const check = (over: Partial<ReadingCheck>): ReadingCheck => ({
    sumOk: true,
    uncertainPrices: 0,
    uncertainLines: 0,
    totalExpected: true,
    ...over,
  })

  it('prüft die Summe zusammen mit den Positionen, die der Bon schon hat', () => {
    expect(checkReading({ lines: [ok, ok], previousCents: 100, totalCents: 498, totalExpected: true }).sumOk).toBe(true)
    expect(checkReading({ lines: [ok], previousCents: 0, totalCents: 200, totalExpected: true }).sumOk).toBe(false)
    expect(checkReading({ lines: [ok], previousCents: 0, totalCents: null, totalExpected: false }).sumOk).toBeNull()
  })

  it('zählt unsichere Preise und unsichere Zeilen getrennt', () => {
    const c = checkReading({
      lines: [ok, { ...ok, readStatus: 'uncertain', priceStatus: 'ok' }, { ...ok, readStatus: 'uncertain', priceStatus: 'uncertain' }],
      previousCents: 0,
      totalCents: null,
      totalExpected: true,
    })
    expect(c).toMatchObject({ uncertainPrices: 1, uncertainLines: 2 })
  })

  it('liest nach bei abweichender Summe, unsicherem Preis oder fehlender Summe', () => {
    expect(rereadReasons(check({}))).toEqual([])
    expect(rereadReasons(check({ sumOk: false }))).toEqual(['sum_mismatch'])
    expect(rereadReasons(check({ uncertainPrices: 2 }))).toEqual(['price_uncertain'])
    expect(rereadReasons(check({ sumOk: null }))).toEqual(['total_missing'])
  })

  it('liest nicht nach, wenn die Summe mitten in einem langen Bon fehlt', () => {
    expect(rereadReasons(check({ sumOk: null, totalExpected: false }))).toEqual([])
  })

  it('lässt die Lesung mit stimmiger Summe gewinnen', () => {
    expect(preferReread(check({ sumOk: false }), check({ sumOk: true, uncertainLines: 3 }))).toBe(true)
    expect(preferReread(check({ sumOk: true, uncertainPrices: 1, uncertainLines: 1 }), check({ sumOk: false }))).toBe(false)
    expect(preferReread(check({ sumOk: null }), check({ sumOk: true }))).toBe(true)
  })

  it('entscheidet sonst nach weniger unsicheren Zeilen, bei Gleichstand für die zweite Lesung', () => {
    expect(preferReread(check({ sumOk: false, uncertainLines: 1 }), check({ sumOk: false, uncertainLines: 2 }))).toBe(false)
    expect(preferReread(check({ sumOk: false, uncertainLines: 2 }), check({ sumOk: null, uncertainLines: 0 }))).toBe(true)
    expect(preferReread(check({ sumOk: true, uncertainLines: 1 }), check({ sumOk: true, uncertainLines: 1 }))).toBe(true)
  })
})

describe('Nachlesen: Regeln aus PLAN.md Abschnitt 22', () => {
  type CheckLine = CheckInput['lines'][number]
  const sure = (priceCents: number): CheckLine => ({ priceCents, readStatus: 'ok', priceStatus: 'ok' })
  const unsure = (priceCents: number, extra: Partial<CheckLine> = {}): CheckLine => ({ priceCents, readStatus: 'uncertain', priceStatus: 'uncertain', ...extra })
  const unreadable = (extra: Partial<CheckLine> = {}): CheckLine => ({ priceCents: 0, readStatus: 'unreadable', priceStatus: 'unreadable', ...extra })
  /** Die gedruckte Summe passt zu den Zeilen, wenn nichts anderes angegeben ist. */
  const check = (lines: CheckLine[], extra: Partial<CheckInput> = {}) =>
    checkReading({
      lines,
      previousCents: 0,
      totalCents: lines.reduce((s, l) => s + l.priceCents, 0) + (extra.previousCents ?? 0),
      totalExpected: true,
      ...extra,
    })
  const reasons = (lines: CheckLine[], extra: Partial<CheckInput> = {}) => rereadReasons(check(lines, extra))

  it('Regel 1 ist verworfen: Ein unsicherer Preis löst aus, auch wenn die Summe stimmt', () => {
    const c = check([sure(199), unsure(249), sure(99)])
    expect(c).toMatchObject({ sumOk: true, uncertainPrices: 1, uncertainLines: 1, waitsForNeighbor: false })
    expect(rereadReasons(c)).toEqual(['price_uncertain'])
    expect(reasons([sure(199), unreadable()])).toEqual(['price_uncertain'])
    expect(reasons([sure(199), unsure(249)], { previousCents: 500 })).toEqual(['price_uncertain'])
    // nur der Text unsicher: kein unsicherer Preis
    expect(reasons([{ ...sure(199), readStatus: 'uncertain' }, sure(249)])).toEqual([])
  })

  describe('Regel 2: Randzeile, die erst das Nachbarfoto ganz zeigt', () => {
    const open = { totalCents: null, totalExpected: false }

    it('wartet, wenn nur in der Randzeile ein Preis unsicher oder unlesbar ist', () => {
      const c = check([sure(199), unsure(249, { openEdge: true })], open)
      expect(c).toMatchObject({ sumOk: null, uncertainPrices: 1, uncertainLines: 1, waitsForNeighbor: true })
      expect(rereadReasons(c)).toEqual([])
      expect(reasons([unsure(-30, { openEdge: true }), sure(249)], open)).toEqual([])
      expect(reasons([sure(199), unreadable({ openEdge: true })], open)).toEqual([])
    })

    it('ein weiterer unsicherer Preis löst aus, auch in der Randzeile gegenüber', () => {
      expect(reasons([sure(199), unsure(99), unsure(249, { openEdge: true })], open)).toEqual(['price_uncertain'])
      expect(reasons([unsure(199, { openEdge: true }), sure(99), unsure(249, { openEdge: true })], open)).toEqual(['price_uncertain'])
    })

    it('ohne offenen Rand zählt der Preis wie jeder andere (Nachbarfoto hängt schon oder kann nicht mehr kommen)', () => {
      expect(reasons([sure(199), unsure(249, { openEdge: false })], open)).toEqual(['price_uncertain'])
      expect(reasons([sure(199), unsure(249)], open)).toEqual(['price_uncertain'])
    })

    it('eine abweichende oder am Ende des Uploads fehlende Summe löst trotzdem aus', () => {
      expect(reasons([unsure(199, { openEdge: true }), sure(249)], { totalCents: 500 })).toEqual(['sum_mismatch'])
      expect(reasons([sure(199), unsure(249, { openEdge: true })], { totalCents: null })).toEqual(['total_missing'])
    })
  })
})

describe('Nachlesen nachholen (PLAN.md Abschnitt 22)', () => {
  const l = (rawText: string, priceCents: number) => ({ rawText, priceCents })
  const first = [l('BROT', 229), l('MILCH', 115), l('KAESE GOUDA', 249)]

  it('findet die Randzeile in der zweiten Lesung über den Text, sonst über die Stelle neben einer zugeordneten Zeile', () => {
    expect(catchUpCounterpart(first, [l('BROT', 229), l('MILCH', 115), l('KAESE GOUDA', 299)], 2)).toBe(2)
    // eine Zeile mehr davor: Die Zuordnung folgt dem Text
    expect(catchUpCounterpart(first, [l('EIER', 199), l('BROT', 229), l('MILCH', 115), l('KAESE GOUDA', 299)], 2)).toBe(3)
    // angeschnittener Text, der nicht passt: Es zählt die Stelle (letzte Zeile, der Nachbar ist zugeordnet)
    expect(catchUpCounterpart([...first.slice(0, 2), l('KA?', 249)], [l('BROT', 229), l('MILCH', 115), l('KAESE GOUDA', 299)], 2)).toBe(2)
    expect(catchUpCounterpart([l('?ROT', 229), ...first.slice(1)], [l('VOLLKORNBROT', 229), l('MILCH', 115), l('KAESE GOUDA', 249)], 0)).toBe(0)
    // Die zweite Lesung lässt die Zeile weg oder hat dort etwas ganz anderes: nicht gefunden
    expect(catchUpCounterpart([...first.slice(0, 2), l('KA?', 249)], [l('BROT', 229), l('MILCH', 115)], 2)).toBeNull()
    expect(catchUpCounterpart([l('KA?', 249)], [l('KAESE GOUDA', 249)], 0)).toBeNull()
  })

  it('wählt den Preis wie preferReread: erst die Summe, dann der sicherer gelesene, bei Gleichstand der zweite', () => {
    const sum = (visibleCents: number, printedCents: number | null) => ({ visibleCents, printedCents })
    const ok = (cents: number) => ({ cents, priceStatus: 'ok' as const })
    const unsure = (cents: number) => ({ cents, priceStatus: 'uncertain' as const })
    const unreadable = () => ({ cents: 0, priceStatus: 'unreadable' as const })
    expect(catchUpPrefersSecond(unsure(259), ok(249), sum(1000, 990))).toBe(true)
    // Die Summe stimmt nur mit dem ersten Preis: Er bleibt, auch wenn der zweite als sicher gilt.
    expect(catchUpPrefersSecond(unsure(259), ok(249), sum(1000, 1000))).toBe(false)
    // ohne Summe oder wenn keiner passt: der sicherer gelesene
    expect(catchUpPrefersSecond(unsure(259), ok(249), sum(1000, null))).toBe(true)
    expect(catchUpPrefersSecond(unsure(259), unreadable(), sum(1000, null))).toBe(false)
    expect(catchUpPrefersSecond(unreadable(), unsure(249), sum(1000, 2000))).toBe(true)
    expect(catchUpPrefersSecond(unsure(259), unsure(249), sum(1000, null))).toBe(true)
  })
})

describe('compareReadings', () => {
  const l = (rawText: string, priceCents: number) => ({ rawText, priceCents })

  it('meldet nichts bei gleichen Lesungen', () => {
    const lines = [l('TESTAPFEL', 199), l('TESTBROT', 249)]
    expect(compareReadings({ lines, totalCents: 448 }, { lines, totalCents: 448 })).toEqual([])
  })

  it('findet abweichende Preise trotz kleiner Lesefehler im Text', () => {
    const diff = compareReadings(
      { lines: [l('TESTAPFEL', 199), l('TESTKAESE', 329)], totalCents: 528 },
      { lines: [l('TESTAPFEL', 199), l('TESTKASE', 299)], totalCents: 528 },
    )
    expect(diff).toEqual([{ kind: 'price', lineNo: 1, rawText: 'TESTKAESE', cents: 329, otherCents: 299 }])
  })

  it('findet Zeilen, die nur in einer Lesung stehen, und eine andere Summe', () => {
    const diff = compareReadings(
      { lines: [l('TESTAPFEL', 199), l('PFAND', 25), l('TESTBROT', 249)], totalCents: 473 },
      { lines: [l('TESTAPFEL', 199), l('TESTBROT', 249), l('TRAGETASCHE', 20)], totalCents: 468 },
    )
    expect(diff).toEqual([
      { kind: 'extra', lineNo: 1, rawText: 'PFAND', cents: 25, otherCents: null },
      { kind: 'missing', lineNo: null, rawText: 'TRAGETASCHE', cents: null, otherCents: 20 },
      { kind: 'total', lineNo: null, rawText: null, cents: 473, otherCents: 468 },
    ])
  })
})
