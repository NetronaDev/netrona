import { getAddress, isAddress } from "viem";
import { deltaClaimTxs, deltaExitTxs, readDeltaStakes } from "@netrona/sdk";
import { apiError, json, getRegistry } from "@/lib/server/data";
import { rpc } from "@/lib/server/rpc";
import { simulateTxs } from "@/lib/server/simulate-txs";

export const runtime = "nodejs";
export const maxDuration = 30;

type Body = { user?: string; marketId?: string; action?: "withdraw" | "claim" };

/**
 * POST { user, marketId, action: "withdraw" | "claim" } -> the transactions that take a Delta stake back to the wallet,
 * built from a fresh read and simulated in order from the owner's address. Nothing is signed or sent here.
 * withdraw: unstake every share (the reward comes with it), then burn them all for both tokens, at most 0.5% under
 * what they pay now. claim: the farm reward only; the shares stay staked.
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
  if (b.action !== "withdraw" && b.action !== "claim") return apiError(400, "bad_action", "action is withdraw or claim.");
  const m = registry.markets.find((x) => x.kind === "delta-vault" && x.id.toLowerCase() === String(b.marketId ?? "").toLowerCase());
  if (!m) return apiError(404, "not_found", "This Delta vault is not in the registry.");
  const user = getAddress(b.user);
  const client = rpc();
  try {
    const block = await client.getBlockNumber();
    const { stakes, failedReads } = await readDeltaStakes(client, { markets: [m] }, user, block);
    if (failedReads) throw new Error(`${failedReads} reads failed`);
    const s = stakes[0];
    if (!s) return apiError(404, "nothing_held", "This wallet holds nothing in this Delta vault.");
    if (b.action === "claim" && s.reward === 0n) return apiError(404, "nothing_to_claim", "This wallet has no reward to claim in this vault.");
    const txs = b.action === "withdraw" ? deltaExitTxs(s, user) : deltaClaimTxs(s);
    const simulation = await simulateTxs(client, user, txs, block);
    return json({ ok: simulation.every((x) => x.ok), txs, simulation, quotedAtBlock: block });
  } catch (e) {
    console.error("[delta/prepare]", (e as Error).message);
    return apiError(503, "chain_unavailable", "The position could not be read from the chain. Try again shortly.");
  }
}
