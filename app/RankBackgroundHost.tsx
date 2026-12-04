"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useAppAuth } from "./auth/AuthProvider";
import { tierForRank, type RankTier } from "./lib/rank";
import { RankBackground } from "./RankBackground";
import { skyForRank, useSkyChoice } from "./skyChoice";

// The one rank-tiered sky (app/RankBackground.tsx), mounted once in
// app/layout.tsx. It only runs while a Pulse surface or a profile page is on
// screen (the Arena lobby, the match screen, the tutorial, /profile,
// /profile/[handle] and /welcome): each renders <RankSky />, which registers here.
// Everywhere else the canvas is unmounted, so the feed and the light theme
// keep their own opaque backgrounds and no animation loop runs behind them.

type Surface = { calm: boolean };
const surfaces = new Map<symbol, Surface>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

// Navigating lobby -> match unmounts one surface and mounts the next; holding
// the old registration briefly keeps the canvas (and its scene) alive across
// the swap instead of tearing it down and rebuilding.
const RELEASE_MS = 400;
const releases = new Map<symbol, number>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** "off" | "on" | "calm": a primitive, so useSyncExternalStore sees stable snapshots. */
type SkyState = "off" | "on" | "calm";
function snapshot(): SkyState {
  if (surfaces.size === 0) return "off";
  for (const surface of surfaces.values()) if (surface.calm) return "calm";
  return "on";
}
const serverSnapshot = (): SkyState => "off";

/**
 * Marks a Pulse surface: while mounted, the rank sky shows behind it.
 * `calm` (a live round: timer running or a position open) quiets the sky.
 */
export function RankSky({ calm = false }: { calm?: boolean }) {
  const [id] = useState(() => Symbol("rank-sky"));
  useEffect(() => {
    // Re-registering (a calm change, or StrictMode's remount) cancels the pending release.
    window.clearTimeout(releases.get(id));
    releases.delete(id);
    surfaces.set(id, { calm });
    emit();
    return () => {
      // A surface on its way out never holds the sky calm.
      surfaces.set(id, { calm: false });
      releases.set(id, window.setTimeout(() => {
        releases.delete(id);
        surfaces.delete(id);
        emit();
      }, RELEASE_MS));
    };
  }, [id, calm]);
  return null;
}

const MOBILE_QUERY = "(max-width: 768px)";
function subscribeMobile(listener: () => void) {
  const query = window.matchMedia(MOBILE_QUERY);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

// Phones: the match screen's top-right corner is the Sibyl pill, so the
// planet sits in the one clear band during play: right of the price readout,
// between the tug-of-war meter and the chart (.lg-readout, ~178-289px from
// the top on every phone, app/pulse-glass.css). That band is fixed in pixels,
// so the centre is pinned in pixels too; a height fraction would slide it
// onto the duel row on short phones and into the chart on tall ones.
const PHONE_PLANET_CENTER_PX = 234;
/** Viewport height on phones, 0 on desktop: one primitive snapshot for both. */
function phoneHeight() {
  return window.matchMedia(MOBILE_QUERY).matches ? window.innerHeight : 0;
}
function subscribePhoneHeight(listener: () => void) {
  window.addEventListener("resize", listener);
  const stop = subscribeMobile(listener);
  return () => {
    window.removeEventListener("resize", listener);
    stop();
  };
}

/** Planet placement for the viewport: top-right, clear of the price, the status bars and Long/Short. */
export function useSkyPlacement() {
  const phone = useSyncExternalStore(subscribePhoneHeight, phoneHeight, () => 0);
  return phone
    // Pushed past the right edge so the body stays clear of a long price ("104,318.42").
    ? { planetScale: 0.7, planetX: 0.95, planetY: PHONE_PLANET_CENTER_PX / phone }
    : { planetScale: 1, planetX: 0.9, planetY: 0.16 };
}

// Last fetched tier, kept across host re-renders and surface swaps so a
// navigation never flashes Bronze before the real rank comes back.
let lastTier: RankTier | null = null;
// Last tier the sky showed. The canvas is off on the result screen, where a
// rank-up is first fetched; remounting from this tier replays the crossfade
// into the new sky on the next Pulse surface.
let lastShown: RankTier | null = null;

export function RankBackgroundHost() {
  const sky = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const placement = useSkyPlacement();
  const { isLoaded, isSignedIn } = useAppAuth();
  const choice = useSkyChoice();
  const [fetched, setFetched] = useState<RankTier | null>(lastTier);
  const active = sky !== "off";
  const calm = sky === "calm";

  // The viewer's rank, as their profile shows it (GET /api/rank). Re-read on
  // activation, on sign-in, and whenever a live round ends: a settled round
  // moves the balance, and a rank-up should crossfade the sky right there.
  useEffect(() => {
    if (!active || calm || !isSignedIn) return;
    let cancelled = false;
    fetch("/api/rank", { cache: "no-store" })
      .then((res) => (res.ok ? (res.json() as Promise<{ rank?: string }>) : null))
      .then((data) => {
        if (cancelled) return;
        lastTier = tierForRank(data?.rank);
        setFetched(lastTier);
      })
      .catch(() => {
        if (cancelled) return;
        // Keep a rank we already know; a first failure falls back to Bronze.
        lastTier ??= "bronze";
        setFetched(lastTier);
      });
    return () => {
      cancelled = true;
    };
  }, [active, calm, isSignedIn]);

  // Signed out: no sky, just the plain Obsidian background. Signed in: wait for
  // auth and the real rank rather than crossfading up from Bronze on every load.
  // The header picker (app/SkyPicker.tsx) can swap in any tier at or below it.
  const rank: RankTier | null = isLoaded && isSignedIn && fetched ? skyForRank(choice, fetched) : null;
  const visible = active && rank !== null;
  useEffect(() => {
    if (visible) lastShown = rank;
  }, [visible, rank]);
  if (!visible) return null;

  return (
    <RankBackground
      className="rank-sky"
      rank={rank}
      initialRank={lastShown ?? rank}
      calm={calm}
      {...placement}
    />
  );
}
