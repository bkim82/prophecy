"use client";

import { useEffect, useId, useRef } from "react";

/**
 * The Embers currency mark: two flames rising from one base, one per player in
 * a 1v1. Idle: out-of-step sway, independent flicker, uneven glow. Bump `win`
 * to a new non-zero value to play the 1.3s win merge. Styles: `.twin-flame*` in
 * app/globals.css (all motion off under prefers-reduced-motion).
 */
export function TwinFlame({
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
  const id = `tf${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const ref = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!win || !el) return;
    // Remove, force a reflow, re-add: restarts the animation on back-to-back wins.
    el.classList.remove("twin-flame--win");
    el.getBoundingClientRect();
    el.classList.add("twin-flame--win");
    const timer = window.setTimeout(() => el.classList.remove("twin-flame--win"), 1300);
    return () => window.clearTimeout(timer);
  }, [win]);

  return (
    <svg
      ref={ref}
      className={className ? `twin-flame ${className}` : "twin-flame"}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      {...(decorative ? { "aria-hidden": true } : { role: "img", "aria-label": "Embers" })}
    >
      <defs>
        <linearGradient id={`${id}-a`} x1="12" y1="21" x2="8" y2="4" gradientUnits="userSpaceOnUse">
          <stop offset="0" style={{ stopColor: "var(--ember-c3)" }} />
          <stop offset="1" style={{ stopColor: "var(--ember-c2)" }} />
        </linearGradient>
        <linearGradient id={`${id}-b`} x1="12" y1="21" x2="16" y2="4" gradientUnits="userSpaceOnUse">
          <stop offset="0" style={{ stopColor: "var(--ember-c2)" }} />
          <stop offset="1" style={{ stopColor: "var(--ember-c1)" }} />
        </linearGradient>
      </defs>
      <g transform="rotate(-17 12 21)">
        <g className="twin-flame__left">
          <path d="M12 3C12 3 17 9.5 17 14A5 5 0 0 1 7 14C7 9.5 12 3 12 3Z" fill={`url(#${id}-a)`} fillOpacity=".85" />
        </g>
      </g>
      <g transform="rotate(17 12 21)">
        <g className="twin-flame__right">
          <path d="M12 3C12 3 17 9.5 17 14A5 5 0 0 1 7 14C7 9.5 12 3 12 3Z" fill={`url(#${id}-b)`} fillOpacity=".85" style={{ mixBlendMode: "screen" }} />
        </g>
      </g>
    </svg>
  );
}
