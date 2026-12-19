"use client";

import { useEffect, useState } from "react";
import type { Address } from "viem";
import { CURATED_VAULTS, cancelRotatorTx, explorerTx } from "@netrona/sdk";
import { useWallet } from "@/components/wallet";
import { ConnectButton } from "@/components/connect";
import { TxList, useTxRunner, type RunTx } from "@/components/tx-runner";
import { pct, short } from "@/lib/format";

type Ranked = { vault: string; name: string; yieldBps: number | null; from?: string; to?: string };
type Rule = { id: number; current: string; minGapBps: number; maxLossBps: number; cooldown: number; expiry: number; active: boolean; moves: Array<{ from: string; to: string; gapBps: number; tx: string }> };

const field = "mt-1 block h-9 w-full rounded-md border border-line bg-bg px-2.5 text-[14px] text-text";
const vaultName = (a: string) => CURATED_VAULTS.vaults.find((v) => v.address.toLowerCase() === a.toLowerCase())?.name ?? short(a, 4);

/** Ranked yields table, shared by the live view and the Coming soon preview. */
export function YieldTable({ ranked, days }: { ranked: Ranked[]; days: number }) {
  return (
    <table className="w-full text-[14px]">
      <caption className="mb-2 text-left text-[12.5px] text-text-3">Rate per year, worked out from how the share price moved in the past {days} days</caption>
      <thead>
        <tr className="border-b border-line text-left text-[12px] text-text-3">
          <th className="py-2 font-normal">Curated vault</th>
          <th className="py-2 text-right font-normal">Yield</th>
        </tr>
      </thead>
      <tbody>
        {ranked.map((r, i) => (
          <tr key={r.vault} className="border-b border-line last:border-0">
            <td className="py-2.5">
              {i === 0 && r.yieldBps !== null && <span className="mr-2 rounded-sm bg-accent-tint px-1.5 py-0.5 text-[11px] font-medium text-accent-ink">Best</span>}
              {r.name}
            </td>
            <td className="num py-2.5 text-right">{r.yieldBps === null ? <span className="text-text-3">no reading</span> : pct(r.yieldBps)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function RotatorView({ rotator }: { rotator: Address }) {
  const { account } = useWallet();
  const runner = useTxRunner();
  const [ranked, setRanked] = useState<Ranked[] | null>(null);
  const [rules, setRules] = useState<Rule[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [form, setForm] = useState({ vault: CURATED_VAULTS.vaults[0]?.address ?? "", minGap: "1", maxLoss: "0.1", cooldownHours: "24", expiryDays: "180", maxGasGwei: "1" });
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  useEffect(() => {
    let live = true;
    fetch(`/api/v1/rotator${account ? `?owner=${account}` : ""}`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j?.error?.message ?? "Yields could not be read.");
        if (live) {
          setRanked(j.vaults);
          setRules(j.rules);
          setErr(null);
        }
      })
      .catch((e) => live && setErr((e as Error).message));
    return () => {
      live = false;
    };
  }, [account, tick]);

  async function create() {
    setBusy(true);
    setErrors([]);
    try {
      const r = await fetch("/api/v1/rotator", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ owner: account, vault: form.vault, minGapBps: Math.round(Number(form.minGap) * 100), maxLossBps: Math.round(Number(form.maxLoss) * 100), cooldownHours: Number(form.cooldownHours), expiryDays: Number(form.expiryDays), maxGasGwei: Number(form.maxGasGwei) }),
      });
      const j = await r.json();
      if (!j.ok) {
        setErrors(j.errors ?? [j.error?.message ?? "The rule could not be prepared."]);
        return;
      }
      const labels = [`Approve exactly your ${vaultName(form.vault)} shares`, "Create the rotation rule"];
      if (await runner.run((j.txs as RunTx[]).map((t, i) => ({ ...t, label: labels[i] ?? "Transaction" })))) setTick((t) => t + 1);
    } finally {
      setBusy(false);
    }
  }

  const cancel = async (id: number) => {
    if (await runner.run([{ ...cancelRotatorTx({ yieldRotator: rotator }, id), label: `Stop rule #${id}` }])) setTick((t) => t + 1);
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1.1fr_1fr]">
      <div className="space-y-6">
        <div className="rounded-2xl border border-line bg-card p-6 sm:p-7">
          <p className="eyebrow mb-4">Curated vaults now</p>
          {err && <p className="text-[14px] text-down">{err}</p>}
          {!ranked && !err && <div className="skeleton h-40 w-full rounded-md" />}
          {ranked && <YieldTable ranked={ranked} days={7} />}
        </div>
        <div className="rounded-2xl border border-line bg-card p-6 sm:p-7">
          <p className="eyebrow mb-4">Your rules</p>
          {!account && <p className="text-[14px] text-text-2">Connect a wallet to see your rules.</p>}
          {account && rules.length === 0 && <p className="text-[14px] text-text-2">No rules yet.</p>}
          <ul className="space-y-3">
            {rules.map((r) => (
              <li key={r.id} className="rounded-md border border-line bg-bg p-4 text-[13.5px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium">
                    #{r.id} · now in {vaultName(r.current)}
                  </p>
                  <span className={r.active ? "text-up" : "text-text-3"}>{r.active ? "Active" : "Ended"}</span>
                </div>
                <p className="mt-1 text-text-2">
                  Moves when another vault pays {pct(r.minGapBps)} more a year · at most {pct(r.maxLossBps)} lost per move
                </p>
                {r.moves.map((m) => (
                  <p key={m.tx} className="text-[12.5px] text-text-3">
                    {vaultName(m.from)} to {vaultName(m.to)}, gap {pct(m.gapBps)}{" "}
                    <a href={explorerTx(m.tx)} target="_blank" rel="noreferrer" className="text-accent hover:text-accent-ink">
                      tx
                    </a>
                  </p>
                ))}
                {r.active && (
                  <button type="button" onClick={() => cancel(r.id)} disabled={runner.running} className="btn btn-secondary btn-sm mt-3">
                    Stop
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="rounded-2xl border border-line bg-card p-6 sm:p-7">
        <p className="eyebrow mb-4">New rule</p>
        <label className="block text-[13px] text-text-2">
          Vault you hold now
          <select className={field} value={form.vault} onChange={set("vault")}>
            {CURATED_VAULTS.vaults.map((v) => (
              <option key={v.address} value={v.address}>
                {v.name ?? short(v.address, 4)}
              </option>
            ))}
          </select>
        </label>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <label className="text-[13px] text-text-2">
            Minimum gap, % a year
            <input className={field} inputMode="decimal" value={form.minGap} onChange={set("minGap")} />
          </label>
          <label className="text-[13px] text-text-2">
            Most lost per move, %
            <input className={field} inputMode="decimal" value={form.maxLoss} onChange={set("maxLoss")} />
          </label>
          <label className="text-[13px] text-text-2">
            Hours between moves
            <input className={field} inputMode="numeric" value={form.cooldownHours} onChange={set("cooldownHours")} />
          </label>
          <label className="text-[13px] text-text-2">
            Gas price ceiling, gwei
            <input className={field} inputMode="decimal" value={form.maxGasGwei} onChange={set("maxGasGwei")} />
          </label>
          <label className="text-[13px] text-text-2">
            Ends in days
            <input className={field} inputMode="numeric" value={form.expiryDays} onChange={set("expiryDays")} />
          </label>
        </div>
        <p className="mt-4 text-[13px] text-text-2">The rule covers the shares you hold now. Each move redeems them and deposits into the better vault, straight to your wallet.</p>
        {errors.length > 0 && (
          <ul className="mt-4 list-disc space-y-1 pl-5 text-[13px] text-down">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}
        <div className="mt-6">
          {account ? (
            <button type="button" onClick={create} disabled={busy || runner.running} className="btn btn-primary w-full sm:w-auto">
              {busy ? "Preparing…" : `Create rule (${runner.confirmationsFor(2)} in wallet)`}
            </button>
          ) : (
            <ConnectButton />
          )}
        </div>
        <TxList txs={runner.txs} />
      </div>
    </div>
  );
}
