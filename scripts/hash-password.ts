// Erzeugt den Eintrag für AUTH_USERS in der .env:  bun run hash-password <name>
// Das Passwort wird verdeckt abgefragt und landet weder in der Shell-History noch im Repository.
import { createInterface } from 'node:readline'
import { hashPassword } from '../server/auth-hash.ts'

const name = process.argv[2]?.trim().toLowerCase()
if (!name || /[,:\s]/.test(name)) {
  console.error('Aufruf: bun run hash-password <name>   (Name ohne Leerzeichen, Komma und Doppelpunkt)')
  process.exit(1)
}

function ask(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true })
    // Eingabe nicht anzeigen
    ;(rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s) => {
      if (s.includes(question)) process.stdout.write(question)
    }
    rl.question(question, (answer) => {
      rl.close()
      process.stdout.write('\n')
      resolve(answer)
    })
  })
}

const password = await ask(`Passwort für ${name}: `)
if (password.length < 10) {
  console.error('Das Passwort muss mindestens 10 Zeichen lang sein.')
  process.exit(1)
}
if ((await ask('Passwort wiederholen: ')) !== password) {
  console.error('Die Passwörter stimmen nicht überein.')
  process.exit(1)
}
console.log(`\nIn die .env eintragen (mehrere Konten mit Komma trennen):\n\nAUTH_USERS=${name}:${hashPassword(password)}\n`)
