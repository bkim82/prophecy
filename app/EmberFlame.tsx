"use client";

import { useEffect, useId, useRef, type CSSProperties } from "react";

// Idle sparks: start point (viewBox units), radius, and the per-spark motion vars
// (--h rise, --dx drift, --t duration, --d delay, --w wobble period).
const SPARKS = [
  { x: 12.2, y: 2.6, r: 1.43, h: "-9px", dx: "1.2px", t: "2.9s", d: "0s", w: "0.9s" },
  { x: 14.9, y: 7.2, r: 1.092, h: "-8px", dx: "2.2px", t: "2.3s", d: "-0.7s", w: "0.7s" },
  { x: 9.3, y: 8.4, r: 1.04, h: "-7.5px", dx: "-2px", t: "2.7s", d: "-1.6s", w: "0.8s" },
  { x: 16.6, y: 11.3, r: 0.936, h: "-7px", dx: "2.6px", t: "3.3s", d: "-2.4s", w: "1s" },
  { x: 7.4, y: 11.8, r: 0.884, h: "-6.5px", dx: "-2.4px", t: "3.1s", d: "-0.4s", w: "0.75s" },
  { x: 13.4, y: 4.6, r: 0.832, h: "-8.5px", dx: "0.6px", t: "2.1s", d: "-1.1s", w: "0.6s" },
  { x: 10.6, y: 4.9, r: 1.17, h: "-9.5px", dx: "-1px", t: "3.7s", d: "-2.9s", w: "1.1s" },
  { x: 17.4, y: 14.5, r: 0.78, h: "-6px", dx: "2.8px", t: "2.5s", d: "-1.9s", w: "0.85s" },
  { x: 11.5, y: 3.4, r: 0.78, h: "-10px", dx: "-0.4px", t: "4.3s", d: "-3.6s", w: "0.95s" },
];

// Win burst: nine sparks thrown outward and upward from (12,9).
const BURST = [
  { r: 0.7, fill: "#FFE3BF", bx: "0px", by: "-11px" },
  { r: 0.5, fill: "#FF8146", bx: "6px", by: "-9px" },
  { r: 0.7, fill: "#FFE3BF", bx: "10px", by: "-3px" },
  { r: 0.5, fill: "#FF8146", bx: "-6px", by: "-9px" },
  { r: 0.7, fill: "#FFE3BF", bx: "-10px", by: "-3px" },
  { r: 0.5, fill: "#FF8146", bx: "3px", by: "-12px" },
  { r: 0.7, fill: "#FFE3BF", bx: "-3px", by: "-12px" },
  { r: 0.5, fill: "#FF8146", bx: "8px", by: "-7px" },
  { r: 0.7, fill: "#FFE3BF", bx: "-8px", by: "-7px" },
];

/** At or above this size the flame gets the larger glow (e.g. the match result hero). */
const LARGE_SIZE = 32;

/**
 * The Embers currency mark: one solid rose→orange→peach flame with a cut-out
 * core. Idle: slow sway, breathing core, pulsing glow, nine sparks lifting off
 * the tip. Bump `win` to a new non-zero value to play the 1.3s win surge + spark
 * burst. Styles: `.ember-flame*` / `.ef-*` in app/globals.css (all motion off
 * under prefers-reduced-motion).
 */
export function EmberFlame({
  className,
  size = 16,
  win = 0,
  decorative = false,
}: {
  className?: string;
  size?: number;
  /** Change to a new non-zero value (e.g. a counter) to replay the win animation. */
  win?: number;
  /** Hide from assistive tech when adjacent text already says "Embers". */
  decorative?: boolean;
}) {
  // useId output contains characters that break url(#…) references.
  const id = `pf${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const ref = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!win || !el) return;
    // Remove, force a reflow, re-add: restarts the animation on back-to-back wins.
    el.classList.remove("ember-flame--win");
    el.getBoundingClientRect();
    el.classList.add("ember-flame--win");
    const timer = window.setTimeout(() => el.classList.remove("ember-flame--win"), 1300);
    return () => window.clearTimeout(timer);
  }, [win]);

  const classes = ["ember-flame", size >= LARGE_SIZE && "ember-flame--lg", className].filter(Boolean).join(" ");

  return (
    <svg
      ref={ref}
      className={classes}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      {...(decorative ? { "aria-hidden": true } : { role: "img", "aria-label": "Embers" })}
    >
      <defs>
        <linearGradient id={`${id}-g`} x1="12" y1="22.3" x2="12" y2="2" gradientUnits="userSpaceOnUse">
          <stop offset="0" style={{ stopColor: "#D8384F" }} />
          <stop offset=".55" style={{ stopColor: "#FF8146" }} />
          <stop offset="1" style={{ stopColor: "#FFE3BF" }} />
        </linearGradient>
        <radialGradient id={`${id}-s`}>
          <stop offset="0" style={{ stopColor: "#fff" }} />
          <stop offset=".35" style={{ stopColor: "#FFE3BF" }} />
          <stop offset="1" style={{ stopColor: "#FF8146", stopOpacity: 0 }} />
        </radialGradient>
        <mask id={`${id}-m`} maskUnits="userSpaceOnUse" x="-6" y="-12" width="36" height="40">
          <rect x="-6" y="-12" width="36" height="40" fill="#fff" />
          <path className="ef-core" d="M12 13.6c1.3 1.5 2.5 2.8 2.5 4.4a2.5 2.5 0 0 1-5 0c0-1.6 1.2-2.9 2.5-4.4z" fill="#000" />
        </mask>
      </defs>
      <g className="ef-flame">
        <path
          d="M12 2c.5 3.5 2.6 5.4 4.2 7.4 1.5 1.8 2.6 3.7 2.6 6.1A6.8 6.8 0 0 1 12 22.3a6.8 6.8 0 0 1-6.8-6.8c0-2.6 1.2-4.6 2.7-6 .2 1.7 1 2.9 2.2 3.5C9.6 9 10.4 5 12 2z"
          fill={`url(#${id}-g)`}
          mask={`url(#${id}-m)`}
        />
      </g>
      <g>
        {SPARKS.map((s, i) => (
          <g key={i} transform={`translate(${s.x} ${s.y})`}>
            <g className="ef-sp-rise" style={{ "--h": s.h, "--dx": s.dx, "--t": s.t, "--d": s.d } as CSSProperties}>
              <g className="ef-sp-wob" style={{ "--w": s.w } as CSSProperties}>
                <circle className="ef-sp-dot" r={s.r} fill={`url(#${id}-s)`} />
              </g>
            </g>
          </g>
        ))}
      </g>
      <g className="ef-burst">
        {BURST.map((b, i) => (
          <circle key={i} cx="12" cy="9" r={b.r} fill={b.fill} style={{ "--bx": b.bx, "--by": b.by } as CSSProperties} />
        ))}
      </g>
    </svg>
  );
}
