import fs from 'node:fs'
import path from 'node:path'
import { Hono } from 'hono'
import { serveStatic } from 'hono/bun'
import { HTTPException } from 'hono/http-exception'
import { api } from './api.ts'
import { authEnabled, authRoutes, requireLogin, sameOriginWrites } from './auth.ts'
import { MAX_UPLOAD_BYTES } from '../shared/photo.ts'
import { assertAiConfig, config } from './config.ts'
import { wakeWorker } from './worker.ts'

try {
  assertAiConfig()
} catch (err) {
  console.error(`Konfiguration unvollständig: ${(err as Error).message}`)
  process.exit(1)
}

const app = new Hono()

app.use('/api/*', sameOriginWrites)
app.route('/api', authRoutes)
app.use('/api/*', requireLogin)
app.route('/api', api)
app.all('/api/*', (c) => c.json({ error: 'Unbekannter Endpunkt' }, 404))

app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status)
  console.error(err)
  return c.json({ error: 'Interner Fehler – Details stehen im Server-Log' }, 500)
})

// Im Betrieb liefert der Server auch die gebaute Web-App aus (bun run build -> dist/).
const dist = path.resolve('dist')
if (config.production && fs.existsSync(path.join(dist, 'index.html'))) {
  const indexHtml = fs.readFileSync(path.join(dist, 'index.html'), 'utf8')
  app.use('*', serveStatic({ root: './dist' }))
  app.get('*', (c) => c.html(indexHtml))
}

const server = Bun.serve({
  fetch: app.fetch,
  port: config.port,
  hostname: config.host,
  // Bun trennt sonst nach 10 s ohne Antwort. Ein Upload mit vielen Fotos wird vor der Antwort
  // komplett mit sharp umgerechnet (Modellfassung und Vorschau je Foto), das kann länger dauern.
  idleTimeout: 120,
  // Größter Upload: Originale bis 12 MP als JPEG 0,90 (PLAN.md Abschnitt 24). Bun nimmt sonst höchstens
  // 128 MB an; darüber kommt 413 und die Web-App bittet, weniger Fotos auf einmal zu schicken.
  maxRequestBodySize: MAX_UPLOAD_BYTES,
})
console.log(`Haushaltsbuch läuft auf http://${server.hostname}:${server.port} (KI: ${config.ai.provider}, ${config.ai.parallel === 1 ? '1 Foto' : `${config.ai.parallel} Fotos`} gleichzeitig)`)
if (!authEnabled) console.log('Hinweis: Anmeldung ist abgeschaltet (AUTH_USERS leer) – nur in einem privaten Netz betreiben.')
wakeWorker() // nach einem Neustart liegen gebliebene Fotos weiterverarbeiten
