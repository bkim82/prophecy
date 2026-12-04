# chart

`app/PriceChart.tsx`. Props→SVG, no fetch, no chart lib. Local state holds independent time and price wheel zoom levels (see below) — view concerns with no caller that cares (hand-rolled — cheaper than configuring a lib for tight-zoom axes + trade markers + round-band shading + wall-clock tick axis). Visually it shares its glow/starfield/orb vocabulary with the lobby chart (`app/MarketChart.tsx`, see bottom section) — same CSS classes, reused rather than redefined, but a separately-maintained geometry/data pipeline (see that section's note on why the two charts stay independent).

## Geometry

- At rendered widths ≤560px, the chart switches to a 520×440 viewBox with expanded padding and label sizes (`app/PriceChart.tsx:213-220`, `:465-479`) so the full chart remains visible without shrinking mobile text to desktop scale.
- Desktop `viewBox` is 880×400 and scales via CSS `h-auto w-full`; compact mode uses 520×440 (`app/PriceChart.tsx:237`) — resolution-independent; DOM measurement is used only to route wheel events between axes, and for `fill`.
- `fill` prop (no current caller — the Pulse pages moved to `app/PulseMatchChart.tsx`, below): at `FILL_QUERY` ≤640px (`app/PriceChart.tsx:56`, must match `.price-chart.is-fill` in `app/globals.css`) the container flexes to its parent's height, the SVG is absolutely inset, and a ResizeObserver sets the viewBox height to `520 × box h/w` (clamped 180–1100) so the plot stretches without distorting text; compact bottom pad drops 62→40 (`:245`). Above 640px it's ignored.
- `PAD` top 20 / right 86 / bottom 44 / left 12 (`app/PriceChart.tsx:47`). Compact right padding is 100 (`:225`). Right reserves price-label space and the live price pill; bottom reserves the time axis (ticks + clock labels).
- `x()` maps ts→horizontal over the **fixed window**, not the data extent; the live edge lands at 84% of plot width, matching `MarketChart`'s 16% future-time region before the price axis; `y()` maps price→vertical (`app/PriceChart.tsx:345-346`).

## Time window (fixed width, scrolling)

- `t1` = `max(now, last point)`, `t0` = `t1 - viewMs`; the price history maps to the first 84% of the plot and the remaining 16% maps to future wall-clock time with axis ticks but no price data (`app/PriceChart.tsx:257-268`, `:373-379`). The domain width is constant from the first frame, so the axis scrolls left instead of compressing as points accumulate. `viewMs` is `windowMs` unless the wheel has zoomed in — see Zoom.
- `now` comes in as a prop from `usePriceFeed` (`app/duel/[market]/pulse/[matchId]/page.tsx:201`), which ticks it every `CLOCK_MS`=100ms (`app/usePriceFeed.ts:11`, `:48-51`) — ~1px of travel per tick at the default window. A silent socket scrolls the axis past the last point rather than freezing the chart.
- `frozen` pins `t1` to the last point so a settled chart stops scrolling (`:147-151`).
- `windowSlice()` clips to `[t0, …]` and **interpolates** the price where the line crosses the left edge (`:104-112`), so a scrolled-past segment ends on the axis instead of floating in. Needs a point outside the window — `trim()` and `/api/history` both cut at `windowMs + SAMPLE_MS` and keep the newest point before the cut.
- Every point older than the window → `windowSlice` returns `[]` → placeholder. That is the dead-feed rendering.
- Price scale is computed from the **visible** slice only, so scrolled-off extremes don't hold the axis open.

## Zoom (wheel)

- `zoomMs` and `priceScale` are independent local states (`:127-139`). `viewMs` = `clamp(zoomMs, minWindowMs, windowMs)`; every time-geometry read uses `viewMs`, never the prop.
- Range: `windowMs` 1min (widest, the default) -> `minWindowMs` 30s (tightest). Zooming *out* past the default is not offered - `trim()` holds exactly `WINDOW_MS + SAMPLE_MS`, so a wider view would draw an empty left half.
- Scrolling over the plot zooms time; scrolling over the right-side price gutter zooms price (`:161-196`). The gutter is derived from the rendered SVG bounds so it stays correct when responsive CSS scales the viewBox (`:163-171`). A transparent final SVG layer supplies the `ns-resize` cursor and a price-zoom tooltip (`:519-528`).
- Price range starts at auto-fit (`priceScale=1`) and expands symmetrically around the fitted midpoint up to 32× (`:52-55`, `:172-181`, `:220-226`). It never tightens enough to clip visible data.
- Both axes are multiplicative: `scale *= exp(deltaY x px x ZOOM_RATE)`, `ZOOM_RATE`=0.0015 (`:49-58`, `:172-176`, `:185-189`). A notch feels identical at either end of the range; a linear step would not.
- `deltaMode` normalised to px via `DELTA_PX` (`:56-58`) - Firefox reports lines (3), not pixels (100).
- **At an axis limit the event is not consumed** (`:178`, `:190-195`): scrolling resumes moving the page exactly when there is no zoom left in that direction.
- Listener attached manually with `{ passive: false }` (`:198-202`) - React registers `onWheel` passively at the root, where `preventDefault()` silently does nothing.
- `ready` (visible >=2 points) is an effect dep (`:155`, `:201-202`) because the placeholder and the chart are different elements; without it the wheel binds to the placeholder and is lost when the first points arrive. Both carry `containerRef` (`:207`, `:266`).
- Double-click resets time to `windowMs` and price to auto-fit (`:267-272`).
- Current time and price scales render top-left of the plot, opposite the `settled` chip (`:289-293`); `spanLabel()` formats `30s` / `1m 30s` / `3m` (`:81-89`).
- Zoom is *not* reset between rounds and does not affect settlement - it only changes what is drawn.
- Right edge stays pinned to `t1`; zoom eats from the left. Cursor-anchored zoom would be wrong here: on a live feed the right edge has to keep meaning "now".

## Configurable intervals

Props, defaulting to `app/feedConfig.ts` (`:115-125`). A future settings UI overrides per render; nothing else needs to change.

| Prop | Default | Effect |
| --- | --- | --- |
| `windowMs` | `WINDOW_MS` 1min | domain width at full zoom-out; also the zoom ceiling |
| `minWindowMs` | `MIN_WINDOW_MS` 30s | zoom floor (tightest span the wheel reaches) |
| `xIntervals` | `X_INTERVALS` 6 | labelled time ticks across the window |
| `yIntervals` | `Y_INTERVALS` 4 | gaps between price gridlines (⇒ `yIntervals + 1` lines) |
| `xMinorPerInterval` | `X_MINOR_PER_INTERVAL` 2 | unlabelled subdivisions per major tick |

## Scaling (y)

- Fitted range = visible high-to-low `dataSpan`, padded 6% each side; `priceScale` expands that span around its midpoint (`:215-226`). Not zero-anchored — a $5 BTC move must read as a real swing.
- Flat-price edge case: `dataSpan` falls back to `rawHigh * 0.0002` (avoids div/0).
- `gridValues` = `yIntervals + 1` values evenly spaced high→low (`:242-245`). Keyed by index — the values are floats, not stable ids.
- Price labels switch to 2 decimals when visible span < $25 (`:74-79`).

## Time axis

- `majorMs` = `niceStep(viewMs / xIntervals)` — snapped up to the next entry in `NICE_STEPS_MS` (1s…1h, `:63-72`, `:249`). Any `xIntervals` therefore lands on a round unit; the tick *count* can come out ±1 of what was asked (7 intervals over 1min → a 15s step → 4 labels). Round times beat an exact count. This is also what makes zoom cost nothing: the tick *count* holds across the range while the step walks 15s → 10s → 5s.
- Minor step = `majorMs / xMinorPerInterval`. Ticks snap to wall-clock boundaries and continue through `axisT1`, so the 16% future region shows times even though it has no price samples (`app/PriceChart.tsx:369-377`).
- Because ticks are epoch-aligned and the window slides continuously, the visible count varies by ±1 as the window scrolls. Spacing never changes — that is the property that matters.
- Labelled tick = `t % labelEvery === 0`; label = `HH:MM:SS` local, `hour12: false` (`:91-97`, `:324-356`).
- `labelEvery` thins to a multiple of `majorMs` if labels would sit closer than `MIN_LABEL_GAP`=42px (`:255-259`). At the defaults → 132px apart → no thinning. `xIntervals=60` → thins to 18 labels.
- Labelled ticks: 8px mark (`#a3a3a3`) + faint full-height gridline (`#f7f7f7`); unlabelled: 5px mark (`#d4d4d4`) (`:324-356`).
- A label is dropped within 22px of either plot edge so centred text cannot hang into the frame or price axis (`app/PriceChart.tsx:541-565`).
- SSR-safe: `toLocaleTimeString` never runs on the server — the server render has no points and hits the placeholder.

## Layers (back→front)

1. Seeded starfield, `.mc-stars`/`.mc-star` (constant `:161-176`, rendered `:444-455`) — same twinkling field as the lobby chart, reused by class name (see bottom section).
2. Zoom-level text, top-left (`:457-461`)
3. Price gridlines + right-edge price labels beyond the 16% future-time region, with another 16 SVG-unit gutter offset; a label within 14px of the live pill is dropped (`app/PriceChart.tsx:504-531`).
4. Time axis: baseline, minor ticks, major clock labels, including future wall-clock ticks (`app/PriceChart.tsx:534-570`).
5. Round band: translucent brand-gradient rect `roundStart`→live edge, a pulsing "LIVE ROUND" chip (`.pc-chip.is-live`) pinned to the live edge while not frozen (`app/PriceChart.tsx:581-610`).
6. Future projection: compact green-up/red-down cone and flowing rays from the live point across the future-time region, plus a vertical now line; hidden once frozen (`app/PriceChart.tsx:613-632`).
7. Price line: monotone cubic curve (reveal-sweeps in via `.mc-reveal` on mount/round change), colour = direction (green if the latest value is ≥ the window's open, else red), stroke fades brighter toward the head, area fill + blurred glow duplicate beneath the crisp line (`app/PriceChart.tsx:635-640`).
8. Trade markers — see below
9. Current price: a pulsing orb (aura + shockwave + sparks + spinning halo + ping, `.mc-aura`/`.mc-head-pop`/`.mc-orb`) while live, a plain dot once `frozen` (`app/PriceChart.tsx:746-759`).
10. Live price pill in the right gutter on a dashed line from the head; `settled` chip, top-right above the live-data region, only when `frozen` (`app/PriceChart.tsx:761-775`).
11. Hover crosshair (`scrub`): dashed vertical line, dot, and a time/Δ-vs-open tooltip, following the pointer; hidden once it crosses into the price-zoom gutter (`app/PriceChart.tsx:778-797`).

## Round band

- Drawn whenever `roundStart <= t1`; its left edge clamps to `t0` (`:365-366`), so a round that started before the window still shades the whole visible stretch. Fill is a brand-coloured gradient, not a flat tint.
- Its own dashed boundary is drawn, glowing, only when `roundStart > t0` (edge actually in view) (`:550`). The "LIVE ROUND" chip (`.pc-chip.is-live`, a pulsing dot + text) renders instead of plain text, and only while the round isn't `frozen` (`:561-567`).

## Trade markers

- `TradeMarker` uses `side: long|short`, `action: entry|exit|reverse`, an optional `owner: "you"|"sibyl"` (default `"you"`), and an optional `pnl` (`:14-23`).
- Entries render as circles with `L`/`S`, exits as squares with `×`, reversals as diamonds with `R`, each wrapped in a `drop-shadow` glow in its side colour (`:620-660`). An `owner: "sibyl"` marker gets a dashed outline and slightly reduced opacity instead of a second colour, so the same glyph vocabulary reads as "whose trade" without adding a palette.
- Stroke is the `UP`/`DOWN` token by side; the glyph sits on a `var(--surface)` fill so it stays legible in both themes.
- A `pnl`-bearing exit/reverse marker is a candidate for the P&L toast (below); markers without `pnl` (e.g. entries) never show one.

## Open-entry line

- An optional `openEntry: { t, p, side } | null` prop (`:32`) draws a dashed horizontal line at that price from the entry time out to the live head, with a small price-label chip pinned at the plot's left edge (`:587-618`). Callers pass this only while a position is actually open; `null` renders nothing.

## Exit P&L toast

- Of all markers with a `pnl`, only the one with the newest `t` gets a floating signed-`$` callout (`:662-686`), coloured `--positive`/`--negative`, that fades out over ~1.6s (`.pc-pnl-toast`, `app/globals.css`, disabled under `prefers-reduced-motion`). Keyed by `${t}-${action}` so it doesn't replay on an unrelated re-render, and historical markers stay plain so a multi-reverse round doesn't clutter.

## Freezing

Settlement passes frozen snapshot + `frozen={true}` (`app/duel/[market]/pulse/[matchId]/page.tsx:136`, `:211`). Chart response: pin `t1` to the last point, stop the orb's pulse/aura/sparks, show the `.pc-chip.is-settled` chip. Chart has no round concept — renders whatever it's given.

## Empty state

Visible slice <2 points → fixed 400px placeholder "Waiting for price data…" (matches rendered chart height, prevents layout jump) (`:303-311`).

## Arena lobby chart (`app/duel/ArenaChart.tsx`)

Renders in the `/duel` chart card (`app/duel/page.tsx`). Reuses `MarketChart`'s exported helpers (`useFrameClock`, `useReducedMotion`, `windowSlice`, `monotonePath`, `priceAt`, `formatChartPrice`) and its look: line/glow/area/head/pill-entrance markup reuses the global `mc-*`/`market-chart-*` classes (`app/globals.css`, Lobby ticker chart block); layout, grid, pill and scrub are `.arena-chart*` (Arena lobby block).

- Window `LOBBY_WINDOW_MS`=5min (`app/feedConfig.ts`); the page asks `usePriceFeed(..., { windowMs })` for that much history. Head at `NOW_FRAC`=76% of plot width.
- y fits the slice padded `Y_PAD`=14%, half-span floored at `MIN_HALF_SPAN`=±0.03% of the live price, then widened so the head keeps `HEADROOM`=30% of the span above and below (the beam always has room). Eased like MarketChart (`HEAD_TAU_MS`/`RANGE_TAU_MS`).
- Line, glow, area tint, orb, pill, sparks in the market colour (`--chart-line`/`--chart-point` from `main.arena[data-market]`), same gradients as MarketChart (stroke faint → full at head, area fades to `--violet`, masked in from the left; stop colours `CHART_AREA_LOW`/`CHART_ORB_*` exported from `app/MarketChart.tsx`). Dashed open line at the window's first price.
- Moonstone (light tokens, `app/globals.css` light block): 2px line, no glow/aura/sparks/ping (`--chart-fx: none`), area = line colour 12% → 0, head = white dot + 2.5px line-colour ring + 20% halo, beam in `--fan-up`/`--fan-down` (= `--chart-up`/`--chart-down`), gridlines `--chart-grid`, axis labels 11px `--muted-dim`, pill solid line colour with white text. Dark themes keep the glow look via the `var()` fallbacks.
- Line drawn through `lineKnots()` (`app/duel/ArenaChart.tsx:57`): drops carried-forward repeat samples and merges points < `SAME_MOMENT_MS`=250ms apart (candle close + next open from the history seed), so flat runs ending in a jump interpolate instead of stair-stepping. Scrub reads the same knots; the y-range still fits the raw slice.
- Same entrance as MarketChart (line sweeps in → orb pops → beam fades in → pill slides in; re-plays on market change via `key={label}`); gridlines fade in staggered (`.arena-chart-grid-row`).
- Ahead of the head: a lighthouse beam (`ChartBeam`, exported from `app/duel/ArenaChart.tsx` and reused by the Pulse match chart; `.arena-beam*`, `app/globals.css` Arena lobby block) rotating ±30° about the head every 4s, tinted `--fan-up` while pointing up and `--fan-down` while pointing down (colour keyframes flip at the 25%/75% level crossings; gradient stops use `currentColor`, so gradients live inside each animated group). Length `BEAM_LEN_FRAC`=0.5 of the space right of the head, capped `BEAM_MAX_LEN`=120px. Soft edges: three stacked sectors (`BEAM_LAYERS`) with a radial falloff from the lamp under a beam-only `feGaussianBlur` (`BEAM_BLUR`=4.5% of length) then `feColorMatrix` saturate (`BEAM_SATURATE`=1.2); core is white only at the lamp, then the beam colour. Additive blend (`plus-lighter`, `screen` fallback; normal in Moonstone except on `/duel` and the match screen, which are always dark), drawn after the grid, live line and pill so it lights them where it passes; plus a white-hot core, a faint afterimage trailing the sweep, drifting dust motes (`BEAM_MOTES`) and a pulsing lamp glow behind the orb. Clipped to the plot right of the head; hidden under reduced motion. Plus teal "now" line. No UP/DOWN zones.
- 4 evenly spaced gridlines with mono labels in the right gutter (decimals from the step, capped at tick precision; hidden within 16px of the pill); minute labels along the bottom, thinned to ≥56px apart.
- Page sits on the shared `Starfield` (`app/Starfield.tsx`, fixed behind `.arena`); the card's radial glows are CSS (`.arena-chart-card`, overridden in `app/arena-glass.css`). Line colours on `/duel` come from `app/arena-glass.css` (same values as the match screen's `--lg-line`: ANT #ff5a5f, NVDA #D4F55A, BTC #f0a868, ETH #8296ef) in every theme.
- Live price pill (market colour) flashes green/red per move; head = aura + spinning halo + ping + ripple + trailing sparks + gradient orb, as MarketChart. Scrub crosshair/tooltip as MarketChart, lifted via `onScrub`. Loading: scanning bar; stale feed → frozen window + "Reconnecting…" chip.
- `aria-label` states market, window, current price and change. `.arena-chart` is absolutely positioned inside `.arena-chart-wrap` so the SVG never feeds back into the size it measures.
- Lobby headline price = chart head; change ($ and %) measured from the window's left edge, or the oldest point while the series is still filling, labelled with the span actually covered ("last 4 min"). Digits roll odometer-style per change (`app/RollingNumber.tsx`; up on a rise, down on a fall; whole/cents each a `RollingNumber` fed the full price for direction; no roll while scrubbing). Green/red flash restarts by alternating `.is-odd` keyframe names, not a keyed remount, so the roll isn't cut short.

## Market chart (`app/MarketChart.tsx`)

Separate from `PriceChart`; renders in token details (`app/duel/portfolio/TokenDetail.tsx`, `app/wallet/AdvancedTokenDetail.tsx`, `app/wallet/CoinDetailPanel.tsx`) and the own profile's P&L chart (`app/profile/[handle]/PnlChart.tsx`, see [profiles.md](profiles.md)). Was the lobby chart before `ArenaChart`.

- Time-based x over a fixed `MARKET_CHART_WINDOW_MS`=30s window ending at `max(now, last point)`; left edge interpolated via `priceAt`/`windowSlice`. Not index-based.
- Pixel viewBox from a `ResizeObserver` width × `height` prop (default 148, or `"fill"` = observed box height, `.market-chart.is-fill` min 220px). Lobby passes `"fill"` — no `preserveAspectRatio="none"` stretching.
- Axis/pill/tooltip prices at the market's tick precision (`formatChartPrice(value, tickSize)`).
- y fits the visible slice, padded `Y_PAD`=14% each side, span floored at `MIN_SPAN_TICKS`=10 × the market's `tickSize` prop (Coinbase quote_increment) so a one-tick flicker doesn't fill the height.
- Line: monotone cubic (Fritsch–Carlson, no overshoot) + blurred glow. Line, glow, area tint, orb, pill, sparks in the market colour (`--chart-line`/`--chart-point`, set per `[data-market]`: BTC soft amber `#f0a868` — pure `#f7931a` glared on navy; chips keep it —, ETH blue, NVDA green `#76b900`, darker `#4f8a00` on light, ANT red `#e5484d`, darker `#c62828` on light), stroke faint at left → full at head; area fades to `--violet` and in from the left. Stars, fan, "now" line, loading beam stay brand teal/violet.
- Seeded starfield (`STARS`, 54, twinkling) behind.
- `future={false}` (profile P&L) drops the fan/rays and puts the head at the plot's right edge. Otherwise: head at `1 - FUTURE_FRAC`=84% of plot width; right of it a fan of possible paths (green up / red down cone + flowing dashed `RAYS`) and a vertical "now" line. Head = orb (radial gradient) + aura + spinning halo + ping + trailing sparks.
- Each of the 6 rays is clickable/focusable (`RAY_PCT`, nearest 1%/2%/3% label per ray, `app/MarketChart.tsx:159`): opens a centered confirm card (`rayConfirm` state, `:333`, `:559-583`) showing the projected price at that %, then a fading "Long/Short confirmed" toast (`rayToast`, `:339-341`, `:585-590`) on confirm. Side-thing only — no embers move, nothing persists, unrelated to the Pulse round itself.
- Dashed open line at the window's first price.
- Live price pill in the right gutter on a dashed line from the pulsing head; grid labels within 14px of the pill are dropped.
- Clock ticks every 10s (`HH:MM:SS`), dropped within 24px of either edge.
- Scrub (pointer move/down, touch with `touch-action: pan-y`): crosshair, dot, tooltip with time + Δ vs open; `onScrub` lifts the point to the caller.
- No "waiting" text. <2 visible points → same starfield with a scanning beam (`.mc-loading`). Feed dead long enough that the live window is empty → window freezes on the last data, greyed, with a "Reconnecting…" chip (`is-stale`) — never blank.
- Entrance (CSS, on SVG mount; `key={label}` replays it per market): stars → grid stagger → line/area sweep (`clip-path`, `backwards` fill so no clip remains) → orb pops + shockwave → fan unfolds → pill slides in (~1.9s).
- Motion (`prefers-reduced-motion` disables all): own rAF clock (`useFrameClock`) scrolls per frame instead of the feed's 100ms steps; feed's live edge (within `EDGE_SLACK_MS`) re-pinned to the frame clock. Head price eased (`HEAD_TAU_MS`=140) and y-range eased (`RANGE_TAU_MS`=320), never clipping the line; ease state reset on market switch.
- Live price change → pill flashes and head ripples green/red (keyed remount restarts the CSS animation).
- `PriceChart` reuses this component's unscoped CSS classes directly (`.mc-stars`, `.mc-grid`, `.mc-reveal`, `.mc-aura`/`.mc-head-pop`/`.mc-orb`/`.mc-halo`, `.market-chart-pill`, `.market-chart-scrub`, …) rather than redefining them — none of those rules are scoped to `.market-chart`, so they apply unchanged under `.price-chart`. It does *not* reuse the fan/"now"-line/market-colour theming (`FUTURE_FRAC`/`RAYS`, `--chart-line`/`--chart-point`): the in-round chart colours by win/loss direction (`--chart-up`/`--chart-down`) instead, since that's the number a player is actually watching. `docs/pulse-mode.md` covers the pages that render it.

## Match chart

- `app/PulseMatchChart.tsx`, used only by `MatchScreen` (`app/PulseMatch.tsx`), drawn full-bleed as the live screen's background (`.lg-chart-layer`, absolute behind the glass UI). Real pixels: the box is measured before first paint, then a ResizeObserver, so the SVG is the whole screen from the first frame (no "Waiting for price data…" flash when cached points exist). "Now" sits at 58% of the width (`HISTORY_FRAC`); the y-range is fitted into `band` — the `.lg-spacer` gap between the price readout and the controls, measured by MatchScreen (layout effect + ResizeObserver, ±16px, so the first frame already has it) — while gridlines (every quarter of the band, rgba(255,255,255,.10)) and the area fill continue to the screen edges. Axis labels (Geist Mono 11px, 50% white) only for the band's gridlines, right edge. No zoom. Crosshair on hover/touch wherever the UI doesn't cover the plot (`.lg-ui` is `pointer-events: none` except controls): clamped to the line's first knot→head, dashed cross, dot, price and `−N.Ns` pills beside the dot; dot y is the spline itself (`monotoneYAt`) and the price is read back from that y. `.lg-chart-svg` is `touch-action: pan-y`.
- Motion, same as the lobby `ArenaChart`: `useFrameClock` scrolls the window per frame (the feed's 100ms-stamped live edge is re-pinned to it, `EDGE_SLACK_MS`); the line runs through `lineKnots` (carried-forward flat runs dropped, so no staircase); the head eases to each new price (`HEAD_TAU_MS`=140) and the y-range to its new fit (`RANGE_TAU_MS`=320), never tighter than what's drawn (the head's raw target excluded, so an up-move doesn't dip first). Frozen (settled) and reduced motion snap.
- Line colour per market: `--lg-line`/`--lg-line-end` on `.lg-screen`/`.pm-screen` by `data-market` (`app/pulse-glass.css`): default/NVDA #D4F55A/#F6FFD8, BTC #f0a868/#ffdcb8, ETH #8296ef/#d5dcfa, DOGE #ddc158, HYPE #7ce0c3, ANT #ff5a5f/#ffc2c4; screen-local because the light-theme `--chart-line` is too dim on this always-dark screen.
- Line: 3px round, horizontal gradient #9B85FF@30% → `--lg-line` → `--lg-line-end` with a CSS `drop-shadow(0 0 8px)` in `--lg-line` @75% (`.lg-chart-line`); area `--lg-line` 22%→4% from the band top to the screen bottom, faded in over the first 12% (`FADE_FRAC`). Right of the head (unless frozen): the NEXT zone — rgba(255,255,255,.025) fill, a full-height dashed divider rgba(255,255,255,.15), "NEXT 60s" above the band; before entry the Arena chart's lighthouse beam (`ChartBeam`, below) in #B5F0A4 / #FF9A9A (`--fan-up`/`--fan-down` on `.lg-chart`, `app/pulse-glass.css`; always additive, fades in after .2s), length `BEAM_LEN_FRAC`=0.6 of head→price chip capped `BEAM_MAX_LEN`=180px, drawn after the line; "LONG ↑" / "SHORT ↓" (Geist Mono 11px, .2em) at the beam's tip ±half its length, and at ≤680px a label that would fall outside the band is dropped. In a position: dashed entry line with a "[Y] LONG @ price" pill; the area between the post-entry line and the entry price shaded green/red by side; the line switches to your P&L colour (#C6F5B8 / #FFB3B3) at the entry time.
- Fills on the line: your markers (not `approxTime` ones — multiplayer liquidations, stamped when a poll noticed them) and the open entry are spliced into the knots after `lineKnots` (`spliceFills`, `app/PulseMatchChart.tsx:114`), so each dot and the entry line's start sit on the curve. Needed because the line plots the feed's sampled bid/ask midpoint while the server fills at its own last trade. Multiplayer markers carry the server fill time (`toLocal(openedAt)`; closes, which report none, use the round trip's midpoint) — not the response's arrival (`app/duel/[market]/pulse/[matchId]/page.tsx:325-330`).
- y-range covers visible prices plus your in-window fills, the entry price (and the liquidation price while "near"), padded 12%; LIQ line + pill shown only when near.
- Head: 10px white core in a 28px pulsing halo (`--lg-line` before entry, P&L colour in a position, `.lg-head-halo`), a dashed level line `--lg-line` @35% across the screen, and an HTML glass price chip (`.lg-price-chip`, `--lg-line`-tinted, `--lg-line-end` Geist Mono 13px 600) at the right edge; axis labels within 18px of it are skipped. A P&L change ≥ `pnlThreshold` ($0.10) floats a "+$0.40"/"−$0.20" HTML label off the head (max 3, 1.4s).
- No header inside the chart: the pair / price / change / H·L readout is `PriceReadout` in `app/PulseMatch.tsx` (see pulse-mode.md).
