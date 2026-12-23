"use client";

import { useState } from "react";
import Link from "next/link";
import type { WorkflowSpec } from "@netrona/sdk";
import { Arrow } from "@/components/brand";
import { keyHeader, useAccessKey } from "@/components/ntr/access-key";
import { flags } from "@/lib/config";
import { WorkflowSteps } from "./workflow-steps";

type Result = { ok: boolean; workflow?: WorkflowSpec; issues?: Array<{ level: string; message: string }>; note?: string; composer?: string; error?: { message: string } };

const EXAMPLES = ["Put 500 USDG in the Steakhouse USDG vault", "Split 1000 USDG: 60% into ETH, 40% into the Yearn USDG vault", "Swap 0.2 ETH to USDG and deposit it in a curated USDG vault"];

export function SayView({ maxChars, available }: { maxChars: number; available: boolean }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Result | null>(null);
  const access = useAccessKey();

  async function send() {
    setBusy(true);
    setRes(null);
    try {
      const r = await fetch("/api/v1/say", { method: "POST", headers: { "content-type": "application/json", ...(flags.ntr ? keyHeader() : {}) }, body: JSON.stringify({ text }) });
      setRes((await r.json()) as Result);
    } catch {
      setRes({ ok: false, error: { message: "The request did not reach Netrona. Check your connection and try again." } });
    } finally {
      setBusy(false);
    }
  }

  if (!available) {
    return (
      <div className="rounded-2xl border border-line bg-card p-8">
        <p className="font-medium">Say it, build it is unavailable right now.</p>
        <p className="mt-1 text-[14px] text-text-2">
          Build the same workflow by hand in the{" "}
          <Link href="/composer" className="text-accent hover:text-accent-ink">
            composer
          </Link>
          .
        </p>
      </div>
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
      <div className="rounded-2xl border border-line bg-card p-6 sm:p-7">
        <label htmlFor="plan" className="eyebrow">
          Your plan
        </label>
        <textarea
          id="plan"
          value={text}
          maxLength={maxChars}
          onChange={(e) => setText(e.target.value)}
          rows={5}
          placeholder="Put 500 USDG in the best curated USDG vault"
          className="mt-3 block w-full resize-y rounded-md border border-line bg-bg p-3 text-[15px] text-text"
        />
        <div className="mt-2 flex items-center justify-between text-[12px] text-text-3">
          <span>Only these words are sent. No wallet address.</span>
          <span className="num">
            {text.length}/{maxChars}
          </span>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          {EXAMPLES.map((e) => (
            <button key={e} type="button" onClick={() => setText(e)} className="rounded-sm border border-line px-2 py-1 text-left text-[12.5px] text-text-2 hover:border-line-strong hover:text-text">
              {e}
            </button>
          ))}
        </div>
        <button type="button" onClick={send} disabled={busy || text.trim().length < 4} className="btn btn-primary mt-6 w-full sm:w-auto">
          {busy ? "Building…" : "Build the workflow"}
        </button>
        {flags.ntr && !access.key && (
          <p className="mt-4 text-[13px] text-text-3">
            Holding NTR opens more drafts a day.{" "}
            <Link href="/pass#key" className="text-accent hover:text-accent-ink">
              Sign in with your wallet
            </Link>
          </p>
        )}
      </div>

      <div className="rounded-2xl border border-line bg-card p-6 sm:p-7" aria-live="polite">
        <p className="eyebrow mb-4">Draft</p>
        {busy && <div className="skeleton h-40 w-full rounded-md" />}
        {!busy && !res && <p className="text-[14px] text-text-2">The workflow appears here. You review it, simulate it and sign it in the composer.</p>}
        {!busy && res?.error && <p className="text-[14px] text-down">{res.error.message}</p>}
        {!busy && res && !res.error && !res.ok && (
          <div className="text-[14px]">
            <p className="text-text">{res.note || "That plan cannot be built from Netrona's lists."}</p>
            {res.issues?.length ? (
              <ul className="mt-3 list-disc space-y-1 pl-5 text-text-2">
                {res.issues.map((i, k) => (
                  <li key={k}>{i.message}</li>
                ))}
              </ul>
            ) : null}
          </div>
        )}
        {!busy && res?.ok && res.workflow && (
          <div>
            <p className="mb-4 text-[15px] font-medium">{res.workflow.name}</p>
            <WorkflowSteps wf={res.workflow} />
            {res.note && <p className="mt-4 text-[13px] text-text-2">{res.note}</p>}
            <Link href={res.composer!} className="btn btn-dark btn-sm mt-6">
              Review and simulate in the composer <Arrow />
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
