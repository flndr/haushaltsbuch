// Gerätrahmen aus CSS (Handy, Monitor, Laptop) mit einem Bildschirmfoto aus screens.ts. Ohne Statusleiste: Die
// Fotos zeigen nur die App. Rahmen und Rundungen wachsen mit der Breite (Container-Einheiten, devices.css).
import { useState } from 'react';
import screenFiles from 'virtual:screen-files';
import { useLang } from './i18n.ts';
import { screens, screenUrl, type ScreenId } from './screens.ts';

/** Dateien, die beim Bauen (bzw. im Dev-Server jetzt) in public/screens/ liegen. */
const present = new Set(screenFiles);

/** Liegt das Bildschirmfoto vor? */
export const hasScreen = (id: ScreenId) => present.has(screens[id].file);

/** Bild in einem Rahmen. Solange es lädt, steht die Grundfarbe da; fehlt die Datei, ein Platzhalter mit Namen.
 *  Fehlende Dateien werden gar nicht erst angefragt; lädt eine vorhandene trotzdem nicht, greift onError. */
function ScreenImage({ id, eager = false, priority = false }: { id: ScreenId; eager?: boolean; priority?: boolean }) {
  const s = screens[id];
  const { lang } = useLang();
  const [missing, setMissing] = useState(!present.has(s.file));
  return (
    <div className={`screen${s.dark ? ' screen--dark' : ''}`}>
      {missing ? (
        <div className="screen-missing" role="img" aria-label={s.alt[lang]}>
          <span className="screen-missing-title" lang="de">{s.title}</span>
          <span className="screen-missing-file">{s.file}</span>
        </div>
      ) : (
        <img
          src={screenUrl(id)}
          alt={s.alt[lang]}
          width={s.width}
          height={s.height}
          loading={eager ? 'eager' : 'lazy'}
          fetchPriority={priority ? 'high' : undefined}
          decoding="async"
          onError={() => setMissing(true)}
        />
      )}
    </div>
  );
}

function Caption({ id }: { id: ScreenId }) {
  const s = screens[id];
  const { lang } = useLang();
  return (
    <figcaption className="device-caption">
      <span className="device-caption-title" lang="de">{s.title}</span>
      <span className="device-caption-text">{s.caption[lang]}</span>
    </figcaption>
  );
}

type FrameProps = { id: ScreenId; caption?: boolean; eager?: boolean; className?: string };

/** Handy: Rahmen 15/420 der Breite, Bildschirmecken 50/420 (wie in der Vorschau). */
export function Phone({ id, caption = true, eager = false, className }: FrameProps) {
  return (
    <figure className={`device phone${className ? ` ${className}` : ''}`}>
      <div className="phone-bezel">
        <ScreenImage id={id} eager={eager} />
      </div>
      {caption && <Caption id={id} />}
    </figure>
  );
}

/** Monitor ohne Fuß: schmaler Rahmen, kleine Rundung. */
export function Monitor({ id, caption = true, className }: FrameProps) {
  return (
    <figure className={`device monitor${className ? ` ${className}` : ''}`}>
      <div className="monitor-bezel">
        <ScreenImage id={id} />
      </div>
      {caption && <Caption id={id} />}
    </figure>
  );
}

/** Laptop im Helden: Deckel mit Bildschirm, darunter das Unterteil mit Griffmulde (nur Zierde). */
export function Laptop({ id }: { id: ScreenId }) {
  return (
    <div className="laptop">
      <div className="laptop-lid">
        <ScreenImage id={id} eager priority />
      </div>
      <div className="laptop-base" aria-hidden="true">
        <div className="laptop-notch" />
      </div>
    </div>
  );
}
