import { describe, expect, it } from "vitest";
import { decodeAbiParameters, decodeFunctionData, zeroAddress, type Address } from "viem";
import {
  ADDR,
  adapterForMarket,
  buildGraph,
  noLiquidity,
  parseDeployment,
  priorsMarket,
  priorsPoolAbi,
  priorsWithdrawTxs,
  validateWorkflow,
  type Market,
  type Registry,
} from "../src";

const USER = "0x00000000000000000000000000000000000000AA" as Address;
// at block ~143.2M: 9,154.5 USDG in the pool, 8,190.5 shares
const market = (state: Record<string, string> = { totalAssets: "9154505755", totalShares: "8190497876", poolLiquidity: "7469879175", seeded: "true", pausedUntil: "0" }): Market => priorsMarket(state);
const registry = (m: Market): Registry => ({ chainId: 4663, generatedAt: "", block: 1, protocols: [], markets: [m] }) as unknown as Registry;
const wf = (token: string) => ({
  spec: "netrona.workflow/1",
  chainId: 4663,
  name: "x",
  input: { token, amount: "25" },
  branches: [{ shareBps: 10_000, steps: [{ id: "a", action: "deposit", vault: ADDR.PRIORS_POOL }] }],
  settings: { mode: "auto", slippageBps: 50, deadlineMinutes: 20 },
});

describe("Priors credit pool", () => {
  it("is one market on the pool, USDG in, ending as a position", () => {
    const m = market();
    expect(adapterForMarket(m)?.id).toBe("priors");
    const edges = buildGraph(registry(m)).actions.filter((e) => e.protocolId === "priors");
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({ action: "deposit", tokenIn: ADDR.USDG, tokenOut: zeroAddress, marketId: ADDR.PRIORS_POOL, status: "executable" });
  });

  it("is not executable while paused or before the pool opens", () => {
    const later = String(Math.floor(Date.now() / 1000) + 3600);
    expect(adapterForMarket(market())!.edges(market({ totalAssets: "1", seeded: "true", pausedUntil: later }), registry(market()))[0]!.status).toBe("theoretical");
    expect(noLiquidity(market({ totalAssets: "0", seeded: "false" }))).toBe("The pool is not open yet");
    expect(noLiquidity(market())).toBeNull();
  });

  it("deposits straight from the wallet with an exact approval and shares credited to the user", () => {
    const m = market();
    const spec = adapterForMarket(m)!;
    const edge = spec.edges(m, registry(m))[0]!;
    const tx = spec.buildDirect(edge, m, { amountIn: 25_000_000n, minOut: 0n, user: USER, deadline: 0n, nativeIn: false, extra: { shares: "22360000", slippageBps: "50" } });
    expect(tx.to).toBe(ADDR.PRIORS_POOL);
    expect(tx.approval).toEqual({ token: ADDR.USDG, spender: ADDR.PRIORS_POOL, amount: 25_000_000n });
    const d = decodeFunctionData({ abi: priorsPoolAbi, data: tx.data });
    expect(d.functionName).toBe("deposit");
    expect(d.args).toEqual([25_000_000n, USER, 22_248_200n]);
  });

  it("encodes the router step with the quote less slippage as minShares", () => {
    const m = market();
    const spec = adapterForMarket(m)!;
    const data = spec.encodeRouterData(spec.edges(m, registry(m))[0]!, m, { amountIn: 1n, expectedOut: 1_000_000n, slippageBps: 100 });
    expect(decodeAbiParameters([{ type: "uint256" }], data)[0]).toBe(990_000n);
  });

  it("validates a deposit of USDG and refuses another token", () => {
    const reg = registry(market());
    expect(validateWorkflow(wf(ADDR.USDG) as never, reg).issues.filter((i) => i.level === "error")).toEqual([]);
    expect(validateWorkflow(wf(ADDR.WETH) as never, reg).issues.some((i) => /takes USDG/.test(i.message))).toBe(true);
  });

  it("reads the Priors adapter from a deployment file when it is there", () => {
    const d = parseDeployment({ chainId: 4663, router: "0xA3b33Ce03A2A1c06FCf3D008C6f2893Beeb35A03", priorsPoolAdapter: "0x0000000000000000000000000000000000000003" })!;
    expect(d.adapters.priors).toBe("0x0000000000000000000000000000000000000003");
  });

  it("withdraws every share to the wallet", () => {
    const p = { marketId: ADDR.PRIORS_POOL, name: "Priors credit pool", pool: ADDR.PRIORS_POOL, shares: 1234n, assets: 1380n, payout: 1373n, exitFee: 7n, feeFreeAt: 1, poolLiquidity: 10n ** 9n };
    const [tx] = priorsWithdrawTxs(p, USER);
    const d = decodeFunctionData({ abi: priorsPoolAbi, data: tx!.data });
    expect(d.functionName).toBe("withdraw");
    expect(d.args).toEqual([1234n, USER]);
    expect(tx!.to).toBe(ADDR.PRIORS_POOL);
  });
});
