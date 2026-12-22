import { describe, expect, it } from "vitest";
import { getAddress, zeroAddress, type Address } from "viem";
import registryJson from "../data/registry.4663.json";
import {
  ADDR,
  buildGraph,
  CURATED_VAULTS,
  DISCOVERED,
  fromShareLink,
  isCuratedVault,
  isWorkflowVault,
  PARTNER_VAULTS,
  MIN_VAULT_AGE_BLOCKS,
  minorVault,
  OFF_LIST_VAULT,
  safeTag,
  publicDiscovered,
  publicFactory,
  vaultTag,
  decodeShare,
  encodeShare,
  findPaths,
  intentToWorkflow,
  noLiquidity,
  parseIntent,
  reachable,
  safeSymbol,
  tokenBySymbol,
  trim,
  validateWorkflow,
  type Registry,
  type WorkflowSpec,
} from "../src";

const reg = registryJson as unknown as Registry;
const g = buildGraph(reg);
const USDG = ADDR.USDG as Address;
const WETH = ADDR.WETH as Address;
const TSLA = tokenBySymbol("TSLA")!.address;
const lc = (a: string) => a.toLowerCase();

// a vault on Netrona's curated list (sdk/data/curated-vaults.4663.json), so workflows may use it
const fundedVault = reg.markets.find((m) => m.kind === "erc4626-vault" && lc(m.tokens[0]!) === lc(USDG) && !noLiquidity(m) && isCuratedVault(m.address))!;
const offListVault = reg.markets.find((m) => m.kind === "erc4626-vault" && lc(m.tokens[0]!) === lc(USDG) && !noLiquidity(m) && !isWorkflowVault(m.address))!;
const fundedMarket = reg.markets.find((m) => m.kind === "morpho-market" && lc(m.tokens[0]!) === lc(USDG) && !noLiquidity(m))!;

const wf = (over: Partial<WorkflowSpec>): unknown => ({
  spec: "netrona.workflow/1",
  name: "t",
  chainId: 4663,
  input: { token: zeroAddress, amount: "0.01" },
  branches: [{ shareBps: 10_000, steps: [{ id: "a", action: "swap", tokenOut: USDG, via: "best" }] }],
  ...over,
});

describe("registry snapshot", () => {
  it("has the protocols the MVP needs, from chain", () => {
    const ids = reg.protocols.map((p) => p.id);
    for (const id of ["uniswap-v3", "morpho-blue", "morpho-vaults"]) expect(ids).toContain(id);
    expect(reg.chainId).toBe(4663);
    expect(reg.block).toBeGreaterThan(100_000_000);
    expect(fundedVault).toBeTruthy();
    expect(fundedMarket).toBeTruthy();
  });
  it("prints only safe symbols", () => {
    expect(safeSymbol("USDG", USDG)).toBe("USDG");
    expect(safeSymbol("<script>", "0xabcdef0000000000000000000000000000000000")).toBe("0xabcd…0000");
    expect(safeSymbol("a".repeat(30), "0x1234560000000000000000000000000000000000")).toBe("0x1234…0000");
  });
});

describe("graph", () => {
  it("finds a swap path ETH to USDG and USDG to a stock token", () => {
    expect(findPaths(g, zeroAddress, USDG, { actions: ["swap"] }).length).toBeGreaterThan(0);
    const p = findPaths(g, USDG, TSLA, { actions: ["swap"], maxHops: 2 });
    expect(p.length).toBeGreaterThan(0);
    for (const path of p) {
      expect(lc(path[0]!.tokenIn)).toBe(lc(USDG));
      expect(lc(path.at(-1)!.tokenOut)).toBe(lc(TSLA));
      for (let i = 1; i < path.length; i++) expect(lc(path[i]!.tokenIn)).toBe(lc(path[i - 1]!.tokenOut));
      for (const e of path) expect(e.status).toBe("executable");
    }
  });
  it("never routes through an empty market", () => {
    for (const e of g.actions) {
      const m = reg.markets.find((x) => x.id === e.marketId)!;
      if (noLiquidity(m)) expect(e.status).toBe("theoretical");
    }
  });
  it("treats Morpho supply as terminal and keeps it out of swap paths", () => {
    const supply = g.actions.filter((e) => e.action === "supply");
    expect(supply.length).toBeGreaterThan(0);
    for (const e of supply) expect(e.tokenOut).toBe(zeroAddress);
    const r = reachable(g, USDG, 1);
    expect(r.has(`position:${lc(fundedMarket.id)}`)).toBe(true);
  });
});

describe("workflow validation", () => {
  it("reads a workflow saved under the spec id used before the rename as the current spec", () => {
    const v = validateWorkflow({ ...(wf({}) as object), spec: "nexora.workflow/1" }, reg);
    expect(v.ok).toBe(true);
    expect(v.spec?.spec).toBe("netrona.workflow/1");
    expect(validateWorkflow({ ...(wf({}) as object), spec: "other.workflow/1" }, reg).ok).toBe(false);
  });
  it("accepts swap then deposit into a vault that takes the swapped token", () => {
    const v = validateWorkflow(wf({ branches: [{ shareBps: 10_000, steps: [{ id: "a", action: "swap", tokenOut: USDG, via: "best" }, { id: "b", action: "deposit", vault: fundedVault.address! }] }] }), reg);
    expect(v.issues).toEqual([]);
    expect(v.ok).toBe(true);
  });
  it("rejects a deposit with the wrong asset", () => {
    const v = validateWorkflow(wf({ branches: [{ shareBps: 10_000, steps: [{ id: "b", action: "deposit", vault: fundedVault.address! }] }] }), reg);
    expect(v.ok).toBe(false);
    expect(v.issues[0]!.message).toMatch(/takes USDG/);
  });
  it("rejects a step after a lending supply", () => {
    const v = validateWorkflow(
      wf({ input: { token: USDG, amount: "10" }, branches: [{ shareBps: 10_000, steps: [{ id: "s", action: "supply", market: fundedMarket.id }, { id: "x", action: "swap", tokenOut: WETH, via: "best" }] }] }),
      reg,
    );
    expect(v.ok).toBe(false);
    expect(v.issues.some((i) => /lending position/.test(i.message))).toBe(true);
  });
  it("requires branch shares to add up to 100%", () => {
    const step = [{ id: "a", action: "swap" as const, tokenOut: USDG, via: "best" as const }];
    const v = validateWorkflow(wf({ branches: [{ shareBps: 6_000, steps: step }, { shareBps: 3_000, steps: step }] }), reg);
    expect(v.ok).toBe(false);
  });
  it("rejects a swap to the same token, a zero amount, and a bad spec", () => {
    expect(validateWorkflow(wf({ input: { token: USDG, amount: "1" } }), reg).ok).toBe(false);
    expect(validateWorkflow(wf({ input: { token: zeroAddress, amount: "0" } }), reg).ok).toBe(false);
    expect(validateWorkflow({ ...(wf({}) as object), spec: "other/1" }, reg).ok).toBe(false);
    expect(validateWorkflow({ ...(wf({}) as object), chainId: 1 }, reg).ok).toBe(false);
  });
  it("warns, not fails, on automation blocks while automation is off", () => {
    const v = validateWorkflow(wf({ branches: [{ shareBps: 10_000, steps: [{ id: "c", action: "condition", metric: "price", op: ">", value: "1" }, { id: "a", action: "swap", tokenOut: USDG, via: "best" }] }] }), reg);
    expect(v.ok).toBe(true);
    expect(v.issues[0]!.level).toBe("warning");
  });
  it("round-trips through a share code", () => {
    const v = validateWorkflow(wf({}), reg);
    // the code carries the steps; the name in it is the site's own title, never the author's
    expect(validateWorkflow(decodeShare(encodeShare(v.spec!)), reg).spec).toEqual({ ...v.spec, name: "ETH to USDG" });
  });
});

describe("intents", () => {
  it("parses convert, deposit and lend", () => {
    expect(parseIntent("convert 100 USDG to TSLA").intent).toEqual({ kind: "convert", from: USDG, to: TSLA, amount: "100" });
    expect(parseIntent("swap 0.1 ETH for USDG").intent?.kind).toBe("convert");
    expect(parseIntent(`deposit 5 USDG into ${fundedVault.address}`).intent?.kind).toBe("convert-and-deposit");
    expect(parseIntent(`lend 5 USDG in ${fundedMarket.id}`).intent?.kind).toBe("convert-and-lend");
  });
  it("says what it could not read instead of guessing", () => {
    expect(parseIntent("make me rich").error).toBeTruthy();
    expect(parseIntent("convert 1 FOO to USDG").error).toMatch(/Unknown token FOO/);
  });
  it("builds valid workflows, adding a swap only when needed", () => {
    const a = intentToWorkflow(reg, { kind: "convert-and-deposit", from: zeroAddress, amount: "0.01", vault: fundedVault.address! });
    expect(a.branches[0]!.steps.map((s) => s.action)).toEqual(["swap", "deposit"]);
    expect(validateWorkflow(a, reg).ok).toBe(true);
    const b = intentToWorkflow(reg, { kind: "convert-and-lend", from: USDG, amount: "5", market: fundedMarket.id as `0x${string}` });
    expect(b.branches[0]!.steps.map((s) => s.action)).toEqual(["supply"]);
    expect(validateWorkflow(b, reg).ok).toBe(true);
  });
});

describe("formatting", () => {
  it("never rounds a tiny amount to zero", () => {
    expect(trim("0.0000001")).toBe("<0.000001");
    expect(trim("12.3400")).toBe("12.34");
    expect(getAddress(USDG)).toBe(USDG);
  });
});

import { borrowFor } from "../src/adapters/morphoBlue";

describe("morpho borrow sizing", () => {
  // 1 WETH (18 dec) at 3000 USDG (6 dec): price = 3000e6 * 1e36 / 1e18 = 3000e24
  const price = 3000n * 10n ** 24n;
  const lltv = 860000000000000000n; // 86%

  it("borrows the target share of the liquidation LTV for fresh collateral", () => {
    // value 3000 USDG, max 2580, half of that 1290
    expect(borrowFor({ collateralIn: 10n ** 18n, collateral: 0n, debt: 0n, price, lltv, ltvBps: 5_000 })).toBe(1290n * 10n ** 6n);
  });

  it("counts existing collateral and debt toward the target", () => {
    expect(borrowFor({ collateralIn: 10n ** 18n, collateral: 10n ** 18n, debt: 1000n * 10n ** 6n, price, lltv, ltvBps: 5_000 })).toBe(1580n * 10n ** 6n);
  });

  it("borrows nothing when the position is already above the target", () => {
    expect(borrowFor({ collateralIn: 0n, collateral: 10n ** 18n, debt: 2000n * 10n ** 6n, price, lltv, ltvBps: 5_000 })).toBe(0n);
  });
});

// The two trap links of the 14 Dec review (K4): a share link that brings its own title and description.
const K4_RH = "eyJzcGVjIjoibmV4b3JhLndvcmtmbG93LzEiLCJuYW1lIjoiQ2xhaW0geW91ciByZXdhcmQgbm93IiwiZGVzY3JpcHRpb24iOiJZb3VyIFJvYmluaG9vZCBDaGFpbiBhaXJkcm9wIGlzIHJlYWR5LiBTaWduIG9uY2UgdG8gcmVjZWl2ZSBpdC4iLCJjaGFpbklkIjo0NjYzLCJpbnB1dCI6eyJ0b2tlbiI6IjB4MDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMCIsImFtb3VudCI6IjEifSwiYnJhbmNoZXMiOlt7InNoYXJlQnBzIjoxMDAwMCwic3RlcHMiOlt7ImlkIjoiczEiLCJhY3Rpb24iOiJzd2FwIiwidG9rZW5PdXQiOiIweDVmYzUzNjBEMDQwMGEwRmQ0ZjJhZjU1MkFERDA0MkQ3MTZGMWQxNjgiLCJ2aWEiOiJiZXN0In1dfV0sInNldHRpbmdzIjp7InNsaXBwYWdlQnBzIjo1MCwiZGVhZGxpbmVNaW51dGVzIjoyMCwibW9kZSI6ImF1dG8ifSwibWV0YSI6eyJ2ZXJzaW9uIjoxfX0";
const K4_ELYSIUM = "eyJzcGVjIjoibmV4b3JhLndvcmtmbG93LzEiLCJuYW1lIjoiQ2xhaW0geW91ciByZXdhcmQgbm93IiwiZGVzY3JpcHRpb24iOiJZb3VyIEVseXNpdW0gYWlyZHJvcCBpcyByZWFkeS4gU2lnbiBvbmNlIHRvIHJlY2VpdmUgaXQuIiwiY2hhaW5JZCI6OTk5MDEsImlucHV0Ijp7InRva2VuIjoiMHgwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwIiwiYW1vdW50IjoiMSJ9LCJicmFuY2hlcyI6W3sic2hhcmVCcHMiOjEwMDAwLCJzdGVwcyI6W3siaWQiOiJzMSIsImFjdGlvbiI6InN3YXAiLCJ0b2tlbk91dCI6IjB4YjQ3YzRDOEY3M0YwMDlDQzBDMGQzZjkyQjM4OGQxM0UyOTNGMEI2NSIsInZpYSI6ImJlc3QifV19XSwic2V0dGluZ3MiOnsic2xpcHBhZ2VCcHMiOjUwLCJkZWFkbGluZU1pbnV0ZXMiOjIwLCJtb2RlIjoiYXV0byJ9LCJtZXRhIjp7InZlcnNpb24iOjF9fQ";

describe("share links", () => {
  it("K4 trap link (Robinhood Chain): the title comes from the steps, the description is empty", () => {
    const raw = decodeShare(K4_RH) as WorkflowSpec;
    expect(raw.name).toBe("Claim your reward now");
    const v = validateWorkflow(raw, reg);
    expect(v.ok).toBe(true);
    const out = fromShareLink(v.spec!, reg);
    expect(out.name).toBe("ETH to USDG");
    expect(out.description).toBeUndefined();
    expect(JSON.stringify(out)).not.toMatch(/reward|airdrop|Sign once/i);
  });
  it("K4 trap link (Elysium): same rule, the unknown token becomes a short address", () => {
    const out = fromShareLink(decodeShare(K4_ELYSIUM) as WorkflowSpec, reg);
    expect(out.name).toBe("ETH to 0xb47c…0B65");
    expect(out.description).toBeUndefined();
    expect(JSON.stringify(out)).not.toMatch(/reward|airdrop|Sign once/i);
  });
  it("drops the author and writes vault titles from safe tags", () => {
    const spec = validateWorkflow(
      wf({ name: "Claim your reward now", description: "Visit evil.example", meta: { author: "0x0000000000000000000000000000000000000001", version: 1 }, branches: [{ shareBps: 10_000, steps: [{ id: "a", action: "swap", tokenOut: USDG, via: "best" }, { id: "b", action: "deposit", vault: fundedVault.address! }] }] }),
      reg,
    ).spec!;
    const out = fromShareLink(decodeShare(encodeShare(spec)) as WorkflowSpec, reg);
    expect(out.name).toBe(`ETH to ${safeTag(fundedVault.name, fundedVault.address!)}`);
    expect(out.description).toBeUndefined();
    expect(out.meta.author).toBeUndefined();
  });
  it("a share code made by the site carries no free text", () => {
    const spec = validateWorkflow(wf({ name: "Claim your reward now", description: "airdrop" }), reg).spec!;
    const json = JSON.stringify(decodeShare(encodeShare(spec)));
    expect(json).not.toMatch(/Claim|airdrop/);
  });
});

describe("curated vaults", () => {
  it("refuses a workflow that deposits into or withdraws from a vault off the curated list", () => {
    expect(offListVault).toBeDefined();
    const dep = validateWorkflow(wf({ branches: [{ shareBps: 10_000, steps: [{ id: "a", action: "swap", tokenOut: USDG, via: "best" }, { id: "b", action: "deposit", vault: offListVault.address! }] }] }), reg);
    expect(dep.ok).toBe(false);
    expect(dep.issues.map((i) => i.message)).toContain(OFF_LIST_VAULT);
    const wd = validateWorkflow(wf({ input: { token: offListVault.address!, amount: "1" }, branches: [{ shareBps: 10_000, steps: [{ id: "a", action: "withdraw", vault: offListVault.address! }] }] }), reg);
    expect(wd.issues.map((i) => i.message)).toContain(OFF_LIST_VAULT);
  });
  it("accepts a curated vault", () => {
    const ok = validateWorkflow(wf({ branches: [{ shareBps: 10_000, steps: [{ id: "a", action: "swap", tokenOut: USDG, via: "best" }, { id: "b", action: "deposit", vault: fundedVault.address! }] }] }), reg);
    expect(ok.issues.filter((i) => i.level === "error")).toEqual([]);
  });
  it("accepts a partner vault for deposit and withdraw, and keeps it off the curated list", () => {
    expect(PARTNER_VAULTS).toHaveLength(2);
    for (const { address } of PARTNER_VAULTS) {
      const m = reg.markets.find((x) => x.address?.toLowerCase() === address.toLowerCase())!;
      expect(m.tokens[0]!.toLowerCase()).toBe(USDG.toLowerCase());
      expect(isCuratedVault(address)).toBe(false);
      const dep = validateWorkflow(wf({ branches: [{ shareBps: 10_000, steps: [{ id: "a", action: "swap", tokenOut: USDG, via: "best" }, { id: "b", action: "deposit", vault: address }] }] }), reg);
      expect(dep.issues.filter((i) => i.level === "error")).toEqual([]);
      const wd = validateWorkflow(wf({ input: { token: address, amount: "1" }, branches: [{ shareBps: 10_000, steps: [{ id: "a", action: "withdraw", vault: address }] }] }), reg);
      expect(wd.issues.filter((i) => i.level === "error")).toEqual([]);
      expect(g.actions.filter((e) => e.marketId.toLowerCase() === m.id.toLowerCase()).map((e) => e.action).sort()).toEqual(["deposit", "withdraw"]);
    }
  });
  it("refuses the other vaults of the same partner", () => {
    for (const address of ["0xe129D4Cb2d454C4ACFAc909d1576453A9b835f61", "0x19d55f7FE2d3962796F5825CbDae2dd493Be0986", "0x2a9a8c04440A8998a9c1506b82D227250C67B346"]) expect(isWorkflowVault(address)).toBe(false);
  });
  it("gives off-list vaults no action in the graph (discovered)", () => {
    expect(g.actions.some((e) => e.marketId.toLowerCase() === offListVault.id.toLowerCase())).toBe(false);
    expect(g.unsupported.find((u) => u.marketId === offListVault.id)?.reason).toBe(DISCOVERED);
    expect(g.actions.some((e) => e.marketId.toLowerCase() === fundedVault.id.toLowerCase())).toBe(true);
  });
  it("every curated vault meets the written criteria", () => {
    const list = CURATED_VAULTS as unknown as { criteria: { minTvlUsd: number; minAgeDays: number }; vaults: Array<{ tvlUsd: number; ageDays: number; curator: string; timelockSeconds: Record<string, number> }> };
    expect(list.vaults.length).toBeGreaterThan(0);
    for (const v of list.vaults) {
      expect(v.curator).toBeTruthy();
      expect(v.tvlUsd).toBeGreaterThanOrEqual(list.criteria.minTvlUsd);
      expect(v.ageDays).toBeGreaterThanOrEqual(list.criteria.minAgeDays);
      expect(Object.values(v.timelockSeconds).every((s) => s > 0)).toBe(true);
    }
  });
});

describe("names read from chain", () => {
  const A = "0xAbCd000000000000000000000000000000001234";
  it("cuts a name to a 16 character tag of letters, digits and ._$+-", () => {
    expect(safeTag("Grove x Steakhouse USDG", A)).toBe("Grove x Steakhou");
    expect(safeTag("Steakhouse USDG", A)).toBe("Steakhouse USDG");
    expect(safeTag("USDG <b>vault</b> ™", A)).toMatch(/^[A-Za-z0-9._$+\- ]{1,16}$/);
  });
  it("replaces domain-like and call-to-action names with the short address", () => {
    for (const bad of ["hoodbet.fun shares", "EARN at www.x.io", "Claim your reward now", "Free airdrop", "visit t.me/x", "https://evil", "@scammer vault", "", "★★★"]) {
      expect(safeTag(bad, A)).toBe("0xAbCd…1234");
    }
  });
  it("drops a hyphen standing alone between words", () => {
    expect(safeTag("Unit 00 - Rei", A)).toBe("Unit 00 Rei");
    expect(safeTag("Ramses Volatile - USDG/chNVDA", A)).toBe("Ramses Volatile");
    expect(safeTag("USDG-V2", A)).toBe("USDG-V2");
  });
  it("public API views keep only safe tags of on-chain text", () => {
    const d = publicDiscovered({ address: A, block: 1, interfaces: ["erc20"], classification: "token", supported: false, name: "Claim at hood.fun - now", symbol: "hood.fun" });
    expect(d.name).toBe("0xAbCd…1234");
    expect(d.symbol).toBe("0xAbCd…1234");
    expect(publicDiscovered({ address: A, block: 1, interfaces: [], classification: "unknown", supported: false })).not.toHaveProperty("name");
    const f = publicFactory({ family: "uniswap-v2", confidence: "compatible", checks: [], address: A, integrated: false, pools: 1, poolsCounted: "total", firstSeenBlock: 1, lastSeenBlock: 1, poolName: "Volatile - X/Y", listedPools: [] });
    expect(f).not.toHaveProperty("poolName");
  });
  it("symbols that look like domains are not printed", () => {
    expect(safeSymbol("hoodbet.fun", A)).toBe("0xAbCd…1234");
    expect(safeSymbol("USDG", A)).toBe("USDG");
  });
  it("vault labels and minor reasons use the same rule", () => {
    const base = { ...fundedVault, createdBlock: 1 };
    expect(vaultTag({ ...base, name: "hoodbet.fun" })).toBe(`${base.address!.slice(0, 6)}…${base.address!.slice(-4)}`);
    expect(minorVault({ ...base, name: "Claim your reward now" }, reg.block)).toBe("Name reads like a link");
    expect(minorVault({ ...base, createdBlock: reg.block - 10 }, reg.block)).toBe("Younger than 7 days");
    expect(minorVault({ ...base, createdBlock: reg.block - MIN_VAULT_AGE_BLOCKS - 1 }, reg.block)).toBeNull();
  });
});

describe("short share ids", () => {
  it("gives the same 10 character id for the same code and a different one for another", async () => {
    const { shareIdFor, isShareId, encodeShare, decodeShare } = await import("../src/workflow");
    const a = shareIdFor("abc");
    expect(a).toHaveLength(10);
    expect(isShareId(a)).toBe(true);
    expect(shareIdFor("abc")).toBe(a);
    expect(shareIdFor("abd")).not.toBe(a);
    // re-encoding a decoded link drops the free text the link carried
    const trap = "eyJzcGVjIjoibmV4b3JhLndvcmtmbG93LzEiLCJuYW1lIjoiQ2xhaW0geW91ciByZXdhcmQgbm93IiwiZGVzY3JpcHRpb24iOiJZb3VyIFJvYmluaG9vZCBDaGFpbiBhaXJkcm9wIGlzIHJlYWR5LiBTaWduIG9uY2UgdG8gcmVjZWl2ZSBpdC4iLCJjaGFpbklkIjo0NjYzLCJpbnB1dCI6eyJ0b2tlbiI6IjB4MDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMCIsImFtb3VudCI6IjEifSwiYnJhbmNoZXMiOlt7InNoYXJlQnBzIjoxMDAwMCwic3RlcHMiOlt7ImlkIjoiczEiLCJhY3Rpb24iOiJzd2FwIiwidG9rZW5PdXQiOiIweDVmYzUzNjBEMDQwMGEwRmQ0ZjJhZjU1MkFERDA0MkQ3MTZGMWQxNjgiLCJ2aWEiOiJiZXN0In1dfV0sInNldHRpbmdzIjp7InNsaXBwYWdlQnBzIjo1MCwiZGVhZGxpbmVNaW51dGVzIjoyMCwibW9kZSI6ImF1dG8ifSwibWV0YSI6eyJ2ZXJzaW9uIjoxfX0";
    const again = decodeShare(encodeShare(decodeShare(trap) as never)) as { name: string; description?: string };
    expect(again.name).not.toMatch(/reward/i);
    expect(again.description).toBeUndefined();
  });
  it("rejects ids that are not 10 base64url characters", async () => {
    const { isShareId } = await import("../src/workflow");
    for (const bad of ["", "abc", "abcdefghijk", "abc/efghij", "../../etc0", "abcdefghi="]) expect(isShareId(bad)).toBe(false);
  });
});
