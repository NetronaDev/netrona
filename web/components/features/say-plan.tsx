"use client";

import { useState } from "react";
import Link from "next/link";
import { coreToken, CURATED_VAULTS, encodeShare, type WorkflowSpec, type WorkflowStep } from "@netrona/sdk";
import { Arrow } from "@/components/brand";
import { ActionIcon, STROKE } from "@/components/icons";
import { TokenIcon } from "@/components/tokens";
import { PencilLine } from "lucide-react";
import { useSayBalance } from "./use-say-balance";

const vaultName = (a: string) => CURATED_VAULTS.vaults.find((v) => v.address.toLowerCase() === a.toLowerCase())?.name ?? `${a.slice(0, 6)}…${a.slice(-4)}`;
const symbolOf = (a: string) => coreToken(a)?.symbol ?? (/^0x0{40}$/i.test(a) ? "ETH" : null);
const VERB: Record<string, string> = { swap: "Swap to", deposit: "Deposit into", withdraw: "Withdraw from" };
/** One colour per branch, the same in the split bar and on its card. */
const SHARE_TONE = ["bg-accent", "bg-ink", "bg-accent-bright", "bg-text-3"];

function StepRow({ step }: { step: WorkflowStep }) {
  const token = step.action === "swap" && "tokenOut" in step ? symbolOf(step.tokenOut) : null;
  const name = token ?? ("vault" in step ? vaultName(step.vault) : "");
  return (
    <li className="flex items-center gap-3">
      <ActionIcon action={step.action} size={34} />
      <span className="min-w-0 flex-1">
        <span className="block text-[12px] text-text-3">{VERB[step.action] ?? step.action}</span>
        <span className="flex items-center gap-1.5 font-medium text-text">
          {token && <TokenIcon symbol={token} size={18} />}
          <span className="truncate">{name}</span>
        </span>
      </span>
      {step.action === "swap" && <span className="shrink-0 rounded bg-raised px-1.5 py-0.5 text-[11.5px] text-text-2">Best route</span>}
    </li>
  );
}

/** The drafted plan as a picture: what goes in (editable), how it splits, what each part does, and the way on. */
export function SayPlan({ workflow, note, onEdit }: { workflow: WorkflowSpec; note?: string; onEdit: () => void }) {
  const [amount, setAmount] = useState(workflow.input.amount);
  const valid = /^\d+(\.\d+)?$/.test(amount) && Number(amount) > 0;
  const input = symbolOf(workflow.input.token) ?? vaultName(workflow.input.token);
  const split = workflow.branches.length > 1;
  const balance = useSayBalance(workflow.input.token);
  const short = valid && balance.state === "ready" && Number(amount) > Number(balance.held);

  return (
    <section className="fade-in overflow-hidden rounded-2xl border border-line bg-card" aria-label="Drafted plan">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line p-5 sm:p-7">
        <div className="min-w-0">
          <p className="eyebrow mb-2">Your plan</p>
          <h2 className="text-[19px] font-semibold text-text">{workflow.name}</h2>
        </div>
        <div>
          <label htmlFor="say-amount" className="mb-1.5 block text-[12px] text-text-3">
            You put in
          </label>
          <span className={`flex items-center gap-2 rounded-lg border bg-bg px-3 py-2 ${valid ? "border-line" : "border-down"}`}>
            <TokenIcon symbol={input} size={24} />
            <input
              id="say-amount"
              value={amount}
              inputMode="decimal"
              onChange={(e) => setAmount(e.target.value.replace(",", ".").trim())}
              aria-invalid={!valid}
              className="num w-28 bg-transparent text-right text-[20px] text-text outline-none"
            />
            <span className="text-[14px] font-medium text-text-2">{input}</span>
          </span>
          <p className="mt-1.5 flex min-h-6 items-center justify-end gap-2 text-[12px] text-text-3" aria-live="polite">
            {balance.state === "no-wallet" && "Connect your wallet to see your balance."}
            {balance.state === "reading" && "Reading your balance…"}
            {balance.state === "failed" && <span className="text-down">Your balance could not be read.</span>}
            {balance.state === "ready" && (
              <>
                <span>
                  Balance <span className="num text-text-2">{balance.held}</span> {input}
                </span>
                <button
                  type="button"
                  onClick={() => setAmount(balance.max)}
                  disabled={!(Number(balance.max) > 0)}
                  title={balance.native ? "Keeps some ETH for gas" : undefined}
                  className="rounded-md border border-line px-2 py-0.5 font-medium text-accent hover:border-accent disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Max
                </button>
              </>
            )}
          </p>
          {!valid && <p className="text-right text-[12px] text-down">Enter an amount above 0.</p>}
          {short && <p className="text-right text-[12px] text-warn">That is more than your balance.</p>}
        </div>
      </div>

      <div className="p-5 sm:p-7">
        {split && (
          <div className="mb-4 flex h-2 gap-0.5 overflow-hidden rounded-full" aria-hidden>
            {workflow.branches.map((b, i) => (
              <span key={i} className={SHARE_TONE[i % SHARE_TONE.length]} style={{ width: `${b.shareBps / 100}%` }} />
            ))}
          </div>
        )}
        <ol className={`grid gap-3 ${split ? "sm:grid-cols-2" : ""}`}>
          {workflow.branches.map((b, i) => (
            <li key={i} className="rounded-xl border border-line bg-bg p-4">
              {split && (
                <p className="mb-3 flex items-center gap-2 text-[13px] text-text-2">
                  <span className={`h-2 w-2 rounded-full ${SHARE_TONE[i % SHARE_TONE.length]}`} aria-hidden />
                  <span className="num font-medium text-text">{b.shareBps / 100}%</span> of the amount
                </p>
              )}
              <ul className="space-y-3">
                {b.steps.map((s) => (
                  <StepRow key={s.id} step={s} />
                ))}
              </ul>
            </li>
          ))}
        </ol>
        {note && <p className="mt-4 rounded-lg bg-raised px-3 py-2 text-[13px] text-text-2">{note}</p>}

        <div className="mt-6 flex flex-wrap items-center gap-3">
          {valid ? (
            <Link href={`/composer?w=${encodeShare({ ...workflow, input: { ...workflow.input, amount } })}`} className="btn btn-primary w-full justify-center sm:w-auto">
              Review and simulate <Arrow />
            </Link>
          ) : (
            <button type="button" disabled className="btn btn-primary w-full justify-center sm:w-auto">
              Review and simulate
            </button>
          )}
          <button type="button" onClick={onEdit} className="btn btn-secondary w-full justify-center sm:w-auto">
            <PencilLine size={16} strokeWidth={STROKE} /> Change the sentence
          </button>
          <p className="text-[12.5px] text-text-3">Nothing moves until you sign in your wallet.</p>
        </div>
      </div>
    </section>
  );
}
