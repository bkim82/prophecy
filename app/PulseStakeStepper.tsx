"use client";

import { useState } from "react";
import { clampPulseStake, pulseMaxStake, PULSE_STAKE_STEP } from "@/lib/pulse";

/**
 * Pulse stake entry: a typed dollar amount nudged by ±$25, plus All in. The
 * value is always clamped into [0, available cash], so whatever it shows is
 * what the server will accept.
 */
/**
 * Motion for a stake value: `bump` slides it in the step's direction, `cap`
 * shakes it when a typed amount was clamped. Returns the class for the value.
 * The class alternates (`is-odd`) so back-to-back presses replay it.
 */
export function useStakeNudge() {
  const [nudge, setNudge] = useState({ kind: "", gen: 0 });
  const className = nudge.gen === 0 ? "" : `${nudge.kind}${nudge.gen % 2 ? " is-odd" : ""}`;
  return {
    className,
    bump: (dir: "up" | "down") => setNudge((n) => ({ kind: `stake-bump-${dir}`, gen: n.gen + 1 })),
    cap: () => setNudge((n) => ({ kind: "stake-capped", gen: n.gen + 1 })),
  };
}

export default function PulseStakeStepper({
  stake,
  availableCash,
  disabled,
  onChange,
}: {
  stake: number;
  availableCash: number;
  disabled: boolean;
  onChange: (stake: number) => void;
}) {
  // Raw text while typing, so "12." isn't reformatted to "12.00" mid-keystroke.
  const [draft, setDraft] = useState<string | null>(null);
  const max = pulseMaxStake(availableCash);
  const nudge = useStakeNudge();
  const set = (next: number) => {
    setDraft(null);
    const clamped = clampPulseStake(next, availableCash);
    if (clamped !== stake) nudge.bump(clamped > stake ? "up" : "down");
    onChange(clamped);
  };

  return (
    <div className="pulse-stake">
      <button type="button" disabled={disabled || stake <= 0} onClick={() => set(stake - PULSE_STAKE_STEP)} aria-label={`Decrease stake by $${PULSE_STAKE_STEP}`}>
        −{PULSE_STAKE_STEP}
      </button>
      <label className="pulse-stake-field">
        <span aria-hidden="true">$</span>
        <input
          type="text"
          inputMode="decimal"
          aria-label="Stake"
          className={nudge.className || undefined}
          disabled={disabled}
          value={draft ?? stake.toFixed(2)}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => {
            const text = event.target.value.replace(/[^\d.]/g, "");
            const typed = Number(text) || 0;
            const next = clampPulseStake(typed, availableCash);
            if (next < typed) nudge.cap();
            setDraft(next < typed ? next.toFixed(2) : text);
            onChange(next);
          }}
          onBlur={() => setDraft(null)}
        />
      </label>
      <button type="button" disabled={disabled || stake >= max} onClick={() => set(stake + PULSE_STAKE_STEP)} aria-label={`Increase stake by $${PULSE_STAKE_STEP}`}>
        +{PULSE_STAKE_STEP}
      </button>
      <button type="button" disabled={disabled || max <= 0} onClick={() => set(max)} className={stake > 0 && stake === max ? "is-active" : undefined}>
        All in
      </button>
    </div>
  );
}
