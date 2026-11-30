"use client";

import { useEffect, useRef, type CSSProperties } from "react";
import { createRankBackground, type Rank, type RankBackgroundHandle, type RankBackgroundOptions } from "./lib/rankBackground";

type Props = Omit<RankBackgroundOptions, "rank"> & {
  rank: Rank;
  /** Sky to start from on mount; when it differs from `rank`, the canvas crossfades straight to `rank`. */
  initialRank?: Rank;
  className?: string;
  style?: CSSProperties;
};

/**
 * Full-screen animated background that upgrades with the player's rank
 * (engine: app/lib/rankBackground.ts). Mounted once, by app/RankBackgroundHost.tsx;
 * it sits behind everything.
 *
 *   <RankBackground rank="gold" calm={roundLive} />
 *
 * Changing `rank` crossfades to the new sky (a rank-up moment). `calm` eases
 * the sky down for a live round without rebuilding it.
 */
export function RankBackground({ rank, initialRank, className, style, ...opts }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const handle = useRef<RankBackgroundHandle | null>(null);

  useEffect(() => {
    if (!canvasRef.current) return;
    handle.current = createRankBackground(canvasRef.current, { ...opts, rank: initialRank ?? rank });
    return () => {
      handle.current?.destroy();
      handle.current = null;
    };
    // Created once (twice under StrictMode, destroyed in between); updates flow through the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    handle.current?.setRank(rank);
  }, [rank]);

  const { planetX, planetY, planetScale, dim, maxDpr, transitionMs, calm, chartRect } = opts;
  const { x: chartX, y: chartY, w: chartW, h: chartH } = chartRect ?? {};
  useEffect(() => {
    // The engine diffs these: only planet/DPR changes rebuild the scene.
    handle.current?.setOptions({
      planetX, planetY, planetScale, dim, maxDpr, transitionMs, calm,
      chartRect: chartX === undefined || chartY === undefined || chartW === undefined || chartH === undefined
        ? undefined
        : { x: chartX, y: chartY, w: chartW, h: chartH },
    });
  }, [planetX, planetY, planetScale, dim, maxDpr, transitionMs, calm, chartX, chartY, chartW, chartH]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className={className}
      style={{
        position: "fixed",
        inset: 0,
        width: "100%",
        height: "100%",
        zIndex: -1,
        pointerEvents: "none",
        display: "block",
        ...style,
      }}
    />
  );
}

export type { Rank } from "./lib/rankBackground";
