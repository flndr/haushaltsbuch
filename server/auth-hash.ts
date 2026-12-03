// Passwort-Hashes und das AUTH_USERS-Format – ohne Datenbank, damit Skript und Tests es nutzen können.
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

/** Format: scrypt$<salt hex>$<hash hex>. Enthält kein "," und kein ":", passt also in AUTH_USERS. */
export function hashPassword(password: string): string {
  const salt = randomBytes(16)
  return `scrypt$${salt.toString('hex')}$${scryptSync(password, salt, 64).toString('hex')}`
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltHex, hashHex] = stored.split('$')
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false
  const expected = Buffer.from(hashHex, 'hex')
  if (expected.length !== 64) return false
  return timingSafeEqual(scryptSync(password, Buffer.from(saltHex, 'hex'), 64), expected)
}

/** Liest "name:hash,name2:hash2". Wirft bei kaputten Einträgen, damit ein Tippfehler niemanden still aussperrt. */
export function parseUsers(value: string | undefined): Map<string, string> {
  const users = new Map<string, string>()
  for (const entry of (value ?? '').split(',').map((e) => e.trim()).filter(Boolean)) {
    const colon = entry.indexOf(':')
    const name = entry.slice(0, colon).trim().toLowerCase()
    const hash = entry.slice(colon + 1).trim()
    if (colon < 1 || !/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/.test(hash)) {
      throw new Error('AUTH_USERS hat ein ungültiges Format. Erwartet: name:hash,name:hash (Hash mit "bun run hash-password" erzeugen)')
    }
    users.set(name, hash)
  }
  return users
}
