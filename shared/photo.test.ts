import { describe, expect, it } from 'bun:test'
import sharp from 'sharp'
import { fitInside, fitOriginal, ORIGINAL_MAX_LONG, ORIGINAL_MAX_SHORT, PHOTO_MAX_HEIGHT, PHOTO_MAX_WIDTH, withinOriginalLimits } from './photo.ts'

const SIZES = [
  [3024, 4032],
  [4032, 3024],
  [3024, 3024],
  [3500, 3500],
  [4284, 5712],
  [5712, 4284],
  [6048, 8064],
  [8064, 6048],
  [2001, 3000],
  [2003, 4001],
  [2999, 4001],
  [3000, 6001],
  [4001, 7999],
  [6000, 2001],
  [2400, 4800],
  [1000, 9000],
  [9000, 1000],
  [2047, 17],
  [13, 4097],
] as const

/** Maße, auf die sharp ein Bild dieser Größe bringt (nur der Kopf zählt, der Inhalt ist weiß). */
async function sharpSize(w: number, h: number, maxWidth: number, maxHeight: number) {
  const out = await sharp({ create: { width: w, height: h, channels: 3, background: '#fff' } })
    .resize({ width: maxWidth, height: maxHeight, fit: 'inside', withoutEnlargement: true })
    .jpeg()
    .toBuffer({ resolveWithObject: true })
  return { width: out.info.width, height: out.info.height }
}

describe('fitInside (Modellfassung)', () => {
  it('rechnet Handyfotos wie bisher der Server', () => {
    expect(fitInside(3024, 4032)).toEqual({ width: 2000, height: 2667 }) // iPhone hochkant
    expect(fitInside(4032, 3024)).toEqual({ width: 2000, height: 1500 }) // quer
    expect(fitInside(4284, 5712)).toEqual({ width: 2000, height: 2667 }) // 24 MP
    expect(fitInside(1000, 9000)).toEqual({ width: 444, height: 4000 }) // langer Bon im Panorama
    expect(fitInside(1512, 2016)).toEqual({ width: 1512, height: 2016 }) // klein genug: nie vergrößern
    expect(fitInside(PHOTO_MAX_WIDTH, PHOTO_MAX_HEIGHT)).toEqual({ width: PHOTO_MAX_WIDTH, height: PHOTO_MAX_HEIGHT })
  })

  it('kommt auf genau dieselben Maße wie sharp', async () => {
    for (const [w, h] of SIZES) {
      expect([w, h, fitInside(w, h)]).toEqual([w, h, await sharpSize(w, h, PHOTO_MAX_WIDTH, PHOTO_MAX_HEIGHT)])
    }
  })
})

describe('fitOriginal (Original, höchstens 12 MP)', () => {
  it('lässt 12-MP-Fotos, wie sie sind, und verkleinert größere auf 3024 × 4032', () => {
    expect(fitOriginal(3024, 4032)).toEqual({ width: 3024, height: 4032 }) // iPhone hochkant: bleibt
    expect(fitOriginal(4032, 3024)).toEqual({ width: 4032, height: 3024 }) // quer: bleibt
    expect(fitOriginal(3024, 3024)).toEqual({ width: 3024, height: 3024 }) // quadratisch: bleibt
    expect(fitOriginal(4284, 5712)).toEqual({ width: 3024, height: 4032 }) // 24 MP
    expect(fitOriginal(6048, 8064)).toEqual({ width: 3024, height: 4032 }) // 48 MP
    expect(fitOriginal(8064, 6048)).toEqual({ width: 4032, height: 3024 }) // 48 MP quer
    expect(fitOriginal(3500, 3500)).toEqual({ width: 3024, height: 3024 }) // über 12 MP, quadratisch
    expect(fitOriginal(1000, 9000)).toEqual({ width: 448, height: 4032 }) // langer Bon im Panorama
    expect(fitOriginal(1512, 2016)).toEqual({ width: 1512, height: 2016 }) // nie vergrößern
  })

  it('kommt auf genau dieselben Maße wie sharp in der Richtung des Fotos', async () => {
    for (const [w, h] of SIZES) {
      const [maxWidth, maxHeight] = w > h ? [ORIGINAL_MAX_LONG, ORIGINAL_MAX_SHORT] : [ORIGINAL_MAX_SHORT, ORIGINAL_MAX_LONG]
      expect([w, h, fitOriginal(w, h)]).toEqual([w, h, await sharpSize(w, h, maxWidth, maxHeight)])
    }
  })

  it('passt danach immer in die Grenzen, die der Server prüft', () => {
    for (const [w, h] of SIZES) {
      const fit = fitOriginal(w, h)
      expect(withinOriginalLimits(fit.width, fit.height)).toBe(true)
      expect(withinOriginalLimits(w, h)).toBe(fit.width === w && fit.height === h)
    }
  })
})
