import { getAmountsForLiquidity, getLiquidityForAmounts, getSqrtRatioAtTick, rangeTicks, zapSplit, type LpRange } from "../uniswapMath";

/**
 * Single-token entry into a concentrated-liquidity position ("zap"): swap the share of the input that the range
 * needs in the other token through the same pool, then add both. Shared by the Uniswap V3 and V4 adapters.
 */
export type ZapQuote = {
  tickLower: number;
  tickUpper: number;
  /** input swapped into the other token (0 when the range needs only the input token) */
  swapIn: bigint;
  swapOut: bigint;
  swapMinOut: bigint;
  /** amounts offered to the position manager, token0 / token1 order */
  amount0: bigint;
  amount1: bigint;
  /** liquidity those amounts fund at the expected price */
  liquidity: bigint;
  /** liquidity asked for when the manager takes liquidity plus maximums (V4): funded even after `slippageBps` */
  liquidityAtMin: bigint;
  /** minimum amounts the manager must take (V3 mint mins) */
  amount0Min: bigint;
  amount1Min: bigint;
};

export const DEFAULT_RANGE: LpRange = 10;

const cut = (x: bigint, bps: number) => (x * BigInt(10_000 - bps)) / 10_000n;

export async function quoteZap(p: {
  sqrtPriceX96: bigint;
  tick: number;
  tickSpacing: number;
  inIsToken0: boolean;
  amountIn: bigint;
  range: LpRange;
  slippageBps: number;
  /** quote of the pool's own swap; may return the price after the swap (V3 quoter does) */
  quoteSwap: (amountIn: bigint, zeroForOne: boolean) => Promise<{ amountOut: bigint; sqrtPriceAfter?: bigint }>;
}): Promise<ZapQuote> {
  const { tickLower, tickUpper } = rangeTicks(p.range, p.tick, p.tickSpacing);
  const swapIn = zapSplit(p.sqrtPriceX96, tickLower, tickUpper, p.amountIn, p.inIsToken0);
  let swapOut = 0n;
  let sqrtAfter = p.sqrtPriceX96;
  if (swapIn > 0n) {
    const q = await p.quoteSwap(swapIn, p.inIsToken0);
    swapOut = q.amountOut;
    if (q.sqrtPriceAfter) sqrtAfter = q.sqrtPriceAfter;
  }
  const swapMinOut = cut(swapOut, p.slippageBps);
  const keep = p.amountIn - swapIn;
  const amount0 = p.inIsToken0 ? keep : swapMinOut;
  const amount1 = p.inIsToken0 ? swapMinOut : keep;
  const sqrtA = getSqrtRatioAtTick(tickLower);
  const sqrtB = getSqrtRatioAtTick(tickUpper);
  const liquidity = getLiquidityForAmounts(sqrtAfter, sqrtA, sqrtB, amount0, amount1);
  if (liquidity === 0n) throw new Error("The amount is too small to add liquidity in this range");
  const used = getAmountsForLiquidity(sqrtAfter, sqrtA, sqrtB, liquidity);
  const liquidityAtMin = getLiquidityForAmounts(sqrtAfter, sqrtA, sqrtB, cut(amount0, p.slippageBps), cut(amount1, p.slippageBps));
  return {
    tickLower,
    tickUpper,
    swapIn,
    swapOut,
    swapMinOut,
    amount0,
    amount1,
    liquidity,
    liquidityAtMin,
    amount0Min: cut(used.amount0, p.slippageBps),
    amount1Min: cut(used.amount1, p.slippageBps),
  };
}

/** Quote.extra round trip: bigint and number fields as strings */
export const zapToExtra = (z: ZapQuote): Record<string, string> => Object.fromEntries(Object.entries(z).map(([k, v]) => [k, String(v)]));
export const zapFromExtra = (x: Record<string, string> | undefined): ZapQuote => {
  if (!x?.tickLower) throw new Error("Liquidity step was built without its quote");
  const b = (k: string) => BigInt(x[k]!);
  return {
    tickLower: Number(x.tickLower),
    tickUpper: Number(x.tickUpper),
    swapIn: b("swapIn"),
    swapOut: b("swapOut"),
    swapMinOut: b("swapMinOut"),
    amount0: b("amount0"),
    amount1: b("amount1"),
    liquidity: b("liquidity"),
    liquidityAtMin: b("liquidityAtMin"),
    amount0Min: b("amount0Min"),
    amount1Min: b("amount1Min"),
  };
};

export const rangeLabel = (r: LpRange | undefined) => (r === "full" ? "full range" : `range ±${r ?? DEFAULT_RANGE}%`);
