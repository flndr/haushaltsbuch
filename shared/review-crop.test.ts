import { describe, expect, it } from 'bun:test'
import { CROP_VISIBLE, cropView, footCenter, headCenter, lineCenter, linesCenter, MARK_MIN_VISIBLE, markView, type CropPhoto } from './review-crop.ts'

const photo = (lineCount: number, hasHeader = true, hasTotal = true): CropPhoto => ({ lineCount, hasHeader, hasTotal })

describe('Ausschnitt vom Foto', () => {
  it('schätzt die Zeile nach ihrer Nummer, mit Platz für Kopf und Fuß', () => {
    const p = photo(10)
    // 6 Zeilenhöhen Kopf + 10 Zeilen + 8 Fuß = 24; Zeile 0 liegt bei 6,5 / 24 der Bonhöhe
    expect(lineCenter(p, 0)).toBeCloseTo(0.04 + 0.92 * (6.5 / 24), 6)
    expect(lineCenter(p, 9)).toBeCloseTo(0.04 + 0.92 * (15.5 / 24), 6)
    // ohne Kopf beginnt der Bon oben am Foto, ohne Summe reicht er bis unten
    expect(lineCenter(photo(10, false, false), 0)).toBeCloseTo(0.04 + 0.92 * 0.05, 6)
    expect(lineCenter(photo(10, false, false), 9)).toBeCloseTo(0.04 + 0.92 * 0.95, 6)
  })

  it('kennt keine Zeile außerhalb der Lesung', () => {
    expect(lineCenter(photo(4), 4)).toBeNull()
    expect(lineCenter(photo(4), -1)).toBeNull()
    expect(linesCenter(photo(4), [7, 9])).toBeNull()
  })

  it('nimmt für mehrere Zeilen die Mitte ihrer Spanne', () => {
    const p = photo(20)
    expect(linesCenter(p, [18, 19, 17])).toBeCloseTo((lineCenter(p, 17)! + lineCenter(p, 19)!) / 2, 6)
  })

  it('setzt Kopf oben und Fuß unter die Artikel', () => {
    const p = photo(12)
    expect(headCenter(p)).toBeLessThan(lineCenter(p, 0)!)
    expect(footCenter(p)).toBeGreaterThan(lineCenter(p, 11)!)
    expect(headCenter(photo(12, false))).toBeCloseTo(0.04, 6)
    expect(footCenter(photo(12, true, false))).toBeCloseTo(0.96, 6)
  })

  it('vergrößert so, dass gut ein Drittel der Höhe zu sehen ist, und bleibt im Bild', () => {
    const v = cropView(0.5, 4 / 3, 9 / 16)
    expect(v.zoom).toBeCloseTo(9 / 16 / ((4 / 3) * CROP_VISIBLE), 6)
    expect(v.center).toBe(0.5)
    expect(cropView(0.02, 4 / 3, 9 / 16).center).toBeCloseTo(CROP_VISIBLE / 2, 6)
    expect(cropView(0.99, 4 / 3, 9 / 16).center).toBeCloseTo(1 - CROP_VISIBLE / 2, 6)
    // sehr langes Foto: nie schmaler als der Rahmen, dafür etwas weniger Höhe
    const long = cropView(0.5, 2, 9 / 16)
    expect(long.zoom).toBe(1)
    expect(cropView(0.01, 2, 9 / 16).center).toBeCloseTo(9 / 16 / 2 / 2, 6)
  })

  it('trifft die erste und letzte Artikelzeile echter Fotos (von Auge gemessen)', () => {
    // [Zeilen, Kopf, Summe, erste Artikelzeile, letzte Artikelzeile] als Anteil der Fotohöhe, Fotos 3:4
    const measured: Array<[number, boolean, boolean, number, number]> = [
      [9, true, true, 0.43, 0.64],
      [35, true, true, 0.28, 0.95],
      [50, true, true, 0.13, 0.84],
      [37, true, false, 0.2, 0.99],
      [43, false, true, 0.01, 0.82],
      [35, true, false, 0.2, 0.99],
      [19, true, true, 0.25, 0.63],
    ]
    for (const [n, head, total, first, last] of measured) {
      const p = photo(n, head, total)
      for (const [line, actual] of [
        [0, first],
        [n - 1, last],
      ] as const) {
        const { zoom, center } = cropView(lineCenter(p, line)!, 4 / 3, 0.6)
        const half = 0.6 / (4 / 3) / zoom / 2
        expect(actual).toBeGreaterThanOrEqual(center - half)
        expect(actual).toBeLessThanOrEqual(center + half)
      }
    }
  })
})

describe('Ausschnitt um eine Zeile mit bekannter Lage', () => {
  const mark = { x1: 0.3, y1: 0.5, x2: 0.6, y2: 0.52, height: 0.015, left: 0.28, right: 0.66 }

  it('zeigt die Zeile in der Mitte, enger als geschätzt, und in der Breite den ganzen Bon', () => {
    const v = markView(mark, 4 / 3, 0.6)
    expect(v.center).toBeCloseTo(0.51, 6)
    expect(v.centerX).toBeCloseTo(0.47, 6)
    expect(v.zoom).toBeGreaterThan(cropView(0.51, 4 / 3, 0.6).zoom)
    // sichtbare Breite = 1 / zoom: Text und Preis samt Rand passen hinein
    expect(1 / v.zoom).toBeGreaterThanOrEqual(0.38)
    expect(v.centerX - 1 / v.zoom / 2).toBeLessThanOrEqual(mark.left)
    expect(v.centerX + 1 / v.zoom / 2).toBeGreaterThanOrEqual(mark.right)
  })

  it('bleibt am Bildrand im Bild', () => {
    const top = markView({ ...mark, y1: 0.01, y2: 0.01, left: 0, right: 0.5 }, 4 / 3, 0.6)
    expect(top.center).toBeCloseTo(0.6 / ((4 / 3) * top.zoom) / 2, 6)
    expect(top.centerX).toBeCloseTo(1 / top.zoom / 2, 6)
    const bottom = markView({ ...mark, y1: 0.99, y2: 0.99, left: 0.5, right: 1 }, 4 / 3, 0.6)
    expect(bottom.center + 0.6 / ((4 / 3) * bottom.zoom) / 2).toBeCloseTo(1, 6)
    expect(bottom.centerX + 1 / bottom.zoom / 2).toBeCloseTo(1, 6)
  })

  it('vergrößert nie so weit, dass der Bon seitlich abgeschnitten wird, und zeigt nie einen leeren Rand', () => {
    expect(markView({ ...mark, left: 0, right: 1 }, 4 / 3, 0.6)).toMatchObject({ zoom: 1, centerX: 0.5 })
    // schmaler Bon mit kleiner Schrift: höchstens bis MARK_MIN_VISIBLE der Höhe
    const narrow = markView({ ...mark, height: 0.005, left: 0.45, right: 0.5 }, 4 / 3, 0.6)
    expect(0.6 / ((4 / 3) * narrow.zoom)).toBeCloseTo(MARK_MIN_VISIBLE, 6)
  })
})
