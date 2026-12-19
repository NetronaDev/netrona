"use client";

import { useCallback, useEffect, useState } from "react";
import type { Address } from "viem";
import { cancelGuardTx, explorerTx } from "@netrona/sdk";
import { useWallet } from "@/components/wallet";
import { ConnectButton } from "@/components/connect";
import { TxList, useTxRunner, type RunTx } from "@/components/tx-runner";
import { amount, pct } from "@/lib/format";

type Tok = { address: string; symbol: string; decimals: number };
type Market = { id: string; name: string; lltvBps: number; loanToken: Tok; collateralToken: Tok };
type Guard = { id: number; marketId: string; marketName: string; action: "add-collateral" | "repay"; triggerLtvBps: number; targetLtvBps: number; expiry: number; active: boolean; maxPerRun: string; budget: string; spent: string; ltvNowBps: number | null; nextRunAmount: string; runs: Array<{ ltvBeforeBps: number; ltvAfterBps: number; amount: string; tx: string }> };

const field = "mt-1 block h-9 w-full rounded-md border border-line bg-bg px-2.5 text-[14px] text-text";

export function GuardView({ guard }: { guard: Address }) {
  const { account } = useWallet();
  const runner = useTxRunner();
  const [markets, setMarkets] = useState<Market[]>([]);
  const [guards, setGuards] = useState<Guard[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [form, setForm] = useState({ marketId: "", action: "add-collateral", trigger: "", target: "", maxPerRun: "", budget: "", cooldownMinutes: "30", expiryDays: "90" });
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  useEffect(() => {
    let live = true;
    setErr(null);
    fetch(`/api/v1/guard${account ? `?owner=${account}` : ""}`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j?.error?.message ?? "Guards could not be read.");
        if (!live) return;
        setMarkets(j.markets);
        setGuards(account ? j.guards : null);
        setForm((f) => (f.marketId || !j.markets[0] ? f : { ...f, marketId: j.markets[0].id }));
      })
      .catch((e) => live && setErr((e as Error).message));
    return () => {
      live = false;
    };
  }, [account, tick]);

  const market = markets.find((m) => m.id === form.marketId);
  const spend = market ? (form.action === "repay" ? market.loanToken : market.collateralToken) : undefined;

  const create = useCallback(async () => {
    setBusy(true);
    setErrors([]);
    try {
      const r = await fetch("/api/v1/guard", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ marketId: form.marketId, action: form.action, triggerLtvBps: Math.round(Number(form.trigger) * 100), targetLtvBps: Math.round(Number(form.target) * 100), maxPerRun: form.maxPerRun, budget: form.budget, cooldownMinutes: Number(form.cooldownMinutes), expiryDays: Number(form.expiryDays) }),
      });
      const j = await r.json();
      if (!j.ok) {
        setErrors(j.errors ?? [j.error?.message ?? "The guard could not be prepared."]);
        return;
      }
      const labels = [`Approve exactly ${form.budget} ${j.spend.symbol}`, "Create the guard"];
      if (await runner.run((j.txs as RunTx[]).map((t, i) => ({ ...t, label: labels[i] ?? "Transaction" })))) setTick((t) => t + 1);
    } finally {
      setBusy(false);
    }
  }, [form, runner]);

  const cancel = async (id: number) => {
    const tx = cancelGuardTx({ positionGuard: guard }, id);
    if (await runner.run([{ ...tx, label: `Cancel guard #${id}` }])) setTick((t) => t + 1);
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_1.1fr]">
      <div className="rounded-2xl border border-line bg-card p-6 sm:p-7">
        <p className="eyebrow mb-4">New guard</p>
        {err && <p className="mb-4 text-[14px] text-down">{err}</p>}
        <label className="block text-[13px] text-text-2">
          Morpho market
          <select className={field} value={form.marketId} onChange={set("marketId")}>
            {markets.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} · liquidation at {pct(m.lltvBps)}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="mt-4">
          <legend className="text-[13px] text-text-2">When the trigger is reached</legend>
          <div className="mt-1 grid grid-cols-2 gap-2">
            {(["add-collateral", "repay"] as const).map((a) => (
              <label key={a} className={`flex h-9 cursor-pointer items-center justify-center rounded-md border text-[13.5px] ${form.action === a ? "border-accent bg-accent-tint text-accent-ink" : "border-line text-text-2"}`}>
                <input type="radio" name="action" value={a} checked={form.action === a} onChange={set("action")} className="sr-only" />
                {a === "repay" ? "Repay debt" : "Add collateral"}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <label className="text-[13px] text-text-2">
            Trigger LTV %
            <input className={field} inputMode="decimal" value={form.trigger} onChange={set("trigger")} placeholder={market ? String(Math.max(1, market.lltvBps / 100 - 5)) : ""} />
          </label>
          <label className="text-[13px] text-text-2">
            Back to LTV %
            <input className={field} inputMode="decimal" value={form.target} onChange={set("target")} placeholder={market ? String(Math.max(1, market.lltvBps / 100 - 15)) : ""} />
          </label>
          <label className="text-[13px] text-text-2">
            Most per run ({spend?.symbol ?? "token"})
            <input className={field} inputMode="decimal" value={form.maxPerRun} onChange={set("maxPerRun")} />
          </label>
          <label className="text-[13px] text-text-2">
            Total budget ({spend?.symbol ?? "token"})
            <input className={field} inputMode="decimal" value={form.budget} onChange={set("budget")} />
          </label>
          <label className="text-[13px] text-text-2">
            Minutes between runs
            <input className={field} inputMode="numeric" value={form.cooldownMinutes} onChange={set("cooldownMinutes")} />
          </label>
          <label className="text-[13px] text-text-2">
            Ends in days
            <input className={field} inputMode="numeric" value={form.expiryDays} onChange={set("expiryDays")} />
          </label>
        </div>
        {errors.length > 0 && (
          <ul className="mt-4 list-disc space-y-1 pl-5 text-[13px] text-down">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}
        <div className="mt-6">
          {account ? (
            <button type="button" onClick={create} disabled={busy || runner.running || !market} className="btn btn-primary w-full sm:w-auto">
              {busy ? "Preparing…" : `Create guard (${runner.confirmationsFor(2)} in wallet)`}
            </button>
          ) : (
            <ConnectButton />
          )}
        </div>
        <TxList txs={runner.txs} />
      </div>

      <div className="rounded-2xl border border-line bg-card p-6 sm:p-7">
        <p className="eyebrow mb-4">Your guards</p>
        {!account && <p className="text-[14px] text-text-2">Connect a wallet to see your guards.</p>}
        {account && guards === null && !err && <div className="skeleton h-24 w-full rounded-md" />}
        {account && guards?.length === 0 && <p className="text-[14px] text-text-2">No guards yet.</p>}
        <ul className="space-y-3">
          {guards?.map((g) => {
            const m = markets.find((x) => x.id.toLowerCase() === g.marketId.toLowerCase());
            const t = m ? (g.action === "repay" ? m.loanToken : m.collateralToken) : undefined;
            const fmt = (v: string) => (t ? `${amount(v, t.decimals, 4)} ${t.symbol}` : v);
            return (
              <li key={g.id} className="rounded-md border border-line bg-bg p-4 text-[13.5px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium">
                    #{g.id} · {g.marketName}
                  </p>
                  <span className={g.active ? "text-up" : "text-text-3"}>{g.active ? "Active" : "Ended"}</span>
                </div>
                <p className="mt-1 text-text-2">
                  LTV now <span className="num text-text">{g.ltvNowBps === null ? "no debt" : pct(g.ltvNowBps)}</span> · trigger {pct(g.triggerLtvBps)} · back to {pct(g.targetLtvBps)}
                </p>
                <p className="text-text-2">
                  {g.action === "repay" ? "Repays" : "Adds"} up to {fmt(g.maxPerRun)} a run · used {fmt(g.spent)} of {fmt(g.budget)}
                </p>
                {g.runs.length > 0 && (
                  <ul className="mt-2 space-y-0.5 text-[12.5px] text-text-3">
                    {g.runs.map((r) => (
                      <li key={r.tx}>
                        {pct(r.ltvBeforeBps)} to {pct(r.ltvAfterBps)} with {fmt(r.amount)}{" "}
                        <a href={explorerTx(r.tx)} target="_blank" rel="noreferrer" className="text-accent hover:text-accent-ink">
                          tx
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
                {g.active && (
                  <button type="button" onClick={() => cancel(g.id)} disabled={runner.running} className="btn btn-secondary btn-sm mt-3">
                    Cancel
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
