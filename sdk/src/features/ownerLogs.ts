import { numberToHex, type Address, type Hex, type PublicClient } from "viem";
import { logWindows } from "../routerHistory";

export type OwnerLog = { address: Address; topics: Hex[]; data: Hex; blockNumber: Hex; transactionHash: Hex; logIndex: Hex };

/**
 * Logs of each listed contract matching `topics`, over the whole chain. The public RPC takes a long span only for one
 * contract and one value per topic (10,000,000 blocks; 100,000 with a list), so each contract is asked on its own and
 * callers pass as few as they can. A window that cannot be read throws: a partial history would give wrong answers.
 */
export async function ownerLogs(client: PublicClient, addresses: Address[], topics: Array<Hex | null>, head: bigint): Promise<OwnerLog[]> {
  const jobs = addresses.flatMap((address) => logWindows(0n, head).map((w) => ({ address, ...w })));
  const out: OwnerLog[] = [];
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const j = jobs[next++]!;
      for (let attempt = 0; ; attempt++) {
        try {
          const logs = (await client.request({ method: "eth_getLogs", params: [{ address: j.address, topics, fromBlock: numberToHex(j.fromBlock), toBlock: numberToHex(j.toBlock) }] } as never)) as OwnerLog[];
          out.push(...logs);
          break;
        } catch (e) {
          if (attempt >= 4) throw e;
          await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
        }
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return out;
}

export const addressTopic = (a: Address) => `0x${a.slice(2).toLowerCase().padStart(64, "0")}` as Hex;
