"use client";

import { useState } from "react";
import { API_PER_MINUTE, FEATURED, NTR_UNIT, ORDER_CHECK_SEC, ORDER_SLOTS, RPC_PER_MINUTE, SAY_PER_DAY, ntrAccess } from "@netrona/sdk";

/** Balances worth stopping at, in NTR: each one changes at least one limit. */
const STOPS = [0, 200_000, 400_000, 600_000, 1_000_000, 1_400_000, 1_800_000, 2_400_000, 3_000_000, 5_000_000, 10_000_000, 19_800_000];
const n = (v: number) => v.toLocaleString("en-US");

/** Move a balance and read what it opens. The rows are the same functions the keeper and the API run, not a copy. */
export function HolderDial({ say }: { say: boolean }) {
  const [i, setI] = useState(4);
  const held = STOPS[i]!;
  const a = ntrAccess(BigInt(held) * 10n ** 18n);
  const rows: Array<[string, number, number, string]> = [
    ["Order checks an hour, each order", 3600 / a.orderCheckSec, 3600 / ORDER_CHECK_SEC.pass, `every ${a.orderCheckSec} seconds`],
    ["Open orders the keeper runs", a.orders, ORDER_SLOTS.max, `${ORDER_SLOTS.free} + units`],
    ...(say ? [["Drafts a day in Say it, build it", a.sayPerDay, SAY_PER_DAY.max, `${SAY_PER_DAY.free} + ${SAY_PER_DAY.perUnit} × units`] as [string, number, number, string]] : []),
    ["API requests a minute", a.apiPerMinute, API_PER_MINUTE.max, `${API_PER_MINUTE.free} + ${API_PER_MINUTE.perUnit} × units`],
    ["RPC relay requests a minute", a.rpcPerMinute, RPC_PER_MINUTE.max, `${RPC_PER_MINUTE.free} + ${RPC_PER_MINUTE.perUnit} × units`],
    ["Featured workflows", a.featured, FEATURED.max, `NTR ÷ ${n(Number(FEATURED.ntrPerWorkflow / 10n ** 18n))}`],
  ];
  return (
    <div className="grid gap-px overflow-hidden rounded-xl border border-line bg-line lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
      <div className="flex flex-col bg-card p-5 sm:p-7">
        <label htmlFor="held" className="text-[13px] text-text-2">
          NTR in the wallet
        </label>
        <output htmlFor="held" className="num mt-2 text-[34px] leading-none sm:text-[42px]">
          {n(held)}
        </output>
        <input id="held" type="range" min={0} max={STOPS.length - 1} step={1} value={i} aria-valuetext={`${n(held)} NTR`} onChange={(e) => setI(Number(e.target.value))} className="mt-7 block w-full accent-accent" />
        <div className="mt-1 flex justify-between font-mono text-[11.5px] text-text-3" aria-hidden>
          <span>0</span>
          <span>{n(STOPS[STOPS.length - 1]!)}</span>
        </div>
        <p className="mt-auto pt-7 font-mono text-[12.5px] leading-relaxed text-text-2">
          units = balanceOf(wallet) ÷ {n(Number(NTR_UNIT / 10n ** 18n))}
          <br />
          <span className="text-text">{n(a.units)}</span> unit{a.units === 1 ? "" : "s"} at this balance
          <br />
          Netrona Pass <span className="text-text">{a.pass ? "open" : `opens with ${n(Number(a.passMissing / 10n ** 18n))} more`}</span>
        </p>
      </div>
      <dl className="bg-card px-5 py-2 sm:px-7">
        {rows.map(([label, value, max, formula]) => (
          <div key={label} className="grid grid-cols-[1fr_auto] items-baseline gap-x-4 border-b border-line py-3.5 last:border-0">
            <dt className="text-[14px]">{label}</dt>
            <dd className="num text-[20px]">{n(value)}</dd>
            <dd className="col-span-2 mt-2 h-1.5 bg-raised" aria-hidden>
              <span className="block h-full origin-left bg-accent transition-transform duration-300" style={{ transform: `scaleX(${value / max})` }} />
            </dd>
            <dd className="col-span-2 mt-1.5 flex justify-between font-mono text-[11.5px] text-text-3">
              <span>{formula}</span>
              <span>up to {n(max)}</span>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
