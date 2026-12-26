"use client";

import { useState } from "react";
import type { Address } from "viem";
import type { Issue, WorkflowSpec, WorkflowStep } from "@netrona/sdk";
import { compact } from "@/lib/format";
import { endsHere, erc, symbolOf, tokensAlong, type ComposerData } from "./model";

type Sel = { kind: "input" } | { kind: "step"; bi: number; si: number } | { kind: "branch"; bi: number } | null;

const field = "mt-1 h-9 w-full rounded-md border border-line bg-bg px-2 text-[14px] text-text focus:border-accent focus:outline-none";
const lc = (a: string) => a.toLowerCase();

export function Inspector({
  wf,
  sel,
  data,
  update,
  setSel,
  issues,
}: {
  wf: WorkflowSpec;
  sel: Sel;
  data: ComposerData;
  update: (fn: (w: WorkflowSpec) => WorkflowSpec) => void;
  setSel: (s: Sel) => void;
  issues: Issue[];
}) {
  if (!sel) {
    return (
      <div className="rounded-xl border border-line bg-card p-4">
        <p className="eyebrow mb-2">Inspector</p>
        <p className="text-[13.5px] text-text-2">Select the input or a block to configure it.</p>
      </div>
    );
  }

  if (sel.kind === "input") {
    return (
      <div className="rounded-xl border border-line bg-card p-4">
        <p className="eyebrow mb-3">Starting amount</p>
        <label className="block text-[12px] text-text-3">
          Token
          <select value={wf.input.token} onChange={(e) => update((w) => ({ ...w, input: { ...w.input, token: e.target.value as Address } }))} className={field}>
            <optgroup label="Tokens">
              {data.tokens.map((t) => (
                <option key={t.address} value={t.address}>
                  {t.symbol}
                </option>
              ))}
            </optgroup>
            <optgroup label="Vault shares you hold">
              {data.vaults.filter((v) => !endsHere(v) && (!v.minor || lc(v.address) === lc(wf.input.token))).map((v) => (
                <option key={v.address} value={v.address}>
                  {v.label} shares
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        <label className="mt-3 block text-[12px] text-text-3">
          Amount
          <input value={wf.input.amount} inputMode="decimal" onChange={(e) => update((w) => ({ ...w, input: { ...w.input, amount: e.target.value.replace(/[^0-9.]/g, "") } }))} className={`${field} num`} />
        </label>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <label className="block text-[12px] text-text-3">
            Slippage
            <select value={wf.settings.slippageBps} onChange={(e) => update((w) => ({ ...w, settings: { ...w.settings, slippageBps: Number(e.target.value) } }))} className={field}>
              {[10, 30, 50, 100, 200, 300].map((b) => (
                <option key={b} value={b}>
                  {b / 100}%
                </option>
              ))}
            </select>
          </label>
          <label className="block text-[12px] text-text-3">
            Deadline
            <select value={wf.settings.deadlineMinutes} onChange={(e) => update((w) => ({ ...w, settings: { ...w.settings, deadlineMinutes: Number(e.target.value) } }))} className={field}>
              {[5, 10, 20, 30, 60].map((m) => (
                <option key={m} value={m}>
                  {m} min
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="mt-3 block text-[12px] text-text-3">
          Execution
          <select value={wf.settings.mode} onChange={(e) => update((w) => ({ ...w, settings: { ...w.settings, mode: e.target.value as "auto" } }))} className={field}>
            <option value="auto">Automatic</option>
            {data.atomic && <option value="atomic">One transaction (Netrona router)</option>}
            <option value="stepwise">Step by step, one transaction per protocol</option>
          </select>
        </label>
        <label className="mt-3 block text-[12px] text-text-3">
          Description
          <textarea value={wf.description ?? ""} maxLength={500} rows={2} onChange={(e) => update((w) => ({ ...w, description: e.target.value || undefined }))} className="mt-1 w-full rounded-md border border-line bg-bg px-2 py-1.5 text-[13.5px] text-text focus:border-accent focus:outline-none" />
        </label>
      </div>
    );
  }

  if (sel.kind === "branch") {
    const b = wf.branches[sel.bi];
    if (!b) return null;
    return (
      <div className="rounded-xl border border-line bg-card p-4">
        <p className="eyebrow mb-3">Branch {sel.bi + 1}</p>
        <label className="block text-[12px] text-text-3">
          Share of the input
          <div className="mt-1 flex items-center gap-2">
            <input
              type="range"
              min={1}
              max={99}
              value={Math.round(b.shareBps / 100)}
              disabled={wf.branches.length === 1}
              onChange={(e) =>
                update((w) => {
                  const v = Number(e.target.value) * 100;
                  w.branches[sel.bi]!.shareBps = v;
                  const others = w.branches.filter((_, i) => i !== sel.bi);
                  const rest = 10_000 - v;
                  const each = Math.floor(rest / others.length);
                  others.forEach((o, i) => (o.shareBps = i === others.length - 1 ? rest - each * (others.length - 1) : each));
                  return w;
                })
              }
              className="w-full accent-[var(--accent)]"
            />
            <span className="num w-12 text-right text-[14px] text-text">{b.shareBps / 100}%</span>
          </div>
        </label>
        {wf.branches.length > 1 && (
          <button
            onClick={() => {
              update((w) => {
                w.branches.splice(sel.bi, 1);
                const each = Math.floor(10_000 / w.branches.length);
                w.branches.forEach((x, i) => (x.shareBps = i === w.branches.length - 1 ? 10_000 - each * (w.branches.length - 1) : each));
                return w;
              });
              setSel({ kind: "input" });
            }}
            className="mt-4 h-8 rounded-md border border-line px-2.5 text-[13px] text-down hover:bg-raised"
          >
            Remove branch
          </button>
        )}
      </div>
    );
  }

  const step = wf.branches[sel.bi]?.steps[sel.si];
  if (!step) return null;
  const along = tokensAlong(wf, sel.bi, data);
  const receives = along[sel.si]!;
  const recvErc = receives === "position" ? "" : lc(erc(receives, data));
  const set = (patch: Partial<WorkflowStep>) =>
    update((w) => {
      Object.assign(w.branches[sel.bi]!.steps[sel.si]!, patch);
      return w;
    });
  const move = (d: -1 | 1) =>
    update((w) => {
      const s = w.branches[sel.bi]!.steps;
      const j = sel.si + d;
      if (j < 0 || j >= s.length) return w;
      [s[sel.si], s[j]] = [s[j]!, s[sel.si]!];
      setSel({ kind: "step", bi: sel.bi, si: j });
      return w;
    });
  const remove = () => {
    update((w) => {
      w.branches[sel.bi]!.steps.splice(sel.si, 1);
      return w;
    });
    setSel({ kind: "input" });
  };
  const stepIssues = issues.filter((i) => i.path === `branches.${sel.bi}.steps.${sel.si}`);

  return (
    <div className="rounded-xl border border-line bg-card p-4">
      <div className="mb-3 flex items-center justify-between">
        <p className="eyebrow">
          Branch {sel.bi + 1} · step {sel.si + 1}
        </p>
        <div className="flex gap-1 text-[12px]">
          <button onClick={() => move(-1)} aria-label="Move step earlier" className="h-7 w-7 rounded border border-line hover:bg-raised">
            ↑
          </button>
          <button onClick={() => move(1)} aria-label="Move step later" className="h-7 w-7 rounded border border-line hover:bg-raised">
            ↓
          </button>
          <button onClick={remove} className="h-7 rounded border border-line px-2 text-down hover:bg-raised">
            Remove
          </button>
        </div>
      </div>
      <p className="mb-3 text-[13px] text-text-2">
        Receives <span className="font-medium text-text">{symbolOf(receives, data)}</span>
      </p>

      {step.action === "swap" && (
        <>
          <label className="block text-[12px] text-text-3">
            Swap to
            <select value={step.tokenOut} onChange={(e) => set({ tokenOut: e.target.value as Address })} className={field}>
              {data.tokens
                .filter((t) => t.symbol !== "WETH")
                .map((t) => (
                  <option key={t.address} value={t.address} disabled={lc(erc(t.address, data)) === recvErc}>
                    {t.symbol}
                  </option>
                ))}
            </select>
          </label>
          <label className="mt-3 block text-[12px] text-text-3">
            Route through
            <select value={step.via} onChange={(e) => set({ via: e.target.value as "best" })} className={field}>
              <option value="best">Best quote ({data.v4 ? "Uniswap V3, V4 or Orbio" : "Uniswap V3 or Orbio"})</option>
              <option value="uniswap-v3">Uniswap V3 only</option>
              {data.v4 && <option value="uniswap-v4">Uniswap V4 only</option>}
            </select>
          </label>
        </>
      )}

      {(step.action === "deposit" || step.action === "withdraw") && (
        <VaultPicker
          value={step.vault}
          onChange={(v) => set({ vault: v as Address })}
          data={data}
          fits={(v) => (step.action === "deposit" ? (v.delta ? v.delta.tokens.some((t) => lc(t) === recvErc) : lc(v.asset) === recvErc) : lc(v.address) === lc(receives))}
          only={step.action === "withdraw" ? (v) => !endsHere(v) : undefined}
          hint={
            data.vaults.find((v) => lc(v.address) === lc(step.vault))?.delta
              ? "Delta adds your token and the other one to its Uniswap V3 range and stakes the shares for you, so the branch ends here. Withdraw and rewards are on Positions."
              : data.vaults.find((v) => lc(v.address) === lc(step.vault))?.texel
                ? "Your wallet pays Texel in USDG, 5 to 1,000 at a time, and Texel adds the credits to that wallet at its own price. Spend them or ask for a refund on texel.run. The branch ends here."
              : data.vaults.find((v) => lc(v.address) === lc(step.vault))?.blend
                ? "A basket of stock tokens held as one share. Blend trades every token in it in one transaction, from your wallet. Sell it back to USDG with a withdraw step."
              : data.vaults.find((v) => lc(v.address) === lc(step.vault))?.priors
                ? "Priors lends your USDG to AI agents whose credit lines a sponsor backs in full. The shares stay in your name and cannot be moved, so the branch ends here. Withdraw on Positions; within 7 days it costs 0.5%."
                : step.action === "deposit"
                ? `Vaults that take ${symbolOf(receives, data)} are listed first.`
                : "Withdraw needs shares of the vault the step receives."
          }
        />
      )}

      {step.action === "supply" && (
        <label className="block text-[12px] text-text-3">
          Morpho Blue market
          <select value={step.market} onChange={(e) => set({ market: e.target.value })} className={field}>
            {[...data.lending].sort((a, b) => Number(lc(b.loanToken) === recvErc) - Number(lc(a.loanToken) === recvErc)).map((m) => (
              <option key={m.id} value={m.id}>
                {lc(m.loanToken) === recvErc ? "" : "✕ "}
                {m.label} · {compact(m.supplied, data.tokens.find((t) => lc(t.address) === lc(m.loanToken))?.decimals ?? 18)} {m.loanSymbol} supplied
              </option>
            ))}
          </select>
          <span className="mt-1 block text-[11.5px] text-text-3">Supplying ends the branch: the position stays in Morpho under your address.</span>
        </label>
      )}

      {step.action === "borrow" && (
        <>
          <label className="block text-[12px] text-text-3">
            Morpho Blue market
            <select value={step.market} onChange={(e) => set({ market: e.target.value })} className={field}>
              {[...data.lending]
                .filter((m) => m.collateralToken)
                .sort((a, b) => Number(lc(b.collateralToken) === recvErc) - Number(lc(a.collateralToken) === recvErc))
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {lc(m.collateralToken) === recvErc ? "" : "✕ "}
                    {m.label} · {compact(m.available, data.tokens.find((t) => lc(t.address) === lc(m.loanToken))?.decimals ?? 18)} {m.loanSymbol} to borrow
                  </option>
                ))}
            </select>
            <span className="mt-1 block text-[11.5px] text-text-3">The step deposits what it receives as collateral and passes the borrowed token on.</span>
          </label>
          <label className="block text-[12px] text-text-3">
            Borrow up to {step.ltvPct}% of the liquidation LTV
            <input
              type="range"
              min={10}
              max={90}
              step={5}
              value={step.ltvPct}
              onChange={(e) => set({ ltvPct: Number(e.target.value) })}
              className="mt-2 block w-full accent-accent"
            />
            <span className="mt-1 block text-[11.5px] text-text-3">
              Liquidation LTV of this market: {((Number(data.lending.find((m) => lc(m.id) === lc(step.market))?.lltv ?? 0) / 1e16) || 0).toFixed(1)}%. The lower the share, the larger the price drop the position can take.
            </span>
          </label>
        </>
      )}

      {step.action === "repay" && (
        <label className="block text-[12px] text-text-3">
          Morpho Blue market
          <select value={step.market} onChange={(e) => set({ market: e.target.value })} className={field}>
            {[...data.lending].sort((a, b) => Number(lc(b.loanToken) === recvErc) - Number(lc(a.loanToken) === recvErc)).map((m) => (
              <option key={m.id} value={m.id}>
                {lc(m.loanToken) === recvErc ? "" : "✕ "}
                {m.label}
              </option>
            ))}
          </select>
          <span className="mt-1 block text-[11.5px] text-text-3">Enough to cover the whole debt closes it completely; anything above stays in your wallet.</span>
        </label>
      )}

      {step.action === "addLiquidity" && (
        <>
          <label className="block text-[12px] text-text-3">
            Pool
            <select value={step.market} onChange={(e) => set({ market: e.target.value })} className={field}>
              {[...data.pools]
                .sort((a, b) => Number(b.tokens.some((t) => lc(erc(t, data)) === recvErc)) - Number(a.tokens.some((t) => lc(erc(t, data)) === recvErc)))
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.tokens.some((t) => lc(erc(t, data)) === recvErc) ? "" : "✕ "}
                    {p.protocolId === "uniswap-v4" ? "V4" : "V3"} · {p.label}
                  </option>
                ))}
            </select>
          </label>
          <label className="mt-3 block text-[12px] text-text-3">
            Price range
            <select value={String(step.range)} onChange={(e) => set({ range: e.target.value === "full" ? "full" : Number(e.target.value) })} className={field}>
              <option value="full">Full range</option>
              {[2, 5, 10, 25, 50].map((r) => (
                <option key={r} value={r}>
                  ±{r}% around the current price
                </option>
              ))}
            </select>
            <span className="mt-1 block text-[11.5px] text-text-3">
              Part of what the step receives is swapped on the same pool so both tokens match the range. A narrow range earns more per trade and stops earning when the price leaves it.
            </span>
          </label>
        </>
      )}

      {step.action === "condition" && (
        <div className="grid grid-cols-3 gap-2">
          <select value={step.metric} onChange={(e) => set({ metric: e.target.value as "price" })} className={field} aria-label="Metric">
            {["price", "balance", "vault-assets", "time"].map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
          <select value={step.op} onChange={(e) => set({ op: e.target.value as ">" })} className={field} aria-label="Comparison">
            {[">", "<", ">=", "<="].map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
          <input value={step.value} onChange={(e) => set({ value: e.target.value.slice(0, 40) })} className={field} aria-label="Value" />
        </div>
      )}
      {step.action === "monitor" && (
        <label className="block text-[12px] text-text-3">
          Watch
          <input value={step.target} onChange={(e) => set({ target: e.target.value.slice(0, 80) })} className={field} />
        </label>
      )}
      {step.action === "notify" && (
        <label className="block text-[12px] text-text-3">
          Message
          <input value={step.message} onChange={(e) => set({ message: e.target.value.slice(0, 140) })} className={field} />
        </label>
      )}
      {(step.action === "condition" || step.action === "monitor" || step.action === "notify") && !data.automation && (
        <p className="mt-3 text-[12px] text-text-3">Saved with the workflow. It runs once automation is live; executing now skips it.</p>
      )}

      {stepIssues.length > 0 && (
        <ul className="mt-3 space-y-1 border-t border-line pt-2 text-[12.5px]">
          {stepIssues.map((i, k) => (
            <li key={k} className={i.level === "error" ? "text-down" : "text-warn"}>
              {i.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function VaultPicker({ value, onChange, data, fits, hint, only }: { value: string; onChange: (v: string) => void; data: ComposerData; fits: (v: ComposerData["vaults"][number]) => boolean; hint: string; only?: (v: ComposerData["vaults"][number]) => boolean }) {
  // Trial-named and tiny vaults stay behind "Show all"; the chosen vault is always listed
  const [all, setAll] = useState(false);
  const pool = only ? data.vaults.filter(only) : data.vaults;
  const hidden = pool.filter((v) => v.minor && lc(v.address) !== lc(value)).length;
  const sorted = pool.filter((v) => all || !v.minor || lc(v.address) === lc(value)).sort((a, b) => Number(fits(b)) - Number(fits(a)));
  return (
    <div>
      <label className="block text-[12px] text-text-3">
        {pool.find((v) => lc(v.address) === lc(value))?.texel ? "Pay to" : "Vault"}
        <select value={value} onChange={(e) => onChange(e.target.value)} className={field}>
          {sorted.map((v) => (
            <option key={v.address} value={v.address}>
              {fits(v) ? "" : "✕ "}
              {v.blend ? `${v.label} · bought with ${v.assetSymbol}` : v.delta ? `${v.label} · takes ${v.assetSymbol}, staked` : v.texel ? `${v.label} · paid in ${v.assetSymbol}` : v.priors ? `${v.label} · takes ${v.assetSymbol}, lent` : `${v.label} · ${compact(v.totalAssets, data.tokens.find((t) => lc(t.address) === lc(v.asset))?.decimals ?? 18)} ${v.assetSymbol}`}
            </option>
          ))}
        </select>
      </label>
      <span className="mt-1 block text-[11.5px] text-text-3">{hint}{endsHere(pool.find((v) => lc(v.address) === lc(value))) || pool.find((v) => lc(v.address) === lc(value))?.blend ? "" : " Total assets as indexed; the review reads them live."}</span>
      {hidden > 0 && (
        <button type="button" onClick={() => setAll((x) => !x)} aria-pressed={all} className="mt-1 text-[11.5px] font-medium text-accent hover:text-accent-ink">
          {all ? "Hide trial and small vaults" : `Show all (${hidden} trial or small vaults hidden)`}
        </button>
      )}
    </div>
  );
}

