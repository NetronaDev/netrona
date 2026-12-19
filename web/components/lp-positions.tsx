"use client";

import { useEffect, useState } from "react";
import { explorerAddress } from "@netrona/sdk";
import { useWallet } from "./wallet";
import { TxList, useTxRunner, type RunTx } from "./tx-runner";
import { amount } from "@/lib/format";
import { ProtocolIcon } from "./tokens";
import { flags } from "@/lib/config";

type Lp = {
  protocolId: "uniswap-v3" | "uniswap-v4";
  tokenId: string;
  pool: string;
  token0: string;
  token1: string;
  fee: number;
  tickLower: number;
  tickUpper: number;
  currentTick: number;
  inRange: boolean;
  liquidity: string;
  amount0: string;
  amount1: string;
  fees0: string;
  fees1: string;
};
type Tok = { address: string; symbol: string; decimals: number };

const PCTS = [25, 50, 75, 100];
/** a partial withdraw is the safe default; closing the whole position is a deliberate choice */
const DEFAULT_PCT = 50;
const SHOWN = 5;
/** ticks at the protocol limits mean the position covers every price */
const fullRange = (lo: number, hi: number) => lo <= -880_000 && hi >= 880_000;
const feeLabel = (f: number) =>
  `${(f / 10_000).toFixed(f % 100 === 0 ? 2 : 3)}%`;
/** token1 per token0 at a tick, in whole tokens */
function priceAt(tick: number, d0: number, d1: number): string {
  const p = Math.pow(1.0001, tick) * Math.pow(10, d0 - d1);
  if (!Number.isFinite(p) || p === 0) return tick < 0 ? "0" : "∞";
  if (p > 1e12 || p < 1e-12) return p.toExponential(2);
  return p.toPrecision(5).replace(/\.?0+$/, "");
}

export function LpPositions({
  address,
  tokens,
  refresh = 0,
  onCount,
  onDone,
}: {
  address: string;
  tokens: Tok[];
  refresh?: number;
  onCount?: (n: number | null) => void;
  /** after a confirmed action, so the wallet balances above read again too */
  onDone?: () => void;
}) {
  const { account } = useWallet();
  const [list, setList] = useState<Lp[] | null>(null);
  const [meta, setMeta] = useState<Tok[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [pct, setPct] = useState<Record<string, number>>({});
  const [all, setAll] = useState(false);
  const runner = useTxRunner();
  const owner = !!account && account.toLowerCase() === address.toLowerCase();

  useEffect(() => {
    let live = true;
    setErr(null);
    fetch(`/api/v1/lp/${address}`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok)
          throw new Error(
            j?.error?.message ?? "Liquidity positions could not be read.",
          );
        if (live) {
          setMeta(j.tokens ?? []);
          setList(j.positions);
          onCount?.(j.positions.length);
        }
      })
      .catch((e) => {
        if (!live) return;
        setErr((e as Error).message);
        onCount?.(0);
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address, tick, refresh]);

  const find = (a: string) =>
    [...meta, ...tokens].find(
      (t) => t.address.toLowerCase() === a.toLowerCase(),
    );
  const tok = (a: string): Tok & { known: boolean } => {
    const t = find(a);
    return t
      ? { ...t, known: true }
      : { address: a, symbol: `${a.slice(0, 6)}…`, decimals: 0, known: false };
  };
  const amt = (v: string, t: Tok & { known: boolean }) =>
    t.known ? amount(v, t.decimals) : `${v} units`;

  const act = async (p: Lp, action: "collect" | "remove") => {
    const key = `${p.protocolId}:${p.tokenId}`;
    setBusy(key);
    setActionErr(null);
    try {
      const r = await fetch("/api/v1/lp/prepare", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          user: account,
          protocolId: p.protocolId,
          tokenId: p.tokenId,
          action,
          pct: action === "collect" ? 100 : pct[key] ?? DEFAULT_PCT,
        }),
      });
      const j = await r.json();
      if (!r.ok)
        throw new Error(
          j?.error?.message ?? "The transaction could not be prepared.",
        );
      if (!j.ok)
        throw new Error(
          `Simulation did not pass: ${j.simulation.find((s: { ok: boolean }) => !s.ok)?.error ?? "unknown reason"}. Nothing was sent.`,
        );
      const ok = await runner.run(j.txs as RunTx[]);
      if (ok) {
        setTick((t) => t + 1);
        onDone?.();
      }
    } catch (e) {
      setActionErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (err)
    return (
      <section className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-card p-4 text-[14px]">
        <span>
          <span className="block font-medium">Uniswap liquidity</span>
          <span className="text-down">{err}</span>
        </span>
        <button
          onClick={() => setTick((t) => t + 1)}
          className="btn btn-secondary btn-sm"
        >
          Try again
        </button>
      </section>
    );
  if (!list)
    return (
      <div
        className="skeleton mt-4 h-32 rounded-xl"
        aria-label="Reading liquidity positions"
      />
    );
  if (!list.length)
    // A position just closed: keep its transactions in view, with their links.
    return actionErr || runner.txs.length > 0 ? (
      <section className="mt-4 rounded-xl border border-line bg-card px-4 py-3">
        <p className="font-medium">Uniswap liquidity</p>
        <p className="mt-0.5 text-[13px] text-text-2">No open position left for this address.</p>
        {actionErr && <p className="mt-2 text-[13px] text-down">{actionErr}</p>}
        <TxList txs={runner.txs} />
      </section>
    ) : null;

  return (
    <section className="mt-4 overflow-hidden rounded-xl border border-line bg-card">
      <header className="flex items-center gap-2.5 border-b border-line px-4 py-3">
        <ProtocolIcon name="Uniswap" size={26} />
        <span className="font-medium">Uniswap liquidity</span>
        <span className="num text-[12px] text-text-3">{list.length}</span>
      </header>
      <ul>
        {(all ? list : list.slice(0, SHOWN)).map((p) => {
          const t0 = tok(p.token0);
          const t1 = tok(p.token1);
          const key = `${p.protocolId}:${p.tokenId}`;
          const hasFees = BigInt(p.fees0) > 0n || BigInt(p.fees1) > 0n;
          return (
            <li
              key={key}
              className="border-b border-line px-4 py-4 text-[14px] last:border-0"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">
                  {p.protocolId === "uniswap-v4" ? "Uniswap V4" : "Uniswap V3"}{" "}
                  · {t0.symbol} / {t1.symbol} · {feeLabel(p.fee)}
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[12px] font-medium ${p.inRange ? "bg-accent-tint text-accent-ink" : "border border-line-strong text-text-3"}`}
                >
                  {p.inRange
                    ? "In range, earning fees"
                    : "Out of range, not earning"}
                </span>
              </div>
              {!fullRange(p.tickLower, p.tickUpper) && (
                <RangeBar
                  lower={p.tickLower}
                  upper={p.tickUpper}
                  current={p.currentTick}
                  inRange={p.inRange}
                />
              )}
              <div className="mt-3 grid gap-1 text-[13px] text-text-2 sm:grid-cols-3">
                <span>
                  Holds{" "}
                  <span className="num text-text">
                    {amt(p.amount0, t0)} {t0.symbol} + {amt(p.amount1, t1)}{" "}
                    {t1.symbol}
                  </span>
                </span>
                <span>
                  Fees to collect{" "}
                  <span className="num text-text">
                    {amt(p.fees0, t0)} {t0.symbol} + {amt(p.fees1, t1)}{" "}
                    {t1.symbol}
                  </span>
                </span>
                {fullRange(p.tickLower, p.tickUpper) ? (
                  <span>
                    Range <span className="text-text">Full range</span>
                  </span>
                ) : t0.known && t1.known ? (
                  <span>
                    Range{" "}
                    <span className="num text-text">
                      {priceAt(p.tickLower, t0.decimals, t1.decimals)} to{" "}
                      {priceAt(p.tickUpper, t0.decimals, t1.decimals)}
                    </span>{" "}
                    {t1.symbol} per {t0.symbol}
                  </span>
                ) : (
                  <span>
                    Range{" "}
                    <span className="num text-text">
                      ticks {p.tickLower} to {p.tickUpper}
                    </span>
                  </span>
                )}
              </div>
              <p className="mt-1 font-mono text-[11.5px] text-text-3">
                Position #{p.tokenId} ·{" "}
                {p.protocolId === "uniswap-v3" ? (
                  <a
                    className="hover:text-accent"
                    href={explorerAddress(p.pool)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    pool {p.pool.slice(0, 10)}…
                  </a>
                ) : (
                  <>pool id {p.pool.slice(0, 12)}…</>
                )}
              </p>
              {owner && (p.protocolId === "uniswap-v3" || flags.uniswapV4) && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => act(p, "collect")}
                    disabled={!hasFees || !!busy || runner.running}
                    className="btn btn-secondary btn-sm"
                  >
                    Collect fees
                  </button>
                  <select
                    value={pct[key] ?? DEFAULT_PCT}
                    onChange={(e) =>
                      setPct({ ...pct, [key]: Number(e.target.value) })
                    }
                    aria-label="Share of the position to remove"
                    className="h-9 rounded-lg border border-line bg-bg px-2 text-[13px]"
                  >
                    {PCTS.map((x) => (
                      <option key={x} value={x}>
                        {x === 100 ? "All (close)" : `${x}%`}
                      </option>
                    ))}
                  </select>
                  <button
                    onClick={() => act(p, "remove")}
                    disabled={!!busy || runner.running}
                    className="btn btn-dark btn-sm"
                  >
                    {busy === key
                      ? "Preparing…"
                      : (pct[key] ?? DEFAULT_PCT) === 100
                        ? "Close and withdraw"
                        : "Withdraw"}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {list.length > SHOWN && (
        <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-3">
          <span className="text-[13px] text-text-3">
            {all
              ? `All ${list.length} positions`
              : `Showing ${SHOWN} of ${list.length}`}
          </span>
          <button
            onClick={() => setAll((a) => !a)}
            className="btn btn-secondary btn-sm"
          >
            {all ? "Show fewer" : `Show all ${list.length}`}
          </button>
        </div>
      )}
      {(actionErr || runner.txs.length > 0) && (
        <div className="border-t border-line px-4 py-3">
          {actionErr && <p className="text-[13px] text-down">{actionErr}</p>}
          <TxList txs={runner.txs} />
        </div>
      )}
    </section>
  );
}

/**
 * Where the current price sits against the position's range, drawn from ticks read on chain.
 * The track spans the range plus a margin on each side, so an out-of-range price still shows on which side it is.
 */
function RangeBar({
  lower,
  upper,
  current,
  inRange,
}: {
  lower: number;
  upper: number;
  current: number;
  inRange: boolean;
}) {
  const span = Math.max(1, upper - lower);
  const lo = lower - span * 0.5;
  const hi = upper + span * 0.5;
  const at = (t: number) =>
    Math.min(100, Math.max(0, ((t - lo) / (hi - lo)) * 100));
  return (
    <div className="mt-3" aria-hidden>
      <div className="relative h-2 rounded-full bg-raised">
        <div
          className={`absolute inset-y-0 rounded-full ${inRange ? "bg-up/60" : "bg-line-strong"}`}
          style={{ left: `${at(lower)}%`, width: `${at(upper) - at(lower)}%` }}
        />
        <div
          className={`absolute -top-1 h-4 w-0.5 rounded-full ${inRange ? "bg-text" : "bg-down"}`}
          style={{ left: `calc(${at(current)}% - 1px)` }}
        />
      </div>
      {!inRange && (
        <div className="mt-1 flex justify-between font-mono text-[11px] text-text-3">
          <span>{current < lower ? "Price below range" : ""}</span>
          <span>{current >= upper ? "Price above range" : ""}</span>
        </div>
      )}
    </div>
  );
}
