"use client";

import { useEffect, useId, useRef } from "react";

/**
 * The Embers currency mark: a gradient coin with a flame cut out of its face.
 * Idle: a slow 8s loop (shine sweep + glint, then one turn). Bump `win` to a
 * new non-zero value to play the 1.3s win flip. Styles: `.ember-coin*` in
 * app/globals.css (all motion off under prefers-reduced-motion).
 */
export function EmberCoin({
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
  const id = `ec${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const ref = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!win || !el) return;
    // Remove, force a reflow, re-add: restarts the animation on back-to-back wins.
    el.classList.remove("ember-coin--win");
    el.getBoundingClientRect();
    el.classList.add("ember-coin--win");
    const timer = window.setTimeout(() => el.classList.remove("ember-coin--win"), 1300);
    return () => window.clearTimeout(timer);
  }, [win]);

  return (
    <svg
      ref={ref}
      className={className ? `ember-coin ${className}` : "ember-coin"}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      {...(decorative ? { "aria-hidden": true } : { role: "img", "aria-label": "Embers" })}
    >
      <defs>
        <linearGradient id={`${id}-g`} x1="5" y1="21" x2="19" y2="3" gradientUnits="userSpaceOnUse">
          <stop offset="0" style={{ stopColor: "var(--ember-c3)" }} />
          <stop offset=".55" style={{ stopColor: "var(--ember-c2)" }} />
          <stop offset="1" style={{ stopColor: "var(--ember-c1)" }} />
        </linearGradient>
        <linearGradient id={`${id}-s`} x1="6" y1="0" x2="18" y2="0" gradientUnits="userSpaceOnUse">
          <stop offset="0" style={{ stopColor: "var(--ember-c1)", stopOpacity: 0 }} />
          <stop offset=".5" style={{ stopColor: "var(--ember-c1)", stopOpacity: 0.9 }} />
          <stop offset="1" style={{ stopColor: "var(--ember-c1)", stopOpacity: 0 }} />
        </linearGradient>
        <mask id={`${id}-m`} maskUnits="userSpaceOnUse" x="-4" y="-4" width="32" height="32">
          <rect x="-4" y="-4" width="32" height="32" fill="#fff" />
          <path d="M12 6c.3 2 1.4 3 2.4 4.1.9 1 1.6 2.1 1.6 3.6A4 4 0 0 1 12 17.7a4 4 0 0 1-4-4c0-1.5.7-2.6 1.5-3.3.1 1 .6 1.7 1.2 2-.2-2.4.4-4.7 1.3-6.4z" fill="#000" />
        </mask>
        <clipPath id={`${id}-c`}><circle cx="12" cy="12" r="10" /></clipPath>
      </defs>
      <g className="ember-coin__body">
        <circle cx="12" cy="12" r="10" fill={`url(#${id}-g)`} mask={`url(#${id}-m)`} />
        <g clipPath={`url(#${id}-c)`} mask={`url(#${id}-m)`}>
          <rect className="ember-coin__shine" x="6" y="0" width="12" height="24" fill={`url(#${id}-s)`} />
        </g>
        <circle cx="12" cy="12" r="9.3" fill="none" style={{ stroke: "var(--ember-c1)" }} strokeOpacity=".35" strokeWidth=".6" />
        <path
          className="ember-coin__glint"
          fill="#fff"
          d="M19.3 .9C19.6 3.6 20.4 4.4 23.1 4.7 20.4 5 19.6 5.8 19.3 8.5 19 5.8 18.2 5 15.5 4.7 18.2 4.4 19 3.6 19.3 .9Z"
        />
      </g>
    </svg>
  );
}
