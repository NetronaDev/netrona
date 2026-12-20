import { describe, expect, it } from "vitest";
import { ADDR, CORE_TOKENS, adapterForMarket, noLiquidity, orbioExchangeAdapter, parseDeployment, type Market } from "../src";

const book = (state: Record<string, string>): Market => ({
  id: ADDR.ORBIO_EXCHANGE,
  protocolId: "orbio",
  kind: "orbio-exchange",
  address: ADDR.ORBIO_EXCHANGE,
  tokens: [ADDR.USDG, ADDR.ORBIO_CREDIT],
  name: "Orbio CREDIT exchange",
  params: { maxFills: 64 },
  state,
});

describe("Orbio CREDIT exchange", () => {
  it("lists CREDIT with 6 decimals", () => {
    const c = CORE_TOKENS.find((t) => t.address === ADDR.ORBIO_CREDIT);
    expect(c).toMatchObject({ symbol: "CREDIT", decimals: 6, kind: "token", source: "listed" });
  });
  it("only buys CREDIT with USDG", () => {
    const m = book({ creditAtoms: "1000000", paused: "false" });
    expect(adapterForMarket(m)?.id).toBe("orbio-exchange");
    const edges = orbioExchangeAdapter.edges(m, {} as never);
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({ action: "swap", tokenIn: ADDR.USDG, tokenOut: ADDR.ORBIO_CREDIT, status: "executable" });
  });
  it("is not offered when the book is empty or paused", () => {
    expect(noLiquidity(book({ creditAtoms: "1000000", paused: "false" }))).toBeNull();
    expect(noLiquidity(book({ creditAtoms: "0", paused: "false" }))).toMatch(/No CREDIT for sale/);
    expect(noLiquidity(book({ creditAtoms: "1000000", paused: "true" }))).toMatch(/paused/);
  });
  it("buys from the user's wallet with an exact USDG approval and the step minimum", () => {
    const m = book({});
    const tx = orbioExchangeAdapter.buildDirect(orbioExchangeAdapter.edges(m, {} as never)[0]!, m, { amountIn: 10_000_000n, minOut: 17_000_000n, user: "0x000000000000000000000000000000000000dEaD", deadline: 0n, nativeIn: false });
    expect(tx.to).toBe(ADDR.ORBIO_EXCHANGE);
    expect(tx.approval).toEqual({ token: ADDR.USDG, spender: ADDR.ORBIO_EXCHANGE, amount: 10_000_000n });
    expect(tx.data.startsWith("0x")).toBe(true);
  });
  it("reads its on-chain adapter from the deployment file", () => {
    const d = parseDeployment({ chainId: 4663, router: "0xA3b33Ce03A2A1c06FCf3D008C6f2893Beeb35A03", orbioExchangeAdapter: "0x0000000000000000000000000000000000000002" })!;
    expect(d.adapters["orbio-exchange"]).toBe("0x0000000000000000000000000000000000000002");
  });
});
