import { describe, expect, it } from "vitest";
import { CORE_TOKENS, HIDDEN_PARTNER_TOKENS, PARTNER_IDS, hiddenByPartner, partnerOn } from "../src";

// NEXT_PUBLIC_PARTNERS is unset in tests, so every partner is switched off.
describe("partner switch", () => {
  it("knows the partners from the Pons token list", () => {
    expect([...PARTNER_IDS].sort()).toEqual(["priors", "raeto"]);
    expect(partnerOn("priors")).toBe(false);
  });

  it("keeps switched-off partner tokens out of the token list", () => {
    const symbols = CORE_TOKENS.map((t) => t.symbol);
    expect(symbols).not.toContain("PRIORS");
    expect(symbols).not.toContain("RAETO");
    expect(symbols).toContain("NTR");
    for (const t of CORE_TOKENS) expect(HIDDEN_PARTNER_TOKENS.has(t.address.toLowerCase())).toBe(false);
  });

  it("hides the partner protocol and markets that touch its token, nothing else", () => {
    expect(hiddenByPartner({ id: "priors" })).toBe(true);
    expect(hiddenByPartner({ protocolId: "priors", id: "0x281210097f0dE7a8fB0000000000000000000000" })).toBe(true);
    const priorsToken = [...HIDDEN_PARTNER_TOKENS][0]!;
    expect(hiddenByPartner({ protocolId: "uniswap-v4", tokens: ["0x0000000000000000000000000000000000000000", priorsToken] })).toBe(true);
    expect(hiddenByPartner({ id: "delta" })).toBe(false);
    expect(hiddenByPartner({ id: "orbio" })).toBe(false);
    expect(hiddenByPartner({ protocolId: "uniswap-v4", tokens: ["0x0000000000000000000000000000000000000000"] })).toBe(false);
  });
});
