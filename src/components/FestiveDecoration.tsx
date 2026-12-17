import type { CSSProperties } from 'react';
import './FestiveDecoration.css';
import { ChristmasLights } from './FestiveDecorations';

const flakeCount = 28;

export function FestiveBanner() {
  return (
    <div className="festive-banner">
      <span aria-hidden="true">🎄 ✦</span>
      <span>Feliz Natal e boas festas!</span>
      <span aria-hidden="true">✦ 🎄</span>
    </div>
  );
}

export function FestiveDecoration() {
  return (
    <div className="festive-decoration" aria-hidden="true">
      <ChristmasLights />
      {Array.from({ length: flakeCount }, (_, index) => (
        <span
          key={index}
          className="festive-decoration__flake"
          style={{
            left: `${2 + (index * 37) % 95}%`,
            animationDelay: `-${(index * 1.7) % 13}s`,
            '--festive-snow-duration': `${9 + index % 6}s`,
            fontSize: `${10 + (index * 5) % 11}px`,
          } as CSSProperties}
        >
          ❄
        </span>
      ))}
    </div>
  );
}

export function SantaHat() {
  return <span className="festive-santa-hat" aria-hidden="true"><span /></span>;
}
