import { getAddress, isAddress } from "viem";
import { lpActionTxs, readLpPositions, type LpAction } from "@netrona/sdk";
import { apiError, json } from "@/lib/server/data";
import { flags } from "@/lib/config";
import { rpc } from "@/lib/server/rpc";

export const runtime = "nodejs";
export const maxDuration = 30;

type Body = { user?: string; protocolId?: string; tokenId?: string; action?: "collect" | "remove"; pct?: number; slippageBps?: number };

/**
 * POST { user, protocolId, tokenId, action: "collect" | "remove", pct?, slippageBps? } -> the transaction for the
 * position's owner, built from a fresh read and simulated from the owner's address. Nothing is signed or sent here.
 */
export async function POST(req: Request) {
  let b: Body;
  try {
    b = await req.json();
  } catch {
    return apiError(400, "bad_json", "Body must be JSON.");
  }
  if (!b.user || !isAddress(b.user)) return apiError(400, "bad_user", "user must be the position's owner.");
  if (b.action !== "collect" && b.action !== "remove") return apiError(400, "bad_action", "action is collect or remove.");
  const pct = Math.round(Number(b.pct ?? 100));
  if (b.action === "remove" && !(pct >= 1 && pct <= 100)) return apiError(400, "bad_pct", "Remove between 1% and 100%.");
  const slip = Math.round(Number(b.slippageBps ?? 50));
  if (!(slip >= 1 && slip <= 1_000)) return apiError(400, "bad_slippage", "Slippage must be between 0.01% and 10%.");
  if (b.protocolId === "uniswap-v4" && !flags.uniswapV4) return apiError(400, "not_available", "Uniswap V4 positions are read only on Netrona for now.");
  const user = getAddress(b.user);
  const client = rpc();
  try {
    const { positions } = await readLpPositions(client, user);
    const pos = positions.find((p) => p.protocolId === b.protocolId && p.tokenId === String(b.tokenId));
    if (!pos) return apiError(404, "not_found", "This wallet holds no such open position.");
    const block = await client.getBlock();
    const action: LpAction = b.action === "collect" ? { kind: "collect" } : { kind: "remove", pct };
    const txs = lpActionTxs(pos, action, user, block.timestamp + 20n * 60n, slip);
    const simulation = await Promise.all(
      txs.map(async (t) => {
        try {
          const r = await client.estimateGas({ account: user, to: t.to, data: t.data, value: t.value });
          return { ok: true, gas: r };
        } catch (e) {
          return { ok: false, error: String((e as { shortMessage?: string }).shortMessage ?? (e as Error).message).split("\n")[0]!.slice(0, 200) };
        }
      }),
    );
    return json({ ok: simulation.every((s) => s.ok), position: pos, txs, simulation, quotedAtBlock: block.number });
  } catch (e) {
    console.error("[lp/prepare]", (e as Error).message);
    return apiError(503, "chain_unavailable", "The position could not be read from the chain. Try again shortly.");
  }
}
