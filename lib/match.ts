import { and, asc, desc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { getDb } from "@/db";
import { matches, users } from "@/db/schema";
import { pulseIsLiquidated, pulsePositionsPnl, type PulsePosition } from "@/lib/pulse";
import { getRecentTrades, getSpotPrice, productForMarket } from "@/lib/spotPrice";
import { creditPayout } from "@/lib/balance";
import { LADDER_GAP } from "@/app/lib/rank";
import { addMarketTotalsSql, addTotalsSql, marketTotalsFor, seatsFrom, totalsFor } from "@/lib/arenaTotals";

export type MatchRow = typeof matches.$inferSelect;
export type MatchStatus = "open" | "predict" | "countdown" | "settled";

/**
 * How stale a heartbeat may get before a player counts as gone. Only gates
 * matchmaking/listing of `open` matches and the "opponent disconnected" notice
 * during `predict` — once the round starts, the match settles without either.
 */
export const PRESENCE_MS = 8000;

/** Cutoff for "seen recently", on the app-server clock (all writes use it too). */
export const presenceCutoff = () => new Date(Date.now() - PRESENCE_MS);

/**
 * SQL twin of app/lib/rank.ts ladderGap: an open match whose host sits within
 * the gap its wait has earned of ladder position `me`. Wait is measured on the
 * app-server clock, like presence. Rows without a ladder never match.
 */
export function withinLadderGap(me: number) {
  const now = new Date().toISOString();
  const waitedSeconds = sql`extract(epoch from (${now}::timestamptz - ${matches.createdAt}))`;
  const earned = sql`${LADDER_GAP.base}::int + floor(greatest(0, ${waitedSeconds}) / ${LADDER_GAP.widenEverySeconds}::int)`;
  return sql`(${matches.ladder} is not null and abs(${matches.ladder} - ${me}::int) <= least(${LADDER_GAP.max}::int, ${earned}))`;
}

/** Nearest ladder position first, for ordering matchmaking candidates. */
export const ladderDistance = (me: number) => sql`abs(${matches.ladder} - ${me}::int)`;

export const isFresh = (seen: Date | null) =>
  seen !== null && Date.now() - seen.getTime() < PRESENCE_MS;

export const roleOf = (row: MatchRow, playerId: string): 1 | 2 | null =>
  row.player1Id === playerId ? 1 : row.player2Id === playerId ? 2 : null;

export const deadlineOf = (row: MatchRow): number | null =>
  row.roundStartAt === null
    ? null
    : row.roundStartAt.getTime() + row.timerSeconds * 1000;

/** Pulse's automatic pre-round countdown, stamped when the second player joins. */
export const PULSE_START_SECONDS = 5;
/** Longest round timer a match can be created with (app/api/match/find-or-create). */
export const MAX_ROUND_SECONDS = 3600;

export const lockDeadlineOf = (row: MatchRow): number | null =>
  row.predictStartAt === null
    ? null
    : row.predictStartAt.getTime() + PULSE_START_SECONDS * 1000;

export const pulsePositionsFor = (row: MatchRow, role: 1 | 2): PulsePosition[] =>
  (role === 1 ? row.pulsePositions1 : row.pulsePositions2) ?? [];

const pulseRealizedFor = (row: MatchRow, role: 1 | 2) =>
  (role === 1 ? row.pulseRealizedPnl1 : row.pulseRealizedPnl2) ?? 0;

/** Compare-and-swap guard: this role's positions are still what `row` read. */
/**
 * The guarded match UPDATE (`set` where `where`), returning the new row or
 * undefined when the guard missed. With `opened`, the same statement also
 * adds that position to the user's running Pulse totals (users.pulsePositions
 * / pulseLeverageTotal / pulseShorts) — only if the match UPDATE landed, so a
 * lost compare-and-swap never counts. House bots have no users row: no-op.
 */
export async function updateMatchCountingTrade(
  set: PgUpdateSetSource<typeof matches>,
  where: SQL | undefined,
  opened: { userId: string; position: PulsePosition } | null,
): Promise<MatchRow | undefined> {
  const db = getDb();
  const update = db.update(matches).set(set).where(where).returning();
  if (!opened) return (await update)[0];
  const updated = db.$with("updated").as(update);
  const tally = db.$with("tally").as(
    db
      .update(users)
      .set({
        pulsePositions: sql`${users.pulsePositions} + 1`,
        pulseLeverageTotal: sql`${users.pulseLeverageTotal} + ${opened.position.leverage}`,
        pulseShorts: sql`${users.pulseShorts} + ${opened.position.side === "short" ? 1 : 0}`,
      })
      .where(and(eq(users.id, opened.userId), sql`exists (select 1 from ${updated})`))
      .returning({ id: users.id }),
  );
  return (await db.with(updated, tally).select().from(updated))[0];
}

export const pulsePositionsUnchanged = (row: MatchRow, role: 1 | 2) => {
  const column = role === 1 ? matches.pulsePositions1 : matches.pulsePositions2;
  const value = role === 1 ? row.pulsePositions1 : row.pulsePositions2;
  return value === null ? isNull(column) : sql`${column} = ${JSON.stringify(value)}::jsonb`;
};

export async function findMatch(id: string): Promise<MatchRow | null> {
  const [row] = await getDb().select().from(matches).where(eq(matches.id, id));
  return row ?? null;
}

/**
 * Reads the row and stamps the caller's heartbeat in one statement — the poll
 * endpoint is the only heartbeat there is, so presence costs no extra request.
 * `neon-http` sends one HTTP round trip per statement, hence the CASE rather
 * than a read followed by a role-specific write.
 */
export async function touchAndRead(
  id: string,
  playerId: string,
): Promise<MatchRow | null> {
  // Raw `sql` params bypass the column's mapper, so the instant is spelled out
  // and cast explicitly rather than left to the driver's Date coercion.
  const now = sql`${new Date().toISOString()}::timestamptz`;
  const [row] = await getDb()
    .update(matches)
    .set({
      player1LastSeen: sql`CASE WHEN ${matches.player1Id} = ${playerId} THEN ${now} ELSE ${matches.player1LastSeen} END`,
      player2LastSeen: sql`CASE WHEN ${matches.player2Id} = ${playerId} THEN ${now} ELSE ${matches.player2LastSeen} END`,
    })
    .where(eq(matches.id, id))
    .returning();
  return row ?? null;
}

/**
 * Starts the round once the 5-second pre-round countdown has passed, dated to
 * the deadline, even with no positions. Lazy and idempotent, the same shape as
 * `settleIfDue`: every poll may call it, exactly one guarded UPDATE lands.
 */
export async function expireLocksIfDue(row: MatchRow): Promise<MatchRow> {
  if (row.status !== "predict") return row;
  const deadline = lockDeadlineOf(row);
  if (deadline === null || Date.now() < deadline) return row;

  const [started] = await getDb()
    .update(matches)
    .set({ status: "countdown", roundStartAt: new Date(deadline) })
    .where(and(eq(matches.id, row.id), eq(matches.status, "predict")))
    .returning();
  return started ?? (await findMatch(row.id)) ?? row;
}

/**
 * Stops out every open position whose liquidation price a trade touched
 * between its fill and the round deadline: it closes at exactly −stake, so a
 * balance can reach $0 but never go below. Runs before settlement and before
 * every action, lazily off the polls like the other deadlines.
 */
export async function liquidateIfDue(row: MatchRow): Promise<MatchRow> {
  if (row.status !== "countdown") return row;
  const positions1 = pulsePositionsFor(row, 1);
  const positions2 = pulsePositionsFor(row, 2);
  if (positions1.length === 0 && positions2.length === 0) return row;
  const product = productForMarket(row.market);
  const tape = product ? await getRecentTrades(product) : null;
  if (!tape) return row;

  const deadline = deadlineOf(row) ?? Infinity;
  const newest = tape[tape.length - 1].t;
  const touched = (position: PulsePosition) =>
    tape.some((trade) =>
      trade.t >= (position.openedAt ?? newest) && trade.t <= deadline && pulseIsLiquidated(position, trade.p));
  const stopOut = (positions: PulsePosition[], realized: number) => {
    const hit = positions.filter(touched);
    return {
      hit: hit.length,
      positions: positions.filter((position) => !hit.includes(position)),
      realized: realized - hit.reduce((total, position) => total + position.stake, 0),
    };
  };
  const side1 = stopOut(positions1, pulseRealizedFor(row, 1));
  const side2 = stopOut(positions2, pulseRealizedFor(row, 2));
  if (side1.hit === 0 && side2.hit === 0) return row;

  const [updated] = await getDb()
    .update(matches)
    .set({
      ...(side1.hit > 0 ? { pulsePositions1: side1.positions, pulseRealizedPnl1: side1.realized } : {}),
      ...(side2.hit > 0 ? { pulsePositions2: side2.positions, pulseRealizedPnl2: side2.realized } : {}),
    })
    .where(and(
      eq(matches.id, row.id),
      eq(matches.status, "countdown"),
      pulsePositionsUnchanged(row, 1),
      pulsePositionsUnchanged(row, 2),
    ))
    .returning();
  // No row back = a concurrent trade moved the positions; the next poll rechecks.
  return updated ?? (await findMatch(row.id)) ?? row;
}

/**
 * Settles a match whose deadline has passed. Idempotent and race-safe: the
 * guarded UPDATE lands once no matter how many polls notice at the same time.
 * A price-source outage leaves the row in `countdown` so the next poll retries.
 */
export async function settleIfDue(row: MatchRow): Promise<MatchRow> {
  if (row.status !== "countdown") return row;
  const deadline = deadlineOf(row);
  if (deadline === null || Date.now() < deadline) return row;

  const product = productForMarket(row.market);
  if (!product) return row;
  const spot = await getSpotPrice(product);
  if (!spot) return row;

  const positions1 = pulsePositionsFor(row, 1);
  const positions2 = pulsePositionsFor(row, 2);
  // Treat the round deadline as a market close for every remaining
  // position. Clearing the arrays releases their reserved stakes, while
  // carrying the final P&L into realized keeps the balance settled.
  const profit1 = pulseRealizedFor(row, 1) + pulsePositionsPnl(positions1, spot.price);
  const profit2 = pulseRealizedFor(row, 2) + pulsePositionsPnl(positions2, spot.price);
  const winner = profit1 === profit2 ? "tie" : profit1 > profit2 ? "1" : "2";
  const db = getDb();
  const updated = db.$with("updated").as(
    db
      .update(matches)
      .set({
        status: "settled",
        finalPrice: spot.price,
        winner,
        pulsePositions1: [],
        pulsePositions2: [],
        pulseRealizedPnl1: profit1,
        pulseRealizedPnl2: profit2,
        pulseProfit1: profit1,
        pulseProfit2: profit2,
        counted: true,
      })
      .where(and(eq(matches.id, row.id), eq(matches.status, "countdown")))
      .returning(),
  );
  // Same statement: add both seats to the lifetime tallies (lib/arenaTotals.ts),
  // only if this UPDATE won the guard — a round counts exactly once.
  const seats = db.$with("seats", { userId: sql<string>`user_id` }).as(seatsFrom(sql.raw(`"updated"`)));
  const totals = db.$with("totals", { one: sql<number>`one` }).as(addTotalsSql(sql.raw(`"seats"`)));
  const marketTotals = db.$with("market_totals", { one: sql<number>`one` }).as(addMarketTotalsSql(sql.raw(`"seats"`)));
  const [settled] = await db.with(updated, seats, totals, marketTotals).select().from(updated);
  // No row back = another request settled it first; its values win.
  return settled ?? (await findMatch(row.id)) ?? row;
}

/** Pays a settled match. The payout ledger makes repeated polls harmless. */
export async function settleFundsIfNeeded(row: MatchRow): Promise<void> {
  if (row.status !== "settled") return;
  if (!row.player1UserId || !row.player2UserId || !row.winner) return;

  if (row.winner === "tie") {
    await Promise.all([
      creditPayout(row.id, 1, row.player1UserId, row.wager),
      creditPayout(row.id, 2, row.player2UserId, row.wager),
    ]);
    return;
  }

  const winnerRole = row.winner === "1" ? 1 : 2;
  const winnerId = winnerRole === 1 ? row.player1UserId : row.player2UserId;
  await creditPayout(row.id, winnerRole, winnerId, row.wager * 2);
}

/** What one player is allowed to see. The opponent's positions stay hidden until the round starts. */
export type MatchView = {
  id: string;
  market: string;
  mode: string;
  wager: number;
  timerSeconds: number;
  status: MatchStatus;
  you: 1 | 2;
  opponentJoined: boolean;
  opponentPresent: boolean;
  /** End of the 5s pre-round countdown; null outside `predict`. */
  lockDeadlineAt: number | null;
  roundStartAt: number | null;
  deadlineAt: number | null;
  finalPrice: number | null;
  winner: "you" | "opponent" | "tie" | null;
  pulseYourPositions: PulsePosition[];
  pulseOpponentPositions: PulsePosition[] | null;
  pulseYourRealizedPnl: number;
  pulseOpponentRealizedPnl: number;
  pulseYourProfit: number | null;
  pulseOpponentProfit: number | null;
  /** Revealed only once settled, and only by the poll route (app/api/match/[id]/route.ts). */
  opponentName: string | null;
  /** Their @handle (stored form, no "@") when they're an account that picked one — the only opponents with a profile page. Same reveal rule. */
  opponentHandle: string | null;
  /** Lets the client correct for clock skew before running the countdown. */
  serverNow: number;
};

export function viewFor(row: MatchRow, you: 1 | 2): MatchView {
  // The opponent's positions go public as the round starts.
  const revealed = row.status === "countdown" || row.status === "settled";
  const oppLastSeen = you === 1 ? row.player2LastSeen : row.player1LastSeen;
  const pulseYourPositions = pulsePositionsFor(row, you);
  const pulseOpponentPositions = revealed
    ? pulsePositionsFor(row, you === 1 ? 2 : 1)
    : null;

  const winner =
    row.winner === null
      ? null
      : row.winner === "tie"
        ? ("tie" as const)
        : row.winner === String(you)
          ? ("you" as const)
          : ("opponent" as const);

  return {
    id: row.id,
    market: row.market,
    mode: row.mode,
    wager: row.wager,
    timerSeconds: row.timerSeconds,
    status: row.status as MatchStatus,
    you,
    opponentJoined: row.player2Id !== null,
    opponentPresent: row.botState?.role === (you === 1 ? 2 : 1) || isFresh(oppLastSeen),
    lockDeadlineAt: row.status === "predict" ? lockDeadlineOf(row) : null,
    roundStartAt: row.roundStartAt?.getTime() ?? null,
    deadlineAt: deadlineOf(row),
    finalPrice: row.finalPrice,
    winner,
    pulseYourPositions,
    pulseOpponentPositions,
    pulseYourRealizedPnl: pulseRealizedFor(row, you),
    pulseOpponentRealizedPnl: pulseRealizedFor(row, you === 1 ? 2 : 1),
    pulseYourProfit: you === 1 ? row.pulseProfit1 : row.pulseProfit2,
    pulseOpponentProfit: revealed
      ? you === 1
        ? row.pulseProfit2
        : row.pulseProfit1
      : null,
    opponentName: null,
    opponentHandle: null,
    serverNow: Date.now(),
  };
}

export const settledFor = (userId: string) =>
  and(eq(matches.status, "settled"), or(eq(matches.player1UserId, userId), eq(matches.player2UserId, userId)));

/** When a round was played: its start, else when the row was created. The order history, streaks and retention all use. */
export const playedAtSql = sql`coalesce(${matches.roundStartAt}, ${matches.createdAt})`;

/** `userId`'s seat in this row has been folded into their archive (lib/arenaArchive.ts). */
export const archivedFor = (userId: string) =>
  sql`((${matches.player1UserId} = ${userId} AND ${matches.archived1}) OR (${matches.player2UserId} = ${userId} AND ${matches.archived2}))`;

/** Settled rounds still counted from the row: lifetime reads add archiveFor() on top. */
export const liveFor = (userId: string) => and(settledFor(userId), sql`NOT ${archivedFor(userId)}`);

/** Newest-first (by played time) settled matches a Clerk user played in — the profile Matches tab. */
export async function settledMatchesFor(userId: string, limit = 20): Promise<MatchRow[]> {
  return getDb().select().from(matches).where(settledFor(userId)).orderBy(desc(playedAtSql), desc(matches.id)).limit(limit);
}

/** Lifetime W/L/T and net Embers across every settled match, not just the listed page. */
export type MatchRecord = { played: number; won: number; lost: number; tied: number; net: number };

export async function matchRecordFor(userId: string): Promise<MatchRecord> {
  // Tallied at settlement (lib/arenaTotals.ts): one primary-key read.
  const { played, won, tied, net } = await totalsFor(userId);
  return { played, won, lost: played - won - tied, tied, net };
}

/**
 * Per-market accuracy for the profile hero: a round counts as a call when
 * you finished it with non-zero P&L, and as right when that P&L was positive
 * (Pulse leverage/side are cleared at settlement, so P&L is what's left).
 */
export async function marketAccuracyFor(userId: string): Promise<{ market: string; right: number; calls: number }[]> {
  // Tallied at settlement (lib/arenaTotals.ts).
  return marketTotalsFor(userId);
}

/** How far back the profile P&L chart reaches (its longest range, 30D). */
export const PNL_SERIES_DAYS = 30;

/**
 * Settled rounds' P&L from the user's side over the last PNL_SERIES_DAYS,
 * oldest first, for the own profile's P&L chart (initial render and
 * GET /api/profile/pnl). `at` is when the round's P&L was locked in — its
 * deadline (round start + timer), or created_at for rows without a start.
 * Rounds with no recorded P&L are skipped.
 */
export async function pnlSeriesFor(userId: string, now = Date.now()): Promise<{ at: number; pnl: number }[]> {
  const profit = sql<number | null>`CASE WHEN ${matches.player1UserId} = ${userId} THEN ${matches.pulseProfit1} ELSE ${matches.pulseProfit2} END`;
  const endedAt = sql`coalesce(${matches.roundStartAt} + ${matches.timerSeconds} * interval '1 second', ${matches.createdAt})`;
  const since = new Date(now - PNL_SERIES_DAYS * 86_400_000).toISOString();
  const rows = await getDb()
    .select({ at: sql<number>`(extract(epoch from ${endedAt}) * 1000)::float8`, profit })
    .from(matches)
    .where(and(settledFor(userId), sql`${endedAt} >= ${since}::timestamptz`, sql`${profit} IS NOT NULL`))
    .orderBy(asc(endedAt));
  return rows.map((row) => ({ at: Number(row.at), pnl: Number(row.profit) }));
}

/** Settled matches by id that the user played in — pinned highlights, which may be older than the listed page. */
export async function settledMatchesByIds(userId: string, ids: string[]): Promise<MatchRow[]> {
  if (ids.length === 0) return [];
  return getDb().select().from(matches).where(and(inArray(matches.id, ids), settledFor(userId)));
}

/** One settled match from one player's side, safe to hand to the client. */
export type MatchHistoryEntry = {
  id: string;
  market: string;
  timerSeconds: number;
  wager: number;
  playedAt: number;
  result: "won" | "lost" | "tie";
  /** Embers back from the wager net of the stake: +wager won, −wager lost, 0 tie (settleFundsIfNeeded). */
  net: number;
  yourProfit: number | null;
  opponentProfit: number | null;
  opponentUserId: string | null;
};

export function historyEntryFor(row: MatchRow, userId: string): MatchHistoryEntry {
  const you = row.player1UserId === userId ? 1 : 2;
  const result = row.winner === "tie" ? "tie" : row.winner === String(you) ? "won" : "lost";
  return {
    id: row.id,
    market: row.market,
    timerSeconds: row.timerSeconds,
    wager: row.wager,
    playedAt: (row.roundStartAt ?? row.createdAt).getTime(),
    result,
    net: result === "won" ? row.wager : result === "lost" ? -row.wager : 0,
    yourProfit: you === 1 ? row.pulseProfit1 : row.pulseProfit2,
    opponentProfit: you === 1 ? row.pulseProfit2 : row.pulseProfit1,
    opponentUserId: you === 1 ? row.player2UserId : row.player1UserId,
  };
}

/** Reads `playerId` off a JSON body, rejecting the shapes routes can't act on. */
export async function readBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const body = await request.json();
    return typeof body === "object" && body !== null
      ? (body as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}
