import { encodeFunctionData, keccak256, pad, toHex, type Address, type Hex, type PublicClient } from "viem";
import { ADDR, hasContract } from "./chain";
import { uniV3FactoryAbi, uniV3PoolAbi, v3PositionManagerAbi, v4PositionManagerAbi, v4StateViewAbi } from "./abis";
import { scanLogs } from "./discovery/logs";
import { encodePoolKey, encodeV4Decrease, type PoolKey } from "./adapters/uniswapShared";
import { feesOwed, getAmountsForLiquidity, getSqrtRatioAtTick } from "./uniswapMath";
import type { TxRequest } from "./types";

/**
 * Uniswap V3 and V4 liquidity positions of a wallet, read from the official position managers, and the
 * transactions that collect fees from or close them. Nothing here signs or sends.
 */
export type LpPosition = {
  protocolId: "uniswap-v3" | "uniswap-v4";
  tokenId: string;
  /** V3: pool address; V4: pool id */
  pool: string;
  token0: Address;
  token1: Address;
  fee: number;
  tickLower: number;
  tickUpper: number;
  currentTick: number;
  inRange: boolean;
  liquidity: bigint;
  /** what the position holds now at the current price */
  amount0: bigint;
  amount1: bigint;
  /** fees earned and not yet collected */
  fees0: bigint;
  fees1: bigint;
  /** V4 only: the pool key the position manager needs */
  key?: PoolKey;
};

const MAX128 = (1n << 128n) - 1n;
const TRANSFER = keccak256(toHex("Transfer(address,address,uint256)"));
const int24 = (x: bigint) => {
  const v = Number(x & 0xffffffn);
  return v >= 0x800000 ? v - 0x1000000 : v;
};
/** PositionInfo packing: | 200 bits poolId | 24 bits tickUpper | 24 bits tickLower | 8 bits hasSubscriber | */
export const decodePositionInfo = (info: bigint) => ({ tickLower: int24(info >> 8n), tickUpper: int24(info >> 32n) });
export const v4PoolId = (k: PoolKey) => keccak256(encodePoolKey(k));

async function readV3(client: PublicClient, user: Address, max: number): Promise<LpPosition[]> {
  const NPM = ADDR.UNI_V3_POSITION_MANAGER;
  const n = Number(await client.readContract({ address: NPM, abi: v3PositionManagerAbi, functionName: "balanceOf", args: [user] }));
  if (n === 0) return [];
  const idx = Array.from({ length: Math.min(n, max) }, (_, i) => BigInt(i));
  const ids = (await client.multicall({ allowFailure: false, contracts: idx.map((i) => ({ address: NPM, abi: v3PositionManagerAbi, functionName: "tokenOfOwnerByIndex" as const, args: [user, i] as const })) })) as bigint[];
  const infos = await client.multicall({ allowFailure: false, contracts: ids.map((id) => ({ address: NPM, abi: v3PositionManagerAbi, functionName: "positions" as const, args: [id] as const })) });
  const pools = (await client.multicall({
    allowFailure: false,
    contracts: infos.map((p) => ({ address: ADDR.UNI_V3_FACTORY, abi: uniV3FactoryAbi, functionName: "getPool" as const, args: [p[2], p[3], p[4]] as const })),
  })) as Address[];
  const slots = await client.multicall({ allowFailure: true, contracts: pools.map((p) => ({ address: p, abi: uniV3PoolAbi, functionName: "slot0" as const })) });
  const out: LpPosition[] = [];
  for (let i = 0; i < ids.length; i++) {
    const p = infos[i]!;
    const [, , token0, token1, fee, tickLower, tickUpper, liquidity] = p;
    const s = slots[i]!;
    if (s.status !== "success") continue;
    const [sqrtP, tick] = s.result as unknown as readonly [bigint, number];
    // Uncollected fees: what collect() would pay right now, simulated from the owner.
    const { result: owed } = await client.simulateContract({ account: user, address: NPM, abi: v3PositionManagerAbi, functionName: "collect", args: [{ tokenId: ids[i]!, recipient: user, amount0Max: MAX128, amount1Max: MAX128 }] });
    if (liquidity === 0n && owed[0] === 0n && owed[1] === 0n) continue; // closed position
    const a = getAmountsForLiquidity(sqrtP, getSqrtRatioAtTick(tickLower), getSqrtRatioAtTick(tickUpper), liquidity);
    out.push({ protocolId: "uniswap-v3", tokenId: ids[i]!.toString(), pool: pools[i]!, token0, token1, fee, tickLower, tickUpper, currentTick: tick, inRange: tick >= tickLower && tick < tickUpper, liquidity, amount0: a.amount0, amount1: a.amount1, fees0: owed[0], fees1: owed[1] });
  }
  return out;
}

async function readV4(client: PublicClient, user: Address, max: number): Promise<LpPosition[]> {
  const PM = ADDR.UNI_V4_POSITION_MANAGER;
  const latest = await client.getBlockNumber();
  const logs = await scanLogs(client, { address: PM, topic0: TRANSFER, topics: [null, pad(user, { size: 32 })], fromBlock: 0n, toBlock: latest });
  const candidates = [...new Set(logs.map((l) => BigInt(l.topics[3]!)))].reverse().slice(0, max * 2);
  if (!candidates.length) return [];
  const owners = await client.multicall({ allowFailure: true, contracts: candidates.map((id) => ({ address: PM, abi: v4PositionManagerAbi, functionName: "ownerOf" as const, args: [id] as const })) });
  const ids = candidates.filter((_, i) => owners[i]!.status === "success" && (owners[i]!.result as Address).toLowerCase() === user.toLowerCase()).slice(0, max);
  if (!ids.length) return [];
  const [infos, liqs] = await Promise.all([
    client.multicall({ allowFailure: false, contracts: ids.map((id) => ({ address: PM, abi: v4PositionManagerAbi, functionName: "getPoolAndPositionInfo" as const, args: [id] as const })) }),
    client.multicall({ allowFailure: false, contracts: ids.map((id) => ({ address: PM, abi: v4PositionManagerAbi, functionName: "getPositionLiquidity" as const, args: [id] as const })) }),
  ]);
  const out: LpPosition[] = [];
  for (let i = 0; i < ids.length; i++) {
    const [key, info] = infos[i] as unknown as [PoolKey, bigint];
    const liquidity = liqs[i] as bigint;
    const { tickLower, tickUpper } = decodePositionInfo(info);
    const poolId = v4PoolId(key);
    const salt = pad(toHex(ids[i]!), { size: 32 });
    const [slot0, now, last] = await client.multicall({
      allowFailure: false,
      contracts: [
        { address: ADDR.UNI_V4_STATE_VIEW, abi: v4StateViewAbi, functionName: "getSlot0", args: [poolId] },
        { address: ADDR.UNI_V4_STATE_VIEW, abi: v4StateViewAbi, functionName: "getFeeGrowthInside", args: [poolId, tickLower, tickUpper] },
        { address: ADDR.UNI_V4_STATE_VIEW, abi: v4StateViewAbi, functionName: "getPositionInfo", args: [poolId, PM, tickLower, tickUpper, salt] },
      ],
    });
    const [sqrtP, tick] = slot0 as readonly [bigint, number, number, number];
    const [g0, g1] = now as readonly [bigint, bigint];
    const [, l0, l1] = last as readonly [bigint, bigint, bigint];
    const fees0 = feesOwed(g0, l0, liquidity);
    const fees1 = feesOwed(g1, l1, liquidity);
    if (liquidity === 0n && fees0 === 0n && fees1 === 0n) continue;
    const a = getAmountsForLiquidity(sqrtP, getSqrtRatioAtTick(tickLower), getSqrtRatioAtTick(tickUpper), liquidity);
    out.push({ protocolId: "uniswap-v4", tokenId: ids[i]!.toString(), pool: poolId, token0: key.currency0, token1: key.currency1, fee: Number(key.fee), tickLower, tickUpper, currentTick: tick, inRange: tick >= tickLower && tick < tickUpper, liquidity, amount0: a.amount0, amount1: a.amount1, fees0, fees1, key });
  }
  return out;
}

/** Every open Uniswap V3 and V4 position of `user` (at most `max` per protocol). */
export async function readLpPositions(client: PublicClient, user: Address, max = 25): Promise<{ positions: LpPosition[]; failed: string[] }> {
  const failed: string[] = [];
  const parts = await Promise.all([
    hasContract(ADDR.UNI_V3_POSITION_MANAGER) ? readV3(client, user, max).catch((e) => (failed.push(`Uniswap V3 positions: ${(e as Error).message.slice(0, 120)}`), [])) : [],
    hasContract(ADDR.UNI_V4_POSITION_MANAGER) ? readV4(client, user, max).catch((e) => (failed.push(`Uniswap V4 positions: ${(e as Error).message.slice(0, 120)}`), [])) : [],
  ]);
  return { positions: parts.flat(), failed };
}

export type LpAction = { kind: "collect" } | { kind: "remove"; pct: number };

/**
 * Transactions for one position, sent by its owner straight to the official position manager:
 * collect pays out earned fees; remove takes `pct` of the liquidity out (with minimums from `slippageBps`) plus the
 * fees, and at 100% closes the position. Tokens go to the owner; a native ETH side of a V4 pool arrives as ETH.
 */
export function lpActionTxs(pos: LpPosition, action: LpAction, user: Address, deadline: bigint, slippageBps = 50): Array<TxRequest & { label: string }> {
  const id = BigInt(pos.tokenId);
  const cut = (x: bigint) => (x * BigInt(10_000 - slippageBps)) / 10_000n;
  if (action.kind === "remove" && !(action.pct >= 1 && action.pct <= 100)) throw new Error("Remove between 1% and 100%");
  const pct = action.kind === "remove" ? BigInt(Math.round(action.pct)) : 0n;
  const liq = (pos.liquidity * pct) / 100n;
  const min0 = cut((pos.amount0 * pct) / 100n);
  const min1 = cut((pos.amount1 * pct) / 100n);
  const close = action.kind === "remove" && action.pct === 100;
  const what = action.kind === "collect" ? "Collect fees" : close ? "Close the position" : `Remove ${action.pct}% of the liquidity`;

  if (pos.protocolId === "uniswap-v3") {
    const NPM = ADDR.UNI_V3_POSITION_MANAGER;
    const collect = encodeFunctionData({ abi: v3PositionManagerAbi, functionName: "collect", args: [{ tokenId: id, recipient: user, amount0Max: MAX128, amount1Max: MAX128 }] });
    if (action.kind === "collect") return [{ label: `${what} of Uniswap V3 position #${pos.tokenId}`, to: NPM, data: collect, value: 0n }];
    const calls: Hex[] = [];
    if (liq > 0n) calls.push(encodeFunctionData({ abi: v3PositionManagerAbi, functionName: "decreaseLiquidity", args: [{ tokenId: id, liquidity: liq, amount0Min: min0, amount1Min: min1, deadline }] }));
    calls.push(collect);
    if (close) calls.push(encodeFunctionData({ abi: v3PositionManagerAbi, functionName: "burn", args: [id] }));
    return [{ label: `${what} of Uniswap V3 position #${pos.tokenId} and collect the fees`, to: NPM, data: encodeFunctionData({ abi: v3PositionManagerAbi, functionName: "multicall", args: [calls] }), value: 0n }];
  }
  if (!pos.key) throw new Error("V4 position without its pool key");
  const data = encodeV4Decrease({ key: pos.key, tokenId: id, liquidity: liq, burn: close, amount0Min: action.kind === "collect" ? 0n : min0, amount1Min: action.kind === "collect" ? 0n : min1, to: user, deadline });
  return [{ label: `${what} of Uniswap V4 position #${pos.tokenId}${action.kind === "remove" ? " and collect the fees" : ""}`, to: ADDR.UNI_V4_POSITION_MANAGER, data, value: 0n }];
}
