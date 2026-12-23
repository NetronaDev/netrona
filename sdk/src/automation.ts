import { decodeAbiParameters, decodeEventLog, encodeFunctionData, getAddress, keccak256, toHex, zeroAddress, type Address, type Hex, type PublicClient } from "viem";
import { adapterById } from "./adapters";
import { erc20Abi, netronaAutomationAbi } from "./abis";
import { scanLogs } from "./discovery/logs";
import type { Deployment } from "./deployments";
import type { ExecutionPlan } from "./planner";
import type { TxRequest } from "./types";

/**
 * Scoped automation through NetronaAutomation. A rule is a fixed route (the router steps of an atomic plan) plus
 * limits: amount per run, number of runs, time between runs, end date and a minimum output per run. Anyone may
 * trigger a due run; it can only do what the owner signed and always pays the owner.
 */

export type RouterStep = { adapter: Address; tokenIn: Address; tokenOut: Address; minOut: bigint; data: Hex };

export type RuleInput = {
  amountPerRun: bigint;
  /** price floor: the run reverts if the route returns less (0 only for routes that end in a position) */
  minOutPerRun: bigint;
  maxRuns: number;
  intervalSeconds: number;
  /** unix seconds; 0 = now */
  start: number;
  /** unix seconds */
  expiry: number;
  unwrapEth?: boolean;
};

export type Rule = {
  id: number;
  owner: Address;
  tokenIn: Address;
  tokenOut: Address;
  amountPerRun: bigint;
  minOutPerRun: bigint;
  maxRuns: number;
  runs: number;
  interval: number;
  start: number;
  expiry: number;
  lastRun: number;
  active: boolean;
  unwrapEth: boolean;
  steps: RouterStep[];
  /** unix seconds from which the next run may start */
  dueAt: number;
  createdBlock: number;
  history: Array<{ run: number; amountIn: bigint; amountOut: bigint; caller: Address; tx: Hex; block: number }>;
};

const STEP_TUPLE = {
  type: "tuple[]",
  components: [
    { name: "adapter", type: "address" },
    { name: "tokenIn", type: "address" },
    { name: "tokenOut", type: "address" },
    { name: "minOut", type: "uint256" },
    { name: "data", type: "bytes" },
  ],
} as const;

const TOPIC = {
  created: keccak256(toHex("RuleCreated(uint256,address,address,(address,uint256,uint256,uint32,uint32,uint64,uint64,bool),address,bytes)")),
  run: keccak256(toHex("RuleRun(uint256,address,uint32,uint256,uint256)")),
} as const;

/**
 * Router steps for a rule, from an atomic one-branch plan. Per-step minimums are zero because amounts differ per
 * run; the rule's minimum output per run protects the whole route.
 */
export function ruleStepsFromPlan(plan: ExecutionPlan, dep: Deployment): RouterStep[] {
  if (plan.mode !== "atomic") throw new Error("Automation runs through the Netrona router: the plan must be atomic.");
  if (plan.branches.length !== 1) throw new Error("Automate a workflow with one branch.");
  return plan.branches[0]!.legs.map((l) => {
    const adapter = dep.adapters[l.edge.adapterId];
    if (!adapter) throw new Error(`Adapter ${l.edge.adapterId} is not deployed on this network.`);
    return { adapter, tokenIn: l.edge.tokenIn, tokenOut: l.edge.tokenOut, minOut: 0n, data: adapterById(l.edge.adapterId)!.encodeRouterData(l.edge, l.market, { amountIn: l.amountIn, expectedOut: 0n, slippageBps: 0, extra: l.extra }) };
  });
}

/**
 * What the open rules of one owner may still spend of a token. One allowance covers all of them, so creating or
 * cancelling a rule sets it to exactly this sum and never touches the budget of another rule.
 */
export function openBudget(rules: ReadonlyArray<Pick<Rule, "id" | "tokenIn" | "active" | "runs" | "maxRuns" | "expiry" | "amountPerRun">>, tokenIn: string, nowSeconds: number, exceptId?: number): bigint {
  return rules
    .filter((r) => r.id !== exceptId && r.active && r.runs < r.maxRuns && nowSeconds <= r.expiry && r.tokenIn.toLowerCase() === tokenIn.toLowerCase())
    .reduce((sum, r) => sum + BigInt(r.amountPerRun) * BigInt(r.maxRuns - r.runs), 0n);
}

/** Approval for the exact budget (amount per run times runs, plus what the owner's other open rules still need), then the rule itself. */
export function createRuleTxs(dep: Deployment, steps: RouterStep[], r: RuleInput, currentAllowance: bigint, otherBudget = 0n): Array<TxRequest & { label: string; kind: "approval" | "action" }> {
  if (!dep.automation) throw new Error("Netrona Automation is not deployed on this network.");
  if (!steps.length) throw new Error("The rule needs a route.");
  const tokenIn = steps[0]!.tokenIn;
  const budget = r.amountPerRun * BigInt(r.maxRuns) + otherBudget;
  const txs: Array<TxRequest & { label: string; kind: "approval" | "action" }> = [];
  if (currentAllowance !== budget) {
    txs.push({ kind: "approval", label: otherBudget > 0n ? "Approve the exact budget of all your open orders" : "Approve the exact budget for Netrona Automation", to: tokenIn, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [dep.automation, budget] }), value: 0n });
  }
  txs.push({
    kind: "action",
    label: "Create the rule",
    to: dep.automation,
    data: encodeFunctionData({
      abi: netronaAutomationAbi,
      functionName: "createRule",
      args: [
        {
          tokenIn,
          amountPerRun: r.amountPerRun,
          minOutPerRun: r.minOutPerRun,
          maxRuns: r.maxRuns,
          interval: r.intervalSeconds,
          start: BigInt(r.start),
          expiry: BigInt(r.expiry),
          unwrapEth: !!r.unwrapEth,
        },
        steps,
      ],
    }),
    value: 0n,
  });
  return txs;
}

export function runRuleTx(dep: Deployment, rule: Pick<Rule, "id" | "steps">): TxRequest {
  if (!dep.automation) throw new Error("Netrona Automation is not deployed on this network.");
  return { to: dep.automation, data: encodeFunctionData({ abi: netronaAutomationAbi, functionName: "run", args: [BigInt(rule.id), rule.steps] }), value: 0n };
}

/** One run with a minimum output: the minimum is its price, and it waits until the market pays it. */
export const isPriceOrder = (r: Pick<Rule, "maxRuns" | "minOutPerRun">): boolean => r.maxRuns === 1 && BigInt(r.minOutPerRun) > 0n;

/**
 * Whether `run` would succeed now, asked of the chain without sending anything. False when it reverts, and also when
 * the question could not be asked: a run nobody could check is not offered.
 */
export async function canRunRule(client: PublicClient, dep: Deployment, rule: Pick<Rule, "id" | "steps">, caller: Address): Promise<boolean> {
  try {
    const { to, data } = runRuleTx(dep, rule);
    await client.call({ account: caller, to, data });
    return true;
  } catch {
    return false;
  }
}

/** Cancel, then set the allowance to what the owner's other open rules still need: zero when there are none. */
export function cancelRuleTxs(dep: Deployment, rule: Pick<Rule, "id" | "tokenIn">, otherBudget = 0n): Array<TxRequest & { label: string }> {
  if (!dep.automation) throw new Error("Netrona Automation is not deployed on this network.");
  return [
    { label: "Cancel the rule", to: dep.automation, data: encodeFunctionData({ abi: netronaAutomationAbi, functionName: "cancelRule", args: [BigInt(rule.id)] }), value: 0n },
    { label: otherBudget > 0n ? "Lower the allowance to your other open orders" : "Set the Netrona Automation allowance back to zero", to: rule.tokenIn, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [dep.automation, otherBudget] }), value: 0n },
  ];
}

const asTopic = (a: Address) => `0x${a.slice(2).toLowerCase().padStart(64, "0")}` as Hex;

/** Rules from chain, newest first. With `owner`, only that address's rules. */
export async function readRules(client: PublicClient, dep: Deployment, owner?: Address): Promise<Rule[]> {
  if (!dep.automation) return [];
  const latest = await client.getBlockNumber();
  const from = BigInt(dep.automationBlock ?? dep.startBlock ?? 0);
  const [created, runs] = await Promise.all([
    scanLogs(client, { address: dep.automation, topic0: TOPIC.created, topics: owner ? [null, asTopic(owner)] : undefined, fromBlock: from, toBlock: latest }),
    scanLogs(client, { address: dep.automation, topic0: TOPIC.run, fromBlock: from, toBlock: latest }),
  ]);
  if (!created.length) return [];
  const base = created.map((l) => {
    const ev = decodeEventLog({ abi: netronaAutomationAbi, eventName: "RuleCreated", topics: l.topics as [Hex, ...Hex[]], data: l.data });
    const [steps] = decodeAbiParameters([STEP_TUPLE], ev.args.steps);
    return { id: Number(ev.args.id), steps: steps.map((s) => ({ ...s, adapter: getAddress(s.adapter), tokenIn: getAddress(s.tokenIn), tokenOut: getAddress(s.tokenOut) })), createdBlock: Number(l.blockNumber) };
  });
  const state = await client.multicall({
    allowFailure: false,
    contracts: base.flatMap((b) => [
      { address: dep.automation!, abi: netronaAutomationAbi, functionName: "rules", args: [BigInt(b.id)] } as const,
      { address: dep.automation!, abi: netronaAutomationAbi, functionName: "dueAt", args: [BigInt(b.id)] } as const,
    ]),
  });
  const history = runs.map((l) => {
    const ev = decodeEventLog({ abi: netronaAutomationAbi, eventName: "RuleRun", topics: l.topics as [Hex, ...Hex[]], data: l.data });
    return { id: Number(ev.args.id), run: Number(ev.args.run), amountIn: ev.args.amountIn, amountOut: ev.args.amountOut, caller: getAddress(ev.args.caller), tx: l.transactionHash!, block: Number(l.blockNumber) };
  });
  return base
    .map((b, i) => {
      const r = state[i * 2] as readonly [Address, number, number, number, Address, bigint, bigint, bigint, Address, boolean, boolean, bigint, bigint, Hex];
      return {
        id: b.id,
        owner: getAddress(r[0]),
        maxRuns: Number(r[1]),
        runs: Number(r[2]),
        interval: Number(r[3]),
        tokenIn: getAddress(r[4]),
        start: Number(r[5]),
        expiry: Number(r[6]),
        lastRun: Number(r[7]),
        tokenOut: r[8] === zeroAddress ? (zeroAddress as Address) : getAddress(r[8]),
        active: r[9],
        unwrapEth: r[10],
        amountPerRun: r[11],
        minOutPerRun: r[12],
        steps: b.steps,
        dueAt: Number(state[i * 2 + 1] as bigint),
        createdBlock: b.createdBlock,
        history: history.filter((h) => h.id === b.id).map(({ id: _id, ...h }) => h),
      };
    })
    .sort((a, b) => b.id - a.id);
}

/** A rule a keeper (or anyone) can run right now. */
export function isDue(rule: Rule, nowSeconds: number): boolean {
  return rule.active && rule.runs < rule.maxRuns && nowSeconds >= rule.dueAt && nowSeconds <= rule.expiry;
}
