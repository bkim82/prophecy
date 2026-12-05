# multiplayer (Pulse)

Status: built. Server-authoritative networked Pulse: matchmaking, presence,
polling, and lazy settlement.

## Shape

- One `matches` row = one round, single source of truth (`db/schema.ts:20`). Pulse
  positions, realized P&L, and final P&L live in the same row.
- Match-seat identity: anonymous per-browser UUID in `localStorage.playerId` (`app/lib/playerId.ts:20`), separate from the signed-in application viewer.
- Sync: ~1s polling (`app/duel/[market]/pulse/[matchId]/page.tsx:22`), no WebSocket registry. Lobby open-match count polls at 3s (`app/duel/page.tsx:39`), the queue at 1s (`app/duel/page.tsx:44`).
- Nobody sits in a room alone: an `open` match is waited out on the lobby page (`app/duel/QueueScreen.tsx`, rendered as `queuePanel` in `app/duel/page.tsx`); the room is entered only once `status` leaves `open`. The queue screen shows a copyable invite URL (`lobbyInvitePath`, `app/lib/lobbyInvite.ts`) for public and private lobbies alike that auto-joins a friend as player 2 (`app/duel/[market]/pulse/[matchId]/page.tsx:59`, `:89-99`) and makes the round private (`invited_user_id` = the joiner, `app/api/match/[id]/join/route.ts:53`), so its rematch stays private too.
- Requires application sign-in (`getViewer()`, `lib/viewer.ts`). Wager is picked in the lobby from `PULSE_WAGER_OPTIONS` (50/100/200 Embers, default 100; `lib/pulse.ts`, Wager segmented control in `app/duel/page.tsx`). Each player's `wager` is reserved atomically from `users.balance` on entry; open/predict cancellation refunds it, ties refund both stakes, and the winner receives the 2× pot (`lib/balance.ts`). Pulse reserves each entry's stake from the player's round bankroll and returns that stake when the position closes.

## Ranked matchmaking

- Play pairs by ladder distance, across tier lines: `matches.ladder` (`db/schema.ts`, `db/match-ladder.sql`) = host's `ladderPosition` (`app/lib/rank.ts:89`, Bronze I = 0 … Oracle III = 17, one step per division) at queue time; `matches.tier` (`db/match-tier.sql`) still stamped for bot skill.
- Opening a position also bumps the player's running Pulse totals (`users.pulsePositions` / `pulseLeverageTotal` / `pulseShorts`, `db/schema.ts`, `db/pulse-trade-stats.sql`) — aggregates only, no per-trade rows; `updateMatchCountingTrade()` (`lib/match.ts`) runs the guarded match UPDATE as a CTE and the totals UPDATE only `exists` its row, so a lost compare-and-swap never counts. Read by `lib/activity.ts` for profile avg leverage/archetype. Bots (`lib/bots.ts`) aren't counted (no `users` row).
- Gap: `ladderGap` (`app/lib/rank.ts:103`) over `LADDER_GAP` (`:100`) — 1 division at once (Bronze III ↔ Silver I), +1 per 3s the host has waited, max 3 (one tier). SQL twin `withinLadderGap` (`lib/match.ts:27`); `find-or-create` filters on it and orders `ladderDistance` then oldest (`app/api/match/find-or-create/route.ts:83`, `:93`); lobby list uses the same filter (`app/api/match/open/route.ts`). Rows without `ladder` never match.
- Rank = `matchmakingRankFor` (`lib/profile.ts:157`) → `{ tier, ladder }` from `rankForUser` (overrides included). Ranks come from Ember balance ([ranking.md](ranking.md)); new accounts (1,000 Embers) are Bronze III = ladder 2.
- Ignore rank: invite links and challenges (private, own `canChallenge` gate), bot-hosted slots (`tier`/`ladder` null). Rematch copies both (`lib/rematch.ts`).
- Widening is short because a lonely queue gets a tier-scaled bot after 3–9s (see House bots).

## Status machine

```
open --(p2 joins)--> predict --(5s countdown)--> countdown --(deadline)--> settled
 |                       |
 (creator leaves)        (either leaves)
 v                       v
(row deleted)         (row deleted)
```

- Maps 1:1 onto the client `Phase` names in [game-loop.md](game-loop.md); only the owner changed.
- `open` — auto-joinable by matching `(market, mode, wager, timerSeconds, tier)` exactly, or by id via an invite link (the lobby no longer lists open matches).
- `predict` — 5s automatic pre-round countdown (`PULSE_START_SECONDS`, `lib/match.ts:33`) from `predictStartAt`. Starts even if neither player has entered yet; the start is lazy, like settlement (`expireLocksIfDue`, `lib/match.ts:80`).
- `countdown` — deadline = `roundStartAt + timerSeconds` (`lib/match.ts:25`). Needs nobody online. Supports server-priced entries up to the player's available bankroll and independent closes during this phase.
- `settled` — final price + winner written once, idempotently.

## Concurrency (no transactions)

`db/index.ts` uses `drizzle-orm/neon-http` — one HTTP request per statement, no
multi-statement transactions or row locks. Every transition is a single guarded
`UPDATE ... WHERE <guard> RETURNING *`; 0 rows back = someone else won the race.

| Transition | Guard | Loser does |
| --- | --- | --- |
| join | `status='open' AND player2_id IS NULL` plus atomic balance reservation | refund if the guarded seat is lost, else try next candidate or create (`app/api/match/find-or-create/route.ts:101-129`) |
| Pulse action | `status='countdown' AND the caller's position JSON is unchanged` | re-read, return current view |
| start countdown | `status='predict'` | re-read (`lib/match.ts:85-90`) |
| settle | `status='countdown'` | re-read, use the winner's values (`lib/match.ts:116-132`) |
| settle tally | same statement as settle: `INSERT ... ON CONFLICT` into `arena_totals` / `arena_market_totals` from the `updated` CTE, plus `counted = true` | nothing is added — the winner's statement counted it (`lib/match.ts:204`, `lib/arenaTotals.ts`) |
| archive fold | `arena_archives.version` unchanged, bumped in the same statement that sets `matches.archived1/2` | rounds stay unarchived until the next fold (`lib/matchRetention.ts`) |

## Lifetime tallies (`lib/arenaTotals.ts`)

- `arena_totals` (played/won/tied/net/timer_seconds_total) and `arena_market_totals` (right_calls/calls per market) per account, incremented exactly once per round by `settleIfDue` (`lib/match.ts:204`); `matches.counted` marks it. Reads are a primary-key lookup: `matchRecordFor` (`lib/match.ts:370`), `marketAccuracyFor`, `activityFor` counts/win rate/hold time, rank round counts, sidebar all-time board (`lib/sidebar.ts` `allTimeRecords`, walks `arena_totals_net_idx`).
- Rules match the old per-row reads: won/tied by `winner`, anything else lost; net ±wager, tie 0; call = non-zero P&L, right = positive. Backfill for rows settled before: bottom of `db/arena-archive.sql` (counts `NOT counted` rows, re-runnable).

## Retention (`lib/matchRetention.ts`, `db/arena-archive.sql`)

- Each player keeps as rows: newest `ARCHIVE_KEEP` = 10 settled rounds (by played time `coalesce(round_start_at, created_at)`, `lib/match.ts` `playedAtSql`) + every round played in the last `ARCHIVE_AFTER_DAYS` = 32 (P&L chart reads 30D, sidebar boards 7d).
- Older seats fold oldest-first into `arena_archives` (`lib/arenaArchive.ts` `foldRounds`): trailing + longest win streak, best round (profit/market/created_at), newest 50 outcomes (`recent`). Folded seats are always a prefix of the player's history, so streaks and recent-N continue into the live rows (`liveFor`): `activityFor` (`lib/activity.ts`), `recentWinRate` (`lib/ranks.ts:19`). Windowed reads (P&L chart, 24h/7d boards, profitable calls, lobby wins) read rows only.
- Row deleted (`deleteArchivedMatches`) when `counted`, both seats archived (or null), a `match_payouts` row exists, and no pin / post `trade_ref` (checked on the two seats' own `profiles` / `posts` rows — both are ownership-checked on write), `challenges.match_id` or `rematches` row points at it.
- Trigger: `retainMatchesAfter` via `after()` on every settled `GET /api/match/[id]` (the room stops polling once settled, so ~once per player per round; `app/api/match/[id]/route.ts`). Inactive players' old rows wait for their next settled round.

## Indexes (`db/scaling-indexes.sql`, mirrored in `db/schema.ts`)

- `matches`: `matches_p1_settled_idx` / `matches_p2_settled_idx` (seat user + played time, `WHERE status = 'settled'`, BitmapOr'd for `settledFor`), `matches_settled_played_idx` (windows), `matches_unsettled_idx` (status, market, mode, wager, timer — lobby/matchmaking/live/bot slots).
- Also `arena_totals_net_idx`, `users_balance_idx` (rank place = 1 + count above, `lib/ranks.ts:54`), `match_payouts_match_idx`, challenges (challenger/target + status, match), `rematches_next_match_idx`, positions (user+status, session, closed_at), `portfolio_sessions_user_status_idx`, `presence_last_seen_idx`.
- Built `CONCURRENTLY` (no `-1`); after `db/arena-archive.sql`.

## Presence

- `PRESENCE_MS = 8000` (`lib/match.ts:14`). Stale `open` rows are filtered out of listing and matchmaking, never deleted — a dead row is just invisible, so there is no cleanup cron.
- Heartbeat is folded into the poll: `touchAndRead` stamps the caller's `last_seen` and reads the row in one statement via a `CASE` (`lib/match.ts:52`). No separate heartbeat endpoint.
- A queued lobby therefore polls at room speed, not lobby speed (`app/duel/page.tsx:44`): a 3s beat would age its own row out of the very list it is waiting to be found in.
- Only matters pre-round. During `predict` it drives "opponent disconnected"; the 5s countdown starts the round regardless.

## Timestamps

- `matches` timestamps are `timestamptz`, unlike `users.createdAt` (`db/schema.ts:35-47`). Bare `timestamp` columns store whatever local time the writer was in — a row written from a laptop and read on a UTC server lands hours out, which reads as "that player went offline".
- Server sends `serverNow` with every view (`lib/match.ts:223`); the client subtracts the skew before running the pre-round timer, the countdown, or chart markers (`app/duel/[market]/pulse/[matchId]/page.tsx:55-62`).

## House bots (`lib/bots.ts`)

- Personas: `bots` table (`db/schema.ts`), Clerk-shaped `user_…` id, random name (`randomBotName`, `lib/bots.ts:76`) in the same `@handle`/first-name shapes as real opponents, hidden `skill` 0..1. Pool minted up to `POOL_TARGET`=80, then reused (`pickPersonas`). Names resolve via `lib/opponentNames.ts` → `botNames` before Clerk.
- Per-round brain: `matches.bot_state` jsonb (`BotState`, role + skill + next tick). Non-null = a bot holds that seat; never in `viewFor`. A bot opponent always reads `opponentPresent: true`.
- Always online: `ensureBotSlots` (`lib/bots.ts:154`, called from `GET /api/match/open`, throttled 4s/instance) keeps one bot-hosted `open` row per BTC × 60/120/300s × 50/100/200 wager (`BOT_WAGERS` = `PULSE_WAGER_OPTIONS`; `BOT_MARKETS`; ETH stays human-only so invites aren't sniped); unique partial index `matches_one_open_bot_per_slot` dedupes. A slot gets a new persona only after its bot is joined; the listed age cycles every 90s (`listedCreatedAt`, display only). Bot hosts skip presence (`or(... isNotNull(botState))` in open list + join).
- Play (`find-or-create`) pairs humans only (`isNull(botState)`); a queued human on a `BOT_MARKETS` market gets a bot after a deterministic 3–9s per match (`seatBotIfWaiting`, `lib/bots.ts:247`, run off the poll), same guarded seat UPDATE so a real joiner still wins. Copying/sharing the invite link holds it off: for `INVITE_HOLD_MS`=20s after the link goes out (and while the share sheet is open) the queue poll sends `holdBot=1` (`app/duel/page.tsx:49`, `:409`) and the route skips `seatBotIfWaiting` (`app/api/match/[id]/route.ts:54`); then the bot seats on the next poll.
- Tier-scaled: a bot seated into a queue plays at the queue's `tier` — `botSkillForTier` (`lib/bots.ts:153`) maps the persona's skill into `BOT_SKILL_BANDS` (`lib/bots.ts:139`; Bronze 0–0.35 … Oracle 0.75–1, overlapping). Bot-hosted slots have no tier and keep the persona's skill.
- Private rounds (`matches.invited_user_id` set by `acceptChallenge`, see [profiles.md](profiles.md), or by an invite-link join of a human host): `find-or-create` and `GET /api/match/open` skip them, `seatBotIfWaiting` never seats a bot, and `join` 409s anyone but the invited account (also in its guarded UPDATE). Their rematch round copies `invited_user_id`, so it stays private — see Rematch below.
- Private lobbies: the Arena's Public/Private toggle (`app/duel/page.tsx:670`, phone `app/duel/MobileDeck.tsx:93`) sends `private: true`; `find-or-create` skips matchmaking and creates `wager=0`, `tier=null`, `matches.is_private=true` (`db/schema.ts`, `db/match-private.sql`; `app/api/match/find-or-create/route.ts:66-69`). `GET /api/match/open` (`app/api/match/open/route.ts:42`) and `seatBotIfWaiting` (`lib/bots.ts:249`) skip it; the only way in is the invite link (copied, shared, or DM'd to a friend from the queue screen) → `join`, which then sets `invited_user_id` as above. Choosing Private folds the wager picker and payout away (`.arena-collapse`, `app/globals.css`).
- Rematch: a bot never asks, but answers its opponent's ask `botRematchDelayFor` (1.5–5s, `lib/bots.ts:213`) after it, from the human's rematch poll; the new round reuses the persona with `rematchBotState` (fresh brain, same skill) and reserves nothing for the bot.
- Trading: `driveBot` (`lib/bots.ts:253`) runs off `GET /api/match/[id]` between pre-round expiry and settlement (`app/api/match/[id]/route.ts:55-56`); CAS on `bot_state`. Skill shapes habits only (stake fraction, leverage, momentum-follow, TP/SL, tick rate) — no lookahead. Only trades while someone polls.
- Economy: bots have no `users` row and reserve nothing; a human beating a bot is paid the full 2× pot (half minted), a bot win just keeps the human's stake.

## Routes

| Route | Does |
| --- | --- |
| `POST /api/match/find-or-create` | join oldest live `open` match with identical criteria (incl. same rank tier), else create one stamped with the caller's tier. Returns `status`, which is how the lobby decides between entering the room and queueing (`app/api/match/find-or-create/route.ts:98`,`:126`,`:156`); `private: true` always creates |
| `GET /api/match/[id]?playerId=` | role-scoped view + heartbeat + pre-round expiry + lazy settlement (`app/api/match/[id]/route.ts:38`). Polled by the room, and by the lobby while queued |
| `GET/POST /api/match/[id]/invite` | host of an open lobby only (404 otherwise): GET = up to 12 friends to suggest `{ handle, name, imageUrl, online }`; POST `{ handle }` = DM that friend the invite link (403 non-friend/no handle, 429 rate) |
| `POST /api/match/[id]/join` | take a specific fresh open match (invite link path); a challenge round only seats `invited_user_id`; a human host's round becomes private (`invited_user_id` = joiner) |
| `POST /api/match/[id]/action` | Pulse server-priced `enter` actions up to available bankroll and per-position `close` actions; rejects unless the application viewer owns the browser player's stored match slot (`app/api/match/[id]/action/route.ts:33-51`) |
| `POST /api/match/[id]/leave` | delete while `open`/`predict`; 409 once counting down |
| `GET /api/match/open?market=&mode=&playerId=` | joinable matches with a fresh host heartbeat (not challenge rounds); signed in, human-hosted rows only of the viewer's tier |
| `GET/POST /api/match/[id]/rematch` | any settled round (409 otherwise): GET = `RematchView` (and where a bot opponent answers), POST = press Rematch. Both stamp the caller's match heartbeat (`touchAndRead`) |
| `GET /api/match/recent` | signed-in user's newest 5 settled matches, all markets — `settledMatchesFor` + `historyEntryFor` + profile-backed `opponentNames` (`lib/opponentNames.ts`), same naming as the profile Matches tab. Rendered by the lobby's Recent results: coin, `vs <opponent>`, Won/Lost/Tie, your round P&L, relative time (`app/lib/playedLabel.ts`); fetched once per mount, so returning from a room refreshes it |

Validation on entry: market must price (`lib/spotPrice.ts:12`), mode must be
`pulse`, caller must have an application viewer (`getViewer()`), wager one of
`PULSE_WAGER_OPTIONS` (`isPulseWager`) and no more than the user's balance, timer 10..3600s. Pulse
actions additionally validate side, stake > 0 and ≤ available bankroll (no fixed
cap, so winnings can be staked), leverage, and position id.

## Client

- `app/duel/[market]/pulse/[matchId]/page.tsx` — multiplayer Pulse room; renders positions and live P&L, stops polling on `settled` or 404.
- Leaving a room's page never calls `leave` — only the explicit Cancel/Leave button does — so a match already survives navigation server-side. `app/lib/activeMatch.ts` persists `{matchId, market, mode}` to `localStorage` once a room's poll sees `predict`/`countdown` (`app/duel/[market]/pulse/[matchId]/page.tsx:70-71`), cleared on `settled`, 404/403 (`gone`), or the Leave button. `app/ActiveMatchBar.tsx`, mounted in `app/layout.tsx`, reads that pointer on every page, polls the same role-scoped `GET /api/match/[id]` at 2s once it's not on the match's own route, and renders a fixed bottom pill linking back in. Deliberately not set while `open` (queued/waiting) — that phase already has first-class UI on the lobby page (`app/duel/page.tsx` `queue` panel).
- When that off-page match is in `status === "countdown"` ("Round in progress"), the bar also mounts `app/PulseMiniDock.tsx`: condensed stake/leverage/long/short controls and an open-position list, calling the same `POST /api/match/[id]/action` as the room and applying the response straight into the bar's own `view` state. It's kept mounted (with its own `usePriceFeed`) for the whole countdown phase and only toggled visible via CSS, so hover has no seed/socket delay. Opens on `mouseenter`/closes on `mouseleave` (desktop); on touch, tapping the pill toggles it and a document `pointerdown` outside the bar closes it — the pill's `Link` navigation is suppressed (`preventDefault`) whenever the dock is eligible, so "open the full room" only happens via the link inside the dock.
- One ticker drives both deadlines — the pre-round timer in `predict`, the round in `countdown` (`app/duel/[market]/pulse/[matchId]/page.tsx:121-127`).
- `<PriceChart>` still reads the browser's own `usePriceFeed()` — the chart stays client-direct to Coinbase, no server round trip. Only `roundStart`/trade-marker times come from the poll.
- Settlement freezes the series with the final point pinned to the deadline, not to whenever the tab noticed (`app/duel/[market]/pulse/[matchId]/page.tsx:132`).
- Lobby Play button is an async matchmaker, not a `Link` (`app/duel/page.tsx` `play`). Signed out, provider-neutral `SignInAction` opens the active provider modal with "Sign in to play", not a disabled button. Styled as the violet CTA gradient (`.arena-play`, `--arena-cta-a/b`), pinned to the bottom of the call panel. While queued, `QueueScreen` (`app/duel/QueueScreen.tsx`) shows a radar loader, mm:ss elapsed, the round terms, and an Invite link field with Copy (clipboard) plus a native Share icon when `navigator.share` exists. Public status copy follows matchmaking (near your rank → widening after 3s → "send the link" after 10s).
- Private lobbies also list Invite friends: `useLobbyInvites` (`app/duel/QueueScreen.tsx`, called once in the page because desktop and phone both render the screen) polls `GET /api/match/[id]/invite` every 15s → mutual follows (`friendAccounts`), minus blocks, online first (`onlineIdsAmong`, `lib/presence.ts`). Invite → `POST /api/match/[id]/invite { handle }`: host of a still-open lobby only, friends only, needs your own handle, shares the DM per-minute budget; saves a DM whose body carries the invite URL, which the Messages dock renders as a Join card and the friend's bell pops up as a Lobby invite while the lobby is joinable (`lib/lobbyInvites.ts`, see [messages.md](messages.md)).
- Queueing replaces the whole play control panel rather than disabling it — the criteria are already committed to a row. Leave queue / Close lobby deletes the row via `leave` (`app/duel/page.tsx` `cancelQueue`); the room is prefetched while waiting so navigation does not eat into the 5s (`app/duel/page.tsx:375`). Once seated the queue stays set (no Play-form flash) and `QueueScreen` reads "Opponent found" with Leave disabled (`found`) until the room takes over.

## Rematch (every settled round)

- `lib/rematch.ts`; one `rematches` row per settled round (`db/schema.ts:379`, `db/rematches.sql`): asking `role`, `requested_at`, `next_match_id`. App-server clock, like `lib/match.ts`.
- `offersRematch` (`lib/rematch.ts:46`): `settled` + both user ids — matchmade, invite-link, challenge and house-bot rounds alike.
- First Rematch asks: guarded upsert, nothing reserved (balance ≥ wager checked). The other seat has `REMATCH_SECONDS`=30 (`app/lib/challengeRules.ts:36`) to press it too. An ask only counts while the asker's match heartbeat is fresh (`PRESENCE_MS`) — `theyAsked` (`lib/rematch.ts:65`); an ask from someone who left, or past its window, can be overwritten.
- Second press → `openRematch` (`lib/rematch.ts:133`): reserves both human stakes (one short → the other refunded, 402), inserts the new round already in `predict` (same seats/playerIds, terms, `invited_user_id`, `bot_state` via `rematchBotState`), so it rematches in turn, then claims the ask (`next_match_id`, guarded on still-live). Lost claim → delete + refund. A bot opponent's answer is `botAnswers` (`lib/rematch.ts:69`), checked in `rematchView` on the human's poll; the view reports a bot as always present. Simultaneous presses: the losing upsert re-reads and answers the winner's ask, so exactly one round opens.
- Client (`app/duel/[market]/pulse/[matchId]/Rematch.tsx`): `useRematch` polls GET at 1s once the round is settled (the room's own poll stops at `settled`); `RematchCheck` ready check above the result screen's Rematch pill — shown there as one line (title + `clockLabel` countdown + hairline draining meter; its eyebrow, detail and seats are hidden by `app/pulse-result.css`; `theirs` scrolls into view), `RematchButton` in the Rematch slot (`Rematch` / beckoning `Rematch · Ns` (brighter warm fill, soft ring) / outline `Waiting for X… Ns` / disabled once they left — Back to lobby stays). The room also `say`s "X wants a rematch." + `playFeedback` (`page.tsx:321`). `next_match_id` → `router.push` into the new room (`page.tsx:316`). CSS `.rematch-*` in `app/globals.css`, result-screen overrides in `app/pulse-result.css`.

## Verified

Two-player round end to end: auto-match on identical criteria, browse-join by
id, the creator held on the lobby until someone joins, settlement idempotent;
settlement closes remaining positions and releases their reserved stakes
into realized balance
under two simultaneous polls, 3-way join race yielding exactly one winner,
`predict`-phase leave 404-ing the opponent, and an abandoned `open` match
dropping out of listing/matchmaking after ~9s.
