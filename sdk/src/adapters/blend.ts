import { encodeFunctionData, getAddress, type Address, type PublicClient } from "viem";
import { ADDR, CHAIN_ID } from "../chain";
import { blendLensAbi, blendRouterAbi } from "../abis";
import type { AdapterSpec, DirectTx } from "./types";
import type { Edge, Market, Quote } from "../types";

/**
 * Blend (blend.theindex.finance): baskets of stock tokens, each one ERC-20 share backed by fixed units of its assets.
 * BlendRouter trades every asset and mints or redeems the share in one transaction, from the user's wallet only:
 * Netrona has no on-chain adapter for it. A deposit is a buy with USDG, a withdraw is a sell back to USDG.
 * Anyone can create a basket, so workflows take the ones listed here and nothing else.
 */
export const BLEND_BASKETS: ReadonlyArray<{ address: Address; name: string }> = [
  { address: getAddress("0x425031ad34e45d9a35f903f0369466ea529f6a81"), name: "Blend AI basket" },
  { address: getAddress("0xd46f661325ba21f54e43d263df37c8ec6ada5791"), name: "MANIA basket" },
  { address: getAddress("0x93cefdf3eb3d825401fcf54fa8869a0f6f85594e"), name: "ENT10 basket" },
  { address: getAddress("0x53f5ee8daee25358c276df680c0ec7bfd8649321"), name: "ENTDIV basket" },
];

const listed = new Set(BLEND_BASKETS.map((b) => b.address.toLowerCase()));
export const isBlendBasket = (address: string | undefined): boolean => !!address && listed.has(address.toLowerCase());

/** The basket's Uniswap V4 pool on the Blend hook, as BlendHook.poolKeyFor returns it (kept in the registry). */
export const blendPoolKey = (m: Market) => ({
  currency0: m.params.currency0 as Address,
  currency1: m.params.currency1 as Address,
  fee: Number(m.params.fee),
  tickSpacing: Number(m.params.tickSpacing),
  hooks: m.params.hooks as Address,
});

/** USDG a sale of `shares` pays right now, pool fees and basket fees included. */
export async function quoteBlendSell(client: PublicClient, m: Market, shares: bigint): Promise<bigint> {
  const r = await client.simulateContract({ address: ADDR.BLEND_LENS, abi: blendLensAbi, functionName: "quoteSell", args: [blendPoolKey(m), shares] });
  return r.result;
}

export const blendAdapter: AdapterSpec = {
  id: "blend",
  version: "1.0.0",
  protocolId: "blend",
  name: "Blend basket",
  category: "vault",
  chainId: CHAIN_ID,
  // the router pays the V4 PoolManager straight from the wallet, so a buy moves USDG there
  contracts: { router: ADDR.BLEND_ROUTER, lens: ADDR.BLEND_LENS, factory: ADDR.BLEND_FACTORY, poolManager: ADDR.UNI_V4_POOL_MANAGER },
  actions: ["deposit", "withdraw"],
  stepwiseOnly: ["deposit", "withdraw"],
  supportsMarket: (m) => m.kind === "blend-basket",
  edges(m) {
    const usdg = m.tokens[0] as Address;
    const share = m.shareToken as Address;
    const paused = m.state.paused === "true";
    const base = { adapterId: "blend", protocolId: "blend", marketId: m.id } as const;
    const name = m.name ?? "Blend basket";
    const buy: Edge = {
      ...base,
      id: `blend:${m.id}:deposit`,
      action: "deposit",
      tokenIn: usdg,
      tokenOut: share,
      label: `Buy the ${name} with USDG`,
      // pausing stops new shares only: selling stays open
      status: paused ? "theoretical" : "executable",
      reason: paused ? "The basket has paused new shares" : undefined,
    };
    const sell: Edge = { ...base, id: `blend:${m.id}:withdraw`, action: "withdraw", tokenIn: share, tokenOut: usdg, label: `Sell the ${name} for USDG`, status: "executable" };
    return [buy, sell];
  },
  async quote(client, edge, m, amountIn): Promise<Quote> {
    const holds = String(m.params.assets ?? "");
    if (edge.action === "deposit") {
      const r = await client.simulateContract({ address: ADDR.BLEND_LENS, abi: blendLensAbi, functionName: "quoteBuy", args: [blendPoolKey(m), amountIn] });
      if (r.result === 0n) throw new Error("This amount buys no basket share");
      return { amountOut: r.result, note: `Buys ${holds} in one transaction; pool fees and basket fees are in the quote` };
    }
    const out = await quoteBlendSell(client, m, amountIn);
    if (out === 0n) throw new Error("This amount sells for nothing");
    return { amountOut: out, note: `Sells ${holds} in one transaction; pool fees and basket fees are in the quote` };
  },
  encodeRouterData() {
    throw new Error("Blend baskets are traded straight from your wallet.");
  },
  buildDirect(edge, m, p): DirectTx {
    const key = blendPoolKey(m);
    const basket = m.address as Address;
    const data =
      edge.action === "deposit"
        ? encodeFunctionData({ abi: blendRouterAbi, functionName: "buy", args: [key, basket, p.amountIn, p.minOut, p.user, p.deadline] })
        : encodeFunctionData({ abi: blendRouterAbi, functionName: "sell", args: [key, basket, p.amountIn, p.minOut, p.user, p.deadline] });
    return { to: ADDR.BLEND_ROUTER, data, value: 0n, approval: { token: edge.tokenIn, spender: ADDR.BLEND_ROUTER, amount: p.amountIn } };
  },
  constraints: {
    approvals: "exact",
    simulation: "required",
    maxHops: 1,
    notes: [
      "Blend's own router only (source verified on Sourcify). Each buy or sell trades every asset in the basket in one transaction.",
      "A buy below the step's minimum of shares, or a sale below its minimum of USDG, reverts.",
    ],
    errors: {},
  },
  describe: (edge, m) => (edge.action === "deposit" ? `Buy the ${m.name ?? "Blend basket"} with USDG` : `Sell the ${m.name ?? "Blend basket"} for USDG`),
};
