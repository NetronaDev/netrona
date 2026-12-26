"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { TokenIcon } from "./tokens";
import { Arrow } from "./brand";
import { amount as fmtAmount } from "@/lib/format";
import { Tick } from "./tick";

type Leg = { edge: { label: string; adapterId: string; tokenIn: string; tokenOut: string }; amountIn: string; amountOut: string };
type Route = { legs: Leg[]; amountOut: string; ok: boolean; error?: string };
type Resp = { block?: string; routes: Route[]; best: Route | null; reason?: string; error?: { message: string } };

const PAIRS = [
  { from: "ETH", to: "USDG", amounts: ["0.01", "0.1", "1"], dec: 6 },
  { from: "USDG", to: "ETH", amounts: ["10", "100", "1000"], dec: 18 },
  { from: "USDG", to: "TSLA", amounts: ["10", "100", "1000"], dec: 18 },
];

const ADAPTER: Record<string, string> = { "uniswap-v3": "Uniswap V3", "uniswap-v4": "Uniswap V4", "uniswap-v4-pons": "Uniswap V4", "uniswap-v4-pons-v2": "Uniswap V4", "uniswap-v4-index": "Uniswap V4", "orbio-exchange": "Orbio" };

/** Live route quotes from the chain, no wallet needed. Every number is a fresh on-chain quote. */
export function RouteProbe() {
  const [pair, setPair] = useState(0);
  const [amt, setAmt] = useState(1);
  const [data, setData] = useState<Resp | null>(null);
  const [loading, setLoading] = useState(true);
  const p = PAIRS[pair]!;
  const a = p.amounts[amt]!;

  useEffect(() => {
    let live = true;
    setLoading(true);
    fetch(`/api/v1/routes?from=${p.from}&to=${p.to}&amount=${a}`)
      .then((r) => r.json())
      .then((j: Resp) => live && setData(j))
      .catch(() => live && setData({ routes: [], best: null, error: { message: "The chain could not be read." } }))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [p.from, p.to, a]);

  const ok = data?.routes?.filter((r) => r.ok && BigInt(r.amountOut) > 0n) ?? [];
  const best = ok[0];
  return (
    <div className="rounded-xl border border-line bg-card p-4 shadow-[var(--shadow-md)] sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <p className="eyebrow">Route prices · wallet not needed</p>
        <div className="flex gap-1" role="tablist" aria-label="Pair">
          {PAIRS.map((x, i) => (
            <button key={i} role="tab" aria-selected={pair === i} onClick={() => setPair(i)} className={`min-h-8 rounded-md px-2.5 py-1 font-mono text-[12px] transition-colors duration-150 ${pair === i ? "bg-ink text-ink-text" : "text-text-2 hover:bg-raised"}`}>
              {x.from}/{x.to}
            </button>
          ))}
        </div>
      </div>
      <div className="mb-4 flex items-center gap-2">
        {p.amounts.map((x, i) => (
          <button key={x} onClick={() => setAmt(i)} aria-pressed={amt === i} className={`min-h-8 rounded-md border px-2.5 py-1 font-mono text-[12.5px] transition-colors duration-150 ${amt === i ? "border-accent bg-accent-tint text-accent-ink" : "border-line text-text-2 hover:bg-raised"}`}>
            {x} {p.from}
          </button>
        ))}
      </div>

      <div className="min-h-[148px] fade-in" key={`${pair}-${amt}-${loading ? "l" : "r"}`}>
        {loading ? (
          <div className="space-y-2.5" aria-busy="true">
            <div className="skeleton h-10" />
            <div className="skeleton h-6 w-2/3" />
            <div className="skeleton h-6 w-1/2" />
          </div>
        ) : data?.error ? (
          <p className="text-[13.5px] text-down">{data.error.message}</p>
        ) : !best ? (
          <p className="text-[13.5px] text-text-2">{data?.reason ?? "No route returned a quote right now."}</p>
        ) : (
          <>
            <div className="flex items-baseline justify-between gap-3">
              <div className="flex items-center gap-2">
                <TokenIcon symbol={p.to} size={22} />
                <Tick className="num text-[26px] font-medium tracking-tight" value={fmtAmount(best.amountOut, p.dec)} />
                <span className="text-[14px] text-text-2">{p.to}</span>
              </div>
              <span className="eyebrow">best of {data!.routes.length}</span>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[12.5px]">
              <span className="rounded border border-line px-1.5 py-0.5 font-mono">{a} {p.from}</span>
              {best.legs.map((l, i) => (
                <span key={i} className="flex items-center gap-1.5">
                  <Arrow size={12} />
                  <span className="rounded bg-ink px-1.5 py-0.5 text-ink-text">{ADAPTER[l.edge.adapterId] ?? l.edge.adapterId}</span>
                </span>
              ))}
              <Arrow size={12} />
              <span className="rounded border border-line px-1.5 py-0.5 font-mono">{p.to}</span>
            </div>
            <ul className="mt-3 space-y-1 border-t border-line pt-3">
              {ok.slice(1, 4).map((r, i) => (
                <li key={i} className="flex justify-between text-[12.5px] text-text-2">
                  <span>{r.legs.map((l) => ADAPTER[l.edge.adapterId] ?? l.edge.adapterId).join(" → ")}</span>
                  <span className="num">{fmtAmount(r.amountOut, p.dec)} {p.to}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <div className="mt-4 flex items-center justify-between border-t border-line pt-3">
        <span className="eyebrow">{data?.block ? <>Quoted at block <Tick value={Number(data.block).toLocaleString("en-US")} /></> : " "}</span>
        <Link href={`/composer?from=${p.from}&to=${p.to}&amount=${a}`} className="inline-flex min-h-11 items-center gap-1 text-[13px] font-medium text-accent hover:text-accent-ink sm:min-h-0">
          Build this <Arrow size={12} />
        </Link>
      </div>
    </div>
  );
}
