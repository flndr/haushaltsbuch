// Eingefrorene Schlüssel der Migrationen (rule-keys.ts), mit erfundenen Texten.
import { describe, expect, it } from 'bun:test'
import { ruleKey } from './logic.ts'
import { latestRuleKey, ruleKeyV13, ruleKeyV4 } from './rule-keys.ts'

describe('eingefrorene Regelschlüssel', () => {
  /**
   * Schlägt das fehl, rechnet `ruleKey` jetzt anders als die Schlüssel in der Datenbank: Gemerkte Regeln
   * greifen dann nicht mehr. Nicht die eingefrorene Fassung anpassen, sondern eine neue einfrieren und damit
   * in einem neuen Migrationsschritt alle Schlüssel neu rechnen (Anleitung in rule-keys.ts).
   */
  it('`ruleKey` rechnet wie die Fassung des neuesten Schritts', () => {
    const texts = [
      '',
      ' ',
      'Körn. Frischkäse 3,5%',
      'Crème brûlée „Test“ – ½ €',
      'GROSSE süße Straße',
      'Schl??er ▯ 150g',
      '123456 Testsaft 0,5L',
      '12345678',
      '5x 0,95 Testwasser 1L',
      '5x  0,9? Testwasser 1L',
      '6 x 1,5 L Testwasser',
      '12×0,49\u00A0Testbrot',
      'Ka\u0308se Ka\u00AD\u0308se',
    ]
    // dazu jedes Zeichen mitten im Wort, in der Menge und in der Artikelnummer
    for (let code = 0; code <= 0xe01ff; code = code === 0xd7ff ? 0xe000 : code === 0x1ffff ? 0xe0000 : code + 1) {
      const c = String.fromCodePoint(code)
      texts.push(`5${c}x 0,95 Mus${c}ter 123${c}456`)
    }
    const different = texts.filter((t) => ruleKey(t) !== latestRuleKey(t))
    expect(different).toEqual([])
  })

  it('V4 bleibt, wie Schritt 4 rechnete: Ein unsichtbares Zeichen trennt', () => {
    expect(ruleKeyV4('Muster\u00ADsaft 0,5L')).toBe('MUSTER SAFT 0 5L')
    expect(ruleKeyV4('Testka\u0308se')).toBe('TESTKASE')
    expect(ruleKeyV4('5x 0,95 123456 Körn. Testbrot')).toBe('KOERN TESTBROT')
    expect(ruleKeyV4('12345678')).toBe('12345678')
  })

  it('V13 rechnet mit dem Text, wie er angezeigt wird', () => {
    expect(ruleKeyV13('Muster\u00ADsaft 0,5L')).toBe('MUSTERSAFT 0 5L')
    expect(ruleKeyV13('Mus\u200Bter\u2060saft\uFEFF 0,5L')).toBe('MUSTERSAFT 0 5L')
    expect(ruleKeyV13('Muster\u00A0saft\n0,5L')).toBe('MUSTER SAFT 0 5L')
    expect(ruleKeyV13('Testka\u0308se')).toBe('TESTKAESE')
    expect(ruleKeyV13('5x 0,95 123456 Körn. Testbrot')).toBe('KOERN TESTBROT')
  })
})
