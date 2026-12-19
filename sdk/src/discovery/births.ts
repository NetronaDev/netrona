import { getAddress, keccak256, toHex, type Address, type Hex, type PublicClient } from "viem";
import type { DiscoveredContract } from "../types";
import { classifyContract } from "./classify";

/**
 * New contracts found from their birth events, so factory clones are caught too, not only plain deployments:
 *  - OwnershipTransferred(0x0, owner): emitted by an Ownable constructor or initializer
 *  - Initialized(1) (uint8 or uint64 version): emitted once by an upgradeable contract's first initializer
 * A later reinitializer emits a version above 1 and is ignored, so an old contract is never listed as new.
 * The RPC allows address-free log queries over at most 30,000 blocks, so the range is walked in those windows.
 */
export const BIRTH_SPAN = 29_999n;

export const BIRTH_TOPICS = {
  ownership: keccak256(toHex("OwnershipTransferred(address,address)")),
  init8: keccak256(toHex("Initialized(uint8)")),
  init64: keccak256(toHex("Initialized(uint64)")),
} as const;

const ZERO_TOPIC = `0x${"0".repeat(64)}` as Hex;

export type Birth = { address: Address; block: number; tx: Hex; signal: "owner" | "initialized" };

type RpcLog = { address: Address; topics: Hex[]; data: Hex; blockNumber: Hex; transactionHash: Hex };

/** Pure filter: which raw logs are births. Exported for tests. */
export function birthsFromLogs(logs: RpcLog[]): Birth[] {
  const out = new Map<string, Birth>();
  for (const l of logs) {
    const t0 = l.topics[0];
    let signal: Birth["signal"] | undefined;
    if (t0 === BIRTH_TOPICS.ownership && l.topics[1] === ZERO_TOPIC) signal = "owner";
    else if ((t0 === BIRTH_TOPICS.init8 || t0 === BIRTH_TOPICS.init64) && l.data && BigInt(l.data) === 1n) signal = "initialized";
    if (!signal) continue;
    const address = getAddress(l.address);
    const block = Number(BigInt(l.blockNumber));
    const prev = out.get(address);
    // Keep the earliest sighting of each address.
    if (!prev || block < prev.block) out.set(address, { address, block, tx: l.transactionHash, signal });
  }
  return [...out.values()].sort((a, b) => b.block - a.block);
}

export async function getLogs(client: PublicClient, topics: Array<Hex | null>, from: bigint, to: bigint): Promise<RpcLog[]> {
  for (let attempt = 0; ; attempt++) {
    try {
      return (await client.request({
        method: "eth_getLogs",
        params: [{ topics, fromBlock: `0x${from.toString(16)}`, toBlock: `0x${to.toString(16)}` }],
      } as never)) as unknown as RpcLog[];
    } catch (e) {
      if (attempt >= 4) throw e;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
}

/** Every birth between two blocks (inclusive), newest first. */
export async function scanBirths(client: PublicClient, fromBlock: bigint, toBlock: bigint, log?: (m: string) => void): Promise<Birth[]> {
  const logs: RpcLog[] = [];
  for (let from = fromBlock; from <= toBlock; from += BIRTH_SPAN + 1n) {
    const to = from + BIRTH_SPAN > toBlock ? toBlock : from + BIRTH_SPAN;
    const [own, i8, i64] = await Promise.all([
      getLogs(client, [BIRTH_TOPICS.ownership, ZERO_TOPIC], from, to),
      getLogs(client, [BIRTH_TOPICS.init8], from, to),
      getLogs(client, [BIRTH_TOPICS.init64], from, to),
    ]);
    logs.push(...own, ...i8, ...i64);
  }
  const births = birthsFromLogs(logs);
  log?.(`births: ${births.length} new contracts in blocks ${fromBlock}..${toBlock}`);
  return births;
}

/** Classify the newest `max` births by interface probes. */
export async function classifyBirths(client: PublicClient, births: Birth[], max: number, log?: (m: string) => void): Promise<DiscoveredContract[]> {
  const out: DiscoveredContract[] = [];
  const pick = births.slice(0, max);
  for (let i = 0; i < pick.length; i += 8) {
    const batch = await Promise.all(
      pick.slice(i, i + 8).map(async (b) => {
        try {
          const d = await classifyContract(client, b.address, b.block);
          d.tx = b.tx;
          return d;
        } catch {
          return null;
        }
      }),
    );
    for (const d of batch) if (d) out.push(d);
  }
  log?.(`classified ${out.length} of ${births.length} new contracts`);
  return out;
}
