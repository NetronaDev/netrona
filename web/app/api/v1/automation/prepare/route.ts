import { encodeFunctionData, getAddress, isAddress, parseAbi } from "viem";
import {
  ADDR,
  IS_TESTNET,
  ORDER_MAX_DAYS,
  ORDER_MAX_FLOOR_BPS,
  PlanError,
  createRuleTxs,
  erc20Abi,
  isNative,
  openBudget,
  orderMinUsd,
  orderValueUsd,
  planWorkflow,
  readEthUsd,
  readRules,
  ruleStepsFromPlan,
  validateWorkflow,
} from "@netrona/sdk";
import { apiError, deployment, json, protocolGraph, getRegistry } from "@/lib/server/data";
import { rpc } from "@/lib/server/rpc";

export const runtime = "nodejs";
export const maxDuration = 30;

type Body = {
  workflow?: unknown;
  user?: string;
  runs?: number;
  intervalMinutes?: number;
  expiryDays?: number;
  /** minimum per run as a share of today's quote, in basis points: 9800 = 98%, 12500 waits for a price 20% lower to buy at */
  floorBps?: number;
};

/**
 * POST { workflow, user, runs, intervalMinutes, expiryDays, floorBps } -> the rule's fixed route, today's quote per
 * run, the floor that follows from it, and the transactions to sign (exact budget approval, then createRule).
 * The workflow's input amount is the amount per run. Above 10000 floorBps the rule is a price order: one run, at most
 * 30 days, and a route that ends in a token. Paying in Ethereum adds a wrap for what the wallet lacks in WETH.
 * Nothing is signed or sent here.
 */
export async function POST(req: Request) {
  const registry = await getRegistry();
  const dep = deployment();
  if (!dep?.automation) return apiError(404, "not_deployed", "Netrona Automation is not deployed on this network.");
  let b: Body;
  try {
    b = await req.json();
  } catch {
    return apiError(400, "bad_json", "Body must be JSON.");
  }
  if (!b.user || !isAddress(b.user)) return apiError(400, "bad_user", "user must be the wallet address that will sign.");
  const runs = Math.floor(Number(b.runs ?? 0));
  const interval = Math.floor(Number(b.intervalMinutes ?? 0) * 60);
  const days = Number(b.expiryDays ?? 0);
  const floorBps = Math.floor(Number(b.floorBps ?? 9_800));
  if (!(runs >= 1 && runs <= 1_000)) return apiError(400, "bad_runs", "Runs must be between 1 and 1,000.");
  if (runs > 1 && interval < 60) return apiError(400, "bad_interval", "Leave at least one minute between runs.");
  if (!(days > 0 && days <= 365)) return apiError(400, "bad_expiry", "The rule must end within 365 days.");
  const priced = floorBps > 10_000;
  if (!(floorBps >= 5_000 && floorBps <= ORDER_MAX_FLOOR_BPS)) return apiError(400, "bad_floor", "The minimum must be between 50% and 1,000% of today's quote.");
  if (priced && runs !== 1) return apiError(400, "bad_runs", "An order that waits for a price runs once.");
  if (priced && days > ORDER_MAX_DAYS) return apiError(400, "bad_expiry", `An order that waits for a price lasts at most ${ORDER_MAX_DAYS} days.`);

  const v = validateWorkflow(b.workflow, registry, { automation: true });
  if (!v.ok || !v.spec) return json({ ok: false, issues: v.issues }, { status: 422 });
  const spec = { ...v.spec, settings: { ...v.spec.settings, mode: "atomic" as const } };
  const user = getAddress(b.user);
  const client = rpc();
  try {
    const plan = await planWorkflow(client, registry, spec, { user, deployment: dep, graph: protocolGraph(registry) });
    const steps = ruleStepsFromPlan(plan, dep);
    const br = plan.branches[0]!;
    const quoted = br.terminal ? 0n : br.expectedFinal;
    const floor = br.terminal ? 0n : (quoted * BigInt(floorBps)) / 10_000n;
    const tokenIn = steps[0]!.tokenIn;
    if (priced && br.terminal) throw new PlanError("This route ends in a position without a token, so it has no price to wait for. End it in a token or an ERC-4626 vault.");
    const now = Math.floor(Date.now() / 1000);
    const [allowance, balance, rules] = await Promise.all([
      client.readContract({ address: tokenIn, abi: erc20Abi, functionName: "allowance", args: [user, dep.automation] }),
      client.readContract({ address: tokenIn, abi: erc20Abi, functionName: "balanceOf", args: [user] }),
      readRules(client, dep, user),
    ]);
    if (!IS_TESTNET) {
      // the smallest run Netrona's keeper sends: below it the gas costs more than the run is worth
      const usd = await orderValueUsd(client, { tokenIn, tokenOut: br.finalToken, amountPerRun: br.amountIn, minOutPerRun: floor }, await readEthUsd(client));
      const min = orderMinUsd(br.finalToken);
      if (usd === null) throw new PlanError("Start or end this rule in Ethereum, USDG or a curated vault.");
      if (usd < min) throw new PlanError(`Each run needs to be worth at least ${min} USD. This one is worth ${usd.toFixed(2)} USD.`);
    }
    // one allowance and one balance serve all open rules on the same token
    const other = openBudget(rules, tokenIn, now);
    const short = other + br.amountIn * BigInt(runs) - balance;
    const txs = createRuleTxs(dep, steps, { amountPerRun: br.amountIn, minOutPerRun: floor, maxRuns: runs, intervalSeconds: runs > 1 ? interval : 0, start: 0, expiry: now + Math.round(days * 86_400), unwrapEth: br.unwrapEth }, allowance, other);
    if (isNative(spec.input.token) && short > 0n) {
      txs.unshift({ kind: "action", label: "Wrap Ethereum into WETH", to: ADDR.WETH, data: encodeFunctionData({ abi: parseAbi(["function deposit() payable"]), functionName: "deposit" }), value: short });
    }
    return json({
      ok: true,
      issues: v.issues,
      rule: { tokenIn, tokenOut: br.terminal ? null : br.finalToken, amountPerRun: br.amountIn, budget: br.amountIn * BigInt(runs), runs, intervalSeconds: interval, expiry: now + Math.round(days * 86_400), quotedOutPerRun: quoted, minOutPerRun: floor, feeBps: plan.fees.netrona.bps, steps: br.legs.map((l) => l.description) },
      warnings: plan.warnings,
      txs,
    });
  } catch (e) {
    if (e instanceof PlanError || /atomic|one branch|not deployed/.test((e as Error).message)) {
      return json({ ok: false, issues: [...v.issues, { level: "error", path: "plan", message: (e as Error).message }] }, { status: 422 });
    }
    console.error("[automation/prepare]", (e as Error).message);
    return apiError(503, "chain_unavailable", "Quotes could not be read from the chain. Try again shortly.");
  }
}
