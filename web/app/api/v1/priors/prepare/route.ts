import { getAddress, isAddress } from "viem";
import { priorsWithdrawTxs, readPriorsLend } from "@netrona/sdk";
import { apiError, json, getRegistry } from "@/lib/server/data";
import { rpc } from "@/lib/server/rpc";
import { simulateTxs } from "@/lib/server/simulate-txs";

export const runtime = "nodejs";
export const maxDuration = 30;

type Body = { user?: string; marketId?: string; action?: "withdraw" };

/**
 * POST { user, marketId, action: "withdraw" } -> the transaction that takes every share the owner lends in the Priors
 * credit pool back to the wallet, built from a fresh read and simulated from the owner's address. Nothing is signed or
 * sent here. The pool pays only from the USDG it holds, and keeps 0.5% within 7 days of the last deposit.
 */
export async function POST(req: Request) {
  const registry = await getRegistry();
  let b: Body;
  try {
    b = await req.json();
  } catch {
    return apiError(400, "bad_json", "Body must be JSON.");
  }
  if (!b.user || !isAddress(b.user)) return apiError(400, "bad_user", "user must be the position's owner.");
  if (b.action !== "withdraw") return apiError(400, "bad_action", "action is withdraw.");
  const m = registry.markets.find((x) => x.kind === "priors-pool" && x.id.toLowerCase() === String(b.marketId ?? "").toLowerCase());
  if (!m) return apiError(404, "not_found", "This Priors pool is not in the registry.");
  const user = getAddress(b.user);
  const client = rpc();
  try {
    const block = await client.getBlockNumber();
    const p = await readPriorsLend(client, { markets: [m] }, user, block);
    if (!p) return apiError(404, "nothing_held", "This wallet lends nothing in the Priors pool.");
    if (p.payout > p.poolLiquidity) return apiError(409, "pool_busy", "The pool's USDG is lent out right now; a full withdraw can go through once agents repay.");
    const txs = priorsWithdrawTxs(p, user);
    const simulation = await simulateTxs(client, user, txs, block);
    return json({ ok: simulation.every((x) => x.ok), txs, simulation, quotedAtBlock: block });
  } catch (e) {
    console.error("[priors/prepare]", (e as Error).message);
    return apiError(503, "chain_unavailable", "The position could not be read from the chain. Try again shortly.");
  }
}
