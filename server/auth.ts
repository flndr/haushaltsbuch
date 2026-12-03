// Anmeldung mit festen Konten aus der .env. Ohne AUTH_USERS ist die Anmeldung abgeschaltet
// (gedacht für den Betrieb in einem privaten Netz wie Tailscale).
import { createHash, randomBytes } from 'node:crypto'
import { Hono, type MiddlewareHandler } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'
import { hashPassword, parseUsers, verifyPassword } from './auth-hash.ts'
import { db } from './db.ts'

const COOKIE = 'hb_session'
const SESSION_DAYS = 30
const MAX_FAILURES = 5
const LOCK_MINUTES = 15

const users = parseUsers(process.env.AUTH_USERS)
export const authEnabled = users.size > 0

// Vergleichswert für unbekannte Namen, damit die Antwortzeit keine gültigen Namen verrät.
const DUMMY_HASH = hashPassword(randomBytes(16).toString('hex'))

// ---- Sitzungen (Tabelle sessions, angelegt in migrations.ts) ---------------

db.prepare("DELETE FROM sessions WHERE expires_at < datetime('now')").run()

// In der Datenbank liegt nur der Hash des Tokens: Wer die Datei liest, kann keine Sitzung übernehmen.
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex')

function sessionUser(token: string | undefined): string | null {
  if (!token) return null
  const row = db
    .prepare("SELECT username FROM sessions WHERE token_hash = ? AND expires_at > datetime('now')")
    .get(tokenHash(token)) as { username: string } | null
  // Ein aus der .env entferntes Konto verliert sofort den Zugang.
  return row && users.has(row.username) ? row.username : null
}

// ---- Schutz gegen Durchprobieren -------------------------------------------

const failures = new Map<string, { count: number; lockedUntil: number }>()

function lockedFor(key: string): number {
  const entry = failures.get(key)
  if (!entry) return 0
  if (entry.lockedUntil > Date.now()) return Math.ceil((entry.lockedUntil - Date.now()) / 60_000)
  if (entry.lockedUntil !== 0) failures.delete(key)
  return 0
}

function recordFailure(key: string): void {
  const entry = failures.get(key) ?? { count: 0, lockedUntil: 0 }
  entry.count += 1
  if (entry.count >= MAX_FAILURES) {
    entry.count = 0
    entry.lockedUntil = Date.now() + LOCK_MINUTES * 60_000
  }
  failures.set(key, entry)
}

// ---- Routen und Middleware -------------------------------------------------

function isHttps(c: { req: { url: string; header: (name: string) => string | undefined } }): boolean {
  return c.req.header('x-forwarded-proto') === 'https' || c.req.url.startsWith('https:')
}

export const authRoutes = new Hono()

authRoutes.get('/me', (c) => c.json({ authEnabled, user: authEnabled ? sessionUser(getCookie(c, COOKIE)) : null }))

authRoutes.post('/login', async (c) => {
  if (!authEnabled) return c.json({ authEnabled, user: null })
  const parsed = z
    .object({ username: z.string().trim().min(1).max(100), password: z.string().min(1).max(500) })
    .safeParse(await c.req.json().catch(() => null))
  if (!parsed.success) throw new HTTPException(400, { message: 'Bitte Name und Passwort eingeben' })
  const username = parsed.data.username.toLowerCase()

  const minutes = lockedFor(username)
  if (minutes > 0) {
    throw new HTTPException(429, { message: `Zu viele Fehlversuche. Bitte in ${minutes} Minuten erneut versuchen.` })
  }
  const ok = verifyPassword(parsed.data.password, users.get(username) ?? DUMMY_HASH) && users.has(username)
  if (!ok) {
    recordFailure(username)
    throw new HTTPException(401, { message: 'Name oder Passwort stimmt nicht' })
  }
  failures.delete(username)

  const token = randomBytes(32).toString('base64url')
  db.prepare("INSERT INTO sessions (token_hash, username, expires_at) VALUES (?, ?, datetime('now', ?))").run(
    tokenHash(token),
    username,
    `+${SESSION_DAYS} days`,
  )
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: isHttps(c),
    path: '/',
    maxAge: SESSION_DAYS * 86_400,
  })
  return c.json({ authEnabled, user: username })
})

authRoutes.post('/logout', (c) => {
  const token = getCookie(c, COOKIE)
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash(token))
  deleteCookie(c, COOKIE, { path: '/' })
  return c.json({ ok: true })
})

/**
 * Schreibende Anfragen müssen von der eigenen Seite kommen. Zusammen mit SameSite=Lax verhindert
 * das, dass eine fremde Website im Namen eines angemeldeten Nutzers Daten ändert.
 */
export const sameOriginWrites: MiddlewareHandler = async (c, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
    const origin = c.req.header('origin')
    const host = c.req.header('host')
    if (origin && new URL(origin).host !== host) {
      // Im Alltag heißt das fast immer: Ein Proxy schreibt die Adresse um. Die Adressen stehen nur im Log des
      // Servers, nie in der Antwort.
      console.warn(`Schreibende Anfrage abgelehnt: Origin ${new URL(origin).host}, Host ${host ?? '(fehlt)'}`)
      throw new HTTPException(403, {
        message: 'Änderung abgelehnt: Die Anfrage kam nicht über die Adresse dieser App. Meist leitet ein Proxy falsch weiter.',
      })
    }
  }
  await next()
}

export const requireLogin: MiddlewareHandler = async (c, next) => {
  if (authEnabled && !sessionUser(getCookie(c, COOKIE))) {
    throw new HTTPException(401, { message: 'Bitte anmelden' })
  }
  await next()
}
