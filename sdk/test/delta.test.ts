import { describe, expect, it } from "vitest";
import { decodeAbiParameters, decodeFunctionData, zeroAddress, type Address } from "viem";
import {
  ADDR,
  adapterForMarket,
  buildGraph,
  deltaClaimTxs,
  deltaExitTxs,
  deltaFullRangeAmounts,
  deltaLiquidityFor,
  deltaRatioAmounts,
  deltaSharesFor,
  deltaSwapAmount,
  deltaFarmAbi,
  deltaVaultAbi,
  noLiquidity,
  parseDeployment,
  validateWorkflow,
  type Market,
  type Registry,
} from "../src";

const VAULT = "0xfF737c78f1Ee4667019FE1D09607C0C1f2d44B2F" as Address;
const NVDA = "0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC" as Address;
const Q96 = 2n ** 96n;
// WETH/NVDA 0.3% at block ~142.54M: tick 24008, about 11.03 NVDA per WETH
const SQRT_P = 263_158_725_498_017_574_993_838_825_402n;

const market = (state: Record<string, string> = { totalSupply: "1136286943336002716", totalLiquidity: "1136419567727501708", sqrtPriceX96: String(SQRT_P) }): Market => ({
  id: VAULT,
  protocolId: "delta",
  kind: "delta-vault",
  address: VAULT,
  shareToken: VAULT,
  tokens: [ADDR.WETH, NVDA],
  name: "Delta WETH / NVDA 0.30%",
  symbol: "DELTA-LP",
  decimals: 18,
  params: { pool: "0xC0BE1cb0d7A9A3A5E4fcF7a0E0A1B5A8B2D4cE01", fee: 3000, farm: "0xf7f1Ec894Bf2720883D576E23C3FB371030fC314", feeBps: 100 },
  state,
});

const registry = (m: Market): Registry => ({
  chainId: 4663,
  generatedAt: "",
  block: 1,
  protocols: [{ id: "delta", name: "Delta", category: "vault", integration: "supported", adapterIds: ["delta"], actions: ["deposit", "withdraw"], contracts: [], indexed: { markets: 1 }, metadata: { description: "", source: "netrona-curated" } }],
  markets: [m],
  discovered: [],
  stats: {},
});

describe("Delta stake vaults", () => {
  it("sizes both sides to the pool ratio, like the on-chain adapter", () => {
    const p = Number(SQRT_P) ** 2 / Number(Q96) ** 2;
    // too much NVDA: all the WETH goes in, NVDA is cut to the ratio
    const a = deltaRatioAmounts(10n ** 15n, 10n ** 19n, SQRT_P);
    expect(a.amount0).toBe(10n ** 15n);
    expect(Number(a.amount1) / 1e15).toBeCloseTo(p, 6);
    // too much WETH: all the NVDA goes in
    const b = deltaRatioAmounts(10n ** 18n, 10n ** 16n, SQRT_P);
    expect(b.amount1).toBe(10n ** 16n);
    expect(Number(b.amount0) * p).toBeCloseTo(1e16, -6);
    // both sides give the same liquidity, so the vault keeps at most rounding
    const l0 = (a.amount0 * SQRT_P) / Q96;
    const l1 = (a.amount1 * Q96) / SQRT_P;
    expect(l0 - l1 <= 1n && l1 - l0 <= 1n).toBe(true);
  });

  it("reads full-range amounts and shares from liquidity", () => {
    const { amount0, amount1 } = deltaFullRangeAmounts(3_321_000_000_000_000n, SQRT_P);
    expect(deltaLiquidityFor(amount0, amount1, SQRT_P)).toBeGreaterThan(3_320_999_999_999_990n);
    expect(deltaSharesFor(1000n, 0n, 0n)).toBe(0n);
    expect(deltaSharesFor(5000n, 0n, 0n)).toBe(4000n);
    expect(deltaSharesFor(100n, 200n, 400n)).toBe(50n);
  });

  it("swaps about half of a small input and less than half of a large one", () => {
    const r = 10n ** 18n;
    const small = deltaSwapAmount(10n ** 12n, r, 3000);
    expect(Number(small) / 1e12).toBeCloseTo(1 / 1.997, 3);
    const large = deltaSwapAmount(r, r, 3000);
    expect(large).toBeLessThan(r / 2n);
    expect(large).toBeGreaterThan(0n);
    expect(deltaSwapAmount(0n, r, 3000)).toBe(0n);
    expect(deltaSwapAmount(100n, 0n, 3000)).toBe(50n);
  });

  it("gives a terminal stake edge per token and a withdraw edge per token", () => {
    const m = market();
    const ad = adapterForMarket(m)!;
    expect(ad.id).toBe("delta");
    const edges = ad.edges(m, registry(m));
    expect(edges.map((e) => `${e.action}:${e.tokenIn === VAULT ? "vault" : e.tokenIn}:${e.tokenOut === zeroAddress ? "staked" : e.tokenOut}`)).toEqual([
      `deposit:${ADDR.WETH}:staked`,
      `deposit:${NVDA}:staked`,
      `withdraw:vault:${ADDR.WETH}`,
      `withdraw:vault:${NVDA}`,
    ]);
    expect(edges.every((e) => e.status === "executable")).toBe(true);
    const paused = market({ ...market().state, farmPaused: "true" });
    expect(ad.edges(paused, registry(paused)).filter((e) => e.action === "deposit").every((e) => e.status === "theoretical")).toBe(true);
    const empty = market({ totalSupply: "0", totalLiquidity: "0", sqrtPriceX96: String(SQRT_P) });
    expect(noLiquidity(empty)).toMatch(/no liquidity/);
    expect(buildGraph(registry(empty)).actions.every((e) => e.status === "theoretical")).toBe(true);
  });

  it("encodes the vault, the swap share and the minimum shares for the router", () => {
    const m = market();
    const ad = adapterForMarket(m)!;
    const [dep, , wd] = ad.edges(m, registry(m));
    const types = [{ type: "address" }, { type: "uint256" }, { type: "uint256" }] as const;
    const [v, wad, min] = decodeAbiParameters(types, ad.encodeRouterData(dep!, m, { amountIn: 10n ** 16n, expectedOut: 10_000n, slippageBps: 50, extra: { swapWad: "500700000000000000" } }));
    expect(v).toBe(VAULT);
    expect(wad).toBe(500_700_000_000_000_000n);
    expect(min).toBe(9_950n);
    // without a quote (automation): about 1 / (2 - fee), at least 1 share
    const [, wad2, min2] = decodeAbiParameters(types, ad.encodeRouterData(dep!, m));
    expect(Number(wad2) / 1e18).toBeCloseTo(1 / 1.997, 6);
    expect(min2).toBe(1n);
    const [v3, a, b] = decodeAbiParameters(types, ad.encodeRouterData(wd!, m));
    expect([v3, a, b]).toEqual([VAULT, 0n, 0n]);
  });

  it("builds the step-by-step deposit as swap, exact approvals, deposit and stake", () => {
    const m = market();
    const ad = adapterForMarket(m)!;
    const [dep] = ad.edges(m, registry(m));
    const tx = ad.buildDirect(dep!, m, {
      amountIn: 10n ** 16n,
      minOut: 0n,
      user: "0x00000000000000000000000000000000000beef1",
      deadline: 0n,
      nativeIn: false,
      extra: { swapIn: "5000000000000000", swapOut: "55000000000000000", sqrtAfter: String(SQRT_P), shares: "16000000000000000", slippageBps: "50" },
    });
    expect(tx.to).toBe(ADDR.UNI_V3_SWAP_ROUTER02);
    expect(tx.approval).toEqual({ token: ADDR.WETH, spender: ADDR.UNI_V3_SWAP_ROUTER02, amount: 5_000_000_000_000_000n });
    expect(tx.followUps!.map((f) => f.label)).toEqual([
      "Approve exactly 0.00496 WETH for Delta WETH / NVDA 0.30%",
      "Approve exactly 0.054725 NVDA for Delta WETH / NVDA 0.30%",
      "Deposit into Delta WETH / NVDA 0.30%",
      "Approve exactly 0.01584 Delta WETH / NVDA 0.30% shares for its farm",
      "Stake the shares in the farm of Delta WETH / NVDA 0.30%",
    ]);
    expect(tx.followUps![2]!.to).toBe(VAULT);
    expect(tx.followUps![4]!.to).toBe(m.params.farm);
  });

  it("validates a deposit that takes either token and ends staked", () => {
    const m = market();
    const reg = registry(m);
    const wf = (token: string) => ({
      spec: "netrona.workflow/1",
      chainId: 4663,
      name: "x",
      input: { token, amount: "0.01" },
      branches: [{ shareBps: 10_000, steps: [{ id: "a", action: "deposit", vault: VAULT }] }],
      settings: { mode: "auto", slippageBps: 50, deadlineMinutes: 20 },
    });
    expect(validateWorkflow(wf(ADDR.WETH) as never, reg).issues.filter((i) => i.level === "error")).toEqual([]);
    expect(validateWorkflow(wf(NVDA) as never, reg).issues.filter((i) => i.level === "error")).toEqual([]);
    expect(validateWorkflow(wf(ADDR.USDG) as never, reg).issues.some((i) => /takes WETH or NVDA/.test(i.message))).toBe(true);
  });

  it("reads the Delta adapter from a deployment file when it is there", () => {
    const d = parseDeployment({ chainId: 4663, router: "0xA3b33Ce03A2A1c06FCf3D008C6f2893Beeb35A03", deltaVaultAdapter: "0x0000000000000000000000000000000000000002" })!;
    expect(d.adapters.delta).toBe("0x0000000000000000000000000000000000000002");
  });

  it("takes a stake back to the wallet: exit, then withdraw all shares with minimums under what they pay", () => {
    const FARM = "0xf7f1Ec894Bf2720883D576E23C3FB371030fC314" as Address;
    const USER = "0x00000000000000000000000000000000000000AA" as Address;
    const s = { marketId: VAULT, name: "Delta WETH / NVDA 0.30%", vault: VAULT, farm: FARM, token0: ADDR.WETH, token1: NVDA, staked: 1_000n, wallet: 200n, amount0: 10_000n, amount1: 110_000n, rewardToken: ADDR.WETH, reward: 5n };
    const txs = deltaExitTxs(s, USER, 50);
    expect(txs.map((t) => [t.to, decodeFunctionData({ abi: t.to === FARM ? deltaFarmAbi : deltaVaultAbi, data: t.data }).functionName])).toEqual([
      [FARM, "exit"],
      [VAULT, "withdraw"],
    ]);
    // all 1,200 shares, 0.5% under the pro-rata amounts, paid to the user
    expect(decodeFunctionData({ abi: deltaVaultAbi, data: txs[1]!.data }).args).toEqual([1_200n, 9_950n, 109_450n, USER]);
    // nothing staked: the reward alone is claimed, wallet shares still withdrawn
    expect(deltaExitTxs({ ...s, staked: 0n }, USER).map((t) => decodeFunctionData({ abi: t.to === FARM ? deltaFarmAbi : deltaVaultAbi, data: t.data }).functionName)).toEqual(["claim", "withdraw"]);
    // only a reward left: one claim
    expect(deltaExitTxs({ ...s, staked: 0n, wallet: 0n }, USER)).toHaveLength(1);
    expect(deltaClaimTxs(s).map((t) => t.to)).toEqual([FARM]);
  });
});
