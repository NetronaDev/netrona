"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUp, FlaskConical, MessageSquareText, PenLine } from "lucide-react";
import type { WorkflowSpec } from "@netrona/sdk";
import { ActionIcon, STROKE } from "@/components/icons";
import { keyHeader, useAccessKey } from "@/components/ntr/access-key";
import { flags } from "@/lib/config";
import { SayPlan } from "./say-plan";

type Result = { ok: boolean; workflow?: WorkflowSpec; issues?: Array<{ level: string; message: string }>; note?: string; error?: { message: string } };

const EXAMPLES = [
  { action: "swap", title: "Swap", text: "Swap 100 USDG to NVDA" },
  { action: "deposit", title: "Earn", text: "Put 500 USDG in the Steakhouse USDG vault" },
  { action: "condition", title: "Split", text: "Split 1000 USDG: 60% into ETH, 40% into the Yearn USDG vault" },
];

const HOW = [
  { icon: MessageSquareText, title: "Say it", text: "One sentence, any language." },
  { icon: FlaskConical, title: "Check it", text: "See every step, then simulate." },
  { icon: PenLine, title: "Sign it", text: "Your wallet, exact amounts." },
];

export function SayView({ maxChars, available }: { maxChars: number; available: boolean }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Result | null>(null);
  // a new answer gets a new key, so an amount typed into the last plan does not carry over
  const [round, setRound] = useState(0);
  const box = useRef<HTMLTextAreaElement>(null);
  const access = useAccessKey();
  const out = useRef<HTMLDivElement>(null);
  const ready = !busy && text.trim().length >= 4;

  async function send(plan: string) {
    if (busy || plan.trim().length < 4) return;
    setBusy(true);
    setRes(null);
    try {
      const r = await fetch("/api/v1/say", { method: "POST", headers: { "content-type": "application/json", ...(flags.ntr ? keyHeader() : {}) }, body: JSON.stringify({ text: plan }) });
      setRes((await r.json()) as Result);
    } catch {
      setRes({ ok: false, error: { message: "The request did not reach Netrona. Check your connection and try again." } });
    } finally {
      setRound((n) => n + 1);
      setBusy(false);
    }
  }

  // bring the answer into view: on a phone or a short window it lands below the fold
  useEffect(() => {
    if (round) out.current?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [round]);

  const edit = () => {
    box.current?.focus();
    box.current?.scrollIntoView({ block: "center" });
  };

  if (!available) {
    return (
      <div className="mx-auto max-w-[760px] rounded-2xl border border-line bg-card p-8">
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
    <div className="mx-auto max-w-[760px] space-y-5">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(text);
        }}
        className="rounded-2xl border border-line-strong bg-card shadow-card transition-colors focus-within:border-accent"
      >
        <label htmlFor="plan" className="sr-only">
          What do you want to do?
        </label>
        <textarea
          ref={box}
          id="plan"
          value={text}
          maxLength={maxChars}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send(text);
            }
          }}
          rows={3}
          placeholder="What do you want to do? Try: swap half my 200 USDG to TSLA"
          className="block w-full resize-none bg-transparent px-5 pt-5 text-[18px] text-text outline-none placeholder:text-text-3"
        />
        <div className="flex items-center justify-between gap-3 px-3 pb-3 pl-5">
          <p className="text-[12px] text-text-3">
            Only these words are sent. No wallet address.
            {text.length > maxChars * 0.7 && (
              <span className="num ml-2">
                {text.length}/{maxChars}
              </span>
            )}
          </p>
          <button type="submit" disabled={!ready} className="btn btn-primary shrink-0">
            {busy ? "Building…" : "Build plan"}
            <ArrowUp size={16} strokeWidth={2.25} aria-hidden />
          </button>
        </div>
      </form>

      <div ref={out} aria-live="polite" className="scroll-mt-20">
        {busy && (
          <div className="rounded-2xl border border-line bg-card p-5 sm:p-7">
            <p className="mb-4 text-[14px] text-text-2">Reading your sentence and checking it against listed tokens and vaults…</p>
            <div className="skeleton h-7 w-1/2 rounded-md" />
            <div className="skeleton mt-4 h-20 w-full rounded-xl" />
            <div className="skeleton mt-4 h-11 w-48 rounded-md" />
          </div>
        )}
        {!busy && res?.ok && res.workflow && <SayPlan key={round} workflow={res.workflow} note={res.note} onEdit={edit} />}
        {!busy && res && !res.ok && (
          <div className="fade-in rounded-2xl border border-line bg-card p-5 sm:p-7">
            <p className="font-medium text-text">{res.error ? "No plan this time" : "That one cannot be built here"}</p>
            <p className="mt-1.5 text-[14px] text-text-2">{res.error?.message ?? res.note ?? "Netrona can swap listed tokens and deposit into curated vaults."}</p>
            {res.issues?.length ? (
              <ul className="mt-3 list-disc space-y-1 pl-5 text-[14px] text-text-2">
                {res.issues.map((i, k) => (
                  <li key={k}>{i.message}</li>
                ))}
              </ul>
            ) : null}
            <div className="mt-5 flex flex-wrap gap-3">
              <button type="button" onClick={edit} className="btn btn-secondary btn-sm">
                Change the sentence
              </button>
              <Link href="/composer" className="btn btn-secondary btn-sm">
                Build it by hand
              </Link>
            </div>
          </div>
        )}
      </div>

      {!busy && !res?.ok && (
        <div>
          <p className="eyebrow mb-3">Or start with one of these</p>
          <ul className="stagger grid gap-3 sm:grid-cols-3">
            {EXAMPLES.map((e) => (
              <li key={e.title} className="flex">
                <button
                  type="button"
                  onClick={() => {
                    setText(e.text);
                    send(e.text);
                  }}
                  className="card-link flex w-full flex-col items-start gap-3 rounded-xl border border-line bg-card p-4 text-left"
                >
                  <span className="flex items-center gap-2 font-medium text-text">
                    <ActionIcon action={e.action} tone="accent" /> {e.title}
                  </span>
                  <span className="text-[13.5px] text-text-2">{e.text}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {!res && !busy && (
        <ol className="grid gap-4 border-t border-line pt-5 sm:grid-cols-3">
          {HOW.map(({ icon: Icon, title, text: line }, i) => (
            <li key={title} className="flex gap-3">
              <Icon size={20} strokeWidth={STROKE} className="mt-0.5 shrink-0 text-accent" aria-hidden />
              <span>
                <span className="block text-[14px] font-medium text-text">
                  {i + 1}. {title}
                </span>
                <span className="block text-[13px] text-text-2">{line}</span>
              </span>
            </li>
          ))}
        </ol>
      )}

      {flags.ntr && !access.key && (
        <p className="text-center text-[13px] text-text-3">
          Holding NTR opens more drafts a day.{" "}
          <Link href="/pass#key" className="text-accent hover:text-accent-ink">
            Sign in with your wallet
          </Link>
        </p>
      )}
    </div>
  );
}
