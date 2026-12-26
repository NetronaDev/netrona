import { describe, expect, it } from "vitest";
import { zeroAddress } from "viem";
import registry from "../data/registry.4663.json";
import { ADDR } from "../src/chain";
import { adapterForMarket, isIndexPool, v4Blocker } from "../src/adapters";
import type { Market } from "../src/types";

const pool = (registry.markets as unknown as Market[]).find((m) => m.params.hooks === ADDR.INDEX_HOOK)!;

describe("$INDEX pool", () => {
  it("is in the registry, executable, and owned by its wallet only adapter", () => {
    expect(isIndexPool(pool)).toBe(true);
    expect(v4Blocker(pool)).toBeUndefined();
    expect(adapterForMarket(pool)?.id).toBe("uniswap-v4-index");
  });

  it("refuses any other pool on the same hook", () => {
    const others: Market[] = [
      { ...pool, params: { ...pool.params, fee: 2500 } },
      { ...pool, params: { ...pool.params, tickSpacing: 25 } },
      { ...pool, tokens: [zeroAddress, ADDR.USDG] },
      { ...pool, tokens: [ADDR.USDG, ADDR.INDEX_TOKEN] },
    ];
    for (const m of others) expect(v4Blocker(m)).toBe("Pool has a hook contract Netrona has not checked");
  });
});
