"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ADDR, CHAIN_ID, SPEC_VERSION, encodeShare, type WorkflowSpec } from "@netrona/sdk";
import { erc20Abi, type Address } from "viem";
import { Check, Plus } from "lucide-react";
import { browserClient, useWallet } from "../wallet";
import { Review } from "../composer/review";
import type { ComposerData } from "../composer/model";
import { TokenIcon } from "../tokens";
import { STROKE } from "../icons";
import { amount as fmtAmount } from "@/lib/format";
import { BASKET_MAX, basketProblem, evenWeights } from "@/lib/basket";

type Token = ComposerData["tokens"][number];
type Pick = { token: Token; weight: number };

const USDG_DECIMALS = 6;

export function BasketView({ tokens }: { tokens: Token[] }) {
  const { account } = useWallet();
  const [picks, setPicks] = useState<Pick[]>([]);
  const [amount, setAmount] = useState("");
  // true once a percent was typed: adding or removing a token then leaves the others as they were set
  const [custom, setCustom] = useState(false);
  const [review, setReview] = useState<{ wf: WorkflowSpec; key: number } | null>(null);
  const [balance, setBalance] = useState<bigint | null | "failed">(null);

  useEffect(() => {
    let live = true;
    setBalance(null);
    if (!account) return;
    browserClient()
      .readContract({ address: ADDR.USDG, abi: erc20Abi, functionName: "balanceOf", args: [account as Address] })
      .then((b) => live && setBalance(b))
      .catch(() => live && setBalance("failed"));
    return () => {
      live = false;
    };
  }, [account, review]);

  const weights = picks.map((p) => p.weight);
  const problem = basketProblem(amount, weights);
  const total = weights.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
  const value = /^\d+(\.\d*)?$/.test(amount) ? Number(amount) : 0;

  const even = (list: Pick[]) => {
    const w = evenWeights(list.length);
    return list.map((p, i) => ({ ...p, weight: w[i]! }));
  };
  const toggle = (t: Token) => {
    const has = picks.some((p) => p.token.address === t.address);
    if (!has && picks.length >= BASKET_MAX) return;
    const next = has ? picks.filter((p) => p.token.address !== t.address) : [...picks, { token: t, weight: 0 }];
    if (!next.length) setCustom(false);
    setPicks(custom && next.length ? next : even(next));
  };

  const workflow = (): WorkflowSpec => ({
    spec: SPEC_VERSION,
    name: `Basket: ${picks.map((p) => p.token.symbol).join(", ")}`,
    chainId: CHAIN_ID,
    input: { token: ADDR.USDG, amount },
    branches: picks.map((p, i) => ({ shareBps: p.weight * 100, steps: [{ id: `buy${i + 1}`, action: "swap", tokenOut: p.token.address as Address, via: "best" }] })),
    settings: { slippageBps: 50, deadlineMinutes: 20, mode: "auto" },
    meta: { version: 1 },
  });

  const data: ComposerData = {
    block: 0,
    atomic: true,
    automation: false,
    v4: false,
    tokens: [{ address: ADDR.USDG, symbol: "USDG", decimals: USDG_DECIMALS, kind: "stablecoin" }, ...tokens],
    vaults: [],
    lending: [],
    pools: [],
    markets: [],
  };

  if (!tokens.length) {
    return <p className="rounded-2xl border border-line bg-card p-6 text-[14.5px] text-text-2">No stock token has a route from USDG in the current registry, so there is nothing to put in a basket.</p>;
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <section className="rounded-2xl border border-line bg-card p-5 sm:p-7" aria-labelledby="pick-h">
        <div className="mb-4 flex items-baseline justify-between gap-3">
          <h2 id="pick-h" className="eyebrow">Pick tokens</h2>
          <p className="num text-[12.5px] text-text-3" aria-live="polite">
            {picks.length} of {BASKET_MAX}
          </p>
        </div>
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {tokens.map((t) => {
            const on = picks.some((p) => p.token.address === t.address);
            return (
              <li key={t.address}>
                <button
                  type="button"
                  aria-pressed={on}
                  disabled={!on && picks.length >= BASKET_MAX}
                  onClick={() => toggle(t)}
                  className={`flex min-h-12 w-full items-center gap-2 rounded-lg border px-3 text-[14px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${on ? "border-accent bg-accent-tint text-accent-ink" : "border-line hover:bg-raised"}`}
                >
                  <TokenIcon symbol={t.symbol} address={t.address} size={20} />
                  <span className="flex-1 text-left">{t.symbol}</span>
                  {on ? <Check size={15} strokeWidth={STROKE} aria-hidden /> : <Plus size={15} strokeWidth={STROKE} className="text-text-3" aria-hidden />}
                </button>
              </li>
            );
          })}
        </ul>
        <p className="mt-4 text-[12.5px] text-text-3">A token is listed here when a swap route from USDG exists. Being listed is not advice to buy it.</p>
      </section>

      <form
        className="h-fit rounded-2xl border border-line bg-card p-5 sm:p-7"
        onSubmit={(e) => {
          e.preventDefault();
          if (!problem) setReview({ wf: workflow(), key: Date.now() });
        }}
      >
        <label htmlFor="basket-amount" className="eyebrow">
          You spend
        </label>
        <div className="mt-2 flex items-center gap-3 rounded-lg border border-line-strong bg-bg px-3 focus-within:border-accent focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent">
          <input
            id="basket-amount"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0.00"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(",", ".").replace(/[^\d.]/g, ""))}
            className="num h-14 min-w-0 flex-1 bg-transparent text-[24px] outline-none focus-visible:!outline-none"
          />
          <span className="flex items-center gap-1.5 text-[14px] font-medium">
            <TokenIcon symbol="USDG" address={ADDR.USDG} size={20} /> USDG
          </span>
        </div>
        {account && balance !== null && (
          <p className="mt-1.5 text-[12.5px] text-text-3">
            {balance === "failed" ? (
              "Your USDG balance could not be read."
            ) : (
              <>
                In your wallet: <span className="num">{fmtAmount(balance, USDG_DECIMALS)} USDG</span>
              </>
            )}
          </p>
        )}

        <div className="mt-6 flex items-center justify-between gap-3">
          <p className="eyebrow">Split</p>
          {picks.length > 1 && (
            <button
              type="button"
              className="min-h-11 text-[13px] text-accent hover:text-accent-ink"
              onClick={() => {
                setCustom(false);
                setPicks(even(picks));
              }}
            >
              Split evenly
            </button>
          )}
        </div>
        {!picks.length ? (
          <p className="mt-2 rounded-lg border border-dashed border-line-strong p-4 text-[14px] text-text-2">Pick up to {BASKET_MAX} tokens and their share of your USDG shows here.</p>
        ) : (
          <ul className="mt-2 divide-y divide-line">
            {picks.map((p, i) => (
              <li key={p.token.address} className="flex items-center gap-3 py-2.5">
                <TokenIcon symbol={p.token.symbol} address={p.token.address} size={22} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] font-medium">{p.token.symbol}</span>
                  <span className="num block text-[12.5px] text-text-3">{value ? `${((value * (p.weight || 0)) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })} USDG` : "share of your USDG"}</span>
                </span>
                <input
                  aria-label={`Percent for ${p.token.symbol}`}
                  inputMode="numeric"
                  value={p.weight || ""}
                  onChange={(e) => {
                    const w = Math.min(100, Number(e.target.value.replace(/\D/g, "")));
                    setCustom(true);
                    setPicks(picks.map((x, k) => (k === i ? { ...x, weight: w } : x)));
                  }}
                  className="num h-11 w-16 rounded-md border border-line-strong bg-bg px-2 text-right text-[15px] outline-none focus:border-accent"
                />
                <span className="text-[14px] text-text-2">%</span>
              </li>
            ))}
          </ul>
        )}
        {picks.length > 0 && (
          <p className={`num mt-1 text-right text-[12.5px] ${total === 100 ? "text-text-3" : "text-down"}`} aria-live="polite">
            Total {total}%
          </p>
        )}

        <button type="submit" disabled={!!problem} className="btn btn-primary mt-4 w-full">
          Review basket
        </button>
        <p className="mt-2 min-h-5 text-[12.5px] text-text-2">{problem ?? "Next: live quotes, a minimum received for each token, and a dry run from your wallet."}</p>

        <p className="mt-4 border-t border-line pt-4 text-[12.5px] text-text-3">
          One exact USDG approval, then one transaction per token. A wallet that can batch asks you once. Without batching, a buy that fails stops the ones after it, and the ones already confirmed stay in your wallet.
        </p>
        {!problem && (
          <Link href={`/composer?w=${encodeShare(workflow())}`} className="mt-2 inline-flex min-h-11 items-center text-[13px] text-accent hover:text-accent-ink">
            Open in the composer to add more steps
          </Link>
        )}
      </form>

      {review && <Review key={review.key} wf={review.wf} data={data} onClose={() => setReview(null)} onReplan={() => setReview({ ...review, key: Date.now() })} />}
    </div>
  );
}
