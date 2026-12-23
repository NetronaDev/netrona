import { getAddress, isAddress } from "viem";
import { assignSlots, canRunRule, isDue, isOpenRule, isPriceOrder, netronaRouterAbi, orderCheckSec, orderSlots, quoteRule, readRules, type Deployment, type Rule } from "@netrona/sdk";
import { apiError, deployment, getRegistry, json, protocolGraph, shared } from "@/lib/server/data";
import { rpc } from "@/lib/server/rpc";
import { heldBy, ntrToken } from "@/lib/server/ntr";

export const runtime = "nodejs";

/** Today's output of each open price order over its own route. An order that cannot be quoted is left out. */
async function quoteOpenOrders(dep: Deployment, rules: Rule[], now: number): Promise<Record<number, bigint>> {
  const open = rules.filter((r) => isPriceOrder(r) && isOpenRule(r, now));
  if (!open.length) return {};
  try {
    const registry = await getRegistry();
    const graph = protocolGraph(registry);
    const feeBps = Number(await rpc().readContract({ address: dep.router, abi: netronaRouterAbi, functionName: "feeBps" }));
    const quotes = await Promise.all(open.map((r) => quoteRule(rpc(), registry, graph, dep, r, feeBps)));
    return Object.fromEntries(open.flatMap((r, i) => (quotes[i] === null ? [] : [[r.id, quotes[i]!]])));
  } catch (e) {
    console.error("[automation/rules] quotes", (e as Error).message);
    return {};
  }
}

/**
 * GET /api/v1/automation/rules?owner=0x… : automation rules read from NetronaAutomation, with their run history. With
 * NTR on and an owner given, `slots` says how many open rules Netrona's keeper runs for that wallet and which wait.
 * With an owner given, `runnable` lists the due price orders whose run succeeds in a simulation right now, and
 * `quotes` holds what each open price order's route returns now, to measure the distance to its price.
 */
export async function GET(req: Request) {
  const dep = deployment();
  if (!dep?.automation) return json({ deployed: false, rules: [] });
  const o = new URL(req.url).searchParams.get("owner");
  if (o && !isAddress(o)) return apiError(400, "bad_owner", "owner must be an address.");
  const owner = o ? getAddress(o) : undefined;
  try {
    const rules = await shared(`rules:${owner ?? "all"}`, 5_000, () => readRules(rpc(), dep, owner));
    const now = Math.floor(Date.now() / 1000);
    let slots = null;
    if (owner && ntrToken()) {
      const held = await heldBy(owner);
      slots = { held, count: orderSlots(held), checkSec: orderCheckSec(held), waiting: assignSlots(rules, now, new Map([[owner.toLowerCase(), held]])).waiting.map((r) => r.id) };
    }
    // only the owner's page needs this, and a price order is the one kind that can be due and still revert
    const runnable = owner
      ? await shared(`runnable:${owner}`, 5_000, async () => {
          const due = rules.filter((r) => isPriceOrder(r) && isDue(r, now));
          const ok = await Promise.all(due.map((r) => canRunRule(rpc(), dep, r, owner)));
          return due.filter((_, i) => ok[i]).map((r) => r.id);
        })
      : [];
    const quotes = owner ? await shared(`quotes:${owner}`, 10_000, () => quoteOpenOrders(dep, rules, now)) : {};
    return json({ deployed: true, automation: dep.automation, now, rules, slots, runnable, quotes });
  } catch (e) {
    console.error("[automation/rules]", (e as Error).message);
    return apiError(503, "chain_unavailable", "Rules could not be read from the chain. Try again shortly.");
  }
}
