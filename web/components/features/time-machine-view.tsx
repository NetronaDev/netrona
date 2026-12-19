"use client";

import { useEffect, useState } from "react";
import { decodeShare, fromShareLink, type WorkflowSpec } from "@netrona/sdk";
import { BacktestChart, type ChartPoint } from "./chart";
import { WorkflowSteps } from "./workflow-steps";
import { loadSaved } from "@/components/composer/model";

type Run = { ok: boolean; error?: string | { message: string }; issues?: Array<{ message: string }>; from?: string; to?: string; points: ChartPoint[]; startValue: number; endStrategy: number; endHold: number; strategyReturnPct: number; holdReturnPct: number; costs: number; assumptions: string[] };
type Summary = { from: string | null; to: string | null; days: number; builtAt: string };

const pctTxt = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;

export function TimeMachineView({ sample }: { sample: WorkflowSpec | null }) {
  const [saved, setSaved] = useState<Array<{ name: string; wf: WorkflowSpec }>>([]);
  const [wf, setWf] = useState<WorkflowSpec | null>(sample);
  const [link, setLink] = useState("");
  const [from, setFrom] = useState("");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    try {
      setSaved(loadSaved().map((s) => ({ name: s.wf.name, wf: s.wf })));
    } catch {
      /* nothing saved */
    }
    fetch("/api/v1/time-machine")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then(setSummary)
      .catch(() => setErr("The history could not be loaded. Try again shortly."));
  }, []);

  function useLink() {
    try {
      const raw = link.trim();
      const code = raw.includes("w=") ? new URL(raw, location.origin).searchParams.get("w") ?? "" : raw;
      setWf(fromShareLink(decodeShare(code) as WorkflowSpec));
      setErr(null);
    } catch {
      setErr("That link could not be read. Paste a Netrona workflow link.");
    }
  }

  async function go() {
    if (!wf) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch("/api/v1/time-machine", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ workflow: wf, from: from || undefined }) });
      const j = (await r.json()) as Run;
      if (!j.ok) {
        const msg = typeof j.error === "string" ? j.error : j.error?.message ?? j.issues?.map((i) => i.message).join(" ") ?? "This workflow cannot be run here.";
        setErr(msg);
        setRun(null);
      } else setRun(j);
    } catch {
      setErr("The run did not reach Netrona. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[0.9fr_1.1fr]">
      <div className="rounded-2xl border border-line bg-card p-6 sm:p-7">
        <p className="eyebrow mb-4">Workflow</p>
        {saved.length > 0 && (
          <label className="block text-[13px] text-text-2">
            Saved in this browser
            <select className="mt-1 block h-9 w-full rounded-md border border-line bg-bg px-2.5 text-[14px] text-text" onChange={(e) => setWf(saved[Number(e.target.value)]?.wf ?? sample)} defaultValue="">
              <option value="">Sample workflow</option>
              {saved.map((s, i) => (
                <option key={i} value={i}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="mt-4 block text-[13px] text-text-2">
          Or paste a workflow link
          <div className="mt-1 flex gap-2">
            <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://…/composer?w=…" className="block h-9 w-full min-w-0 rounded-md border border-line bg-bg px-2.5 text-[14px] text-text" />
            <button type="button" onClick={useLink} disabled={!link.trim()} className="btn btn-secondary btn-sm shrink-0">
              Use
            </button>
          </div>
        </label>
        {summary && (
          <label className="mt-4 block text-[13px] text-text-2">
            Start date ({summary.from} to {summary.to})
            <input type="date" min={summary.from ?? undefined} max={summary.to ?? undefined} value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1 block h-9 w-full rounded-md border border-line bg-bg px-2.5 text-[14px] text-text" />
          </label>
        )}
        <div className="mt-6">{wf ? <WorkflowSteps wf={wf} /> : <p className="text-[14px] text-text-2">Pick a workflow.</p>}</div>
        <button type="button" onClick={go} disabled={!wf || busy} className="btn btn-primary mt-6 w-full sm:w-auto">
          {busy ? "Running…" : "Run it through the past"}
        </button>
      </div>

      <div className="rounded-2xl border border-line bg-card p-6 sm:p-7" aria-live="polite">
        <p className="eyebrow mb-4">Result</p>
        {err && <p className="text-[14px] text-down">{err}</p>}
        {busy && <div className="skeleton h-56 w-full rounded-md" />}
        {!busy && !run && !err && <p className="text-[14px] text-text-2">The chart compares the workflow with holding the starting token, day by day.</p>}
        {!busy && run && (
          <div>
            <BacktestChart points={run.points} />
            <dl className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-md border border-line bg-line text-[13px] sm:grid-cols-4">
              {[
                ["Workflow", pctTxt(run.strategyReturnPct)],
                ["Hold", pctTxt(run.holdReturnPct)],
                ["Start value", `${run.startValue.toFixed(2)} USDG`],
                ["Costs at start", `${run.costs.toFixed(2)} USDG`],
              ].map(([k, v]) => (
                <div key={k} className="bg-bg p-3">
                  <dt className="text-text-3">{k}</dt>
                  <dd className="num mt-0.5 text-text">{v}</dd>
                </div>
              ))}
            </dl>
            <p className="eyebrow mt-6 mb-2">Assumptions</p>
            <ul className="list-disc space-y-1 pl-5 text-[13px] text-text-2">
              {run.assumptions.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
