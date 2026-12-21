import { encodeAbiParameters, encodeFunctionData, zeroAddress, type Address } from "viem";
import { ADDR, CHAIN_ID } from "../chain";
import { priorsPoolAbi } from "../abis";
import type { AdapterSpec, DirectTx } from "./types";
import type { Edge, Market, Quote } from "../types";

/**
 * Priors (priors.trade) credit pool. Lenders deposit USDG for pool shares; the pool lends to ERC-8004 AI agents, each
 * line fully backed by a sponsor's staked shares, so a default does not lower the share price. Shares are kept in the
 * pool's own ledger (`shares(address)`), not as a token: they cannot be transferred, so a deposit ends the branch and
 * the user withdraws from their own wallet (Positions). Facts and admin powers: docs/DECISIONS.md, Made, "Priors".
 */
export const PRIORS_NAME = "Priors credit pool";
/** Exit fee inside the hold period, in basis points, and the hold period in seconds (constants of CreditPoolV2). */
export const PRIORS_EARLY_EXIT_BPS = 50;
export const PRIORS_MIN_HOLD = 7 * 24 * 3600;

const bps = (x: bigint, b: number) => (x * BigInt(b)) / 10_000n;
const big = (s: string | number | boolean | undefined) => {
  try {
    return BigInt(String(s ?? "0"));
  } catch {
    return 0n;
  }
};

export const priorsAdapter: AdapterSpec = {
  id: "priors",
  version: "1.0.0",
  protocolId: "priors",
  name: "Priors",
  category: "lending",
  chainId: CHAIN_ID,
  contracts: { pool: ADDR.PRIORS_POOL },
  actions: ["deposit"],
  supportsMarket: (m) => m.kind === "priors-pool",
  edges(m) {
    const open = m.state.seeded !== "false" && big(m.state.totalAssets) > 0n;
    const paused = big(m.state.pausedUntil) * 1000n > BigInt(Date.now());
    const e: Edge = {
      id: `priors:${m.address}:deposit:${ADDR.USDG}`,
      adapterId: "priors",
      protocolId: "priors",
      marketId: m.id,
      action: "deposit",
      tokenIn: ADDR.USDG,
      tokenOut: zeroAddress,
      label: `Lend USDG in the ${PRIORS_NAME}`,
      status: open && !paused ? "executable" : "theoretical",
      reason: paused ? "Priors paused new deposits" : open ? undefined : "The pool is not open yet",
    };
    return [e];
  },
  async quote(client, _edge, m, amountIn, ctx): Promise<Quote> {
    const pool = m.address as Address;
    const [shares, pausedUntil] = await Promise.all([
      client.readContract({ address: pool, abi: priorsPoolAbi, functionName: "convertToShares", args: [amountIn] }),
      client.readContract({ address: pool, abi: priorsPoolAbi, functionName: "pausedUntil" }),
    ]);
    if (Number(pausedUntil) * 1000 > Date.now()) throw new Error("Priors paused new deposits in its credit pool");
    return {
      amountOut: shares,
      note: `Lends the USDG to the ${PRIORS_NAME}; the shares stay in your name. Leaving within 7 days costs 0.5%, and a withdraw waits while the USDG is lent out`,
      extra: { shares: String(shares), slippageBps: String(ctx?.slippageBps ?? 50) },
    };
  },
  encodeRouterData(_edge, _m, leg) {
    // the share price only rises between quote and execution, so the minimum is the quote less the step's slippage
    const minShares = leg ? bps(leg.expectedOut, 10_000 - leg.slippageBps) : 1n;
    return encodeAbiParameters([{ type: "uint256" }], [minShares > 0n ? minShares : 1n]);
  },
  buildDirect(_edge, m, p): DirectTx {
    const pool = m.address as Address;
    const slip = Number(p.extra?.slippageBps ?? 50);
    const minShares = bps(big(p.extra?.shares), 10_000 - slip);
    return {
      to: pool,
      data: encodeFunctionData({ abi: priorsPoolAbi, functionName: "deposit", args: [p.amountIn, p.user, minShares > 0n ? minShares : 1n] }),
      value: 0n,
      label: `Lend USDG in the ${PRIORS_NAME}`,
      approval: { token: ADDR.USDG, spender: pool, amount: p.amountIn },
    };
  },
  constraints: {
    approvals: "exact",
    simulation: "required",
    maxHops: 1,
    notes: [
      "Shares cannot be transferred: only the depositing wallet can withdraw them, from Positions.",
      "A withdraw within 7 days of the last deposit leaves 0.5% with the other lenders.",
      "A withdraw pays only from USDG the pool holds; USDG lent to agents comes back as loans are repaid.",
    ],
    errors: { SlippageShares: "The pool's share price moved beyond the allowed slippage. Try again.", Paused: "Priors paused new deposits." },
  },
  describe: () => `Lend USDG in the ${PRIORS_NAME}`,
};

/** Registry market of the pool (one market; its id is the pool address). */
export function priorsMarket(state: Record<string, string>): Market {
  return {
    id: ADDR.PRIORS_POOL,
    protocolId: "priors",
    kind: "priors-pool",
    address: ADDR.PRIORS_POOL,
    tokens: [ADDR.USDG],
    name: PRIORS_NAME,
    params: {},
    state,
  } as Market;
}
