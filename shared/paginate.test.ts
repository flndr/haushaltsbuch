import { describe, expect, it } from 'bun:test'
import { paginate, type FlowBlock, type Fragment } from './paginate.ts'

/** Kurzform: je Seite die Stücke als „id start-end“ (+ für Fortsetzung, F mit Fuß, G<n> wiederholter Gruppenkopf). */
function layout(blocks: FlowBlock[], pageHeight: number): string[][] {
  return paginate(blocks, pageHeight).map((page) =>
    page.map((f: Fragment) => `${f.id}${f.continued ? '+' : ''} ${f.start}-${f.end}${f.foot ? ' F' : ''}${f.repeatGroup !== null ? ` G${f.repeatGroup}` : ''}`),
  )
}

const table = (id: string, rows: number, extra: Partial<FlowBlock> = {}): FlowBlock => ({ id, gap: 10, head: 30, rows: Array(rows).fill(10), ...extra })

describe('paginate', () => {
  it('stellt unteilbare Blöcke untereinander und bricht vor dem, der nicht mehr passt', () => {
    const blocks: FlowBlock[] = [
      { id: 'a', gap: 10, head: 40 },
      { id: 'b', gap: 10, head: 40 },
      { id: 'c', gap: 10, head: 40 },
    ]
    // a (40) + 10 + b (40) = 90; c bräuchte 140 > 100
    expect(layout(blocks, 100)).toEqual([['a 0-0 F', 'b 0-0 F'], ['c 0-0 F']])
    const pages = paginate(blocks, 100)
    expect(pages.map((p) => p.map((f) => f.first))).toEqual([[true, false], [true]])
  })

  it('trennt Tabellen nur zwischen Zeilen und wiederholt den Kopf', () => {
    // Seite 100: Kopf 30 + 7 Zeilen; Folgeseite wieder Kopf 30 + 7 Zeilen
    expect(layout([table('t', 10)], 100)).toEqual([['t 0-7'], ['t+ 7-10 F']])
  })

  it('lässt eine Überschrift nicht allein am Seitenende', () => {
    const blocks: FlowBlock[] = [{ id: 'a', gap: 0, head: 50 }, table('t', 5, { gap: 0 })]
    // Nach a sind 50 frei: Kopf 30 + eine Zeile passt, zwei nicht -> Tabelle beginnt auf der nächsten Seite
    expect(layout(blocks, 90)).toEqual([['a 0-0 F'], ['t 0-5 F']])
    // mit minRows 1 darf eine Zeile mit
    expect(layout([blocks[0]!, { ...blocks[1]!, minRows: 1 }], 90)).toEqual([['a 0-0 F', 't 0-1'], ['t+ 1-5 F']])
  })

  it('hält verklebte Zeilen und den Fuß zusammen', () => {
    // Ohne Kleben: Kopf 30 + 4 Zeilen = 70 auf Seite 1. Zeilen 3 und 4 verklebt: Sie passen zusammen nicht
    // mehr (80), also bricht die Seite schon nach Zeile 2.
    expect(layout([table('t', 6)], 75)).toEqual([['t 0-4'], ['t+ 4-6 F']])
    const glued = table('t', 6, { glue: [false, false, false, true, false, false] })
    expect(layout([glued], 75)).toEqual([['t 0-3'], ['t+ 3-6 F']])
    // Fuß 20 bleibt bei der letzten Zeile: 30 + 5 × 10 = 80, Fuß passt nicht mehr -> letzte Zeile wandert mit
    expect(layout([table('t', 6, { foot: 20 })], 90)).toEqual([['t 0-5'], ['t+ 5-6 F']])
  })

  it('wiederholt den Kopf einer Gruppe, die auf der nächsten Seite weitergeht', () => {
    // Zeile 0 ist Gruppenkopf (Höhe 10) für die Zeilen 1–7
    const grouped = table('t', 8, { group: [0, 0, 0, 0, 0, 0, 0, 0], glue: [true, false, false, false, false, false, false, false] })
    expect(layout([grouped], 80)).toEqual([['t 0-5'], ['t+ 5-8 F G0']])
    // Beginnt die Folgeseite genau mit einem neuen Gruppenkopf, wird nichts wiederholt
    const two = table('t', 6, { group: [0, 0, 0, 3, 3, 3] })
    expect(layout([two], 60)).toEqual([['t 0-3'], ['t+ 3-6 F']])
  })

  it('rechnet den wiederholten Gruppenkopf in die Höhe ein', () => {
    const grouped = table('t', 12, { group: Array(12).fill(0) })
    // Seite 1: 30 + 5 Zeilen = 80; Folgeseiten: 30 + Kopf 10 + 4 Zeilen = 80
    expect(layout([grouped], 80)).toEqual([['t 0-5'], ['t+ 5-9 G0'], ['t+ 9-12 F G0']])
  })

  it('beginnt einen Block auf Wunsch auf einer neuen Seite, ohne Abstand oben', () => {
    const pages = paginate([{ id: 'a', gap: 10, head: 20 }, table('t', 2, { newPage: true })], 200)
    expect(pages.map((p) => p.map((f) => `${f.id}${f.first ? ' oben' : ''}`))).toEqual([['a oben'], ['t oben']])
    // auf einer leeren Seite kein Umbruch
    expect(layout([table('t', 2, { newPage: true })], 200)).toEqual([['t 0-2 F']])
  })

  it('stellt eine zu hohe Einheit allein auf eine Seite, statt endlos zu suchen', () => {
    const huge = table('t', 3, { glue: [true, true, false], rows: [50, 50, 50] })
    expect(layout([{ id: 'a', gap: 0, head: 10 }, huge], 100)).toEqual([['a 0-0 F'], ['t 0-3 F']])
  })

  it('liefert ohne Blöcke keine Seite', () => {
    expect(paginate([], 100)).toEqual([])
  })
})
