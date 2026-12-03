// Unsichtbare Zeichen (PLAN.md Abschnitt 23), mit erfundenen Texten.
import { describe, expect, it } from 'bun:test'
import { displayText, stripInvisible } from './text.ts'

describe('stripInvisible', () => {
  it('entfernt genau die Zeichen, die laut Unicode nichts zeigen, und Steuerzeichen ohne Umbruch', () => {
    const ignorable = /\p{Default_Ignorable_Code_Point}/u
    const control = /\p{Cc}/u
    const breaks = new Set(['\t', '\n', '\v', '\f', '\r', '\x85'])
    const wrong: string[] = []
    for (let code = 0; code <= 0x10ffff; code++) {
      if (code >= 0xd800 && code <= 0xdfff) continue
      const c = String.fromCodePoint(code)
      const invisible = ignorable.test(c) || (control.test(c) && !breaks.has(c))
      if ((stripInvisible(c) === '') !== invisible) wrong.push(`U+${code.toString(16)}`)
    }
    expect(wrong).toEqual([])
  })

  it('setzt zerlegte Buchstaben zusammen, auch wenn dazwischen ein unsichtbares Zeichen steht', () => {
    expect(stripInvisible('Ka\u0308se')).toBe('Käse')
    expect(stripInvisible('Ka\u00AD\u0308se')).toBe('Käse')
  })

  it('lässt Leerraum, wie er ist', () => {
    expect(stripInvisible(' A\u00A0B\t C\n')).toBe(' A\u00A0B\t C\n')
  })
})

describe('displayText', () => {
  it('behält sichtbare Zeichen, Umlaute und Platzhalter', () => {
    const texts = ['Körn. Frischkäse 3,5% 2×1,5L', 'Süßes & Crème brûlée „Test“ – ½ €', 'Schl??er ▯▯ � □ _ 5²', 'ŘÍZEK ŠUNKA ČAJ']
    for (const t of texts) expect(displayText(t)).toBe(t)
  })

  it('macht aus jedem Leerraum ein Leerzeichen und entfernt ihn am Rand', () => {
    for (const space of ['  ', '\t', '\r\n', '\n', '\x85', '\u2028', '\u00A0', '\u202F', '\u2007', '\u2009', '\u3000', ' \u200B ', '\uFEFF ']) {
      expect([space, displayText(`${space}Muster${space}saft${space}`)]).toEqual([space, 'Muster saft'])
    }
    expect(displayText('\u00AD \u200B')).toBe('')
  })

  it('ändert einen bereinigten Text nicht noch einmal', () => {
    for (const t of ['Mus\u00ADter \u200B saft', 'a\u0308\u00AD\t', '\uFEFF\u202A x \u202C', ' \u034Fa\u034F\u0308 ']) {
      expect(displayText(displayText(t))).toBe(displayText(t))
    }
  })
})
