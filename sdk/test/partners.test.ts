import { afterEach, describe, expect, it, vi } from "vitest";
import ponsList from "../data/pons-tokens.4663.json";

// tokens.ts reads NEXT_PUBLIC_PARTNERS once when it loads, so every case loads it again with its own value.
async function load(partners: string) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_PARTNERS", partners);
  return import("../src/tokens");
}

const addressOf = (symbol: string) => ponsList.tokens.find((t) => t.symbol === symbol)!.address.toLowerCase();
const ETH = "0x0000000000000000000000000000000000000000";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("partner switch", () => {
  it("knows the partners from the Pons token list", async () => {
    const { PARTNER_IDS } = await load("");
    expect([...PARTNER_IDS].sort()).toEqual(["oak", "offrouter", "priors", "raeto", "texel"]);
  });

  describe("with every partner switched off", () => {
    it("keeps partner tokens out of the token list", async () => {
      const { CORE_TOKENS, HIDDEN_PARTNER_TOKENS, partnerOn } = await load("");
      expect(partnerOn("priors")).toBe(false);
      const symbols = CORE_TOKENS.map((t) => t.symbol);
      for (const s of ["PRIORS", "RAETO", "OFFROUTER", "OAK", "TEXEL"]) expect(symbols).not.toContain(s);
      expect(symbols).toContain("NTR");
      for (const t of CORE_TOKENS) expect(HIDDEN_PARTNER_TOKENS.has(t.address.toLowerCase())).toBe(false);
    });

    it("hides the partner protocol and markets that touch its token, nothing else", async () => {
      const { hiddenByPartner } = await load("");
      expect(hiddenByPartner({ id: "priors" })).toBe(true);
      expect(hiddenByPartner({ protocolId: "priors", id: "0x281210097f0dE7a8fB0000000000000000000000" })).toBe(true);
      expect(hiddenByPartner({ protocolId: "uniswap-v4", tokens: [ETH, addressOf("PRIORS")] })).toBe(true);
      expect(hiddenByPartner({ id: "delta" })).toBe(false);
      expect(hiddenByPartner({ id: "orbio" })).toBe(false);
      expect(hiddenByPartner({ protocolId: "uniswap-v4", tokens: [ETH] })).toBe(false);
    });
  });

  it("keeps the launch pool of a switched-off partner in discovery, and none of its other pools", async () => {
    await load("");
    const { keepsV4Pool } = await import("../src/discovery/build");
    const { ADDR } = await import("../src/chain");
    for (const s of ["RAETO", "OFFROUTER", "OAK", "TEXEL"]) expect(keepsV4Pool(ETH, addressOf(s), ADDR.PONS_V2_HOOK)).toBe(true);
    expect(keepsV4Pool(ADDR.USDG, addressOf("PRIORS"), ADDR.PONS_V2_HOOK)).toBe(true);
    expect(keepsV4Pool(ETH, addressOf("OAK"), ETH)).toBe(false);
    expect(keepsV4Pool(ETH, "0x00000000000000000000000000000000000000aa", ADDR.PONS_V2_HOOK)).toBe(false);
    expect(keepsV4Pool(ETH, ADDR.USDG, ETH)).toBe(true);
  });

  describe("with one partner switched on", () => {
    it("lists that partner's token and keeps the other one out", async () => {
      const { CORE_TOKENS, HIDDEN_PARTNER_TOKENS, partnerOn } = await load(" Priors ");
      expect(partnerOn("priors")).toBe(true);
      expect(partnerOn("raeto")).toBe(false);
      const symbols = CORE_TOKENS.map((t) => t.symbol);
      expect(symbols).toContain("PRIORS");
      expect(symbols).not.toContain("RAETO");
      // The Pons list is rebuilt on every refresh and its order changes, so only the members count.
      expect(HIDDEN_PARTNER_TOKENS).toEqual(new Set(["RAETO", "OFFROUTER", "OAK", "TEXEL"].map(addressOf)));
    });

    it("shows that partner's protocol and markets, and still hides the other one", async () => {
      const { hiddenByPartner } = await load("priors");
      expect(hiddenByPartner({ id: "priors" })).toBe(false);
      expect(hiddenByPartner({ protocolId: "uniswap-v4", tokens: [ETH, addressOf("PRIORS")] })).toBe(false);
      expect(hiddenByPartner({ id: "raeto" })).toBe(true);
      expect(hiddenByPartner({ protocolId: "uniswap-v4", tokens: [ETH, addressOf("RAETO")] })).toBe(true);
    });
  });
});
