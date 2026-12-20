import "server-only";
import { ADDR, erc20Abi, erc4626Abi, morphoAbi, orbioExchangeAbi, uniV3PoolAbi, type Market } from "@netrona/sdk";
import { rpc } from "./rpc";
import { getRegistry, shared } from "./data";

export type LiveState = { block: string; states: Record<string, Record<string, string>> };

/**
 * Current on-chain state of markets (liquidity, reserves, vault assets, market totals), read in one multicall.
 * Shared between concurrent requests and reused for 15 seconds; a failed read throws (no stale numbers).
 */
export async function liveState(markets: Market[]): Promise<LiveState> {
  const key = `live:${markets.map((m) => m.id).join(",").slice(0, 2000)}:${markets.length}`;
  return shared(key, 15_000, async () => {
    const client = rpc();
    const calls: any[] = [];
    const map: Array<{ id: string; field: string }> = [];
    for (const m of markets) {
      if (m.kind === "uniswap-v3-pool") {
        calls.push({ address: m.address, abi: uniV3PoolAbi, functionName: "liquidity" });
        map.push({ id: m.id, field: "liquidity" });
        calls.push({ address: m.tokens[0], abi: erc20Abi, functionName: "balanceOf", args: [m.address] });
        map.push({ id: m.id, field: "reserve0" });
        calls.push({ address: m.tokens[1], abi: erc20Abi, functionName: "balanceOf", args: [m.address] });
        map.push({ id: m.id, field: "reserve1" });
      } else if (m.kind === "erc4626-vault") {
        calls.push({ address: m.address, abi: erc4626Abi, functionName: "totalAssets" });
        map.push({ id: m.id, field: "totalAssets" });
      } else if (m.kind === "morpho-market") {
        calls.push({ address: ADDR.MORPHO_BLUE, abi: morphoAbi, functionName: "market", args: [m.id] });
        map.push({ id: m.id, field: "market" });
      } else if (m.kind === "orbio-exchange") {
        calls.push({ address: m.address, abi: orbioExchangeAbi, functionName: "depth" });
        map.push({ id: m.id, field: "depth" });
      }
    }
    const block = await client.getBlockNumber();
    const states: LiveState["states"] = {};
    for (let i = 0; i < calls.length; i += 200) {
      const r = await client.multicall({ contracts: calls.slice(i, i + 200), allowFailure: true, blockNumber: block });
      r.forEach((x, j) => {
        const { id, field } = map[i + j]!;
        states[id] ??= {};
        if (x.status !== "success") return;
        if (field === "market") {
          const s = x.result as readonly bigint[];
          states[id]!.totalSupplyAssets = String(s[0]);
          states[id]!.totalBorrowAssets = String(s[2]);
        } else if (field === "depth") {
          const d = x.result as readonly bigint[];
          states[id]!.creditAtoms = String(d[0]);
          states[id]!.usdgAtoms = String(d[1]);
        } else states[id]![field] = String(x.result);
      });
    }
    return { block: String(block), states };
  });
}

export const marketsOf = async (protocolId: string) => (await getRegistry()).markets.filter((m) => m.protocolId === protocolId);
