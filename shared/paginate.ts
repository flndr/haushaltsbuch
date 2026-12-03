// Seitenumbruch der Druckausgabe ohne Browser (PLAN.md Abschnitt 18). Die Seite misst die Höhen im
// Browser, diese Funktion verteilt die Blöcke auf Seiten fester Höhe:
// - Tabellen werden nur zwischen Zeilen getrennt; Überschrift und Tabellenkopf stehen auf jeder Seite,
//   auf der die Tabelle weitergeht.
// - Eine Überschrift bleibt nie allein am Seitenende: Unter ihr stehen mindestens `minRows` Zeilen.
// - Verklebte Zeilen (Gruppenkopf mit den ersten Zeilen, letzte Zeile mit der Zwischensumme) bleiben
//   zusammen; der Fuß einer Tabelle bleibt bei ihrer letzten Zeile.
// - Geht eine Gruppe auf der nächsten Seite weiter, steht ihr Kopf dort noch einmal.
// Tests in paginate.test.ts.

export interface FlowBlock {
  id: string
  /** Abstand nach oben, wenn der Block nicht ganz oben auf der Seite steht */
  gap: number
  /** Kopf: Überschrift und Tabellenkopf; bei einem Block ohne Zeilen seine ganze Höhe */
  head: number
  /** Höhen der Zeilen; ohne Zeilen ist der Block unteilbar */
  rows?: number[]
  /** `glue[i]`: Zeile i bleibt mit Zeile i + 1 auf derselben Seite */
  glue?: boolean[]
  /**
   * `group[i]`: Index der Kopfzeile der Gruppe, zu der Zeile i gehört (-1 = keine). Beginnt eine Seite
   * mitten in einer Gruppe, steht die Kopfzeile dort noch einmal (gleiche Höhe).
   */
  group?: number[]
  /** Fuß unter den Zeilen (Summe, Hinweis); bleibt bei der letzten Zeile */
  foot?: number
  /** beginnt auf einer neuen Seite */
  newPage?: boolean
  /** so viele Zeilen mindestens unter der Überschrift; Standard 2 */
  minRows?: number
}

/** Ein Stück eines Blocks auf einer Seite. */
export interface Fragment {
  id: string
  /** Zeilen `start` bis `end - 1` (bei Blöcken ohne Zeilen 0 und 0) */
  start: number
  end: number
  /** Fortsetzung von der vorigen Seite */
  continued: boolean
  /** Kopfzeile der Gruppe, die vor `start` wiederholt wird; null = keine */
  repeatGroup: number | null
  /** mit dem Fuß des Blocks (letztes Stück) */
  foot: boolean
  /** ganz oben auf der Seite (ohne Abstand) */
  first: boolean
}

interface Unit {
  start: number
  end: number
  height: number
}

/** Verklebte Zeilen zu unteilbaren Einheiten zusammenfassen. */
function unitsOf(rows: number[], glue: boolean[] | undefined): Unit[] {
  const units: Unit[] = []
  let start = 0
  let height = 0
  for (let i = 0; i < rows.length; i++) {
    height += rows[i]!
    if (!glue?.[i] || i === rows.length - 1) {
      units.push({ start, end: i + 1, height })
      start = i + 1
      height = 0
    }
  }
  return units
}

/** Verteilt die Blöcke in ihrer Reihenfolge auf Seiten der Höhe `pageHeight`. */
export function paginate(blocks: FlowBlock[], pageHeight: number): Fragment[][] {
  const pages: Fragment[][] = []
  let page: Fragment[] = []
  let used = 0
  const newPage = () => {
    if (page.length > 0) pages.push(page)
    page = []
    used = 0
  }
  const place = (fragment: Omit<Fragment, 'first'>) => page.push({ ...fragment, first: page.length === 0 })

  for (const block of blocks) {
    if (block.newPage && page.length > 0) newPage()
    const rows = block.rows ?? []
    const foot = block.foot ?? 0
    if (rows.length === 0) {
      const need = block.head + foot
      if (page.length > 0 && used + block.gap + need > pageHeight) newPage()
      used += (page.length > 0 ? block.gap : 0) + need
      place({ id: block.id, start: 0, end: 0, continued: false, repeatGroup: null, foot: true })
      continue
    }

    const units = unitsOf(rows, block.glue)
    const last = units.length - 1
    const unitHeight = (u: number) => units[u]!.height + (u === last ? foot : 0)
    const minRows = Math.max(1, block.minRows ?? 2)
    let u = 0
    let continued = false
    while (u <= last) {
      // Erstes Stück: auf der ersten Seite mindestens `minRows` Zeilen, sonst eine Einheit.
      let chunkEnd = u + 1
      if (!continued) while (chunkEnd <= last && units[chunkEnd - 1]!.end - units[u]!.start < minRows) chunkEnd++
      const start = units[u]!.start
      const groupHead = block.group?.[start] ?? -1
      const repeatGroup = continued && groupHead >= 0 && groupHead !== start ? groupHead : null
      const repeatHeight = repeatGroup === null ? 0 : rows[repeatGroup]!
      let chunkHeight = 0
      for (let k = u; k < chunkEnd; k++) chunkHeight += unitHeight(k)
      const need = block.head + repeatHeight + chunkHeight
      if (page.length > 0 && used + block.gap + need > pageHeight) newPage()
      used += (page.length > 0 ? block.gap : 0) + need
      u = chunkEnd
      while (u <= last && used + unitHeight(u) <= pageHeight) {
        used += unitHeight(u)
        u++
      }
      place({ id: block.id, start, end: units[u - 1]!.end, continued, repeatGroup, foot: u > last })
      if (u <= last) {
        newPage()
        continued = true
      }
    }
  }
  newPage()
  return pages
}
