"use client";

import { useSyncExternalStore } from "react";
import { RANK_TIERS, isRoomId, type RankTier } from "./lib/rank";

// The viewer's chosen rank sky (header picker: app/SkyPicker.tsx; drawn by
// app/RankBackgroundHost.tsx). Per-browser, in localStorage. No stored choice
// means "follow my rank", so the sky still upgrades on a rank-up. A stored
// tier above the viewer's rank (e.g. after a demotion) is clamped down to it.
const SKY_STORAGE_KEY = "sky";
const listeners = new Set<() => void>();

function read(): RankTier | null {
  try {
    const value = localStorage.getItem(SKY_STORAGE_KEY);
    return isRoomId(value) ? value : null;
  } catch {
    return null;
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Another tab changed it.
  const onStorage = (event: StorageEvent) => {
    if (event.key === SKY_STORAGE_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** The stored sky choice, or null = follow the viewer's rank. */
export function useSkyChoice(): RankTier | null {
  return useSyncExternalStore(subscribe, read, () => null);
}

/** null clears the choice (follow rank). */
export function setSkyChoice(next: RankTier | null) {
  try {
    if (next) localStorage.setItem(SKY_STORAGE_KEY, next);
    else localStorage.removeItem(SKY_STORAGE_KEY);
  } catch {}
  listeners.forEach((listener) => listener());
}

/** The sky to draw: the choice if it's at or below `rank`, else `rank`. */
export function skyForRank(choice: RankTier | null, rank: RankTier): RankTier {
  if (!choice) return rank;
  return RANK_TIERS.indexOf(choice) <= RANK_TIERS.indexOf(rank) ? choice : rank;
}
