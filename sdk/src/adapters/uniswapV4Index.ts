import type { Address } from "viem";
import { ADDR } from "../chain";
import { indexHookAbi } from "../abis";
import type { AdapterSpec } from "./types";
import type { Edge } from "../types";
import { graphToken } from "./uniswapShared";
import { isIndexPool, quoteSwap, uniswapV4Adapter, v4Blocker, zeroForOneOf } from "./uniswapV4";

const ID = "uniswap-v4-index";

/**
 * The ETH/$INDEX pool of The Index (theindex.finance) on its own hook, the pool their site trades on. $INDEX also has
 * pools without a hook, which the router takes; the planner picks whichever pays more. Swaps only, step by
 * step through the official Universal Router: there is no on-chain adapter for its hook. The hook source is not verified,
 * so only this one pool is allowed, and the router's minimum output and exact approvals bound what the hook can do.
 * The hook takes FEE_BPS of the ETH side of every swap; quotes come from the official V4Quoter and already include it.
 */
export const uniswapV4IndexAdapter: AdapterSpec = {
  ...uniswapV4Adapter,
  id: ID,
  version: "1.0.0",
  name: "Uniswap V4 ($INDEX pool)",
  contracts: { ...uniswapV4Adapter.contracts, indexHook: ADDR.INDEX_HOOK },
  actions: ["swap"],
  stepwiseOnly: [],
  nativeActions: ["swap"],
  supportsMarket: isIndexPool,
  edges(m) {
    const [a, b] = (m.tokens as Address[]).map(graphToken) as [Address, Address];
    const blocker = v4Blocker(m);
    const status = blocker ? ("theoretical" as const) : ("executable" as const);
    const swap = (tin: Address, tout: Address): Edge => ({ id: `${ID}:${m.id}:${tin}`, adapterId: ID, protocolId: "uniswap-v4", action: "swap", marketId: m.id, tokenIn: tin, tokenOut: tout, label: "Swap on the Uniswap V4 $INDEX pool", status, reason: blocker });
    return [swap(a, b), swap(b, a)];
  },
  async quote(client, edge, m, amountIn) {
    if (edge.action !== "swap") throw new Error("The $INDEX pool is used for swaps only");
    const [bps, q] = await Promise.all([
      client.readContract({ address: ADDR.INDEX_HOOK, abi: indexHookAbi, functionName: "FEE_BPS" }),
      quoteSwap(client, m, zeroForOneOf(m, edge.tokenIn), amountIn),
    ]);
    const fromInput = edge.tokenIn.toLowerCase() === ADDR.WETH.toLowerCase();
    const amount = fromInput ? (amountIn * bps) / 10_000n : (q.amountOut * bps) / (10_000n - bps);
    return {
      amountOut: q.amountOut,
      gasEstimate: q.gasEstimate,
      protocolFee: { amount, token: ADDR.WETH, label: `The Index fee ${Number(bps) / 100}% in ETH (the 1% pool fee is also in the quote)` },
    };
  },
  constraints: {
    ...uniswapV4Adapter.constraints,
    notes: [
      `Official V4Quoter and Universal Router only, from your wallet, with a minimum output and exact approvals.`,
      `The pool's hook (${ADDR.INDEX_HOOK}) takes The Index's fee in ETH on every swap.`,
    ],
  },
  describe: () => "Swap through the Uniswap V4 $INDEX pool",
};
