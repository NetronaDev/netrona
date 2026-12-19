"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { explorerAddress, explorerTx } from "@netrona/sdk";
import { ExternalLink } from "lucide-react";
import { STROKE } from "./icons";
import { TokenIcon } from "./tokens";
import { amount } from "@/lib/format";

type Side = { address: string; symbol: string; decimals: number | null; amount: string };
type Run = { tx: string; block: string; time: number | null; steps: number; in: Side; out: Side; fee: string };
type Resp = { available: boolean; runs: Run[]; error?: { message: string } };

const fmt = (s: Side) => (s.decimals === null ? `${s.amount} units` : `${amount(s.amount, s.decimals, 6)} ${s.symbol}`);

function when(t: number | null, block: string) {
  if (!t) return `Block ${Number(block).toLocaleString("en-US")}`;
  const d = new Date(t * 1000);
  return d.toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/**
 * Plans this address ran through the Netrona router, newest first, read from the router's own logs on chain.
 * Plans sent step by step go straight to each protocol and are found on the explorer instead.
 */
export function RunHistory({ address, refresh = 0 }: { address: string; refresh?: number }) {
  const [data, setData] = useState<Resp | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    let live = true;
    setFailed(null);
    fetch(`/api/v1/history/${address}`)
      .then(async (r) => {
        const j = (await r.json()) as Resp;
        if (!live) return;
        if (!r.ok) setFailed(j.error?.message ?? "History could not be read. Try again.");
        else setData(j);
      })
      .catch(() => live && setFailed("History could not be read. Try again."));
    return () => {
      live = false;
    };
  }, [address, refresh, tries]);

  if (data && !data.available) return null;

  return (
    <section className="mt-8" aria-labelledby="runs-h">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="runs-h" className="text-[17px] font-medium">
            Plans run
          </h2>
          <p className="text-[13px] text-text-3">Plans sent as one transaction through the Netrona router, newest first.</p>
        </div>
        <a href={explorerAddress(address)} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1.5 text-[13px] text-accent hover:text-accent-ink sm:min-h-0">
          Every transaction on the explorer <ExternalLink size={13} strokeWidth={STROKE} aria-hidden />
        </a>
      </div>

      {failed && !data ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-card p-5 text-[14px]">
          <span className="text-text-2">{failed}</span>
          <button onClick={() => setTries((n) => n + 1)} className="btn btn-secondary btn-sm">
            Try again
          </button>
        </div>
      ) : !data ? (
        <div className="overflow-hidden rounded-xl border border-line bg-card" aria-busy="true" aria-label="Reading plan history">
          {[0, 1].map((i) => (
            <div key={i} className="flex items-center justify-between gap-4 border-b border-line px-4 py-3.5 last:border-0">
              <div className="skeleton h-4 w-2/5 rounded" />
              <div className="skeleton h-4 w-24 rounded" />
            </div>
          ))}
        </div>
      ) : data.runs.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line-strong bg-card p-5 text-[14px] text-text-2">
          No plans run through the router from this address yet.{" "}
          <Link href="/composer" className="text-accent hover:text-accent-ink">
            Build a plan
          </Link>
        </div>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-card">
          {data.runs.map((r) => (
            <li key={`${r.tx}-${r.block}`}>
              <a href={explorerTx(r.tx)} target="_blank" rel="noreferrer" className="group flex flex-col gap-2 px-4 py-3.5 transition-colors hover:bg-bg sm:flex-row sm:items-center sm:justify-between">
                <span className="flex min-w-0 items-center gap-3">
                  <span className="flex shrink-0 -space-x-1.5" aria-hidden>
                    <TokenIcon symbol={r.in.symbol} address={r.in.address} size={22} />
                    <TokenIcon symbol={r.out.symbol} address={r.out.address} size={22} />
                  </span>
                  <span className="min-w-0">
                    <span className="num block truncate text-[14px]">
                      {fmt(r.in)} <span className="text-text-3">into</span> {fmt(r.out)}
                    </span>
                    <span className="block text-[12.5px] text-text-3">
                      {r.steps} step{r.steps === 1 ? "" : "s"}
                      {BigInt(r.fee) > 0n && r.in.decimals !== null ? ` · Netrona fee ${amount(r.fee, r.in.decimals, 8)} ${r.in.symbol}` : ""}
                    </span>
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2 text-[12.5px] text-text-3 sm:justify-end">
                  <span className="num">{when(r.time, r.block)}</span>
                  <ExternalLink size={13} strokeWidth={STROKE} className="group-hover:text-accent-ink" aria-label="View transaction" />
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
