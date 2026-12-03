import fs from 'node:fs'
import path from 'node:path'
import { config } from './config.ts'
import type { CategoryArea } from '../shared/types.ts'
import { MigrationError, OTHER_CATEGORY_KEY, openDatabase } from './migrations.ts'

// Bilder der Fotos (PLAN.md Abschnitt 24, server/photo-files.ts): Modellfassung in uploads/ (wie seit jeher),
// Originale und Vorschauen in eigenen Ordnern.
export const uploadDir = path.join(config.dataDir, 'uploads')
export const originalDir = path.join(config.dataDir, 'originals')
export const previewDir = path.join(config.dataDir, 'previews')
for (const dir of [uploadDir, originalDir, previewDir]) fs.mkdirSync(dir, { recursive: true })

function open() {
  try {
    return openDatabase(path.join(config.dataDir, 'haushaltsbuch.sqlite'), {
      backupDir: path.join(config.dataDir, 'backups'),
      log: (message) => console.log(message),
    })
  } catch (err) {
    // Ohne passendes Schema darf der Server nicht starten; die Meldung nennt die Sicherung.
    if (err instanceof MigrationError) {
      console.error(err.message)
      process.exit(1)
    }
    throw err
  }
}

// strict: fehlende Parameter sind ein Fehler statt stillschweigend NULL.
// Achtung: `.get()` liefert `null`, wenn keine Zeile passt (nicht `undefined`).
export const db = open()

/**
 * Fotos, die beim letzten Beenden mitten im Lesen waren (auch gelesene, die noch aufs Zuordnen warteten),
 * kommen zurück in die Schlange und werden neu gelesen. Fotos in `classifying` bleiben so; der Worker
 * ordnet ihre offenen Positionen ein. Läuft beim Start, bevor der Worker etwas holt; gibt die Zahl zurück.
 */
export function requeueInterrupted(): number {
  return db.prepare("UPDATE photos SET status = 'queued' WHERE status = 'processing'").run().changes
}
const requeued = requeueInterrupted()
if (requeued > 0) console.log(`${requeued} Foto(s) waren beim letzten Beenden mitten im Lesen und kommen zurück in die Warteschlange`)

export interface CategoryRow {
  id: number
  key: string
  name: string
  color: string
  hint: string
  area: CategoryArea
}

export function allCategories(): CategoryRow[] {
  return db.prepare('SELECT id, key, name, color, hint, area FROM categories ORDER BY sort').all() as CategoryRow[]
}

/** ID von „Sonstiges“ (wird nie automatisch vergeben und standardmäßig nicht gemerkt). */
export function otherCategoryId(): number | null {
  const row = db.prepare('SELECT id FROM categories WHERE key = ?').get(OTHER_CATEGORY_KEY) as { id: number } | null
  return row?.id ?? null
}
