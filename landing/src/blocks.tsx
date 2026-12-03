// Kleine Bausteine, die mehrere Abschnitte teilen: Dachzeile, Kopf eines Abschnitts, Liste mit Icons.
import type { Bullet } from './content.ts';
import { useLang } from './i18n.ts';
import { Icon } from './icons.tsx';
import { Rich } from './Rich.tsx';

export function Eyebrow({ num, label }: { num?: string; label: string }) {
  return (
    <p className="eyebrow">
      {num && (
        <>
          <span className="eyebrow-num">{num}</span>
          <span className="eyebrow-rule" aria-hidden="true" />
        </>
      )}
      {label}
    </p>
  );
}

/** Dachzeile und Überschrift, darunter (split: ab 1024 px daneben) der Absatz. */
export function SectionHead({ id, num, label, title, body, split = false }: {
  id: string; num?: string; label: string; title: string; body: string; split?: boolean;
}) {
  return (
    <div className={split ? 'head head--split' : 'head'}>
      <div className="head-main">
        <Eyebrow num={num} label={label} />
        <h2 id={`${id}-title`}>{title}</h2>
      </div>
      <p className="head-body">{body}</p>
    </div>
  );
}

export function Bullets({ list, grid = false }: { list: Bullet[]; grid?: boolean }) {
  const { lang } = useLang();
  return (
    <ul className={grid ? 'bullets bullets--grid' : 'bullets'}>
      {list.map((b) => (
        <li key={b.en}>
          <span className="bullet-icon"><Icon name={b.icon} size={20} stroke={2} /></span>
          <span className="bullet-text"><Rich text={b[lang]} /></span>
        </li>
      ))}
    </ul>
  );
}
