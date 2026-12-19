import { zeroAddress, type Address } from "viem";
import { tokenBySymbol } from "./tokens";
import type { Registry } from "./types";
import { SPEC_VERSION, type WorkflowSpec } from "./workflow";
import { CHAIN_ID } from "./chain";

/**
 * Intent engine (brief §6): turns a goal into a workflow spec. Structured intents are exact; the text parser
 * understands a small, predictable grammar and says what it could not read instead of guessing.
 */
export type Intent =
  | { kind: "convert"; from: Address; to: Address; amount: string }
  | { kind: "convert-and-deposit"; from: Address; amount: string; vault: Address }
  | { kind: "convert-and-lend"; from: Address; amount: string; market: `0x${string}` }
  | { kind: "allocate"; from: Address; amount: string; targets: Array<{ shareBps: number; vault?: Address; market?: `0x${string}`; token?: Address }> }
  | { kind: "exit-vault"; vault: Address; shares: string; to: Address };

export function intentToWorkflow(reg: Registry, it: Intent, name?: string): WorkflowSpec {
  const base = { spec: SPEC_VERSION, chainId: CHAIN_ID, settings: { slippageBps: 50, deadlineMinutes: 20, mode: "auto" as const }, meta: { version: 1, createdAt: new Date().toISOString() } };
  const assetOf = (vault: Address) => reg.markets.find((m) => m.address?.toLowerCase() === vault.toLowerCase())?.tokens[0];
  const loanOf = (id: string) => reg.markets.find((m) => m.id.toLowerCase() === id.toLowerCase())?.params.loanToken as Address | undefined;
  const swapIfNeeded = (from: Address, to: Address | undefined, i: string) =>
    to && from.toLowerCase() !== to.toLowerCase() && !(from === zeroAddress && to.toLowerCase() === "0x0bd7d308f8e1639fab988df18a8011f41eacad73")
      ? [{ id: `swap-${i}`, action: "swap" as const, tokenOut: to, via: "best" as const }]
      : [];

  switch (it.kind) {
    case "convert":
      return { ...base, name: name ?? "Convert", input: { token: it.from, amount: it.amount }, branches: [{ shareBps: 10_000, steps: [{ id: "swap-1", action: "swap", tokenOut: it.to, via: "best" }] }] };
    case "convert-and-deposit":
      return { ...base, name: name ?? "Convert and deposit", input: { token: it.from, amount: it.amount }, branches: [{ shareBps: 10_000, steps: [...swapIfNeeded(it.from, assetOf(it.vault), "1"), { id: "deposit-1", action: "deposit", vault: it.vault }] }] };
    case "convert-and-lend":
      return { ...base, name: name ?? "Convert and lend", input: { token: it.from, amount: it.amount }, branches: [{ shareBps: 10_000, steps: [...swapIfNeeded(it.from, loanOf(it.market), "1"), { id: "supply-1", action: "supply", market: it.market }] }] };
    case "allocate":
      return {
        ...base,
        name: name ?? "Allocate",
        input: { token: it.from, amount: it.amount },
        branches: it.targets.map((t, i) => {
          if (t.vault) return { shareBps: t.shareBps, steps: [...swapIfNeeded(it.from, assetOf(t.vault), `${i}`), { id: `deposit-${i}`, action: "deposit" as const, vault: t.vault }] };
          if (t.market) return { shareBps: t.shareBps, steps: [...swapIfNeeded(it.from, loanOf(t.market), `${i}`), { id: `supply-${i}`, action: "supply" as const, market: t.market }] };
          return { shareBps: t.shareBps, steps: [{ id: `swap-${i}`, action: "swap" as const, tokenOut: t.token!, via: "best" as const }] };
        }),
      };
    case "exit-vault":
      return { ...base, name: name ?? "Exit vault", input: { token: it.vault, amount: it.shares }, branches: [{ shareBps: 10_000, steps: [{ id: "withdraw-1", action: "withdraw", vault: it.vault }, ...swapIfNeeded(assetOf(it.vault) ?? it.to, it.to, "1")] }] };
  }
}

/**
 * Text intents, e.g. "convert 100 USDG to TSLA", "swap 0.1 ETH for USDG", "deposit 50 USDG into <vault address>",
 * "lend 25 USDG in <market id>". Returns the intent or the reason it could not be read.
 */
export function parseIntent(text: string): { intent?: Intent; error?: string } {
  const t = text.trim().replace(/\s+/g, " ");
  const tok = (s: string) => (s.toUpperCase() === "ETH" ? (zeroAddress as Address) : tokenBySymbol(s)?.address);
  let m = t.match(/^(?:convert|swap|buy with|exchange) ([\d.]+) ([A-Za-z]+) (?:to|for|into) ([A-Za-z]+)$/i);
  if (m) {
    const from = tok(m[2]!);
    const to = tok(m[3]!);
    if (!from || !to) return { error: `Unknown token ${!from ? m[2] : m[3]}. Use a listed symbol.` };
    return { intent: { kind: "convert", from, to, amount: m[1]! } };
  }
  m = t.match(/^(?:deposit|put) ([\d.]+) ([A-Za-z]+) (?:into|in) (0x[0-9a-fA-F]{40})$/i);
  if (m) {
    const from = tok(m[2]!);
    if (!from) return { error: `Unknown token ${m[2]}.` };
    return { intent: { kind: "convert-and-deposit", from, amount: m[1]!, vault: m[3] as Address } };
  }
  m = t.match(/^(?:lend|supply) ([\d.]+) ([A-Za-z]+) (?:into|in|to) (0x[0-9a-fA-F]{64})$/i);
  if (m) {
    const from = tok(m[2]!);
    if (!from) return { error: `Unknown token ${m[2]}.` };
    return { intent: { kind: "convert-and-lend", from, amount: m[1]!, market: m[3] as `0x${string}` } };
  }
  return { error: 'Try "convert 100 USDG to TSLA", "deposit 50 USDG into 0x…vault" or "lend 25 USDG in 0x…market".' };
}
