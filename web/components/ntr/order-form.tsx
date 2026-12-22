"use client";

import { useState } from "react";
import { zeroAddress } from "viem";
import { ORDER_MAX_DAYS, ORDER_MIN_USD, ORDER_MIN_USD_VAULT, emptyWorkflow, floorForBuyBelow, floorForSellAbove, tokenSymbol, type WorkflowSpec } from "@netrona/sdk";
import { newId } from "@/components/composer/model";

export type OrderKind = "buy" | "sell" | "repeat";
export type OrderToken = { address: string; symbol: string; name: string };
export type OrderVault = { address: string; name: string; asset: string };
export type OrderRequest = { workflow: WorkflowSpec; runs: number; intervalMinutes: number; expiryDays: number; floorBps: number };

const field = "mt-1 block h-10 w-full min-w-0 rounded-md border border-line bg-bg px-2.5 text-[14px] text-text outline-none transition-colors focus:border-accent";
const EVERY = { day: 1_440, week: 10_080, month: 43_200 } as const;
const clamp = (v: string, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number(v) || lo));

/**
 * Three orders, one rule each. The price is the rule's minimum output per run, set from the quote read when you press
 * the button: buying 20% lower means asking for 1 / 0.8 of what the route returns now.
 */
export function OrderForm({ kind, tokens, vaults, usdg, busy, ready, onQuote }: { kind: OrderKind; tokens: OrderToken[]; vaults: OrderVault[]; usdg: string; busy: boolean; ready: boolean; onQuote: (r: OrderRequest) => void }) {
  const money = tokens.filter((t) => t.address === zeroAddress || t.address === usdg);
  const [cash, setCash] = useState(usdg);
  const other = tokens.filter((t) => t.address !== cash);
  const [coin, setCoin] = useState("");
  const picked = other.some((t) => t.address === coin) ? coin : (other.find((t) => t.symbol === "NTR") ?? other[0])?.address ?? "";
  const [amt, setAmt] = useState(kind === "sell" ? "" : "25");
  const [pct, setPct] = useState("10");
  const [cap, setCap] = useState("25");
  const [times, setTimes] = useState("4");
  const [every, setEvery] = useState<keyof typeof EVERY>("week");
  const [days, setDays] = useState("7");
  const [vault, setVault] = useState("");
  const vaultsFor = vaults.filter((v) => v.asset.toLowerCase() === cash.toLowerCase());

  const valid = /^\d{1,30}(\.\d{1,18})?$/.test(amt) && Number(amt) > 0 && !!picked;
  const submit = () => {
    const wf = emptyWorkflow();
    const [from, to] = kind === "sell" ? [picked, cash] : [cash, picked];
    const steps: unknown[] = [{ id: newId(), action: "swap", tokenOut: to, via: "best" }];
    const into = kind === "sell" && vaultsFor.find((v) => v.address === vault);
    if (into) steps.push({ id: newId(), action: "deposit", vault: into.address });
    const workflow = { ...wf, name: `${tokenSymbol(from)} to ${tokenSymbol(to)}`, input: { token: from, amount: amt }, branches: [{ shareBps: 10_000, steps }], settings: { ...wf.settings, slippageBps: 100 } } as WorkflowSpec;
    if (kind === "repeat") {
      const runs = clamp(times, 2, 100);
      const gap = EVERY[every];
      return onQuote({ workflow, runs, intervalMinutes: gap, expiryDays: Math.min(365, Math.ceil((gap * runs) / 1_440) + 2), floorBps: Math.round(10_000 / (1 + clamp(cap, 1, 100) / 100)) });
    }
    onQuote({ workflow, runs: 1, intervalMinutes: 0, expiryDays: clamp(days, 1, ORDER_MAX_DAYS), floorBps: kind === "buy" ? floorForBuyBelow(clamp(pct, 1, 90)) : floorForSellAbove(clamp(pct, 1, 900)) });
  };

  const cashSelect = (label: string) => (
    <label className="block text-[12.5px] text-text-2">
      {label}
      <select value={cash} onChange={(e) => (setCash(e.target.value), setVault(""))} className={field}>
        {money.map((t) => (
          <option key={t.address} value={t.address}>
            {t.name}
          </option>
        ))}
      </select>
    </label>
  );
  const coinSelect = (label: string) => (
    <label className="block text-[12.5px] text-text-2">
      {label}
      <select value={picked} onChange={(e) => setCoin(e.target.value)} className={field}>
        {other.map((t) => (
          <option key={t.address} value={t.address}>
            {t.name === t.symbol ? t.name : `${t.name} (${t.symbol})`}
          </option>
        ))}
      </select>
    </label>
  );
  const num = (label: string, value: string, set: (v: string) => void, suffix?: string) => (
    <label className="block text-[12.5px] text-text-2">
      {label}
      <span className="relative block">
        <input value={value} inputMode="decimal" onChange={(e) => set(e.target.value.replace(/[^0-9.]/g, ""))} className={`${field} num ${suffix ? "pr-14" : ""}`} />
        {suffix && <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[12.5px] text-text-3">{suffix}</span>}
      </span>
    </label>
  );

  return (
    <form
      className="mt-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) submit();
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        {kind === "sell" ? (
          <>
            {coinSelect("Sell")}
            {num("Amount", amt, setAmt)}
            {cashSelect("For")}
            {num("When it returns", pct, setPct, "% more")}
          </>
        ) : (
          <>
            {cashSelect("Pay with")}
            {num(kind === "repeat" ? "Amount each time" : "Amount", amt, setAmt)}
            {coinSelect("Buy")}
            {kind === "buy" ? num("When the price is", pct, setPct, "% lower") : num("Skip above", cap, setCap, "% higher")}
          </>
        )}
        {kind === "repeat" ? (
          <>
            {num("Times", times, setTimes)}
            <label className="block text-[12.5px] text-text-2">
              Every
              <select value={every} onChange={(e) => setEvery(e.target.value as keyof typeof EVERY)} className={field}>
                <option value="day">day</option>
                <option value="week">week</option>
                <option value="month">30 days</option>
              </select>
            </label>
          </>
        ) : (
          <div className={kind === "sell" && vaultsFor.length ? "" : "col-span-2"}>{num("Open for", days, setDays, "days")}</div>
        )}
        {kind === "sell" && vaultsFor.length > 0 && (
          <label className="block text-[12.5px] text-text-2">
            Then deposit into
            <select value={vault} onChange={(e) => setVault(e.target.value)} className={field}>
              <option value="">my wallet, no vault</option>
              {vaultsFor.map((v) => (
                <option key={v.address} value={v.address}>
                  {v.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <p className="mt-3 text-[12.5px] text-text-3">
        {kind === "repeat" ? "A buy is skipped while the price sits above your line, and tried again later." : "The order fills when the route returns your price or better. Until then it spends nothing."} Each run is worth {ORDER_MIN_USD} USD or more
        {kind === "sell" && vaultsFor.length ? `, ${ORDER_MIN_USD_VAULT} USD into a vault` : ""}.
      </p>
      {ready && (
        <button type="submit" disabled={!valid || busy} className="btn btn-dark btn-sm mt-4 w-full">
          {busy ? "Quoting the route…" : "Quote the order"}
        </button>
      )}
    </form>
  );
}
