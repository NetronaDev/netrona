"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { cancelRuleTxs, decodeShare, fromShareLink, explorerAddress, explorerTx, runRuleTx, type Rule, type WorkflowSpec } from "@netrona/sdk";
import { useWallet } from "./wallet";
import { ConnectButton } from "./connect";
import { TxList, useTxRunner, type RunTx } from "./tx-runner";
import { loadSaved } from "./composer/model";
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

export function AutomationView({ tokens, automation }: { tokens: Tok[]; automation: string }) {
  const params = useSearchParams();
  const { account } = useWallet();
  const tok = useCallback((a: string | null) => (a ? tokens.find((t) => t.address.toLowerCase() === a.toLowerCase()) : undefined), [tokens]);
  const fmt = (raw: string, a: string | null) => {
    const t = tok(a);
    return t ? `${amount(raw, t.decimals, 6)} ${t.symbol}` : a ? `${raw} units of ${short(a, 4)}` : "a position";
  };

  // ------------------------------------------------------------ your rules
  const [rules, setRules] = useState<RuleJson[] | null>(null);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [rulesErr, setRulesErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const runner = useTxRunner();

  useEffect(() => {
    if (!account) return;
    let live = true;
    setRulesErr(null);
    fetch(`/api/v1/automation/rules?owner=${account}`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j?.error?.message ?? "Rules could not be read.");
        if (live) {
          setRules(j.rules);
          setNow(j.now);
        }
      })
      .catch((e) => live && setRulesErr((e as Error).message));
    return () => {
      live = false;
    };
  }, [account, tick]);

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

  const prepare = async () => {
    if (!wf || !account) return;
    setPreparing(true);
    setPrep(null);
    creator.reset();
    try {
      const r = await fetch("/api/v1/automation/prepare", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workflow: wf, user: account, runs, intervalMinutes: (gap * UNITS[unit]) / 60, expiryDays: days, floorBps: Math.round(floorPct * 100) }),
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
        <h2 className="display mb-4 text-[28px]">Your rules</h2>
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
              const status = !r.active ? (r.runs >= r.maxRuns ? "Finished" : "Cancelled") : now > r.expiry ? "Expired" : due ? "Due now" : `Next run ${when(r.dueAt, now)}`;
              return (
                <li key={r.id} className="rounded-xl border border-line bg-card p-5">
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
                  {r.active && (
                    <div className="mt-4 flex flex-wrap gap-2">
                      {due && (
                        <button
                          disabled={runner.running}
                          onClick={async () => {
                            const steps = r.steps.map((s) => ({ ...s, minOut: BigInt(s.minOut) })) as never;
                            if (await runner.run([{ label: `Run rule #${r.id} now`, ...runRuleTx(dep, { id: r.id, steps }) }])) setTick((t) => t + 1);
                          }}
                          className="h-8 rounded-md bg-accent px-3 text-[13px] font-medium text-on-accent hover:bg-accent-ink disabled:opacity-50"
                        >
                          Run now
                        </button>
                      )}
                      <button
                        disabled={runner.running}
                        onClick={async () => {
                          if (await runner.run(cancelRuleTxs(dep, { id: r.id, tokenIn: r.tokenIn as never }))) setTick((t) => t + 1);
                        }}
                        className="h-8 rounded-md border border-line-strong px-3 text-[13px] text-text-2 hover:text-text disabled:opacity-50"
                      >
                        Cancel and clear the allowance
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
        <h2 className="display mb-1 text-[24px]">New rule</h2>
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
            <button onClick={prepare} disabled={!wf || preparing} className="h-9 w-full rounded-lg bg-ink text-[14px] font-medium text-ink-text hover:bg-ink-3 disabled:opacity-50">
              {preparing ? "Quoting the route…" : "Quote the rule"}
            </button>
          ) : (
            <ConnectButton />
          )}
        </div>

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
