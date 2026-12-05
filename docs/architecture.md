# architecture

- Root header (`app/layout.tsx`) is brand | `Omens`/`Arena`/`Wallet` nav | balance + avatar on desktop (see [feeds.md](feeds.md)), while `app/MobileBottomNav.tsx` supplies the dedicated phone navigation (`Omens`/`Arena`/`Wallet`) at or below 768px and the compact mobile header keeps the brand, background picker (`app/SkyPicker.tsx`, signed in), balance, and account control. Routes: `/` (Global feed), `/sanctum` (Oracle Room: rank-only live Pulse room with room feed + mini chat, `app/sanctum/page.tsx`; hidden from both navs, URL-only), `/duel` (the market lobby, moved from `app/page.tsx`), `/wallet` (canonical embedded Base wallet, Portfolio/Activity/Advanced tabs — [wallet.md](wallet.md)), `/welcome` (post-sign-up onboarding — [onboarding.md](onboarding.md)). The bottom-right slot only shows `ActiveMatchBar` during an active match (the idle `QuickTicketBar` plus chip was removed). `/exclusive` (rank-gated feed) still exists but is no longer linked from the header nav. Live ticker on `/duel` reads the client-side BTC feed.
- Beta mode (`NEXT_PUBLIC_BETA_MODE=true`, `app/lib/betaMode.ts`; build-time, needs a redeploy to toggle): `/` renders the Arena lobby (`app/page.tsx`); no desktop top nav — the friend finder (`app/FriendSearch.tsx`) is centered in its place, `.desktop-header-content:has(.header-search)` switching the grid to `1fr auto 1fr` — and no mobile bottom nav (`app/layout.tsx`; `globals.css` drops the bottom-nav offsets via `body:not(:has(.mobile-bottom-nav))`); `proxy.ts` 307s `/wallet`, `/duel/portfolio`, `/exclusive`, `/compose`, `/post/*` → `/`; the arena drops the 24h Portfolio mode and, with only Pulse left, the mode tabs (`app/duel/page.tsx`); no messaging — header Messages button, dock and profile Message button all hidden (`app/layout.tsx:90`, `:113`, `ProfileView.tsx`); BalancePill drops the wallet row + link; friend finder = the rail search's pill + People rows, people only via `/api/search?people=1`, placeholder "Find your friends" ("Search by @handle" while focused), results float under the field and close on an outside press, tabbing away or Esc; the phone header has no room for the field, so ≤768px a magnifier (`FriendSearchButton`, `app/FriendSearch.tsx`, styled as `.notif-bell`) takes the envelope's slot (the phone header has no Messages button; the bell stays beside the avatar) and opens the field (autofocused) in a fixed panel under the header (`.friend-search-sheet`), closing on an outside press, Esc or a followed result; signed in (beta or not), the Arena shows your rank (`YourRank`, `app/duel/ArenaParts.tsx`, from `GET /api/rank` = `{ rank: rankForUser, points: users.balance }`, the rank your profile shows): "Your rank" + `RankBadge` at the right of the call panel's "Make a call" row, and ≤640px (no call panel) pinned to the right end of the market pills' row, only as wide as its content — a borderless read-out (tiny label over badge, divider) — with the pills (no 24h % on phones) filling the rest; signed out the pills fill the row; a next-rank bar (`RankProgressBar`, `rankProgress` in `app/lib/rank.ts`: "N to <next rank>", tier-colored fill across the current division, or the Diamond/Oracle requirements still missing) (`variant="stat"`) takes the chart card's 24h high/low/change cells in the stats box (`.arena-stats.has-rank`, `.arena-stats-rank`), Players kept beside it; signed out the 24h cells show; hidden ≤640px, where it lives in the deck footer between Practice and the sheet icons (`MobileDeck` `rankBar`); tapping Your rank or the bar opens the ranks carousel (`RanksModal`, `app/duel/RanksModal.tsx`, math = `tierView` in `app/lib/rank.ts`: one tier per stage — per-tier emblem, "N embers to <next>" / "You passed this tier" / "N embers to unlock" — a division track I/II/III + the next tier's I greyed with an ember pin at your exact spot, Diamond/Oracle extras, a 6-tier rail, "Back to my rank" off your tier; opens on your tier; arrows / rail / 40px swipe / ←→; own dark tokens + tier colours `.arena-tiers-*` in `globals.css`; bottom sheet ≤640px, centred 480px dialog wider); profiles drop the Omens/Comments/Portfolio tabs (someone else's profile then has no tab bar or panel, `ProfileView.tsx`; your own keeps Matches); onboarding never suggests Omens/Portfolio. APIs stay up.
- Multiplayer Pulse is server-authoritative: a `matches` row owns the round (`db/schema.ts:20`), `/api/match/*` routes own the transitions, clients poll. See [multiplayer-plan.md](multiplayer-plan.md).
- Practice is client-only: Pulse practice reuses `app/duel/btc/pulse/page.tsx?practice=1` without creating a match or reserving a wager. See [practice-mode.md](practice-mode.md).
- `/api/price` and `/api/history` remain stateless proxies to public exchange APIs. The price feed and chart stay client-side in every mode.

## Graph

```
app/layout.tsx (root shell: desktop header, compact mobile header, feature-gated auth provider; imports `app/glass.css` = universal liquid-glass chrome: sticky dark-glass header, violet-black field on `<html>` with transparent `<body>`, `--pg-*` glass tokens, `--app-header-h` offset for sticky rails)
  ├── app/TabNav.tsx (desktop Omens / Arena / Wallet nav, icons + active pill; Sanctum hidden, URL-only)
  ├── app/BalancePill.tsx (ember balance button + balances dropdown; balance rolls, a ±delta chip floats off on change)
  ├── app/AccountMenu.tsx (provider-neutral avatar menu + Profile/sign-out; signed-out Sign in)
  ├── app/MobileBottomNav.tsx (phone Omens / Arena / Wallet navigation; Sanctum hidden)
  ├── app/page.tsx (Global feed: saved posts, lib/posts.ts + lib/engagement.ts; rail boards lib/sidebar.ts)
  ├── app/sanctum/page.tsx (Sanctum: Oracle Room live Pulse + your feed + chat, app/lib/rooms.ts)
  ├── app/exclusive/page.tsx (Exclusive feed: rank gate disabled, unlinked from nav)
  ├── app/wallet/page.tsx (canonical embedded Base wallet: balance, holdings, recent activity, Explore tokens — docs/wallet.md)
  └── app/duel/page.tsx (live lobby, always-dark "Liquid Glass" like the match screen — base `.arena-*` in `app/globals.css`, glass layer + dark tokens in `app/arena-glass.css`, shared `Starfield` from `app/Starfield.tsx`: screen-reader-only `Arena` h1 → Live wins ticker (full bleed, hidden when empty) → toolbar: Pulse/24h Portfolio `.arena-modes` + market pills (`.arena-markets`, ANT selected by default, order ANT NVDA BTC: coin dot, symbol, live 24h %, `Daily` tag on `pickDailyCoin()`) → Pulse = `.arena-stage` grid: chart card (price header — Live badge then a `Volatility: Low/Average/High` badge (6h realized vol from 5-min closes, `vol6h` on `/api/market-stats` (`app/api/market-stats/route.ts`), <0.6% low, >1.5% high, `volatilityLevel` in `app/duel/page.tsx`; pushed to the eyebrow's right edge ≤640px) — + 4-col stat strip, featured live match strip, `ArenaChart`) left, `.arena-call` panel (360px: PULSE wordmark, tutorial nudge, format, round length + wager segments, payout preview, open-lobby avatars/count on one line, Play/Sign in + Practice pinned to the bottom under a `.arena-call-body` that scrolls on its own only as a last resort) right; stacks <1000px → bottom row: Top callers today + Your recent results (`app/duel/ArenaParts.tsx`). >1000px wide, Pulse: `.arena-fold.is-fit` (ticker + toolbar + stage) is content-sized but capped at the viewport under the header (`app/globals.css` "Desktop: the Pulse stage fits one screen"; tighter tiers at ≤820px / ≤740px tall), so Play shows without a page scroll; the bottom row is below the fold. 641–1000px the page scrolls. ≤640px it's one no-scroll screen (`--arena-chrome` = header + bottom-nav padding, `app/globals.css` "Phones: the lobby is one screen"): stat strip, featured strip, `.arena-call` and the bottom row are hidden; the chart flexes to fill; `MobileDeck` (`app/duel/MobileDeck.tsx`) replaces the call panel — one row of round + wager segmented chips, Battle button with the pot, Practice/Learn Pulse links, and trophy/clock buttons opening Top callers / Recent results in a `<dialog>` bottom sheet; ≤760px tall screens compact further)
        └── usePriceFeed() → price, sampled series, status, now
app/duel/[market]/pulse/[matchId]/page.tsx (multiplayer Pulse positions, countdown, result; it and the solo page below render `MatchScreen` (`app/PulseMatch.tsx`) — one 100dvh no-scroll column (top bar, scoreboard, room event bubble, `PulseMatchChart`, controls; full-screen result once settled) with the app header and bottom nav hidden via `body:has(.pm-screen)`, docs/pulse-mode.md)
app/duel/portfolio/page.tsx (solo 24h Portfolio: freely-tradeable spot/leverage positions on Base meme coins)
app/duel/btc/pulse/page.tsx (solo trades, countdown, leveraged P&L, settlement)
  ├── usePriceFeed() → price, sampled series, status, now
  └── <PriceChart /> → pure SVG render, fixed-width scrolling window

usePriceFeed() on mount → GET /api/history (seed)
usePriceFeed() ongoing → wss://ws-feed.exchange.coinbase.com (live ticks, browser-direct)
multiplayer Pulse room → POST /api/match/[id]/action → server multi-position entry/close + settlement
pulse/page.tsx settle() → GET /api/price → fallback if socket stale (solo route)

duel/page.tsx Play → POST /api/match/find-or-create → mode-specific match room; Play/Battle stay lit while busy (`pending` "play" → "found", `aria-busy`, not `:disabled`). On entry (`enterMatch`, `app/duel/page.tsx:319`) `router.push(href, { transitionTypes: ["arena-launch"] })` at once: under that type the lobby `.arena-chart-wrap` and the room's `.lg-screen` share one `<ViewTransition>` name (`app/lib/arenaLaunch.ts`), so the chart box zooms out into the live round screen (.65s) while the rest of the lobby fades (.3s); other navigations between them don't morph. CSS beside `.arena-chart` in `app/globals.css` (incl. an `!important` override of React's hidden root snapshot); 0s under reduced motion
duel/page.tsx Opponent "N waiting" count → GET /api/match/open (3s poll; no lobby list, so no lobby-side join)
duel/page.tsx Recent results → GET /api/match/recent (once per mount, signed in)
duel/page.tsx wins ticker / featured match / top callers / players → GET /api/arena/lobby?market= (5s poll, visible tab; lib/arenaLobby.ts, 5s server cache)
duel/page.tsx market pills' 24h % → GET /api/market-stats (30s poll; Coinbase /stats, 30s server cache); the selected market uses the socket's `day`
match room → GET /api/match/[id] (1s poll: view + heartbeat + lazy settle)
match room → POST /api/match/[id]/{action,leave}
/api/match/* → Neon Postgres (matches); settlement → lib/spotPrice.ts

portfolio room → GET /api/portfolio/session (3s poll: session/positions/history + lazy settle)
portfolio room → POST /api/portfolio/session {stake}, POST /api/portfolio/positions {...}, POST /api/portfolio/positions/[id]/close
/api/portfolio/* → Neon Postgres (portfolio_sessions, positions, portfolio_payouts); pricing → lib/basePrices.ts (DexScreener, Base chain)
/profile (server) → lib/viewer.ts provider display/join-date bridge + lib/profile.ts (profiles) + lib/match.ts (settled matches); Edit profile → saveProfile server action (app/profile/actions.ts) → profiles upsert; feature-gated app-owned avatar + banner bytes → GET /api/profile/{avatar,banner} (own, or `?handle=` for public profiles); Clerk photo remains the default-path fallback until cutover
/api/session POST → same-origin/Bearer validation → CDP validateAccessToken → canonical smart account → atomic users upsert + app_sessions insert (other devices' sessions kept, `lib/appSession.ts:81`); GET → read-only cookie lookup the CDP bridge tries before exchanging a token (`app/auth/AuthProvider.tsx`); DELETE → guarded current-session revoke; DELETE /api/session/all → current-token authentication + atomic all-session revoke; both clear the cookie (feature-gated, inactive by default)
getViewer() → Clerk by default; when EMBEDDED_WALLET_AUTH_ENABLED=true, hashed __Host-prophecy_session lookup → users canonical wallet, with no Clerk fallback
/api/wallet/intents → typed send validation → transaction_intents; confirm/submit/broadcast → guarded state transitions + sponsored-spend counters
/api/wallet/reconcile → CDP user-operation status → included/reverted/dropped; /api/wallet/activity merges local durable rows with confirmed Alchemy activity
/api/tokens/search, /api/tokens/prices → lib/basePrices.ts (token search + batch price quote); /api/tokens/trending, /api/tokens/history → lib/tokenHistory.ts (GeckoTerminal)

/api/history → api.exchange.coinbase.com (trades + candles, both, merged)
/api/price   → lib/spotPrice.ts → Coinbase Exchange ticker → api.coinbase.com spot → api.binance.com fallback chain

duel/page.tsx Play controls → "Practice with play money" under Play; first-timer nudge (hidden once finished) → /duel/tutorial (client-only lessons + live round vs bot, docs/tutorial.md)
```

Multiplayer ANT (daily coin, Hyperliquid `xyz:ANT` perp), NVDA (`xyz:NVDA`) and BTC Pulse are wired up in the lobby; ETH stays priceable (`lib/spotPrice.ts` `PRODUCT_BY_MARKET`) so old rounds settle (same room, `/duel/[market]/pulse/[matchId]`; solo practice serves both via `app/duel/btc/pulse/page.tsx?practice=1&market=`). The 24h Portfolio (solo,
DB-backed — see [portfolio.md](portfolio.md)) is wired up identically across
all three market tabs, since it's asset-agnostic (token search picks the
coin, not the lobby's market switcher). The mode switcher
(`MODES` in `app/duel/page.tsx`) has two entries: Pulse, which goes
through matchmaking with no fixed URL (Play posts to `find-or-create` and
routes to the room), and the 24h Portfolio, whose `href` keeps
`/duel/portfolio` linkable while selecting it renders
`<PortfolioGame />` inline in the lobby (same as the retired
`Battle24h` widget did for 24h Reading). Pulse takes
its stake and leverage in-round; so does the 24h Portfolio.

## Modules

| File | Responsibility |
| --- | --- |
| `app/page.tsx` | Global feed: saved posts (`lib/posts.ts feedPosts`) + engagement, `FeedSidebar` boards from `lib/sidebar.ts` |
| `app/exclusive/page.tsx` | Exclusive feed: empty (nothing can be posted there yet); rank gate disabled; not linked from the header nav |
| `app/sanctum/page.tsx` | Oracle Room: coin toggle, live chart + trading dock, simulated room trade feed with coin filters, mini chat — see [sanctum.md](sanctum.md) |
| `app/TabNav.tsx` | desktop Omens/Arena/Wallet header nav (Sanctum hidden, `/sanctum` URL-only), active pill via `usePathname()` |
| `app/MobileBottomNav.tsx` | dedicated sub-768px bottom navigation for Omens, Arena, and Wallet (Sanctum hidden) |
| `app/MobileChromeAutoHide.tsx` | sub-768px scroll-direction auto-hide for the header + bottom nav via `html[data-chrome]` ([feeds.md](feeds.md)) |
| `app/PostCard.tsx` | shared post rendering for both feed pages |
| `app/lib/posts.ts` | client-safe feed shapes (`Post`, `Reply`, `Share`, …), no data |
| `app/lib/rank.ts`, `lib/ranks.ts` | rank math (tiers, divisions) + rank reads from Ember balance — [ranking.md](ranking.md) |
| `app/duel/page.tsx` | live lobby: mode switcher, market pills, price header + stats, Pulse controls, matchmaking + open-match count, lobby polls (moved from `app/page.tsx`) |
| `app/duel/ArenaChart.tsx` / `app/duel/ArenaParts.tsx` | lobby chart ([chart.md](chart.md)); wins ticker, featured match strip, top callers, recent results, avatar/skeleton |
| `lib/arenaLobby.ts` + `app/api/arena/lobby/route.ts` | public lobby reads: last-24h public wins (accounts with a handle only), one live public round with each seat's net side + realized/open P&L at spot, 24h top callers (`rankedRecords`, `lib/sidebar.ts`), presence online count |
| `app/api/market-stats/route.ts` | Rolling 24h open/high/low/last for btc (Coinbase) and nvda/ant (Hyperliquid 15m candles), plus `vol6h` (6h realized vol, 5-min candles) |
| `app/wallet/page.tsx` + `app/wallet/*` | wallet dashboard: balance hero, coin grid/detail, activity timeline, mock creator earnings — see [wallet.md](wallet.md) |
| `app/lib/useWalletConnection.ts` | canonical smart-account identity + public native-balance polling from the validated auth context |
| `app/lib/wallet.ts` | display/Base helpers only: `BASE_CHAIN_ID`, `isBaseChain`, ETH formatting, address shortening (no wallet provider) |
| `app/api/wallet/*` (`holdings`, `eth`, `history`, `search`, `trending`, `new`, `prices`, `activity`) | no-auth mirrors of `lib/alchemy.ts`/`lib/basePrices.ts`/`lib/tokenHistory.ts` for a connected wallet (see [wallet.md](wallet.md)); never throws, degrades to `[]`/cached data; `activity` is unused by any UI right now |
| `app/duel/[market]/pulse/[matchId]/page.tsx` | multiplayer Pulse room: position actions, live P&L, countdown, result |
| `app/duel/portfolio/PortfolioGame.tsx` + `SessionHeader.tsx`/`TokenSearch.tsx`/`TradeTicket.tsx`/`OpenPositions.tsx`/`ClosedPositions.tsx` | 24h Portfolio game: session start, live-priced token search, spot/leverage trade ticket, open/closed position lists — embedded inline in `app/duel/page.tsx`'s mode switcher and wrapped standalone by `app/duel/portfolio/page.tsx` |
| `lib/portfolioRules.ts` | pure 24h Portfolio math/constants, no DB import — client-safe, mirrors `lib/pulse.ts` |
| `lib/basePrices.ts` | DexScreener wrapper: Base-only token search + batched/cached price lookup + token meta (logo, 24h change), shared by `/api/tokens/*` and portfolio settlement |
| `lib/tokenHistory.ts` | GeckoTerminal wrapper: 24h hourly history + trending Base coins, budgeted under its ~30 req/min limit |
| `lib/portfolio.ts` | 24h Portfolio DB layer built on `portfolioRules.ts`: session start, guarded position open/close, lazy settlement, payout ledger |
| `app/api/portfolio/session/route.ts` | `GET` current session/positions/history (settles a past-due session first), `POST` starts a session |
| `app/api/portfolio/positions/route.ts`, `app/api/portfolio/positions/[id]/close/route.ts` | open/close a position at the live price |
| `app/api/tokens/search/route.ts`, `app/api/tokens/prices/route.ts` | thin wrappers over `lib/basePrices.ts` |
| `app/api/tokens/trending/route.ts`, `app/api/tokens/history/route.ts` | thin wrappers over `lib/tokenHistory.ts` |
| `app/ActiveMatchBar.tsx` | global bottom pill for a match running off-page; mounts `PulseMiniDock` while the active match is Pulse in `countdown` |
| `app/PulseMiniDock.tsx` | condensed Pulse trading controls (stake/leverage/long/short/close) shown from `ActiveMatchBar` on hover (desktop) or tap (touch), same `/api/match/[id]/action` calls as the full room |
| `app/lib/playerId.ts` | anonymous per-browser id in `localStorage` |
| `lib/match.ts` | `MatchView` role-scoping, presence, guarded settlement — shared by every `/api/match/*` route |
| `lib/spotPrice.ts` | Coinbase Exchange→Coinbase spot→Binance fallback chain (Hyperliquid for `HYPERLIQUID_COINS`) + `productForMarket`; shared by `/api/price` and settlement |
| `app/api/match/*` | match lifecycle: find-or-create, view/heartbeat/settle, join, action, leave, open list |
| `db/schema.ts` | `users` (Clerk id until cutover, then CDP end-user id; balance, canonical wallet columns), `matches` (one row per networked round; `invited_user_id` = a private round: a challenge's, or joined by invite link), `portfolio_sessions`/`positions`/`portfolio_payouts` (one row per 24h Portfolio session, its independent spot/leverage position lots, and each session's idempotent payout), `profiles` (one row per Clerk user who edited their profile; unique `handle`, banner preset or base64 image, pinned won-match ids), `challenges` (pending/canceled challenge requests from profiles; one pending per challenger→target via partial unique index; stake reserved per seat when its round is taken; `stake` 0 = no stakes; `target_user_id` for real accounts; `accepted` + `match_id` once accepted, `db/challenge-matches.sql`), `presence` (user id → `last_seen_at`; header heartbeat, `db/presence.sql`), `rematches` (settled round → its Rematch ask and next round, `db/rematches.sql`, see [multiplayer-plan.md](multiplayer-plan.md)), `follows` (one row per follow: `follower_id` → `target` = user id (old `@handle` rows from retired mock traders ignored); PK both, index on `target`; nothing seeded; `db/follows.sql`), `topic_prefs` (per-account followed/muted feed topics) + `topic_signals` (engagement rows for inferred interests; `db/topics.sql`, see [feeds.md](feeds.md)), `direct_messages` + `direct_message_media` + `direct_threads` (DMs with optional shared `post_id`, their ≤4 photos, and each side's read/accepted/cleared state; `db/messages.sql`), `blocks` (blocker → blocked user ids; `db/blocks.sql`) — see [messages.md](messages.md) — see [profiles.md](profiles.md) |
| `lib/profile.ts`, `app/profile/actions.ts`, `app/api/profile/banner/route.ts` | own-profile storage: read (no banner bytes), upsert (partial), handle owner lookup, pins, public profile by handle (`publicProfileFor`), people search (`searchProfiles`); validated `saveProfile` / `saveProfileBasics` / `checkHandle` / `togglePinnedMatch` / `followProfile` server actions; banner image route (own, or public by `?handle=`) |
| `lib/follows.ts`, `lib/challenges.ts`, `lib/presence.ts`, `app/profile/challengeActions.ts`, `app/api/presence/route.ts`, `app/api/search/route.ts` | follows (`followTarget`, counts, save); challenges (send / cancel / decline / dismiss, `incomingChallengeViews` for the bell, sent list); presence (`touchPresence` / `clearPresence` / `isOnline`, 90s window on the DB clock, writes throttled to every 10s); `POST /api/presence` (heartbeat → closes abandoned challenge rounds, then incoming + accepted challenges + unread message counts (`messageSummaryFor`, [messages.md](messages.md)); `{away:true}` = offline; `mutationRequestFailure` origin/JSON check), `GET /api/presence?handle=` (friend's online status, 404 for non-friends); `GET /api/search?q=` (rail search: accounts + saved posts; `&people=1` accounts only, for the Arena friend finder); `GET /api/rank` (`app/api/rank/route.ts`: `ensureUser` then the viewer's `rankForUser` + `points` (Ember balance), 401 signed out; Arena badge + next-rank bar, any signed-in viewer) |
| `app/welcome/*`, `app/lib/onboardingQuestions.ts`, `lib/onboarding.ts` | post-sign-up flow: profile basics + survey, `finishOnboarding` action, `onboarding` table reads/writes, then the Pulse tutorial — see [onboarding.md](onboarding.md) |
| `app/duel/btc/pulse/page.tsx` | solo trading state, countdown, leveraged P&L, settlement, layout |
| `app/duel/tutorial/*` | Pulse tutorial: scripted lessons (`lessons.ts` paths/math, `LessonChart.tsx`, `ScriptedLesson.tsx`), live round vs bot (`LiveRound.tsx`, `live.ts`), done flag (`progress.ts`) — see [tutorial.md](tutorial.md) |
| `app/api/match/[id]/action/route.ts` | server-priced Pulse entry, close, and reverse actions |
| `app/duel/btc/pulse/trading.ts` | pure buy/sell portfolio accounting and full-position clamping — **no importers yet**, the page tracks a single leveraged position instead |
| `app/usePriceFeed.ts` | websocket, history seed, reconnection, sampled series |
| `app/PriceChart.tsx` | pure props→SVG, no fetch, no state |
| `app/feedConfig.ts` | `WINDOW_MS`, `MIN_WINDOW_MS`, `SAMPLE_MS`, `LOBBY_WINDOW_MS` (5min lobby override), `MAX_WINDOW_MS` + axis interval defaults — shared by hook, seed route, chart |
| `app/api/price/route.ts` | REST spot price, 2-source fallback chain |
| `app/api/history/route.ts` | chart seed for the full window: trades + candle backfill, merged |
| `app/layout.tsx` | root HTML, header shell, server-selected `AuthProvider` (Clerk default; CDP only behind `EMBEDDED_WALLET_AUTH_ENABLED=true`), metadata, Tailwind import; `<html data-theme="obsidian">` (no theme picker) |
| `app/theme.ts` | `Theme` (`"obsidian"` only), `DEFAULT_THEME` |
| `app/SkyPicker.tsx` | header background picker (desktop + mobile, signed in, old theme-picker slot): rank sky = viewer's tier (`GET /api/rank`) or any tier below; reuses `.theme-menu`/`.theme-swatch[data-rank]` CSS; on phones its popover is viewport-bound below the header (`app/globals.css`) |
| `app/skyChoice.ts` | `localStorage.sky` choice store; unset = follow rank; `skyForRank` clamps a stored tier above the viewer's rank down to it; read by `app/RankBackgroundHost.tsx` |

## Theming

- Three themes, one token set. `:root` = Navy, `[data-theme="light"]` (Moonstone: neutral `#f7f7fa` page, white cards with a `--line` border + `--card-shadow`, header on the page bg with a `--header-line` rule, violet brand; depth from borders + soft shadows, no glow) redefines the same names (`app/globals.css:51`), `[data-theme="obsidian"]` (default) overrides only what differs from Navy (`app/globals.css:99`) plus a few obsidian-scoped rules right after it (active nav pill; `+ Trade` violet outline, shared with Moonstone). Weights: every `font-weight` in `app/globals.css` is `calc(N + var(--fw-bump))`; `--fw-bump` is 0 except Moonstone (50), which also bumps Tailwind `--font-weight-*` tokens and SVG `<text font-weight>` attrs (`:148`) — new weights must use the same `calc`. No color literal belongs anywhere else — `PriceChart.tsx`, the match room and `pulse/page.tsx` use `var(--…)` in Tailwind arbitrary values, SVG presentation attributes and inline `style` alike.
- Obsidian only: no picker, no stored preference. `app/layout.tsx` renders `<html data-theme={DEFAULT_THEME}>`; a leftover `localStorage.theme` is ignored. Navy (`:root`) and Moonstone (`[data-theme="light"]`) CSS remain but nothing sets them.

## Invariants (do not violate silently)

- Websocket stays client-side (no key needed, no relay hop). Do not move to server without reason.
- `feedConfig.ts` constants must stay shared, not duplicated (`app/feedConfig.ts:3-10`) — divergence = visible seam between seeded and live chart segments.
- The chart's x-domain is a **fixed window ending now**, never the extent of the data (`app/PriceChart.tsx:101-108`). Deriving it from the data is what made the axis cram as points accumulated.
- `trim()` and `/api/history` must cut at the same `windowMs + SAMPLE_MS` (default `WINDOW_MS`; the lobby passes `LOBBY_WINDOW_MS` to both via `usePriceFeed`'s `windowMs` option and `?windowMs=`), one sample wider than the window, and both also keep the newest point older than that cut (`app/usePriceFeed.ts:28`, `app/api/history/route.ts`) — the chart interpolates its left-edge crossing from it; candle points are up to 60s apart, so one sample of slack alone left the 5-min lobby line starting up to a minute in from the edge.
- Every API route: `export const dynamic = "force-dynamic"`. Price, history, match views and portfolio state also send `Cache-Control: no-store` (`app/api/price/route.ts:3`, `app/api/history/route.ts:3`, `app/api/match/[id]/route.ts:3`, `app/api/portfolio/session/route.ts`, `app/api/tokens/*`). Never cache a price or a round at the HTTP layer — this is distinct from the intentional in-memory TTL caches in `lib/basePrices.ts` and `lib/tokenHistory.ts`, which exist purely to stay under DexScreener's/GeckoTerminal's rate limits and are never surfaced as an HTTP cache header.
- Match state transitions are single guarded `UPDATE ... WHERE <guard> RETURNING *` statements, never read-then-write: `neon-http` has no transactions or row locks, so the guard *is* the lock (`app/api/match/[id]/action/route.ts:89`). 0 rows back means someone else won — re-read, never retry blindly.
- The opponent's positions are withheld server-side until `countdown`, not hidden in the client (`lib/match.ts:182-187`). Anything added to `MatchView` must be safe for the other player to read.
- `matches` timestamps are `timestamptz`; a bare `timestamp` column stores the writer's local time and silently breaks presence across timezones (`db/schema.ts:29-35`).
- All fetch paths degrade, never throw to the user: history → trades ∪ candles → `[]` (`app/api/history/route.ts:88-110`); price → Coinbase Exchange → Coinbase spot → Binance → 502 (`lib/spotPrice.ts:47-63`); match poll failure → keep polling, never eject the player (`app/duel/[market]/pulse/[matchId]/page.tsx:111-114`); settlement price outage → row stays in `countdown`, next poll retries (`lib/match.ts:103-106`).
- `PriceChart` holds only its time and price wheel zoom levels (`docs/chart.md` → Zoom), and otherwise stays a pure function of props — including its clock, which arrives as the `now` prop rather than a `Date.now()` read or an interval of its own (`app/duel/[market]/pulse/[matchId]/page.tsx:201`). Round/freeze logic belongs in the match room (`app/duel/[market]/pulse/[matchId]/page.tsx:132`), not the chart. Same for server timestamps: the room converts them off the server clock (`app/duel/[market]/pulse/[matchId]/page.tsx:55-62`, `:121`), and the chart just draws whatever `roundStart`/`trades` it gets.
- Light-only depth tokens (`--chart-fx`, `--chart-dot-*`, `--fan-*`, `--select-*`, `--card-wash`, `--payout-*`, `--price-flash`, …; list at `app/globals.css:37`) are defined only in the light block; each use site carries the dark look as its `var()` fallback, because dark defaults mix in `--chart-line`, which is per-`[data-market]` and can't resolve on `:root`.
- Color literals stay out of components: add a token to `app/globals.css` and define it in the `:root` and light blocks (and obsidian if Navy's value doesn't fit), or the toggle silently breaks in one theme.
- The arena lobby may read `usePriceFeed()` for live market display (`app/duel/page.tsx:144`), but settlement logic stays out of it — multiplayer Pulse settles on the server (`lib/match.ts:98`), solo Pulse in its own page.
- Pulse long/short reuse `--chart-up`/`--chart-down` (`app/duel/btc/pulse/page.tsx:16-17`), so a chart marker matches the control that placed it. P&L sign uses `--positive`/`--negative` (`:71`).

## Round data flow (multiplayer Pulse, sequence)

1. lobby Play → `POST /api/match/find-or-create` → guarded join or a new `open` row → `router.push` to the room
2. room mounts → `/api/history` seeds the series, socket opens, 100ms clock starts, 1s poll begins
3. each poll → one `UPDATE ... RETURNING *` that heartbeats *and* reads; server returns a role-scoped view + `serverNow`
4. the first poll past the 5s pre-round deadline flips `status` to `countdown` and stamps `roundStartAt` (`lib/match.ts:80`)
5. client corrects for clock skew, counts down to `roundStartAt + timerSeconds` on a 200ms interval
6. first poll past the deadline settles server-side: `getSpotPrice()` → closes remaining positions and realizes P&L → higher P&L wins, written under a `status='countdown'` guard
7. clients see `settled`, show both P&Ls, freeze the chart with the final point pinned to the deadline, and stop polling
8. “Rematch” opens a new row with the same seats once both press it (`lib/rematch.ts`); Back to lobby returns to matchmaking
