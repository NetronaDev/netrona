import { describe, expect, it } from "vitest";
import { decodeFunctionData, erc20Abi, parseUnits, type Hex } from "viem";
import {
  API_PER_MINUTE,
  COIN_LOCK_NTR,
  FEATURED,
  NTR_UNIT,
  ORDER_SLOTS,
  PLATFORM_TOKEN,
  SAY_PER_DAY,
  apiPerMinute,
  assignSlots,
  buyWorkflowTxs,
  cancelRuleTxs,
  createRuleTxs,
  featuredListings,
  floorForBuyBelow,
  floorForSellAbove,
  isPonsTemplate,
  lockTxs,
  ntrAccess,
  PASS_NTR,
  hasPass,
  orderCheckSec,
  passMissing,
  passRules,
  ntrLockAbi,
  ntrUnits,
  openBudget,
  openSealed,
  orderMinUsd,
  orderSlots,
  parseNtrContracts,
  parseSealedStub,
  ponsPoolKey,
  sayPerDay,
  sealWorkflow,
  setPriceTx,
  stableUsd,
  tipTxs,
  workflowPayAbi,
  ADDR,
  type WorkflowSpec,
} from "../src";

const ntr = (n: string) => parseUnits(n, 18);
const A = "0x00000000000000000000000000000000000000A1";
const B = "0x00000000000000000000000000000000000000B2";
const LOCK = "0x1111111111111111111111111111111111111111";
const PAY = "0x2222222222222222222222222222222222222222";
const c = parseNtrContracts({ ntrLock: LOCK, workflowPay: PAY });

describe("what an NTR balance opens", () => {
  it("keeps the free limits for an empty, missing or unread balance", () => {
    for (const b of [0n, null, undefined, NTR_UNIT - 1n]) {
      expect(ntrUnits(b)).toBe(0);
      expect(orderSlots(b)).toBe(ORDER_SLOTS.free);
      expect(sayPerDay(b)).toBe(SAY_PER_DAY.free);
      expect(apiPerMinute(b)).toBe(API_PER_MINUTE.free);
    }
  });
  it("adds one step per whole unit and stops at the maximum", () => {
    expect(orderSlots(NTR_UNIT)).toBe(2);
    expect(orderSlots(NTR_UNIT * 2n - 1n)).toBe(2);
    expect(orderSlots(ntr("1000000000"))).toBe(ORDER_SLOTS.max);
    expect(ntrAccess(ntr("1400000"))).toMatchObject({ units: 7, orders: 8, sayPerDay: 200, featured: 1 });
    expect(ntrAccess(ntr("1000000000"))).toMatchObject({ sayPerDay: 300, apiPerMinute: 1200, featured: 3 });
  });
});

describe("Netrona Pass", () => {
  it("opens at exactly 1,000,000 NTR and closes one unit below", () => {
    expect(PASS_NTR).toBe(ntr("1000000"));
    expect(hasPass(PASS_NTR)).toBe(true);
    expect(hasPass(PASS_NTR - 1n)).toBe(false);
    expect(passMissing(PASS_NTR - 1n)).toBe(1n);
    expect(passMissing(ntr("5000000"))).toBe(0n);
    expect(passMissing(null)).toBe(PASS_NTR);
  });
  it("stays closed for an empty or unread balance", () => {
    for (const b of [0n, null, undefined]) {
      expect(hasPass(b)).toBe(false);
      expect(orderCheckSec(b)).toBe(60);
    }
  });
  it("adds to the limits a balance already opens", () => {
    expect(ntrAccess(PASS_NTR)).toMatchObject({ pass: true, orderCheckSec: 10, units: 5, orders: 6, apiPerMinute: 720, rpcPerMinute: 3_600, featured: 1 });
    expect(ntrAccess(NTR_UNIT)).toMatchObject({ pass: false, orderCheckSec: 60, orders: 2 });
  });
  it("picks only the served rules of wallets with a Pass", () => {
    const rules = [{ id: 1, owner: A }, { id: 2, owner: B }, { id: 3, owner: "0x00000000000000000000000000000000000000C3" }] as never[];
    const got = passRules(rules as Array<{ id: number; owner: `0x${string}` }>, new Map([[A.toLowerCase(), PASS_NTR], [B.toLowerCase(), PASS_NTR - 1n]]));
    expect(got.map((r) => r.id)).toEqual([1]);
  });
});

describe("keeper order slots", () => {
  const rule = (id: number, owner: string, over: object = {}) => ({ id, owner: owner as never, active: true, runs: 0, maxRuns: 1, expiry: 1_000, ...over });
  it("serves the oldest open rules of each owner, as many as the balance opens", () => {
    const rules = [rule(5, A), rule(1, A), rule(3, A), rule(2, B), rule(4, B)];
    const { served, waiting } = assignSlots(rules, 500, new Map([[A.toLowerCase(), NTR_UNIT], [B.toLowerCase(), 0n]]));
    expect(served.map((r) => r.id)).toEqual([1, 2, 3]);
    expect(waiting.map((r) => r.id)).toEqual([4, 5]);
  });
  it("never stops an owner's oldest rule, even when the balance is unread", () => {
    const { served, waiting } = assignSlots([rule(7, A), rule(9, A)], 500, new Map([[A.toLowerCase(), null]]));
    expect(served.map((r) => r.id)).toEqual([7]);
    expect(waiting.map((r) => r.id)).toEqual([9]);
  });
  it("gives no slot to finished, cancelled or expired rules", () => {
    const { served, waiting } = assignSlots([rule(1, A, { active: false }), rule(2, A, { runs: 1 }), rule(3, A, { expiry: 499 }), rule(4, A)], 500, new Map());
    expect(served.map((r) => r.id)).toEqual([4]);
    expect(waiting).toEqual([]);
  });
  it("ignores the letter case of an owner", () => {
    const { served } = assignSlots([rule(1, A.toLowerCase()), rule(2, A)], 500, new Map([[A.toLowerCase(), 0n]]));
    expect(served.map((r) => r.id)).toEqual([1]);
  });
});

describe("one allowance for several orders", () => {
  const dep = { chainId: 4663, router: A, adapters: {}, automation: LOCK } as never;
  const open = (id: number, over: object = {}) => ({ id, tokenIn: ADDR.USDG, active: true, runs: 1, maxRuns: 4, expiry: 1_000, amountPerRun: 10n, ...over });
  const steps = [{ adapter: A, tokenIn: ADDR.USDG, tokenOut: B.toLowerCase(), minOut: 0n, data: "0x" }] as never;
  const input = { amountPerRun: 5n, minOutPerRun: 1n, maxRuns: 2, intervalSeconds: 60, start: 0, expiry: 900 };
  it("counts what the other open orders of the same token still need", () => {
    const rules = [open(1), open(2), open(3, { active: false }), open(4, { expiry: 10 }), open(5, { tokenIn: ADDR.WETH }), open(6, { runs: 4 })];
    expect(openBudget(rules as never, ADDR.USDG, 500)).toBe(60n);
    expect(openBudget(rules as never, ADDR.USDG.toLowerCase(), 500, 1)).toBe(30n);
  });
  it("adds a new order's budget and gives back only the cancelled one's", () => {
    const created = createRuleTxs(dep, steps, input, 60n, 60n);
    expect(decodeFunctionData({ abi: erc20Abi, data: created[0]!.data }).args).toEqual([LOCK, 70n]);
    expect(createRuleTxs(dep, steps, input, 70n, 60n)).toHaveLength(1);
    const cancelled = cancelRuleTxs(dep, { id: 1, tokenIn: ADDR.USDG }, 30n);
    expect(decodeFunctionData({ abi: erc20Abi, data: cancelled[1]!.data }).args).toEqual([LOCK, 30n]);
    expect(decodeFunctionData({ abi: erc20Abi, data: cancelRuleTxs(dep, { id: 1, tokenIn: ADDR.USDG })[1]!.data }).args).toEqual([LOCK, 0n]);
  });
});

describe("order prices", () => {
  it("turns a price move into a minimum output", () => {
    expect(floorForBuyBelow(20)).toBe(12_500);
    expect(floorForSellAbove(50)).toBe(15_000);
    expect(floorForSellAbove(0)).toBe(10_000);
  });
  it("values USDG and WETH only", () => {
    expect(stableUsd(ADDR.USDG, 15_000_000n, 2_000)).toBe(15);
    expect(stableUsd(ADDR.WETH.toLowerCase(), ntr("0.01"), 2_000)).toBe(20);
    expect(stableUsd(ADDR.WETH, ntr("0.01"), null)).toBeNull();
    expect(stableUsd(A, 1n, 2_000)).toBeNull();
    expect(orderMinUsd(A)).toBe(15);
    expect(orderMinUsd("0xBeEff033F34C046626B8D0A041844C5d1A5409dd")).toBe(35);
  });
});

describe("featured workflows", () => {
  const l = (id: number, author: string) => ({ id, author });
  it("shows the newest of each holder, in publish order whatever the balance", () => {
    const got = featuredListings([l(1, A), l(2, A), l(3, B), l(4, "0xc3")], new Map([[A.toLowerCase(), FEATURED.ntrPerWorkflow], [B.toLowerCase(), FEATURED.ntrPerWorkflow * 100n], ["0xc3", null]]));
    expect(got.map((x) => x.id)).toEqual([3, 2]);
  });
  it("stops at three per author and at zero below the requirement", () => {
    const many = [1, 2, 3, 4, 5].map((i) => l(i, A));
    expect(featuredListings(many, new Map([[A.toLowerCase(), FEATURED.ntrPerWorkflow * 50n]]))).toHaveLength(3);
    expect(featuredListings(many, new Map([[A.toLowerCase(), FEATURED.ntrPerWorkflow - 1n]]))).toHaveLength(0);
  });
});

describe("NTR transactions", () => {
  const approval = (data: Hex) => decodeFunctionData({ abi: erc20Abi, data });
  it("reads the token from the list and leaves missing contracts out", () => {
    expect(c.ntr).toBe(PLATFORM_TOKEN);
    expect(c.feeBurner).toBeUndefined();
    expect(parseNtrContracts({ ntrLock: "0x0000000000000000000000000000000000000000" }).ntrLock).toBeUndefined();
    expect(() => lockTxs(parseNtrContracts({}), A, 1n)).toThrow(/not deployed/);
  });
  it("approves exactly what it spends", () => {
    for (const [txs, spender, amount] of [
      [lockTxs(c, A, COIN_LOCK_NTR), LOCK, COIN_LOCK_NTR],
      [tipTxs(c, 3, 7n), PAY, 7n],
      [buyWorkflowTxs(c, 3, 9n), PAY, 9n],
    ] as const) {
      expect(txs).toHaveLength(2);
      expect(txs[0]!.to).toBe(PLATFORM_TOKEN);
      expect(approval(txs[0]!.data)).toEqual({ functionName: "approve", args: [spender, amount] });
      expect(txs.every((t) => t.value === 0n)).toBe(true);
    }
  });
  it("buys at the shown price and never above it", () => {
    expect(decodeFunctionData({ abi: workflowPayAbi, data: buyWorkflowTxs(c, 3, 9n)[1]!.data })).toEqual({ functionName: "buy", args: [3n, 9n] });
    expect(decodeFunctionData({ abi: ntrLockAbi, data: lockTxs(c, A, 5n)[1]!.data })).toEqual({ functionName: "lock", args: [A, 5n] });
    expect(setPriceTx(c, 4, 0n).label).toMatch(/off sale/);
  });
});

describe("sealed workflows", () => {
  const wf = { spec: "netrona.workflow/1", name: "My secret alpha", description: "do this", chainId: 4663, input: { token: ADDR.USDG, amount: "100" }, branches: [{ id: "b", shareBps: 10_000, steps: [{ id: "s", action: "deposit", vault: A }] }], settings: { slippageBps: 50, deadlineMinutes: 20, mode: "auto" }, meta: { version: 1, author: A } } as unknown as WorkflowSpec;
  const salt = `0x${"ab".repeat(16)}` as Hex;
  it("publishes a hash and nothing about the plan", () => {
    const { stub, text } = sealWorkflow(wf, salt);
    expect(Object.keys(stub).sort()).toEqual(["hash", "spec"]);
    expect(parseSealedStub(JSON.parse(JSON.stringify(stub)))).toEqual(stub);
    expect(text).not.toContain("My secret alpha");
    expect((openSealed(text, stub.hash) as WorkflowSpec).branches).toEqual(wf.branches);
  });
  it("refuses a text the hash does not name, and depends on the salt", () => {
    const a = sealWorkflow(wf, salt);
    expect(openSealed(a.text.replace("100", "101"), a.stub.hash)).toBeNull();
    expect(sealWorkflow(wf, `0x${"cd".repeat(16)}`).stub.hash).not.toBe(a.stub.hash);
    expect(() => sealWorkflow(wf, "0x12")).toThrow(/16 bytes/);
  });
  it("does not take a normal workflow for a stub", () => {
    expect(parseSealedStub(wf)).toBeNull();
    expect(parseSealedStub({ spec: "netrona.sealed/1", hash: "0x12" })).toBeNull();
    expect(parseSealedStub(null)).toBeNull();
  });
});

describe("coin checks", () => {
  it("finds the launch pool id from the token, its quote and the hook", () => {
    expect(ponsPoolKey(PLATFORM_TOKEN!, "0x0000000000000000000000000000000000000000", ADDR.PONS_HOOK).id).toBe("0xfaa74f33b991104072e120ee7fe0689be323f5afc0ebcd7316143fa8f08bb222");
    expect(ponsPoolKey("0xeDBf91223639800BCd5756815CAf908Df3b890bE", ADDR.USDG, ADDR.PONS_V2_HOOK).id).toBe("0xff7b3bd2db34d9ed8160e6dedf1d448777abaa1fa6fc8a31144930a1a656fd92");
  });
  it("compares code outside the constructor-set ranges and the metadata", () => {
    const base = "00".repeat(3300);
    const at = (i: number) => `0x${base.slice(0, i * 2)}ff${base.slice(i * 2 + 2)}` as Hex;
    expect(isPonsTemplate(at(395), `0x${base}`)).toBe(true);
    expect(isPonsTemplate(at(3250), `0x${base}`)).toBe(true);
    expect(isPonsTemplate(at(100), `0x${base}`)).toBe(false);
    expect(isPonsTemplate(undefined, `0x${base}`)).toBe(false);
    expect(isPonsTemplate(`0x${base}00`, `0x${base}`)).toBe(false);
  });
});
