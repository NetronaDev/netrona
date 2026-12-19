import { getAddress, isAddress, type Hex } from "viem";
import { ADDR, explainRevert, marketParamsOf, morphoAbi, morphoClosePositionTxs, morphoWithdrawSupplyTxs } from "@netrona/sdk";
import { apiError, json, getRegistry } from "@/lib/server/data";
import { rpc } from "@/lib/server/rpc";

export const runtime = "nodejs";
export const maxDuration = 30;

type Body = { user?: string; marketId?: string; action?: "withdraw" | "close" };

/**
 * POST { user, marketId, action: "withdraw" | "close" } -> the transactions that take a Morpho Blue position back to
 * the wallet, built from a fresh read and simulated in order from the owner's address. Nothing is signed or sent here.
 * withdraw: the whole supply. close: repay the whole debt (exact approval, reset to zero after) and withdraw all collateral.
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
  if (b.action !== "withdraw" && b.action !== "close") return apiError(400, "bad_action", "action is withdraw or close.");
  const m = registry.markets.find((x) => x.kind === "morpho-market" && x.id.toLowerCase() === String(b.marketId ?? "").toLowerCase());
  if (!m) return apiError(404, "not_found", "This Morpho Blue market is not in the registry.");
  const user = getAddress(b.user);
  const client = rpc();
  try {
    const id = m.id as Hex;
    const [pos, mk, block] = await Promise.all([
      client.readContract({ address: ADDR.MORPHO_BLUE, abi: morphoAbi, functionName: "position", args: [id, user] }),
      client.readContract({ address: ADDR.MORPHO_BLUE, abi: morphoAbi, functionName: "market", args: [id] }),
      client.getBlockNumber(),
    ]);
    const [supplyShares, borrowShares, collateral] = [BigInt(pos[0]), BigInt(pos[1]), BigInt(pos[2])];
    const [totalSupplyAssets, totalSupplyShares, totalBorrowAssets, totalBorrowShares] = [mk[0], mk[1], mk[2], mk[3]].map((x) => BigInt(x));
    const mp = marketParamsOf(m);
    let txs;
    if (b.action === "withdraw") {
      if (supplyShares === 0n) return apiError(404, "nothing_to_withdraw", "This wallet has nothing supplied in this market.");
      const assets = (supplyShares * (totalSupplyAssets! + 1n)) / (totalSupplyShares! + 1_000_000n);
      txs = morphoWithdrawSupplyTxs(mp, { supplyShares, assets }, user);
    } else {
      if (borrowShares === 0n && collateral === 0n) return apiError(404, "nothing_to_close", "This wallet has no debt or collateral in this market.");
      const debt = (borrowShares * (totalBorrowAssets! + 1n) + totalBorrowShares! + 1_000_000n - 1n) / (totalBorrowShares! + 1_000_000n);
      txs = morphoClosePositionTxs(mp, { borrowShares, debt, collateral }, user);
    }

    // In order, each call sees the ones before it (the repay needs its approval).
    let simulation: Array<{ ok: boolean; error?: string }>;
    try {
      const res = (await client.request({
        method: "eth_simulateV1" as never,
        params: [{ blockStateCalls: [{ calls: txs.map((t) => ({ from: user, to: t.to, data: t.data, value: "0x0" })) }], validation: false }, `0x${block.toString(16)}`] as never,
      })) as unknown as Array<{ calls: Array<{ status: Hex; returnData: Hex; error?: { message: string; data?: Hex } }> }>;
      simulation = res[0]!.calls.map((c) => (c.status === "0x1" ? { ok: true } : { ok: false, error: explainRevert(c.error?.data ?? c.returnData, c.error?.message) }));
    } catch {
      // No multi-call simulation on this RPC: the first call is checked alone, the wallet checks the rest.
      try {
        await client.estimateGas({ account: user, to: txs[0]!.to, data: txs[0]!.data });
        simulation = txs.map(() => ({ ok: true }));
      } catch (e) {
        const err = e as { data?: Hex; shortMessage?: string; message?: string };
        simulation = [{ ok: false, error: explainRevert(err.data, err.shortMessage ?? err.message) }];
      }
    }
    return json({ ok: simulation.every((s) => s.ok), txs, simulation, quotedAtBlock: block });
  } catch (e) {
    console.error("[lending/prepare]", (e as Error).message);
    return apiError(503, "chain_unavailable", "The position could not be read from the chain. Try again shortly.");
  }
}
