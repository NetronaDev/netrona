import { encodeFunctionData, type Address } from "viem";
import { erc20Abi } from "../abis";
import { createRuleTxs, type RouterStep, type RuleInput } from "../automation";
import type { Deployment } from "../deployments";
import type { TxRequest } from "../types";

/** A ladder is a handful of price orders on one token, each selling part of an amount at a higher price. */
export const LADDER_MAX_RUNGS = 4;
export const LADDER_MAX_GAIN_PCT = 900;

export type Rung = {
  /** share of the total amount, whole percent */
  percent: number;
  /** price above today's quote at which this part sells, percent */
  gainPct: number;
};

/** Why these rungs cannot be placed, or null. */
export function ladderProblem(rungs: Rung[]): string | null {
  if (rungs.length < 2 || rungs.length > LADDER_MAX_RUNGS) return `A ladder has 2 to ${LADDER_MAX_RUNGS} rungs.`;
  if (rungs.some((r) => !Number.isInteger(r.percent) || r.percent < 1)) return "Give every rung a whole percent of 1 or more.";
  const total = rungs.reduce((s, r) => s + r.percent, 0);
  if (total !== 100) return `The rungs add up to ${total}%. They have to add up to 100%.`;
  if (rungs.some((r) => !Number.isFinite(r.gainPct) || r.gainPct <= 0 || r.gainPct > LADDER_MAX_GAIN_PCT)) return `Each target is above today's price, up to ${LADDER_MAX_GAIN_PCT}%.`;
  if (rungs.some((r, i) => i > 0 && r.gainPct <= rungs[i - 1]!.gainPct)) return "Each target has to be higher than the one before it.";
  return null;
}

/** Amount of each rung; the last takes what rounding leaves, so the parts add up to the total exactly. */
export function rungAmounts(total: bigint, rungs: Rung[]): bigint[] {
  let used = 0n;
  return rungs.map((r, i) => {
    const a = i === rungs.length - 1 ? total - used : (total * BigInt(r.percent)) / 100n;
    used += a;
    return a;
  });
}

/**
 * One exact approval for the whole ladder (plus what the owner's other open rules on the token still need), then one
 * rule per rung, nearest target first, so the keeper's oldest-first order watches the next one to fill.
 */
export function ladderTxs(
  dep: Deployment,
  rules: Array<{ steps: RouterStep[]; input: RuleInput }>,
  currentAllowance: bigint,
  otherBudget: bigint,
): Array<TxRequest & { label: string; kind: "approval" | "action" }> {
  if (!dep.automation) throw new Error("Netrona Automation is not deployed on this network.");
  const budget = rules.reduce((s, r) => s + r.input.amountPerRun * BigInt(r.input.maxRuns), otherBudget);
  const txs: Array<TxRequest & { label: string; kind: "approval" | "action" }> = [];
  if (currentAllowance !== budget) {
    const token: Address = rules[0]!.steps[0]!.tokenIn;
    txs.push({ kind: "approval", label: otherBudget > 0n ? "Approve the exact budget of all your open orders" : "Approve exactly the ladder's total", to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [dep.automation, budget] }), value: 0n });
  }
  rules.forEach((r, i) => {
    const create = createRuleTxs(dep, r.steps, r.input, 0n).at(-1)!;
    txs.push({ ...create, label: `Create order ${i + 1} of ${rules.length}` });
  });
  return txs;
}
