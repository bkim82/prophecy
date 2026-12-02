"use client";

import { useEffect, useRef, useState } from "react";
import { RANK_TIERS, tierForRank, type RankTier } from "./lib/rank";
import { setSkyChoice, skyForRank, useSkyChoice } from "./skyChoice";

const label = (tier: RankTier) => tier.charAt(0).toUpperCase() + tier.slice(1);

// Header background picker (top right, signed in; where the old theme picker
// sat): the viewer's rank sky or any tier below it. Choosing your own tier
// clears the choice, so the sky keeps upgrading with you.
export function SkyPicker() {
  const choice = useSkyChoice();
  const [rank, setRank] = useState<RankTier | null>(null);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // Re-read on open too: a settled round can move the viewer up or down a tier.
  useEffect(() => {
    let cancelled = false;
    fetch("/api/rank", { cache: "no-store" })
      .then((res) => (res.ok ? (res.json() as Promise<{ rank?: string }>) : null))
      .then((data) => {
        if (!cancelled && data) setRank(tierForRank(data.rank));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (!rank) return null;
  const current = skyForRank(choice, rank);
  // Your rank first, then down to Bronze.
  const options = RANK_TIERS.slice(0, RANK_TIERS.indexOf(rank) + 1).reverse();

  return (
    <div ref={rootRef} className="theme-menu">
      <button
        type="button"
        className="theme-toggle"
        title={`Background: ${label(current)}`}
        aria-label={`Background: ${label(current)} — change background`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="theme-swatch" data-rank={current} aria-hidden="true" />
      </button>
      {open && (
        <div className="theme-menu-popover" role="menu" aria-label="Background">
          {options.map((tier) => (
            <button
              key={tier}
              type="button"
              role="menuitemradio"
              aria-checked={tier === current}
              onClick={() => {
                setSkyChoice(tier === rank ? null : tier);
                setOpen(false);
              }}
            >
              <span className="theme-swatch" data-rank={tier} aria-hidden="true" />
              <span className="theme-menu-text">
                <strong>{label(tier)}</strong>
                <small>{tier === rank ? "Your rank · upgrades with you" : `${label(tier)} sky`}</small>
              </span>
              {tier === current && <span className="theme-menu-check" aria-hidden="true">✓</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
