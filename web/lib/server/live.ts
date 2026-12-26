import "server-only";
import { ADDR, deltaFullRangeAmounts, deltaVaultAbi, erc20Abi, erc4626Abi, morphoAbi, orbioExchangeAbi, priorsPoolAbi, uniV3PoolAbi, type Market } from "@netrona/sdk";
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
      } else if (m.kind === "texel-credits") {
        calls.push({ address: ADDR.USDG, abi: erc20Abi, functionName: "balanceOf", args: [m.address] });
        map.push({ id: m.id, field: "usdgHeld" });
      } else if (m.kind === "blend-basket") {
        calls.push({ address: m.address, abi: erc20Abi, functionName: "totalSupply" });
        map.push({ id: m.id, field: "totalSupply" });
      } else if (m.kind === "priors-pool") {
        calls.push({ address: m.address, abi: priorsPoolAbi, functionName: "totalAssets" });
        map.push({ id: m.id, field: "totalAssets" });
        calls.push({ address: m.address, abi: priorsPoolAbi, functionName: "poolLiquidity" });
        map.push({ id: m.id, field: "poolLiquidity" });
      } else if (m.kind === "delta-vault" && typeof m.params.pool === "string") {
        // a full-range position: what the vault holds follows from its liquidity and the pool price
        calls.push({ address: m.address, abi: deltaVaultAbi, functionName: "totalLiquidity" });
        map.push({ id: m.id, field: "deltaLiquidity" });
        calls.push({ address: m.params.pool, abi: uniV3PoolAbi, functionName: "slot0" });
        map.push({ id: m.id, field: "deltaSlot0" });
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
        } else if (field === "deltaSlot0") {
          states[id]!.sqrtPriceX96 = String((x.result as readonly bigint[])[0]);
        } else states[id]![field] = String(x.result);
      });
    }
    for (const m of markets) {
      const s = states[m.id];
      if (m.kind !== "delta-vault" || !s?.deltaLiquidity || !s.sqrtPriceX96) continue;
      const { amount0, amount1 } = deltaFullRangeAmounts(BigInt(s.deltaLiquidity), BigInt(s.sqrtPriceX96));
      s.reserve0 = String(amount0);
      s.reserve1 = String(amount1);
    }
    return { block: String(block), states };
  });
}

export const marketsOf = async (protocolId: string) => (await getRegistry()).markets.filter((m) => m.protocolId === protocolId);
