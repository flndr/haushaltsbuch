// Schalter mit zwei Seiten für die Kopfleiste: Sprache (DE / EN) und Design (Sonne / Mond) sehen gleich aus und sind
// gleich groß. Eine Gruppe (role="group" mit Namen) aus zwei Knöpfen je 44 × 44 mit aria-pressed; darunter liegen die
// Pille 88 × 36 und der Knopf 36 × 28, der unter die gewählte Hälfte gleitet (base.css, „Schalter“). Tab erreicht
// jede Hälfte, Enter und Leertaste wählen, Pfeil links und rechts springen zwischen den Hälften (hoch, runter, Pos1 und
// Ende bleiben beim Blättern der Seite).
import type { KeyboardEvent, ReactNode } from 'react';

export type SwitchOption<T extends string> = {
  value: T;
  /** Name des Knopfs für Bildschirmleser und Tooltip („Deutsch“, „Hell“ …) */
  label: string;
  /** Sprache des Knopfs (nur bei der Sprachwahl: jeder Knopf in seiner Sprache) */
  lang?: string;
  /** Was auf der Hälfte steht: Kürzel oder Icon (dekorativ, der Name steht in label) */
  content: ReactNode;
};

const KEYS: Partial<Record<string, 0 | 1>> = { ArrowLeft: 0, ArrowRight: 1 };

export function Switch<T extends string>({ label, options, value, onChange, className }: {
  label: string;
  options: readonly [SwitchOption<T>, SwitchOption<T>];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const index = KEYS[e.key];
    if (index === undefined) return;
    e.preventDefault();
    e.currentTarget.querySelectorAll<HTMLButtonElement>('.tg-btn')[index]?.focus();
  };
  return (
    <div
      className={className ? `tg ${className}` : 'tg'}
      role="group"
      aria-label={label}
      data-side={value === options[1].value ? 'end' : 'start'}
      onKeyDown={onKeyDown}
    >
      <span className="tg-track" aria-hidden="true" />
      <span className="tg-knob" aria-hidden="true" />
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          className="tg-btn"
          lang={o.lang}
          aria-label={o.label}
          title={o.label}
          aria-pressed={o.value === value}
          onClick={() => {
            if (o.value !== value) onChange(o.value);
          }}
        >
          {o.content}
        </button>
      ))}
    </div>
  );
}
