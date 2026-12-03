import { describe, expect, it } from 'bun:test'
import sharp from 'sharp'
import { exifBlock, parseExif, photoInfo, TAKEN_AT_PATTERN } from './exif.ts'

const takenAt = (exif: Uint8Array | null | undefined) => parseExif(exif).takenAt

type Exif = Parameters<ReturnType<typeof sharp>['withExif']>[0]

/** Kleines Bild mit EXIF, so wie ein Handyfoto aus der Mediathek es mitbringt (sharp schreibt es). */
async function photo(format: 'jpeg' | 'png' | 'webp', exif?: Exif, opts: { width?: number; height?: number; orientation?: number } = {}): Promise<Uint8Array> {
  let img = sharp({ create: { width: opts.width ?? 40, height: opts.height ?? 30, channels: 3, background: '#ffffff' } })
  if (exif) img = img.withExif(exif)
  if (opts.orientation) img = img.withMetadata({ orientation: opts.orientation })
  return new Uint8Array(await img.toFormat(format).toBuffer())
}

describe('Aufnahmedatum aus EXIF', () => {
  it('liest DateTimeOriginal mit Zeitzone', async () => {
    const file = await photo('jpeg', {
      IFD0: { Make: 'Testkamera', DateTime: '2026:11:20 09:00:00' },
      IFD2: { DateTimeOriginal: '2026:09:14 15:00:00', OffsetTimeOriginal: '+01:00' },
    })
    expect(photoInfo(file).takenAt).toBe('2026-09-14T15:00:00+01:00')
    expect(photoInfo(file).takenAt).toMatch(TAKEN_AT_PATTERN)
  })

  it('nimmt ohne DateTimeOriginal das Datum aus IFD0', async () => {
    expect(photoInfo(await photo('jpeg', { IFD0: { DateTime: '2026:11:20 09:00:00' } })).takenAt).toBe('2026-11-20T09:00:00')
  })

  it('liefert null ohne EXIF, bei leeren Datumsfeldern und bei kaputten Daten', async () => {
    expect(photoInfo(await photo('jpeg')).takenAt).toBeNull()
    expect(photoInfo(await photo('jpeg', { IFD2: { DateTimeOriginal: '0000:00:00 00:00:00' } })).takenAt).toBeNull()
    expect(photoInfo(new TextEncoder().encode('kein Bild'))).toEqual({ format: null, takenAt: null, orientation: 1, width: null, height: null })
    expect(takenAt(new Uint8Array([0x45, 0x78, 0x69, 0x66, 0, 0, 0x49, 0x49, 0x2a, 0, 0xff, 0xff, 0xff, 0xff]))).toBeNull()
    expect(takenAt(null)).toBeNull()
  })

  it('findet denselben Block wie sharp und liest daraus dasselbe', async () => {
    const exif: Exif = { IFD0: { DateTime: '2026:11:20 09:00:00' }, IFD2: { DateTimeOriginal: '2026:09:14 15:00:00', OffsetTimeOriginal: '-05:00' } }
    for (const format of ['jpeg', 'png', 'webp'] as const) {
      const file = await photo(format, exif)
      const fromSharp = (await sharp(file).metadata()).exif
      const own = exifBlock(file)
      expect(own.format).toBe(format)
      expect(own.exif).not.toBeNull()
      expect(takenAt(own.exif)).toBe('2026-09-14T15:00:00-05:00')
      expect(takenAt(fromSharp)).toBe('2026-09-14T15:00:00-05:00')
    }
  })

  it('übersteht abgeschnittene Dateien', async () => {
    const file = await photo('jpeg', { IFD2: { DateTimeOriginal: '2026:09:14 15:00:00' } })
    for (let n = 0; n < Math.min(file.length, 400); n += 7) expect(() => photoInfo(file.subarray(0, n))).not.toThrow()
  })
})

describe('Ausrichtung und Maße', () => {
  it('liest die gespeicherten Maße aus JPEG, PNG und WebP', async () => {
    for (const format of ['jpeg', 'png'] as const) {
      expect(exifBlock(await photo(format, undefined, { width: 123, height: 45 }))).toMatchObject({ width: 123, height: 45 })
    }
    // WebP: Maße nur aus dem erweiterten Kopf (VP8X), den es mit EXIF immer gibt
    expect(exifBlock(await photo('webp', { IFD0: { Make: 'x' } }, { width: 123, height: 45 }))).toMatchObject({ width: 123, height: 45 })
  })

  it('tauscht Breite und Höhe bei hochkant gespeicherten Handyfotos (Ausrichtung 6 und 8)', async () => {
    const landscape = { width: 64, height: 48 }
    expect(photoInfo(await photo('jpeg', undefined, { ...landscape, orientation: 6 }))).toMatchObject({ orientation: 6, width: 48, height: 64 })
    expect(photoInfo(await photo('jpeg', undefined, { ...landscape, orientation: 8 }))).toMatchObject({ orientation: 8, width: 48, height: 64 })
    expect(photoInfo(await photo('jpeg', undefined, { ...landscape, orientation: 3 }))).toMatchObject({ orientation: 3, width: 64, height: 48 })
    expect(photoInfo(await photo('jpeg', undefined, landscape))).toMatchObject({ orientation: 1, width: 64, height: 48 })
  })

  it('nimmt Ausrichtung 1 bei Unsinn', () => {
    // TIFF-Kopf (II), IFD0 mit einem Eintrag 0x0112 = 9
    const tiff = new Uint8Array([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, 9, 0, 0, 0, 0, 0, 0, 0])
    expect(parseExif(tiff).orientation).toBe(1)
    tiff[18] = 6
    expect(parseExif(tiff).orientation).toBe(6)
  })
})
