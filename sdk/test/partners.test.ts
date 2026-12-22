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
    expect([...PARTNER_IDS].sort()).toEqual(["priors", "raeto"]);
  });

  describe("with every partner switched off", () => {
    it("keeps partner tokens out of the token list", async () => {
      const { CORE_TOKENS, HIDDEN_PARTNER_TOKENS, partnerOn } = await load("");
      expect(partnerOn("priors")).toBe(false);
      const symbols = CORE_TOKENS.map((t) => t.symbol);
      expect(symbols).not.toContain("PRIORS");
      expect(symbols).not.toContain("RAETO");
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

  describe("with one partner switched on", () => {
    it("lists that partner's token and keeps the other one out", async () => {
      const { CORE_TOKENS, HIDDEN_PARTNER_TOKENS, partnerOn } = await load(" Priors ");
      expect(partnerOn("priors")).toBe(true);
      expect(partnerOn("raeto")).toBe(false);
      const symbols = CORE_TOKENS.map((t) => t.symbol);
      expect(symbols).toContain("PRIORS");
      expect(symbols).not.toContain("RAETO");
      expect([...HIDDEN_PARTNER_TOKENS]).toEqual([addressOf("RAETO")]);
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
