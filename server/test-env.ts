// Umgebung für alle Tests (bunfig.toml, [test] preload), bevor irgendein Test config.ts lädt. `bun test`
// lädt alle Testdateien in einen Prozess, und config.ts liest die Umgebung nur einmal: Ohne diese Datei
// hinge es von der Reihenfolge der Dateien im Verzeichnis ab, ob worker.test.ts den Mock und seinen
// eigenen Datenordner bekommt – oder OpenAI und ./data.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-test-'))
process.env.DATA_DIR = dataDir
process.env.AI_PROVIDER = 'mock'
process.env.AI_REREAD_MODEL = 'mock-nachlesen'
process.env.CLASSIFY_MIN_CONFIDENCE = '0.7'
process.on('exit', () => fs.rmSync(dataDir, { recursive: true, force: true }))
