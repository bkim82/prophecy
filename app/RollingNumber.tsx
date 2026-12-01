"use client";

import { useState, type CSSProperties } from "react";

/**
 * Odometer-style text: when `value` changes, each digit that differs rolls to
 * its new value — up (new digit rises from below) when the number grew, down
 * when it shrank. Non-digits (`$`, `,`, `.`) swap instantly. Characters are
 * matched from the right so a price gaining a digit keeps its cents aligned.
 * `rollIn` rolls every digit in on mount (a value replacing a skeleton).
 * Styles: `.roll-*` in app/globals.css (off under prefers-reduced-motion).
 */
export default function RollingNumber({
  value,
  numeric,
  animate = true,
  rollIn = false,
  className,
}: {
  value: string;
  /** The number `value` shows, for the up/down direction; defaults to parsing `value`.
   * Pass it when `value` is only part of a number (e.g. the cents of a split price). */
  numeric?: number;
  /** False swaps digits without rolling (e.g. while scrubbing a chart). */
  animate?: boolean;
  /** Roll all digits in on mount, left to right, instead of appearing still. */
  rollIn?: boolean;
  className?: string;
}) {
  // Derived-state-from-props: remember the value we last rendered so the
  // changed digits can roll out from it.
  const num = numeric ?? toNumber(value);
  const [roll, setRoll] = useState({ value, num, prev: rollIn ? "" : value, dir: "up" as "up" | "down", gen: rollIn ? 1 : 0, intro: rollIn });
  if (roll.value !== value) {
    setRoll({ value, num, prev: roll.value, dir: num >= roll.num ? "up" : "down", gen: roll.gen + 1, intro: false });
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
          <span
            key={`${pos}-${roll.gen}`}
            className={`roll-digit roll-${roll.dir}`}
            // The intro staggers left to right, like a counter spinning up.
            style={roll.intro ? ({ "--roll-delay": `${i * 30}ms` } as CSSProperties) : undefined}
          >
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

/**
 * Which way `num` last moved, and a counter that bumps on every move — key or
 * alternate a class off `gen` to replay a flash per tick. gen 0 = no move yet.
 */
export function useTick(num: number) {
  const [tick, setTick] = useState({ num, dir: "up" as "up" | "down", gen: 0 });
  if (tick.num !== num) setTick({ num, dir: num > tick.num ? "up" : "down", gen: tick.gen + 1 });
  // React re-renders right away with the new tick when it just changed.
  return tick;
}

/** A small up/down caret that pops and fades after each change of `value`. */
export function TickArrow({ value, hidden = false }: { value: number; hidden?: boolean }) {
  const { dir, gen } = useTick(value);
  // Re-keyed per tick so the fade replays; an empty slot holds the width.
  if (gen === 0 || hidden) return <span className="tick-arrow" aria-hidden="true" />;
  return (
    <span key={gen} className={`tick-arrow is-${dir} is-live`} aria-hidden="true">
      <svg viewBox="0 0 10 10" width="10" height="10"><path d={dir === "up" ? "M5 2 9 8H1z" : "M5 8 1 2h8z"} fill="currentColor" /></svg>
    </span>
  );
}

const isDigit = (char: string) => char >= "0" && char <= "9";
const toNumber = (text: string) => Number(text.replace(/[^\d.-]/g, "")) || 0;
