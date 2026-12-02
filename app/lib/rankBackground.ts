/**
 * Rank-tiered animated space background for Prophecy.
 *
 * Each rank gets denser stars, a stronger Milky Way, more nebula colour,
 * more shooting stars, and its own planet:
 *   bronze   – dented, rusty rock in a belt of junk, sparse dim sky
 *   silver   – pale moon-like world with a thin ring
 *   gold     – banded gas giant with a storm and a wide golden ring, small moon
 *   platinum – icy world with an aurora, halo ring and orbiting moon
 *   diamond  – faceted crystal planet, two crossed prismatic rings, glints
 *   oracle   – an "eye" planet (matches Sibyl), rotating rune ring, two moons,
 *              pulsing glow, constellations, full Milky Way with dust lanes
 *
 * Framework-agnostic: one <canvas>, static layers are cached and only
 * stars / shooting stars / moons / glints are animated each frame.
 * React wrapper: app/RankBackground.tsx. Mounted once by app/RankBackgroundHost.tsx.
 *
 * Calm mode (`calm: true`, set during a live round) eases `calmLevel` 0 -> 1
 * over CALM_SECONDS inside the frame loop, never rebuilding the scene: no new
 * shooting stars, pulse/glints fade out, twinkle + moons/runes/debris slow
 * down on their own accumulated clocks (no position jumps), constellations
 * fade, an extra dim, and a soft dark patch behind `chartRect`.
 */

import { RANK_TIERS, type RankTier } from './rank';

export type Rank = RankTier;
export const RANKS: readonly Rank[] = RANK_TIERS;

/** A viewport region in fractions (0..1) of width/height. */
export interface ChartRect { x: number; y: number; w: number; h: number }

export interface RankBackgroundOptions {
  rank: Rank;
  /** Planet centre as a fraction of width (default 0.9: top-right, clear of the chart's prediction zone). */
  planetX?: number;
  /** Planet centre as a fraction of height (default 0.16). */
  planetY?: number;
  /** Multiplies the planet size (default 1). */
  planetScale?: number;
  /** 0..1 darkening overlay to keep UI readable (default 0). */
  dim?: number;
  /** Cap on devicePixelRatio for performance (default 1.5). */
  maxDpr?: number;
  /** Crossfade duration in ms when the rank changes (default 1600). */
  transitionMs?: number;
  /** Quiet the sky for a live round (default false). Eases in/out over ~1s; never rebuilds the scene. */
  calm?: boolean;
  /** Region kept dark under calm so the chart line stays high-contrast (default left 60% × middle 60%). */
  chartRect?: ChartRect;
}

export interface RankBackgroundHandle {
  setRank(rank: Rank): void;
  setOptions(opts: Partial<RankBackgroundOptions>): void;
  destroy(): void;
}

/* ------------------------------------------------------------------ */
/* utils                                                               */
/* ------------------------------------------------------------------ */

const TAU = Math.PI * 2;
/**
 * Viewport the per-rank counts are tuned for. Smaller viewports scale the
 * counts down so density stays the same: a phone is ~1/4 the area, and at
 * full counts its sky was four times as crowded (Oracle read as a bright wash).
 * Larger viewports keep the full counts.
 */
const REF_W = 1440, REF_H = 900;
const MIN_DENSITY_SCALE = 0.25;
/** Viewport size relative to the reference (0..1+) → count multiplier, clamped to [MIN_DENSITY_SCALE, 1]. */
const densityScale = (ratio: number) => Math.min(1, Math.max(MIN_DENSITY_SCALE, ratio));

/** Seconds for calmLevel to travel 0 <-> 1. */
const CALM_SECONDS = 1;
const DEFAULT_CHART_RECT: ChartRect = { x: 0, y: 0.2, w: 0.6, h: 0.6 };
type RGB = string; // "r,g,b"
const rgba = (c: RGB, a: number) => `rgba(${c},${a})`;

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type Rng = () => number;
const gauss = (rng: Rng) => {
  let u = 0;
  while (!u) u = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * rng());
};
const pick = <T>(rng: Rng, arr: T[]) => arr[Math.floor(rng() * arr.length)];
const verts = (rng: Rng, n: number) => Array.from({ length: n }, () => 0.6 + rng() * 0.5);

/* ------------------------------------------------------------------ */
/* rank configs                                                        */
/* ------------------------------------------------------------------ */

interface Moon {
  rr: number; ryF: number; tilt: number; period: number; size: number;
  light: string; dark: string; phase: number;
}

interface Cfg {
  seed: number;
  bg: [string, string, string];
  stars: number;
  starMax: number;
  starColors: RGB[];
  twinkle: number;
  flares: number;
  milkyWay: number;
  dustLanes: boolean;
  mwTint: RGB[];
  nebulae: [RGB, number][];
  galaxies: number;
  shooting: number; // per minute
  debris: number;
  constellations: number;
  planetSize: number; // fraction of min(w,h)
  moons: Moon[];
  sparkles: number;
  sparkleColor: RGB;
  runes: boolean;
  pulse: RGB | null;
}

const WHITE: RGB = '255,255,255';

const CONFIGS: Record<Rank, Cfg> = {
  bronze: {
    seed: 11, bg: ['#0b0a0f', '#0e0b0c', '#130e0c'],
    stars: 70, starMax: 1.1, starColors: ['255,232,210', '210,190,170'],
    twinkle: 0.12, flares: 0, milkyWay: 0, dustLanes: false, mwTint: [],
    nebulae: [['120,70,40', 0.07]], galaxies: 0, shooting: 0,
    debris: 14, constellations: 0, planetSize: 0.12, moons: [],
    sparkles: 0, sparkleColor: WHITE, runes: false, pulse: null,
  },
  silver: {
    seed: 22, bg: ['#0a0b13', '#0c0f17', '#0f121a'],
    stars: 170, starMax: 1.3, starColors: [WHITE, '220,230,255', '235,235,245'],
    twinkle: 0.28, flares: 0.01, milkyWay: 0.14, dustLanes: false,
    mwTint: ['190,200,225', '220,225,240'],
    nebulae: [['140,160,200', 0.07]], galaxies: 0, shooting: 0.8,
    debris: 4, constellations: 0, planetSize: 0.15, moons: [],
    sparkles: 0, sparkleColor: WHITE, runes: false, pulse: null,
  },
  gold: {
    seed: 33, bg: ['#0b0a16', '#100d17', '#150f12'],
    stars: 300, starMax: 1.5, starColors: [WHITE, '255,240,210', '255,225,170', '220,230,255'],
    twinkle: 0.38, flares: 0.02, milkyWay: 0.32, dustLanes: false,
    mwTint: ['255,220,170', '230,200,255', '255,240,220'],
    nebulae: [['230,170,70', 0.09], ['150,90,180', 0.06]], galaxies: 1, shooting: 1.6,
    debris: 0, constellations: 0, planetSize: 0.18,
    moons: [{ rr: 2.3, ryF: 0.3, tilt: -0.3, period: 55, size: 0.09, light: '#f3e7cf', dark: '#3a2c1c', phase: 1 }],
    sparkles: 0, sparkleColor: '255,230,170', runes: false, pulse: null,
  },
  platinum: {
    seed: 44, bg: ['#080b16', '#0a1019', '#0d1217'],
    stars: 460, starMax: 1.6, starColors: [WHITE, '210,240,255', '230,255,250', '235,225,255'],
    twinkle: 0.45, flares: 0.03, milkyWay: 0.48, dustLanes: false,
    mwTint: ['180,230,255', '210,200,255', '240,250,255'],
    nebulae: [['80,200,210', 0.09], ['140,110,230', 0.08]], galaxies: 2, shooting: 2.6,
    debris: 0, constellations: 0, planetSize: 0.19,
    moons: [{ rr: 2.0, ryF: 0.26, tilt: -0.25, period: 38, size: 0.13, light: '#ffffff', dark: '#2c3a44', phase: 0 }],
    sparkles: 0, sparkleColor: WHITE, runes: false, pulse: null,
  },
  diamond: {
    seed: 55, bg: ['#060a18', '#081022', '#0c0b1c'],
    stars: 650, starMax: 1.8, starColors: [WHITE, '200,240,255', '255,220,250', '220,230,255'],
    twinkle: 0.5, flares: 0.04, milkyWay: 0.68, dustLanes: true,
    mwTint: ['150,220,255', '255,170,240', '200,200,255', '255,255,255'],
    // ~15% below the original 0.11 / 0.08 / 0.08 so the live chart keeps its contrast.
    nebulae: [['60,190,255', 0.094], ['255,90,210', 0.068], ['90,90,255', 0.068]], galaxies: 3, shooting: 4,
    debris: 0, constellations: 0, planetSize: 0.2,
    moons: [{ rr: 2.15, ryF: 0.22, tilt: 0.45, period: 30, size: 0.1, light: '#e8fbff', dark: '#0b2440', phase: 2.5 }],
    sparkles: 16, sparkleColor: '210,250,255', runes: false, pulse: null,
  },
  oracle: {
    seed: 66, bg: ['#07041a', '#0d0622', '#140818'],
    stars: 900, starMax: 2.0, starColors: [WHITE, '230,210,255', '255,225,180', '200,220,255', '255,200,240'],
    // Toned ~25% down from the original (milkyWay 0.95; nebulae 0.13 / 0.09 / 0.07 / 0.07).
    twinkle: 0.55, flares: 0.05, milkyWay: 0.8, dustLanes: true,
    mwTint: ['200,150,255', '255,180,230', '255,215,160', '170,190,255', '255,255,255'],
    nebulae: [['150,70,255', 0.098], ['255,70,190', 0.068], ['255,190,90', 0.052], ['70,120,255', 0.052]],
    galaxies: 5, shooting: 6, debris: 0, constellations: 4, planetSize: 0.22,
    moons: [
      { rr: 1.95, ryF: 0.24, tilt: -0.2, period: 26, size: 0.1, light: '#f6e2ff', dark: '#241040', phase: 0.4 },
      { rr: 2.55, ryF: 0.3, tilt: -0.1, period: 47, size: 0.07, light: '#ffe6bf', dark: '#3a2410', phase: 3.6 },
    ],
    sparkles: 10, sparkleColor: '255,225,170', runes: true, pulse: '190,120,255',
  },
};

/* ------------------------------------------------------------------ */
/* drawing helpers                                                     */
/* ------------------------------------------------------------------ */

type Ctx = CanvasRenderingContext2D;

function disk(ctx: Ctx, cx: number, cy: number, r: number) {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
}
function clipDisk(ctx: Ctx, cx: number, cy: number, r: number) {
  ctx.save();
  disk(ctx, cx, cy, r);
  ctx.clip();
}
function clipOutside(ctx: Ctx, cx: number, cy: number, r: number, w: number, h: number) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(-50, -50, w + 100, h + 100);
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.clip('evenodd');
}
function sphere(ctx: Ctx, cx: number, cy: number, r: number, light: string, mid: string, dark: string) {
  const g = ctx.createRadialGradient(cx - r * 0.4, cy - r * 0.45, r * 0.05, cx - r * 0.1, cy - r * 0.1, r * 1.25);
  g.addColorStop(0, light);
  g.addColorStop(0.45, mid);
  g.addColorStop(1, dark);
  ctx.fillStyle = g;
  disk(ctx, cx, cy, r);
  ctx.fill();
}
function terminator(ctx: Ctx, cx: number, cy: number, r: number, s: number) {
  const g = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.2, cx - r * 0.1, cy - r * 0.1, r * 1.15);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(0.55, 'rgba(0,0,0,0)');
  g.addColorStop(1, `rgba(0,0,0,${s})`);
  ctx.fillStyle = g;
  disk(ctx, cx, cy, r);
  ctx.fill();
}
function rim(ctx: Ctx, cx: number, cy: number, r: number, c: RGB, a: number) {
  ctx.save();
  ctx.lineWidth = Math.max(1, r * 0.025);
  const g = ctx.createLinearGradient(cx - r, cy - r, cx + r * 0.3, cy + r * 0.3);
  g.addColorStop(0, rgba(c, a));
  g.addColorStop(1, rgba(c, 0));
  ctx.strokeStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, r - ctx.lineWidth / 2, 0, TAU);
  ctx.stroke();
  ctx.restore();
}
function glow(ctx: Ctx, cx: number, cy: number, r: number, c: RGB, a: number, spread: number) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const R = r * (1 + spread);
  const g = ctx.createRadialGradient(cx, cy, r * 0.9, cx, cy, R);
  g.addColorStop(0, rgba(c, a));
  g.addColorStop(0.35, rgba(c, a * 0.35));
  g.addColorStop(1, rgba(c, 0));
  ctx.fillStyle = g;
  disk(ctx, cx, cy, R);
  ctx.fill();
  ctx.restore();
}
function blob(ctx: Ctx, x: number, y: number, s: number, color: string, a: number) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, s);
  g.addColorStop(0, rgba(color, a));
  g.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = g;
  disk(ctx, x, y, s);
  ctx.fill();
}
function rock(ctx: Ctx, x: number, y: number, s: number, rot: number, v: number[]) {
  ctx.beginPath();
  v.forEach((k, i) => {
    const a = rot + (i / v.length) * TAU;
    const px = x + Math.cos(a) * s * k;
    const py = y + Math.sin(a) * s * k;
    if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
  });
  ctx.closePath();
  ctx.fill();
}
function inDisk(rng: Rng, cx: number, cy: number, r: number, k = 0.95): [number, number] {
  const a = rng() * TAU;
  const d = Math.sqrt(rng()) * r * k;
  return [cx + Math.cos(a) * d, cy + Math.sin(a) * d];
}

interface Band { rr: number; w: number; color: (theta: number) => string }
interface RingSpec { tilt: number; ryF: number; bands: Band[]; segments?: number }

function ring(ctx: Ctx, cx: number, cy: number, r: number, spec: RingSpec, half: 'back' | 'front') {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(spec.tilt);
  ctx.scale(1, spec.ryF);
  const a0 = half === 'back' ? Math.PI : 0;
  const seg = spec.segments ?? 1;
  for (const b of spec.bands) {
    ctx.lineWidth = r * b.w;
    for (let i = 0; i < seg; i++) {
      const s = a0 + (Math.PI * i) / seg;
      const e = a0 + (Math.PI * (i + 1)) / seg + (seg > 1 ? 0.004 : 0);
      ctx.strokeStyle = b.color((s + e) / 2);
      ctx.beginPath();
      ctx.arc(0, 0, r * b.rr, s, e);
      ctx.stroke();
    }
  }
  ctx.restore();
}
const solid = (c: string) => () => c;
/** Point on a tilted orbit ellipse. */
function orbit(cx: number, cy: number, r: number, rr: number, ryF: number, tilt: number, th: number): [number, number, boolean] {
  const x = Math.cos(th) * r * rr;
  const y = Math.sin(th) * r * rr * ryF;
  return [cx + x * Math.cos(tilt) - y * Math.sin(tilt), cy + x * Math.sin(tilt) + y * Math.cos(tilt), Math.sin(th) < 0];
}

/* ------------------------------------------------------------------ */
/* planets                                                             */
/* ------------------------------------------------------------------ */

type PlanetFn = (ctx: Ctx, cx: number, cy: number, r: number, rng: Rng) => void;

const PLANETS: Record<Rank, PlanetFn> = {
  bronze(ctx, cx, cy, r, rng) {
    glow(ctx, cx, cy, r, '150,95,45', 0.09, 0.3);
    // junk belt: chunks of rock & scrap
    const tilt = 0.28, ryF = 0.25;
    const rubble = Array.from({ length: 50 }, () => ({
      th: rng() * TAU, rr: 1.3 + rng() * 0.4, s: r * (0.012 + rng() * rng() * 0.06),
      rot: rng() * TAU, v: verts(rng, 5 + Math.floor(rng() * 3)), l: 0.45 + rng() * 0.45,
    }));
    const drawRubble = (back: boolean) => {
      for (const p of rubble) {
        const [x, y, b] = orbit(cx, cy, r, p.rr, ryF, tilt, p.th);
        if (b !== back) continue;
        ctx.fillStyle = `rgba(${Math.round(120 * p.l)},${Math.round(85 * p.l)},${Math.round(58 * p.l)},${back ? 0.5 : 0.85})`;
        rock(ctx, x, y, p.s, p.rot, p.v);
      }
    };
    drawRubble(true);
    sphere(ctx, cx, cy, r, '#a87443', '#6a4323', '#1f1209');
    clipDisk(ctx, cx, cy, r);
    for (let i = 0; i < 24; i++) {
      const [x, y] = inDisk(rng, cx, cy, r, 1);
      blob(ctx, x, y, r * (0.1 + rng() * 0.35), rng() < 0.6 ? '40,22,10' : '180,120,60', 0.12 + rng() * 0.18);
    }
    for (let i = 0; i < 18; i++) {
      const [x, y] = inDisk(rng, cx, cy, r, 0.92);
      const cr = r * (0.03 + rng() * rng() * 0.16);
      ctx.fillStyle = 'rgba(35,20,9,0.5)';
      disk(ctx, x, y, cr); ctx.fill();
      ctx.lineWidth = cr * 0.25;
      ctx.strokeStyle = 'rgba(12,6,2,0.55)';
      ctx.beginPath(); ctx.arc(x, y, cr * 0.85, Math.PI * 0.9, Math.PI * 1.7); ctx.stroke();
      ctx.lineWidth = Math.max(0.8, cr * 0.18);
      ctx.strokeStyle = 'rgba(205,145,85,0.3)';
      ctx.beginPath(); ctx.arc(x, y, cr, -0.2, Math.PI * 0.7); ctx.stroke();
    }
    // cracks
    ctx.strokeStyle = 'rgba(18,9,3,0.6)';
    ctx.lineWidth = 1.2;
    for (let i = 0; i < 4; i++) {
      let [x, y] = inDisk(rng, cx, cy, r, 0.8);
      let a = rng() * TAU;
      ctx.beginPath(); ctx.moveTo(x, y);
      for (let j = 0; j < 7; j++) {
        a += (rng() - 0.5) * 1.4;
        x += Math.cos(a) * r * 0.08; y += Math.sin(a) * r * 0.08;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    terminator(ctx, cx, cy, r, 0.9);
    ctx.restore();
    rim(ctx, cx, cy, r, '200,140,80', 0.22);
    drawRubble(false);
  },

  silver(ctx, cx, cy, r, rng) {
    glow(ctx, cx, cy, r, '215,222,235', 0.16, 0.45);
    const spec: RingSpec = {
      tilt: -0.32, ryF: 0.26, bands: [
        { rr: 1.5, w: 0.05, color: solid('rgba(225,230,240,0.28)') },
        { rr: 1.62, w: 0.02, color: solid('rgba(225,230,240,0.18)') },
        { rr: 1.72, w: 0.012, color: solid('rgba(225,230,240,0.12)') },
      ],
    };
    ring(ctx, cx, cy, r, spec, 'back');
    sphere(ctx, cx, cy, r, '#f4f6f9', '#a9b0ba', '#22262d');
    clipDisk(ctx, cx, cy, r);
    for (let i = 0; i < 9; i++) {
      const [x, y] = inDisk(rng, cx, cy, r);
      blob(ctx, x, y, r * (0.15 + rng() * 0.3), '80,88,100', 0.28);
    }
    for (let i = 0; i < 9; i++) {
      const [x, y] = inDisk(rng, cx, cy, r, 0.9);
      const cr = r * (0.03 + rng() * 0.07);
      ctx.fillStyle = 'rgba(110,118,130,0.3)';
      disk(ctx, x, y, cr); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.25)';
      ctx.lineWidth = Math.max(0.8, cr * 0.15);
      ctx.beginPath(); ctx.arc(x, y, cr, -0.2, Math.PI * 0.7); ctx.stroke();
    }
    terminator(ctx, cx, cy, r, 0.82);
    ctx.restore();
    rim(ctx, cx, cy, r, WHITE, 0.4);
    ring(ctx, cx, cy, r, spec, 'front');
  },

  gold(ctx, cx, cy, r, rng) {
    glow(ctx, cx, cy, r, '255,200,100', 0.28, 0.6);
    const g = (a: number) => solid(`rgba(255,215,140,${a})`);
    const spec: RingSpec = {
      tilt: -0.3, ryF: 0.3, bands: [
        { rr: 1.38, w: 0.06, color: g(0.32) }, { rr: 1.48, w: 0.08, color: g(0.5) },
        { rr: 1.58, w: 0.03, color: g(0.2) }, { rr: 1.66, w: 0.07, color: g(0.42) },
        { rr: 1.78, w: 0.04, color: g(0.22) }, { rr: 1.88, w: 0.02, color: g(0.14) },
      ],
    };
    ring(ctx, cx, cy, r, spec, 'back');
    sphere(ctx, cx, cy, r, '#ffe9a8', '#dba545', '#3a2106');
    clipDisk(ctx, cx, cy, r);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-0.12);
    const pal = ['255,236,170', '190,120,40', '240,190,90', '150,85,25', '255,250,220'];
    let y = -r;
    while (y < r) {
      const h = r * (0.05 + rng() * 0.14);
      const lg = ctx.createLinearGradient(0, y, 0, y + h);
      const c = pick(rng, pal);
      lg.addColorStop(0, rgba(c, 0));
      lg.addColorStop(0.5, rgba(c, 0.25 + rng() * 0.2));
      lg.addColorStop(1, rgba(c, 0));
      ctx.fillStyle = lg;
      ctx.fillRect(-r, y, 2 * r, h);
      y += h * 0.7;
    }
    // storm
    ctx.translate(r * 0.28, r * 0.3);
    ctx.scale(1, 0.5);
    const sg = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 0.18);
    sg.addColorStop(0, 'rgba(255,230,190,0.75)');
    sg.addColorStop(0.4, 'rgba(200,90,35,0.6)');
    sg.addColorStop(1, 'rgba(200,90,35,0)');
    ctx.fillStyle = sg;
    disk(ctx, 0, 0, r * 0.18); ctx.fill();
    ctx.restore();
    terminator(ctx, cx, cy, r, 0.85);
    ctx.restore();
    rim(ctx, cx, cy, r, '255,240,200', 0.45);
    ring(ctx, cx, cy, r, spec, 'front');
  },

  platinum(ctx, cx, cy, r, rng) {
    glow(ctx, cx, cy, r, '180,235,245', 0.32, 0.65);
    glow(ctx, cx, cy, r, '170,140,255', 0.12, 1.0);
    const spec: RingSpec = {
      tilt: -0.25, ryF: 0.22, bands: [
        { rr: 1.55, w: 0.015, color: solid('rgba(200,240,255,0.25)') },
        { rr: 1.63, w: 0.006, color: solid('rgba(200,240,255,0.16)') },
      ],
    };
    ring(ctx, cx, cy, r, spec, 'back');
    sphere(ctx, cx, cy, r, '#ffffff', '#bfd6df', '#1c2a32');
    clipDisk(ctx, cx, cy, r);
    for (let i = 0; i < 6; i++) {
      const [x, y] = inDisk(rng, cx, cy, r);
      blob(ctx, x, y, r * (0.2 + rng() * 0.3), '120,220,235', 0.15);
    }
    ctx.lineCap = 'round';
    for (let i = 0; i < 28; i++) {
      ctx.strokeStyle = `rgba(255,255,255,${0.08 + rng() * 0.16})`;
      ctx.lineWidth = r * (0.02 + rng() * 0.05);
      const a0 = rng() * TAU;
      ctx.beginPath();
      ctx.ellipse(cx + (rng() - 0.5) * r * 0.6, cy + (rng() * 2 - 1) * r * 0.9,
        r * (0.6 + rng() * 0.6), r * (0.08 + rng() * 0.15), -0.12, a0, a0 + 1 + rng() * 2.5);
      ctx.stroke();
    }
    blob(ctx, cx - r * 0.15, cy - r * 0.85, r * 0.45, WHITE, 0.6);
    terminator(ctx, cx, cy, r, 0.78);
    ctx.restore();
    // aurora curtains at the north pole
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 70; i++) {
      const a = -Math.PI / 2 - 0.25 + (rng() - 0.5) * 1.4;
      const px = cx + Math.cos(a) * r * 0.97;
      const py = cy + Math.sin(a) * r * 0.97;
      const len = r * (0.1 + rng() * 0.28);
      const ex = px + Math.cos(a) * len, ey = py + Math.sin(a) * len;
      const lg = ctx.createLinearGradient(px, py, ex, ey);
      lg.addColorStop(0, 'rgba(120,255,210,0.32)');
      lg.addColorStop(0.5, 'rgba(170,120,255,0.14)');
      lg.addColorStop(1, 'rgba(170,120,255,0)');
      ctx.strokeStyle = lg;
      ctx.lineWidth = r * (0.006 + rng() * 0.014);
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(ex, ey); ctx.stroke();
    }
    ctx.restore();
    rim(ctx, cx, cy, r, '235,250,255', 0.5);
    ring(ctx, cx, cy, r, spec, 'front');
  },

  diamond(ctx, cx, cy, r, rng) {
    glow(ctx, cx, cy, r, '120,220,255', 0.38, 0.75);
    glow(ctx, cx, cy, r, '255,120,220', 0.12, 1.1);
    const prism = (a: number, off: number) => (th: number) =>
      `hsla(${((th * 180) / Math.PI + off) % 360},90%,76%,${a})`;
    const ringA: RingSpec = {
      tilt: -0.35, ryF: 0.28, segments: 90, bands: [
        { rr: 1.42, w: 0.05, color: prism(0.42, 180) },
        { rr: 1.52, w: 0.015, color: prism(0.3, 200) },
        { rr: 1.6, w: 0.03, color: prism(0.22, 220) },
      ],
    };
    const ringB: RingSpec = {
      tilt: 0.5, ryF: 0.17, segments: 90, bands: [
        { rr: 1.78, w: 0.022, color: prism(0.3, 0) },
        { rr: 1.85, w: 0.008, color: prism(0.2, 40) },
      ],
    };
    ring(ctx, cx, cy, r, ringA, 'back');
    ring(ctx, cx, cy, r, ringB, 'back');
    sphere(ctx, cx, cy, r, '#eafcff', '#58b4df', '#061630');
    clipDisk(ctx, cx, cy, r);
    for (let i = 0; i < 80; i++) {
      const [x, y] = inDisk(rng, cx, cy, r, 1);
      ctx.fillStyle = rng() < 0.55
        ? `rgba(255,255,255,${0.04 + rng() * 0.14})`
        : `rgba(0,30,80,${0.1 + rng() * 0.18})`;
      ctx.beginPath();
      for (let k = 0; k < 3; k++) {
        const a = rng() * TAU, d = r * (0.12 + rng() * 0.35);
        const px = x + Math.cos(a) * d, py = y + Math.sin(a) * d;
        if (k) ctx.lineTo(px, py); else ctx.moveTo(px, py);
      }
      ctx.closePath(); ctx.fill();
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 0.8;
    for (let i = 0; i < 40; i++) {
      const a = rng() * TAU, b = a + 0.6 + rng() * 2.4;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      ctx.lineTo(cx + Math.cos(b) * r, cy + Math.sin(b) * r);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'lighter';
    const sheen = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    ['hsla(0,90%,70%,0.1)', 'hsla(60,90%,70%,0.1)', 'hsla(160,90%,70%,0.12)', 'hsla(220,90%,70%,0.1)', 'hsla(300,90%,70%,0.1)']
      .forEach((c, i, a) => sheen.addColorStop(i / (a.length - 1), c));
    ctx.fillStyle = sheen;
    ctx.fillRect(cx - r, cy - r, 2 * r, 2 * r);
    ctx.globalCompositeOperation = 'source-over';
    terminator(ctx, cx, cy, r, 0.7);
    ctx.restore();
    rim(ctx, cx, cy, r, '220,250,255', 0.65);
    ring(ctx, cx, cy, r, ringA, 'front');
    ring(ctx, cx, cy, r, ringB, 'front');
  },

  oracle(ctx, cx, cy, r, rng) {
    glow(ctx, cx, cy, r, '190,120,255', 0.45, 0.85);
    glow(ctx, cx, cy, r, '255,200,120', 0.18, 0.45);
    const spec: RingSpec = {
      tilt: -0.2, ryF: 0.26, bands: [
        { rr: 1.62, w: 0.004, color: solid('rgba(200,150,255,0.35)') },
        { rr: 1.7, w: 0.008, color: solid('rgba(255,210,140,0.45)') },
        { rr: 1.85, w: 0.003, color: solid('rgba(200,150,255,0.25)') },
      ],
    };
    ring(ctx, cx, cy, r, spec, 'back');
    sphere(ctx, cx, cy, r, '#4a2380', '#1d0c40', '#040110');
    clipDisk(ctx, cx, cy, r);
    ctx.globalCompositeOperation = 'lighter';
    const ix = cx - r * 0.08, iy = cy - r * 0.04, ir = r * 0.4;
    const hues = ['200,120,255', '255,90,200', '255,200,120', '140,120,255'];
    for (let i = 0; i < 44; i++) {
      ctx.strokeStyle = rgba(pick(rng, hues), 0.05 + rng() * 0.14);
      ctx.lineWidth = r * (0.01 + rng() * 0.04);
      const a0 = rng() * TAU;
      ctx.beginPath();
      ctx.arc(ix, iy, r * (0.42 + rng() * 0.7), a0, a0 + 0.6 + rng() * 1.6);
      ctx.stroke();
    }
    const ig = ctx.createRadialGradient(ix, iy, 0, ix, iy, ir);
    ig.addColorStop(0, 'rgba(255,225,160,0.95)');
    ig.addColorStop(0.25, 'rgba(255,180,90,0.75)');
    ig.addColorStop(0.6, 'rgba(170,90,255,0.45)');
    ig.addColorStop(1, 'rgba(120,60,220,0)');
    ctx.fillStyle = ig;
    disk(ctx, ix, iy, ir); ctx.fill();
    ctx.lineWidth = 0.8;
    for (let i = 0; i < 100; i++) {
      const a = rng() * TAU;
      const r0 = ir * 0.3, r1 = ir * (0.7 + rng() * 0.3);
      ctx.strokeStyle = `rgba(255,220,150,${0.12 + rng() * 0.3})`;
      ctx.beginPath();
      ctx.moveTo(ix + Math.cos(a) * r0, iy + Math.sin(a) * r0);
      ctx.lineTo(ix + Math.cos(a) * r1, iy + Math.sin(a) * r1);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#07020f';
    ctx.beginPath(); ctx.ellipse(ix, iy, ir * 0.13, ir * 0.3, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(255,230,180,0.5)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    disk(ctx, ix - ir * 0.3, iy - ir * 0.35, ir * 0.07); ctx.fill();
    terminator(ctx, cx, cy, r, 0.5);
    ctx.restore();
    rim(ctx, cx, cy, r, '220,170,255', 0.7);
    ring(ctx, cx, cy, r, spec, 'front');
  },
};

/* ------------------------------------------------------------------ */
/* scene                                                               */
/* ------------------------------------------------------------------ */

interface Star { x: number; y: number; r: number; a: number; c: RGB; sp: number; ph: number; flare: boolean; hidden: boolean }
interface Debris { x: number; y: number; vx: number; vy: number; rot: number; vr: number; s: number; v: number[]; l: number }
interface Shooter { x: number; y: number; vx: number; vy: number; life: number; age: number; len: number }
interface Sparkle { x: number; y: number; s: number; sp: number; ph: number }
interface Rune { th: number; type: number }

interface Scene {
  rank: Rank; cfg: Cfg; staticCanvas: HTMLCanvasElement;
  cx: number; cy: number; r: number;
  stars: Star[]; debris: Debris[]; shooters: Shooter[];
  constellations: Star[][]; sparkles: Sparkle[]; runes: Rune[];
}

function buildScene(rank: Rank, w: number, h: number, dpr: number, o: Required<RankBackgroundOptions>): Scene {
  const cfg = CONFIGS[rank];
  const rng = mulberry32(cfg.seed);
  const r = Math.min(w, h) * cfg.planetSize * o.planetScale;
  const cx = w * o.planetX, cy = h * o.planetY;

  const cnv = document.createElement('canvas');
  cnv.width = Math.round(w * dpr);
  cnv.height = Math.round(h * dpr);
  const ctx = cnv.getContext('2d')!;
  ctx.scale(dpr, dpr);

  // background
  const bg = ctx.createLinearGradient(0, 0, w * 0.3, h);
  bg.addColorStop(0, cfg.bg[0]); bg.addColorStop(0.5, cfg.bg[1]); bg.addColorStop(1, cfg.bg[2]);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // nebulae
  ctx.globalCompositeOperation = 'lighter';
  const M = Math.max(w, h);
  for (const [c, a] of cfg.nebulae) {
    for (let i = 0; i < 3; i++) blob(ctx, rng() * w, rng() * h, M * (0.25 + rng() * 0.35), c, a * (0.6 + rng() * 0.6));
  }

  // milky way band
  const L = Math.hypot(w, h);
  const bandAngle = -0.42;
  // Stars and galaxies spread over w × h; band items along L and across a thickness ∝ h.
  const areaScale = densityScale((w * h) / (REF_W * REF_H));
  const mwScale = densityScale((L * h) / (Math.hypot(REF_W, REF_H) * REF_H));
  if (cfg.milkyWay > 0) {
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.rotate(bandAngle);
    const n = Math.round(500 * cfg.milkyWay * mwScale);
    for (let i = 0; i < n; i++) {
      const x = (rng() - 0.5) * L;
      const y = gauss(rng) * h * 0.07;
      blob(ctx, x, y, 20 + rng() * 80, pick(rng, cfg.mwTint), 0.03 * cfg.milkyWay + 0.01);
    }
    const dots = Math.round(4000 * cfg.milkyWay * mwScale);
    for (let i = 0; i < dots; i++) {
      ctx.fillStyle = `rgba(255,255,255,${rng() * 0.55 * cfg.milkyWay})`;
      const s = 0.3 + rng() * 0.7;
      ctx.fillRect((rng() - 0.5) * L, gauss(rng) * h * 0.055, s, s);
    }
    if (cfg.dustLanes) {
      ctx.globalCompositeOperation = 'source-over';
      for (let i = 0; i < Math.round(260 * mwScale); i++) {
        const x = (rng() - 0.5) * L;
        const y = gauss(rng) * h * 0.012 + Math.sin((x / L) * 7) * h * 0.018;
        blob(ctx, x, y, 12 + rng() * 40, '6,3,14', 0.12);
      }
    }
    ctx.restore();
  }

  // distant galaxies
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < Math.round(cfg.galaxies * areaScale); i++) {
    let gx = 0, gy = 0;
    for (let t = 0; t < 10; t++) {
      gx = rng() * w; gy = rng() * h;
      if (Math.hypot(gx - cx, gy - cy) > r * 2.6) break;
    }
    const gs = 14 + rng() * 26;
    ctx.save();
    ctx.translate(gx, gy);
    ctx.rotate(rng() * Math.PI);
    ctx.scale(1, 0.3 + rng() * 0.25);
    const c = pick(rng, cfg.mwTint);
    blob(ctx, 0, 0, gs, c, 0.25);
    blob(ctx, 0, 0, gs * 0.3, WHITE, 0.55);
    ctx.restore();
  }
  ctx.globalCompositeOperation = 'source-over';

  // planet
  PLANETS[rank](ctx, cx, cy, r, mulberry32(cfg.seed * 7 + 1));

  // stars (animated layer)
  const stars: Star[] = [];
  const mwShare = cfg.milkyWay * 0.35;
  for (let i = 0; i < Math.round(cfg.stars * areaScale); i++) {
    let x: number, y: number;
    if (rng() < mwShare) {
      const bx = (rng() - 0.5) * L, by = gauss(rng) * h * 0.08;
      x = w / 2 + bx * Math.cos(bandAngle) - by * Math.sin(bandAngle);
      y = h / 2 + bx * Math.sin(bandAngle) + by * Math.cos(bandAngle);
    } else {
      x = rng() * w; y = rng() * h;
    }
    const big = rng() < 0.08;
    stars.push({
      x, y,
      r: big ? cfg.starMax * (0.7 + rng() * 0.6) : 0.3 + rng() * cfg.starMax * 0.55,
      a: big ? 0.6 + rng() * 0.4 : 0.2 + rng() * 0.55,
      c: pick(rng, cfg.starColors),
      sp: 0.4 + rng() * 2.4, ph: rng() * TAU,
      flare: big && rng() < cfg.flares * 12,
      hidden: Math.hypot(x - cx, y - cy) < r * 1.02,
    });
  }

  // constellations
  const constellations: Star[][] = [];
  const bright = stars.filter((s) => !s.hidden && s.r > cfg.starMax * 0.6);
  const used = new Set<Star>();
  for (let g = 0; g < cfg.constellations && bright.length; g++) {
    let cur = bright[Math.floor(rng() * bright.length)];
    if (used.has(cur)) continue;
    const group = [cur]; used.add(cur);
    for (let k = 0; k < 5; k++) {
      let best: Star | null = null, bd = 170;
      for (const s of bright) {
        if (used.has(s)) continue;
        const d = Math.hypot(s.x - cur.x, s.y - cur.y);
        if (d < bd && d > 30) { bd = d; best = s; }
      }
      if (!best) break;
      group.push(best); used.add(best); cur = best;
    }
    if (group.length > 2) constellations.push(group);
  }

  const debris: Debris[] = Array.from({ length: cfg.debris }, () => ({
    x: rng() * w, y: rng() * h,
    vx: (rng() - 0.5) * 10, vy: (rng() - 0.3) * 6,
    rot: rng() * TAU, vr: (rng() - 0.5) * 0.6,
    s: 1.5 + rng() * rng() * 6, v: verts(rng, 6), l: 0.35 + rng() * 0.4,
  }));

  const sparkles: Sparkle[] = Array.from({ length: cfg.sparkles }, () => {
    const [x, y] = inDisk(rng, cx, cy, r * 1.25, 1);
    return { x, y, s: r * (0.04 + rng() * 0.06), sp: 0.5 + rng() * 1.2, ph: rng() * TAU };
  });
  const runes: Rune[] = cfg.runes
    ? Array.from({ length: 44 }, (_, i) => ({ th: (i / 44) * TAU, type: Math.floor(rng() * 4) }))
    : [];

  return { rank, cfg, staticCanvas: cnv, cx, cy, r, stars, debris, shooters: [], constellations, sparkles, runes };
}

/* ------------------------------------------------------------------ */
/* per-frame                                                           */
/* ------------------------------------------------------------------ */

function drawMoon(ctx: Ctx, x: number, y: number, s: number, m: Moon) {
  const g = ctx.createRadialGradient(x - s * 0.4, y - s * 0.4, s * 0.1, x, y, s * 1.1);
  g.addColorStop(0, m.light);
  g.addColorStop(1, m.dark);
  ctx.fillStyle = g;
  disk(ctx, x, y, s);
  ctx.fill();
}

function drawGlint(ctx: Ctx, x: number, y: number, s: number, c: RGB, a: number) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, s);
  g.addColorStop(0, rgba(c, a));
  g.addColorStop(1, rgba(c, 0));
  ctx.fillStyle = g;
  ctx.fillRect(x - s * 0.08, y - s, s * 0.16, s * 2);
  ctx.fillRect(x - s, y - s * 0.08, s * 2, s * 0.16);
  disk(ctx, x, y, s * 0.25);
  ctx.fill();
}

function drawRune(ctx: Ctx, x: number, y: number, s: number, type: number, rot: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.beginPath();
  if (type === 0) { ctx.moveTo(0, -s); ctx.lineTo(0, s); ctx.moveTo(-s * 0.6, -s * 0.3); ctx.lineTo(s * 0.6, -s * 0.3); }
  else if (type === 1) { ctx.moveTo(0, -s); ctx.lineTo(s * 0.8, s * 0.7); ctx.lineTo(-s * 0.8, s * 0.7); ctx.closePath(); }
  else if (type === 2) { ctx.arc(0, 0, s * 0.7, 0, TAU); ctx.moveTo(0, -s); ctx.lineTo(0, s); }
  else { ctx.moveTo(-s * 0.6, -s); ctx.lineTo(s * 0.6, 0); ctx.lineTo(-s * 0.6, s); }
  ctx.stroke();
  ctx.restore();
}

/** Time state for one frame. Each slowed element has its own accumulated clock so calm never makes it jump. */
interface Frame {
  /** Wall clock (s): pulse, glints, constellation shimmer, which all fade out under calm. */
  t: number;
  /** Twinkle clock: advances at (1 - 0.6·calm) speed. */
  tw: number;
  /** Moon/rune orbit clock: advances at (1 - 0.7·calm) speed. */
  orbit: number;
  /** Real seconds since the last frame (shooting stars). */
  dt: number;
  /** Debris seconds since the last frame, slowed with the orbit clock. */
  slowDt: number;
  /** Eased calm level, 0..1. */
  calm: number;
}

function drawDynamic(ctx: Ctx, sc: Scene, f: Frame, k: number, w: number, h: number, animate: boolean) {
  const { cfg, cx, cy, r } = sc;
  const { t, dt, calm } = f;
  const twinkle = cfg.twinkle * (1 - 0.7 * calm);

  // --- everything "behind" the planet
  clipOutside(ctx, cx, cy, r, w, h);
  ctx.globalCompositeOperation = 'lighter';
  for (const s of sc.stars) {
    if (s.hidden) continue;
    const a = k * s.a * (1 - twinkle * 0.5 * (1 + Math.sin(f.tw * s.sp + s.ph)));
    ctx.fillStyle = rgba(s.c, a);
    if (s.r < 0.9) ctx.fillRect(s.x, s.y, s.r * 1.6, s.r * 1.6);
    else { disk(ctx, s.x, s.y, s.r); ctx.fill(); }
    if (s.flare) {
      const l = s.r * 7 * a;
      ctx.fillStyle = rgba(s.c, a * 0.35);
      ctx.fillRect(s.x - l, s.y - 0.4, l * 2, 0.8);
      ctx.fillRect(s.x - 0.4, s.y - l, 0.8, l * 2);
    }
  }

  if (sc.constellations.length) {
    ctx.lineWidth = 0.7;
    const fade = 1 - 0.6 * calm;
    sc.constellations.forEach((g, i) => {
      ctx.strokeStyle = `rgba(200,170,255,${k * fade * (0.07 + 0.06 * Math.sin(t * 0.5 + i * 1.7))})`;
      ctx.beginPath();
      g.forEach((s, j) => (j ? ctx.lineTo(s.x, s.y) : ctx.moveTo(s.x, s.y)));
      ctx.stroke();
    });
  }

  // shooting stars: none spawn past half-calm; ones already flying finish.
  if (animate && calm <= 0.5 && cfg.shooting > 0 && Math.random() < (cfg.shooting / 60) * dt) {
    const ang = Math.PI * (0.62 + Math.random() * 0.16);
    const sp = 700 + Math.random() * 600;
    sc.shooters.push({
      x: w * (0.2 + Math.random() * 0.9), y: -20 + Math.random() * h * 0.4,
      vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp,
      life: 0.6 + Math.random() * 0.7, age: 0, len: 90 + Math.random() * 140,
    });
  }
  ctx.lineCap = 'round';
  sc.shooters = sc.shooters.filter((s) => {
    s.age += dt; s.x += s.vx * dt; s.y += s.vy * dt;
    if (s.age > s.life) return false;
    const p = s.age / s.life;
    const a = k * Math.sin(p * Math.PI);
    const n = Math.hypot(s.vx, s.vy);
    const tx = s.x - (s.vx / n) * s.len, ty = s.y - (s.vy / n) * s.len;
    const g = ctx.createLinearGradient(s.x, s.y, tx, ty);
    g.addColorStop(0, `rgba(255,255,255,${a})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.strokeStyle = g;
    ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(tx, ty); ctx.stroke();
    return true;
  });

  // drifting junk
  ctx.globalCompositeOperation = 'source-over';
  for (const d of sc.debris) {
    if (animate) {
      const sdt = f.slowDt;
      d.x += d.vx * sdt; d.y += d.vy * sdt; d.rot += d.vr * sdt;
      if (d.x < -20) d.x = w + 20;
      if (d.x > w + 20) d.x = -20;
      if (d.y < -20) d.y = h + 20;
      if (d.y > h + 20) d.y = -20;
    }
    ctx.fillStyle = `rgba(${Math.round(130 * d.l)},${Math.round(100 * d.l)},${Math.round(75 * d.l)},${0.7 * k})`;
    rock(ctx, d.x, d.y, d.s, d.rot, d.v);
  }
  ctx.restore();

  // --- planet extras
  const pulseA = k * 0.13 * (0.5 + 0.5 * Math.sin(t * 0.8)) * (1 - calm);
  if (cfg.pulse && pulseA > 0.002) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const R = r * 1.9;
    const g = ctx.createRadialGradient(cx, cy, r, cx, cy, R);
    g.addColorStop(0, rgba(cfg.pulse, pulseA));
    g.addColorStop(1, rgba(cfg.pulse, 0));
    ctx.fillStyle = g;
    disk(ctx, cx, cy, R); ctx.fill();
    ctx.restore();
  }

  for (const m of cfg.moons) {
    const th = (f.orbit / m.period) * TAU + m.phase;
    const [x, y, back] = orbit(cx, cy, r, m.rr, m.ryF, m.tilt, th);
    const s = r * m.size * (back ? 0.9 : 1.05);
    ctx.globalAlpha = k * (back ? 0.75 : 1);
    if (back) { clipOutside(ctx, cx, cy, r, w, h); drawMoon(ctx, x, y, s, m); ctx.restore(); }
    else drawMoon(ctx, x, y, s, m);
    ctx.globalAlpha = 1;
  }

  if (sc.runes.length) {
    ctx.lineWidth = 1;
    const rot = f.orbit * 0.04;
    for (const rn of sc.runes) {
      const th = rn.th + rot;
      const [x, y, back] = orbit(cx, cy, r, 1.7, 0.26, -0.2, th);
      ctx.strokeStyle = `rgba(255,215,150,${k * (back ? 0.3 : 0.75)})`;
      if (back) { clipOutside(ctx, cx, cy, r, w, h); drawRune(ctx, x, y, r * 0.035, rn.type, -0.2); ctx.restore(); }
      else drawRune(ctx, x, y, r * 0.035, rn.type, -0.2);
    }
  }

  if (sc.sparkles.length && calm < 1) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const s of sc.sparkles) {
      const a = Math.pow(Math.max(0, Math.sin(t * s.sp + s.ph)), 8) * k * (1 - calm);
      if (a > 0.01) drawGlint(ctx, s.x, s.y, s.s, cfg.sparkleColor, a);
    }
    ctx.restore();
  }
}

/** Soft dark ellipse behind the chart, alpha up to `a` at its centre. */
function chartShade(ctx: Ctx, rect: ChartRect, w: number, h: number, a: number) {
  const rx = (rect.w * w) / 2, ry = (rect.h * h) / 2;
  if (rx <= 0 || ry <= 0) return;
  ctx.save();
  ctx.translate(rect.x * w + rx, rect.y * h + ry);
  ctx.scale(rx, ry);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1.25);
  g.addColorStop(0, `rgba(4,2,10,${a})`);
  g.addColorStop(0.6, `rgba(4,2,10,${a * 0.8})`);
  g.addColorStop(1, 'rgba(4,2,10,0)');
  ctx.fillStyle = g;
  ctx.fillRect(-1.25, -1.25, 2.5, 2.5);
  ctx.restore();
}

/* ------------------------------------------------------------------ */
/* public API                                                          */
/* ------------------------------------------------------------------ */

const smooth = (p: number) => p * p * (3 - 2 * p);

export function createRankBackground(canvas: HTMLCanvasElement, init: RankBackgroundOptions): RankBackgroundHandle {
  const o: Required<RankBackgroundOptions> = {
    planetX: 0.9, planetY: 0.16, planetScale: 1, dim: 0, maxDpr: 1.5, transitionMs: 1600,
    calm: false, chartRect: DEFAULT_CHART_RECT, ...init,
  };
  const ctx = canvas.getContext('2d')!;
  const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  let w = 0, h = 0, dpr = 1;
  let cur: Scene | null = null;
  let prev: Scene | null = null;
  let transStart = 0;
  let raf = 0, last = performance.now();
  // Clocks: wall, twinkle and orbit. The last two run slower under calm and
  // are accumulated (never derived from t) so nothing jumps when calm toggles.
  let t = 0, tw = 0, orbitT = 0;
  // Linear 0..1 progress toward o.calm; drawn through smooth().
  let calmLevel = o.calm ? 1 : 0;
  let destroyed = false;

  /** Rebuilds the cached scene for the current size/options. */
  function rebuild() {
    if (destroyed || !w || !h) return;
    prev = null;
    cur = buildScene(o.rank, w, h, dpr, o);
    if (reduced) draw(0);
  }

  function resize() {
    if (destroyed) return;
    const nw = canvas.clientWidth || window.innerWidth;
    const nh = canvas.clientHeight || window.innerHeight;
    const ndpr = Math.min(window.devicePixelRatio || 1, o.maxDpr);
    // ResizeObserver also fires once on observe(); skip the duplicate build.
    if (cur && nw === w && nh === h && ndpr === dpr) return;
    w = nw; h = nh; dpr = ndpr;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    rebuild();
  }

  function draw(dt: number) {
    if (!cur) return;
    const p = prev ? Math.min(1, (performance.now() - transStart) / o.transitionMs) : 1;
    const e = smooth(p);
    const calm = smooth(calmLevel);
    const slow = 1 - 0.7 * calm;
    const frame: Frame = { t, tw, orbit: orbitT, dt, slowDt: dt * slow, calm };
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    if (prev) {
      ctx.drawImage(prev.staticCanvas, 0, 0);
      ctx.globalAlpha = e;
    }
    ctx.drawImage(cur.staticCanvas, 0, 0);
    ctx.globalAlpha = 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (prev) drawDynamic(ctx, prev, frame, 1 - e, w, h, !reduced);
    drawDynamic(ctx, cur, frame, prev ? e : 1, w, h, !reduced);
    if (calm > 0) chartShade(ctx, o.chartRect, w, h, 0.25 * calm);
    if (o.dim > 0) {
      ctx.fillStyle = `rgba(0,0,0,${o.dim})`;
      ctx.fillRect(0, 0, w, h);
    }
    if (calm > 0) {
      ctx.fillStyle = `rgba(0,0,0,${0.3 * calm})`;
      ctx.fillRect(0, 0, w, h);
    }
    if (p >= 1) prev = null;
  }

  function frame(now: number) {
    if (destroyed) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const target = o.calm ? 1 : 0;
    if (calmLevel !== target) {
      const step = dt / CALM_SECONDS;
      calmLevel = target > calmLevel ? Math.min(target, calmLevel + step) : Math.max(target, calmLevel - step);
    }
    const calm = smooth(calmLevel);
    t += dt;
    tw += dt * (1 - 0.6 * calm);
    orbitT += dt * (1 - 0.7 * calm);
    draw(dt);
    raf = requestAnimationFrame(frame);
  }

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => resize()) : null;
  if (ro) ro.observe(canvas); else window.addEventListener('resize', resize);
  resize();
  if (!reduced) raf = requestAnimationFrame(frame);

  /** Crossfades to the new rank's sky over transitionMs. */
  function setRank(rank: Rank) {
    if (destroyed || !cur || rank === o.rank) return;
    o.rank = rank;
    prev = reduced ? null : cur;
    transStart = performance.now();
    cur = buildScene(rank, w, h, dpr, o);
    if (reduced) draw(0);
  }

  return {
    setRank,
    setOptions(next) {
      if (destroyed) return;
      const was = { ...o };
      // An explicit `undefined` keeps the current value rather than erasing a default.
      for (const [key, value] of Object.entries(next)) {
        if (value !== undefined) Object.assign(o, { [key]: value });
      }
      if (o.rank !== was.rank) {
        // Same crossfade as setRank.
        const rank = o.rank;
        o.rank = was.rank;
        setRank(rank);
      }
      if (o.maxDpr !== was.maxDpr) {
        cur = null; // force resize() past its same-size check
        resize();
      } else if (o.planetX !== was.planetX || o.planetY !== was.planetY || o.planetScale !== was.planetScale) {
        rebuild();
      }
      // Reduced motion has no loop: jump calm to its target and redraw once
      // so the dim + chart shade still follow the round.
      if (reduced) {
        calmLevel = o.calm ? 1 : 0;
        draw(0);
      }
    },
    destroy() {
      destroyed = true;
      cancelAnimationFrame(raf);
      ro?.disconnect();
      window.removeEventListener('resize', resize);
      cur = prev = null;
    },
  };
}
