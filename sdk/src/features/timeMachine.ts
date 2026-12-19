import { zeroAddress } from "viem";
import { ADDR } from "../chain";
import { coreToken } from "../tokens";
import type { Registry } from "../types";
import { isAutomationStep, type WorkflowSpec } from "../workflow";
import type { History, HistoryDay } from "./history";

/**
 * Time Machine: run a workflow against the daily history and compare it with simply holding the input token.
 * Every assumption is listed in the result, so the chart never claims more than the data supports.
 */

export type BacktestOptions = {
  /** first day of the run (YYYY-MM-DD); default: the oldest day with every price the workflow needs */
  from?: string;
  /** Netrona router fee in basis points, charged once on the input (0 when the router is not deployed) */
  routerFeeBps?: number;
  /** extra price impact per swap, in basis points */
  slippageBps?: number;
};

export type BacktestPoint = { date: string; strategy: number; hold: number };

export type BacktestResult = {
  ok: boolean;
  error?: string;
  from?: string;
  to?: string;
  /** values in USDG */
  points: BacktestPoint[];
  startValue: number;
  endStrategy: number;
  endHold: number;
  strategyReturnPct: number;
  holdReturnPct: number;
  /** total cost paid at the start: router fee, pool fees and slippage, in USDG */
  costs: number;
  assumptions: string[];
};

const SUPPORTED = new Set(["swap", "deposit", "withdraw"]);

const priceKey = (token: string) => (token.toLowerCase() === zeroAddress ? ADDR.WETH.toLowerCase() : token.toLowerCase());

type Holding = { kind: "token"; token: string; amount: number } | { kind: "vault"; vault: string; asset: string; shares: number };

/** Run `wf` over `h`. Supports swaps and curated vault deposits and withdrawals. */
export function backtest(wf: WorkflowSpec, h: History, reg: Registry, opts: BacktestOptions = {}): BacktestResult {
  const routerFeeBps = opts.routerFeeBps ?? 0;
  const slippageBps = opts.slippageBps ?? 10;
  const fail = (error: string): BacktestResult => ({ ok: false, error, points: [], startValue: 0, endStrategy: 0, endHold: 0, strategyReturnPct: 0, holdReturnPct: 0, costs: 0, assumptions: [] });

  for (const b of wf.branches) {
    for (const s of b.steps) {
      if (isAutomationStep(s)) continue;
      if (!SUPPORTED.has(s.action)) return fail(`Time Machine covers swaps and curated vault deposits and withdrawals. This workflow has a ${s.action} step.`);
    }
  }
  const amount = Number(wf.input.amount);
  if (!(amount > 0)) return fail("Enter an amount above zero.");

  // tokens and vaults the run needs
  const needPrices = new Set<string>([priceKey(wf.input.token)]);
  const needVaults = new Set<string>();
  const vaultAsset = (v: string) => reg.markets.find((m) => m.kind === "erc4626-vault" && m.address?.toLowerCase() === v.toLowerCase())?.tokens[0]?.toLowerCase();
  const inputIsVault = !coreToken(wf.input.token) && wf.input.token.toLowerCase() !== zeroAddress;
  if (inputIsVault) {
    needVaults.add(wf.input.token.toLowerCase());
    needPrices.delete(priceKey(wf.input.token));
    const a = vaultAsset(wf.input.token);
    if (a) needPrices.add(a);
  }
  for (const b of wf.branches) {
    for (const s of b.steps) {
      if (s.action === "swap") needPrices.add(priceKey(s.tokenOut));
      if (s.action === "deposit" || s.action === "withdraw") {
        needVaults.add(s.vault.toLowerCase());
        const a = vaultAsset(s.vault);
        if (a) needPrices.add(a);
      }
    }
  }
  const complete = (d: HistoryDay) => [...needPrices].every((k) => d.prices[k] !== undefined) && [...needVaults].every((k) => d.vaults[k] !== undefined);
  let days = h.days.filter(complete);
  if (opts.from) days = days.filter((d) => d.date >= opts.from!);
  if (days.length < 2) return fail("Not enough history for every token and vault in this workflow yet.");
  const start = days[0]!;
  const feeOf = (token: string) => h.priceSources.find((p) => p.token.toLowerCase() === priceKey(token))?.feeBps ?? 30;

  // value of the input at the start
  const valueOf = (hold: Holding, d: HistoryDay): number =>
    hold.kind === "token" ? hold.amount * (d.prices[priceKey(hold.token)] ?? 0) : hold.shares * (d.vaults[hold.vault] ?? 0) * (d.prices[hold.asset] ?? 0);
  const inputHolding: Holding = inputIsVault
    ? { kind: "vault", vault: wf.input.token.toLowerCase(), asset: vaultAsset(wf.input.token)!, shares: amount }
    : { kind: "token", token: wf.input.token, amount };
  const startValue = valueOf(inputHolding, start);
  if (!(startValue > 0)) return fail("No price for the input token on the first day.");

  let costs = startValue * (routerFeeBps / 10_000);
  const afterRouter = 1 - routerFeeBps / 10_000;
  const holdings: Holding[] = [];
  for (const b of wf.branches) {
    let cur: Holding =
      inputHolding.kind === "token"
        ? { kind: "token", token: inputHolding.token, amount: inputHolding.amount * afterRouter * (b.shareBps / 10_000) }
        : { ...inputHolding, shares: inputHolding.shares * afterRouter * (b.shareBps / 10_000) };
    for (const s of b.steps) {
      if (isAutomationStep(s)) continue;
      if (s.action === "swap") {
        if (cur.kind !== "token") return fail("A swap needs a token, but the step receives vault shares. Withdraw first.");
        const pIn = start.prices[priceKey(cur.token)]!;
        const pOut = start.prices[priceKey(s.tokenOut)]!;
        const usdIn = cur.amount * pIn;
        // a swap between two tokens prices through USDG: one pool fee per side that is not USDG
        const hops = [cur.token, s.tokenOut].filter((t) => priceKey(t) !== ADDR.USDG.toLowerCase());
        const feeBps = hops.reduce((sum, t) => sum + feeOf(t), 0) + slippageBps;
        const usdOut = usdIn * (1 - feeBps / 10_000);
        costs += usdIn - usdOut;
        cur = { kind: "token", token: s.tokenOut, amount: usdOut / pOut };
      } else if (s.action === "deposit") {
        if (cur.kind !== "token") return fail("A deposit needs the vault's asset.");
        const pps = start.vaults[s.vault.toLowerCase()]!;
        cur = { kind: "vault", vault: s.vault.toLowerCase(), asset: priceKey(cur.token), shares: cur.amount / pps };
      } else if (s.action === "withdraw") {
        if (cur.kind !== "vault") return fail("A withdrawal needs vault shares.");
        const pps = start.vaults[cur.vault]!;
        cur = { kind: "token", token: cur.asset, amount: cur.shares * pps };
      }
    }
    holdings.push(cur);
  }

  const points: BacktestPoint[] = days.map((d) => ({
    date: d.date,
    strategy: holdings.reduce((s, x) => s + valueOf(x, d), 0),
    hold: valueOf(inputHolding, d),
  }));
  const last = points[points.length - 1]!;
  const assumptions = [
    `Daily closing values from ${start.date} to ${last.date}, in USDG.`,
    "Vault share prices come from each vault's own deposits and withdrawals; token prices from the last swap of the day in the token's deepest Uniswap pool against USDG.",
    "Every step runs on the first day at that day's prices; nothing is rebalanced afterwards.",
    `Swaps pay the pool's fee tier plus ${slippageBps / 100}% for price impact${routerFeeBps ? `, and the Netrona router fee of ${routerFeeBps / 100}% is taken once on the input` : ""}. Gas is not counted.`,
    "Hold means keeping the input token, valued at the same daily prices.",
  ];
  return {
    ok: true,
    from: start.date,
    to: last.date,
    points,
    startValue,
    endStrategy: last.strategy,
    endHold: last.hold,
    strategyReturnPct: (last.strategy / startValue - 1) * 100,
    holdReturnPct: (last.hold / startValue - 1) * 100,
    costs,
    assumptions,
  };
}
