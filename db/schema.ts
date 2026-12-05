import {
  pgTable,
  text,
  integer,
  bigint,
  boolean,
  timestamp,
  doublePrecision,
  jsonb,
  check,
  index,
  numeric,
  primaryKey,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type { PulsePosition } from "@/lib/pulse";
import type { BotState } from "@/lib/bots";

export const users = pgTable("users", {
  id: text("id").primaryKey(), // Clerk during transition; stable CDP end-user id after reset
  balance: integer("balance").notNull().default(1000),
  // Running totals over every Pulse position this user ever opened — no
  // per-trade rows: average leverage = pulseLeverageTotal ÷ pulsePositions,
  // short share = pulseShorts ÷ pulsePositions. Bumped atomically with the
  // guarded match UPDATE that opens the position (lib/match.ts
  // updateMatchCountingTrade); read by lib/activity.ts. Zero for trades from
  // before db/pulse-trade-stats.sql (settlement had already discarded them).
  pulsePositions: integer("pulse_positions").notNull().default(0),
  pulseLeverageTotal: bigint("pulse_leverage_total", { mode: "number" }).notNull().default(0),
  pulseShorts: integer("pulse_shorts").notNull().default(0),
  // Nullable only while Clerk-backed rows coexist before the Phase 2 reset.
  smartAccountAddress: text("smart_account_address"),
  ownerAddress: text("owner_address"),
  walletChainId: integer("wallet_chain_id"),
  walletStatus: text("wallet_status"), // "active" | "locked" | "deleted"
  walletCreatedAt: timestamp("wallet_created_at", { withTimezone: true }),
  walletUpdatedAt: timestamp("wallet_updated_at", { withTimezone: true }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => [
  uniqueIndex("users_smart_account_address_unique").on(table.smartAccountAddress),
  // Rank standing: place = 1 + accounts with a higher balance (lib/ranks.ts).
  index("users_balance_idx").on(table.balance.desc()),
  check(
    "users_wallet_chain_id_base",
    sql`${table.walletChainId} IS NULL OR ${table.walletChainId} = 8453`,
  ),
  check(
    "users_wallet_status_valid",
    sql`${table.walletStatus} IS NULL OR ${table.walletStatus} IN ('active', 'locked', 'deleted')`,
  ),
]);

// Only the opaque token is sent to the browser. Its keyed hash is the primary
// key here, so a database read cannot be replayed as an application session.
export const appSessions = pgTable("app_sessions", {
  tokenHash: text("token_hash").primaryKey(),
  userId: text("user_id").notNull(),
  issuedAt: timestamp("issued_at", { withTimezone: true }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  idleExpiresAt: timestamp("idle_expires_at", { withTimezone: true }).notNull(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  ipHash: text("ip_hash"),
  userAgentHash: text("user_agent_hash"),
}, (table) => [
  index("app_sessions_user_id_idx").on(table.userId),
  index("app_sessions_expiry_idx").on(table.expiresAt),
  check("app_sessions_expiry_order", sql`${table.expiresAt} > ${table.issuedAt}`),
  check("app_sessions_idle_expiry_order", sql`${table.idleExpiresAt} > ${table.issuedAt}`),
]);

// Fixed-window request limits are claimed with one INSERT ... ON CONFLICT
// statement. Subjects are keyed hashes, never raw IP addresses or user ids.
export const requestRateLimits = pgTable("request_rate_limits", {
  scopeKey: text("scope_key").primaryKey(),
  windowStartedAt: timestamp("window_started_at", { withTimezone: true }).notNull(),
  count: integer("count").notNull(),
}, (table) => [
  check("request_rate_limits_positive_count", sql`${table.count} > 0`),
]);

// Durable embedded-wallet operations. Every amount is stored as an integer
// decimal string (numeric(78,0)); browser display values are never persisted.
export const transactionIntents = pgTable("transaction_intents", {
  id: text("id").primaryKey(),
  schemaVersion: integer("schema_version").notNull().default(1),
  userId: text("user_id").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  kind: text("kind").notNull(), // "send" | "swap"
  chainId: integer("chain_id").notNull(),
  smartAccountAddress: text("smart_account_address").notNull(),
  tokenIn: text("token_in").notNull(),
  tokenOut: text("token_out"),
  recipient: text("recipient").notNull(),
  inputAmount: numeric("input_amount", { precision: 78, scale: 0 }).notNull(),
  minimumOutputAmount: numeric("minimum_output_amount", { precision: 78, scale: 0 }),
  quoteProvider: text("quote_provider"),
  quoteId: text("quote_id"),
  quoteExpiresAt: timestamp("quote_expires_at", { withTimezone: true }),
  calls: jsonb("calls").$type<Array<{ to: string; value: string; data: string }>>().notNull(),
  normalizedCallHash: text("normalized_call_hash").notNull(),
  userOperationHash: text("user_operation_hash"),
  transactionHash: text("transaction_hash"),
  status: text("status").notNull().default("created"),
  failureCode: text("failure_code"),
  submissionClaimedAt: timestamp("submission_claimed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("transaction_intents_user_idempotency_unique")
    .on(table.userId, table.idempotencyKey),
  index("transaction_intents_user_created_idx").on(table.userId, table.createdAt),
  index("transaction_intents_reconcile_idx").on(table.status, table.updatedAt),
  check("transaction_intents_chain_base", sql`${table.chainId} = 8453`),
  check("transaction_intents_kind_valid", sql`${table.kind} IN ('send', 'swap')`),
  check(
    "transaction_intents_status_valid",
    sql`${table.status} IN ('created', 'confirmed_by_user', 'submitted', 'included', 'reverted', 'dropped', 'replaced', 'canceled')`,
  ),
  check("transaction_intents_input_positive", sql`${table.inputAmount} > 0`),
]);

// One guarded UPSERT increments raw sponsored value per user/token/day.
export const walletSpendCounters = pgTable("wallet_spend_counters", {
  scopeKey: text("scope_key").primaryKey(),
  userId: text("user_id").notNull(),
  tokenAddress: text("token_address").notNull(),
  dayStartedAt: timestamp("day_started_at", { withTimezone: true }).notNull(),
  rawAmount: numeric("raw_amount", { precision: 78, scale: 0 }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("wallet_spend_counters_user_day_idx").on(table.userId, table.dayStartedAt),
  check("wallet_spend_counters_nonnegative", sql`${table.rawAmount} >= 0`),
]);

// Security-relevant actions only; detail is deliberately small and excludes
// tokens, cookies, private material, full calldata, and provider responses.
export const walletAuditEvents = pgTable("wallet_audit_events", {
  id: text("id").primaryKey(),
  userId: text("user_id"),
  event: text("event").notNull(),
  targetId: text("target_id"),
  detail: jsonb("detail").$type<Record<string, string | number | boolean | null>>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("wallet_audit_events_user_created_idx").on(table.userId, table.createdAt),
]);

export const onrampOrders = pgTable("onramp_orders", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  smartAccountAddress: text("smart_account_address").notNull(),
  asset: text("asset").notNull(),
  providerOrderId: text("provider_order_id"),
  status: text("status").notNull().default("created"),
  providerUrl: text("provider_url"),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  transactionHash: text("transaction_hash"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("onramp_orders_user_created_idx").on(table.userId, table.createdAt),
  check(
    "onramp_orders_status_valid",
    sql`${table.status} IN ('created', 'pending', 'completed', 'failed', 'abandoned', 'refunded')`,
  ),
]);

export const matchPayouts = pgTable("match_payouts", {
  id: text("id").primaryKey(),
  matchId: text("match_id").notNull(),
  userId: text("user_id").notNull(),
  amount: integer("amount").notNull(),
}, (table) => [
  index("match_payouts_match_idx").on(table.matchId),
]);

// One row per networked match — the single source of truth for multiplayer
// Pulse rounds. `status` mirrors the client-side `Phase` vocabulary in docs/game-loop.md
// so the mental model is unchanged, only who owns it.
//   open --(p2 joins)--> predict --(5s pre-round countdown)--> countdown --(deadline)--> settled
// Player ids are anonymous per-browser UUIDs (app/lib/playerId.ts), not Clerk ids.
export const matches = pgTable("matches", {
  id: text("id").primaryKey(),
  market: text("market").notNull(), // "btc" | "eth" | "hype"
  mode: text("mode").notNull(), // "pulse"
  wager: integer("wager").notNull(),
  timerSeconds: integer("timer_seconds").notNull(),
  status: text("status").notNull().default("open"),
  player1Id: text("player1_id").notNull(),
  player2Id: text("player2_id"),
  player1UserId: text("player1_user_id"),
  player2UserId: text("player2_user_id"),
  // A private round — a challenge's (app/profile/challengeActions.ts
  // acceptChallenge) or one joined by invite link (app/api/match/[id]/join):
  // only this account may take seat 2, the lobby list, matchmaking and house
  // bots all skip it, and its rematch (lib/rematch.ts) stays private.
  invitedUserId: text("invited_user_id"),
  // A private lobby opened from the Arena's Public/Private toggle
  // (app/api/match/find-or-create): no wager, never matchmade, listed or
  // given a house bot — only someone holding the invite link can take seat 2.
  isPrivate: boolean("is_private").notNull().default(false),
  // The host's rank tier at queue time (app/lib/rank.ts RankTier). A house bot
  // seated into the queue plays at this tier's skill band (lib/bots.ts
  // botSkillForTier). Null on bot-hosted slots and challenge/invite rounds.
  tier: text("tier"),
  // The host's ladder position at queue time (app/lib/rank.ts ladderPosition,
  // Bronze I = 0 … Oracle III = 17). Matchmaking (app/api/match/find-or-create)
  // pairs within a gap that widens with wait (lib/match.ts withinLadderGap).
  // Null wherever `tier` is, and on rows queued before db/match-ladder.sql.
  ladder: integer("ladder"),
  // Every timestamp here is `timestamptz`, not the bare `timestamp` `users`
  // uses: these are compared against wall-clock `Date.now()` and written from
  // more than one code path. A naive column stores whatever local time the
  // writer happened to be in, so a row written from a laptop and read on a UTC
  // server lands hours out — which reads as "that player went offline".
  // Presence only gates matchmaking/listing pre-round; see lib/match.ts PRESENCE_MS.
  player1LastSeen: timestamp("player1_last_seen", { withTimezone: true }).notNull().defaultNow(),
  player2LastSeen: timestamp("player2_last_seen", { withTimezone: true }),
  // Stamped when player 2 joins: the `predict` phase is a hard 5s window
  // (lib/match.ts PULSE_START_SECONDS), not an untimed wait for both players.
  predictStartAt: timestamp("predict_start_at", { withTimezone: true }),
  // Pulse keeps each player's position set and realized P&L in the match row
  // so a reload or a second tab cannot invent a different position.
  pulseReady1: boolean("pulse_ready1").notNull().default(false),
  pulseReady2: boolean("pulse_ready2").notNull().default(false),
  pulseSide1: text("pulse_side1"), // "long" | "short"
  pulseSide2: text("pulse_side2"),
  pulseEntryPrice1: doublePrecision("pulse_entry_price1"),
  pulseEntryPrice2: doublePrecision("pulse_entry_price2"),
  pulseStake1: doublePrecision("pulse_stake1"),
  pulseStake2: doublePrecision("pulse_stake2"),
  pulseLeverage1: integer("pulse_leverage1"),
  pulseLeverage2: integer("pulse_leverage2"),
  pulseRealizedPnl1: doublePrecision("pulse_realized_pnl1"),
  pulseRealizedPnl2: doublePrecision("pulse_realized_pnl2"),
  pulsePositions1: jsonb("pulse_positions1").$type<PulsePosition[]>(),
  pulsePositions2: jsonb("pulse_positions2").$type<PulsePosition[]>(),
  pulseProfit1: doublePrecision("pulse_profit1"),
  pulseProfit2: doublePrecision("pulse_profit2"),
  roundStartAt: timestamp("round_start_at", { withTimezone: true }),
  finalPrice: doublePrecision("final_price"),
  winner: text("winner"), // "1" | "2" | "tie"
  // Non-null when one seat is a house bot (lib/bots.ts): which role it plays
  // and its per-round decision state. Never sent to clients.
  botState: jsonb("bot_state").$type<BotState>(),
  // True once that seat's result is folded into its player's `arena_archives`
  // row (lib/arenaArchive.ts). Lifetime reads then take the seat from the
  // archive, not from this row, so it counts once; the row is deleted when
  // both seats are archived and nothing references it. Created by
  // db/arena-archive.sql.
  archived1: boolean("archived1").notNull().default(false),
  archived2: boolean("archived2").notNull().default(false),
  // True once both seats are added to `arena_totals` / `arena_market_totals`:
  // set in the same guarded UPDATE that settles the round (lib/match.ts
  // settleIfDue), or by db/arena-archive.sql's backfill for older rows.
  counted: boolean("counted").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  // A player's settled rounds by played time (lib/match.ts settledFor/liveFor,
  // retention): one per seat, combined by a BitmapOr.
  settledBySeat1: index("matches_p1_settled_idx")
    .on(table.player1UserId, sql`(coalesce(${table.roundStartAt}, ${table.createdAt}))`)
    .where(sql`${table.status} = 'settled'`),
  settledBySeat2: index("matches_p2_settled_idx")
    .on(table.player2UserId, sql`(coalesce(${table.roundStartAt}, ${table.createdAt}))`)
    .where(sql`${table.status} = 'settled'`),
  // Windowed boards: sidebar 24h/7d, profitable calls, lobby recent wins.
  settledByPlayedAt: index("matches_settled_played_idx")
    .on(sql`(coalesce(${table.roundStartAt}, ${table.createdAt}))`)
    .where(sql`${table.status} = 'settled'`),
  // Rounds not yet settled (lobby, matchmaking, live rounds, bot slots) — a small set.
  unsettled: index("matches_unsettled_idx")
    .on(table.status, table.market, table.mode, table.wager, table.timerSeconds)
    .where(sql`${table.status} IN ('open', 'predict', 'countdown')`),
  // One bot-hosted waiting match per lobby slot, so concurrent
  // `ensureBotSlots` calls can't stack duplicates (`ON CONFLICT DO NOTHING`).
  oneOpenBotPerSlot: uniqueIndex("matches_one_open_bot_per_slot")
    .on(table.market, table.mode, table.wager, table.timerSeconds)
    .where(sql`${table.status} = 'open' AND ${table.botState} IS NOT NULL`),
}));

// Lifetime Arena counts per account, added in the same guarded UPDATE that
// settles a round (lib/match.ts settleIfDue → tallySettledSql), so they're
// exact and O(1) to read: profile record, rank round counts, the all-time
// board (by `net`). Bots get rows too (never read). Created by db/arena-archive.sql.
export const arenaTotals = pgTable("arena_totals", {
  userId: text("user_id").primaryKey(),
  played: integer("played").notNull().default(0),
  won: integer("won").notNull().default(0),
  tied: integer("tied").notNull().default(0),
  // Embers net of stakes: +wager won, −wager lost, 0 tie.
  net: integer("net").notNull().default(0),
  timerSecondsTotal: bigint("timer_seconds_total", { mode: "number" }).notNull().default(0),
}, (table) => [
  index("arena_totals_net_idx").on(table.net.desc()),
]);

// Per-market calls (non-zero round P&L) and right calls (positive), counted
// alongside `arena_totals` — the profile's accuracy by asset.
export const arenaMarketTotals = pgTable("arena_market_totals", {
  userId: text("user_id").notNull(),
  market: text("market").notNull(),
  rightCalls: integer("right_calls").notNull().default(0),
  calls: integer("calls").notNull().default(0),
}, (table) => [
  primaryKey({ columns: [table.userId, table.market] }),
]);

// The order-dependent Arena stats for a player's archived seats
// (lib/arenaArchive.ts, written by lib/matchRetention.ts): each player keeps
// their newest ARCHIVE_KEEP rounds and anything played within
// ARCHIVE_AFTER_DAYS as rows; older seats fold here oldest first, so streaks,
// best round and the recent-N win rate continue from this row into the
// player's unarchived rows. `version` guards the fold (neon-http has no
// interactive transactions). `recent` = newest archived outcomes first
// ("W" | "L" | "T"), ≤ RECENT_MATCHES chars. Created by db/arena-archive.sql.
export const arenaArchives = pgTable("arena_archives", {
  userId: text("user_id").primaryKey(),
  version: integer("version").notNull().default(0),
  trailingStreak: integer("trailing_streak").notNull().default(0),
  longestStreak: integer("longest_streak").notNull().default(0),
  bestProfit: doublePrecision("best_profit"),
  bestMarket: text("best_market"),
  bestAt: timestamp("best_at", { withTimezone: true }),
  recent: text("recent").notNull().default(""),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// House-bot personas (lib/bots.ts). `id` is Clerk-shaped and lands in
// `matches.player{N}_user_id` like a real user's; `name` is what
// lib/opponentNames.ts shows. `skill` (0 reckless .. 1 disciplined) shapes
// trading habits and is never exposed. Bots have no `users` row, so payouts
// to a bot are no-ops.
export const bots = pgTable("bots", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  skill: doublePrecision("skill").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// One row per 24h portfolio session. `endAt = startAt + 24h`, computed once
// at creation and stored as an absolute instant — never recomputed from a
// later clock read, same rule the retired `readingWindowFor` followed.
// `committedCash`/`realizedPnl` are running totals mutated only via
// scalar-arithmetic guarded UPDATEs (lib/balance.ts reserveBalance/
// refundBalance idiom) — Postgres serializes concurrent single-row UPDATEs
// so no transaction is needed (db/index.ts's neon-http driver has none).
// Buying power is always derived: startingBalance - committedCash + realizedPnl
// (lib/portfolioRules.ts availableCash).
export const portfolioSessions = pgTable("portfolio_sessions", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  startingBalance: integer("starting_balance").notNull(),
  committedCash: integer("committed_cash").notNull().default(0),
  realizedPnl: integer("realized_pnl").notNull().default(0),
  status: text("status").notNull().default("active"), // "active" | "settled"
  startAt: timestamp("start_at", { withTimezone: true }).notNull().defaultNow(),
  endAt: timestamp("end_at", { withTimezone: true }).notNull(),
  settledAt: timestamp("settled_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  // Enforces "one active session per user" as a single guarded INSERT
  // (`ON CONFLICT DO NOTHING` against this index), never a read-then-insert.
  oneActivePerUser: uniqueIndex("portfolio_sessions_one_active_per_user")
    .on(table.userId)
    .where(sql`${table.status} = 'active'`),
  byUserStatus: index("portfolio_sessions_user_status_idx").on(table.userId, table.status),
}));

// One row per position, either shape, discriminated by `kind`. Spot uses
// qty+entryPrice (ownership, valued mark-to-market); leverage uses
// committedCash+leverage+side (directional wager, same P&L shape the retired
// readings.pnl formula used). No averaging, no partial close — every
// buy/long/short is its own lot, closing always closes it entirely, same
// all-or-nothing shape as lib/pulse.ts PulsePosition.
export const positions = pgTable("positions", {
  id: text("id").primaryKey(),
  sessionId: text("session_id").notNull(),
  userId: text("user_id").notNull(), // denormalized for cross-session history queries
  kind: text("kind").notNull(), // "spot" | "leverage"
  tokenAddress: text("token_address").notNull(), // lowercased Base contract address
  tokenSymbol: text("token_symbol").notNull(), // denormalized at open time — never re-looked-up for history
  tokenName: text("token_name").notNull(),
  side: text("side"), // "long" | "short" — leverage only, null for spot
  leverage: integer("leverage"), // 1|2|3|5 — leverage only, null for spot (spot is implicitly 1x)
  qty: doublePrecision("qty"), // spot only — token quantity owned; null for leverage
  entryPrice: doublePrecision("entry_price").notNull(),
  committedCash: integer("committed_cash").notNull(), // embers locked: spot cost basis or leverage margin
  status: text("status").notNull().default("open"), // "open" | "closed"
  exitPrice: doublePrecision("exit_price"),
  realizedPnl: integer("realized_pnl"), // embers, null until closed, floored at -committedCash
  closeReason: text("close_reason"), // "manual" | "session_end"
  openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
  closedAt: timestamp("closed_at", { withTimezone: true }),
}, (table) => [
  index("positions_user_status_idx").on(table.userId, table.status),
  index("positions_session_idx").on(table.sessionId),
  // Sidebar profitable calls: closed positions in a window.
  index("positions_closed_at_idx").on(table.closedAt).where(sql`${table.status} = 'closed'`),
]);

// Idempotent payout ledger, same shape as lib/balance.ts creditPayout.
export const portfolioPayouts = pgTable("portfolio_payouts", {
  id: text("id").primaryKey(), // = session id, one payout per settled session
  sessionId: text("session_id").notNull(),
  userId: text("user_id").notNull(),
  amount: integer("amount").notNull(),
});

// One row per application user who has edited their profile (/profile's Edit
// profile dialog, app/profile/actions.ts). Avatar and banner image bytes are
// owned by Prophecy so they survive the auth-provider transition.
// `handle` is stored lowercase without the "@"; NULLs don't collide in a
// Postgres unique index, so any number of users can have no handle. The
// banner is either a preset id (app/lib/profileEdit.ts BANNER_PRESETS) or an
// uploaded image (base64, ≤ BANNER_MAX_BYTES decoded), never both — served
// by GET /api/profile/banner rather than inlined into the page.
export const profiles = pgTable("profiles", {
  userId: text("user_id").primaryKey(),
  displayName: text("display_name"),
  handle: text("handle"),
  bio: text("bio"),
  location: text("location"),
  website: text("website"),
  bannerPreset: text("banner_preset"),
  bannerImage: text("banner_image"),
  bannerMime: text("banner_mime"),
  avatarImage: text("avatar_image"),
  avatarMime: text("avatar_mime"),
  // Highlight reel: up to 3 won `matches` ids, in pin order (app/profile/actions.ts togglePinnedMatch).
  pinnedMatches: jsonb("pinned_matches").$type<string[]>(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  handleUnique: uniqueIndex("profiles_handle_unique").on(table.handle),
}));

// One row per Clerk user who finished the post-sign-up flow at /welcome
// (app/welcome/actions.ts finishOnboarding); no row = not onboarded yet.
// Answers are option ids from app/lib/onboardingQuestions.ts, not copy.
// Finishing requires confirming 18+, so a row also records that.
export const onboarding = pgTable("onboarding", {
  userId: text("user_id").primaryKey(),
  goals: jsonb("goals").$type<string[]>().notNull(), // ≥1 GOALS id
  experience: text("experience").notNull(), // EXPERIENCE id
  paces: jsonb("paces").$type<string[]>().notNull(), // PACES ids, may be empty
  interests: jsonb("interests").$type<string[]>().notNull(), // TopicIds, may be empty
  referral: text("referral"), // REFERRALS id, null = skipped
  timezone: text("timezone"), // IANA zone reported by the browser
  completedAt: timestamp("completed_at", { withTimezone: true }).notNull().defaultNow(),
});

// One row per challenge sent from a profile (app/profile/challengeActions.ts).
// Sending reserves nothing; accepting opens the private `matches` round. The
// target is a profile handle ("@sam") plus its account; ranks are snapshots
// from send time, which is when the one-tier-up gate (app/lib/rank.ts
// canChallenge) was checked.
export const challenges = pgTable("challenges", {
  id: text("id").primaryKey(),
  challengerId: text("challenger_id").notNull(), // Clerk user id
  challengerRank: text("challenger_rank").notNull(),
  targetHandle: text("target_handle").notNull(),
  targetUserId: text("target_user_id"), // null only on old rows sent to the retired mock traders, which never show
  targetRank: text("target_rank").notNull(),
  mode: text("mode").notNull(), // "pulse" | "portfolio"
  market: text("market"), // pulse only: "btc" | "eth" | "hype"
  timerSeconds: integer("timer_seconds"), // pulse only
  stake: integer("stake").notNull(), // Embers, proposed — not reserved; 0 = no stakes
  // "pending" → "canceled" (sender) | "declined" (target) → "dismissed" (sender
  // clears it) | "accepted" (target; `match_id` is the private round it opened)
  status: text("status").notNull().default("pending"),
  matchId: text("match_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  // One open challenge per challenger → target, so a double-submit can't send two.
  onePending: uniqueIndex("challenges_one_pending")
    .on(table.challengerId, table.targetHandle)
    .where(sql`${table.status} = 'pending'`),
  byChallenger: index("challenges_challenger_status_idx").on(table.challengerId, table.status),
  byTarget: index("challenges_target_status_idx").on(table.targetUserId, table.status),
  byMatch: index("challenges_match_idx").on(table.matchId).where(sql`${table.matchId} IS NOT NULL`),
}));

// "Play again" on a settled challenge round (lib/rematch.ts), one row per
// round: the seat that pressed it last and when. Once the other seat presses
// it within REMATCH_SECONDS, `next_match_id` is the new round both are
// seated in. Created by db/rematches.sql.
export const rematches = pgTable("rematches", {
  matchId: text("match_id").primaryKey(),
  role: integer("role").notNull(), // 1 | 2
  requestedAt: timestamp("requested_at", { withTimezone: true }).notNull(),
  nextMatchId: text("next_match_id"),
}, (table) => [
  index("rematches_next_match_idx").on(table.nextMatchId).where(sql`${table.nextMatchId} IS NOT NULL`),
]);

// One row per omen written in the composer (/compose, app/FeedComposer.tsx),
// created by POST /api/posts (lib/posts.ts). Everything about the author is
// derived server-side; `authorName`/`authorHandle` are the write-time
// snapshot used when the author has no `profiles` row to read live.
// `tradeRef` points at one of the author's own trades ("portfolio:<positions.id>"
// or "arena:<matches.id>", checked on write) — a post never stores trade
// numbers; readers resolve the ref against the DB each time (lib/trades.ts
// tradeReceiptsFor). `tradeRoiAtPost` is the open portfolio trade's return
// at write time, computed server-side, so a card can show "when posted" next
// to the live figure. Deleting sets `deletedAt` (soft delete).
export const posts = pgTable("posts", {
  id: text("id").primaryKey(),
  authorId: text("author_id").notNull(),
  authorName: text("author_name").notNull(),
  authorHandle: text("author_handle"),
  content: text("content").notNull().default(""),
  topics: jsonb("topics").$type<string[]>().notNull().default(sql`'[]'::jsonb`), // TopicIds incl. custom "#name", ≤ 3
  tradeRef: text("trade_ref"),
  tradeRoiAtPost: doublePrecision("trade_roi_at_post"),
  gif: text("gif"), // app/lib/gifs.ts GifId
  pollChoices: jsonb("poll_choices").$type<string[]>(), // 2–4, null = no poll
  pollEndsAt: timestamp("poll_ends_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
}, (table) => [
  index("posts_created_at_idx").on(table.createdAt),
  index("posts_author_created_at_idx").on(table.authorId, table.createdAt),
  check("posts_content_length", sql`char_length(${table.content}) <= 280`),
  check("posts_topics_count", sql`jsonb_array_length(${table.topics}) <= 3`),
  check("posts_poll_shape", sql`(${table.pollChoices} IS NULL) = (${table.pollEndsAt} IS NULL)`),
]);

// A post's photos, ≤ 4 in `position` order. Bytes are base64 like the
// profile banner (db/schema.ts profiles), served by
// GET /api/posts/[id]/media/[n]; app/lib/postImage.ts caps size and type.
export const postMedia = pgTable("post_media", {
  postId: text("post_id").notNull(),
  position: integer("position").notNull(),
  mime: text("mime").notNull(),
  image: text("image").notNull(),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
}, (table) => [
  primaryKey({ columns: [table.postId, table.position] }),
  check("post_media_position_range", sql`${table.position} BETWEEN 0 AND 3`),
]);

// One vote per user per poll post; re-voting replaces it, un-voting deletes it.
export const pollVotes = pgTable("poll_votes", {
  postId: text("post_id").notNull(),
  userId: text("user_id").notNull(),
  choice: integer("choice").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.postId, table.userId] }),
  check("poll_votes_choice_range", sql`${table.choice} BETWEEN 0 AND 3`),
]);

// Engagement on omens, written by the /api/posts/[id]/… routes
// (lib/engagement.ts). `postId` is a saved post's id; old rows keyed to the
// retired mock posts' ids are never read. Created by db/engagement.sql.

// One like per user per post; unliking deletes it.
export const postLikes = pgTable("post_likes", {
  postId: text("post_id").notNull(),
  userId: text("user_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.postId, table.userId] }),
]);

// The user's one repost of a post: a plain repost, a vouch (backs it) or a
// defy (against it), with optional words. Switching kind or words replaces
// it; undoing deletes it.
export const postReshares = pgTable("post_reshares", {
  postId: text("post_id").notNull(),
  userId: text("user_id").notNull(),
  kind: text("kind").notNull(), // app/PostShare.tsx ReshareKind
  text: text("text").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.postId, table.userId] }),
  check("post_reshares_kind", sql`${table.kind} IN ('repost', 'vouch', 'defy')`),
  check("post_reshares_text_length", sql`char_length(${table.text}) <= 280`),
]);

// A reply under a post. Author fields work like `posts`: derived server-side,
// with a write-time name/handle snapshot for authors without a profile. The
// author can edit it (`editedAt` = last edit) or delete it (soft delete).
export const postReplies = pgTable("post_replies", {
  id: text("id").primaryKey(),
  postId: text("post_id").notNull(),
  // The reply this one answers (a `post_replies` id under the same post);
  // null = a reply to the post itself.
  parentId: text("parent_id"),
  authorId: text("author_id").notNull(),
  authorName: text("author_name").notNull(),
  authorHandle: text("author_handle"),
  content: text("content").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  editedAt: timestamp("edited_at", { withTimezone: true }),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
}, (table) => [
  index("post_replies_post_created_at_idx").on(table.postId, table.createdAt),
  index("post_replies_author_created_at_idx").on(table.authorId, table.createdAt),
  check("post_replies_content_length", sql`char_length(${table.content}) BETWEEN 1 AND 280`),
]);

// One like per user per reply; `replyId` is a `post_replies` id.
export const replyLikes = pgTable("reply_likes", {
  replyId: text("reply_id").notNull(),
  userId: text("user_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.replyId, table.userId] }),
]);

// One side per user per clash: 0 = first side, 1 = second. Only the retired
// mock clashes ever had votes, so nothing reads or writes it now; kept so
// db/engagement.sql and old rows stay valid.
export const clashVotes = pgTable("clash_votes", {
  postId: text("post_id").notNull(),
  userId: text("user_id").notNull(),
  side: integer("side").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.postId, table.userId] }),
  check("clash_votes_side", sql`${table.side} IN (0, 1)`),
]);

// When each signed-in account last had the app open: the header heartbeat
// (app/LiveChallenges.tsx → POST /api/presence) bumps it every few seconds and
// deletes the row when the tab closes. "Online" = seen within lib/presence.ts
// ONLINE_WINDOW; challenges need both sides online. Created by db/presence.sql.
export const presence = pgTable("presence", {
  userId: text("user_id").primaryKey(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  // Who's online (lib/arenaLobby.ts): last_seen_at within ONLINE_WINDOW.
  index("presence_last_seen_idx").on(table.lastSeenAt),
]);

// One row per follow. Everyone starts following no one, with no followers.
// `target` is the followed account's user id ("@handle" only on old rows that
// followed the retired mock traders, never listed or counted). Challenges need
// a follow both ways (app/profile/challengeActions.ts). Created by db/follows.sql.
export const follows = pgTable("follows", {
  followerId: text("follower_id").notNull(), // user id
  target: text("target").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  pk: primaryKey({ columns: [table.followerId, table.target] }),
  byTarget: index("follows_target").on(table.target),
}));

// An account's feed topics (lib/topicPrefs.ts): followed and Not interested
// TopicIds, in order. No row yet = the onboarding picks (or the feed defaults
// for accounts that predate onboarding). Created by db/topics.sql.
export const topicPrefs = pgTable("topic_prefs", {
  userId: text("user_id").primaryKey(),
  followed: jsonb("followed").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  muted: jsonb("muted").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// Engagement that feeds inferred interests (app/lib/topicInterest.ts): one
// row per topic of the post acted on — once per post and signal, removed on
// unlike/unbookmark/undo — or per topic visit (`post_id` ''). Created by
// db/topics.sql.
export const topicSignals = pgTable("topic_signals", {
  userId: text("user_id").notNull(),
  topic: text("topic").notNull(), // TopicId incl. custom "#name"
  signal: text("signal").notNull(), // ClientTopicSignal
  postId: text("post_id").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("topic_signals_user_created_idx").on(table.userId, table.createdAt),
  uniqueIndex("topic_signals_post_once").on(table.userId, table.signal, table.postId, table.topic).where(sql`${table.postId} <> ''`),
]);

// Omens an account has seen in a feed (lib/postViews.ts): one row per post,
// first sighting only. For You leaves them out next time. Created by
// db/post-views.sql.
export const postViews = pgTable("post_views", {
  userId: text("user_id").notNull(),
  postId: text("post_id").notNull(),
  seenAt: timestamp("seen_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.userId, table.postId] }),
]);

// Direct messages between two real accounts (lib/messages.ts), sent from the
// header's Messages dock (app/MessagesDock.tsx) or a post's Send button
// (app/SharePostDialog.tsx). A message has text, photos
// (`direct_message_media`), a shared post (`postId`: a saved post's id,
// resolved live like a bookmark) or any mix — the route insists on at least
// one. Sending a challenge also posts one with just its `challengeId`
// (app/profile/challengeActions.ts), shown as a live card.
// Created by db/messages.sql.
export const directMessages = pgTable("direct_messages", {
  id: text("id").primaryKey(),
  senderId: text("sender_id").notNull(),
  recipientId: text("recipient_id").notNull(),
  body: text("body").notNull().default(""), // app/lib/messageRules.ts MESSAGE_MAX_LENGTH
  postId: text("post_id"),
  challengeId: text("challenge_id"), // `challenges.id`
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("direct_messages_recipient_created_idx").on(table.recipientId, table.createdAt),
  index("direct_messages_sender_created_idx").on(table.senderId, table.createdAt),
  check("direct_messages_body_length", sql`char_length(${table.body}) <= 1000`),
  check("direct_messages_not_self", sql`${table.senderId} <> ${table.recipientId}`),
]);

// A message's photos, ≤ 4 in `position` order — base64 like `post_media`,
// checked the same way (lib/postInput.ts parsePhotos), served only to the two
// people in the conversation by GET /api/messages/media/[id]/[n].
export const directMessageMedia = pgTable("direct_message_media", {
  messageId: text("message_id").notNull(),
  position: integer("position").notNull(),
  mime: text("mime").notNull(),
  image: text("image").notNull(),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
}, (table) => [
  primaryKey({ columns: [table.messageId, table.position] }),
  check("direct_message_media_position_range", sql`${table.position} BETWEEN 0 AND 3`),
]);

// Your side of a conversation with `peerId`; no row = nothing read, accepted
// or deleted yet. Messages up to `lastReadAt` are read. Friends' messages land
// in your inbox, anyone else's in Requests until `acceptedAt` (Accept, or
// sending them a message). Deleting sets `clearedAt`: older messages are gone
// for you, and a newer one from them is a fresh request. Created by db/messages.sql.
export const directThreads = pgTable("direct_threads", {
  userId: text("user_id").notNull(),
  peerId: text("peer_id").notNull(),
  lastReadAt: timestamp("last_read_at", { withTimezone: true }),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  clearedAt: timestamp("cleared_at", { withTimezone: true }),
}, (table) => [
  primaryKey({ columns: [table.userId, table.peerId] }),
]);

// One row per block, set from the blocked account's profile (⋯ → Block,
// lib/blocks.ts). Real accounts only, by user id. Either direction stops
// direct messages and follows between the two (blocking deletes both
// follows), hides their conversation, and drops their saved posts from your
// feed. Created by db/blocks.sql.
export const blocks = pgTable("blocks", {
  blockerId: text("blocker_id").notNull(),
  blockedId: text("blocked_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.blockerId, table.blockedId] }),
  index("blocks_blocked_idx").on(table.blockedId),
]);
