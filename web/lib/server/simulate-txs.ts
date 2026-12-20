import "server-only";
import type { Address, Hex, PublicClient } from "viem";
import { explainRevert } from "@netrona/sdk";

/**
 * Simulate transactions in order from `from` on `block`: each call sees the ones before it (an approval, an unstake).
 * Without eth_simulateV1 on the RPC, the first call is checked alone and the wallet checks the rest.
 */
export async function simulateTxs(client: PublicClient, from: Address, txs: Array<{ to: Address; data: Hex }>, block: bigint): Promise<Array<{ ok: boolean; error?: string }>> {
  try {
    const res = (await client.request({
      method: "eth_simulateV1" as never,
      params: [{ blockStateCalls: [{ calls: txs.map((t) => ({ from, to: t.to, data: t.data, value: "0x0" })) }], validation: false }, `0x${block.toString(16)}`] as never,
    })) as unknown as Array<{ calls: Array<{ status: Hex; returnData: Hex; error?: { message: string; data?: Hex } }> }>;
    return res[0]!.calls.map((c) => (c.status === "0x1" ? { ok: true } : { ok: false, error: explainRevert(c.error?.data ?? c.returnData, c.error?.message) }));
  } catch {
    try {
      await client.estimateGas({ account: from, to: txs[0]!.to, data: txs[0]!.data });
      return txs.map(() => ({ ok: true }));
    } catch (e) {
      const err = e as { data?: Hex; shortMessage?: string; message?: string };
      return [{ ok: false, error: explainRevert(err.data, err.shortMessage ?? err.message) }];
    }
  }
}
