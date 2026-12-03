// Seite „Einstellungen“ (docs/DESIGN.md „Seitenaufbau“): Darstellung (System, Hell, Dunkel) und, wenn die
// Anmeldung an ist, das Konto mit „Abmelden“. Erreichbar über das Menü (Handy, Tablet) bzw. die Seitenleiste
// (ab 1024 px), jeweils ganz unten. Die Anmeldeseite behält ihren eigenen Umschalter, weil diese Seite erst nach
// dem Anmelden erreichbar ist.
import type { Me } from '../api.ts'
import { SectionHead, Segmented, THEME_OPTIONS, useThemeChoice } from '../ui.tsx'

export default function SettingsPage({ me, onLogout }: { me: Me; onLogout: () => void }) {
  const [theme, chooseTheme] = useThemeChoice()

  return (
    <div className="view st-page">
      <h1 className="visually-hidden">Einstellungen</h1>

      <section className="sec" aria-labelledby="st-theme-h">
        <SectionHead id="st-theme-h" title="Darstellung" />
        <div className="card card-pad st-card">
          <Segmented label="Darstellung" value={theme} options={THEME_OPTIONS} onChange={chooseTheme} className="st-theme" />
          <p className="st-note">„System“ folgt der Einstellung des Geräts.</p>
        </div>
      </section>

      {me.user && (
        <section className="sec" aria-labelledby="st-account-h">
          <SectionHead id="st-account-h" title="Konto" />
          <div className="card card-pad st-card st-account">
            <p>
              Angemeldet als <b>{me.user}</b>
            </p>
            <button type="button" className="btn" onClick={onLogout}>
              Abmelden
            </button>
          </div>
        </section>
      )}
    </div>
  )
}
