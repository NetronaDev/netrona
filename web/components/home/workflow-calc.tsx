"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Arrow } from "@/components/brand";
import { amount as fmtAmount } from "@/lib/format";
import { Tick } from "@/components/tick";

type Leg = { edge: { label: string }; amountIn: string; amountOut: string };
type Route = { legs: Leg[]; amountOut: string; ok: boolean };
type Resp = { block?: string; routes?: Route[]; error?: { message: string } };

const OUT = [
  { symbol: "TSLA", dec: 18 },
  { symbol: "NVDA", dec: 18 },
  { symbol: "ETH", dec: 18 },
];
const SLIPPAGE = [10, 50, 100];

/**
 * One workflow, computed: USDG in, a stock token out. The quote is read on chain through /api/v1/routes;
 * the rest is the arithmetic the composer applies before you sign.
 *   minimum received = quoted out × (1 − slippage)
 *   approval         = exactly the amount in
 *   price            = amount in ÷ quoted out
 */
export function WorkflowCalc() {
  const [amt, setAmt] = useState("100");
  const [out, setOut] = useState(0);
  const [bps, setBps] = useState(50);
  const [data, setData] = useState<Resp | null>(null);
  const [loading, setLoading] = useState(true);
  const o = OUT[out]!;
  const n = Number(amt);
  const valid = Number.isFinite(n) && n > 0 && n <= 1_000_000;

  useEffect(() => {
    if (!valid) return;
    let live = true;
    setLoading(true);
    const t = setTimeout(() => {
      fetch(`/api/v1/routes?from=USDG&to=${o.symbol}&amount=${encodeURIComponent(amt)}`)
        .then(async (r) => {
          const j = (await r.json()) as Resp;
          if (!r.ok) throw new Error(j.error?.message ?? "The chain could not be read.");
          return j;
        })
        .then((j) => live && setData(j))
        .catch((e) => live && setData({ error: { message: (e as Error).message } }))
        .finally(() => live && setLoading(false));
    }, 350);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [amt, o.symbol, valid]);

  const best = data?.routes?.find((r) => r.ok && BigInt(r.amountOut) > 0n);
  const quoted = best ? BigInt(best.amountOut) : null;
  const min = quoted !== null ? (quoted * BigInt(10_000 - bps)) / 10_000n : null;
  const human = (v: bigint) => Number(v) / 10 ** o.dec;
  const price = quoted !== null && quoted > 0n ? n / human(quoted) : null;

  return (
    <div className="grid gap-px overflow-hidden rounded-xl border border-line bg-line lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <div className="bg-card p-5 sm:p-6">
        <label className="block text-[12.5px] text-text-3" htmlFor="calc-amt">
          You put in (USDG)
        </label>
        <input
          id="calc-amt"
          value={amt}
          inputMode="decimal"
          onChange={(e) => setAmt(e.target.value.replace(/[^0-9.]/g, ""))}
          className="num mt-1 h-12 w-full rounded-md border border-line bg-bg px-3 text-[22px] outline-none transition-colors focus:border-accent"
        />
        {!valid && <p className="mt-1 text-[12.5px] text-down">Enter an amount above 0 and up to 1,000,000.</p>}
        <p className="mt-5 text-[12.5px] text-text-3">You get</p>
        <div className="mt-1 flex gap-1" role="group" aria-label="Token out">
          {OUT.map((x, i) => (
            <button key={x.symbol} onClick={() => setOut(i)} aria-pressed={out === i} className={`min-h-9 flex-1 rounded-md border px-2 font-mono text-[13px] transition-colors ${out === i ? "border-accent bg-accent-tint text-accent-ink" : "border-line text-text-2 hover:bg-raised"}`}>
              {x.symbol}
            </button>
          ))}
        </div>
        <p className="mt-5 text-[12.5px] text-text-3">Slippage you accept</p>
        <div className="mt-1 flex gap-1" role="group" aria-label="Slippage">
          {SLIPPAGE.map((b) => (
            <button key={b} onClick={() => setBps(b)} aria-pressed={bps === b} className={`min-h-9 flex-1 rounded-md border px-2 font-mono text-[13px] transition-colors ${bps === b ? "border-accent bg-accent-tint text-accent-ink" : "border-line text-text-2 hover:bg-raised"}`}>
              {b / 100}%
            </button>
          ))}
        </div>
      </div>
      <div className="bg-card p-5 sm:p-6" aria-live="polite">
        {data?.error && !loading ? (
          <p className="text-[14px] text-down">{data.error.message}</p>
        ) : (
          <dl className={`space-y-3 transition-opacity ${loading ? "opacity-50" : ""}`}>
            <Row k="Quoted on chain" v={quoted !== null ? `${fmtAmount(quoted, o.dec)} ${o.symbol}` : loading ? "Reading" : "No route"} hint={best ? best.legs.map((l) => l.edge.label).join(" then ") : undefined} />
            <Row k={`Your floor = quote minus ${bps / 100}%`} v={min !== null ? `${fmtAmount(min, o.dec)} ${o.symbol}` : "-"} hint="Below this the transaction cancels itself, so you never receive less." />
            <Row k="Approval" v={valid ? `exactly ${n.toLocaleString("en-US")} USDG` : "-"} hint="Only this amount, used up inside the same plan." />
            <Row k="Price" v={price !== null ? `${price.toLocaleString("en-US", { maximumFractionDigits: 2 })} USDG per ${o.symbol}` : "-"} />
          </dl>
        )}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <span className="num text-[12px] text-text-3">{data?.block ? <>Quoted at block <Tick value={Number(data.block).toLocaleString("en-US")} /></> : " "}</span>
          <Link href="/composer" className="btn btn-primary btn-sm">
            Turn this into a plan <Arrow />
          </Link>
        </div>
      </div>
    </div>
  );
}

function Row({ k, v, hint }: { k: string; v: string; hint?: string }) {
  return (
    <div className="grid gap-0.5 border-b border-line pb-3 last:border-0">
      <dt className="text-[12.5px] text-text-3">{k}</dt>
      <dd className="num text-[18px]">
        <Tick value={v} />
      </dd>
      {hint && <dd className="text-[12px] text-text-3">{hint}</dd>}
    </div>
  );
}
