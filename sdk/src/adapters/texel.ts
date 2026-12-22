import { encodeFunctionData, zeroAddress, type Address } from "viem";
import { ADDR, CHAIN_ID } from "../chain";
import { erc20Abi } from "../abis";
import type { AdapterSpec, DirectTx } from "./types";
import type { Edge, Market, Quote } from "../types";

/**
 * Texel (texel.run) credits: a prepaid balance for AI outputs and GPU rentals. There is no deposit function. A wallet
 * sends USDG to TexelCredits in one plain transfer and Texel's gateway adds credits to the wallet that sent it, so this
 * step must come straight from the user's wallet: through NetronaRouter the sender would be the router. It never runs
 * atomically (`stepwiseOnly`) and needs no approval. Unused credits are refunded by Texel, asked for on texel.run.
 */
export const TEXEL_NAME = "Texel credits";
/** What Texel's Billing page accepts in one payment, in USDG units (texel.run/docs, 2026-12-22). */
export const TEXEL_MIN_USDG = 5_000_000n;
export const TEXEL_MAX_USDG = 1_000_000_000n;

export const texelAdapter: AdapterSpec = {
  id: "texel",
  version: "1.0.0",
  protocolId: "texel",
  name: "Texel",
  category: "compute",
  chainId: CHAIN_ID,
  contracts: { credits: ADDR.TEXEL_CREDITS },
  actions: ["deposit"],
  stepwiseOnly: ["deposit"],
  supportsMarket: (m) => m.kind === "texel-credits",
  edges(m) {
    // with no operator Texel can neither refund nor account for payments
    const live = !!m.state.operator && m.state.operator !== zeroAddress;
    const e: Edge = {
      id: `texel:${m.address}:deposit:${ADDR.USDG}`,
      adapterId: "texel",
      protocolId: "texel",
      marketId: m.id,
      action: "deposit",
      tokenIn: ADDR.USDG,
      tokenOut: zeroAddress,
      label: "Buy Texel credits with USDG",
      status: live ? "executable" : "theoretical",
      reason: live ? undefined : "Texel is not taking payments right now",
    };
    return [e];
  },
  async quote(_client, _edge, _m, amountIn): Promise<Quote> {
    if (amountIn < TEXEL_MIN_USDG) throw new Error("Texel takes at least 5 USDG in one payment. Raise the amount; after a swap, its guaranteed minimum counts.");
    if (amountIn > TEXEL_MAX_USDG) throw new Error("Texel takes at most 1,000 USDG in one payment. Lower the amount.");
    // the credit price is Texel's own and is not on chain, so the plan states the USDG paid, not a number of credits
    return { amountOut: amountIn, note: "Texel adds the credits to the wallet that pays, at its own price. See them, spend them or ask for a refund on texel.run" };
  },
  encodeRouterData() {
    throw new Error("Texel credits are bought straight from your wallet, so the credits are yours.");
  },
  buildDirect(_edge, _m, p): DirectTx {
    if (p.amountIn < TEXEL_MIN_USDG || p.amountIn > TEXEL_MAX_USDG) throw new Error("Texel takes 5 to 1,000 USDG in one payment.");
    return {
      to: ADDR.USDG,
      data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [ADDR.TEXEL_CREDITS, p.amountIn] }),
      value: 0n,
      label: "Buy Texel credits with USDG",
    };
  },
  constraints: {
    approvals: "exact",
    simulation: "required",
    maxHops: 1,
    notes: [
      "One plain USDG transfer from your wallet to Texel's credits contract, with no approval.",
      "Texel adds the credits to the wallet that sent the USDG; they are used on texel.run.",
      "Texel refunds unused credits to the same wallet when you ask on texel.run.",
    ],
    errors: {},
  },
  describe: () => "Buy Texel credits with USDG",
};

/** Registry market of the credits contract (one market; its id is the contract address). */
export function texelMarket(state: Record<string, string>): Market {
  return { id: ADDR.TEXEL_CREDITS, protocolId: "texel", kind: "texel-credits", address: ADDR.TEXEL_CREDITS as Address, tokens: [ADDR.USDG], name: TEXEL_NAME, params: {}, state } as Market;
}
