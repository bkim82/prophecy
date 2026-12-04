"use client";

import { useState, useTransition } from "react";
import { signedPct } from "@/app/lib/calls";
import { MAX_PINS, type Highlight } from "@/app/lib/profileTraits";
import { togglePinnedMatch } from "@/app/profile/actions";

// Own profile, right of the P&L chart under Accuracy by asset: up to three
// pinned wins, each a big gold P&L over one muted line of terms ("vs @x ·
// BTC · 1m Pulse · 50 Ember stake · 2d ago"), with Unpin, then a dashed
// prompt for the open slots (pins come from the match history's Pin
// buttons). ≤639px each pin is one row: terms left, P&L right.
// The "omen" kind (a fulfilled call) has no saved source yet.

const usdCents = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const signedUsd = (n: number) => `${n >= 0 ? "+" : "−"}${usdCents.format(Math.abs(n))}`;

// `editable` = your own profile.
export function PinnedHighlight({ highlights, editable = false }: { highlights: Highlight[]; editable?: boolean }) {
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startUnpin] = useTransition();
  if (highlights.length === 0 && !editable) return null;
  const openSlots = editable ? MAX_PINS - highlights.length : 0;

  const unpin = (id: string) => {
    setPendingId(id);
    setError(null);
    startUnpin(async () => {
      const result = await togglePinnedMatch(id).catch(() => ({ ok: false as const, error: "Couldn't unpin — try again." }));
      if (!result.ok) setError(result.error);
      setPendingId(null);
    });
  };

  return (
    <section className="profile-card profile-pinned" aria-label="Pinned highlight">
      <div className="profile-card-head">
        <h2 className="profile-card-label">
          <span aria-hidden="true">✦ </span>Pinned highlight
        </h2>
        {editable && (
          <span className="profile-card-meta">
            {highlights.length} of {MAX_PINS}
          </span>
        )}
      </div>
      <ol className="profile-pinned-list">
        {highlights.map((highlight) => (
          <li key={highlight.id} className="profile-pinned-item">
            <strong className="profile-pinned-result">{highlight.kind === "omen" ? signedPct(highlight.roi) : signedUsd(highlight.profit)}</strong>
            <p className="profile-pinned-terms">
              {highlight.kind === "omen"
                ? `“${highlight.text}” · ${highlight.asset} ${highlight.side === "LONG" ? "↑" : "↓"} ${highlight.leverage}× · ${highlight.date}`
                : `vs ${highlight.opponent} · ${highlight.asset} · ${highlight.round} · ${highlight.date}`}
            </p>
            {editable && (
              <button type="button" className="profile-pinned-unpin" disabled={pendingId === highlight.id} onClick={() => unpin(highlight.id)}>
                {pendingId === highlight.id ? "Unpinning…" : "Unpin"}
              </button>
            )}
          </li>
        ))}
        {openSlots > 0 && (
          <li className="profile-pinned-empty">
            <span aria-hidden="true">✦</span>
            {openSlots === MAX_PINS ? "Pin up to 3 winning matches from your match history" : `${openSlots} more ${openSlots === 1 ? "slot" : "slots"} — pin wins from your match history`}
          </li>
        )}
      </ol>
      {error && (
        <p className="profile-pin-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
