"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ADDR, LADDER_MAX_RUNGS, ORDER_MAX_DAYS, erc20Abi, ladderProblem } from "@netrona/sdk";
import type { Address, Hex } from "viem";
import { X } from "lucide-react";
import { browserClient, useWallet } from "../wallet";
import { TxList, useTxRunner } from "../tx-runner";
import { TokenIcon } from "../tokens";
import { STROKE } from "../icons";
import { amount as fmtAmount } from "@/lib/format";
import { evenWeights } from "@/lib/basket";
import { ConnectFirst } from "./wallet-gate";

type Token = { address: string; symbol: string; decimals: number };
type Prepared = {
  ok: boolean;
  rungs?: Array<{ amount: string; gainPct: number; quotedNow: string; minOut: string }>;
  expiry?: number;
  txs?: Array<{ label: string; to: Address; data: Hex; value: string }>;
  issues?: Array<{ message: string }>;
  error?: { message: string };
};
type Slots = { count: number; open: number };
type Field = { percent: string; gainPct: string };

const even = (gains: string[]): Field[] => evenWeights(gains.length).map((p, i) => ({ percent: String(p), gainPct: gains[i]! }));
const USDG_DECIMALS = 6;

export function LadderView({ tokens }: { tokens: Token[] }) {
  const { account, wrongNetwork, switchNetwork } = useWallet();
  const [address, setAddress] = useState(tokens[0]?.address ?? "");
  const [amount, setAmount] = useState("");
  const [rungs, setRungs] = useState<Field[]>(even(["5", "10", "20"]));
  const [days, setDays] = useState("30");
  const [balance, setBalance] = useState<bigint | null | "failed">(null);
  const [slots, setSlots] = useState<Slots | null>(null);
  const [prep, setPrep] = useState<Prepared | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [done, setDone] = useState(false);
  const runner = useTxRunner();
  const token = tokens.find((t) => t.address === address);

  // any change to the form makes the quoted orders out of date
  const changed = () => {
    setPrep(null);
    setDone(false);
    runner.reset();
  };

  useEffect(() => {
    let live = true;
    setBalance(null);
    if (!account || !address) return;
    browserClient()
      .readContract({ address: address as Address, abi: erc20Abi, functionName: "balanceOf", args: [account as Address] })
      .then((b) => live && setBalance(b))
      .catch(() => live && setBalance("failed"));
    return () => {
      live = false;
    };
  }, [account, address, done]);

  const readSlots = useCallback(async () => {
    setSlots(null);
    if (!account) return;
    try {
      const j = await (await fetch(`/api/v1/automation/rules?owner=${account}`)).json();
      const now = Date.now() / 1000;
      const open = (j.rules as Array<{ active: boolean; runs: number; maxRuns: number; expiry: number }>).filter((r) => r.active && r.runs < r.maxRuns && now <= r.expiry).length;
      if (j.slots) setSlots({ count: j.slots.count, open });
    } catch {
      /* without it the general rule below the form still holds */
    }
  }, [account]);
  useEffect(() => {
    void readSlots();
  }, [readSlots, done]);

  const parsed = rungs.map((r) => ({ percent: Number(r.percent), gainPct: Number(r.gainPct) }));
  const problem =
    !/^\d+(\.\d+)?$/.test(amount) || Number(amount) <= 0
      ? `Enter how much ${token?.symbol ?? ""} to sell.`
      : ladderProblem(parsed) ?? (!(Number(days) >= 1 && Number(days) <= ORDER_MAX_DAYS) ? `Keep the orders open for 1 to ${ORDER_MAX_DAYS} days.` : null);

  const prepare = async () => {
    setPreparing(true);
    changed();
    try {
      const r = await fetch("/api/v1/ladder/prepare", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ user: account, token: address, amount, rungs: parsed, days: Number(days) }) });
      setPrep(await r.json());
    } catch {
      setPrep({ ok: false, error: { message: "The orders could not be prepared. Try again shortly." } });
    } finally {
      setPreparing(false);
    }
  };

  const place = async () => {
    if (prep?.txs && (await runner.run(prep.txs))) setDone(true);
  };

  if (!account) return <ConnectFirst text="Connect the wallet that holds the token you want to sell in steps." />;
  if (!token) return <p className="rounded-2xl border border-line bg-card p-6 text-[14.5px] text-text-2">No listed token can be sold for USDG right now.</p>;

  const update = (i: number, key: keyof Field, value: string) => {
    changed();
    setRungs(rungs.map((r, k) => (k === i ? { ...r, [key]: value.replace(",", ".").replace(key === "percent" ? /\D/g : /[^\d.]/g, "") } : r)));
  };
  const resize = (list: Field[]) => {
    changed();
    setRungs(even(list.map((r) => r.gainPct)));
  };
  const field = "num h-11 rounded-md border border-line-strong bg-bg px-2 text-[15px] outline-none focus:border-accent";

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <form
        className="h-fit rounded-2xl border border-line bg-card p-5 sm:p-7"
        onSubmit={(e) => {
          e.preventDefault();
          if (!problem) void prepare();
        }}
      >
        <div className="grid grid-cols-[1fr_1.4fr] gap-3">
          <label className="block">
            <span className="eyebrow">Sell</span>
            <select
              value={address}
              onChange={(e) => {
                changed();
                setAddress(e.target.value);
              }}
              className={`${field} mt-2 w-full`}
            >
              {tokens.map((t) => (
                <option key={t.address} value={t.address}>
                  {t.symbol}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="eyebrow">Amount</span>
            <input
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00"
              value={amount}
              onChange={(e) => {
                changed();
                setAmount(e.target.value.replace(",", ".").replace(/[^\d.]/g, ""));
              }}
              className={`${field} mt-2 w-full`}
            />
          </label>
        </div>
        {balance !== null && (
          <p className="mt-1.5 text-[12.5px] text-text-3">
            {balance === "failed" ? (
              `Your ${token.symbol} balance could not be read.`
            ) : (
              <>
                In your wallet: <span className="num">{fmtAmount(balance, token.decimals)}</span> {token.symbol}
              </>
            )}
          </p>
        )}

        <p className="eyebrow mt-6">Rungs</p>
        <ul className="mt-2 space-y-2">
          {rungs.map((r, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2 text-[14px] text-text-2">
              <span>Sell</span>
              <input aria-label={`Rung ${i + 1} percent of the amount`} inputMode="numeric" value={r.percent} onChange={(e) => update(i, "percent", e.target.value)} className={`${field} w-16 text-right`} />
              <span>% at +</span>
              <input aria-label={`Rung ${i + 1} price above today, percent`} inputMode="decimal" value={r.gainPct} onChange={(e) => update(i, "gainPct", e.target.value)} className={`${field} w-16 text-right`} />
              <span>%</span>
              {rungs.length > 2 && (
                <button type="button" aria-label={`Remove rung ${i + 1}`} onClick={() => resize(rungs.filter((_, k) => k !== i))} className="ml-auto grid h-11 w-11 place-items-center rounded-md hover:bg-raised">
                  <X size={16} strokeWidth={STROKE} aria-hidden />
                </button>
              )}
            </li>
          ))}
        </ul>
        {rungs.length < LADDER_MAX_RUNGS && (
          <button type="button" onClick={() => resize([...rungs, { percent: "", gainPct: String((Number(rungs.at(-1)!.gainPct) || 0) + 10) }])} className="mt-1 min-h-11 text-[13px] text-accent hover:text-accent-ink">
            Add a rung
          </button>
        )}

        <label className="mt-4 flex items-center gap-2 text-[14px] text-text-2">
          Keep open for
          <input
            inputMode="numeric"
            value={days}
            onChange={(e) => {
              changed();
              setDays(e.target.value.replace(/\D/g, ""));
            }}
            className={`${field} w-16 text-right`}
          />
          days
        </label>

        <button type="submit" disabled={!!problem || preparing} className="btn btn-primary mt-5 w-full">
          {preparing ? "Reading prices" : "Quote the ladder"}
        </button>
        <p className="mt-2 min-h-5 text-[12.5px] text-text-2">{problem ?? "Targets are measured from the quote read when you press the button."}</p>
        <p className="mt-4 border-t border-line pt-4 text-[12.5px] text-text-3">
          Each rung is one price order on NetronaAutomation that pays you USDG.{" "}
          {slots ? (
            <>
              Netrona&apos;s keeper watches <span className="num">{slots.count}</span> of your open orders at a time, oldest first, and you have <span className="num">{slots.open}</span> open.
            </>
          ) : (
            "Netrona's keeper watches a limited number of your open orders, oldest first."
          )}{" "}
          Rungs are created nearest target first; the ones waiting are watched as earlier ones close. Holding NTR raises the number.
        </p>
      </form>

      <section className="h-fit rounded-2xl border border-line bg-card p-5 sm:p-7" aria-live="polite">
        <p className="eyebrow mb-3">Your orders</p>
        {preparing ? (
          <div className="skeleton h-40 rounded-xl" />
        ) : !prep ? (
          <p className="text-[14px] text-text-2">Quote the ladder to see what each rung sells, what it pays at least, and what you sign.</p>
        ) : !prep.ok || !prep.rungs ? (
          <ul className="space-y-1 text-[14px] text-down">
            {prep.error && <li>{prep.error.message}</li>}
            {prep.issues?.map((i, k) => <li key={k}>{i.message}</li>)}
          </ul>
        ) : (
          <>
            <ol className="divide-y divide-line">
              {prep.rungs.map((r, i) => (
                <li key={i} className="flex items-center gap-3 py-3">
                  <TokenIcon symbol={token.symbol} address={token.address} size={22} />
                  <div className="min-w-0 flex-1">
                    <p className="text-[14px]">
                      Sell <span className="num font-medium">{fmtAmount(r.amount, token.decimals)}</span> {token.symbol} for at least <span className="num font-medium">{fmtAmount(r.minOut, USDG_DECIMALS)}</span> USDG
                    </p>
                    <p className="text-[12.5px] text-text-3">
                      +{r.gainPct}% · pays <span className="num">{fmtAmount(r.quotedNow, USDG_DECIMALS)}</span> USDG if sold now
                    </p>
                  </div>
                </li>
              ))}
            </ol>
            <p className="mt-3 text-[12.5px] text-text-3">
              Open until {new Date(prep.expiry! * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric" })}. You sign {prep.txs!.length} transactions; a wallet that can batch asks you once. The approval is exactly what your open orders on {token.symbol} need.
            </p>
            {done ? (
              <p className="mt-4 text-[14px] font-medium text-up">
                Orders placed.{" "}
                <Link href="/automation" className="text-accent hover:text-accent-ink">
                  See or cancel them in Automation
                </Link>
              </p>
            ) : wrongNetwork ? (
              <button onClick={() => switchNetwork()} className="btn btn-dark mt-4 w-full">
                Switch to Robinhood Chain
              </button>
            ) : (
              <button onClick={() => void place()} disabled={runner.running} className="btn btn-primary mt-4 w-full">
                Place {prep.rungs.length} orders
              </button>
            )}
            <TxList txs={runner.txs} />
            {!done && runner.txs.some((t) => t.status === "failed") && (
              <p className="mt-2 text-[12.5px] text-text-2">
                Orders already confirmed stay open. Check them in{" "}
                <Link href="/automation" className="text-accent hover:text-accent-ink">
                  Automation
                </Link>{" "}
                before quoting again.
              </p>
            )}
          </>
        )}
      </section>
    </div>
  );
}
