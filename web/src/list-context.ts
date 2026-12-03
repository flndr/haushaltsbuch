// Herkunftsliste der Detailseite: Wer aus einer Liste auf eine Position tippt, kommt mit „Zurück“
// zu genau dieser Liste (mit allen Filtern) und kann in ihr blättern („4 von 19“). Liegt im
// sessionStorage, damit Neuladen der Detailseite das Blättern nicht verliert.

export interface ListContext {
  /** Adresse der Liste, z. B. "/positionen?von=…&kat=2" */
  path: string
  /** Titel für den Zurück-Link, z. B. „Fleisch & Fisch“ */
  title: string
  /** Positionen in der angezeigten Reihenfolge */
  ids: number[]
}

const KEY = 'hb-list'
let current: ListContext | null = null

export function rememberList(ctx: ListContext): void {
  current = ctx
  try {
    sessionStorage.setItem(KEY, JSON.stringify(ctx))
  } catch {
    // ohne sessionStorage nur im Speicher
  }
}

/** Die zuletzt geöffnete Liste, wenn sie diese Position enthält. */
export function listContextFor(id: number): ListContext | null {
  if (!current) {
    try {
      const raw = sessionStorage.getItem(KEY)
      if (raw) current = JSON.parse(raw) as ListContext
    } catch {
      current = null
    }
  }
  return current && Array.isArray(current.ids) && current.ids.includes(id) ? current : null
}
