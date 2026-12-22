import { afterEach, describe, expect, it, vi } from "vitest";

/** GET /api/v1/adapters follows the partner switch: the token list reads it at import, so each case loads it fresh. */
async function protocolIds(partners: string): Promise<string[]> {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_PARTNERS", partners);
  const { GET } = await import("../app/api/v1/adapters/route");
  const body = (await GET().json()) as { adapters: Array<{ protocolId: string }> };
  return body.adapters.map((a) => a.protocolId);
}

afterEach(() => vi.unstubAllEnvs());

describe("GET /api/v1/adapters", () => {
  it("leaves out adapters of switched-off partners and keeps the rest", async () => {
    const ids = await protocolIds("priors");
    expect(ids).toContain("priors");
    expect(ids).toContain("uniswap-v3");
    expect(ids).toContain("delta");
    expect(ids).not.toContain("texel");
  });

  it("lists a partner's adapter once the partner is switched on", async () => {
    expect(await protocolIds("priors,texel")).toContain("texel");
  });
});
