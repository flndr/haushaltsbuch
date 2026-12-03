// Strich-Icons im 24er-Raster (wie in der Vorschau). Immer dekorativ: Bedeutung steht daneben als Text.

const PATHS = {
  receipt: ['M6 3h12v18l-3-2-3 2-3-2-3 2z', 'M9 8h6M9 12h6M9 16h3'],
  photos: ['M4 7.5V19a2 2 0 0 0 2 2h9.5'],
  question: ['M9.6 9.4a2.5 2.5 0 1 1 3.4 2.4c-.6.3-1 .8-1 1.5v.7', 'M12 17.2v.1'],
  learn: ['M4.5 11a7.5 7.5 0 0 1 13.3-4.2L19.5 9', 'M19.5 4v5h-5', 'M19.5 13a7.5 7.5 0 0 1-13.3 4.2L4.5 15', 'M4.5 20v-5h5'],
  sum: ['M6 4h12', 'M6 20h12', 'M6 4l6 8-6 8'],
  check: ['M5 12.5l4.5 4.5L19 7.5'],
  arrow: ['M5 12h14M13 6l6 6-6 6'],
  server: ['M8 7.5h.01M8 16.5h.01'],
  pinOff: ['M3 3l18 18', 'M8.6 4.3A6.5 6.5 0 0 1 18.5 10c0 1.4-.4 2.9-1.1 4.3', 'M15 18.6c-1.3 1.4-2.4 2.4-3 2.9 0 0-6.5-5.5-6.5-11.5 0-.9.2-1.8.5-2.6'],
  cloudOff: ['M3 3l18 18', 'M9 6.3A5.5 5.5 0 0 1 17 10h.5a3.5 3.5 0 0 1 2.3 6.1', 'M16.5 19H7a4 4 0 0 1-1.6-7.7'],
  archive: ['M5 9v9.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V9', 'M10 13h4'],
  trash: ['M4 7h16', 'M10 11v6M14 11v6', 'M6 7l1 13h10l1-13', 'M9 7V4h6v3'],
  shield: ['M12 3l7.5 3v6c0 4.4-3.2 7.9-7.5 9-4.3-1.1-7.5-4.6-7.5-9V6z', 'M9 12l2 2 4-4'],
  flask: ['M9 3h6', 'M10 3v6.5L5 18a2 2 0 0 0 1.7 3h10.6A2 2 0 0 0 19 18l-5-8.5V3', 'M7.5 14h9'],
  db: ['M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6', 'M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3'],
  coin: ['M14.6 9.2A3 3 0 0 0 12 8c-1.6 0-2.8.8-2.8 2 0 2.8 5.8 1.5 5.8 4.2 0 1.2-1.2 2-2.9 2a3.3 3.3 0 0 1-2.9-1.4', 'M12 6v2M12 16.2V18'],
  cent: ['M16 8.5A5 5 0 1 0 16 15.5', 'M12 4v16'],
  lanes: ['M4 6h8', 'M4 12h12', 'M4 18h6', 'M15 4l3 2-3 2', 'M19 10l3 2-3 2'],
  gauge: ['M3 17l6-6 4 4 8-8', 'M15 7h6v6'],
  calendar: ['M4 10h16M9 3v4M15 3v4', 'M10 14.5h.01M14 14.5h.01'],
  zoom: ['M20 20l-4.4-4.4', 'M11 8.5v5M8.5 11h5'],
  sun: ['M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6'],
  moon: ['M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z'],
  github: ['M9 19c-4.3 1.4-4.3-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21'],
} as const;

export type IconName = keyof typeof PATHS;

/** Formen außer Pfaden (Kreise, Rechtecke, Ellipsen) */
function shapes(name: IconName) {
  switch (name) {
    case 'photos': return <rect x="7.5" y="3" width="12.5" height="15.5" rx="2" />;
    case 'question': return <circle cx="12" cy="12" r="9" />;
    case 'server': return <><rect x="4" y="4" width="16" height="7" rx="2" /><rect x="4" y="13" width="16" height="7" rx="2" /></>;
    case 'archive': return <rect x="3" y="4" width="18" height="5" rx="1.5" />;
    case 'db': return <ellipse cx="12" cy="6" rx="7" ry="3" />;
    case 'coin': return <circle cx="12" cy="12" r="9" />;
    case 'calendar': return <rect x="4" y="5" width="16" height="15" rx="2" />;
    case 'zoom': return <circle cx="11" cy="11" r="6.5" />;
    case 'sun': return <circle cx="12" cy="12" r="4" />;
    default: return null;
  }
}

export function Icon({ name, size = 24, stroke = 1.8, className }: { name: IconName; size?: number; stroke?: number; className?: string }) {
  return (
    <svg
      className={className ? `icon ${className}` : 'icon'}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {shapes(name)}
      {PATHS[name].map((d) => <path key={d} d={d} />)}
    </svg>
  );
}
