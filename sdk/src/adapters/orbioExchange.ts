import { encodeFunctionData, type Address } from "viem";
import { ADDR, CHAIN_ID } from "../chain";
import { orbioExchangeAbi } from "../abis";
import type { AdapterSpec } from "./types";
import type { Edge } from "../types";

/** The exchange's own work bound: at most this many sellers are filled in one buy. */
export const ORBIO_MAX_FILLS = 64n;

const pct = (bps: number) => `${(bps / 100).toFixed(2).replace(/0+$/, "").replace(/\.$/, "")}%`;

/**
 * Orbio's CREDIT exchange: an on-chain ask book where sellers list CREDIT for USDG. Netrona buys from it, cheapest
 * asks first (one direction: selling CREDIT is a resting order, not a swap). The exchange takes its fee out of the
 * USDG it is given and pulls only what it spends, so any USDG the book cannot use stays with the buyer. Atomic mode
 * uses OrbioExchangeAdapter; stepwise mode calls `buy` from the user's wallet after an exact USDG approval.
 */
export const orbioExchangeAdapter: AdapterSpec = {
  id: "orbio-exchange",
  version: "1.0.0",
  protocolId: "orbio",
  name: "Orbio CREDIT exchange",
  category: "orderbook",
  chainId: CHAIN_ID,
  contracts: { exchange: ADDR.ORBIO_EXCHANGE, credit: ADDR.ORBIO_CREDIT },
  actions: ["swap"],
  supportsMarket: (m) => m.kind === "orbio-exchange",
  edges(m) {
    const [usdg, credit] = m.tokens as [Address, Address];
    const e: Edge = {
      id: `orbio-exchange:${m.id}:buy`,
      adapterId: "orbio-exchange",
      protocolId: "orbio",
      action: "swap",
      marketId: m.id,
      tokenIn: usdg,
      tokenOut: credit,
      label: "Buy CREDIT on Orbio's exchange",
      status: "executable",
    };
    return [e];
  },
  async quote(client, edge, m, amountIn) {
    if (edge.tokenIn.toLowerCase() !== (m.tokens[0] as string).toLowerCase()) throw new Error("Orbio's exchange only sells CREDIT for USDG");
    const [q, fee, paused] = await Promise.all([
      client.readContract({ address: m.address!, abi: orbioExchangeAbi, functionName: "getQuote", args: [amountIn, ORBIO_MAX_FILLS] }),
      client.readContract({ address: m.address!, abi: orbioExchangeAbi, functionName: "feeBps" }),
      client.readContract({ address: m.address!, abi: orbioExchangeAbi, functionName: "paused" }),
    ]);
    if (paused) throw new Error("Orbio has paused the exchange");
    if (q.creditOut === 0n) throw new Error("No CREDIT for sale on Orbio's exchange");
    const unused = amountIn - q.usdgSpent - q.feeAtoms;
    return {
      amountOut: q.creditOut,
      protocolFee: q.feeAtoms > 0n ? { amount: q.feeAtoms, token: edge.tokenIn, label: `Orbio exchange fee ${pct(Number(fee))}` } : undefined,
      note:
        unused > 0n
          ? `The book fills ${q.fills} sellers; ${unused} USDG base units it cannot use stay with you`
          : `Fills ${q.fills} seller${q.fills === 1n ? "" : "s"}, cheapest first`,
    };
  },
  encodeRouterData: () => "0x",
  buildDirect(edge, m, p) {
    return {
      to: m.address!,
      data: encodeFunctionData({ abi: orbioExchangeAbi, functionName: "buy", args: [p.amountIn, p.minOut, p.user, ORBIO_MAX_FILLS] }),
      value: 0n,
      approval: { token: edge.tokenIn, spender: m.address!, amount: p.amountIn },
    };
  },
  constraints: {
    approvals: "exact",
    simulation: "required",
    maxHops: 1,
    notes: [
      "Orbio's own exchange contract only (OrbioExchange, source verified on Sourcify). Buys only; selling CREDIT is a resting order on Orbio.",
      "The exchange fee comes out of the USDG you put in; USDG the book cannot use is never taken.",
      "A buy below the step's minimum reverts.",
    ],
    errors: {},
  },
  describe: () => "Buy CREDIT on Orbio's exchange, cheapest asks first",
};
