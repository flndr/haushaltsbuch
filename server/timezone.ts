// Zeitzone des Betriebs. Ohne Abhängigkeit von config, damit auch Migrationen sie nutzen können.
// SQLite speichert `created_at` in UTC; der „Tag des Hochladens“ ist aber der Tag in dieser Zone –
// ein Upload um 0:30 Uhr gehört zum neuen Tag, nicht zum Vortag.

/** Standard, wenn TZ nicht gesetzt oder ungültig ist. */
export const DEFAULT_TIME_ZONE = 'Europe/Berlin'

/** Zeitzone aus TZ (z. B. "Europe/Berlin"); ungültig oder leer = Europe/Berlin. */
export function timeZoneFromEnv(value: string | undefined = process.env.TZ): string {
  const zone = value?.trim().replace(/^:/, '')
  if (zone) {
    try {
      new Intl.DateTimeFormat('en', { timeZone: zone })
      return zone
    } catch {
      // ungültig: Standard
    }
  }
  return DEFAULT_TIME_ZONE
}
