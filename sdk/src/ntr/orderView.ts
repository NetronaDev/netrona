import type { PublicClient } from "viem";
import { adapterById } from "../adapters";
import type { Rule } from "../automation";
import { ADDR } from "../chain";
import type { Deployment } from "../deployments";
import type { ProtocolGraph } from "../graph";
import { quoteEdge } from "../planner";
import type { Registry } from "../types";

/** What a price order says on the owner's page: which way it trades, and how far the price still has to move. */

export type OrderSide = "buy" | "sell";

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * USDG in buys something. Ethereum in buys too, unless the order ends in USDG or in a vault that holds USDG.
 * Everything else sells the token it spends. `vaultAsset` is what `tokenOut` holds when it is a vault.
 */
export function orderSide(tokenIn: string, tokenOut: string, vaultAsset?: string): OrderSide {
  if (same(tokenIn, ADDR.USDG)) return "buy";
  if (!same(tokenIn, ADDR.WETH)) return "sell";
  return same(vaultAsset ?? tokenOut, ADDR.USDG) ? "sell" : "buy";
}

/**
 * Percent the price has to move before the order fills: down for a buy, up for a sale. 0 when today's quote already
 * pays the minimum, null when there is no quote to compare with.
 */
export function priceGapPct(side: OrderSide, quoted: bigint, minOut: bigint): number | null {
  if (quoted <= 0n || minOut <= 0n) return null;
  if (quoted >= minOut) return 0;
  const ratio = Number((quoted * 1_000_000n) / minOut) / 1_000_000;
  if (ratio <= 0) return null;
  return (side === "buy" ? 1 - ratio : 1 / ratio - 1) * 100;
}

/**
 * What one run of a rule would return now, quoted over the rule's own route: each signed step is matched to the pool
 * or vault it encodes and quoted there, after the router fee. Null when a step cannot be matched or read.
 */
export async function quoteRule(client: PublicClient, reg: Registry, graph: ProtocolGraph, dep: Deployment, rule: Pick<Rule, "amountPerRun" | "steps">, routerFeeBps: number): Promise<bigint | null> {
  let amount = rule.amountPerRun - (rule.amountPerRun * BigInt(routerFeeBps)) / 10_000n;
  try {
    for (const step of rule.steps) {
      const edge = graph.actions.find((e) => {
        if (!same(e.tokenIn, step.tokenIn) || !same(e.tokenOut, step.tokenOut)) return false;
        const adapter = dep.adapters[e.adapterId];
        const market = reg.markets.find((m) => m.id === e.marketId);
        if (!adapter || !market || !same(adapter, step.adapter)) return false;
        return same(adapterById(e.adapterId)!.encodeRouterData(e, market, { amountIn: amount, expectedOut: 0n, slippageBps: 0 }), step.data);
      });
      if (!edge) return null;
      amount = (await quoteEdge(client, reg, edge, amount)).q.amountOut;
    }
  } catch {
    return null;
  }
  return rule.steps.length ? amount : null;
}
