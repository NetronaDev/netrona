"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { explorerAddress, revokeTx } from "@netrona/sdk";
import type { Address } from "viem";
import { useWallet } from "../wallet";
import { TxList, useTxRunner } from "../tx-runner";
import { TokenIcon } from "../tokens";
import { amount as fmtAmount, short } from "@/lib/format";
import { ConnectFirst } from "./wallet-gate";

type Row = { token: Address; spender: Address; spenderName: string | null; symbol: string; decimals: number; allowance: string; balance: string };
type Data = { block: string; checked: number; held: Array<{ token: string; symbol: string }>; allowances: Row[] };
/** how far the slower search through the approval history of held tokens has got */
type Search = { done: number; failed: string[] };

/** Wallets write "no limit" as the largest number; anything near it is shown as such. */
const UNLIMITED = 2n ** 200n;

export function AllowancesView() {
  const { account, wrongNetwork, switchNetwork } = useWallet();
  const [data, setData] = useState<Data | null>(null);
  const [search, setSearch] = useState<Search>({ done: 0, failed: [] });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const runner = useTxRunner();
  // a new load (another wallet, or after a revoke) drops the answers still coming from the one before
  const run = useRef(0);

  const load = useCallback(async () => {
    if (!account) return;
    const id = ++run.current;
    setLoading(true);
    setError(null);
    setData(null);
    setSearch({ done: 0, failed: [] });
    const get = async (query: string) => {
      const r = await fetch(`/api/v1/allowances/${account}${query}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error?.message);
      return j;
    };
    let base: Data;
    try {
      base = await get("");
    } catch (e) {
      if (id === run.current) {
        setError((e as Error).message || "Approvals could not be read. Try again shortly.");
        setLoading(false);
      }
      return;
    }
    if (id !== run.current) return;
    setData(base);
    setLoading(false);
    for (const t of base.held) {
      try {
        const found: Row[] = (await get(`?token=${t.token}`)).allowances;
        if (id !== run.current) return;
        setData((d) => d && { ...d, allowances: [...new Map([...d.allowances, ...found].map((a) => [`${a.token}${a.spender}`, a])).values()] });
        setSearch((s) => ({ ...s, done: s.done + 1 }));
      } catch {
        if (id !== run.current) return;
        setSearch((s) => ({ done: s.done + 1, failed: [...s.failed, t.symbol] }));
      }
    }
  }, [account]);

  useEffect(() => {
    runner.reset();
    void load();
    return () => {
      run.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  const revoke = async (rows: Row[]) => {
    const ok = await runner.run(rows.map((a) => ({ label: `Revoke ${a.symbol} for ${a.spenderName ?? short(a.spender)}`, ...revokeTx(a.token, a.spender) })));
    if (ok) await load();
  };

  if (!account) return <ConnectFirst text="Connect a wallet to see which contracts may spend its tokens." />;

  return (
    <div>
      {loading ? (
        <div aria-busy="true">
          <p className="mb-3 text-[13.5px] text-text-2">Reading your approvals from the chain.</p>
          <div className="skeleton h-40 rounded-2xl" />
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-down bg-card p-5">
          <p className="text-[14px] text-down">{error}</p>
          <button onClick={() => void load()} className="btn btn-secondary btn-sm mt-3">
            Try again
          </button>
        </div>
      ) : data ? (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-[13.5px] text-text-2">
              <span className="num text-text">{data.allowances.length}</span> open approval{data.allowances.length === 1 ? "" : "s"} on <span className="num">{data.checked}</span> tokens checked, at block <span className="num">{Number(data.block).toLocaleString("en-US")}</span>.
            </p>
            {data.allowances.length > 1 && !wrongNetwork && (
              <button onClick={() => void revoke(data.allowances)} disabled={runner.running} className="btn btn-secondary btn-sm">
                Revoke all ({data.allowances.length} transactions)
              </button>
            )}
          </div>
          {search.done < data.held.length && (
            <p className="mb-3 text-[13px] text-text-2" role="status">
              Searching your approval history for other spenders: <span className="num">{data.held[search.done]!.symbol}</span>, <span className="num">{search.done + 1}</span> of <span className="num">{data.held.length}</span> tokens you hold. More rows may appear.
            </p>
          )}
          {search.failed.length > 0 && (
            <p className="mb-3 text-[13px] text-down">
              The history of {search.failed.join(", ")} could not be read, so some spenders may be missing.{" "}
              <button onClick={() => void load()} className="underline">
                Try again
              </button>
            </p>
          )}
          {wrongNetwork && (
            <button onClick={() => switchNetwork()} className="btn btn-dark mb-3">
              Switch to Robinhood Chain
            </button>
          )}
          {!data.allowances.length ? (
            search.done < data.held.length ? (
              <div className="skeleton h-24 rounded-2xl" />
            ) : (
            <p className="rounded-2xl border border-line bg-card p-6 text-[14.5px] text-text-2">No open approval was found among the spenders checked here.</p>
            )
          ) : (
            <ul className="divide-y divide-line rounded-2xl border border-line bg-card">
              {data.allowances.map((a) => (
                <li key={`${a.token}${a.spender}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4">
                  <TokenIcon symbol={a.symbol} address={a.token} size={28} />
                  <div className="min-w-0 flex-1">
                    <p className="text-[14.5px] font-medium">
                      {BigInt(a.allowance) >= UNLIMITED ? "Unlimited" : <span className="num">{fmtAmount(a.allowance, a.decimals)}</span>} {a.symbol}
                    </p>
                    <p className="text-[12.5px] text-text-3">
                      to{" "}
                      <a href={explorerAddress(a.spender)} target="_blank" rel="noreferrer" className="text-accent hover:text-accent-ink">
                        {a.spenderName ?? `unnamed contract ${short(a.spender)}`}
                      </a>
                      {" · "}you hold <span className="num">{fmtAmount(a.balance, a.decimals)}</span>
                    </p>
                  </div>
                  <button onClick={() => void revoke([a])} disabled={runner.running || !!wrongNetwork} className="btn btn-secondary btn-sm" aria-label={`Revoke ${a.symbol} for ${a.spenderName ?? short(a.spender)}`}>
                    Revoke
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : null}
      <TxList txs={runner.txs} />
      <p className="mt-4 text-[12.5px] text-text-3">
        Netrona and protocol contracts are checked on every listed token and curated vault share. Any other spender is searched for on the tokens you hold now. Unlisted tokens, NFTs and limits set inside Permit2 are not read. Revoking a spender that an open order uses stops that order.
      </p>
    </div>
  );
}
