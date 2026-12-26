import { zeroAddress, type Address } from "viem";
import { SPEC_VERSION, CHAIN_ID, IS_TESTNET, type WorkflowSpec, type WorkflowStep } from "@netrona/sdk";

export type ComposerData = {
  block: number;
  atomic: boolean;
  automation: boolean;
  /** NetronaRegistry address when the marketplace is on and deployed (Publish button) */
  registry?: string;
  /** NetronaAutomation is deployed and automation is on (Automate button) */
  canAutomate?: boolean;
  /** Short share links (`?s=`) are on: the site has a store for them. */
  shortShare?: boolean;
  tokens: Array<{ address: string; symbol: string; decimals: number; kind: string }>;
  /** ERC-4626 vaults, then Delta stake vaults (`delta`: takes either token, ends staked, withdrawn from Positions),
   * Texel credits (`texel`: takes USDG, booked by Texel to the paying wallet, used on texel.run),
   * Blend baskets (`blend`: bought with USDG, sold back to it),
   * then the Priors credit pool (`priors`: takes USDG, ends as shares lent in the user's name, withdrawn from Positions) */
  vaults: Array<{ address: string; label: string; asset: string; assetSymbol: string; totalAssets: string; decimals: number; minor?: boolean; delta?: { tokens: [string, string] }; priors?: true; texel?: true; longbow?: true; blend?: true }>;
  lending: Array<{ id: string; label: string; loanToken: string; loanSymbol: string; supplied: string; collateralToken: string; collateralSymbol: string; available: string; lltv: string }>;
  /** Uniswap V3 and V4 pools a liquidity step can enter (funded; V4 hook-free with an LP fee up to 1%) */
  /** Uniswap V4 swaps and liquidity are on */
  v4: boolean;
  pools: Array<{ id: string; protocolId: string; label: string; tokens: [string, string]; fee: number }>;
  markets: unknown[];
};

export type Block = WorkflowStep["action"];

export const BLOCKS: Array<{ action: Block; title: string; hint: string; group: "Execute" | "Automation" }> = [
  { action: "swap", title: "Swap", hint: "Takes the best price across Uniswap V3, V4 and Orbio", group: "Execute" },
  { action: "deposit", title: "Deposit into vault", hint: "ERC-4626 vault for shares, or a Delta vault staked for you", group: "Execute" },
  { action: "withdraw", title: "Withdraw from vault", hint: "Turn vault shares back into the asset", group: "Execute" },
  { action: "supply", title: "Lend on Morpho", hint: "Lend a token in a Morpho Blue market", group: "Execute" },
  { action: "borrow", title: "Borrow on Morpho", hint: "Lock collateral, receive the loan token", group: "Execute" },
  { action: "repay", title: "Repay on Morpho", hint: "Reduce what you owe on Morpho Blue", group: "Execute" },
  { action: "addLiquidity", title: "Add liquidity", hint: "Open a Uniswap V3 or V4 position starting from one token", group: "Execute" },
  { action: "condition", title: "Condition", hint: "Run only when a value crosses a line", group: "Automation" },
  { action: "monitor", title: "Monitor", hint: "Watch a position or market", group: "Automation" },
  { action: "notify", title: "Notify", hint: "Send a message when the step is reached", group: "Automation" },
];

export const newId = () => Math.random().toString(36).slice(2, 9);

const lc = (a: string) => a.toLowerCase();
/** A deposit that ends the branch: a position taken back from Positions (Delta stake, Priors loan) or Texel credits. */
export const endsHere = (v: { delta?: unknown; priors?: true; texel?: true } | undefined) => !!(v?.delta || v?.priors || v?.texel);

/** A step that pays Texel for credits (a deposit whose vault is Texel's credits contract). */
export const buysTexel = (s: WorkflowStep, data: ComposerData) => s.action === "deposit" && !!data.vaults.find((v) => lc(v.address) === lc(s.vault))?.texel;

/** Token held after each step of a branch (what the next block receives). "position" after a lending supply. */
export function tokensAlong(wf: WorkflowSpec, bi: number, data: ComposerData): Array<string> {
  const out: string[] = [];
  let cur: string = wf.input.token;
  for (const s of wf.branches[bi]?.steps ?? []) {
    out.push(cur);
    if (cur === "position") continue;
    if (s.action === "swap") cur = s.tokenOut;
    else if (s.action === "deposit") cur = endsHere(data.vaults.find((v) => lc(v.address) === lc(s.vault))) ? "position" : s.vault;
    else if (s.action === "withdraw") cur = data.vaults.find((v) => lc(v.address) === lc(s.vault))?.asset ?? cur;
    else if (s.action === "supply" || s.action === "repay" || s.action === "addLiquidity") cur = "position";
    else if (s.action === "borrow") cur = data.lending.find((m) => lc(m.id) === lc(s.market))?.loanToken ?? cur;
  }
  out.push(cur);
  return out;
}

export function symbolOf(a: string, data: ComposerData): string {
  if (a === "position") return "Position";
  if (lc(a) === zeroAddress) return "ETH";
  const t = data.tokens.find((x) => lc(x.address) === lc(a));
  if (t) return t.symbol;
  const v = data.vaults.find((x) => lc(x.address) === lc(a));
  return v ? `${v.label} shares` : `${a.slice(0, 6)}…`;
}

export const erc = (a: string, data: ComposerData) => (lc(a) === zeroAddress ? data.tokens.find((t) => t.symbol === "WETH")!.address : a);

/** A sensible default block for what the step receives. */
export function defaultStep(action: Block, receiving: string, data: ComposerData, held: Held = { vaults: [], debts: [] }): WorkflowStep {
  const id = newId();
  const r = lc(erc(receiving, data));
  switch (action) {
    case "swap": {
      const usdg = data.tokens.find((t) => t.symbol === "USDG")!.address;
      const alt = data.tokens.find((t) => t.symbol === "TSLA") ?? data.tokens.find((t) => t.symbol === "WETH")!;
      const target = r === lc(usdg) ? alt.address : usdg;
      return { id, action, tokenOut: target as Address, via: "best" };
    }
    case "deposit": {
      const v = data.vaults.find((x) => !endsHere(x) && lc(x.asset) === r) ?? data.vaults.find((x) => x.delta?.tokens.some((t) => lc(t) === r)) ?? data.vaults.find((x) => x.priors && lc(x.asset) === r) ?? data.vaults[0]!;
      return { id, action, vault: v.address as Address };
    }
    case "withdraw": {
      // the vault whose shares this step receives, else one the wallet holds shares of
      // Delta shares are staked, so they come back through Positions rather than a withdraw step
      const plain = data.vaults.filter((x) => !endsHere(x));
      const v = plain.find((x) => lc(x.address) === lc(receiving)) ?? plain.find((x) => held.vaults.some((h) => lc(h) === lc(x.address))) ?? plain[0]!;
      return { id, action, vault: v.address as Address };
    }
    case "supply": {
      const m = data.lending.find((x) => lc(x.loanToken) === r) ?? data.lending[0]!;
      return { id, action, market: m.id };
    }
    case "borrow": {
      const m = data.lending.find((x) => lc(x.collateralToken) === r && BigInt(x.available) > 0n) ?? data.lending.find((x) => BigInt(x.available) > 0n) ?? data.lending[0]!;
      return { id, action, market: m.id, ltvPct: 50 };
    }
    case "repay": {
      // a market where the wallet has debt in the token this step receives, then any market with its debt
      const debt = (x: ComposerData["lending"][number]) => held.debts.some((d) => lc(d) === lc(x.id));
      const m = data.lending.find((x) => debt(x) && lc(x.loanToken) === r) ?? data.lending.find(debt) ?? data.lending.find((x) => lc(x.loanToken) === r) ?? data.lending[0]!;
      return { id, action, market: m.id };
    }
    case "addLiquidity": {
      const fits = (p: ComposerData["pools"][number]) => p.tokens.some((t) => lc(erc(t, data)) === r);
      const p = data.pools.find(fits) ?? data.pools[0]!;
      return { id, action, market: p.id, range: 10 };
    }
    case "condition":
      return { id, action, metric: "price", op: ">", value: "0" };
    case "monitor":
      return { id, action, target: "position" };
    case "notify":
      return { id, action, channel: "in-app", message: "Step reached" };
  }
}

export function blank(name = "Untitled workflow"): WorkflowSpec {
  return {
    spec: SPEC_VERSION,
    name,
    chainId: CHAIN_ID,
    input: { token: zeroAddress, amount: "0.01" },
    branches: [{ shareBps: 10_000, steps: [] as unknown as WorkflowSpec["branches"][number]["steps"] }],
    settings: { slippageBps: 50, deadlineMinutes: 20, mode: "auto" },
    meta: { version: 1 },
  };
}

/** Templates are built from what the registry holds right now: the largest USDG vault and lending market. */
export function templates(data: ComposerData): Array<{ id: string; title: string; text: string; wf: () => WorkflowSpec }> {
  const usdg = data.tokens.find((t) => t.symbol === "USDG")!.address as Address;
  const tsla = data.tokens.find((t) => t.symbol === "TSLA")?.address as Address | undefined;
  const vault = data.vaults.find((v) => lc(v.asset) === lc(usdg));
  const market = data.lending.find((m) => lc(m.loanToken) === lc(usdg));
  const list: Array<{ id: string; title: string; text: string; wf: () => WorkflowSpec }> = [];
  // The testnet has no DEX, so only vault templates apply there.
  if (IS_TESTNET) {
    if (vault) {
      list.push({
        id: "usdg-vault",
        title: "USDG into a vault",
        text: `Deposit USDG into ${vault.label}.`,
        wf: () => ({ ...blank("USDG into a vault"), input: { token: usdg, amount: "10" }, branches: [{ shareBps: 10_000, steps: [{ id: newId(), action: "deposit", vault: vault.address as Address }] }] }),
      });
      list.push({
        id: "exit",
        title: "Exit a vault",
        text: `Redeem ${vault.label} shares for USDG.`,
        wf: () => ({ ...blank("Exit a vault"), input: { token: vault.address as Address, amount: "5" }, branches: [{ shareBps: 10_000, steps: [{ id: newId(), action: "withdraw", vault: vault.address as Address }] }] }),
      });
    }
    return list;
  }
  if (vault)
    list.push({
      id: "eth-vault",
      title: "ETH into a USDG vault",
      text: `Swap ETH to USDG on the best pool, then deposit into ${vault.label}.`,
      wf: () => ({ ...blank("ETH into a USDG vault"), input: { token: zeroAddress, amount: "0.01" }, branches: [{ shareBps: 10_000, steps: [{ id: newId(), action: "swap", tokenOut: usdg, via: "best" }, { id: newId(), action: "deposit", vault: vault.address as Address }] }] }),
    });
  if (tsla)
    list.push({
    id: "usdg-stock",
    title: "USDG into a stock token",
    text: "Convert USDG to TSLA through whichever pool quotes best.",
    wf: () => ({ ...blank("USDG into TSLA"), input: { token: usdg, amount: "100" }, branches: [{ shareBps: 10_000, steps: [{ id: newId(), action: "swap", tokenOut: tsla!, via: "best" }] }] }),
  });
  const texel = data.vaults.find((v) => v.texel);
  if (texel)
    list.push({
      id: "texel-credits",
      title: "ETH into Texel credits",
      text: "Swap ETH to USDG, then pay Texel for GPU and AI model credits from your wallet.",
      wf: () => ({ ...blank("ETH into Texel credits"), input: { token: zeroAddress, amount: "0.01" }, branches: [{ shareBps: 10_000, steps: [{ id: newId(), action: "swap", tokenOut: usdg, via: "best" }, { id: newId(), action: "deposit", vault: texel.address as Address }] }] }),
    });
  if (vault && market)
    list.push({
      id: "split",
      title: "Split: vault and lending",
      text: `Half of the USDG into ${vault.label}, half lent on Morpho.`,
      wf: () => ({
        ...blank("USDG split: vault and lending"),
        input: { token: usdg, amount: "100" },
        branches: [
          { shareBps: 5_000, steps: [{ id: newId(), action: "deposit", vault: vault.address as Address }] },
          { shareBps: 5_000, steps: [{ id: newId(), action: "supply", market: market.id }] },
        ],
      }),
    });
  if (vault)
    list.push({
      id: "exit",
      title: "Exit a vault to ETH",
      text: "Redeem vault shares for USDG, then swap to ETH.",
      wf: () => ({
        ...blank("Exit vault to ETH"),
        input: { token: vault.address as Address, amount: "10" },
        branches: [{ shareBps: 10_000, steps: [{ id: newId(), action: "withdraw", vault: vault.address as Address }, { id: newId(), action: "swap", tokenOut: zeroAddress, via: "best" }] }],
      }),
    });
  return list;
}

const KEY = "netrona:workflows";
/** Key used before the rename: read once so saved workflows survive, then written under KEY. */
const LEGACY_KEY = "nexora:workflows";
export type Saved = { key: string; savedAt: string; wf: WorkflowSpec };
export function loadSaved(): Saved[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? localStorage.getItem(LEGACY_KEY) ?? "[]");
  } catch {
    return [];
  }
}
export function storeSaved(list: Saved[]) {
  localStorage.setItem(KEY, JSON.stringify(list.slice(0, 50)));
}

/** What the wallet holds that a step can act on: vault shares and Morpho Blue debts. Used to preselect a step. */
export type Held = { vaults: string[]; debts: string[] };

/**
 * A name that says what the workflow does, for workflows the user has not named. "ETH to USDG, then a vault".
 * Undefined when there is nothing to describe yet.
 */
export function autoTitle(wf: WorkflowSpec, data: ComposerData): string | undefined {
  const sym = (a: string) => symbolOf(a, data);
  const inSym = sym(wf.input.token);
  if (wf.branches.length > 1) return `Split ${inSym} across ${wf.branches.length} branches`;
  const steps = (wf.branches[0]?.steps ?? []).filter((s) => s.action !== "condition" && s.action !== "monitor" && s.action !== "notify");
  if (!steps.length) return undefined;
  const last = steps[steps.length - 1]!;
  const lending = (id: string) => data.lending.find((m) => lc(m.id) === lc(id));
  const end = (() => {
    switch (last.action) {
      case "swap":
        return sym(last.tokenOut);
      case "deposit":
        return data.vaults.find((v) => lc(v.address) === lc(last.vault))?.label ?? "a vault";
      case "withdraw":
        return data.vaults.find((v) => lc(v.address) === lc(last.vault))?.assetSymbol ?? "the vault asset";
      case "supply":
        return "lending on Morpho";
      case "borrow":
        return `${lending(last.market)?.loanSymbol ?? "a loan"} borrowed on Morpho`;
      case "repay":
        return "a Morpho debt repaid";
      case "addLiquidity":
        return `a ${data.pools.find((p) => lc(p.id) === lc(last.market))?.label ?? "Uniswap"} position`;
    }
  })();
  return `${inSym} to ${end}`.slice(0, 80);
}
