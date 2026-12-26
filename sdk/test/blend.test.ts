import { describe, expect, it } from "vitest";
import { decodeFunctionData, getAddress } from "viem";
import { ADDR, BLEND_BASKETS, blendAdapter, blendRouterAbi, isWorkflowVault, ruleStepsFromPlan, validateWorkflow, type Registry } from "../src";
import registryJson from "../data/registry.4663.json" with { type: "json" };

const reg = registryJson as unknown as Registry;
const basket = BLEND_BASKETS[0]!.address;
const market = reg.markets.find((m) => m.id === basket)!;
const user = getAddress("0x1111111111111111111111111111111111111111");
const wf = (token: string, step: object) => ({ spec: "netrona.workflow/1", name: "t", chainId: 4663, input: { token, amount: "10" }, branches: [{ shareBps: 10_000, steps: [step] }] });

describe("blend baskets", () => {
  it("keeps every listed basket in the registry, open to workflows", () => {
    for (const b of BLEND_BASKETS) {
      expect(reg.markets.some((m) => m.kind === "blend-basket" && m.address === b.address)).toBe(true);
      expect(isWorkflowVault(b.address)).toBe(true);
    }
  });

  it("buys with an exact approval and its own minimum, to the user", () => {
    const [buy, sell] = blendAdapter.edges(market, reg);
    const tx = blendAdapter.buildDirect(buy!, market, { amountIn: 10_000_000n, minOut: 7n, user, deadline: 99n, nativeIn: false });
    expect(tx.to).toBe(ADDR.BLEND_ROUTER);
    expect(tx.approval).toEqual({ token: ADDR.USDG, spender: ADDR.BLEND_ROUTER, amount: 10_000_000n });
    const call = decodeFunctionData({ abi: blendRouterAbi, data: tx.data });
    expect(call.functionName).toBe("buy");
    expect(call.args!.slice(1)).toEqual([basket, 10_000_000n, 7n, user, 99n]);
    const out = blendAdapter.buildDirect(sell!, market, { amountIn: 5n, minOut: 3n, user, deadline: 99n, nativeIn: false });
    expect(out.approval).toEqual({ token: basket, spender: ADDR.BLEND_ROUTER, amount: 5n });
    expect(decodeFunctionData({ abi: blendRouterAbi, data: out.data }).functionName).toBe("sell");
  });

  it("stops buys on a paused basket and keeps selling open", () => {
    const [buy, sell] = blendAdapter.edges({ ...market, state: { ...market.state, paused: "true" } }, reg);
    expect(buy!.status).toBe("theoretical");
    expect(sell!.status).toBe("executable");
  });

  it("validates a buy with USDG and refuses another token or an unlisted basket", () => {
    expect(validateWorkflow(wf(ADDR.USDG, { id: "s1", action: "deposit", vault: basket }), reg).ok).toBe(true);
    expect(validateWorkflow(wf(ADDR.WETH, { id: "s1", action: "deposit", vault: basket }), reg).ok).toBe(false);
    const other = getAddress("0x2222222222222222222222222222222222222222");
    const unlisted: Registry = { ...reg, markets: [...reg.markets, { ...market, id: other, address: other, shareToken: other }] };
    expect(validateWorkflow(wf(ADDR.USDG, { id: "s1", action: "deposit", vault: other }), unlisted).issues[0]?.message).toContain("not on Netrona's list");
  });

  it("has no router step, so it cannot be automated", () => {
    expect(() => blendAdapter.encodeRouterData(blendAdapter.edges(market, reg)[0]!, market)).toThrow(/your wallet/);
    expect(() => ruleStepsFromPlan({ mode: "stepwise", branches: [] } as never, {} as never)).toThrow(/atomic/);
  });
});
