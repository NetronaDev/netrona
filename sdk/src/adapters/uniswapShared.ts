import { encodeAbiParameters, encodeFunctionData, encodePacked, zeroAddress, type Address, type Hex } from "viem";
import { ADDR } from "../chain";
import { universalRouterAbi, v4PositionManagerAbi } from "../abis";
import type { Market } from "../types";

/**
 * Encoders for Uniswap's official periphery on Robinhood Chain: Universal Router 2.1.2 (V4 swaps) and the V4
 * PositionManager (liquidity). Constants follow Uniswap's Commands.sol, Actions.sol and ActionConstants.sol.
 */

export const UR = { PERMIT2_TRANSFER_FROM: 0x02, WRAP_ETH: 0x0b, UNWRAP_WETH: 0x0c, V4_SWAP: 0x10 } as const;
export const V4 = {
  DECREASE_LIQUIDITY: 0x01,
  MINT_POSITION: 0x02,
  BURN_POSITION: 0x03,
  SWAP_EXACT_IN_SINGLE: 0x06,
  SETTLE_ALL: 0x0c,
  SETTLE_PAIR: 0x0d,
  TAKE: 0x0e,
  TAKE_ALL: 0x0f,
  TAKE_PAIR: 0x11,
  SWEEP: 0x14,
} as const;
/** Universal Router placeholders: the router itself, and "the router's whole balance" */
export const ADDRESS_THIS = "0x0000000000000000000000000000000000000002" as Address;
export const CONTRACT_BALANCE = 1n << 255n;
/** V4 router: amount 0 means "the whole open delta" */
export const OPEN_DELTA = 0n;
/** Permit2 allowances Netrona asks for end after this many seconds */
export const PERMIT2_TTL = 30 * 60;

export type PoolKey = { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address };
const KEY = {
  type: "tuple",
  components: [
    { name: "currency0", type: "address" },
    { name: "currency1", type: "address" },
    { name: "fee", type: "uint24" },
    { name: "tickSpacing", type: "int24" },
    { name: "hooks", type: "address" },
  ],
} as const;

export const poolKeyOf = (m: Market): PoolKey => ({
  currency0: m.tokens[0] as Address,
  currency1: m.tokens[1] as Address,
  fee: Number(m.params.fee),
  tickSpacing: Number(m.params.tickSpacing),
  hooks: (m.params.hooks as Address) ?? zeroAddress,
});
export const encodePoolKey = (k: PoolKey) => encodeAbiParameters([KEY], [k]);

/** A V4 pool's currency 0 can be native ETH (the zero address). In the graph it is WETH, the token users hold. */
export const isNativeCurrency = (c: Address) => c.toLowerCase() === zeroAddress;
export const graphToken = (c: Address): Address => (isNativeCurrency(c) ? ADDR.WETH : c);
/** The pool currency behind a graph token of this pool */
export function currencyOf(m: Market, token: Address): Address {
  const t = token.toLowerCase();
  for (const c of m.tokens as Address[]) if (graphToken(c).toLowerCase() === t) return c;
  throw new Error("Token is not in this pool");
}

const actions = (ids: number[]) => encodePacked(ids.map(() => "uint8"), ids) as Hex;

/**
 * Exact-input swap through one V4 pool via the Universal Router. ERC-20 input is paid through Permit2 from the user;
 * native input is the call's ETH, or the user's WETH unwrapped inside the router. Native output is wrapped back to
 * WETH for the user, so the graph's token is what arrives. The minimum is enforced by the V4 swap itself.
 */
export function encodeV4SwapDirect(p: {
  key: PoolKey;
  tokenIn: Address;
  amountIn: bigint;
  minOut: bigint;
  user: Address;
  deadline: bigint;
  /** the user sends ETH with the call */
  nativeIn: boolean;
}): { data: Hex; value: bigint; permit2Token?: Address } {
  const m = { tokens: [p.key.currency0, p.key.currency1] } as Market;
  const inCur = currencyOf(m, p.tokenIn);
  const outCur = inCur.toLowerCase() === p.key.currency0.toLowerCase() ? p.key.currency1 : p.key.currency0;
  const zeroForOne = inCur.toLowerCase() === p.key.currency0.toLowerCase();
  const commands: number[] = [];
  const inputs: Hex[] = [];
  let value = 0n;
  let permit2Token: Address | undefined;

  if (isNativeCurrency(inCur)) {
    if (p.nativeIn) value = p.amountIn;
    else {
      permit2Token = ADDR.WETH;
      commands.push(UR.PERMIT2_TRANSFER_FROM, UR.UNWRAP_WETH);
      inputs.push(
        encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint160" }], [ADDR.WETH, ADDRESS_THIS, p.amountIn]),
        encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [ADDRESS_THIS, p.amountIn]),
      );
    }
  } else permit2Token = inCur;

  const swap = encodeAbiParameters(
    [
      {
        type: "tuple",
        components: [
          { ...KEY, name: "poolKey" },
          { name: "zeroForOne", type: "bool" },
          { name: "amountIn", type: "uint128" },
          { name: "amountOutMinimum", type: "uint128" },
          { name: "minHopPriceX36", type: "uint256" },
          { name: "hookData", type: "bytes" },
        ],
      },
    ],
    [{ poolKey: p.key, zeroForOne, amountIn: p.amountIn, amountOutMinimum: p.minOut, minHopPriceX36: 0n, hookData: "0x" }],
  );
  const settle = encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [inCur, p.amountIn]);
  const outNative = isNativeCurrency(outCur);
  const take = outNative
    ? encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint256" }], [outCur, ADDRESS_THIS, OPEN_DELTA])
    : encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [outCur, p.minOut]);
  commands.push(UR.V4_SWAP);
  inputs.push(encodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], [actions([V4.SWAP_EXACT_IN_SINGLE, V4.SETTLE_ALL, outNative ? V4.TAKE : V4.TAKE_ALL]), [swap, settle, take]]));
  if (outNative) {
    commands.push(UR.WRAP_ETH);
    inputs.push(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [p.user, CONTRACT_BALANCE]));
  }
  const data = encodeFunctionData({ abi: universalRouterAbi, functionName: "execute", args: [encodePacked(commands.map(() => "uint8"), commands), inputs, p.deadline] });
  return { data, value, permit2Token };
}

/** V4 PositionManager: mint a position paid in full by the user (Permit2 for ERC-20, ETH for native), leftover ETH swept back. */
export function encodeV4Mint(p: { key: PoolKey; tickLower: number; tickUpper: number; liquidity: bigint; amount0Max: bigint; amount1Max: bigint; owner: Address; deadline: bigint }): { data: Hex; value: bigint } {
  const native = isNativeCurrency(p.key.currency0);
  const mint = encodeAbiParameters(
    [KEY, { type: "int24" }, { type: "int24" }, { type: "uint256" }, { type: "uint128" }, { type: "uint128" }, { type: "address" }, { type: "bytes" }],
    [p.key, p.tickLower, p.tickUpper, p.liquidity, p.amount0Max, p.amount1Max, p.owner, "0x"],
  );
  const settle = encodeAbiParameters([{ type: "address" }, { type: "address" }], [p.key.currency0, p.key.currency1]);
  const ids: number[] = [V4.MINT_POSITION, V4.SETTLE_PAIR];
  const params: Hex[] = [mint, settle];
  if (native) {
    ids.push(V4.SWEEP);
    params.push(encodeAbiParameters([{ type: "address" }, { type: "address" }], [zeroAddress, p.owner]));
  }
  const unlock = encodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], [actions(ids), params]);
  return { data: encodeFunctionData({ abi: v4PositionManagerAbi, functionName: "modifyLiquidities", args: [unlock, p.deadline] }), value: native ? p.amount0Max : 0n };
}

/** V4 PositionManager: take liquidity out (0 = fees only), or burn the whole position; both currencies paid to `to`. */
export function encodeV4Decrease(p: { key: PoolKey; tokenId: bigint; liquidity: bigint; burn: boolean; amount0Min: bigint; amount1Min: bigint; to: Address; deadline: bigint }): Hex {
  const first = p.burn
    ? encodeAbiParameters([{ type: "uint256" }, { type: "uint128" }, { type: "uint128" }, { type: "bytes" }], [p.tokenId, p.amount0Min, p.amount1Min, "0x"])
    : encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }, { type: "uint128" }, { type: "uint128" }, { type: "bytes" }], [p.tokenId, p.liquidity, p.amount0Min, p.amount1Min, "0x"]);
  const take = encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "address" }], [p.key.currency0, p.key.currency1, p.to]);
  const unlock = encodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], [actions([p.burn ? V4.BURN_POSITION : V4.DECREASE_LIQUIDITY, V4.TAKE_PAIR]), [first, take]]);
  return encodeFunctionData({ abi: v4PositionManagerAbi, functionName: "modifyLiquidities", args: [unlock, p.deadline] });
}
