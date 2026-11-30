"use client";

import { useState } from "react";

/**
 * Odometer-style text: when `value` changes, each digit that differs rolls to
 * its new value — up (new digit rises from below) when the number grew, down
 * when it shrank. Non-digits (`$`, `,`, `.`) swap instantly. Characters are
 * matched from the right so a price gaining a digit keeps its cents aligned.
 * Styles: `.roll-*` in app/globals.css (off under prefers-reduced-motion).
 */
export default function RollingNumber({
  value,
  numeric,
  animate = true,
  className,
}: {
  value: string;
  /** The number `value` shows, for the up/down direction; defaults to parsing `value`.
   * Pass it when `value` is only part of a number (e.g. the cents of a split price). */
  numeric?: number;
  /** False swaps digits without rolling (e.g. while scrubbing a chart). */
  animate?: boolean;
  className?: string;
}) {
  // Derived-state-from-props: remember the value we last rendered so the
  // changed digits can roll out from it.
  const num = numeric ?? toNumber(value);
  const [roll, setRoll] = useState({ value, num, prev: value, dir: "up" as "up" | "down", gen: 0 });
  if (roll.value !== value) {
    setRoll({ value, num, prev: roll.value, dir: num >= roll.num ? "up" : "down", gen: roll.gen + 1 });
  } else if (roll.num !== num) {
    // Track the full number even when this slice (e.g. the cents) didn't change.
    setRoll({ ...roll, num });
  }

  const chars = value.split("");
  const offset = roll.prev.length - chars.length;
  return (
    <span className={className}>
      {chars.map((char, i) => {
        const pos = chars.length - i; // position from the right: stable across length changes
        const prevChar = roll.prev[i + offset];
        const rolls = animate && roll.gen > 0 && isDigit(char) && prevChar !== char;
        if (!rolls) return <span key={pos}>{char}</span>;
        return (
          <span key={`${pos}-${roll.gen}`} className={`roll-digit is-${roll.dir}`}>
            {prevChar !== undefined && isDigit(prevChar) && (
              <span className="roll-old" aria-hidden="true">{prevChar}</span>
            )}
            <span className="roll-new">{char}</span>
          </span>
        );
      })}
    </span>
  );
}

const isDigit = (char: string) => char >= "0" && char <= "9";
const toNumber = (text: string) => Number(text.replace(/[^\d.-]/g, "")) || 0;
