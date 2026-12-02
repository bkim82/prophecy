// Rank points = an account's Ember balance (users.balance, read in
// lib/ranks.ts). This file is the pure math: points → tier
// (tierForStanding) → "<Tier> <Division>" (rankLabel).

// Rank labels are "<Tier> <Division>" ("Gold II") or a bare tier ("Oracle").
// Tiers climb bronze → oracle; divisions count UP, so Gold III outranks
// Gold II outranks Gold I. A bare tier sorts below every division of it.
// Each tier keys a [data-room]/[data-rank] colour set in globals.css and a
// door style in the Sanctum entry gate.
export const RANK_TIERS = ["bronze", "silver", "gold", "platinum", "diamond", "oracle"] as const;
export type RankTier = (typeof RANK_TIERS)[number];
export type RoomId = RankTier;
export const isRoomId = (v: unknown): v is RoomId => RANK_TIERS.includes(v as RoomId);

// New accounts start in Bronze (1,000 Embers = Bronze III). Silver →
// Platinum are points alone. Diamond and Oracle also need a "top X%"
// standing, a career match count, and (Oracle) a win rate over the last
// RECENT_MATCHES — miss any of those and you hold the tier below, e.g.
// 9,000 points outside the top 10% stays Platinum. (Gated: see
// RANK_EXTRA_REQUIREMENTS below.)
type TierRequirement = { minPoints: number; topPct?: number; minMatches?: number; minRecentWinRate?: number };

export const RECENT_MATCHES = 50;

const FULL_TIER_REQUIREMENTS: Record<RankTier, TierRequirement> = {
  bronze: { minPoints: 0 },
  silver: { minPoints: 1500 },
  gold: { minPoints: 2500 },
  platinum: { minPoints: 4000 },
  diamond: { minPoints: 7500, topPct: 10, minMatches: 100 },
  oracle: { minPoints: 15000, topPct: 1, minMatches: 200, minRecentWinRate: 55 },
};

// Diamond/Oracle's extras (top X%, round count, win rate) only apply with
// NEXT_PUBLIC_RANK_EXTRA_REQUIREMENTS=true. Off by default while there are
// too few accounts for "top 1%" to mean anything, so every tier is points
// alone. NEXT_PUBLIC_ so the ranks carousel (client) agrees with the server;
// build-time, needs a redeploy to toggle.
export const RANK_EXTRA_REQUIREMENTS = process.env.NEXT_PUBLIC_RANK_EXTRA_REQUIREMENTS === "true";

export const TIER_REQUIREMENTS: Record<RankTier, TierRequirement> = RANK_EXTRA_REQUIREMENTS
  ? FULL_TIER_REQUIREMENTS
  : (Object.fromEntries(
      Object.entries(FULL_TIER_REQUIREMENTS).map(([tier, { minPoints }]) => [tier, { minPoints }]),
    ) as Record<RankTier, TierRequirement>);

// topPct: 0 = best player, 100 = worst; recentWinRate: % won of the last
// RECENT_MATCHES. Percent edges are inclusive (exactly top 1% is Oracle).
export type TierStanding = { points: number; topPct: number; matches: number; recentWinRate: number };

export function tierForStanding(s: TierStanding): RankTier {
  for (const tier of [...RANK_TIERS].reverse()) {
    const req = TIER_REQUIREMENTS[tier];
    if (
      s.points >= req.minPoints &&
      s.topPct <= (req.topPct ?? 100) &&
      s.matches >= (req.minMatches ?? 0) &&
      s.recentWinRate >= (req.minRecentWinRate ?? 0)
    ) return tier;
  }
  return "bronze";
}
const DIVISIONS = ["I", "II", "III", "IV", "V"]; // low → high

// Labels use three divisions per tier: the tier's point band
// [minPoints, next tier's minPoints) split in thirds. A player held below a
// tier by its other requirements (9,000 pts outside the top 10%) tops out at
// III of the tier they hold. Oracle has no ceiling, so its divisions are
// fixed ORACLE_DIVISION_POINTS-wide bands from 15,000.
const EARNED_DIVISIONS = 3;
const ORACLE_DIVISION_POINTS = 5000;

export function divisionFor(tier: RankTier, points: number): string {
  const min = TIER_REQUIREMENTS[tier].minPoints;
  const next = RANK_TIERS[RANK_TIERS.indexOf(tier) + 1];
  const width = next ? (TIER_REQUIREMENTS[next].minPoints - min) / EARNED_DIVISIONS : ORACLE_DIVISION_POINTS;
  const index = Math.floor(Math.max(0, points - min) / width);
  return DIVISIONS[Math.min(EARNED_DIVISIONS - 1, index)];
}

/** A standing's full rank label, e.g. "Gold II". */
export function rankLabel(s: TierStanding): string {
  const tier = tierForStanding(s);
  return `${tier.charAt(0).toUpperCase()}${tier.slice(1)} ${divisionFor(tier, s.points)}`;
}

// "Gold II" -> "gold". Drives data-rank, which keys the tier color tokens and
// rank-badge styles in app/globals.css.
export function rankTier(rank?: string): RankTier | undefined {
  const tier = rank?.split(" ")[0].toLowerCase();
  return RANK_TIERS.find((t) => t === tier);
}

// "Gold II" -> "gold"; anything unparseable is Bronze, where every account
// starts. Picks a queued bot's skill band; pairing itself uses ladderPosition.
export function tierForRank(rank?: string | null): RankTier {
  return rankTier(rank ?? undefined) ?? "bronze";
}

// Matchmaking's distance unit: one step per earned division, so the ladder
// runs Bronze I = 0 … Bronze III = 2, Silver I = 3 … Oracle III = 17. A bare
// tier ("Oracle") sits at its I; unparseable ranks are Bronze I.
export function ladderPosition(rank?: string | null): number {
  const [tierWord = "", division = ""] = (rank ?? "").split(" ");
  const tier = Math.max(0, RANK_TIERS.indexOf(tierWord.toLowerCase() as RankTier));
  const div = Math.max(0, DIVISIONS.indexOf(division));
  return tier * EARNED_DIVISIONS + Math.min(EARNED_DIVISIONS - 1, div);
}

// Play pairs anyone within LADDER_GAP.base divisions at once (Bronze III ↔
// Silver I), widening by one every LADDER_GAP.widenEverySeconds the host has
// waited, up to LADDER_GAP.max (one full tier). Widening is quick because a
// lonely queue gets a house bot after 3–9s (lib/bots.ts JOIN_DELAY_MS).
export const LADDER_GAP = { base: 1, widenEverySeconds: 3, max: 3 } as const;

/** Widest ladder distance a queue that has waited `waitedMs` will accept. */
export function ladderGap(waitedMs: number): number {
  const widened = LADDER_GAP.base + Math.floor(Math.max(0, waitedMs) / 1000 / LADDER_GAP.widenEverySeconds);
  return Math.min(LADDER_GAP.max, widened);
}

export function rankScore(rank: string): number {
  const [tierWord = "", division = ""] = rank.split(" ");
  const tier = RANK_TIERS.indexOf(tierWord.toLowerCase() as RankTier);
  return tier * 10 + DIVISIONS.indexOf(division) + 1;
}

// The rank of anyone without a `users` row (house bots) or signed out.
// (app/lib/rooms.ts ROOM.subrank separately assumes "Oracle II" for Sanctum.)
export const VIEWER_RANK = "Bronze I";

// A profile's portfolio is visible to viewers at or above that profile's rank.
export function canViewPortfolio(profileRank: string, viewerRank: string = VIEWER_RANK): boolean {
  return rankScore(viewerRank) >= rankScore(profileRank);
}

// Challenge gate: you can challenge anyone at most one tier above your own.
// Tiers only — divisions don't matter, so any Silver can challenge any Gold
// but no Platinum, and an Oracle can challenge everyone. Checked again on the
// server when a challenge is sent (app/profile/challengeActions.ts).
const tierIndex = (rank: string) => {
  const tier = rankTier(rank);
  return tier ? RANK_TIERS.indexOf(tier) : -1;
};

export function canChallenge(targetRank: string, viewerRank: string = VIEWER_RANK): boolean {
  const target = tierIndex(targetRank);
  const viewer = tierIndex(viewerRank);
  return target >= 0 && viewer >= 0 && target <= viewer + 1;
}

// The lowest tier that may challenge `targetRank` ("Oracle" -> "Diamond"),
// for the locked button's explanation.
export function challengeTierNeeded(targetRank: string): string {
  const tier = RANK_TIERS[Math.max(0, tierIndex(targetRank) - 1)];
  return tier.charAt(0).toUpperCase() + tier.slice(1);
}

// ---------- Progress toward the next rank (Arena rank bar + ranks carousel) ----------

const tierName = (tier: RankTier) => `${tier.charAt(0).toUpperCase()}${tier.slice(1)}`;

/** Points where each earned division of `tier` starts, [I, II, III], rounded up to whole Embers (divisionFor's edges). */
export function divisionFloors(tier: RankTier): number[] {
  const min = TIER_REQUIREMENTS[tier].minPoints;
  const next = RANK_TIERS[RANK_TIERS.indexOf(tier) + 1];
  const width = next ? (TIER_REQUIREMENTS[next].minPoints - min) / EARNED_DIVISIONS : ORACLE_DIVISION_POINTS;
  return Array.from({ length: EARNED_DIVISIONS }, (_, i) => Math.ceil(min + width * i));
}

/** The non-point requirements a tier adds ("Top 10%", "100 rounds", …); empty for Bronze–Platinum. */
export function tierExtraRequirements(tier: RankTier): string[] {
  const req = TIER_REQUIREMENTS[tier];
  return [
    req.topPct !== undefined ? `Top ${req.topPct}%` : null,
    req.minMatches !== undefined ? `${req.minMatches} rounds` : null,
    req.minRecentWinRate !== undefined ? `${req.minRecentWinRate}% won of last ${RECENT_MATCHES}` : null,
  ].filter((note): note is string => note !== null);
}

export type RankProgress = {
  tier: RankTier;
  /** Where the current division starts. */
  floor: number;
  /** The next rank up and the points it starts at; null at the top (Oracle III). */
  next: { rank: string; at: number; tier: RankTier } | null;
  /** 0–1 across [floor, next.at); 1 at the top. */
  fraction: number;
  /** Points still needed for `next` (0 when only non-point requirements remain). */
  toGo: number;
  /** Points are there but the next tier's other requirements aren't (e.g. Platinum III at 9,000 outside the top 10%). */
  heldBy: string[];
};

/**
 * Progress from the rank label shown and the account's points. Unparseable labels read as Bronze I.
 */
export function rankProgress(rank: string, points: number): RankProgress {
  const tier = tierForRank(rank);
  const division = Math.min(EARNED_DIVISIONS - 1, Math.max(0, DIVISIONS.indexOf(rank.split(" ")[1] ?? "")));
  const floors = divisionFloors(tier);
  const floor = floors[division];
  const nextTier = RANK_TIERS[RANK_TIERS.indexOf(tier) + 1];
  const next =
    division < EARNED_DIVISIONS - 1
      ? { rank: `${tierName(tier)} ${DIVISIONS[division + 1]}`, at: floors[division + 1], tier }
      : nextTier
        ? { rank: `${tierName(nextTier)} I`, at: TIER_REQUIREMENTS[nextTier].minPoints, tier: nextTier }
        : null;
  if (!next) return { tier, floor, next, fraction: 1, toGo: 0, heldBy: [] };
  const toGo = Math.max(0, next.at - points);
  const fraction = Math.min(1, Math.max(0, (points - floor) / (next.at - floor)));
  const heldBy = toGo === 0 && next.tier !== tier ? tierExtraRequirements(next.tier) : [];
  return { tier, floor, next, fraction, toGo, heldBy };
}

export type TierRelation = "yours" | "cleared" | "locked";

/** One marker on the ranks carousel's division track: I/II/III of the viewed tier, or the next tier's I (`next`). */
export type TrackMarker = {
  numeral: string;
  /** "Bronze III", "Silver I". */
  rankName: string;
  /** Embers the division starts at. */
  at: number;
  /** Oracle III has no ceiling, so its label reads "25,000+". */
  orMore: boolean;
  state: "reached" | "current" | "todo" | "next";
};

export type TierView = {
  tier: RankTier;
  name: string;
  relation: TierRelation;
  /** Inside the emblem: your division numeral on your tier, else the tier's first letter. */
  emblemText: string;
  /** "You are Bronze III" / "Cleared" / "Locked". */
  eyebrow: string;
  /** "500 embers to Silver I" / "Top of the ladder" / "You passed this tier" / "2,000 embers to unlock". */
  status: string;
  /** I, II, III + the next tier's I (none after Oracle), evenly spaced. */
  markers: TrackMarker[];
  /** 0–1 along the track; each gap fills (points − start) / (end − start). */
  fill: number;
  /** The ember dot's 0–1 spot, only on your own tier. */
  you: number | null;
  /** Non-point requirements (Diamond/Oracle). */
  extra: string[];
};

const embersText = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "ember" : "embers"}`;
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/**
 * The ranks carousel's view of one tier for a viewer holding `rank` with
 * `points` Embers. Your tier comes from the label (a tier held
 * back by Diamond/Oracle requirements read as shown); points only place you
 * within it.
 */
export function tierView(tier: RankTier, rank: string, points: number): TierView {
  const progress = rankProgress(rank, points);
  const yourIndex = RANK_TIERS.indexOf(progress.tier);
  const index = RANK_TIERS.indexOf(tier);
  const relation: TierRelation = index < yourIndex ? "cleared" : index > yourIndex ? "locked" : "yours";
  const yourDivision = divisionFloors(progress.tier).indexOf(progress.floor);
  const name = tierName(tier);
  const nextTier = RANK_TIERS[index + 1];
  const floors = divisionFloors(tier);
  const markers: TrackMarker[] = floors.map((at, i) => ({
    numeral: DIVISIONS[i],
    rankName: `${name} ${DIVISIONS[i]}`,
    at,
    orMore: !nextTier && i === floors.length - 1,
    state: relation === "cleared" || (relation === "yours" && i < yourDivision) ? "reached" : relation === "yours" && i === yourDivision ? "current" : "todo",
  }));
  if (nextTier) markers.push({ numeral: DIVISIONS[0], rankName: `${tierName(nextTier)} I`, at: TIER_REQUIREMENTS[nextTier].minPoints, orMore: false, state: "next" });

  const gaps = markers.length - 1;
  let walked = 0;
  for (let i = 0; i < gaps; i++) walked += clamp01((points - markers[i].at) / (markers[i + 1].at - markers[i].at));
  // A hand-granted rank can sit above its points; never draw you below your own division.
  const fill = relation === "cleared" ? 1 : relation === "locked" ? 0 : Math.max(walked, yourDivision) / gaps;

  const extra = tierExtraRequirements(tier);
  const needs = (reqs: string[]) => reqs.join(" · ").toLowerCase();
  let status: string;
  if (relation === "cleared") status = "You passed this tier";
  else if (relation === "locked") {
    const toGo = Math.max(0, TIER_REQUIREMENTS[tier].minPoints - points);
    status = toGo === 0 && extra.length ? `Needs ${needs(extra)} to unlock` : `${embersText(toGo)} to unlock`;
  } else if (!progress.next) status = "Top of the ladder";
  else if (progress.heldBy.length) status = `${progress.next.rank} also needs ${needs(progress.heldBy)}`;
  else status = `${embersText(progress.toGo)} to ${progress.next.rank}`;

  return {
    tier,
    name,
    relation,
    emblemText: relation === "yours" ? DIVISIONS[yourDivision] : name.charAt(0),
    eyebrow: relation === "yours" ? `You are ${name} ${DIVISIONS[yourDivision]}` : relation === "cleared" ? "Cleared" : "Locked",
    status,
    markers,
    fill,
    you: relation === "yours" ? fill : null,
    extra,
  };
}
