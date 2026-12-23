"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { parseUnits, type Address } from "viem";
import { CURATED_VAULTS, coreToken, erc20Abi, explorerAddress, lockTxs } from "@netrona/sdk";
import { browserClient, useWallet } from "@/components/wallet";
import { ConnectButton } from "@/components/connect";
import { TxList, useTxRunner, type RunTx } from "@/components/tx-runner";
import { amount, ntr, pct, short } from "@/lib/format";

type Vault = { vault: string; workflowId: number; creator: string; asset: string; targets: string[]; weights: number[]; feeBps: number; maxFeeBps: number; totalAssets: string; totalSupply: string; sharePrice: string; decimals: number };
type Candidate = { id: number; author: string; name: string; shape: { ok: boolean; reason?: string; targets?: string[]; weights?: number[] } };

const field = "block h-9 w-full min-w-0 rounded-md border border-line bg-bg px-2.5 text-[14px] text-text";
const vaultName = (a: string) => CURATED_VAULTS.vaults.find((v) => v.address.toLowerCase() === a.toLowerCase())?.name ?? short(a, 4);

async function prepare(body: Record<string, unknown>): Promise<{ ok: boolean; txs?: RunTx[]; errors?: string[]; error?: { message: string } }> {
  const r = await fetch("/api/v1/strategies", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return r.json();
}

export function StrategiesView({ maxFeeBps, bond }: { maxFeeBps: number; bond: { ntr: Address; ntrLock: Address } | null }) {
  const { account } = useWallet();
  const runner = useTxRunner();
  const [vaults, setVaults] = useState<Vault[] | null>(null);
  const [cands, setCands] = useState<Candidate[]>([]);
  const [bonds, setBonds] = useState<Record<string, string>>({});
  const [held, setHeld] = useState<Record<string, bigint>>({});
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    // the response allows stale-while-revalidate, and a reload after a transaction must not show the one before it
    fetch("/api/v1/strategies", { cache: "no-store" })
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j?.error?.message ?? "Strategy vaults could not be read.");
        if (live) {
          setVaults(j.vaults);
          setCands(j.candidates);
          setBonds(j.bonds ?? {});
          setErr(null);
        }
      })
      .catch((e) => live && setErr((e as Error).message));
    return () => {
      live = false;
    };
  }, [tick]);

  useEffect(() => {
    if (!account || !vaults?.length) return;
    const c = browserClient();
    Promise.all(vaults.map((v) => c.readContract({ address: v.vault as Address, abi: erc20Abi, functionName: "balanceOf", args: [account as Address] }).catch(() => 0n)))
      .then((b) => setHeld(Object.fromEntries(vaults.map((v, i) => [v.vault, b[i]!]))))
      .catch(() => undefined);
  }, [account, vaults, tick]);

  async function act(body: Record<string, unknown>, labels: string[]) {
    setMsg(null);
    const j = await prepare(body);
    if (!j.ok || !j.txs) {
      setMsg((j.errors ?? [j.error?.message ?? "This could not be prepared."]).join(" "));
      return;
    }
    if (await runner.run(j.txs.map((t, i) => ({ ...t, label: labels[i] ?? "Transaction" })))) setTick((t) => t + 1);
  }

  const mine = cands.filter((c) => account && c.author.toLowerCase() === account.toLowerCase());

  return (
    <div className="space-y-6">
      {err && <p className="text-[14px] text-down">{err}</p>}
      {msg && <p className="text-[14px] text-down">{msg}</p>}
      {!vaults && !err && <div className="skeleton h-40 w-full rounded-2xl" />}
      {vaults && vaults.length === 0 && <p className="rounded-2xl border border-line bg-card p-6 text-[14px] text-text-2">No strategy vaults yet. Authors of published workflows can make the first one below.</p>}
      <ul className="grid gap-4 md:grid-cols-2">
        {vaults?.map((v) => {
          const t = coreToken(v.asset);
          const dec = t?.decimals ?? 18;
          const mineShares = held[v.vault] ?? 0n;
          const key = v.vault;
          return (
            <li key={v.vault} className="rounded-2xl border border-line bg-card p-6">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-[16px] font-medium">Workflow #{v.workflowId}</p>
                <a href={explorerAddress(v.vault)} target="_blank" rel="noreferrer" className="num text-[12.5px] text-accent hover:text-accent-ink">
                  {short(v.vault, 4)}
                </a>
              </div>
              <dl className="mt-3 grid grid-cols-3 gap-2 text-[13px]">
                <div>
                  <dt className="text-text-3">In the vault</dt>
                  <dd className="num">{amount(v.totalAssets, dec, 2)} {t?.symbol}</dd>
                </div>
                <div>
                  <dt className="text-text-3">Creator fee</dt>
                  <dd className="num">
                    {pct(v.feeBps)} <span className="text-text-3">of gains, max {pct(v.maxFeeBps)}</span>
                  </dd>
                </div>
                <div>
                  <dt className="text-text-3">Share price</dt>
                  <dd className="num">{amount(v.sharePrice, dec, 6)}</dd>
                </div>
              </dl>
              <ul className="mt-3 space-y-1 text-[13px] text-text-2">
                {v.targets.map((tg, i) => (
                  <li key={tg}>
                    <span className="num text-text">{pct(v.weights[i]!)}</span> {vaultName(tg)}
                  </li>
                ))}
              </ul>
              {bond && BigInt(bonds[v.vault] ?? "0") > 0n && (
                <p className="mt-3 border-t border-line pt-3 text-[13px] text-text-2">
                  The author has <span className="num text-text">{ntr(bonds[v.vault]!)}</span> locked behind this vault, with a 7 day notice to leave.
                </p>
              )}
              {bond && account?.toLowerCase() === v.creator.toLowerCase() && (
                <form
                  className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (await runner.run(lockTxs(bond, v.vault as Address, parseUnits(inputs[`bond-${key}`]!, 18)))) {
                      setTick((t) => t + 1);
                      setTimeout(() => setTick((t) => t + 1), 16_000); // the server's bond figures are up to 15 seconds old
                    }
                  }}
                >
                  <input className={`${field} max-w-[9rem]`} inputMode="decimal" placeholder="NTR" aria-label="NTR to lock behind your vault" value={inputs[`bond-${key}`] ?? ""} onChange={(e) => setInputs((s) => ({ ...s, [`bond-${key}`]: e.target.value.replace(/[^0-9.]/g, "") }))} />
                  <button type="submit" disabled={runner.running || !(Number(inputs[`bond-${key}`]) > 0)} className="btn btn-dark btn-sm">
                    Lock as your bond
                  </button>
                  <Link href="/pass#locks" className="text-[13px] text-accent hover:text-accent-ink">
                    Your locks
                  </Link>
                </form>
              )}
              <div className="mt-5">
                {!account ? (
                  <ConnectButton />
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <input className={`${field} max-w-[9rem]`} inputMode="decimal" placeholder={`Amount ${t?.symbol ?? ""}`} value={inputs[key] ?? ""} onChange={(e) => setInputs((s) => ({ ...s, [key]: e.target.value }))} aria-label={`Amount of ${t?.symbol ?? "the asset"} to deposit`} />
                    <button type="button" disabled={runner.running || !inputs[key]} onClick={() => act({ kind: "follow", vault: v.vault, amount: inputs[key], receiver: account }, [`Approve exactly ${inputs[key]} ${t?.symbol ?? ""}`, "Deposit into the strategy"])} className="btn btn-primary btn-sm">
                      Follow
                    </button>
                    {mineShares > 0n && (
                      <button type="button" disabled={runner.running} onClick={() => act({ kind: "leave", vault: v.vault, shares: mineShares.toString(), owner: account }, ["Redeem all your shares"])} className="btn btn-secondary btn-sm">
                        Leave
                      </button>
                    )}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {mine.length > 0 && (
        <div className="rounded-2xl border border-line bg-card p-6 sm:p-7">
          <p className="eyebrow mb-4">Your published workflows</p>
          <ul className="space-y-3">
            {mine.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line bg-bg p-4 text-[13.5px]">
                <div>
                  <p className="font-medium">
                    #{c.id} · {c.name}
                  </p>
                  {!c.shape.ok && <p className="text-text-2">{c.shape.reason}</p>}
                </div>
                {c.shape.ok && (
                  <div className="flex items-center gap-2">
                    <label className="text-[12.5px] text-text-2">
                      Fee % of gains
                      <input className={`${field} mt-1 w-24`} inputMode="decimal" placeholder={`max ${maxFeeBps / 100}`} value={inputs[`fee-${c.id}`] ?? ""} onChange={(e) => setInputs((s) => ({ ...s, [`fee-${c.id}`]: e.target.value }))} />
                    </label>
                    <button type="button" disabled={runner.running} onClick={() => act({ kind: "create", workflowId: c.id, feeBps: Math.round(Number(inputs[`fee-${c.id}`] ?? "0") * 100) }, ["Create the strategy vault"])} className="btn btn-dark btn-sm self-end">
                      Make a vault
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <TxList txs={runner.txs} />
    </div>
  );
}
