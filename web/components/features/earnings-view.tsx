"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useWallet } from "../wallet";
import { TokenIcon } from "../tokens";
import { amount as fmtAmount } from "@/lib/format";
import { ConnectFirst } from "./wallet-gate";

type Row = { kind: "vault" | "lending"; id: string; name: string; asset: string; symbol: string; decimals: number; deposited: string; withdrawn: string; value: string; earned: string | null };
type Data = { block: string; earnings: Row[]; unlisted: number };

const signed = (raw: bigint, decimals: number) => `${raw > 0n ? "+" : raw < 0n ? "-" : ""}${fmtAmount(raw < 0n ? -raw : raw, decimals)}`;
const tone = (raw: bigint) => (raw > 0n ? "text-up" : raw < 0n ? "text-down" : "text-text");

export function EarningsView() {
  const { account } = useWallet();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!account) return;
    setData(null);
    setError(null);
    try {
      const r = await fetch(`/api/v1/earnings/${account}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error?.message);
      setData(j);
    } catch (e) {
      setError((e as Error).message || "Your history could not be read. Try again shortly.");
    }
  }, [account]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!account) return <ConnectFirst text="Connect a wallet to see what its vault and lending positions have earned." />;
  if (error)
    return (
      <div className="rounded-2xl border border-down bg-card p-5">
        <p className="text-[14px] text-down">{error}</p>
        <button onClick={() => void load()} className="btn btn-secondary btn-sm mt-3">
          Try again
        </button>
      </div>
    );
  if (!data)
    return (
      <div aria-busy="true">
        <p className="mb-3 text-[13.5px] text-text-2">Reading your deposits and withdrawals from the chain. This can take up to half a minute.</p>
        <div className="skeleton h-40 rounded-2xl" />
      </div>
    );
  if (!data.earnings.length)
    return (
      <p className="rounded-2xl border border-line bg-card p-6 text-[14.5px] text-text-2">
        This wallet holds no position in an indexed vault or Morpho lending market.{" "}
        <Link href="/composer" className="text-accent hover:text-accent-ink">
          Build a plan that deposits
        </Link>
        .
      </p>
    );

  // one total per asset: different assets are never added together
  const totals = new Map<string, { symbol: string; decimals: number; asset: string; sum: bigint; skipped: number }>();
  for (const e of data.earnings) {
    const t = totals.get(e.asset) ?? { symbol: e.symbol, decimals: e.decimals, asset: e.asset, sum: 0n, skipped: 0 };
    if (e.earned === null) t.skipped++;
    else t.sum += BigInt(e.earned);
    totals.set(e.asset, t);
  }

  return (
    <div>
      <ul className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[...totals.values()].map((t) => (
          <li key={t.asset} className="rounded-2xl border border-line bg-card p-5">
            <p className="flex items-center gap-2 text-[12.5px] text-text-3">
              <TokenIcon symbol={t.symbol} address={t.asset} size={18} /> Earned in {t.symbol}
            </p>
            <p className={`num mt-1 text-[24px] font-medium ${tone(t.sum)}`}>{signed(t.sum, t.decimals)}</p>
            {t.skipped > 0 && (
              <p className="mt-1 text-[12px] text-text-3">
                Without {t.skipped} position{t.skipped === 1 ? "" : "s"} marked not computed.
              </p>
            )}
          </li>
        ))}
      </ul>
      <ul className="divide-y divide-line rounded-2xl border border-line bg-card">
        {data.earnings.map((e) => (
          <li key={`${e.kind}${e.id}`} className="p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <p className="text-[14.5px] font-medium">
                {e.name} <span className="text-[12px] font-normal text-text-3">{e.kind === "vault" ? "vault" : "Morpho lending"}</span>
              </p>
              <p className={`num text-[16px] font-medium ${e.earned === null ? "text-text-3" : tone(BigInt(e.earned))}`}>{e.earned === null ? "Not computed" : `${signed(BigInt(e.earned), e.decimals)} ${e.symbol}`}</p>
            </div>
            {e.earned === null ? (
              <p className="mt-1 text-[12.5px] text-text-3">
                Its history does not show what these shares cost, for example after a plain transfer. Worth <span className="num">{fmtAmount(e.value, e.decimals)}</span> {e.symbol} now.
              </p>
            ) : (
              <p className="mt-1 text-[12.5px] text-text-3">
                Put in <span className="num">{fmtAmount(e.deposited, e.decimals)}</span> · taken out <span className="num">{fmtAmount(e.withdrawn, e.decimals)}</span> · worth now <span className="num">{fmtAmount(e.value, e.decimals)}</span> {e.symbol}
              </p>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-4 text-[12.5px] text-text-3">
        Read up to block <span className="num">{Number(data.block).toLocaleString("en-US")}</span>. Earned is what a position is worth plus what you took out, minus what you put in. Lending interest counts up to the market&apos;s last update. It covers positions you hold now; closed ones are not shown. Network fees, swap costs and Netrona fees are not part of it.
        {data.unlisted > 0 && ` ${data.unlisted} position${data.unlisted === 1 ? " is" : "s are"} in a token that is not listed, and left out.`}
      </p>
    </div>
  );
}
