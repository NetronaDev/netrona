import { getAddress, isAddress } from "viem";
import {
  ADDR,
  CHAIN_ID,
  IS_TESTNET,
  ORDER_MAX_DAYS,
  PlanError,
  SPEC_VERSION,
  coreToken,
  erc20Abi,
  isNative,
  ladderProblem,
  ladderTxs,
  openBudget,
  orderMinUsd,
  orderValueUsd,
  planWorkflow,
  readEthUsd,
  readRules,
  ruleStepsFromPlan,
  rungAmounts,
  validateWorkflow,
  type Rung,
} from "@netrona/sdk";
import { apiError, deployment, json, protocolGraph, getRegistry } from "@/lib/server/data";
import { clientIp, featureOff, parseAmount, rateLimit, readBody } from "@/lib/server/features";
import { rpc } from "@/lib/server/rpc";
import { flags } from "@/lib/config";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * POST { user, token, amount, rungs: [{ percent, gainPct }], days } -> one price order per rung selling `token` for
 * USDG, with one exact approval for the total. Nothing is signed or sent here.
 */
export async function POST(req: Request) {
  const off = featureOff(flags.ladder && flags.automation);
  if (off) return off;
  if (!rateLimit(`ladder:${clientIp(req)}`, 20, 60_000).ok) return apiError(429, "rate_limited", "Too many requests. Wait a minute and try again.");
  const dep = deployment();
  if (!dep?.automation) return apiError(404, "not_deployed", "Netrona Automation is not deployed on this network.");
  const b = await readBody(req);
  if (!b) return apiError(400, "bad_json", "Body must be JSON.");
  if (typeof b.user !== "string" || !isAddress(b.user)) return apiError(400, "bad_user", "user must be the wallet address that will sign.");
  const token = typeof b.token === "string" && isAddress(b.token) ? coreToken(getAddress(b.token)) : undefined;
  if (!token || isNative(token.address) || token.address === ADDR.USDG) return apiError(400, "bad_token", "Pick a listed token to sell. It is sold for USDG.");
  const total = parseAmount(b.amount, token.decimals);
  if (!total) return apiError(400, "bad_amount", "Enter an amount above zero.");
  const rungs = (Array.isArray(b.rungs) ? b.rungs : []).map((r) => ({ percent: Number((r as Rung)?.percent), gainPct: Number((r as Rung)?.gainPct) }));
  const problem = ladderProblem(rungs);
  if (problem) return apiError(400, "bad_rungs", problem);
  const days = Number(b.days);
  if (!(days > 0 && days <= ORDER_MAX_DAYS)) return apiError(400, "bad_expiry", `An order that waits for a price lasts at most ${ORDER_MAX_DAYS} days.`);

  const registry = await getRegistry();
  const user = getAddress(b.user);
  const client = rpc();
  const now = Math.floor(Date.now() / 1000);
  const expiry = now + Math.round(days * 86_400);
  try {
    const graph = protocolGraph(registry);
    const amounts = rungAmounts(total, rungs);
    const ethUsd = IS_TESTNET ? null : await readEthUsd(client);
    const rules = [];
    for (let i = 0; i < rungs.length; i++) {
      const amount = amounts[i]!;
      // the amount goes into the spec as an exact decimal of the rung's base units
      const text = amount.toString().padStart(token.decimals + 1, "0");
      const spec = {
        spec: SPEC_VERSION,
        name: `Ladder ${token.symbol}`,
        chainId: CHAIN_ID,
        input: { token: token.address, amount: `${text.slice(0, -token.decimals)}.${text.slice(-token.decimals)}` },
        branches: [{ shareBps: 10_000, steps: [{ id: "sell", action: "swap", tokenOut: ADDR.USDG, via: "best" }] }],
        settings: { mode: "atomic" },
      };
      const v = validateWorkflow(spec, registry, { automation: true });
      if (!v.ok || !v.spec) return json({ ok: false, issues: v.issues }, { status: 422 });
      const plan = await planWorkflow(client, registry, v.spec, { user, deployment: dep, graph });
      const br = plan.branches[0]!;
      const floor = (br.expectedFinal * BigInt(Math.round((100 + rungs[i]!.gainPct) * 100))) / 10_000n;
      if (!IS_TESTNET) {
        const usd = await orderValueUsd(client, { tokenIn: token.address, tokenOut: ADDR.USDG, amountPerRun: br.amountIn, minOutPerRun: floor }, ethUsd);
        const min = orderMinUsd(ADDR.USDG);
        if (usd === null || usd < min) throw new PlanError(`Each rung needs to be worth at least ${min} USD. Rung ${i + 1} is worth ${usd === null ? "an unknown amount" : `${usd.toFixed(2)} USD`}.`);
      }
      rules.push({
        steps: ruleStepsFromPlan(plan, dep),
        input: { amountPerRun: br.amountIn, minOutPerRun: floor, maxRuns: 1, intervalSeconds: 0, start: 0, expiry },
        quoted: br.expectedFinal,
        gainPct: rungs[i]!.gainPct,
      });
    }
    const [allowance, balance, open] = await Promise.all([
      client.readContract({ address: token.address, abi: erc20Abi, functionName: "allowance", args: [user, dep.automation] }),
      client.readContract({ address: token.address, abi: erc20Abi, functionName: "balanceOf", args: [user] }),
      readRules(client, dep, user),
    ]);
    // one allowance and one balance serve all open rules on the same token
    const other = openBudget(open, token.address, now);
    if (other + total > balance) {
      const msg = other > 0n ? `Your open orders already use some of your ${token.symbol}. Lower the amount or cancel one.` : `You hold less ${token.symbol} than this.`;
      return json({ ok: false, issues: [{ level: "error", path: "amount", message: msg }] }, { status: 422 });
    }
    return json({
      ok: true,
      rungs: rules.map((r) => ({ amount: r.input.amountPerRun, gainPct: r.gainPct, quotedNow: r.quoted, minOut: r.input.minOutPerRun })),
      expiry,
      txs: ladderTxs(dep, rules, allowance, other),
    });
  } catch (e) {
    if (e instanceof PlanError || /atomic|not deployed/.test((e as Error).message)) {
      return json({ ok: false, issues: [{ level: "error", path: "plan", message: (e as Error).message }] }, { status: 422 });
    }
    console.error("[ladder/prepare]", (e as Error).message);
    return apiError(503, "chain_unavailable", "Quotes could not be read from the chain. Try again shortly.");
  }
}
