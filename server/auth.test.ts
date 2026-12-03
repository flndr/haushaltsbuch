import { describe, expect, it } from 'bun:test'
import { hashPassword, parseUsers, verifyPassword } from './auth-hash.ts'

describe('Passwort-Hashes', () => {
  const hash = hashPassword('korrekt-pferd-batterie')

  it('erkennt das richtige Passwort', () => {
    expect(verifyPassword('korrekt-pferd-batterie', hash)).toBe(true)
  })
  it('lehnt ein falsches Passwort ab', () => {
    expect(verifyPassword('korrekt-pferd-batteriE', hash)).toBe(false)
  })
  it('erzeugt für dasselbe Passwort jedes Mal einen anderen Hash', () => {
    expect(hashPassword('korrekt-pferd-batterie')).not.toBe(hash)
  })
  it('lehnt kaputte Hashes ab statt zu werfen', () => {
    expect(verifyPassword('x', 'scrypt$00$00')).toBe(false)
    expect(verifyPassword('x', 'klartext')).toBe(false)
  })
})

describe('parseUsers', () => {
  const hash = hashPassword('irgendein-passwort')

  it('liest mehrere Konten und ignoriert Groß-/Kleinschreibung im Namen', () => {
    const users = parseUsers(`Anna:${hash}, ben:${hash}`)
    expect([...users.keys()]).toEqual(['anna', 'ben'])
  })
  it('ist leer, wenn nichts gesetzt ist', () => {
    expect(parseUsers(undefined).size).toBe(0)
    expect(parseUsers('  ').size).toBe(0)
  })
  it('wirft bei einem Klartext-Passwort', () => {
    expect(() => parseUsers('anna:geheim')).toThrow(/AUTH_USERS/)
  })
})
