import { describe, expect, it } from "vitest";
import {
  MAX_SQRT_RATIO,
  MAX_TICK,
  MIN_SQRT_RATIO,
  MIN_TICK,
  Q96,
  feesOwed,
  getAmountsForLiquidity,
  getLiquidityForAmounts,
  getSqrtRatioAtTick,
  rangeTicks,
  zapSplit,
} from "../src/uniswapMath";

describe("TickMath", () => {
  it("matches the contract at 0 and at both ends", () => {
    expect(getSqrtRatioAtTick(0)).toBe(Q96);
    expect(getSqrtRatioAtTick(MIN_TICK)).toBe(MIN_SQRT_RATIO);
    expect(getSqrtRatioAtTick(MAX_TICK)).toBe(MAX_SQRT_RATIO);
  });
  it("matches known values from the Uniswap test suite", () => {
    expect(getSqrtRatioAtTick(50)).toBe(79426470787362580746886972461n);
    expect(getSqrtRatioAtTick(-50)).toBe(79030349367926598376800521322n);
    expect(getSqrtRatioAtTick(100)).toBe(79625275426524748796330556128n);
  });
  it("refuses ticks outside the curve", () => {
    expect(() => getSqrtRatioAtTick(MAX_TICK + 1)).toThrow();
  });
});

describe("liquidity amounts", () => {
  const sqrtA = getSqrtRatioAtTick(-1000);
  const sqrtB = getSqrtRatioAtTick(1000);
  const sqrtP = Q96;
  it("round-trips amounts through liquidity without creating tokens", () => {
    const L = getLiquidityForAmounts(sqrtP, sqrtA, sqrtB, 10n ** 18n, 10n ** 18n);
    const { amount0, amount1 } = getAmountsForLiquidity(sqrtP, sqrtA, sqrtB, L);
    expect(amount0 <= 10n ** 18n && amount1 <= 10n ** 18n).toBe(true);
    expect(amount0 > 10n ** 18n - 10n ** 12n || amount1 > 10n ** 18n - 10n ** 12n).toBe(true);
  });
  it("holds only token0 below the range and only token1 above it", () => {
    expect(getAmountsForLiquidity(sqrtA - 1n, sqrtA, sqrtB, 10n ** 12n).amount1).toBe(0n);
    expect(getAmountsForLiquidity(sqrtB, sqrtA, sqrtB, 10n ** 12n).amount0).toBe(0n);
  });
  it("computes fees with wraparound", () => {
    expect(feesOwed(5n, (1n << 256n) - 5n, 1n << 128n)).toBe(10n);
  });
});

describe("ranges and the zap split", () => {
  it("full range uses the outermost usable ticks", () => {
    expect(rangeTicks("full", 0, 60)).toEqual({ tickLower: -887220, tickUpper: 887220 });
  });
  it("a band contains the current tick and sits on the spacing", () => {
    const r = rangeTicks(10, 1234, 60);
    expect(r.tickLower % 60).toBe(0);
    expect(r.tickUpper % 60).toBe(0);
    expect(r.tickLower < 1234 && r.tickUpper > 1234).toBe(true);
  });
  it("swaps about half for a symmetric band at price 1", () => {
    const s = zapSplit(Q96, -1000, 1000, 1_000_000n, true);
    expect(s > 490_000n && s < 510_000n).toBe(true);
    const t = zapSplit(Q96, -1000, 1000, 1_000_000n, false);
    expect(t > 490_000n && t < 510_000n).toBe(true);
  });
  it("swaps nothing or everything when the range sits on one side of the price", () => {
    expect(zapSplit(Q96, 100, 1000, 1_000n, true)).toBe(0n);
    expect(zapSplit(Q96, 100, 1000, 1_000n, false)).toBe(1_000n);
  });
});
