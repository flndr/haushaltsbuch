import { afterEach, describe, expect, it } from 'bun:test'
import { createHash, randomBytes } from 'node:crypto'
import sharp from 'sharp'
import { sha256Hex, sha256HexAsync } from './sha256.ts'

const text = (s: string) => new TextEncoder().encode(s)
const nodeHex = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')

describe('SHA-256 (js-sha256)', () => {
  it('stimmt mit den Testvektoren aus FIPS 180-4 und NIST überein', () => {
    expect(sha256Hex(text(''))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(sha256Hex(text('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(sha256Hex(text('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'))).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    )
    expect(
      sha256Hex(text('abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu')),
    ).toBe('cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1')
    expect(sha256Hex(new Uint8Array(1_000_000).fill(0x61))).toBe('cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0')
  })

  it('stimmt an allen Blockgrenzen mit node:crypto überein', () => {
    const data = randomBytes(300)
    for (let n = 0; n <= 300; n++) expect(sha256Hex(data.subarray(0, n))).toBe(nodeHex(data.subarray(0, n)))
  })

  it('stimmt auf den Bytes eines echten JPEG mit node:crypto überein', async () => {
    const pixels = randomBytes(640 * 480 * 3)
    const photo = await sharp(pixels, { raw: { width: 640, height: 480, channels: 3 } })
      .withExif({ IFD2: { DateTimeOriginal: '2026:09:14 15:00:00' } })
      .jpeg({ quality: 92 })
      .toBuffer()
    expect(photo.length).toBeGreaterThan(100_000)
    expect(sha256Hex(photo)).toBe(nodeHex(photo))
  })
})

describe('sha256HexAsync', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'crypto')!
  afterEach(() => Object.defineProperty(globalThis, 'crypto', original))

  it('nimmt crypto.subtle, wenn es da ist', async () => {
    const data = new Uint8Array(randomBytes(5000))
    let called = 0
    const subtle = globalThis.crypto.subtle
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: { subtle: { digest: (alg: string, d: Uint8Array<ArrayBuffer>) => (called++, subtle.digest(alg, d)) } },
    })
    expect(await sha256HexAsync(data)).toBe(nodeHex(data))
    expect(called).toBe(1)
  })

  it('rechnet selbst, wenn crypto.subtle fehlt (http ohne sicheren Kontext)', async () => {
    const data = new Uint8Array(randomBytes(5000))
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: { subtle: undefined } })
    expect(await sha256HexAsync(data)).toBe(nodeHex(data))
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: undefined })
    expect(await sha256HexAsync(data)).toBe(nodeHex(data))
  })
})
