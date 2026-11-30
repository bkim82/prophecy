"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useAppAuth } from "@/app/auth/AuthProvider";
import { FlameIcon } from "@/app/icons";
import { betaModeEnabled } from "@/app/lib/betaMode";
import { formatEth } from "@/app/lib/wallet";
import RollingNumber from "@/app/RollingNumber";

/**
 * One compact header control: the Embers balance up front, with the
 * connected wallet's USD value tucked into a dropdown.
 */
export function BalancePill() {
  const { user } = useAppAuth();
  const [balance, setBalance] = useState<number | null>(null);
  const [walletUsd, setWalletUsd] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    const refresh = () => fetch("/api/balance")
      .then((res) => res.json())
      .then((data) => {
        if (!cancelled && typeof data.balance === "number") setBalance(data.balance);
      });
    refresh();
    const refreshWalletValue = async () => {
      // Beta mode hides the wallet, so there's no wallet value to show.
      if (betaModeEnabled()) return setWalletUsd(null);
      const address = user?.smartAccountAddress;
      if (!address || user.walletChainId !== 8453) return setWalletUsd(null);
      try {
        const [balanceResponse, priceResponse] = await Promise.all([
          fetch(`/api/wallet/balance?address=${encodeURIComponent(address)}`, { cache: "no-store" }),
          fetch("/api/price?symbol=ETH-USD", { cache: "no-store" }),
        ]);
        if (!balanceResponse.ok) throw new Error("Balance unavailable");
        const rawBalance = (await balanceResponse.json() as { balance: string }).balance;
        const price = (await priceResponse.json()) as { price?: number };
        if (typeof price.price === "number") setWalletUsd(Number(formatEth(rawBalance)) * price.price);
      } catch { setWalletUsd(null); }
    };
    void refreshWalletValue();
    window.addEventListener("wallet-updated", refreshWalletValue);
    window.addEventListener("balance-updated", refresh);
    return () => { cancelled = true; window.removeEventListener("wallet-updated", refreshWalletValue); window.removeEventListener("balance-updated", refresh); };
  }, [user?.smartAccountAddress, user?.walletChainId]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const embers = balance === null ? "—" : balance.toLocaleString("en-US");

  // A "+12" / "−25" chip floats off the pill when a loaded balance changes
  // (payouts, stakes) — not on the first load.
  const [delta, setDelta] = useState<{ prev: number | null; amount: number; gen: number }>({ prev: null, amount: 0, gen: 0 });
  if (balance !== null && balance !== delta.prev) {
    setDelta({ prev: balance, amount: delta.prev === null ? 0 : balance - delta.prev, gen: delta.prev === null ? 0 : delta.gen + 1 });
  }

  return (
    <div ref={rootRef} className="balance-menu">
      <button
        type="button"
        className="balance-display"
        aria-label={`${embers} Embers — show balances`}
        aria-expanded={open}
        aria-controls="balance-menu-popover"
        onClick={() => setOpen((value) => !value)}
      >
        <FlameIcon className="balance-ember-icon" />
        {balance === null ? <span className="tabular-nums">{embers}</span> : <RollingNumber value={embers} numeric={balance} rollIn className="tabular-nums" />}
        <svg className="balance-caret" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2.5 4 5 6.5 7.5 4" /></svg>
      </button>
      {delta.gen > 0 && delta.amount !== 0 && (
        <span key={delta.gen} className={`balance-delta ${delta.amount > 0 ? "is-up" : "is-down"}`} aria-hidden="true">
          {delta.amount > 0 ? "+" : "−"}{Math.abs(delta.amount).toLocaleString("en-US")}
        </span>
      )}
      {open && (
        <div id="balance-menu-popover" className="balance-menu-popover" role="dialog" aria-label="Balances">
          <dl>
            <div><dt><FlameIcon className="balance-ember-icon" /> Embers</dt><dd className="tabular-nums">{embers}</dd></div>
            {!betaModeEnabled() && <div><dt>Wallet (USD)</dt><dd className="tabular-nums">{walletUsd === null ? "Unavailable" : `$${walletUsd.toFixed(2)}`}</dd></div>}
          </dl>
          {!betaModeEnabled() && <Link href="/wallet" className="balance-menu-link" onClick={() => setOpen(false)}>Open wallet <span aria-hidden="true">→</span></Link>}
        </div>
      )}
    </div>
  );
}
