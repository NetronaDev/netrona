import { describe, expect, it } from "vitest";
import type { PublicClient } from "viem";
import { canRunRule, isPriceOrder } from "../src/automation";

const dep = { automation: "0x2000000000000000000000000000000000000002" } as never;
const rule = { id: 3, steps: [] };
const caller = "0x1111111111111111111111111111111111111111";

describe("price orders", () => {
  it("are one run with a minimum output", () => {
    expect(isPriceOrder({ maxRuns: 1, minOutPerRun: 5n })).toBe(true);
    expect(isPriceOrder({ maxRuns: 4, minOutPerRun: 5n })).toBe(false);
    expect(isPriceOrder({ maxRuns: 1, minOutPerRun: 0n })).toBe(false);
    // the rules route sends amounts as strings
    expect(isPriceOrder({ maxRuns: 1, minOutPerRun: "0" as never })).toBe(false);
  });

  it("can run only when the simulation succeeds", async () => {
    const calls: unknown[] = [];
    const ok = { call: async (a: unknown) => (calls.push(a), {}) } as unknown as PublicClient;
    const reverts = { call: async () => Promise.reject(new Error("FinalSlippage")) } as unknown as PublicClient;
    expect(await canRunRule(ok, dep, rule, caller)).toBe(true);
    expect(calls[0]).toMatchObject({ account: caller, to: "0x2000000000000000000000000000000000000002" });
    expect(await canRunRule(reverts, dep, rule, caller)).toBe(false);
  });
});
