// Hell, Dunkel oder wie das System. Die Wahl liegt in localStorage; index.html setzt sie schon vor
// dem ersten Zeichnen (kein Aufblitzen), diese Datei hält sie danach aktuell.

export type ThemeChoice = 'system' | 'light' | 'dark'

const KEY = 'hb-theme'

/** Farbe der Safari-Leiste, gleich dem Seitengrund (siehe --bg in styles/base.css). */
export const THEME_COLOR = { light: '#F1F1EE', dark: '#0E0E0E' } as const

export function readTheme(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'light' || v === 'dark' ? v : 'system'
  } catch {
    return 'system'
  }
}

export function applyTheme(choice: ThemeChoice) {
  const root = document.documentElement
  if (choice === 'system') delete root.dataset.theme
  else root.dataset.theme = choice
  // Zwei <meta name="theme-color"> mit media-Abfrage; bei fester Wahl zeigen beide dieselbe Farbe.
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => {
    const scheme = m.media.includes('dark') ? 'dark' : 'light'
    m.content = THEME_COLOR[choice === 'system' ? scheme : choice]
  })
}

export function saveTheme(choice: ThemeChoice) {
  try {
    if (choice === 'system') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, choice)
  } catch {
    // privates Fenster oder gesperrter Speicher: gilt dann nur bis zum Neuladen
  }
  applyTheme(choice)
}
