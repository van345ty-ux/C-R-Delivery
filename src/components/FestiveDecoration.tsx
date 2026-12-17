import './FestiveDecoration.css';
import { ChristmasLights } from './FestiveDecorations';

const flakes = [5, 12, 19, 26, 33, 41, 49, 57, 64, 72, 80, 87, 94];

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
      {flakes.map((left, index) => (
        <span
          key={left}
          className="festive-decoration__flake"
          style={{
            left: `${left}%`,
            animationDelay: `-${index * 1.7}s`,
            animationDuration: `${9 + index % 5}s`,
          }}
        >
          {index % 3 === 0 ? '✦' : '❄'}
        </span>
      ))}
    </div>
  );
}

export function SantaHat() {
  return <span className="festive-santa-hat" aria-hidden="true"><span /></span>;
}
