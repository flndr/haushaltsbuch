import { describe, expect, it } from 'bun:test'
import { checkPositions, lineMark, markPolygon, type LinePosition } from './line-positions.ts'

/** `n` Zeilen untereinander ab y = 200, Abstand 20, Neigung `slope` (Rastereinheiten). */
const rows = (n: number, slope = 0, step = 20): number[][] =>
  Array.from({ length: n }, (_, i) => [i, 300, 200 + i * step, 700, Math.round(200 + i * step + slope * 400)])

const positionsOf = (entries: number[][]) => entries.map((e) => e.slice(1) as LinePosition)

describe('Lage der Zeilen prüfen', () => {
  it('übernimmt plausible Angaben, gerade und schräg', () => {
    expect(checkPositions(rows(5), 5)).toEqual(positionsOf(rows(5)))
    expect(checkPositions(rows(5, 0.1), 5)).toEqual(positionsOf(rows(5, 0.1)))
    expect(checkPositions(rows(5, -0.1), 5)).toEqual(positionsOf(rows(5, -0.1)))
  })

  it('lässt die Neigung auf einem gewölbten Bon langsam wechseln', () => {
    const curved = Array.from({ length: 12 }, (_, i) => [i, 300, 200 + i * 15, 650, 216 + i * 13])
    expect(checkPositions(curved, 12)).toEqual(positionsOf(curved))
  })

  it('fehlende Zeilen haben keine Lage, die anderen behalten ihre', () => {
    const entries = rows(5).filter((e) => e[0] !== 2)
    const checked = checkPositions(entries, 5)!
    expect(checked[2]).toBeNull()
    expect(checked[3]).toEqual([300, 260, 700, 260])
    // weniger Einträge als Zeilen: der Rest bleibt ohne Lage
    expect(checkPositions(rows(3), 5)!.slice(3)).toEqual([null, null])
  })

  it('verwirft alles, wenn die Nummern nicht passen', () => {
    expect(checkPositions([], 3)).toBeNull()
    // doppelt, rückwärts, außerhalb der Lesung, falsche Länge
    expect(checkPositions([rows(3)[0]!, rows(3)[0]!], 3)).toBeNull()
    expect(checkPositions([...rows(3)].reverse(), 3)).toBeNull()
    expect(checkPositions(rows(4), 3)).toBeNull()
    expect(checkPositions([[-1, 300, 200, 700, 200]], 3)).toBeNull()
    expect(checkPositions([[0, 300, 200, 700]], 3)).toBeNull()
  })

  it('verwirft alles, wenn die Zeilen nicht von oben nach unten stehen', () => {
    const swapped = rows(5)
    swapped[2] = [2, 300, 200, 700, 200]
    expect(checkPositions(swapped, 5)).toBeNull()
    // gleiche Höhe ist auch keine Reihenfolge
    expect(checkPositions([[0, 300, 200, 700, 200], [1, 300, 200, 700, 200]], 2)).toBeNull()
  })

  it('vergleicht schräge Zeilen an derselben Stelle: kurze und eingerückte bringen nichts durcheinander', () => {
    // Neigung 0,2, Abstand 15: Zeile 1 endet schon am Text (Preis steht woanders), Zeile 2 ist eingerückt
    const entries = [
      [0, 300, 200, 700, 280],
      [1, 300, 215, 400, 235],
      [2, 360, 242, 700, 310],
      [3, 300, 245, 700, 325],
    ]
    expect(checkPositions(entries, 4)).toEqual(positionsOf(entries))
  })

  it('eine einzelne unplausible Zeile verliert nur ihre eigene Lage', () => {
    const bad: Array<[string, number[]]> = [
      ['rückwärts', [2, 700, 240, 300, 240]],
      ['zu kurz', [2, 300, 240, 310, 240]],
      ['außerhalb', [2, 300, 240, 1200, 240]],
      ['zu steil', [2, 300, 100, 500, 380]],
      ['schräger als die Nachbarn', [2, 300, 240, 700, 290]],
    ]
    for (const [why, entry] of bad) {
      const entries = rows(6)
      entries[2] = entry
      const checked = checkPositions(entries, 6)
      expect([why, checked?.map((p) => p !== null)]).toEqual([why, [true, true, false, true, true, true]])
    }
  })

  it('zwei Zeilen fast auf derselben Höhe verlieren beide ihre Lage', () => {
    const entries = rows(6)
    entries[3] = [3, 300, 244, 700, 244]
    expect(checkPositions(entries, 6)!.map((p) => p !== null)).toEqual([true, true, false, false, true, true])
  })

  it('bleibt keine Zeile übrig, gibt es keine Lage', () => {
    expect(checkPositions([[0, 700, 200, 300, 200]], 1)).toBeNull()
  })
})

describe('Balken', () => {
  it('liegt auf der Zeile, so hoch wie ihr Abstand zu den Nachbarn erlaubt', () => {
    const positions = checkPositions(rows(5, 0.1), 5)!
    const mark = lineMark(positions, 2)!
    expect(mark.x1).toBeCloseTo(300 / 999, 6)
    expect(mark.y1).toBeCloseTo(240 / 999, 6)
    expect(mark.y2).toBeCloseTo(280 / 999, 6)
    expect(mark.height).toBeCloseTo((20 * 0.85) / 999, 6)
    expect([mark.left, mark.right]).toEqual([300 / 999, 700 / 999])
  })

  it('nimmt den engeren Nachbarn: eine Mengenzeile dazwischen macht den Balken nicht höher', () => {
    const entries = [
      [0, 300, 200, 700, 200],
      [1, 300, 240, 700, 240],
      [2, 300, 260, 700, 260],
      [3, 300, 280, 700, 280],
      [4, 300, 300, 700, 300],
    ]
    const positions = checkPositions(entries, 5)!
    expect(lineMark(positions, 0)!.height).toBeCloseTo((20 * 0.85) / 999, 6)
    expect(lineMark(positions, 1)!.height).toBeCloseTo((20 * 0.85) / 999, 6)
  })

  it('bleibt in Grenzen und geht auch mit einer einzigen Zeile', () => {
    expect(lineMark(checkPositions(rows(3, 0, 100), 3)!, 1)!.height).toBeCloseTo(26 / 999, 6)
    expect(lineMark(checkPositions(rows(3, 0, 5), 3)!, 1)!.height).toBeCloseTo(8 / 999, 6)
    expect(lineMark(checkPositions(rows(1), 1)!, 0)!.height).toBeCloseTo(16 / 999, 6)
  })

  it('zeigt links und rechts den ganzen Bon, auch wenn die Zeile schon am Text endet', () => {
    const entries = rows(4)
    entries[1] = [1, 320, 220, 420, 220]
    const mark = lineMark(checkPositions(entries, 4)!, 1)!
    expect([mark.x2, mark.left, mark.right]).toEqual([420 / 999, 300 / 999, 700 / 999])
  })

  it('ohne Lage kein Balken', () => {
    expect(lineMark([null, [300, 200, 700, 200]], 0)).toBeNull()
    expect(lineMark([[300, 200, 700, 200]], 5)).toBeNull()
  })

  it('läuft schräg mit, auch im Überstand', () => {
    const mark = { x1: 0.2, y1: 0.5, x2: 0.8, y2: 0.56, height: 0.02, left: 0.2, right: 0.8 }
    const points = markPolygon(mark).split(' ').map((p) => p.split(',').map(Number))
    expect(points).toHaveLength(4)
    const [tl, tr, br, bl] = points as [number[], number[], number[], number[]]
    expect(tl[0]).toBeCloseTo(0.188, 4)
    expect(tr[0]).toBeCloseTo(0.812, 4)
    // Neigung 0,1: 0,012 links davon liegt der Balken 0,0012 höher
    expect(tl[1]).toBeCloseTo(0.5 - 0.0012 - 0.01, 4)
    expect(bl[1]! - tl[1]!).toBeCloseTo(0.02, 4)
    expect(br[1]).toBeCloseTo(0.56 + 0.0012 + 0.01, 4)
    // nie über den Rand des Fotos hinaus
    expect(markPolygon({ ...mark, x1: 0.001, x2: 0.999 })).toStartWith('0.00000,')
  })
})
