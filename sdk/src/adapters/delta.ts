import { encodeAbiParameters, encodeFunctionData, formatUnits, zeroAddress, type Address, type Hex, type PublicClient } from "viem";
import { ADDR, CHAIN_ID } from "../chain";
import { deltaFarmAbi, deltaVaultAbi, erc20Abi, quoterV2Abi, swapRouter02Abi, uniV3PoolAbi } from "../abis";
import { coreToken, tokenSymbol } from "../tokens";
import type { AdapterSpec, DirectTx } from "./types";
import type { Edge, Market, Quote } from "../types";

/**
 * Delta (deltaliquidity.app) stake vaults. Each vault holds one full-range Uniswap V3 position on one pool and issues
 * "DELTA-LP" shares; the pool fees reach shareholders only as WETH rewards in the vault's farm, so a deposit always
 * stakes the new shares for the user. Facts and admin powers: docs/DECISIONS.md, Made, "Delta stakes".
 *
 * Deposit takes one of the two tokens: part of it is swapped into the other token through the vault's own pool, then
 * both go in at the pool's ratio. The vault keeps whatever does not fit that ratio, so amounts are always sized here
 * (step by step) or on chain (DeltaVaultAdapter, atomic). Withdraw pays both tokens; the other one is swapped back.
 */
const Q96 = 2n ** 96n;
const WAD = 10n ** 18n;
/** shares the vault burns on its first deposit */
const MINIMUM_SHARES = 1000n;

const FEE_LABEL = (fee: number) => `${(fee / 10_000).toFixed(fee % 100 === 0 ? 2 : 3)}%`;
const bps = (x: bigint, b: number) => (x * BigInt(b)) / 10_000n;
/** amount in plain units for a label, six decimals at most (vault shares have 18) */
const amt = (token: Address, x: bigint) => {
  const [i, d = ""] = formatUnits(x, coreToken(token)?.decimals ?? 18).split(".");
  const cut = d.slice(0, 6).replace(/0+$/, "");
  return cut ? `${i}.${cut}` : i!;
};
const big = (s: string | number | boolean | undefined) => {
  try {
    return BigInt(String(s ?? "0"));
  } catch {
    return 0n;
  }
};

/** Token amounts of `liquidity` in a full-range position at `sqrtPriceX96`. */
export function deltaFullRangeAmounts(liquidity: bigint, sqrtPriceX96: bigint): { amount0: bigint; amount1: bigint } {
  if (sqrtPriceX96 === 0n) return { amount0: 0n, amount1: 0n };
  return { amount0: (liquidity * Q96) / sqrtPriceX96, amount1: (liquidity * sqrtPriceX96) / Q96 };
}

/** The most of (bal0, bal1) that fits the pool ratio amount1 = amount0 * P; same rounding as DeltaVaultAdapter. */
export function deltaRatioAmounts(bal0: bigint, bal1: bigint, sqrtPriceX96: bigint): { amount0: bigint; amount1: bigint } {
  const need1 = (((bal0 * sqrtPriceX96) / Q96) * sqrtPriceX96) / Q96;
  if (need1 <= bal1) return { amount0: bal0, amount1: need1 };
  let a0 = (((bal1 * Q96) / sqrtPriceX96) * Q96) / sqrtPriceX96;
  if (a0 > bal0) a0 = bal0;
  return { amount0: a0, amount1: bal1 };
}

/** Liquidity a full-range position gets from (amount0, amount1) at `sqrtPriceX96` (the smaller side decides). */
export function deltaLiquidityFor(amount0: bigint, amount1: bigint, sqrtPriceX96: bigint): bigint {
  if (sqrtPriceX96 === 0n) return 0n;
  const l0 = (amount0 * sqrtPriceX96) / Q96;
  const l1 = (amount1 * Q96) / sqrtPriceX96;
  return l0 < l1 ? l0 : l1;
}

/**
 * How much of `amountIn` to swap so that what is left and what the swap returns match the pool's ratio afterwards.
 * Constant-product estimate on the pool's active liquidity (`reserveIn` = its virtual reserve of the input token),
 * with the pool fee in millionths. Whatever the estimate misses is returned to the user, never kept by the vault.
 */
export function deltaSwapAmount(amountIn: bigint, reserveIn: bigint, feePpm: number): bigint {
  if (amountIn <= 0n) return 0n;
  const f = feePpm / 1e6;
  const x = Number(amountIn);
  const r = Number(reserveIn);
  if (!(r > 0)) return amountIn / 2n;
  const s = (Math.sqrt(r * (r * (2 - f) ** 2 + 4 * x * (1 - f))) - r * (2 - f)) / (2 * (1 - f));
  if (!Number.isFinite(s) || s <= 0) return 0n;
  const out = BigInt(Math.floor(s));
  return out > amountIn ? amountIn : out;
}

/** Shares the vault mints for `liquidity` (shares follow liquidity; the first deposit burns 1000). */
export function deltaSharesFor(liquidity: bigint, totalSupply: bigint, totalLiquidity: bigint): bigint {
  if (totalSupply === 0n || totalLiquidity === 0n) return liquidity > MINIMUM_SHARES ? liquidity - MINIMUM_SHARES : 0n;
  return (liquidity * totalSupply) / totalLiquidity;
}

/** Display name of a Delta vault market, e.g. "Delta WETH / NVDA 0.30%". */
export const deltaVaultName = (m: Pick<Market, "tokens" | "params">) =>
  `Delta ${tokenSymbol(m.tokens[0]!)} / ${tokenSymbol(m.tokens[1]!)} ${FEE_LABEL(Number(m.params.fee))}`;

type VaultState = { sqrtPriceX96: bigint; poolLiquidity: bigint; totalSupply: bigint; totalLiquidity: bigint };

async function readVault(client: PublicClient, m: Market): Promise<VaultState> {
  const pool = m.params.pool as Address;
  const [slot0, poolLiquidity, totalSupply, totalLiquidity] = await Promise.all([
    client.readContract({ address: pool, abi: uniV3PoolAbi, functionName: "slot0" }),
    client.readContract({ address: pool, abi: uniV3PoolAbi, functionName: "liquidity" }),
    client.readContract({ address: m.address!, abi: deltaVaultAbi, functionName: "totalSupply" }),
    client.readContract({ address: m.address!, abi: deltaVaultAbi, functionName: "totalLiquidity" }),
  ]);
  return { sqrtPriceX96: slot0[0], poolLiquidity, totalSupply, totalLiquidity };
}

const swapQuote = async (client: PublicClient, tokenIn: Address, tokenOut: Address, amountIn: bigint, fee: number) => {
  if (amountIn === 0n) return { amountOut: 0n, sqrtPriceAfter: 0n };
  const r = (await client.simulateContract({ address: ADDR.UNI_V3_QUOTER_V2, abi: quoterV2Abi, functionName: "quoteExactInputSingle", args: [{ tokenIn, tokenOut, amountIn, fee, sqrtPriceLimitX96: 0n }] })).result;
  return { amountOut: r[0], sqrtPriceAfter: r[1] };
};

/** Default swap share when no quote is at hand (automation): about 1 / (2 - fee). */
const defaultSwapWad = (feePpm: number) => (WAD * 1_000_000n) / (2_000_000n - BigInt(feePpm));

const otherOf = (m: Market, token: Address) => (m.tokens[0]!.toLowerCase() === token.toLowerCase() ? m.tokens[1]! : m.tokens[0]!) as Address;

export const deltaAdapter: AdapterSpec = {
  id: "delta",
  version: "1.0.0",
  protocolId: "delta",
  name: "Delta",
  category: "vault",
  chainId: CHAIN_ID,
  contracts: { vaultFactory: ADDR.DELTA_VAULT_FACTORY, swapRouter: ADDR.UNI_V3_SWAP_ROUTER02, quoter: ADDR.UNI_V3_QUOTER_V2 },
  actions: ["deposit", "withdraw"],
  supportsMarket: (m) => m.kind === "delta-vault",
  edges(m) {
    const vault = m.address!;
    const name = deltaVaultName(m);
    const funded = big(m.state.totalLiquidity) > 0n;
    const paused = m.state.farmPaused === "true";
    const base = { adapterId: "delta", protocolId: "delta", marketId: m.id } as const;
    const depStatus = funded && !paused ? "executable" : "theoretical";
    const depReason = paused ? "Delta paused new stakes in this vault's farm" : funded ? undefined : "Vault holds no liquidity yet";
    const out: Edge[] = [];
    for (const t of m.tokens as Address[]) {
      out.push({ ...base, id: `delta:${vault}:deposit:${t}`, action: "deposit", tokenIn: t, tokenOut: zeroAddress, label: `Stake in ${name}`, status: depStatus, reason: depReason });
    }
    for (const t of m.tokens as Address[]) {
      out.push({ ...base, id: `delta:${vault}:withdraw:${t}`, action: "withdraw", tokenIn: vault, tokenOut: t, label: `Withdraw from ${name} to ${tokenSymbol(t)}`, status: funded ? "executable" : "theoretical", reason: funded ? undefined : "Vault holds no liquidity yet" });
    }
    return out;
  },
  async quote(client, edge, m, amountIn, ctx): Promise<Quote> {
    const fee = Number(m.params.fee);
    const [t0] = m.tokens as [Address, Address];
    const s = await readVault(client, m);
    if (s.sqrtPriceX96 === 0n) throw new Error("The vault's pool has no price yet");
    if (edge.action === "deposit") {
      const inIs0 = edge.tokenIn.toLowerCase() === t0.toLowerCase();
      const other = otherOf(m, edge.tokenIn);
      const reserveIn = inIs0 ? (s.poolLiquidity * Q96) / s.sqrtPriceX96 : (s.poolLiquidity * s.sqrtPriceX96) / Q96;
      const swapIn = deltaSwapAmount(amountIn, reserveIn, fee);
      const sw = await swapQuote(client, edge.tokenIn, other, swapIn, fee);
      const sqrtAfter = sw.sqrtPriceAfter || s.sqrtPriceX96;
      const keep = amountIn - swapIn;
      const { amount0, amount1 } = inIs0 ? deltaRatioAmounts(keep, sw.amountOut, sqrtAfter) : deltaRatioAmounts(sw.amountOut, keep, sqrtAfter);
      const shares = deltaSharesFor(deltaLiquidityFor(amount0, amount1, sqrtAfter), s.totalSupply, s.totalLiquidity);
      const swapWad = amountIn > 0n ? (swapIn * WAD) / amountIn : 0n;
      return {
        amountOut: shares,
        protocolFee: swapIn > 0n ? { amount: (swapIn * BigInt(fee)) / 1_000_000n, token: edge.tokenIn, label: `Uniswap V3 pool fee ${FEE_LABEL(fee)} on the balancing swap` } : undefined,
        note: `Swaps ${((Number(swapWad) / 1e18) * 100).toFixed(1)}% into ${tokenSymbol(other)}, then stakes the vault shares in Delta's farm for you (rewards in WETH)`,
        extra: { swapWad: String(swapWad), swapIn: String(swapIn), swapOut: String(sw.amountOut), sqrtAfter: String(sqrtAfter), shares: String(shares), slippageBps: String(ctx?.slippageBps ?? 50) },
      };
    }
    // withdraw: shares -> both tokens -> tokenOut
    const liq = s.totalSupply > 0n ? (amountIn * s.totalLiquidity) / s.totalSupply : 0n;
    const { amount0, amount1 } = deltaFullRangeAmounts(liq, s.sqrtPriceX96);
    const outIs0 = edge.tokenOut.toLowerCase() === t0.toLowerCase();
    const own = outIs0 ? amount0 : amount1;
    const otherAmt = outIs0 ? amount1 : amount0;
    const sw = await swapQuote(client, otherOf(m, edge.tokenOut), edge.tokenOut, otherAmt, fee);
    return {
      amountOut: own + sw.amountOut,
      protocolFee: otherAmt > 0n ? { amount: (otherAmt * BigInt(fee)) / 1_000_000n, token: otherOf(m, edge.tokenOut), label: `Uniswap V3 pool fee ${FEE_LABEL(fee)} on swapping the other token back` } : undefined,
      note: `Withdraws both tokens, then swaps the ${tokenSymbol(otherOf(m, edge.tokenOut))} into ${tokenSymbol(edge.tokenOut)}`,
      extra: { amount0: String(amount0), amount1: String(amount1), swapIn: String(otherAmt), swapOut: String(sw.amountOut), slippageBps: String(ctx?.slippageBps ?? 50) },
    };
  },
  encodeRouterData(edge, m, leg) {
    const params = [{ type: "address" }, { type: "uint256" }, { type: "uint256" }] as const;
    if (edge.action === "withdraw") return encodeAbiParameters(params, [m.address!, 0n, 0n]);
    const swapWad = leg?.extra?.swapWad !== undefined ? BigInt(leg.extra.swapWad) : defaultSwapWad(Number(m.params.fee));
    const minShares = leg ? bps(leg.expectedOut, 10_000 - leg.slippageBps) : 1n;
    return encodeAbiParameters(params, [m.address!, swapWad, minShares > 0n ? minShares : 1n]);
  },
  buildDirect(edge, m, p): DirectTx {
    const fee = Number(m.params.fee);
    const vault = m.address!;
    const [t0, t1] = m.tokens as [Address, Address];
    const slip = Number(p.extra?.slippageBps ?? 50);
    const x = (k: string) => big(p.extra?.[k]);
    const approve = (token: Address, spender: Address, amount: bigint, label: string) => ({ to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender, amount] }), value: 0n, label });
    const swap = (tokenIn: Address, tokenOut: Address, amountIn: bigint, minOut: bigint): Hex =>
      encodeFunctionData({ abi: swapRouter02Abi, functionName: "exactInputSingle", args: [{ tokenIn, tokenOut, fee, recipient: p.user, amountIn, amountOutMinimum: minOut, sqrtPriceLimitX96: 0n }] });
    const name = deltaVaultName(m);

    if (edge.action === "deposit") {
      const other = otherOf(m, edge.tokenIn);
      const inIs0 = edge.tokenIn.toLowerCase() === t0.toLowerCase();
      const swapIn = x("swapIn");
      const minSwapOut = bps(x("swapOut"), 10_000 - slip);
      const sqrtAfter = x("sqrtAfter");
      // deposit only what the swap guarantees, at the price the swap leaves; anything above stays in the wallet
      const keep = p.amountIn - swapIn;
      const { amount0, amount1 } = inIs0 ? deltaRatioAmounts(keep, minSwapOut, sqrtAfter) : deltaRatioAmounts(minSwapOut, keep, sqrtAfter);
      const minShares = bps((x("shares") * minSwapOut) / (x("swapOut") || 1n), 10_000 - slip);
      return {
        to: ADDR.UNI_V3_SWAP_ROUTER02,
        data: swap(edge.tokenIn, other, swapIn, minSwapOut),
        value: 0n,
        label: `Swap ${tokenSymbol(edge.tokenIn)} for ${tokenSymbol(other)} in the pool of ${name}`,
        approval: { token: edge.tokenIn, spender: ADDR.UNI_V3_SWAP_ROUTER02, amount: swapIn },
        followUps: [
          approve(t0, vault, amount0, `Approve exactly ${amt(t0, amount0)} ${tokenSymbol(t0)} for ${name}`),
          approve(t1, vault, amount1, `Approve exactly ${amt(t1, amount1)} ${tokenSymbol(t1)} for ${name}`),
          {
            to: vault,
            data: encodeFunctionData({ abi: deltaVaultAbi, functionName: "deposit", args: [amount0, amount1, bps(amount0, 10_000 - slip), bps(amount1, 10_000 - slip), p.user] }),
            value: 0n,
            label: `Deposit into ${name}`,
          },
          approve(vault, m.params.farm as Address, minShares, `Approve exactly ${amt(vault, minShares)} ${name} shares for its farm`),
          { to: m.params.farm as Address, data: encodeFunctionData({ abi: deltaFarmAbi, functionName: "stake", args: [minShares] }), value: 0n, label: `Stake the shares in the farm of ${name}` },
        ],
      };
    }
    const outIs0 = edge.tokenOut.toLowerCase() === t0.toLowerCase();
    const min0 = bps(x("amount0"), 10_000 - slip);
    const min1 = bps(x("amount1"), 10_000 - slip);
    const other = otherOf(m, edge.tokenOut);
    const otherMin = outIs0 ? min1 : min0;
    return {
      to: vault,
      data: encodeFunctionData({ abi: deltaVaultAbi, functionName: "withdraw", args: [p.amountIn, min0, min1, p.user] }),
      value: 0n,
      label: `Withdraw from ${name}`,
      followUps:
        otherMin > 0n
          ? [
              approve(other, ADDR.UNI_V3_SWAP_ROUTER02, otherMin, `Approve exactly ${tokenSymbol(other)} for the Uniswap V3 router`),
              { to: ADDR.UNI_V3_SWAP_ROUTER02, data: swap(other, edge.tokenOut, otherMin, bps((x("swapOut") * otherMin) / (x("swapIn") || 1n), 10_000 - slip)), value: 0n, label: `Swap the ${tokenSymbol(other)} for ${tokenSymbol(edge.tokenOut)}` },
            ]
          : [],
    };
  },
  constraints: {
    approvals: "exact",
    simulation: "required",
    maxHops: 1,
    notes: [
      "Delta's contracts have no published source; Netrona read them from bytecode and checks every plan by simulation.",
      "A deposit stakes the shares in the vault's farm for you; unstaked shares earn nothing. Unstake on the farm before a withdraw.",
      "The vault keeps any amount that does not fit the pool ratio, so Netrona sizes both sides itself.",
    ],
    errors: { "Price slippage check": "The pool price moved beyond the allowed slippage. Try again." },
  },
  describe: (e, m) => (e.action === "deposit" ? `Deposit ${tokenSymbol(e.tokenIn)} into ${deltaVaultName(m)} and stake the shares` : `Withdraw from ${deltaVaultName(m)} to ${tokenSymbol(e.tokenOut)}`),
};
