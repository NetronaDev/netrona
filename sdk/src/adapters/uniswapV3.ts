import { encodeAbiParameters, encodeFunctionData, zeroAddress, type Address } from "viem";
import { ADDR, CHAIN_ID } from "../chain";
import { erc20Abi, quoterV2Abi, swapRouter02Abi, uniV3PoolAbi, v3PositionManagerAbi } from "../abis";
import type { AdapterSpec, DirectTx } from "./types";
import type { Edge, Market } from "../types";
import { tokenAmount, tokenSymbol } from "../tokens";
import { DEFAULT_RANGE, quoteZap, rangeLabel, zapFromExtra, zapToExtra } from "./liquidity";

const FEE_LABEL = (fee: number) => `${(fee / 10_000).toFixed(fee % 100 === 0 ? 2 : 3)}%`;

export const uniswapV3Adapter: AdapterSpec = {
  id: "uniswap-v3",
  version: "1.0.0",
  protocolId: "uniswap-v3",
  name: "Uniswap V3",
  category: "amm",
  chainId: CHAIN_ID,
  contracts: { factory: ADDR.UNI_V3_FACTORY, quoter: ADDR.UNI_V3_QUOTER_V2, swapRouter: ADDR.UNI_V3_SWAP_ROUTER02, positionManager: ADDR.UNI_V3_POSITION_MANAGER },
  actions: ["swap", "addLiquidity"],
  stepwiseOnly: ["addLiquidity"],
  nativeActions: ["swap"],
  supportsMarket: (m) => m.kind === "uniswap-v3-pool",
  edges(m) {
    const [a, b] = m.tokens as [Address, Address];
    const liquid = BigInt(m.state.liquidity ?? "0") > 0n;
    const mk = (tin: Address, tout: Address): Edge => ({
      id: `uniswap-v3:${m.id}:${tin}`,
      adapterId: "uniswap-v3",
      protocolId: "uniswap-v3",
      action: "swap",
      marketId: m.id,
      tokenIn: tin,
      tokenOut: tout,
      label: `Swap on Uniswap V3 (${FEE_LABEL(Number(m.params.fee))})`,
      status: liquid ? "executable" : "theoretical",
      reason: liquid ? undefined : "Pool has no active liquidity",
    });
    const lp = (tin: Address): Edge => ({
      id: `uniswap-v3:lp:${m.id}:${tin}`,
      adapterId: "uniswap-v3",
      protocolId: "uniswap-v3",
      action: "addLiquidity",
      marketId: m.id,
      tokenIn: tin,
      tokenOut: zeroAddress,
      label: `Add liquidity on Uniswap V3 (${FEE_LABEL(Number(m.params.fee))})`,
      status: liquid ? "executable" : "theoretical",
      reason: liquid ? undefined : "Pool has no active liquidity",
    });
    return [mk(a, b), mk(b, a), lp(a), lp(b)];
  },
  async quote(client, edge, m, amountIn, ctx) {
    const fee = Number(m.params.fee);
    const [token0, token1] = m.tokens as [Address, Address];
    const v3quote = async (tokenIn: Address, tokenOut: Address, amt: bigint) =>
      (await client.simulateContract({ address: ADDR.UNI_V3_QUOTER_V2, abi: quoterV2Abi, functionName: "quoteExactInputSingle", args: [{ tokenIn, tokenOut, amountIn: amt, fee, sqrtPriceLimitX96: 0n }] })).result;
    if (edge.action === "addLiquidity") {
      const [sqrtPriceX96, tick] = await client.readContract({ address: m.address!, abi: uniV3PoolAbi, functionName: "slot0" });
      const z = await quoteZap({
        sqrtPriceX96,
        tick,
        tickSpacing: Number(m.params.tickSpacing),
        inIsToken0: edge.tokenIn.toLowerCase() === token0.toLowerCase(),
        amountIn,
        range: ctx?.range ?? DEFAULT_RANGE,
        slippageBps: ctx?.slippageBps ?? 50,
        quoteSwap: async (a, zf1) => {
          const r = await v3quote(zf1 ? token0 : token1, zf1 ? token1 : token0, a);
          return { amountOut: r[0], sqrtPriceAfter: r[1] };
        },
      });
      return {
        amountOut: z.liquidity,
        protocolFee: z.swapIn > 0n ? { amount: (z.swapIn * BigInt(fee)) / 1_000_000n, token: edge.tokenIn, label: `Uniswap V3 pool fee ${FEE_LABEL(fee)} on the balancing swap` } : undefined,
        note: `${rangeLabel(ctx?.range)}, ticks ${z.tickLower} to ${z.tickUpper}`,
        extra: zapToExtra(z),
      };
    }
    const result = await v3quote(edge.tokenIn, edge.tokenOut, amountIn);
    return {
      amountOut: result[0],
      gasEstimate: result[3],
      protocolFee: { amount: (amountIn * BigInt(fee)) / 1_000_000n, token: edge.tokenIn, label: `Uniswap V3 pool fee ${FEE_LABEL(fee)}` },
    };
  },
  encodeRouterData: (_e, m) => encodeAbiParameters([{ type: "uint24" }], [Number(m.params.fee)]),
  buildDirect(edge, m, p): DirectTx {
    if (edge.action === "addLiquidity") return buildAddLiquidity(edge, m, p);
    const data = encodeFunctionData({
      abi: swapRouter02Abi,
      functionName: "exactInputSingle",
      args: [
        {
          tokenIn: edge.tokenIn,
          tokenOut: edge.tokenOut,
          fee: Number(m.params.fee),
          recipient: p.user,
          amountIn: p.amountIn,
          amountOutMinimum: p.minOut,
          sqrtPriceLimitX96: 0n,
        },
      ],
    });
    // SwapRouter02 wraps msg.value itself when tokenIn is WETH9.
    if (p.nativeIn && edge.tokenIn === ADDR.WETH) return { to: ADDR.UNI_V3_SWAP_ROUTER02, data, value: p.amountIn };
    return {
      to: ADDR.UNI_V3_SWAP_ROUTER02,
      data,
      value: 0n,
      approval: { token: edge.tokenIn, spender: ADDR.UNI_V3_SWAP_ROUTER02, amount: p.amountIn },
    };
  },
  constraints: {
    approvals: "exact",
    simulation: "required",
    maxHops: 1,
    notes: ["Official SwapRouter02 and QuoterV2 only.", "Pool must exist in the official factory."],
    errors: { STF: "Token transfer failed. Check the balance and approval.", "Too little received": "Price moved past your slippage limit." },
  },
  describe: (e, m) =>
    e.action === "addLiquidity"
      ? `Add liquidity to Uniswap V3 pool ${m.id.slice(0, 8)}… (fee ${FEE_LABEL(Number(m.params.fee))})`
      : `Swap through Uniswap V3 pool ${m.id.slice(0, 8)}… (fee ${FEE_LABEL(Number(m.params.fee))})`,
};

/** Balancing swap on the same pool (if the range needs both tokens), exact approvals, then the position mint to the user. */
function buildAddLiquidity(edge: Edge, m: Market, p: Parameters<AdapterSpec["buildDirect"]>[2]): DirectTx {
  const z = zapFromExtra(p.extra);
  const [token0, token1] = m.tokens as [Address, Address];
  const fee = Number(m.params.fee);
  const NPM = ADDR.UNI_V3_POSITION_MANAGER;
  const follow: NonNullable<DirectTx["followUps"]> = [];
  for (const [t, amt] of [[token0, z.amount0], [token1, z.amount1]] as const) {
    if (amt > 0n) follow.push({ label: `Approve exactly ${tokenAmount(t, amt)} for the Uniswap V3 position manager`, to: t, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [NPM, amt] }), value: 0n });
  }
  follow.push({
    label: `Add liquidity on Uniswap V3 (ticks ${z.tickLower} to ${z.tickUpper})`,
    to: NPM,
    data: encodeFunctionData({
      abi: v3PositionManagerAbi,
      functionName: "mint",
      args: [{ token0, token1, fee, tickLower: z.tickLower, tickUpper: z.tickUpper, amount0Desired: z.amount0, amount1Desired: z.amount1, amount0Min: z.amount0Min, amount1Min: z.amount1Min, recipient: p.user, deadline: p.deadline }],
    }),
    value: 0n,
  });
  // The pool takes what the range needs, often a little less than approved. Clear what is left.
  for (const [t, amt] of [[token0, z.amount0], [token1, z.amount1]] as const) {
    if (amt > 0n) follow.push({ label: `Set the ${tokenSymbol(t)} allowance of the position manager back to zero`, to: t, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [NPM, 0n] }), value: 0n });
  }
  if (z.swapIn === 0n) {
    const [first, ...rest] = follow;
    return { ...first!, followUps: rest };
  }
  const zf1 = edge.tokenIn.toLowerCase() === token0.toLowerCase();
  return {
    label: "Swap part of the input on the same pool to balance the range",
    to: ADDR.UNI_V3_SWAP_ROUTER02,
    data: encodeFunctionData({
      abi: swapRouter02Abi,
      functionName: "exactInputSingle",
      args: [{ tokenIn: edge.tokenIn, tokenOut: zf1 ? token1 : token0, fee, recipient: p.user, amountIn: z.swapIn, amountOutMinimum: z.swapMinOut, sqrtPriceLimitX96: 0n }],
    }),
    value: 0n,
    approval: { token: edge.tokenIn, spender: ADDR.UNI_V3_SWAP_ROUTER02, amount: z.swapIn },
    followUps: follow,
  };
}

export { zeroAddress };
