"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ORDER_CHECK_SEC, canRunRule, cancelRuleTxs, decodeShare, fromShareLink, explorerAddress, explorerTx, isOpenRule, isPriceOrder, openBudget, orderSide, priceGapPct, runRuleTx, type Rule, type WorkflowSpec } from "@netrona/sdk";
import { browserClient, useWallet } from "./wallet";
import { ConnectButton } from "./connect";
import { TxList, useTxRunner, type RunTx } from "./tx-runner";
import { loadSaved } from "./composer/model";
import { OrderForm, type OrderKind, type OrderRequest, type OrderToken, type OrderVault } from "./ntr/order-form";
import { amount, short } from "@/lib/format";

type Tok = { address: string; symbol: string; decimals: number };
type RuleJson = Omit<Rule, "amountPerRun" | "minOutPerRun" | "history" | "steps"> & {
  amountPerRun: string;
  minOutPerRun: string;
  steps: Array<{ adapter: string; tokenIn: string; tokenOut: string; minOut: string; data: string }>;
  history: Array<{ run: number; amountIn: string; amountOut: string; caller: string; tx: string; block: number }>;
};
type Prepared = {
  ok: boolean;
  issues?: Array<{ level: string; message: string }>;
  rule?: { tokenIn: string; tokenOut: string | null; amountPerRun: string; budget: string; runs: number; intervalSeconds: number; expiry: number; quotedOutPerRun: string; minOutPerRun: string; feeBps: number; steps: string[] };
  warnings?: string[];
  txs?: RunTx[];
  error?: { message: string };
};

type Slots = { held: string | null; count: number; checkSec: number; waiting: number[] };
const KINDS: Array<[OrderKind | "plan", string]> = [["buy", "Buy lower"], ["sell", "Sell higher"], ["repeat", "Buy regularly"], ["plan", "Saved plan"]];

/** How often the list is read again while an order is open and the tab is in view. */
const POLL_MS = 15_000;
/** The rules route answers from a 5 second cache: one more read after a transaction shows what the first one missed. */
const AFTER_TX_MS = 6_000;

type Fill = { id: number; run: number; amountIn: string; amountOut: string; tokenIn: string; tokenOut: string; tx: string; priced: boolean; eth: boolean };

const UNITS = { minutes: 60, hours: 3600, days: 86_400 } as const;
const field = "mt-1 block h-9 w-full rounded-md border border-line bg-bg px-2.5 text-[14px] text-text";

function when(ts: number, now: number): string {
  const d = ts - now;
  if (d <= 0) return "now";
  if (d < 3600) return `in ${Math.ceil(d / 60)} min`;
  if (d < 86_400) return `in ${(d / 3600).toFixed(1)} h`;
  return `in ${(d / 86_400).toFixed(1)} days`;
}
const every = (s: number) => (s % 86_400 === 0 ? `${s / 86_400} day${s === 86_400 ? "" : "s"}` : s % 3600 === 0 ? `${s / 3600} h` : `${Math.round(s / 60)} min`);

const day = (ts: number) => new Date(ts * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

/** A price order in the words of an order: what is paid, what comes back, and how far the price still has to move. */
function OrderCard({ rule: r, status, due, quoted, symbol, fmt, received, vaultAsset }: { rule: RuleJson; status: string; due: boolean; quoted?: string; symbol: (a: string) => string; fmt: (raw: string, a: string | null) => string; received: (raw: string, tokenOut: string, eth: boolean) => string; vaultAsset?: string }) {
  const side = orderSide(r.tokenIn, r.tokenOut, vaultAsset);
  const fill = r.history[0];
  const filled = r.runs >= r.maxRuns;
  const open = r.active && !filled && status !== "Expired";
  const gap = open && quoted ? priceGapPct(side, BigInt(quoted), BigInt(r.minOutPerRun)) : null;
  const out = r.unwrapEth ? "ETH" : symbol(r.tokenOut);
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-mono text-[11.5px] text-text-3">
            Order #{r.id} · {side === "buy" ? "Buy lower" : "Sell higher"}
          </p>
          <p className="mt-1 font-medium">{side === "buy" ? `Buy ${out}` : `Sell ${symbol(r.tokenIn)} for ${out}`}</p>
        </div>
        <span className={`rounded px-1.5 py-0.5 text-[12px] font-medium ${due ? "bg-accent-tint text-accent-ink" : "bg-raised text-text-2"}`}>{status}</span>
      </div>
      <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-[13px]">
        <dt className="text-text-3">You pay</dt>
        <dd className="num">{fmt(r.amountPerRun, r.tokenIn)}</dd>
        <dt className="text-text-3">{filled ? "You received" : "You receive"}</dt>
        <dd className="num">{fill ? received(fill.amountOut, r.tokenOut, r.unwrapEth) : filled ? "reading the transaction" : `at least ${received(r.minOutPerRun, r.tokenOut, r.unwrapEth)}`}</dd>
        {gap !== null && (
          <>
            <dt className="text-text-3">Price has to</dt>
            <dd className="num">{gap === 0 ? "move no further, it is at your price" : `${side === "buy" ? "fall" : "rise"} ${gap < 0.1 ? "less than 0.1" : gap.toFixed(1)}% from here`}</dd>
          </>
        )}
        {open && (
          <>
            <dt className="text-text-3">Open until</dt>
            <dd className="num">{day(r.expiry)}</dd>
          </>
        )}
        {fill && (
          <>
            <dt className="text-text-3">Transaction</dt>
            <dd>
              <a className="num text-accent hover:text-accent-ink" href={explorerTx(fill.tx)} target="_blank" rel="noreferrer">
                {short(fill.tx, 4)}
              </a>
            </dd>
          </>
        )}
      </dl>
    </>
  );
}

export function AutomationView({ tokens, automation, orders }: { tokens: Tok[]; automation: string; orders: { usdg: string; tokens: OrderToken[]; vaults: OrderVault[] } | null }) {
  const params = useSearchParams();
  const { account } = useWallet();
  const tok = useCallback((a: string | null) => (a ? tokens.find((t) => t.address.toLowerCase() === a.toLowerCase()) : undefined), [tokens]);
  const fmt = (raw: string, a: string | null) => {
    const t = tok(a);
    return t ? `${amount(raw, t.decimals, 6)} ${t.symbol}` : a ? `${raw} units of ${short(a, 4)}` : "a position";
  };

  const received = (raw: string, tokenOut: string, eth: boolean) => (eth ? `${amount(raw, 18, 6)} ETH` : fmt(raw, tokenOut === "0x0000000000000000000000000000000000000000" ? null : tokenOut));

  // ------------------------------------------------------------ your rules
  const [rules, setRules] = useState<RuleJson[] | null>(null);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [slots, setSlots] = useState<Slots | null>(null);
  const [rulesErr, setRulesErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const runner = useTxRunner();

  const [runnable, setRunnable] = useState<number[]>([]);
  const [quotes, setQuotes] = useState<Record<string, string>>({});
  const [missed, setMissed] = useState<number | null>(null);
  const [fills, setFills] = useState<Fill[]>([]);
  const [visible, setVisible] = useState(true);
  // What was already on screen for this wallet, so only a run that happens while the page is open is announced.
  const seen = useRef<{ owner: string; runs: Set<string>; open: boolean; tick: number } | null>(null);

  useEffect(() => {
    const sync = () => setVisible(document.visibilityState === "visible");
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);

  useEffect(() => {
    setRules(null);
    setSlots(null);
    setRunnable([]);
    setQuotes({});
    setMissed(null);
    setFills([]);
    setRulesErr(null);
    seen.current = null;
  }, [account]);

  // Reads the list, then again every POLL_MS while an order is open. A hidden tab reads nothing until it is back.
  useEffect(() => {
    if (!account || (!visible && seen.current?.owner === account)) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      const afterTx = tick > 0 && seen.current?.tick !== tick;
      try {
        const r = await fetch(`/api/v1/automation/rules?owner=${account}`);
        const j = await r.json();
        if (!r.ok) throw new Error(j?.error?.message ?? "Rules could not be read.");
        if (!live) return;
        const list = j.rules as RuleJson[];
        const prev = seen.current?.owner === account ? seen.current : null;
        const runs = new Set(list.flatMap((x) => x.history.map((h) => `${x.id}:${h.run}`)));
        if (prev) {
          const fresh = list.flatMap((x) => x.history.filter((h) => !prev.runs.has(`${x.id}:${h.run}`)).map((h) => ({ id: x.id, run: h.run, amountIn: h.amountIn, amountOut: h.amountOut, tokenIn: x.tokenIn, tokenOut: x.tokenOut, tx: h.tx, priced: isPriceOrder(x as never), eth: x.unwrapEth })));
          if (fresh.length) setFills((cur) => [...fresh, ...cur].slice(0, 5));
          for (const k of prev.runs) runs.add(k);
        }
        // a run the contract counts but whose event has not been read yet keeps the list reading until it shows
        const open = list.some((x) => isOpenRule(x, j.now) || x.history.length < x.runs);
        seen.current = { owner: account, runs, open, tick };
        setRules(list);
        setSlots(j.slots ?? null);
        setRunnable(j.runnable ?? []);
        setQuotes(j.quotes ?? {});
        setNow(j.now);
        setRulesErr(null);
      } catch (e) {
        if (!live) return;
        setRulesErr((e as Error).message);
      }
      const wait = afterTx ? AFTER_TX_MS : seen.current?.open ? POLL_MS : 0;
      if (wait && document.visibilityState === "visible") timer = setTimeout(() => void load(), wait);
    };
    void load();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [account, tick, visible]);

  useEffect(() => {
    const t = setInterval(() => setNow((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);

  // ------------------------------------------------------------ new rule
  // Saved workflows live in this browser's storage: read them after mount so server and client render the same.
  const [saved, setSaved] = useState<ReturnType<typeof loadSaved>>([]);
  const fromLink = useMemo(() => {
    const w = params.get("w");
    if (!w) return null;
    try {
      return fromShareLink(decodeShare(w) as WorkflowSpec);
    } catch {
      return null;
    }
  }, [params]);
  const [source, setSource] = useState<string>(fromLink ? "link" : "");
  useEffect(() => {
    const list = loadSaved();
    setSaved(list);
    setSource((cur) => cur || (list[0] ? `s:${list[0].key}` : ""));
  }, []);
  const wf: WorkflowSpec | null = source === "link" ? fromLink : saved.find((s) => `s:${s.key}` === source)?.wf ?? null;
  const [runs, setRuns] = useState(4);
  const [gap, setGap] = useState(1);
  const [unit, setUnit] = useState<keyof typeof UNITS>("days");
  const [days, setDays] = useState(30);
  const [floorPct, setFloorPct] = useState(98);
  const [prep, setPrep] = useState<Prepared | null>(null);
  const [preparing, setPreparing] = useState(false);
  const creator = useTxRunner();
  // a plan handed over from the composer opens its own form, otherwise orders come first
  const [kind, setKind] = useState<OrderKind | "plan">(orders && !fromLink ? "buy" : "plan");
  const pickKind = (k: OrderKind | "plan") => {
    setKind(k);
    setPrep(null);
    creator.reset();
  };

  const prepare = async (request: OrderRequest | null) => {
    if (!request || !account) return;
    setPreparing(true);
    setPrep(null);
    creator.reset();
    try {
      const r = await fetch("/api/v1/automation/prepare", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...request, user: account }),
      });
      setPrep(await r.json());
    } catch {
      setPrep({ ok: false, error: { message: "The rule could not be prepared. Try again shortly." } });
    } finally {
      setPreparing(false);
    }
  };

  const dep = { automation } as never;

  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_420px]">
      <section>
        <h2 className="display mb-4 text-[28px]">{orders ? "Your orders and rules" : "Your rules"}</h2>
        {orders && account && slots && (
          <p className="mb-4 text-[14px] text-text-2">
            Netrona&apos;s keeper runs <span className="num text-text">{slots.count}</span> open order{slots.count === 1 ? "" : "s"} for this wallet, oldest first, and checks {slots.count === 1 ? "it" : "them"} every{" "}
            <span className="num text-text">{slots.checkSec}</span> seconds{slots.checkSec === ORDER_CHECK_SEC.pass ? " with your Pass" : ""}. Each 200,000 NTR you hold adds one
            {slots.checkSec === ORDER_CHECK_SEC.pass ? (
              "."
            ) : (
              <>
                , and{" "}
                <Link href="/pass" className="text-accent hover:text-accent-ink">
                  Netrona Pass
                </Link>{" "}
                checks every {ORDER_CHECK_SEC.pass} seconds.
              </>
            )}
          </p>
        )}
        {fills.length > 0 && (
          <ul className="mb-3 space-y-2" role="status">
            {fills.map((f) => (
              <li key={f.tx + f.id} className="rounded-xl border border-line-strong bg-accent-tint px-4 py-3 text-[14px] text-accent-ink">
                {f.priced ? `Order #${f.id} filled` : `Run ${f.run} of rule #${f.id} done`}: you received <span className="num font-medium">{received(f.amountOut, f.tokenOut, f.eth)}</span>.{" "}
                <a className="underline" href={explorerTx(f.tx)} target="_blank" rel="noreferrer">
                  View transaction
                </a>
              </li>
            ))}
          </ul>
        )}
        {!account ? (
          <div className="rounded-xl border border-line bg-card p-6 text-[14px] text-text-2">
            <p className="mb-3">Connect a wallet to see and manage your rules.</p>
            <ConnectButton />
          </div>
        ) : rulesErr ? (
          <p className="text-[14px] text-down">
            {rulesErr}{" "}
            <button className="underline" onClick={() => setTick((t) => t + 1)}>
              Retry
            </button>
          </p>
        ) : !rules ? (
          <div className="skeleton h-40" />
        ) : rules.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line-strong bg-card p-8 text-center text-[14px] text-text-2">No rules for this address yet.</div>
        ) : (
          <ul className="space-y-3">
            {rules.map((r) => {
              const due = r.active && r.runs < r.maxRuns && now >= r.dueAt && now <= r.expiry;
              const waiting = due && !!slots?.waiting.includes(r.id);
              const priced = isPriceOrder(r as never);
              const watching = due && !waiting && priced;
              const canRun = due && (!priced || runnable.includes(r.id));
              const status = waiting ? "Waiting for a slot" : watching ? "Open, watching the price" : !r.active ? (r.runs >= r.maxRuns ? (priced ? "Filled" : "Finished") : "Cancelled") : now > r.expiry ? "Expired" : due ? "Due now" : `Next run ${when(r.dueAt, now)}`;
              return (
                <li key={r.id} className="rounded-xl border border-line bg-card p-5">
                  {priced ? (
                    <OrderCard rule={r} status={status} due={due} quoted={quotes[r.id]} symbol={(a) => tok(a)?.symbol ?? short(a, 4)} fmt={fmt} received={received} vaultAsset={orders?.vaults.find((v) => v.address.toLowerCase() === r.tokenOut.toLowerCase())?.asset} />
                  ) : (
                    <>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="font-mono text-[11.5px] text-text-3">Rule #{r.id}</p>
                        <p className="mt-1 font-medium">
                          {fmt(r.amountPerRun, r.tokenIn)} into {r.tokenOut === "0x0000000000000000000000000000000000000000" ? "a position" : tok(r.tokenOut)?.symbol ?? short(r.tokenOut, 4)}
                          {r.maxRuns > 1 ? `, every ${every(r.interval)}` : ""}
                        </p>
                      </div>
                      <span className={`rounded px-1.5 py-0.5 text-[12px] font-medium ${due ? "bg-accent-tint text-accent-ink" : "bg-raised text-text-2"}`}>{status}</span>
                    </div>
                    <dl className="mt-3 grid grid-cols-2 gap-y-1 text-[12.5px] sm:grid-cols-4">
                      <dt className="text-text-3">Runs</dt>
                      <dd className="num">
                        {r.runs} of {r.maxRuns}
                      </dd>
                      <dt className="text-text-3">Minimum per run</dt>
                      <dd className="num">{r.tokenOut === "0x0000000000000000000000000000000000000000" ? "none" : fmt(r.minOutPerRun, r.tokenOut)}</dd>
                      <dt className="text-text-3">Ends</dt>
                      <dd className="num">{new Date(r.expiry * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</dd>
                      <dt className="text-text-3">Route</dt>
                      <dd>{r.steps.length} step{r.steps.length > 1 ? "s" : ""}</dd>
                    </dl>
                    {r.history.length > 0 && (
                      <ul className="mt-3 space-y-0.5 text-[12.5px] text-text-2">
                        {r.history.map((h) => (
                          <li key={h.tx}>
                            Run {h.run}: {fmt(h.amountIn, r.tokenIn)} → {fmt(h.amountOut, r.tokenOut === "0x0000000000000000000000000000000000000000" ? null : r.tokenOut)} ·{" "}
                            <a className="num text-accent hover:text-accent-ink" href={explorerTx(h.tx)} target="_blank" rel="noreferrer">
                              {short(h.tx, 4)}
                            </a>
                          </li>
                        ))}
                      </ul>
                    )}
                    </>
                  )}
                  {missed === r.id && r.active && <p className="mt-3 text-[12.5px] text-text-2">The run would not go through right now, so nothing was sent to your wallet. The order stays open.</p>}
                  {r.active && (
                    <div className="mt-4 flex flex-wrap gap-2">
                      {canRun && (
                        <button
                          disabled={runner.running}
                          onClick={async () => {
                            const steps = r.steps.map((s) => ({ ...s, minOut: BigInt(s.minOut) })) as never;
                            // the price can move between two reads: ask the chain again before asking for a signature
                            setMissed(null);
                            if (priced && !(await canRunRule(browserClient(), dep, { id: r.id, steps }, account))) {
                              setMissed(r.id);
                              setRunnable((cur) => cur.filter((id) => id !== r.id));
                              return;
                            }
                            if (await runner.run([{ label: `Run ${priced ? "order" : "rule"} #${r.id} now`, ...runRuleTx(dep, { id: r.id, steps }) }])) setTick((t) => t + 1);
                          }}
                          className="h-8 rounded-md bg-accent px-3 text-[13px] font-medium text-on-accent hover:bg-accent-ink disabled:opacity-50"
                        >
                          Run now
                        </button>
                      )}
                      <button
                        disabled={runner.running}
                        onClick={async () => {
                          const txs = cancelRuleTxs(dep, { id: r.id, tokenIn: r.tokenIn as never }, openBudget(rules as never, r.tokenIn, now, r.id));
                          if (await runner.run(priced ? txs.map((t, i) => (i === 0 ? { ...t, label: "Cancel the order" } : t)) : txs)) setTick((t) => t + 1);
                        }}
                        className="h-8 rounded-md border border-line-strong px-3 text-[13px] text-text-2 hover:text-text disabled:opacity-50"
                      >
                        {openBudget(rules as never, r.tokenIn, now, r.id) > 0n ? "Cancel and lower the allowance" : "Cancel and clear the allowance"}
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <TxList txs={runner.txs} />
        <p className="mt-4 text-[12.5px] text-text-3">
          Rules live in{" "}
          <a className="num text-accent hover:text-accent-ink" href={explorerAddress(automation)} target="_blank" rel="noreferrer">
            {short(automation, 4)}
          </a>
          . A due run can be sent by anyone, you included. It can only do what the rule fixes, and the output always goes to you.
        </p>
      </section>

      <section className="rounded-2xl border border-line bg-card p-5">
        <h2 className="display mb-1 text-[24px]">{orders ? "New order" : "New rule"}</h2>
        {orders && (
          <div className="mt-3 grid grid-cols-2 gap-1" role="group" aria-label="Kind of order">
            {KINDS.map(([k, label]) => (
              <button key={k} type="button" onClick={() => pickKind(k)} aria-pressed={kind === k} className={`min-h-9 rounded-md border px-2 text-[13px] transition-colors ${kind === k ? "border-accent bg-accent-tint text-accent-ink" : "border-line text-text-2 hover:bg-raised"}`}>
                {label}
              </button>
            ))}
          </div>
        )}
        {orders && kind !== "plan" && (
          <>
            <OrderForm key={kind} kind={kind} tokens={orders.tokens} vaults={orders.vaults} usdg={orders.usdg} busy={preparing} ready={!!account} onQuote={(r) => void prepare(r)} />
            {!account && (
              <div className="mt-4">
                <ConnectButton />
              </div>
            )}
          </>
        )}
        {kind === "plan" && (
        <div className={orders ? "mt-5" : ""}>
        <p className="text-[13px] text-text-2">
          Pick a workflow from the{" "}
          <Link href="/composer" className="text-accent hover:text-accent-ink">
            composer
          </Link>
          . Its input amount is spent on every run, along the same route.
        </p>
        <label className="mt-4 block text-[12px] text-text-3">
          Workflow
          <select value={source} onChange={(e) => setSource(e.target.value)} className={field}>
            {!fromLink && !saved.length && <option value="">Save a workflow in the composer first</option>}
            {fromLink && <option value="link">{fromLink.name} (from the composer)</option>}
            {saved.map((s) => (
              <option key={s.key} value={`s:${s.key}`}>
                {s.wf.name}
              </option>
            ))}
          </select>
        </label>
        {wf && (
          <p className="mt-1 text-[12px] text-text-3">
            Per run: {wf.input.amount} {tok(wf.input.token)?.symbol ?? (wf.input.token === "0x0000000000000000000000000000000000000000" ? "WETH (wrapped ETH)" : short(wf.input.token, 4))}
          </p>
        )}
        <div className="mt-3 grid grid-cols-2 gap-3">
          <label className="block text-[12px] text-text-3">
            Runs
            <input type="number" min={1} max={1000} value={runs} onChange={(e) => setRuns(Math.max(1, Math.min(1000, Number(e.target.value) || 1)))} className={field} />
          </label>
          <label className="block text-[12px] text-text-3">
            Ends after (days)
            <input type="number" min={1} max={365} value={days} onChange={(e) => setDays(Math.max(1, Math.min(365, Number(e.target.value) || 1)))} className={field} />
          </label>
          <label className="block text-[12px] text-text-3">
            Every
            <input type="number" min={1} value={gap} onChange={(e) => setGap(Math.max(1, Number(e.target.value) || 1))} className={field} disabled={runs === 1} />
          </label>
          <label className="block text-[12px] text-text-3">
            Unit
            <select value={unit} onChange={(e) => setUnit(e.target.value as keyof typeof UNITS)} className={field} disabled={runs === 1}>
              <option value="minutes">minutes</option>
              <option value="hours">hours</option>
              <option value="days">days</option>
            </select>
          </label>
        </div>
        <label className="mt-3 block text-[12px] text-text-3">
          Minimum per run: {floorPct}% of today&apos;s quote
          <input type="range" min={80} max={100} step={0.5} value={floorPct} onChange={(e) => setFloorPct(Number(e.target.value))} className="mt-2 block w-full accent-accent" />
          <span className="mt-1 block text-[11.5px]">A run that would return less reverts and spends nothing. This is your price limit.</span>
        </label>
        <div className="mt-4">
          {account ? (
            <button onClick={() => void prepare(wf && { workflow: wf, runs, intervalMinutes: (gap * UNITS[unit]) / 60, expiryDays: days, floorBps: Math.round(floorPct * 100) })} disabled={!wf || preparing} className="h-9 w-full rounded-lg bg-ink text-[14px] font-medium text-ink-text hover:bg-ink-3 disabled:opacity-50">
              {preparing ? "Quoting the route…" : "Quote the rule"}
            </button>
          ) : (
            <ConnectButton />
          )}
        </div>
        </div>
        )}

        {prep && !prep.ok && (
          <ul className="mt-3 space-y-1 text-[13px] text-down">
            {(prep.issues?.filter((i) => i.level === "error") ?? []).map((i, k) => (
              <li key={k}>{i.message}</li>
            ))}
            {prep.error && <li>{prep.error.message}</li>}
          </ul>
        )}
        {prep?.ok && prep.rule && (
          <div className="mt-4 rounded-xl border border-line bg-bg p-4 text-[13px]">
            <ol className="space-y-0.5 text-text-2">
              {prep.rule.steps.map((s, i) => (
                <li key={i}>
                  {i + 1}. {s}
                </li>
              ))}
            </ol>
            <dl className="mt-3 grid grid-cols-2 gap-y-1">
              <dt className="text-text-3">Per run</dt>
              <dd className="num">{fmt(prep.rule.amountPerRun, prep.rule.tokenIn)}</dd>
              <dt className="text-text-3">Approved budget</dt>
              <dd className="num">{fmt(prep.rule.budget, prep.rule.tokenIn)}</dd>
              <dt className="text-text-3">Today&apos;s quote per run</dt>
              <dd className="num">{prep.rule.tokenOut ? fmt(prep.rule.quotedOutPerRun, prep.rule.tokenOut) : "a position"}</dd>
              <dt className="text-text-3">Minimum per run</dt>
              <dd className="num">{prep.rule.tokenOut ? fmt(prep.rule.minOutPerRun, prep.rule.tokenOut) : "none"}</dd>
              <dt className="text-text-3">Netrona fee</dt>
              <dd className="num">{(prep.rule.feeBps / 100).toFixed(2)}% per run</dd>
              <dt className="text-text-3">Schedule</dt>
              <dd>
                {prep.rule.runs} run{prep.rule.runs > 1 ? "s" : ""}
                {prep.rule.runs > 1 ? `, every ${every(prep.rule.intervalSeconds)}` : ""}, until {new Date(prep.rule.expiry * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
              </dd>
            </dl>
            {BigInt(prep.rule.minOutPerRun) > BigInt(prep.rule.quotedOutPerRun) && <p className="mt-3 text-[12.5px] text-text-2">The order opens once you sign and waits for that minimum.</p>}
            {prep.warnings?.map((w, i) => (
              <p key={i} className="mt-2 text-[12px] text-warn">
                {w}
              </p>
            ))}
            <button
              disabled={creator.running}
              onClick={async () => {
                if (await creator.run(prep.txs!)) {
                  setPrep(null);
                  setTick((t) => t + 1);
                }
              }}
              className="mt-4 h-9 w-full rounded-lg bg-accent text-[14px] font-medium text-on-accent hover:bg-accent-ink disabled:opacity-50"
            >
              {creator.running ? "Waiting for your wallet…" : `Sign ${prep.txs!.length} transaction${prep.txs!.length > 1 ? "s" : ""}`}
            </button>
            <TxList txs={creator.txs} />
          </div>
        )}
      </section>
    </div>
  );
}
