/**
 * Uniswap V3 / V4 concentrated-liquidity math in bigint: TickMath.getSqrtRatioAtTick and the LiquidityAmounts
 * helpers, ported from the official contracts, plus the range and zap-split helpers Netrona's liquidity step uses.
 */

export const Q96 = 1n << 96n;
export const Q128 = 1n << 128n;
const MAX_UINT256 = (1n << 256n) - 1n;
export const MIN_TICK = -887272;
export const MAX_TICK = 887272;
export const MIN_SQRT_RATIO = 4295128739n;
export const MAX_SQRT_RATIO = 1461446703485210103287273052203988822378723970342n;

const STEPS: Array<[bigint, bigint]> = [
  [0x2n, 0xfff97272373d413259a46990580e213an],
  [0x4n, 0xfff2e50f5f656932ef12357cf3c7fdccn],
  [0x8n, 0xffe5caca7e10e4e61c3624eaa0941cd0n],
  [0x10n, 0xffcb9843d60f6159c9db58835c926644n],
  [0x20n, 0xff973b41fa98c081472e6896dfb254c0n],
  [0x40n, 0xff2ea16466c96a3843ec78b326b52861n],
  [0x80n, 0xfe5dee046a99a2a811c461f1969c3053n],
  [0x100n, 0xfcbe86c7900a88aedcffc83b479aa3a4n],
  [0x200n, 0xf987a7253ac413176f2b074cf7815e54n],
  [0x400n, 0xf3392b0822b70005940c7a398e4b70f3n],
  [0x800n, 0xe7159475a2c29b7443b29c7fa6e889d9n],
  [0x1000n, 0xd097f3bdfd2022b8845ad8f792aa5825n],
  [0x2000n, 0xa9f746462d870fdf8a65dc1f90e061e5n],
  [0x4000n, 0x70d869a156d2a1b890bb3df62baf32f7n],
  [0x8000n, 0x31be135f97d08fd981231505542fcfa6n],
  [0x10000n, 0x9aa508b5b7a84e1c677de54f3e99bc9n],
  [0x20000n, 0x5d6af8dedb81196699c329225ee604n],
  [0x40000n, 0x2216e584f5fa1ea926041bedfe98n],
  [0x80000n, 0x48a170391f7dc42444e8fa2n],
];

/** sqrt(1.0001^tick) as a Q64.96 number, exactly as TickMath computes it. */
export function getSqrtRatioAtTick(tick: number): bigint {
  if (!Number.isInteger(tick) || tick < MIN_TICK || tick > MAX_TICK) throw new Error(`Tick ${tick} is out of range`);
  const abs = BigInt(Math.abs(tick));
  let ratio = (abs & 0x1n) !== 0n ? 0xfffcb933bd6fad37aa2d162d1a594001n : 0x100000000000000000000000000000000n;
  for (const [bit, mul] of STEPS) if ((abs & bit) !== 0n) ratio = (ratio * mul) >> 128n;
  if (tick > 0) ratio = MAX_UINT256 / ratio;
  return (ratio >> 32n) + (ratio % (1n << 32n) === 0n ? 0n : 1n);
}

const sort = (a: bigint, b: bigint): [bigint, bigint] => (a > b ? [b, a] : [a, b]);

export function getLiquidityForAmount0(sqrtA: bigint, sqrtB: bigint, amount0: bigint): bigint {
  [sqrtA, sqrtB] = sort(sqrtA, sqrtB);
  return (amount0 * ((sqrtA * sqrtB) / Q96)) / (sqrtB - sqrtA);
}

export function getLiquidityForAmount1(sqrtA: bigint, sqrtB: bigint, amount1: bigint): bigint {
  [sqrtA, sqrtB] = sort(sqrtA, sqrtB);
  return (amount1 * Q96) / (sqrtB - sqrtA);
}

/** Largest liquidity the two amounts can fund at the current price. */
export function getLiquidityForAmounts(sqrtP: bigint, sqrtA: bigint, sqrtB: bigint, amount0: bigint, amount1: bigint): bigint {
  [sqrtA, sqrtB] = sort(sqrtA, sqrtB);
  if (sqrtP <= sqrtA) return getLiquidityForAmount0(sqrtA, sqrtB, amount0);
  if (sqrtP < sqrtB) {
    const l0 = getLiquidityForAmount0(sqrtP, sqrtB, amount0);
    const l1 = getLiquidityForAmount1(sqrtA, sqrtP, amount1);
    return l0 < l1 ? l0 : l1;
  }
  return getLiquidityForAmount1(sqrtA, sqrtB, amount1);
}

export function getAmount0ForLiquidity(sqrtA: bigint, sqrtB: bigint, liquidity: bigint): bigint {
  [sqrtA, sqrtB] = sort(sqrtA, sqrtB);
  return ((liquidity << 96n) * (sqrtB - sqrtA)) / sqrtB / sqrtA;
}

export function getAmount1ForLiquidity(sqrtA: bigint, sqrtB: bigint, liquidity: bigint): bigint {
  [sqrtA, sqrtB] = sort(sqrtA, sqrtB);
  return (liquidity * (sqrtB - sqrtA)) / Q96;
}

/** Token amounts a position of `liquidity` holds at the current price (rounded down, as the pool pays out). */
export function getAmountsForLiquidity(sqrtP: bigint, sqrtA: bigint, sqrtB: bigint, liquidity: bigint): { amount0: bigint; amount1: bigint } {
  [sqrtA, sqrtB] = sort(sqrtA, sqrtB);
  if (sqrtP <= sqrtA) return { amount0: getAmount0ForLiquidity(sqrtA, sqrtB, liquidity), amount1: 0n };
  if (sqrtP < sqrtB) return { amount0: getAmount0ForLiquidity(sqrtP, sqrtB, liquidity), amount1: getAmount1ForLiquidity(sqrtA, sqrtP, liquidity) };
  return { amount0: 0n, amount1: getAmount1ForLiquidity(sqrtA, sqrtB, liquidity) };
}

/** Price range of a liquidity step: the whole curve, or a band of ± pct around the current price. */
export type LpRange = "full" | number;

/** Usable ticks for a range: multiples of tickSpacing, the band widened outward so it always contains the price. */
export function rangeTicks(range: LpRange, currentTick: number, tickSpacing: number): { tickLower: number; tickUpper: number } {
  const minUsable = Math.ceil(MIN_TICK / tickSpacing) * tickSpacing;
  const maxUsable = Math.floor(MAX_TICK / tickSpacing) * tickSpacing;
  if (range === "full") return { tickLower: minUsable, tickUpper: maxUsable };
  if (!(range > 0 && range < 100)) throw new Error("Range must be above 0% and below 100%");
  const ln = Math.log(1.0001);
  const lo = currentTick + Math.floor(Math.log(1 - range / 100) / ln);
  const hi = currentTick + Math.ceil(Math.log(1 + range / 100) / ln);
  let tickLower = Math.floor(lo / tickSpacing) * tickSpacing;
  let tickUpper = Math.ceil(hi / tickSpacing) * tickSpacing;
  if (tickUpper === tickLower) tickUpper += tickSpacing;
  tickLower = Math.max(tickLower, minUsable);
  tickUpper = Math.min(tickUpper, maxUsable);
  return { tickLower, tickUpper };
}

/**
 * How much of a single-token input to swap into the pool's other token so the two amounts match the range's ratio
 * at the current price. Pool fee and price impact are ignored here; the dust they leave stays in the user's wallet.
 */
export function zapSplit(sqrtP: bigint, tickLower: number, tickUpper: number, amountIn: bigint, inIsToken0: boolean): bigint {
  const sqrtA = getSqrtRatioAtTick(tickLower);
  const sqrtB = getSqrtRatioAtTick(tickUpper);
  const unit = 1n << 64n;
  const { amount0, amount1 } = getAmountsForLiquidity(sqrtP, sqrtA, sqrtB, unit);
  if (amount0 === 0n) return inIsToken0 ? amountIn : 0n;
  if (amount1 === 0n) return inIsToken0 ? 0n : amountIn;
  const priceX192 = sqrtP * sqrtP; // token1 per token0, scaled by 2^192
  if (inIsToken0) {
    const value1In0 = (amount1 << 192n) / priceX192;
    const keep = (amountIn * amount0) / (amount0 + value1In0);
    return amountIn - keep;
  }
  const value0In1 = (amount0 * priceX192) >> 192n;
  const keep = (amountIn * amount1) / (amount1 + value0In1);
  return amountIn - keep;
}

/** Fees owed since the last checkpoint: (growth now - growth then) * liquidity / 2^128, with uint256 wraparound. */
export function feesOwed(growthInsideNow: bigint, growthInsideLast: bigint, liquidity: bigint): bigint {
  const diff = (growthInsideNow - growthInsideLast) & MAX_UINT256;
  return (diff * liquidity) / Q128;
}
