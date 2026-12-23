import { erc4626Abi, parseAbi, type Address, type PublicClient } from "viem";
import type { Rule } from "../automation";
import { ADDR, IS_TESTNET } from "../chain";
import { isWorkflowVault } from "../curated";
import { hasPass, orderSlots } from "./access";

/**
 * Orders on NetronaAutomation: a limit buy, a take profit or a recurring buy is one rule whose minimum output per run
 * is its price. The contract refuses a run that would return less, so an order waits until the market pays its price.
 * A stop loss cannot be built this way: a minimum output only ever waits for a better price.
 */

/** Highest minimum an order may ask for, as a share of today's quote (10 times). */
export const ORDER_MAX_FLOOR_BPS = 100_000;
/** Longest life of a price order, in days. */
export const ORDER_MAX_DAYS = 30;
/** Smallest value of one run Netrona's keeper sends, in USD; a run into a vault costs more gas. */
export const ORDER_MIN_USD = 15;
export const ORDER_MIN_USD_VAULT = 35;

/** Minimum output as a share of today's quote, for buying `pct` percent cheaper than now. */
export const floorForBuyBelow = (pct: number): number => Math.round(10_000 / (1 - pct / 100));
/** Minimum output as a share of today's quote, for selling `pct` percent higher than now. */
export const floorForSellAbove = (pct: number): number => Math.round(10_000 * (1 + pct / 100));

type KeeperRule = Pick<Rule, "id" | "owner" | "active" | "runs" | "maxRuns" | "expiry">;

export const isOpenRule = (r: Pick<Rule, "active" | "runs" | "maxRuns" | "expiry">, now: number): boolean => r.active && r.runs < r.maxRuns && now <= r.expiry;

/**
 * Splits open rules into the ones Netrona's keeper runs and the ones that wait for a slot. Per owner the oldest come
 * first, as many as the balance opens. An owner whose balance could not be read keeps the free slot.
 */
export function assignSlots<T extends KeeperRule>(rules: readonly T[], now: number, balances: ReadonlyMap<string, bigint | null>): { served: T[]; waiting: T[] } {
  const served: T[] = [];
  const waiting: T[] = [];
  const used = new Map<string, number>();
  for (const r of rules.filter((x) => isOpenRule(x, now)).sort((a, b) => a.id - b.id)) {
    const k = r.owner.toLowerCase();
    const n = used.get(k) ?? 0;
    used.set(k, n + 1);
    (n < orderSlots(balances.get(k)) ? served : waiting).push(r);
  }
  return { served, waiting };
}

/** Of the rules the keeper runs, the ones checked between two full passes: those of wallets with Netrona Pass. */
export const passRules = <T extends Pick<Rule, "owner">>(served: readonly T[], balances: ReadonlyMap<string, bigint | null>): T[] => served.filter((r) => hasPass(balances.get(r.owner.toLowerCase())));

/** Uniswap V3 WETH/USDG 0.05%: the reference for valuing an order. */
const WETH_USDG_POOL: Address = "0x52e65B17fB6E5BA00Ed806f37Afcd2DaA50271Ca";
const poolAbi = parseAbi(["function slot0() view returns (uint160 sqrtPriceX96, int24, uint16, uint16, uint16, uint8, bool)", "function token0() view returns (address)"]);

/** USD per ETH from the WETH/USDG pool, or null where that pool does not exist. */
export async function readEthUsd(client: PublicClient): Promise<number | null> {
  if (IS_TESTNET) return null;
  const [slot, t0] = await Promise.all([
    client.readContract({ address: WETH_USDG_POOL, abi: poolAbi, functionName: "slot0" }),
    client.readContract({ address: WETH_USDG_POOL, abi: poolAbi, functionName: "token0" }),
  ]);
  const p = (Number(slot[0]) / 2 ** 96) ** 2;
  return (t0.toLowerCase() === ADDR.WETH.toLowerCase() ? p : 1 / p) * 1e12;
}

/** USD value of an amount of USDG or WETH, or null for any other token. */
export function stableUsd(token: string, amount: bigint, ethUsd: number | null): number | null {
  const t = token.toLowerCase();
  if (t === ADDR.USDG.toLowerCase()) return Number(amount) / 1e6;
  if (t === ADDR.WETH.toLowerCase() && ethUsd !== null) return (Number(amount) / 1e18) * ethUsd;
  return null;
}

/**
 * USD value of one run: what it spends when that is USDG or WETH, else the minimum it must return, read through a
 * vault's own share price when it ends in one. Null when no side can be valued.
 */
export async function orderValueUsd(client: PublicClient, r: Pick<Rule, "tokenIn" | "tokenOut" | "amountPerRun" | "minOutPerRun">, ethUsd: number | null): Promise<number | null> {
  const direct = stableUsd(r.tokenIn, r.amountPerRun, ethUsd) ?? stableUsd(r.tokenOut, r.minOutPerRun, ethUsd);
  if (direct !== null || !isWorkflowVault(r.tokenOut)) return direct;
  const [asset, assets] = await client.multicall({
    allowFailure: false,
    contracts: [
      { address: r.tokenOut, abi: erc4626Abi, functionName: "asset" },
      { address: r.tokenOut, abi: erc4626Abi, functionName: "convertToAssets", args: [r.minOutPerRun] },
    ],
  });
  return stableUsd(asset, assets, ethUsd);
}

export const orderMinUsd = (tokenOut: string): number => (isWorkflowVault(tokenOut) ? ORDER_MIN_USD_VAULT : ORDER_MIN_USD);
