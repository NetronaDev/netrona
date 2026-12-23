import { describe, expect, it } from "vitest";
import { zeroAddress, type PublicClient } from "viem";
import { ADDR } from "../src/chain";
import { floorForBuyBelow, floorForSellAbove } from "../src/ntr/orders";
import { orderSide, priceGapPct, quoteRule } from "../src/ntr/orderView";

const COIN = "0x50A35D87Ab0f24482eE0A09A9eC95896AAD9FD58";
const VAULT = "0xBeEff033F34C046626B8D0A041844C5d1A5409dd";

describe("order side", () => {
  it("buys with USDG or Ethereum, sells anything else", () => {
    expect(orderSide(ADDR.USDG, COIN)).toBe("buy");
    expect(orderSide(ADDR.USDG, ADDR.WETH)).toBe("buy");
    expect(orderSide(ADDR.WETH, COIN)).toBe("buy");
    expect(orderSide(COIN, ADDR.USDG)).toBe("sell");
    expect(orderSide(COIN, ADDR.WETH)).toBe("sell");
    expect(orderSide(ADDR.WETH, ADDR.USDG)).toBe("sell");
    expect(orderSide(ADDR.WETH, VAULT, ADDR.USDG)).toBe("sell");
  });
});

describe("distance to the price", () => {
  const quote = 1_000_000_000n;
  const minimum = (floorBps: number) => (quote * BigInt(floorBps)) / 10_000n;

  it("reads back the percent an order was opened with", () => {
    expect(priceGapPct("buy", quote, minimum(floorForBuyBelow(10)))).toBeCloseTo(10, 1);
    expect(priceGapPct("sell", quote, minimum(floorForSellAbove(10)))).toBeCloseTo(10, 1);
  });

  it("is zero once the quote pays the minimum, and unknown without a quote", () => {
    expect(priceGapPct("buy", quote, quote)).toBe(0);
    expect(priceGapPct("sell", quote * 2n, quote)).toBe(0);
    expect(priceGapPct("buy", 0n, quote)).toBeNull();
    expect(priceGapPct("sell", quote, 0n)).toBeNull();
  });
});

describe("quote of a rule's own route", () => {
  const rule = { amountPerRun: 1_000n, steps: [{ adapter: zeroAddress, tokenIn: ADDR.USDG, tokenOut: COIN, minOut: 0n, data: "0x" }] } as never;
  const empty = { nodes: [], actions: [], structure: [], unsupported: [] };

  it("is unknown when a step matches no pool", async () => {
    expect(await quoteRule({} as PublicClient, { markets: [] } as never, empty, { adapters: {} } as never, rule, 10)).toBeNull();
  });
});
