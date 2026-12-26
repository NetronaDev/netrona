import { encodeFunctionData, zeroAddress, type Address, type Hex } from "viem";
import { ADDR, CHAIN_ID, hasContract } from "../chain";
import { erc20Abi, permit2Abi, v4QuoterAbi, v4StateViewAbi, wethAbi } from "../abis";
import type { AdapterSpec, DirectTx } from "./types";
import type { Edge, Market } from "../types";
import { tokenAmount, tokenSymbol } from "../tokens";
import { DEFAULT_RANGE, quoteZap, rangeLabel, zapFromExtra, zapToExtra } from "./liquidity";
import { PERMIT2_TTL, currencyOf, encodePoolKey, encodeV4Mint, encodeV4SwapDirect, graphToken, isNativeCurrency, poolKeyOf } from "./uniswapShared";

const FEE_LABEL = (fee: number) => `${(fee / 10_000).toFixed(fee % 100 === 0 ? 2 : 3)}%`;
/** Pools above this LP fee are indexed but not routed: a 30% to 90% fee is a trap, not a market. */
export const V4_MAX_FEE = 10_000;

/** Which checked Pons hook a pool uses, if any. Netrona routes these through its own adapters (uniswapV4Pons.ts). */
export function ponsHookOf(m: Market): "gen3" | "v2" | undefined {
  if (m.kind !== "uniswap-v4-pool") return undefined;
  const h = (m.params.hooks as string | undefined)?.toLowerCase();
  if (hasContract(ADDR.PONS_HOOK) && h === ADDR.PONS_HOOK.toLowerCase()) return "gen3";
  if (hasContract(ADDR.PONS_V2_HOOK) && h === ADDR.PONS_V2_HOOK.toLowerCase()) return "v2";
  return undefined;
}
export const isPonsPool = (m: Market) => !!ponsHookOf(m);

/** The one ETH/$INDEX pool on The Index's hook (uniswapV4Index.ts). Another pool on the same hook does not count. */
export const isIndexPool = (m: Market) =>
  m.kind === "uniswap-v4-pool" &&
  hasContract(ADDR.INDEX_HOOK) &&
  (m.params.hooks as string | undefined)?.toLowerCase() === ADDR.INDEX_HOOK.toLowerCase() &&
  (m.tokens[0] as string).toLowerCase() === zeroAddress &&
  m.tokens[1]?.toLowerCase() === ADDR.INDEX_TOKEN.toLowerCase() &&
  Number(m.params.fee) === 10_000 &&
  Number(m.params.tickSpacing) === 200;

/**
 * Why a V4 pool is not executable, or undefined when it is. Hooks are third-party code the PoolManager calls, so only
 * hook-free pools run, plus pools on the hooks Netrona checked (Pons gen3 and v2) and the one $INDEX pool.
 */
export function v4Blocker(m: Market): string | undefined {
  if (!isPonsPool(m) && !isIndexPool(m) && (m.params.hooks as string)?.toLowerCase() !== zeroAddress) return "Pool has a hook contract Netrona has not checked";
  if (Number(m.params.fee) > V4_MAX_FEE) return `Pool fee is ${FEE_LABEL(Number(m.params.fee))}`;
  if (BigInt(m.state.liquidity ?? "0") === 0n) return "Pool has no active liquidity";
  return undefined;
}

export const zeroForOneOf = (m: Market, tokenIn: Address) => currencyOf(m, tokenIn).toLowerCase() === (m.tokens[0] as string).toLowerCase();

export async function quoteSwap(client: Parameters<AdapterSpec["quote"]>[0], m: Market, zeroForOne: boolean, amountIn: bigint) {
  const { result } = await client.simulateContract({
    address: ADDR.UNI_V4_QUOTER,
    abi: v4QuoterAbi,
    functionName: "quoteExactInputSingle",
    args: [{ poolKey: poolKeyOf(m), zeroForOne, exactAmount: amountIn, hookData: "0x" }],
  });
  return { amountOut: result[0], gasEstimate: result[1] };
}

const permitTxs = (token: Address, spender: Address, amount: bigint, deadline: bigint) => [
  { label: `Approve exactly ${tokenAmount(token, amount)} for Permit2`, to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [ADDR.PERMIT2, amount] }), value: 0n },
  {
    label: `Allow the Uniswap V4 position manager to spend ${tokenAmount(token, amount)} through Permit2 for 30 minutes`,
    to: ADDR.PERMIT2,
    data: encodeFunctionData({ abi: permit2Abi, functionName: "approve", args: [token, spender, amount, Number(deadline) + PERMIT2_TTL] }),
    value: 0n,
  },
];

export const uniswapV4Adapter: AdapterSpec = {
  id: "uniswap-v4",
  version: "1.0.0",
  protocolId: "uniswap-v4",
  name: "Uniswap V4",
  category: "amm",
  chainId: CHAIN_ID,
  contracts: { poolManager: ADDR.UNI_V4_POOL_MANAGER, quoter: ADDR.UNI_V4_QUOTER, stateView: ADDR.UNI_V4_STATE_VIEW, universalRouter: ADDR.UNI_UNIVERSAL_ROUTER, positionManager: ADDR.UNI_V4_POSITION_MANAGER, permit2: ADDR.PERMIT2 },
  actions: ["swap", "addLiquidity"],
  stepwiseOnly: ["addLiquidity"],
  nativeActions: ["swap"],
  supportsMarket: (m) => m.kind === "uniswap-v4-pool",
  edges(m) {
    const [a, b] = (m.tokens as Address[]).map(graphToken) as [Address, Address];
    const blocker = v4Blocker(m);
    const status = blocker ? ("theoretical" as const) : ("executable" as const);
    const fee = FEE_LABEL(Number(m.params.fee));
    const swap = (tin: Address, tout: Address): Edge => ({ id: `uniswap-v4:${m.id}:${tin}`, adapterId: "uniswap-v4", protocolId: "uniswap-v4", action: "swap", marketId: m.id, tokenIn: tin, tokenOut: tout, label: `Swap on Uniswap V4 (${fee})`, status, reason: blocker });
    const lp = (tin: Address): Edge => ({ id: `uniswap-v4:lp:${m.id}:${tin}`, adapterId: "uniswap-v4", protocolId: "uniswap-v4", action: "addLiquidity", marketId: m.id, tokenIn: tin, tokenOut: zeroAddress, label: `Add liquidity on Uniswap V4 (${fee})`, status, reason: blocker });
    return [swap(a, b), swap(b, a), lp(a), lp(b)];
  },
  async quote(client, edge, m, amountIn, ctx) {
    const fee = Number(m.params.fee);
    if (edge.action === "swap") {
      const q = await quoteSwap(client, m, zeroForOneOf(m, edge.tokenIn), amountIn);
      return { amountOut: q.amountOut, gasEstimate: q.gasEstimate, protocolFee: { amount: (amountIn * BigInt(fee)) / 1_000_000n, token: edge.tokenIn, label: `Uniswap V4 pool fee ${FEE_LABEL(fee)}` } };
    }
    const [sqrtPriceX96, tick] = await client.readContract({ address: ADDR.UNI_V4_STATE_VIEW, abi: v4StateViewAbi, functionName: "getSlot0", args: [m.id as Hex] });
    if (sqrtPriceX96 === 0n) throw new Error("Pool is not initialized");
    const z = await quoteZap({
      sqrtPriceX96,
      tick,
      tickSpacing: Number(m.params.tickSpacing),
      inIsToken0: zeroForOneOf(m, edge.tokenIn),
      amountIn,
      range: ctx?.range ?? DEFAULT_RANGE,
      slippageBps: ctx?.slippageBps ?? 50,
      quoteSwap: (a, zf1) => quoteSwap(client, m, zf1, a),
    });
    return {
      amountOut: z.liquidity,
      protocolFee: z.swapIn > 0n ? { amount: (z.swapIn * BigInt(fee)) / 1_000_000n, token: edge.tokenIn, label: `Uniswap V4 pool fee ${FEE_LABEL(fee)} on the balancing swap` } : undefined,
      note: `${rangeLabel(ctx?.range)}, ticks ${z.tickLower} to ${z.tickUpper}`,
      extra: zapToExtra(z),
    };
  },
  // data = abi.encode(PoolKey); the on-chain adapter refuses pools with hooks
  encodeRouterData: (_e, m) => encodePoolKey(poolKeyOf(m)),
  buildDirect(edge, m, p): DirectTx {
    const key = poolKeyOf(m);
    if (edge.action === "swap") {
      const s = encodeV4SwapDirect({ key, tokenIn: edge.tokenIn, amountIn: p.amountIn, minOut: p.minOut, user: p.user, deadline: p.deadline, nativeIn: p.nativeIn });
      return {
        to: ADDR.UNI_UNIVERSAL_ROUTER,
        data: s.data,
        value: s.value,
        ...(s.permit2Token ? { approval: { token: s.permit2Token, spender: ADDR.PERMIT2, amount: p.amountIn }, permit2: { token: s.permit2Token, spender: ADDR.UNI_UNIVERSAL_ROUTER, amount: p.amountIn } } : {}),
      };
    }
    // addLiquidity: optional balancing swap, then Permit2 allowances for the position manager, then the mint
    const z = zapFromExtra(p.extra);
    const follow: NonNullable<DirectTx["followUps"]> = [];
    const pay = (cur: Address, amount: bigint) => {
      if (amount === 0n) return;
      if (isNativeCurrency(cur)) follow.push({ label: "Unwrap the WETH this position takes as ETH", to: ADDR.WETH, data: encodeFunctionData({ abi: wethAbi, functionName: "withdraw", args: [amount] }), value: 0n });
      else follow.push(...permitTxs(cur, ADDR.UNI_V4_POSITION_MANAGER, amount, p.deadline));
    };
    pay(key.currency0, z.amount0);
    pay(key.currency1, z.amount1);
    const mint = encodeV4Mint({ key, tickLower: z.tickLower, tickUpper: z.tickUpper, liquidity: z.liquidityAtMin, amount0Max: z.amount0, amount1Max: z.amount1, owner: p.user, deadline: p.deadline });
    follow.push({ label: `Add liquidity on Uniswap V4 (ticks ${z.tickLower} to ${z.tickUpper})`, to: ADDR.UNI_V4_POSITION_MANAGER, data: mint.data, value: mint.value });
    // The mint may take a little less than approved. Clear what Permit2 could still pull.
    for (const [cur, amount] of [[key.currency0, z.amount0], [key.currency1, z.amount1]] as const) {
      if (amount > 0n && !isNativeCurrency(cur)) follow.push({ label: `Set the ${tokenSymbol(cur)} allowance of Permit2 back to zero`, to: cur, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [ADDR.PERMIT2, 0n] }), value: 0n });
    }
    if (z.swapIn === 0n) {
      const [first, ...rest] = follow;
      return { ...first!, followUps: rest };
    }
    const s = encodeV4SwapDirect({ key, tokenIn: edge.tokenIn, amountIn: z.swapIn, minOut: z.swapMinOut, user: p.user, deadline: p.deadline, nativeIn: false });
    return {
      label: `Swap part of the input on the same pool to balance the range`,
      to: ADDR.UNI_UNIVERSAL_ROUTER,
      data: s.data,
      value: s.value,
      approval: { token: s.permit2Token ?? edge.tokenIn, spender: ADDR.PERMIT2, amount: z.swapIn },
      permit2: { token: s.permit2Token ?? edge.tokenIn, spender: ADDR.UNI_UNIVERSAL_ROUTER, amount: z.swapIn },
      followUps: follow,
    };
  },
  constraints: {
    approvals: "exact",
    simulation: "required",
    maxHops: 1,
    notes: [
      "Official PoolManager, V4Quoter, Universal Router 2.1.2 and PositionManager only.",
      "Only hook-free pools with an LP fee up to 1% are routed here; pools on the checked Pons hooks have their own adapter.",
      "ERC-20 payments go through Permit2 with an exact amount that expires after 30 minutes.",
    ],
    errors: { V4TooLittleReceived: "Price moved past your slippage limit.", MaximumAmountExceeded: "Price moved; the position needs more than the amounts set aside.", AllowanceExpired: "The Permit2 allowance expired. Quote again." },
  },
  describe: (e, m) =>
    e.action === "addLiquidity"
      ? `Add liquidity to Uniswap V4 pool ${m.id.slice(0, 10)}… (fee ${FEE_LABEL(Number(m.params.fee))})`
      : `Swap through Uniswap V4 pool ${m.id.slice(0, 10)}… (fee ${FEE_LABEL(Number(m.params.fee))})`,
};
