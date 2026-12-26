"use client";

import { quoteStale } from "@/lib/quote";
import { useEffect, useMemo, useState } from "react";
import { explorerTx, type WorkflowSpec } from "@netrona/sdk";
import type { Address, Hex } from "viem";
import { ArrowDown, ArrowRight, ChevronDown, CircleAlert, CircleCheck, Clock, KeyRound, LoaderCircle, Repeat, ShieldCheck, X } from "lucide-react";
import { browserClient, useWallet } from "../wallet";
import { confirmations, runCalls } from "../run-calls";
import { ConnectButton } from "../connect";
import { ProtocolIcon, TokenIcon } from "../tokens";
import { ActionIcon, STROKE } from "../icons";
import { amount as fmtAmount, short } from "@/lib/format";
import { symbolOf, type ComposerData } from "./model";

type Tx = { kind: "approval" | "wrap" | "action" | "unwrap"; label: string; to: Address; data: Hex; value: string; legIndexes: number[] };
type Leg = {
  description: string;
  amountIn: string;
  expectedOut: string;
  minOut: string;
  edge: { tokenIn: string; tokenOut: string; adapterId: string; protocolId?: string; action?: string };
  market?: { id?: string; name?: string; params?: Record<string, unknown> };
  protocolFee?: { amount: string; token: string; label: string };
  note?: string;
};
type Branch = { shareBps: number; amountIn: string; legs: Leg[]; skipped: string[]; finalToken: string; terminal: boolean; expectedFinal: string; minFinal: string; txs: Tx[] };
type Plan = {
  mode: "atomic" | "stepwise";
  inputToken: string;
  amountIn: string;
  branches: Branch[];
  approvals: Array<{ token: string; spender: string; amount: string; current: string }>;
  fees: { netrona: { bps: number; amount: string; token: string }; protocol: Array<{ label: string; amount: string; token: string }> };
  slippageBps: number;
  deadline: string;
  warnings: string[];
  quotedAtBlock: string;
};
type Sim = {
  ok: boolean;
  method: string;
  block: string;
  calls: Array<{ label: string; kind: string; ok: boolean; gasUsed: string; error?: string }>;
  userChanges: Array<{ token: string; delta: string }>;
  unexpected: Array<{ token: string; to: string; amount: string }>;
  gasCostWei: string;
  note: string;
};
type Resp = { ok: boolean; issues?: Array<{ level: string; message: string }>; plan?: Plan; simulation?: Sim | null; summary?: string[]; error?: { message: string } };

type TxState = { status: "idle" | "signing" | "pending" | "confirmed" | "failed" | "skipped"; hash?: Hex; error?: string };

const PREVIEW_USER = "0x000000000000000000000000000000000000dEaD";
const STALE_MS = 180_000;
const ETH = "0x0000000000000000000000000000000000000000";

const PROTOCOL: Record<string, string> = { "uniswap-v3": "Uniswap V3", "uniswap-v4": "Uniswap V4", "morpho-vaults": "Morpho Vaults", "morpho-blue": "Morpho Blue", orbio: "Orbio", delta: "Delta", blend: "Blend", priors: "Priors", texel: "Texel", longbow: "Longbow" };
const FEE = (f: unknown) => (typeof f === "number" || typeof f === "string" ? `${(Number(f) / 10_000).toFixed(Number(f) % 100 === 0 ? 2 : 3).replace(/0$/, "")}% pool` : undefined);

/** A step in plain words: what it does and where, without pool addresses. The full description stays in Details. */
function stepTitle(l: Leg, data?: ComposerData): { title: string; where?: string; protocol?: string } {
  const pid = l.edge.protocolId ?? l.edge.adapterId;
  const proto = PROTOCOL[pid] ?? (pid.includes("4626") ? "ERC-4626" : pid);
  // the composer's label tells apart markets that share a name
  const id = l.market?.id?.toLowerCase();
  const name = (id && data?.lending.find((m) => m.id.toLowerCase() === id)?.label) || l.market?.name;
  switch (l.edge.action) {
    case "swap": {
      // a Pons pool's LP fee is 0; what it charges is the hook's fee and creator tax, read from the hook
      const pons = l.edge.adapterId.startsWith("uniswap-v4-pons") ? l.protocolFee?.label.match(/[\d.]+%/)?.[0] : undefined;
      return { title: `Swap on ${proto}`, where: l.edge.adapterId.startsWith("uniswap-v4-pons") ? `Pons pool${pons ? `, ${pons} fee` : ""}` : l.edge.adapterId === "uniswap-v4-index" ? "$INDEX pool, 3% and 1% fees" : FEE(l.market?.params?.fee), protocol: proto };
    }
    case "addLiquidity":
      return { title: `Add liquidity on ${proto}`, where: FEE(l.market?.params?.fee), protocol: proto };
    case "deposit":
      if (pid === "texel") return { title: "Buy Texel credits", where: "Paid from your wallet", protocol: proto };
      return { title: "Deposit into vault", where: name, protocol: proto };
    case "withdraw":
      return { title: "Withdraw from vault", where: name, protocol: proto };
    case "supply":
      return { title: "Lend on Morpho Blue", where: name, protocol: "Morpho Blue" };
    case "borrow":
      return { title: "Borrow on Morpho Blue", where: name, protocol: "Morpho Blue" };
    case "repay":
      return { title: "Repay on Morpho Blue", where: name, protocol: "Morpho Blue" };
    default:
      return { title: l.description };
  }
}

/** what a step that ends in a position leaves behind, in the step row */
const POSITION_WORD: Record<string, string> = { supply: "lending position", repay: "debt paid down", addLiquidity: "liquidity position" };

/** What a branch that ends in a position leaves you with, named after its last step. */
function endOf(b: Branch): { protocol: string; text: string } {
  const l = b.legs[b.legs.length - 1]!;
  const proto = PROTOCOL[l.edge.protocolId ?? l.edge.adapterId] ?? "Morpho Blue";
  if (l.edge.action === "repay") return { protocol: "Morpho Blue", text: /closes/i.test(l.note ?? "") ? "Debt closed on Morpho Blue" : "Less debt on Morpho Blue" };
  if (l.edge.action === "addLiquidity") return { protocol: proto, text: `A ${proto} liquidity position` };
  if (l.edge.protocolId === "delta") return { protocol: "Delta", text: "Delta vault shares, staked for you" };
  if (l.edge.protocolId === "texel") return { protocol: "Texel", text: "Texel credits, added by Texel to your wallet's account on texel.run" };
  if (l.edge.protocolId === "priors") return { protocol: "Priors", text: "Priors pool shares, lent in your name" };
  return { protocol: "Morpho Blue", text: "A Morpho Blue lending position" };
}

export function Review({ wf, data, onClose, onReplan }: { wf: WorkflowSpec; data: ComposerData; onClose: () => void; onReplan: () => void }) {
  const wallet = useWallet();
  const { account, wrongNetwork, switchNetwork, canBatch } = wallet;
  const [resp, setResp] = useState<Resp | null>(null);
  const [loading, setLoading] = useState(true);
  const [at, setAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [txs, setTxs] = useState<Record<string, TxState>>({});
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(false);

  const user = account ?? PREVIEW_USER;
  useEffect(() => {
    let live = true;
    setLoading(true);
    fetch("/api/v1/workflows/plan", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ workflow: wf, user, simulate: !!account }) })
      .then(async (r) => {
        const j = (await r.json()) as Resp;
        if (live) setResp(j);
      })
      .catch(() => live && setResp({ ok: false, error: { message: "The planner could not be reached. Try again." } }))
      .finally(() => {
        if (live) {
          setLoading(false);
          setAt(Date.now());
        }
      });
    return () => {
      live = false;
    };
    // the parent remounts this component for a new plan
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, []);

  // Escape closes the review, never while transactions are being sent.
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && !running && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [running, onClose]);

  const plan = resp?.plan;
  const sim = resp?.simulation;
  // A quote is signable for STALE_MS; an execution already under way is never interrupted.
  const stale = quoteStale({ at, now, running, done, maxAgeMs: STALE_MS });
  const left = Math.max(0, Math.ceil((at + STALE_MS - now) / 1000));
  const leftText = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  const dec = (a: string) => {
    if (a.toLowerCase() === ETH) return 18;
    return data.tokens.find((t) => t.address.toLowerCase() === a.toLowerCase())?.decimals ?? data.vaults.find((v) => v.address.toLowerCase() === a.toLowerCase())?.decimals ?? 18;
  };
  const num = (raw: string, token: string) => fmtAmount(raw, dec(token));
  const amt = (raw: string, token: string) => `${num(raw, token)} ${symbolOf(token, data)}`;
  const allTxs = useMemo(() => plan?.branches.flatMap((b, bi) => b.txs.map((t, ti) => ({ key: `${bi}-${ti}`, bi, t }))) ?? [], [plan]);
  const steps = plan?.branches.reduce((n, b) => n + b.legs.length, 0) ?? 0;
  const batched = !!canBatch && allTxs.length > 1;
  const nConf = confirmations(canBatch, allTxs.length);
  const simFor = (i: number) => (sim && sim.calls.length === allTxs.length ? sim.calls[i] : undefined);

  async function execute() {
    if (!plan || !account) return;
    setRunning(true);
    setTxs({});
    const ok = await runCalls(
      wallet,
      browserClient(),
      allTxs.map(({ t }) => ({ to: t.to, data: t.data, value: BigInt(t.value) })),
      (i, u) => setTxs((s) => ({ ...s, [allTxs[i]!.key]: { status: u.status, hash: u.hash, error: u.error } })),
    );
    setRunning(false);
    setDone(ok);
  }

  const blocked = !!sim && (!sim.ok || sim.unexpected.length > 0);
  const anyFailed = Object.values(txs).some((s) => s.status === "failed");

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[color-mix(in_srgb,var(--ink)_45%,transparent)]"
      role="dialog"
      aria-modal="true"
      aria-label="Review and execute"
      onMouseDown={(e) => e.target === e.currentTarget && !running && onClose()}
    >
      <div className="drawer-in flex h-full w-full max-w-[540px] flex-col bg-bg shadow-[var(--shadow-lg)]">
        {/* header */}
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
          <div className="min-w-0">
            <p className="eyebrow">Review</p>
            <p className="truncate font-medium">{wf.name}</p>
          </div>
          <button onClick={onClose} disabled={running} aria-label="Close the review" className="grid h-9 w-9 shrink-0 place-items-center rounded-md transition-colors hover:bg-raised disabled:opacity-40">
            <X size={18} strokeWidth={STROKE} aria-hidden />
          </button>
        </div>

        {/* body */}
        <div className="panel-scroll min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {loading ? (
            <div className="space-y-3" aria-busy="true">
              <p className="flex items-center gap-2 text-[13.5px] text-text-2">
                <LoaderCircle size={15} strokeWidth={STROKE} className="animate-spin" aria-hidden />
                Quoting every step on chain{account ? " and simulating from your address" : ""}
              </p>
              <div className="skeleton h-36 rounded-xl" />
              <div className="skeleton h-48 rounded-xl" />
            </div>
          ) : !resp?.ok || !plan ? (
            <div className="rounded-xl border border-down bg-card p-4">
              <p className="flex items-center gap-2 font-medium text-down">
                <CircleAlert size={16} strokeWidth={STROKE} aria-hidden /> This workflow cannot be planned right now.
              </p>
              <ul className="mt-2 space-y-1 text-[13.5px] text-text-2">
                {resp?.error && <li>{resp.error.message}</li>}
                {resp?.issues?.filter((i) => i.level === "error").map((i, k) => <li key={k}>{i.message}</li>)}
              </ul>
              <button onClick={onReplan} className="btn btn-secondary btn-sm mt-3">
                Try again
              </button>
            </div>
          ) : (
            <>
              {/* outcome: what goes in, what comes out */}
              <section className="rounded-xl border border-line bg-card p-4">
                <p className="eyebrow">You put in</p>
                <p className="mt-1 flex items-center gap-2">
                  <TokenIcon symbol={symbolOf(plan.inputToken, data)} address={plan.inputToken} size={24} />
                  <span className="num text-[22px] font-medium tracking-tight">{num(plan.amountIn, plan.inputToken)}</span>
                  <span className="text-[14px] text-text-2">{symbolOf(plan.inputToken, data)}</span>
                </p>
                <div className="my-3 flex items-center gap-2" aria-hidden>
                  <span className="grid h-6 w-6 place-items-center rounded-full border border-line bg-bg text-text-3">
                    <ArrowDown size={13} strokeWidth={STROKE} />
                  </span>
                  <span className="h-px flex-1 bg-line" />
                </div>
                <p className="eyebrow">{plan.branches.some((b) => b.terminal) && plan.branches.length === 1 ? "You end with" : "You receive at least"}</p>
                <ul className="mt-1 space-y-1.5">
                  {plan.branches.map((b, bi) => {
                    const shown = b.finalToken;
                    return (
                      <li key={bi} className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        {b.terminal ? (
                          <>
                            <ProtocolIcon name={endOf(b).protocol} size={24} />
                            <span className="text-[16px] font-medium">{endOf(b).text}</span>
                          </>
                        ) : (
                          <>
                            <TokenIcon symbol={symbolOf(shown, data)} address={shown} size={24} />
                            <span className="num text-[22px] font-medium tracking-tight">{num(b.minFinal, shown)}</span>
                            <span className="text-[14px] text-text-2">{symbolOf(shown, data)}</span>
                            <span className="num text-[12.5px] text-text-3">expected {num(b.expectedFinal, shown === ETH ? data.tokens.find((t) => t.symbol === "WETH")!.address : shown)}</span>
                          </>
                        )}
                        {plan.branches.length > 1 && <span className="ml-auto font-mono text-[11px] text-text-3">branch {bi + 1} · {b.shareBps / 100}%</span>}
                      </li>
                    );
                  })}
                </ul>

                {/* status chips: simulation, size, quote age */}
                <div className="mt-4 flex flex-wrap gap-1.5 border-t border-line pt-3 text-[12px]">
                  {!account ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-raised px-2.5 py-1 text-text-2">
                      <ShieldCheck size={13} strokeWidth={STROKE} aria-hidden /> Connect to simulate from your wallet
                    </span>
                  ) : !sim ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-raised px-2.5 py-1 text-text-2">Simulation not run</span>
                  ) : blocked ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-raised px-2.5 py-1 text-down">
                      <CircleAlert size={13} strokeWidth={STROKE} aria-hidden /> Simulation failed
                    </span>
                  ) : (
                    <span className="chip-pop inline-flex items-center gap-1.5 rounded-full bg-raised px-2.5 py-1 text-up">
                      <CircleCheck size={13} strokeWidth={STROKE} className="check-draw" aria-hidden /> Simulation passed
                    </span>
                  )}
                  <span className="inline-flex items-center rounded-full bg-raised px-2.5 py-1 text-text-2">
                    {steps} step{steps === 1 ? "" : "s"} · {batched ? `${nConf} confirmation${nConf === 1 ? "" : "s"}` : `${allTxs.length} transaction${allTxs.length === 1 ? "" : "s"}`}
                  </span>
                  <span className={`inline-flex items-center gap-1.5 rounded-full bg-raised px-2.5 py-1 font-mono ${stale ? "text-warn" : "text-text-3"}`}>
                    <Clock size={12} strokeWidth={STROKE} aria-hidden /> {stale ? "quote expired" : `block ${Number(plan.quotedAtBlock).toLocaleString("en-US")}`}
                  </span>
                </div>
              </section>

              {sim && sim.unexpected.length > 0 && (
                <p className="flex items-start gap-2 rounded-xl border border-down bg-card p-3 text-[13px] text-down">
                  <CircleAlert size={16} strokeWidth={STROKE} className="mt-0.5 shrink-0" aria-hidden />
                  {sim.unexpected.length} transfer{sim.unexpected.length > 1 ? "s" : ""} from your wallet go to an address this plan does not name. Do not sign.
                </p>
              )}

              {/* steps */}
              <section>
                <p className="eyebrow mb-2 px-1">How it runs</p>
                {plan.branches.map((b, bi) => (
                  <div key={bi} className="mb-3 last:mb-0">
                    {plan.branches.length > 1 && (
                      <p className="mb-1.5 px-1 font-mono text-[11.5px] text-text-3">
                        Branch {bi + 1} · {b.shareBps / 100}% · {amt(b.amountIn, plan.inputToken)}
                      </p>
                    )}
                    <ol className="overflow-hidden rounded-xl border border-line bg-card">
                      {b.legs.map((l, li) => {
                        const t = stepTitle(l, data);
                        const tokenIn = li === 0 && plan.inputToken === ETH && plan.mode === "stepwise" && l.edge.adapterId === "uniswap-v3" ? plan.inputToken : l.edge.tokenIn;
                        const position = l.edge.tokenOut === ETH && l.edge.action !== "swap" && l.edge.action !== "withdraw" ? (l.edge.protocolId === "delta" ? "staked vault shares" : l.edge.protocolId === "texel" ? "Texel credits" : l.edge.protocolId === "priors" ? "pool shares, lent" : POSITION_WORD[l.edge.action ?? ""] ?? "position") : undefined;
                        return (
                          <li key={li} className="border-b border-line last:border-b-0">
                            <details className="group">
                              <summary className="flex cursor-pointer list-none items-start gap-3 px-3.5 py-3 transition-colors hover:bg-raised [&::-webkit-details-marker]:hidden">
                                <ActionIcon action={l.edge.action ?? "swap"} size={28} tone="accent" />
                                <span className="min-w-0 flex-1">
                                  <span className="flex items-center gap-1.5 text-[13.5px] font-medium">
                                    {t.title}
                                    {t.protocol && <ProtocolIcon name={t.protocol} size={15} />}
                                  </span>
                                  <span className="num mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12.5px] text-text-2">
                                    {amt(l.amountIn, tokenIn)}
                                    <ArrowRight size={12} strokeWidth={STROKE} className="text-text-3" aria-hidden />
                                    {position ?? amt(l.expectedOut, l.edge.tokenOut)}
                                  </span>
                                </span>
                                <ChevronDown size={15} strokeWidth={STROKE} className="mt-1 shrink-0 text-text-3 transition-transform group-open:rotate-180" aria-hidden />
                              </summary>
                              <dl className="space-y-1 bg-raised/60 px-3.5 py-2.5 pl-[54px] text-[12px] text-text-2">
                                {t.where && (
                                  <div className="flex justify-between gap-3">
                                    <dt className="text-text-3">Where</dt>
                                    <dd className="text-right">{t.where}</dd>
                                  </div>
                                )}
                                {BigInt(l.minOut) > 1n && (
                                  <div className="flex justify-between gap-3">
                                    <dt className="text-text-3">Minimum</dt>
                                    <dd className="num">{amt(l.minOut, l.edge.tokenOut)}</dd>
                                  </div>
                                )}
                                {l.protocolFee && (
                                  <div className="flex justify-between gap-3">
                                    <dt className="text-text-3">{l.protocolFee.label}</dt>
                                    <dd className="num">{amt(l.protocolFee.amount, l.protocolFee.token)}</dd>
                                  </div>
                                )}
                                <p className="pt-0.5 text-text-3">{l.description}</p>
                              </dl>
                            </details>
                          </li>
                        );
                      })}
                    </ol>
                    {b.skipped.length > 0 && <p className="mt-1 px-1 text-[12px] text-text-3">Skipped now: {b.skipped.join(", ")}</p>}
                  </div>
                ))}
              </section>

              {/* costs and permissions */}
              <section className="rounded-xl border border-line bg-card p-4">
                <p className="eyebrow mb-3">Costs and limits</p>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-[13px]">
                  <div>
                    <dt className="text-[11.5px] text-text-3">Netrona fee</dt>
                    <dd className="num mt-0.5">{BigInt(plan.fees.netrona.amount) > 0n ? `${plan.fees.netrona.bps / 100}% · ${amt(plan.fees.netrona.amount, plan.fees.netrona.token)}` : "None"}</dd>
                  </div>
                  <div>
                    <dt className="text-[11.5px] text-text-3">Network fee</dt>
                    <dd className="num mt-0.5">{sim ? `${fmtAmount(sim.gasCostWei, 18)} ETH` : "Shown after simulation"}</dd>
                  </div>
                  <div>
                    <dt className="text-[11.5px] text-text-3">Slippage limit</dt>
                    <dd className="num mt-0.5">{plan.slippageBps / 100}%</dd>
                  </div>
                  <div>
                    <dt className="text-[11.5px] text-text-3">Deadline</dt>
                    <dd className="num mt-0.5">{new Date(Number(plan.deadline) * 1000).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}</dd>
                  </div>
                </dl>
                <p className="mt-3 text-[11.5px] text-text-3">Protocol fees are inside each quote, as the protocol sets them.</p>
                <div className="mt-3 border-t border-line pt-3">
                  <p className="text-[11.5px] text-text-3">Approvals</p>
                  {plan.approvals.length === 0 ? (
                    <p className="mt-0.5 text-[13px]">None needed.</p>
                  ) : (
                    <ul className="mt-1 space-y-1.5 text-[13px]">
                      {plan.approvals.map((a, i) => (
                        <li key={i} className="flex items-center gap-2">
                          <KeyRound size={14} strokeWidth={STROKE} className="shrink-0 text-text-3" aria-hidden />
                          <span className="min-w-0 flex-1">
                            Exactly <span className="num">{amt(a.amount, a.token)}</span> to <span className="num">{short(a.spender)}</span>
                          </span>
                          <span className="shrink-0 text-[11.5px] text-text-3">{BigInt(a.current) >= BigInt(a.amount) ? "already set" : "new"}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </section>

              {/* the transactions you will sign, with simulation and live status */}
              <section className="rounded-xl border border-line bg-card p-4">
                <p className="eyebrow mb-1">What you sign · {allTxs.length} call{allTxs.length === 1 ? "" : "s"}</p>
                <p className="mb-3 text-[12px] text-text-3">
                  {batched
                    ? `${nConf === 1 ? "One confirmation" : `${nConf} confirmations`} in your wallet. The calls run in this order and all or nothing${nConf > 1 ? " per batch" : ""}.`
                    : plan.mode === "atomic"
                      ? "One transaction per branch through the Netrona router."
                      : "One at a time, each sent only after the one before it is confirmed."}
                </p>
                <ol className="space-y-2.5">
                  {allTxs.map(({ key, bi, t }, i) => {
                    const st = txs[key] ?? { status: "idle" };
                    // An action that is exactly one step reads like that step above, without the pool address.
                    const leg = t.kind === "action" && t.legIndexes.length === 1 ? plan.branches[bi]!.legs[t.legIndexes[0]!] : undefined;
                    const nice = leg && t.label === leg.description ? stepTitle(leg, data) : undefined;
                    const label = nice ? `${nice.title}${nice.where ? ` · ${nice.where}` : ""}` : t.label;
                    const sc = simFor(i);
                    const Icon = t.kind === "approval" ? KeyRound : t.kind === "wrap" || t.kind === "unwrap" ? Repeat : ShieldCheck;
                    return (
                      <li key={key} className="flex items-start gap-2.5 text-[13px]">
                        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-raised font-mono text-[11px] text-text-2">{i + 1}</span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-start gap-1.5">
                            <Icon size={14} strokeWidth={STROKE} className="mt-[3px] shrink-0 text-text-3" aria-hidden />
                            <span title={t.label}>{label}</span>
                          </span>
                          {st.error && <span className="mt-0.5 block text-[12px] text-down">{st.error}</span>}
                          {!st.error && sc && !sc.ok && <span className="mt-0.5 block text-[12px] text-down">Fails in simulation{sc.error ? `: ${sc.error}` : ""}</span>}
                        </span>
                        <span className="shrink-0 text-right text-[12px]">
                          {st.status === "idle" &&
                            (sc ? (
                              <span className={sc.ok ? "text-up" : "text-down"}>{sc.ok ? `${Number(sc.gasUsed).toLocaleString("en-US")} gas` : "fails"}</span>
                            ) : (
                              <span className="text-text-3">waiting</span>
                            ))}
                          {st.status === "signing" && <span className="text-accent">confirm in wallet</span>}
                          {st.status === "pending" && <span className="text-warn">pending</span>}
                          {st.status === "confirmed" && <span className="text-up">confirmed</span>}
                          {st.status === "failed" && <span className="text-down">failed</span>}
                          {st.status === "skipped" && <span className="text-text-3">not sent</span>}
                          {st.hash && (
                            <a href={explorerTx(st.hash)} target="_blank" rel="noreferrer" className="num block text-text-3 hover:text-accent">
                              {short(st.hash)}
                            </a>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ol>
                {sim && sim.userChanges.length > 0 && (
                  <div className="mt-3 border-t border-line pt-3">
                    <p className="text-[11.5px] text-text-3">Your balances change by (simulated)</p>
                    <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5">
                      {sim.userChanges.map((c, i) => (
                        <li key={i} className={`num text-[13px] ${BigInt(c.delta) < 0n ? "text-down" : "text-up"}`}>
                          {BigInt(c.delta) > 0n ? "+" : ""}
                          {amt(c.delta, c.token)}
                        </li>
                      ))}
                    </ul>
                    <p className="mt-1 text-[11.5px] text-text-3">Network fee not included. Lending positions do not show as a token.</p>
                  </div>
                )}
                {sim && <p className="mt-2 text-[11.5px] text-text-3">{sim.note}</p>}
              </section>

              {plan.warnings.length > 0 && (
                <ul className="space-y-1 rounded-xl border border-line bg-card p-4 text-[12.5px] text-text-2">
                  {plan.warnings.map((w) => (
                    <li key={w} className="flex gap-2">
                      <CircleAlert size={14} strokeWidth={STROKE} className="mt-0.5 shrink-0 text-warn" aria-hidden />
                      {w}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>

        {/* action: always in view */}
        {!loading && plan && (
          <div className="border-t border-line bg-bg px-5 py-3.5">
            {done ? (
              <p className="chip-pop flex items-center gap-2 text-[14px] font-medium text-up">
                <CircleCheck size={17} strokeWidth={STROKE} className="check-draw" aria-hidden /> Done. Every transaction is confirmed. See the result in your portfolio.
              </p>
            ) : !account ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-[12.5px] text-text-2">Connect to simulate from your address, then sign.</p>
                <ConnectButton />
              </div>
            ) : wrongNetwork ? (
              <button onClick={() => switchNetwork()} className="btn btn-dark w-full">
                Switch to Robinhood Chain
              </button>
            ) : stale ? (
              <>
                <p className="mb-2 text-[12.5px] text-warn">This quote is more than 3 minutes old. Quote again for fresh prices, then sign.</p>
                <button onClick={onReplan} className="btn btn-dark w-full">
                  Quote again
                </button>
              </>
            ) : (
              <>
                <button onClick={execute} disabled={running || !sim?.ok || (sim?.unexpected.length ?? 0) > 0} className="btn btn-primary w-full disabled:cursor-not-allowed disabled:opacity-50">
                  {running ? (
                    <>
                      <LoaderCircle size={16} strokeWidth={STROKE} className="animate-spin" aria-hidden /> Executing, follow your wallet
                    </>
                  ) : !sim?.ok ? (
                    "Simulation must pass first"
                  ) : (
                    nConf === 1 ? (
                      "Confirm in your wallet"
                    ) : batched ? (
                      `Confirm ${nConf} batches in your wallet`
                    ) : (
                      `Sign ${nConf} transactions`
                    )
                  )}
                </button>
                {!running && sim?.ok && Object.keys(txs).length === 0 && <p className="mt-2 text-center font-mono text-[11.5px] text-text-3">Quote valid for {leftText}</p>}
                {anyFailed && !running && (
                  <p className="mt-2 text-[12.5px] text-text-2">
                    {batched ? "Nothing in a failed batch was applied. " : ""}Confirmed steps stay done and their output is in your wallet. Quote again to continue from there.
                  </p>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
