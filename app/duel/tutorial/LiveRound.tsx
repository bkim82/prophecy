"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import MatchScreen, { matchSignedUsd, matchUsd, PM_REMATCH_CLASS, type MatchPosition, type MatchResult } from "@/app/PulseMatch";
import type { usePriceFeed, PricePoint } from "@/app/usePriceFeed";
import {
  clampPulseStake,
  pulseIsLiquidated,
  pulseLiquidationPrice,
  pulsePositionPnl,
  PULSE_LEVERAGE_OPTIONS,
  type PulsePosition,
  type PulseSide,
} from "@/lib/pulse";
import {
  BOT_COOLDOWN_MS,
  BOT_LEVERAGE,
  BOT_STAKE,
  botDecide,
  coachTip,
  LIVE_DEFAULT_STAKE,
  LIVE_ROUND_SECONDS,
  LIVE_STARTING_CASH,
  type BotMemory,
} from "./live";
import { STEP_LABELS } from "./lessons";

type Feed = ReturnType<typeof usePriceFeed>;
type Phase = "setup" | "open" | "settling" | "result";
type Owner = "you" | "sibyl";

type Trade = {
  t: number;
  side: PulseSide;
  action: "entry" | "exit" | "reverse";
  price: number;
  owner: Owner;
  pnl?: number;
  closed?: { side: PulseSide; entry: number; exit: number };
  liquidated?: boolean;
  /** Your entries and reversals: the leverage taken. */
  leverage?: number;
};

type Outcome = { finalPrice: number; yourPnl: number; botPnl: number };

const usd = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signedUsd = (n: number) => `${n >= 0 ? "+" : "−"}${usd(Math.abs(n))}`;
/** "1%", "0.1%", "0.01%": how far the price can move against each leverage. */
const distanceLabel = (leverage: number) => `${Number((100 / leverage).toPrecision(2))}%`;

const IDLE_LINE = "Ready when you are. The clock starts on your first trade.";

let nextId = 0;
const newPosition = (side: PulseSide, entryPrice: number, stake: number, leverage: number): PulsePosition => ({
  id: `tut-${++nextId}`,
  side,
  entryPrice,
  stake,
  leverage,
  openedAt: Date.now(),
});

export default function LiveRound({
  feed,
  muted,
  toggleMuted,
  playFeedback,
  onComplete,
  onBack,
  onSkip,
  skipLabel = "Skip practice round",
}: {
  feed: Feed;
  muted: boolean;
  toggleMuted: () => void;
  playFeedback: (kind: "entry" | "exit" | "reverse" | "win" | "tick") => void;
  onComplete: () => void;
  /** The screen's back button: leave the live round for the lessons. */
  onBack: () => void;
  /** Skip past the round: onboarding → its finish screen, otherwise the tutorial recap. */
  onSkip?: () => void;
  skipLabel?: string;
}) {
  const { price, points, status, now, getLivePrice } = feed;
  const [phase, setPhase] = useState<Phase>("setup");
  const [position, setPosition] = useState<PulsePosition | null>(null);
  const [realized, setRealized] = useState(0);
  const [trades, setTrades] = useState<Trade[]>([]);
  const [stake, setStake] = useState(LIVE_DEFAULT_STAKE);
  const [leverage, setLeverage] = useState<number>(PULSE_LEVERAGE_OPTIONS[0]);
  const [roundStart, setRoundStart] = useState<number | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(LIVE_ROUND_SECONDS);
  const [peakPnl, setPeakPnl] = useState(0);
  const [lastClosedPnl, setLastClosedPnl] = useState<number | null>(null);
  const [liquidated, setLiquidated] = useState(false);
  const [bot, setBot] = useState<{ position: PulsePosition | null; realized: number }>({ position: null, realized: 0 });
  const [sibylLine, setSibylLine] = useState(IDLE_LINE);
  const [sibylLineKey, setSibylLineKey] = useState(0);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [settleError, setSettleError] = useState(false);
  const [frozenPoints, setFrozenPoints] = useState<PricePoint[] | null>(null);
  const [isActing, setIsActing] = useState(false);

  const positionRef = useRef(position);
  positionRef.current = position;
  const realizedRef = useRef(realized);
  realizedRef.current = realized;
  const pointsRef = useRef(points);
  pointsRef.current = points;
  const secondsLeftRef = useRef(secondsLeft);
  secondsLeftRef.current = secondsLeft;
  const botRef = useRef<BotMemory>({ position: null, peakPnl: 0, cooldownUntil: 0 });
  const botRealizedRef = useRef(0);
  const peakRef = useRef(0);

  const addTrade = (trade: Trade) => setTrades((current) => [...current, trade]);
  const say = useCallback((line: string) => {
    setSibylLine(line);
    setSibylLineKey((k) => k + 1);
  }, []);
  const lockBriefly = () => {
    setIsActing(true);
    window.setTimeout(() => setIsActing(false), 240);
  };

  const availableCash = Math.max(0, LIVE_STARTING_CASH + realized);
  const tradeStake = clampPulseStake(stake, availableCash);

  const openPosition = (next: PulsePosition) => {
    positionRef.current = next;
    setPosition(next);
    peakRef.current = 0;
    setPeakPnl(0);
    setLiquidated(false);
    setPhase("open");
  };

  const realize = (pnl: number) => {
    realizedRef.current += pnl;
    setRealized(realizedRef.current);
  };

  const closeBot = useCallback((exitPrice: number) => {
    const open = botRef.current.position;
    if (!open) return 0;
    const pnl = pulsePositionPnl(open, exitPrice);
    botRealizedRef.current += pnl;
    botRef.current = { position: null, peakPnl: 0, cooldownUntil: Date.now() + BOT_COOLDOWN_MS };
    setBot({ position: null, realized: botRealizedRef.current });
    setTrades((current) => [...current, { t: Date.now() + 1, side: open.side, action: "exit", price: exitPrice, owner: "sibyl", pnl }]);
    return pnl;
  }, []);

  const runBot = useCallback(() => {
    const live = getLivePrice();
    if (live === null) return;
    const memory = botRef.current;
    if (memory.position) memory.peakPnl = Math.max(memory.peakPnl, pulsePositionPnl(memory.position, live));
    const action = botDecide(memory, { price: live, points: pointsRef.current, now: Date.now(), secondsLeft: secondsLeftRef.current });
    if (action.kind === "enter") {
      const next = newPosition(action.side, live, BOT_STAKE, BOT_LEVERAGE);
      botRef.current = { position: next, peakPnl: 0, cooldownUntil: 0 };
      setBot({ position: next, realized: botRealizedRef.current });
      setTrades((current) => [...current, { t: Date.now(), side: action.side, action: "entry", price: live, owner: "sibyl" }]);
      say(action.side === "long" ? "Momentum's up. I'm going long." : "Looks heavy. I'm going short.");
    } else if (action.kind === "close") {
      const pnl = closeBot(live);
      say(
        action.reason === "stall"
          ? `Move stalled. Locking in ${signedUsd(pnl)}.`
          : action.reason === "bell"
            ? `Bell's close. Taking my ${signedUsd(pnl)}.`
            : `Not working. Cutting it at ${signedUsd(pnl)}.`,
      );
    }
  }, [getLivePrice, closeBot, say]);

  const enter = (side: PulseSide) => {
    if (phase !== "setup" || isActing) return;
    const live = getLivePrice();
    if (live === null || tradeStake <= 0) return;
    if (roundStart === null) {
      setRoundStart(Date.now());
      // Sibyl reads the same tape the moment the round starts.
      window.setTimeout(runBot, 0);
    }
    openPosition(newPosition(side, live, tradeStake, leverage));
    addTrade({ t: Date.now(), side, action: "entry", price: live, owner: "you", leverage });
    playFeedback("entry");
    lockBriefly();
  };

  const close = () => {
    const current = positionRef.current;
    const live = getLivePrice();
    if (phase !== "open" || !current || live === null || isActing) return;
    const pnl = pulsePositionPnl(current, live);
    realize(pnl);
    positionRef.current = null;
    setPosition(null);
    setLastClosedPnl(pnl);
    setPhase("setup");
    addTrade({ t: Date.now(), side: current.side, action: "exit", price: live, owner: "you", pnl, closed: { side: current.side, entry: current.entryPrice, exit: live } });
    playFeedback("exit");
    lockBriefly();
  };

  const reverse = (nextLeverage: number) => {
    const current = positionRef.current;
    const live = getLivePrice();
    if (phase !== "open" || !current || live === null || isActing) return;
    const pnl = pulsePositionPnl(current, live);
    realize(pnl);
    const nextSide: PulseSide = current.side === "long" ? "short" : "long";
    const nextStake = clampPulseStake(current.stake, Math.max(0, LIVE_STARTING_CASH + realizedRef.current));
    setLastClosedPnl(pnl);
    if (nextStake <= 0) {
      positionRef.current = null;
      setPosition(null);
      setPhase("setup");
    } else {
      openPosition(newPosition(nextSide, live, nextStake, nextLeverage));
    }
    addTrade({ t: Date.now(), side: nextSide, action: "reverse", price: live, owner: "you", leverage: nextLeverage, pnl, closed: { side: current.side, entry: current.entryPrice, exit: live } });
    playFeedback("reverse");
    lockBriefly();
  };

  // Liquidation (isolated margin, same rule as the ranked room): touching the
  // liquidation price closes the trade at exactly −stake.
  useEffect(() => {
    const current = positionRef.current;
    if (phase !== "open" || !current || price === null) return;
    const pnl = pulsePositionPnl(current, price);
    if (pnl > peakRef.current) {
      peakRef.current = pnl;
      setPeakPnl(pnl);
    }
    if (!pulseIsLiquidated(current, price)) return;
    const exitPrice = pulseLiquidationPrice(current);
    realize(-current.stake);
    positionRef.current = null;
    setPosition(null);
    setLastClosedPnl(-current.stake);
    setLiquidated(true);
    setPhase("setup");
    addTrade({ t: Date.now(), side: current.side, action: "exit", price: exitPrice, owner: "you", pnl: -current.stake, closed: { side: current.side, entry: current.entryPrice, exit: exitPrice }, liquidated: true });
    playFeedback("exit");
  }, [price, phase, playFeedback]);

  const settle = useCallback(async () => {
    setPhase("settling");
    setSettleError(false);
    try {
      let finalPrice = getLivePrice();
      if (finalPrice === null) {
        const res = await fetch("/api/price?symbol=BTC-USD", { cache: "no-store" });
        if (!res.ok) throw new Error("price unavailable");
        finalPrice = ((await res.json()) as { price: number }).price;
      }
      const open = positionRef.current;
      if (open) {
        const pnl = pulsePositionPnl(open, finalPrice);
        realizedRef.current += pnl;
        setRealized(realizedRef.current);
        positionRef.current = null;
        setPosition(null);
        setTrades((current) => [
          ...current,
          { t: Date.now(), side: open.side, action: "exit", price: finalPrice, owner: "you", pnl, closed: { side: open.side, entry: open.entryPrice, exit: finalPrice } },
        ]);
      }
      closeBot(finalPrice);
      setFrozenPoints([...pointsRef.current, { t: Date.now(), p: finalPrice }]);
      setOutcome({ finalPrice, yourPnl: realizedRef.current, botPnl: botRealizedRef.current });
      setPhase("result");
    } catch {
      setSettleError(true);
    }
  }, [getLivePrice, closeBot]);

  // The round clock, plus Sibyl's once-a-second look at the tape.
  useEffect(() => {
    if (roundStart === null || phase === "settling" || phase === "result") return;
    const deadline = roundStart + LIVE_ROUND_SECONDS * 1000;
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setSecondsLeft(remaining);
      if (remaining === 0) {
        window.clearInterval(clock);
        window.clearInterval(botClock);
        void settle();
      }
    };
    const clock = window.setInterval(tick, 200);
    const botClock = window.setInterval(runBot, 1000);
    tick();
    return () => {
      window.clearInterval(clock);
      window.clearInterval(botClock);
    };
  }, [roundStart, phase, settle, runBot]);

  useEffect(() => {
    if (phase !== "result" || !outcome) return;
    const won = outcome.botPnl > outcome.yourPnl + 0.005;
    say(won ? "That's my round. Run it back?" : outcome.yourPnl > outcome.botPnl + 0.005 ? "GG, you earned that one." : "Dead even. Rematch?");
  }, [phase, outcome, say]);

  const restart = () => {
    positionRef.current = null;
    realizedRef.current = 0;
    botRealizedRef.current = 0;
    botRef.current = { position: null, peakPnl: 0, cooldownUntil: 0 };
    peakRef.current = 0;
    setPosition(null);
    setRealized(0);
    setTrades([]);
    setRoundStart(null);
    setSecondsLeft(LIVE_ROUND_SECONDS);
    setPeakPnl(0);
    setLastClosedPnl(null);
    setLiquidated(false);
    setBot({ position: null, realized: 0 });
    setOutcome(null);
    setSettleError(false);
    setFrozenPoints(null);
    setSibylLine(IDLE_LINE);
    setPhase("setup");
  };

  const livePositionPnl = position && price !== null ? pulsePositionPnl(position, price) : 0;
  const yourPnl = outcome ? outcome.yourPnl : realized + livePositionPnl;
  const botPnl = outcome ? outcome.botPnl : bot.realized + (bot.position && price !== null ? pulsePositionPnl(bot.position, price) : 0);
  const yourEquity = LIVE_STARTING_CASH + yourPnl;
  const botEquity = LIVE_STARTING_CASH + botPnl;
  const gap = Math.abs(yourPnl - botPnl);
  const winner = outcome ? (gap < 0.005 ? "tie" : yourPnl > botPnl ? "you" : "sibyl") : null;
  const started = roundStart !== null;
  const hasPrice = getLivePrice() !== null;
  const canEnter = phase === "setup" && hasPrice && tradeStake > 0 && !isActing;
  const canManage = phase === "open" && hasPrice && !isActing;
  const tip = coachTip({ started, position, price, peakPnl, secondsLeft, lastClosedPnl, liquidated });

  const yourTrades = trades.filter((trade) => trade.owner === "you");
  const lastOpened = yourTrades.findLast((trade) => trade.action !== "exit");
  const lastClose = yourTrades.findLast((trade) => trade.closed);
  const liquidatedTrade = yourTrades.findLast((trade) => trade.liquidated);

  const matchPosition: MatchPosition | null = position
    ? { side: position.side, entryPrice: position.entryPrice, leverage: position.leverage, openedAt: position.openedAt ?? 0, pnl: livePositionPnl, liquidated: false }
    : null;

  const result: MatchResult | null =
    phase === "result" && outcome && winner
      ? {
          outcome: winner === "you" ? "win" : winner === "sibyl" ? "loss" : "tie",
          hero: { value: outcome.yourPnl, format: matchSignedUsd },
          caption:
            winner === "you"
              ? <>practice round · beat Sibyl by <span className="pm-num">{matchUsd(gap)}</span></>
              : winner === "sibyl"
                ? <>your final P&amp;L · Sibyl won by <span className="pm-num">{matchUsd(gap)}</span></>
                : "Dead even at the bell",
          story: liquidatedTrade?.closed
            ? `Your ${liquidatedTrade.closed.side} was liquidated at ${usd(liquidatedTrade.closed.exit)}. Lower leverage gives the price more room.`
            : yourTrades.length === 0
              ? "You sat this one out. Pick a side next time: a small stake is fine."
              : null,
          you: { side: lastOpened?.side ?? null, leverage: lastOpened?.leverage ?? null, pnl: outcome.yourPnl },
          rival: { side: trades.findLast((trade) => trade.owner === "sibyl" && trade.action !== "exit")?.side ?? null, leverage: BOT_LEVERAGE, pnl: outcome.botPnl },
          lastTrade: lastClose?.closed ? { entry: lastClose.closed.entry, exit: lastClose.closed.exit } : null,
          taunt: sibylLine,
          rematch: (
            <button type="button" className={PM_REMATCH_CLASS} onClick={onComplete}>
              Finish tutorial <span aria-hidden="true">→</span>
            </button>
          ),
          secondary: (
            <button type="button" className="pm-secondary" onClick={restart}>
              Rematch
            </button>
          ),
          shareText: null,
        }
      : null;

  return (
    <MatchScreen
      roundKey={roundStart ?? "ready"}
      market="btc"
      marketLabel="BTC"
      modeTag={["TUTORIAL", `LIVE ROUND · ${STEP_LABELS.length}/${STEP_LABELS.length}`]}
      feedLive={status === "live"}
      streak={0}
      sound={{ muted, toggle: toggleMuted, play: playFeedback }}
      backHref="/duel/tutorial"
      onBack={onBack}
      alertTotal={yourEquity}
      roundStarted={started}
      you={{ equity: yourEquity, pnl: yourPnl, position: matchPosition }}
      rival={{
        name: "Sibyl",
        kind: "sibyl",
        initial: "S",
        equity: botEquity,
        pnl: botPnl,
        side: bot.position?.side ?? null,
        line: { text: sibylLine, key: sibylLineKey },
      }}
      timer={{ seconds: secondsLeft, total: LIVE_ROUND_SECONDS, caption: started ? "seconds" : "to start", live: started && phase !== "result" }}
      // The coach rides the room's event line, under the scoreboard.
      bubble={phase === "result" ? null : { text: `Coach · ${tip.text}`, key: textKey(tip.text) }}
      chart={{
        points: frozenPoints ?? points,
        now,
        frozen: frozenPoints !== null,
        price: outcome?.finalPrice ?? price,
        markers: trades
          .filter((trade) => trade.owner === "you" || trade.action === "entry")
          .map((trade) => ({ t: trade.t, p: trade.price, side: trade.side, action: trade.action, owner: trade.owner === "you" ? "you" : "rival" })),
      }}
      controls={{
        state: phase === "open" ? "open" : phase === "settling" ? "settling" : "setup",
        stake: { value: tradeStake, available: availableCash, onChange: setStake },
        leverage,
        leverageOptions: PULSE_LEVERAGE_OPTIONS,
        onLeverage: setLeverage,
        canEdit: phase === "setup",
        canEnter,
        onEnter: enter,
        hint: !hasPrice
          ? "Waiting for a live market connection…"
          : availableCash <= 0
            ? "You're out of practice money for this round."
            : started
              ? null
              : `Your first trade starts the clock · ${leverage}× · out at ${distanceLabel(leverage)} against you`,
        canManage,
        onClose: close,
        onFlip: reverse,
        footer:
          phase === "settling" && settleError ? (
            <>
              <p className="pm-controls-notice" role="alert">Could not fetch the final price.</p>
              <button type="button" className="pm-secondary" onClick={() => void settle()}>Retry</button>
            </>
          ) : onSkip ? (
            <button type="button" className="pm-secondary" onClick={onSkip}>{skipLabel}</button>
          ) : null,
      }}
      result={result}
    />
  );
}

/** A stable number per coach line, so the bubble re-animates only when the text changes. */
function textKey(text: string) {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 31) + text.charCodeAt(i)) | 0;
  return h;
}
