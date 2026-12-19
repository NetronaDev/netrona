import type { Address, Hex, Log, PublicClient } from "viem";
import { LOG_SPAN } from "../chain";

export type RawLog = Pick<Log, "address" | "topics" | "data" | "blockNumber" | "transactionHash">;

/** eth_getLogs in spans the RPC accepts, with retries and span halving on "too many results". */
export async function scanLogs(
  client: PublicClient,
  q: { address: Address; topic0: Hex; fromBlock: bigint; toBlock: bigint; topics?: Array<Hex | Hex[] | null> },
  onProgress?: (to: bigint) => void,
): Promise<RawLog[]> {
  const out: RawLog[] = [];
  let from = q.fromBlock;
  let span = LOG_SPAN;
  let backoff = 0;
  while (from <= q.toBlock) {
    const to = from + span > q.toBlock ? q.toBlock : from + span;
    try {
      const logs = (await client.request({
        method: "eth_getLogs",
        params: [{ address: q.address, topics: [q.topic0, ...(q.topics ?? [])], fromBlock: `0x${from.toString(16)}`, toBlock: `0x${to.toString(16)}` }],
      })) as unknown as Array<{ address: Address; topics: Hex[]; data: Hex; blockNumber: Hex; transactionHash: Hex }>;
      for (const l of logs) {
        out.push({ address: l.address, topics: l.topics as RawLog["topics"], data: l.data, blockNumber: BigInt(l.blockNumber), transactionHash: l.transactionHash });
      }
      onProgress?.(to);
      from = to + 1n;
      backoff = 0;
      if (span < LOG_SPAN) span = span * 2n > LOG_SPAN ? LOG_SPAN : span * 2n;
    } catch (e) {
      const msg = String((e as Error).message ?? e);
      if (/429|too many requests|rate/i.test(msg) && backoff < 8) {
        backoff++;
        await new Promise((r) => setTimeout(r, 1000 * 2 ** Math.min(backoff, 5)));
        continue;
      }
      if (span > 10_000n && /too many|limit|exceed|size|timeout|range/i.test(msg)) {
        span = span / 4n;
        continue;
      }
      throw e;
    }
  }
  return out;
}
