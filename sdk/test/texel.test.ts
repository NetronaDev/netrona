import { describe, expect, it } from "vitest";
import { decodeFunctionData, zeroAddress, type Address } from "viem";
import { ADDR, adapterForMarket, buildGraph, erc20Abi, noLiquidity, planWorkflow, texelMarket, validateWorkflow, type Deployment, type Market, type Registry } from "../src";

const USER = "0x00000000000000000000000000000000000000AA" as Address;
const OPERATOR = "0xB376d8F5b1Ad0E7aCa4EbbF02e06Fc56fCC7dE52";
const market = (state: Record<string, string> = { usdgHeld: "86669724", operator: OPERATOR }): Market => texelMarket(state);
const registry = (m: Market): Registry => ({ chainId: 4663, generatedAt: "", block: 1, protocols: [], markets: [m] }) as unknown as Registry;
const wf = (token: string, amount = "10", mode = "auto") => ({
  spec: "netrona.workflow/1",
  chainId: 4663,
  name: "x",
  input: { token, amount },
  branches: [{ shareBps: 10_000, steps: [{ id: "a", action: "deposit", vault: ADDR.TEXEL_CREDITS }] }],
  settings: { mode, slippageBps: 50, deadlineMinutes: 20 },
});
// the plan reads only the block; a router is deployed, so "auto" would pick atomic for any other step
const client = {
  readContract: async () => {
    throw new Error("no contract read expected");
  },
  getBlockNumber: async () => 1n,
  getBlock: async () => ({ timestamp: 1_000n }),
} as never;
const dep = { chainId: 4663, router: "0xA3b33Ce03A2A1c06FCf3D008C6f2893Beeb35A03", adapters: {} } as unknown as Deployment;
const plan = (amount: string, mode?: string) => planWorkflow(client, registry(market()), wf(ADDR.USDG, amount, mode) as never, { user: USER, deployment: dep });

describe("Texel credits", () => {
  it("is one market, USDG in, ending the branch", () => {
    const m = market();
    expect(adapterForMarket(m)?.id).toBe("texel");
    const edges = buildGraph(registry(m)).actions.filter((e) => e.protocolId === "texel");
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({ action: "deposit", tokenIn: ADDR.USDG, tokenOut: zeroAddress, status: "executable" });
  });

  it("is not executable without an operator or with an unread state", () => {
    expect(noLiquidity(market())).toBeNull();
    for (const s of [{}, { usdgHeld: "1", operator: zeroAddress }] as Record<string, string>[]) {
      const m = market(s);
      expect(noLiquidity(m)).toMatch(/not taking payments/);
      expect(adapterForMarket(m)!.edges(m, registry(m))[0]!.status).toBe("theoretical");
    }
  });

  it.each(["auto", "atomic"])("pays from the user's wallet in %s mode, never through the router", async (mode) => {
    const p = await plan("10", mode);
    expect(p.mode).toBe("stepwise");
    expect(p.approvals).toEqual([]);
    const txs = p.branches[0]!.txs;
    expect(txs).toHaveLength(1);
    expect(txs[0]).toMatchObject({ to: ADDR.USDG, value: 0n });
    const d = decodeFunctionData({ abi: erc20Abi, data: txs[0]!.data });
    expect(d.functionName).toBe("transfer");
    expect(d.args).toEqual([ADDR.TEXEL_CREDITS, 10_000_000n]);
  });

  it("refuses less than 5 and more than 1,000 USDG, and router data", async () => {
    await expect(plan("4.99")).rejects.toThrow(/at least 5 USDG/);
    await expect(plan("1000.01")).rejects.toThrow(/at most 1,000 USDG/);
    await expect(plan("5")).resolves.toBeTruthy();
    await expect(plan("1000")).resolves.toBeTruthy();
    const m = market();
    const a = adapterForMarket(m)!;
    expect(() => a.encodeRouterData(a.edges(m, registry(m))[0]!, m)).toThrow(/straight from your wallet/);
  });

  it("validates USDG and refuses another token", () => {
    const reg = registry(market());
    expect(validateWorkflow(wf(ADDR.USDG) as never, reg).issues.filter((i) => i.level === "error")).toEqual([]);
    expect(validateWorkflow(wf(ADDR.WETH) as never, reg).issues.some((i) => /paid in USDG/.test(i.message))).toBe(true);
  });
});
