import { memo, type CSSProperties } from "react";
import "./pulse-glass.css";

// Liquid-glass starfield, now used only by the profile pages (app/profile) as the signed-out fallback under the rank sky (app/RankBackground.tsx), which hides it while up. Styles: .lg-stars / .lg-star in app/pulse-glass.css.

type Star = { left: string; top: string; size: number; opacity: number; color: string; glow: boolean; twinkle: boolean; delay: string };

/** Seeded PRNG (mulberry32), so the starfield is identical on every load and on server + client. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STARS: Star[] = (() => {
  const rand = seeded(20261129);
  return Array.from({ length: 170 }, () => {
    const s = rand();
    const size = s < 0.5 ? 0.9 : s < 0.85 ? 1.3 : s < 0.97 ? 1.8 : 2.6;
    const c = rand();
    const color = c < 0.8 ? "255,255,255" : c < 0.9 ? "255,225,190" : "200,210,255";
    return {
      left: `${(rand() * 100).toFixed(3)}%`,
      top: `${(rand() * 100).toFixed(3)}%`,
      size,
      opacity: Number((0.25 + rand() * 0.65).toFixed(3)),
      color,
      glow: size === 2.6,
      twinkle: rand() < 0.2,
      delay: `-${(rand() * 4).toFixed(2)}s`,
    };
  });
})();

/** ~170 fixed stars behind everything; never re-renders. */
const Starfield = memo(function Starfield() {
  return (
    <div className="lg-stars" aria-hidden="true">
      {STARS.map((star, i) => (
        <span
          key={i}
          className={star.twinkle ? "lg-star is-twinkle" : "lg-star"}
          style={{
            left: star.left,
            top: star.top,
            width: star.size,
            height: star.size,
            background: `rgb(${star.color})`,
            boxShadow: star.glow ? `0 0 6px 1px rgba(${star.color},0.6)` : undefined,
            animationDelay: star.twinkle ? star.delay : undefined,
            ["--o" as string]: star.opacity,
          } as CSSProperties}
        />
      ))}
    </div>
  );
});

export default Starfield;
