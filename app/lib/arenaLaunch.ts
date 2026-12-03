// Match found → the room. The lobby navigates with this transition type
// (app/duel/page.tsx enterMatch), and the lobby chart and the round screen
// (app/PulseMatch.tsx MatchScreen) share one view-transition name under it,
// so the chart's box zooms out into the live round screen (CSS beside
// `.arena-chart` in app/globals.css). Any other navigation between the two
// (Back to arena, the active-match bar) gets no morph: `default: "none"`.
export const ARENA_LAUNCH = "arena-launch";
export const ARENA_LAUNCH_NAME = "arena-launch-screen";
export const ARENA_LAUNCH_SHARE = { [ARENA_LAUNCH]: ARENA_LAUNCH, default: "none" };
