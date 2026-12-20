import { describe, expect, it } from "vitest";
import { zeroAddress } from "viem";
import { ADDR, CORE_TOKENS, adapterForMarket, parseDeployment, ponsHookOf, v4Blocker, type Market } from "../src";

const NTR = "0x50A35D87Ab0f24482eE0A09A9eC95896AAD9FD58";
const pool = (hooks: string, fee = 0, liquidity = "1000"): Market =>
  ({ id: "0xfaa74f33b991104072e120ee7fe0689be323f5afc0ebcd7316143fa8f08bb222", protocolId: "uniswap-v4", kind: "uniswap-v4-pool", tokens: [zeroAddress, NTR], params: { fee, tickSpacing: 200, hooks }, state: { liquidity } }) as Market;

describe("Pons pools", () => {
  it("routes only the two checked Pons hooks", () => {
    expect(ponsHookOf(pool(ADDR.PONS_HOOK))).toBe("gen3");
    expect(ponsHookOf(pool(ADDR.PONS_V2_HOOK.toLowerCase()))).toBe("v2");
    expect(ponsHookOf(pool("0x08E52564Bad99E05a694b4809F397edcA417A080"))).toBeUndefined();
    expect(v4Blocker(pool(ADDR.PONS_HOOK))).toBeUndefined();
    expect(v4Blocker(pool("0x08E52564Bad99E05a694b4809F397edcA417A080"))).toMatch(/hook contract Netrona has not checked/);
    expect(v4Blocker(pool(ADDR.PONS_HOOK, 0, "0"))).toMatch(/no active liquidity/);
  });
  it("gives each hook its own adapter, and the plain V4 adapter keeps hook-free pools", () => {
    expect(adapterForMarket(pool(ADDR.PONS_HOOK))?.id).toBe("uniswap-v4-pons");
    expect(adapterForMarket(pool(ADDR.PONS_V2_HOOK))?.id).toBe("uniswap-v4-pons-v2");
    expect(adapterForMarket(pool(zeroAddress, 3000))?.id).toBe("uniswap-v4");
    const edges = adapterForMarket(pool(ADDR.PONS_HOOK))!.edges(pool(ADDR.PONS_HOOK), {} as never);
    expect(edges.map((e) => e.action)).toEqual(["swap", "swap"]);
    expect(edges.every((e) => e.status === "executable" && e.adapterId === "uniswap-v4-pons")).toBe(true);
  });
  it("lists NTR from the checked Pons list, and no Pons token copies a listed symbol", () => {
    const pons = CORE_TOKENS.filter((t) => t.source === "pons");
    expect(pons.some((t) => t.address === NTR && t.symbol === "NTR")).toBe(true);
    const others = new Set(CORE_TOKENS.filter((t) => t.source !== "pons").map((t) => t.symbol.toUpperCase()));
    expect(pons.filter((t) => others.has(t.symbol.toUpperCase()))).toEqual([]);
  });
  it("reads the Pons adapters from a deployment file when they are there", () => {
    const d = parseDeployment({ chainId: 4663, router: "0xA3b33Ce03A2A1c06FCf3D008C6f2893Beeb35A03", uniswapV4PonsAdapter: "0x0000000000000000000000000000000000000001" })!;
    expect(d.adapters["uniswap-v4-pons"]).toBe("0x0000000000000000000000000000000000000001");
    expect(d.adapters["uniswap-v4-pons-v2"]).toBeUndefined();
  });
});
