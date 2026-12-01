# ranking

Rank points = the account's current Ember balance (`users.balance`) → tier → "<Tier> <Division>". Pure math in `app/lib/rank.ts` (client-safe); reads in `lib/ranks.ts`. No extra tables or writes — rank moves whenever the balance does.

- Points source: `users.balance` — Arena payouts (`lib/match.ts settleFundsIfNeeded`), 24h Portfolio, stakes reserved for an open/in-progress round (rank dips until it settles or refunds). New accounts start at `INITIAL_BALANCE` 1,000 (`lib/balance.ts`) = Bronze III.
- Tier: `tierForStanding` (`app/lib/rank.ts:37`) over `TIER_REQUIREMENTS` (`:24`): Bronze 0 / Silver 1,500 / Gold 2,500 / Platinum 4,000 / Diamond 7,500 + top 10% + 100 settled Arena rounds / Oracle 15,000 + top 1% + 200 rounds + 55% won of last 50 (ties count as not won).
- Division: `divisionFor` (`:59`) — tier band split into thirds (I/II/III); capped at III when held below the next tier by non-point requirements; Oracle bands are 5,000 wide from 15,000.
- Standing read: `standingsFor` (`lib/ranks.ts:26`) — `rank() over (order by balance desc)` across all `users` rows; topPct = place ÷ accounts × 100 (richest of 100 = top 1%; a lone account = 100%). Career rounds (`matchRecordFor`) only read for Diamond candidates, recent win rate (`settledMatchesFor`, last 50) only for Oracle candidates.
- Labels: `ranksFor` (`:63`, batched by user id) / `rankFor` (`:79`): `rankOverride(handle)` (`RANK_OVERRIDES` `app/lib/rank.ts:98`, `@bkim`/`@danielson` = `Oracle III`) wins, else `rankLabel(standing)`, else `VIEWER_RANK = "Bronze I"` (no `users` row: house bots, signed out). A failed read logs `ranks unavailable` and falls back to `VIEWER_RANK`.
- Consumers: `rankForUser`/`tierForUser`/`matchmakingRankFor` (`lib/profile.ts:147`) → profiles, challenges, matchmaking ladder position ([multiplayer-plan.md](multiplayer-plan.md#ranked-matchmaking)), `GET /api/rank`; `followTarget` (`lib/follows.ts`); post bylines (`lib/posts.ts` toFeedPosts); rail search (`app/api/search/route.ts`); Top Oracles tier + Live in the Arena ring (`lib/sidebar.ts`).
- Tests: `lib/rankPoints.test.ts`.
