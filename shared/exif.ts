// Aufnahmedatum und Ausrichtung aus dem EXIF-Block eines Fotos, ohne Abhängigkeit (PLAN.md Abschnitt 4).
// Läuft im Browser auf der Originaldatei (web/src/photo-prep.ts), bevor das Foto neu kodiert wird –
// danach ist EXIF weg. Der Server prüft nur das Format eines mitgeschickten `takenAt`.

interface Tag {
  type: number
  count: number
  /** Versatz des Werts ab Beginn des TIFF-Kopfs (bei bis zu 4 Bytes: im Eintrag selbst) */
  valueOff: number
}

export interface ExifInfo {
  /** „YYYY-MM-DDTHH:MM:SS“ (Ortszeit der Kamera, mit „+01:00“, wenn OffsetTimeOriginal da ist) oder null */
  takenAt: string | null
  /** EXIF-Ausrichtung 1–8; 1, wenn nichts oder Unsinn drinsteht */
  orientation: number
}

/**
 * Liest einen EXIF-Block, wie ihn `exifBlock` aus der Datei schneidet oder sharp in `metadata().exif`
 * liefert (mit oder ohne „Exif\0\0“ davor): Aufnahmezeit aus DateTimeOriginal, sonst
 * DateTimeDigitized, sonst DateTime, dazu die Ausrichtung. Kaputte Daten ergeben
 * `{ takenAt: null, orientation: 1 }`.
 */
export function parseExif(exif: Uint8Array | undefined | null): ExifInfo {
  const none: ExifInfo = { takenAt: null, orientation: 1 }
  if (!exif || exif.length < 14) return none
  const base = exif[0] === 0x45 && exif[1] === 0x78 && exif[2] === 0x69 && exif[3] === 0x66 ? 6 : 0
  const view = new DataView(exif.buffer, exif.byteOffset, exif.byteLength)
  const order = view.getUint16(base)
  if (order !== 0x4949 && order !== 0x4d4d) return none
  const le = order === 0x4949
  const inRange = (off: number, n: number) => off >= 0 && base + off + n <= exif.length
  const u16 = (off: number) => view.getUint16(base + off, le)
  const u32 = (off: number) => view.getUint32(base + off, le)

  function readIfd(off: number): Map<number, Tag> {
    const tags = new Map<number, Tag>()
    if (!inRange(off, 2)) return tags
    const n = u16(off)
    for (let i = 0; i < n && i < 500; i++) {
      const entry = off + 2 + i * 12
      if (!inRange(entry, 12)) break
      const count = u32(entry + 4)
      tags.set(u16(entry), { type: u16(entry + 2), count, valueOff: count > 4 ? u32(entry + 8) : entry + 8 })
    }
    return tags
  }

  function ascii(tag: Tag | undefined): string | null {
    if (!tag || tag.type !== 2 || tag.count > 64 || !inRange(tag.valueOff, tag.count)) return null
    const text = new TextDecoder().decode(exif!.subarray(base + tag.valueOff, base + tag.valueOff + tag.count))
    return text.replace(/\0[\s\S]*$/, '').trim() || null
  }

  if (!inRange(4, 4)) return none
  const ifd0 = readIfd(u32(4))
  const pointer = ifd0.get(0x8769)
  const exifIfd = pointer && inRange(pointer.valueOff, 4) ? readIfd(u32(pointer.valueOff)) : new Map<number, Tag>()

  // Ausrichtung: SHORT (Typ 3), steht im Eintrag selbst
  const o = ifd0.get(0x0112)
  const value = o && o.type === 3 && o.count === 1 && inRange(o.valueOff, 2) ? u16(o.valueOff) : 1
  const orientation = value >= 1 && value <= 8 ? value : 1

  const raw = ascii(exifIfd.get(0x9003)) ?? ascii(exifIfd.get(0x9004)) ?? ascii(ifd0.get(0x0132))
  const m = raw ? /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(raw) : null
  if (!m || Number(m[1]) < 2000 || m[2] === '00' || m[3] === '00') return { takenAt: null, orientation }
  const offset = ascii(exifIfd.get(0x9011))
  const zone = offset && /^[+-]\d{2}:\d{2}$/.test(offset) ? offset : ''
  return { takenAt: `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${zone}`, orientation }
}

/** Format eines mitgeschickten `takenAt` – genau das, was `parseExif` liefert. */
export const TAKEN_AT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}([+-]\d{2}:\d{2})?$/

export interface FileExif {
  format: 'jpeg' | 'png' | 'webp' | null
  /** EXIF-Block (mit „Exif\0\0“ bei JPEG), null ohne EXIF */
  exif: Uint8Array | null
  /** gespeicherte Pixelmaße (vor Anwendung der Ausrichtung); null, wenn nicht gefunden */
  width: number | null
  height: number | null
}

const ascii4 = (b: Uint8Array, at: number) => String.fromCharCode(b[at]!, b[at + 1]!, b[at + 2]!, b[at + 3]!)

/**
 * Schneidet den EXIF-Block aus einer Bilddatei: JPEG (APP1 „Exif“), PNG (Chunk eXIf) oder WebP
 * (Chunk EXIF), dazu die gespeicherten Pixelmaße. Liest nur die Kopfdaten, nicht die Bilddaten.
 */
export function exifBlock(file: Uint8Array): FileExif {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength)
  const n = file.length
  const out: FileExif = { format: null, exif: null, width: null, height: null }

  if (n >= 4 && file[0] === 0xff && file[1] === 0xd8) {
    out.format = 'jpeg'
    let p = 2
    while (p + 4 <= n) {
      if (file[p] !== 0xff) break
      const marker = file[p + 1]!
      if (marker === 0xff) {
        p++ // Füllbyte
        continue
      }
      // Marker ohne Länge
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        p += 2
        continue
      }
      if (marker === 0xd9 || marker === 0xda) break // Ende oder Bilddaten: danach kommt kein EXIF mehr
      const len = view.getUint16(p + 2)
      if (len < 2 || p + 2 + len > n) break
      const start = p + 4
      if (marker === 0xe1 && !out.exif && len >= 8 && ascii4(file, start) === 'Exif' && file[start + 4] === 0 && file[start + 5] === 0) {
        out.exif = file.subarray(start, p + 2 + len)
      }
      // SOF0–SOF15 außer DHT (C4), JPG (C8) und DAC (CC)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc && len >= 7) {
        out.height = view.getUint16(start + 1)
        out.width = view.getUint16(start + 3)
      }
      p += 2 + len
    }
    return out
  }

  if (n >= 16 && file[0] === 0x89 && ascii4(file, 1).startsWith('PNG')) {
    out.format = 'png'
    let p = 8
    while (p + 12 <= n) {
      const len = view.getUint32(p)
      const type = ascii4(file, p + 4)
      if (p + 12 + len > n) break
      if (type === 'IHDR' && len >= 8) {
        out.width = view.getUint32(p + 8)
        out.height = view.getUint32(p + 12)
      } else if (type === 'eXIf') {
        out.exif = file.subarray(p + 8, p + 8 + len)
      } else if (type === 'IDAT' || type === 'IEND') {
        break
      }
      p += 12 + len
    }
    return out
  }

  if (n >= 20 && ascii4(file, 0) === 'RIFF' && ascii4(file, 8) === 'WEBP') {
    out.format = 'webp'
    let p = 12
    while (p + 8 <= n) {
      const type = ascii4(file, p)
      const len = view.getUint32(p + 4, true)
      if (p + 8 + len > n) break
      if (type === 'VP8X' && len >= 10) {
        out.width = 1 + (file[p + 12]! | (file[p + 13]! << 8) | (file[p + 14]! << 16))
        out.height = 1 + (file[p + 15]! | (file[p + 16]! << 8) | (file[p + 17]! << 16))
      } else if (type === 'EXIF') {
        out.exif = file.subarray(p + 8, p + 8 + len)
      }
      p += 8 + len + (len % 2)
    }
    return out
  }

  return out
}

export interface PhotoInfo extends ExifInfo {
  format: FileExif['format']
  /** Pixelmaße, wie das Foto richtig herum aussieht (Ausrichtung angewendet); null, wenn unbekannt */
  width: number | null
  height: number | null
}

/** Aufnahmezeit, Ausrichtung und richtig herum gedrehte Maße aus den Bytes einer Bilddatei. */
export function photoInfo(file: Uint8Array): PhotoInfo {
  const block = exifBlock(file)
  const { takenAt, orientation } = parseExif(block.exif)
  const turned = orientation >= 5 // 5–8: um 90° gedreht, Breite und Höhe tauschen
  return {
    format: block.format,
    takenAt,
    orientation,
    width: turned ? block.height : block.width,
    height: turned ? block.width : block.height,
  }
}
