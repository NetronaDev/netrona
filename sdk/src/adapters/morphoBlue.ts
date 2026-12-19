import { encodeAbiParameters, encodeFunctionData, zeroAddress, type Address, type Hex, type PublicClient } from "viem";
import { ADDR, CHAIN_ID } from "../chain";
import { erc20Abi, morphoAbi, morphoOracleAbi } from "../abis";
import type { AdapterSpec, QuoteContext } from "./types";
import type { Edge, Market } from "../types";
import { tokenAmount } from "../tokens";

export const marketParamsOf = (m: Market) => ({
  loanToken: m.params.loanToken as Address,
  collateralToken: m.params.collateralToken as Address,
  oracle: m.params.oracle as Address,
  irm: m.params.irm as Address,
  lltv: BigInt(m.params.lltv as string),
});

export type MarketParams = ReturnType<typeof marketParamsOf>;
type MarketParamsLike = { loanToken: string; collateralToken: string; oracle: string; irm: string; lltv: bigint | string };
const mpOf = (p: MarketParamsLike): MarketParams => ({
  loanToken: p.loanToken as Address,
  collateralToken: p.collateralToken as Address,
  oracle: p.oracle as Address,
  irm: p.irm as Address,
  lltv: BigInt(p.lltv),
});
const amt = (token: string, a: bigint) => tokenAmount(token, a);
export type WalletTx = { label: string; to: Address; data: Hex; value: string };

/** Withdraws the whole supply of a Morpho Blue position to the wallet, by shares so nothing is left behind. */
export function morphoWithdrawSupplyTxs(params: MarketParamsLike, p: { supplyShares: bigint | string; assets: bigint | string }, user: Address): WalletTx[] {
  const mp = mpOf(params);
  return [
    {
      label: `Withdraw ${amt(mp.loanToken, BigInt(p.assets))} from Morpho Blue`,
      to: ADDR.MORPHO_BLUE,
      data: encodeFunctionData({ abi: morphoAbi, functionName: "withdraw", args: [mp, 0n, BigInt(p.supplyShares), user, user] }),
      value: "0",
    },
  ];
}

/**
 * Closes a Morpho Blue borrow position: repays the whole debt by shares (exact approval with a small interest
 * margin, set back to zero afterwards) and takes all collateral back to the wallet.
 */
export function morphoClosePositionTxs(
  params: MarketParamsLike,
  p: { borrowShares: bigint | string; debt: bigint | string; collateral: bigint | string },
  user: Address,
): WalletTx[] {
  const mp = mpOf(params);
  const shares = BigInt(p.borrowShares);
  const debt = BigInt(p.debt);
  const coll = BigInt(p.collateral);
  const out: WalletTx[] = [];
  if (shares > 0n) {
    const approve = debt + (debt * REPAY_MARGIN_BPS) / 10_000n + 1n;
    out.push(
      { label: `Approve exactly ${amt(mp.loanToken, approve)} for Morpho Blue`, to: mp.loanToken, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [ADDR.MORPHO_BLUE, approve] }), value: "0" },
      { label: `Repay the whole debt, about ${amt(mp.loanToken, debt)}`, to: ADDR.MORPHO_BLUE, data: encodeFunctionData({ abi: morphoAbi, functionName: "repay", args: [mp, 0n, shares, user, "0x"] }), value: "0" },
      { label: "Set the Morpho Blue allowance back to zero", to: mp.loanToken, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [ADDR.MORPHO_BLUE, 0n] }), value: "0" },
    );
  }
  if (coll > 0n) {
    out.push({
      label: `Withdraw ${amt(mp.collateralToken, coll)} of collateral`,
      to: ADDR.MORPHO_BLUE,
      data: encodeFunctionData({ abi: morphoAbi, functionName: "withdrawCollateral", args: [mp, coll, user, user] }),
      value: "0",
    });
  }
  return out;
}

const MP_TUPLE = {
  type: "tuple",
  components: [
    { name: "loanToken", type: "address" },
    { name: "collateralToken", type: "address" },
    { name: "oracle", type: "address" },
    { name: "irm", type: "address" },
    { name: "lltv", type: "uint256" },
  ],
} as const;

const VIRTUAL_SHARES = 1_000_000n;
const VIRTUAL_ASSETS = 1n;
const toAssetsUp = (shares: bigint, totalAssets: bigint, totalShares: bigint) =>
  (shares * (totalAssets + VIRTUAL_ASSETS) + (totalShares + VIRTUAL_SHARES) - 1n) / (totalShares + VIRTUAL_SHARES);
/** Repaying a whole debt by shares pulls the debt plus interest accrued until the block it lands in. */
export const REPAY_MARGIN_BPS = 10n;
export const DEFAULT_LTV_BPS = 5_000;
const min = (a: bigint, b: bigint) => (a < b ? a : b);

/** Market totals and, when a user is given, their position. Fresh from chain. */
async function readMarket(client: PublicClient, m: Market, user?: Address) {
  const id = m.id as `0x${string}`;
  const [mk, pos, price] = await Promise.all([
    client.readContract({ address: ADDR.MORPHO_BLUE, abi: morphoAbi, functionName: "market", args: [id] }),
    user
      ? client.readContract({ address: ADDR.MORPHO_BLUE, abi: morphoAbi, functionName: "position", args: [id, user] })
      : Promise.resolve([0n, 0n, 0n] as const),
    client.readContract({ address: m.params.oracle as Address, abi: morphoOracleAbi, functionName: "price" }).catch(() => undefined),
  ]);
  const [totalSupplyAssets, , totalBorrowAssets, totalBorrowShares] = mk;
  const borrowShares = BigInt(pos[1]);
  return {
    liquidity: totalSupplyAssets > totalBorrowAssets ? totalSupplyAssets - totalBorrowAssets : 0n,
    borrowShares,
    collateral: BigInt(pos[2]),
    debt: toAssetsUp(borrowShares, totalBorrowAssets, totalBorrowShares),
    price,
  };
}

/**
 * Borrow amount that brings the whole position (existing plus the new collateral) to `ltvBps` of the liquidation
 * LTV. Pure, exported for tests. price is Morpho's oracle price: loan units per collateral unit, scaled by 1e36.
 */
export function borrowFor(p: { collateralIn: bigint; collateral: bigint; debt: bigint; price: bigint; lltv: bigint; ltvBps: number }): bigint {
  const value = ((p.collateral + p.collateralIn) * p.price) / 10n ** 36n;
  const target = (((value * p.lltv) / 10n ** 18n) * BigInt(p.ltvBps)) / 10_000n;
  return target > p.debt ? target - p.debt : 0n;
}

/** Morpho Blue: lend, borrow against collateral, repay. Positions are the user's own, inside Morpho. */
export const morphoBlueAdapter: AdapterSpec = {
  id: "morpho-blue",
  version: "1.0.0",
  protocolId: "morpho-blue",
  name: "Morpho Blue",
  category: "lending",
  chainId: CHAIN_ID,
  contracts: { morpho: ADDR.MORPHO_BLUE },
  actions: ["supply", "borrow", "repay"],
  stepwiseOnly: ["borrow", "repay"],
  supportsMarket: (m) => m.kind === "morpho-market",
  edges(m) {
    const loan = m.params.loanToken as Address;
    const active = BigInt(m.state.totalSupplyAssets ?? "0") > 0n;
    const e: Edge = {
      id: `morpho-blue:${m.id}:supply`,
      adapterId: "morpho-blue",
      protocolId: "morpho-blue",
      action: "supply",
      marketId: m.id,
      tokenIn: loan,
      tokenOut: zeroAddress,
      label: `Lend in Morpho market ${m.name ?? m.id.slice(0, 10)}`,
      status: active ? "executable" : "theoretical",
      reason: active ? undefined : "Market has no supply yet",
    };
    const coll = m.params.collateralToken as Address;
    const liquid = BigInt(m.state.totalSupplyAssets ?? "0") > BigInt(m.state.totalBorrowAssets ?? "0");
    const name = m.name ?? m.id.slice(0, 10);
    const borrow: Edge = {
      id: `morpho-blue:${m.id}:borrow`,
      adapterId: "morpho-blue",
      protocolId: "morpho-blue",
      action: "borrow",
      marketId: m.id,
      tokenIn: coll,
      tokenOut: loan,
      label: `Borrow in Morpho market ${name}`,
      status: liquid && coll !== zeroAddress ? "executable" : "theoretical",
      reason: liquid ? undefined : "Nothing left to borrow in this market",
    };
    const repay: Edge = {
      id: `morpho-blue:${m.id}:repay`,
      adapterId: "morpho-blue",
      protocolId: "morpho-blue",
      action: "repay",
      marketId: m.id,
      tokenIn: loan,
      tokenOut: zeroAddress,
      label: `Repay in Morpho market ${name}`,
      status: "executable",
    };
    return [e, borrow, repay];
  },
  async quote(client, edge, m, amountIn, ctx?: QuoteContext) {
    if (edge.action === "borrow") {
      const r = await readMarket(client, m, ctx?.user);
      if (!r.price) throw new Error("The market's oracle did not return a price.");
      const ltvBps = ctx?.ltvBps ?? DEFAULT_LTV_BPS;
      const lltv = BigInt(m.params.lltv as string);
      const out = borrowFor({ collateralIn: amountIn, collateral: r.collateral, debt: r.debt, price: r.price, lltv, ltvBps });
      if (out === 0n) throw new Error("At this LTV there is nothing to borrow: the position already holds that much debt.");
      if (out > r.liquidity) throw new Error("The market does not have that much left to lend.");
      return { amountOut: out, note: `Position at ${(ltvBps / 100).toFixed(0)}% of the ${(Number(lltv) / 1e16).toFixed(1)}% liquidation LTV after this step` };
    }
    if (edge.action === "repay") {
      const r = await readMarket(client, m, ctx?.user);
      if (ctx?.user && r.borrowShares === 0n) throw new Error("This address has no debt in this market.");
      // Enough to clear the whole debt: repay by shares so no dust is left.
      const closes = ctx?.user !== undefined && amountIn >= r.debt;
      const spend = closes ? min(amountIn, r.debt + (r.debt * REPAY_MARGIN_BPS) / 10_000n) : amountIn;
      return {
        amountOut: closes ? r.debt : amountIn,
        note: closes ? "Closes the whole debt" : "Pays down part of the debt",
        extra: closes ? { repayShares: r.borrowShares.toString(), approve: spend.toString() } : undefined,
      };
    }
    return { amountOut: amountIn, note: "Supplied assets start earning the market's supply rate" };
  },
  encodeRouterData(e, m) {
    if (e.action !== "supply") throw new Error("Morpho borrow and repay run step by step from your wallet.");
    return encodeAbiParameters([MP_TUPLE], [marketParamsOf(m)]);
  },
  buildDirect(edge, m, p) {
    const mp = marketParamsOf(m);
    if (edge.action === "borrow") {
      // Collateral first, then the loan, both straight from the user's wallet: Morpho needs no authorization.
      return {
        label: `Deposit ${amt(edge.tokenIn, p.amountIn)} as collateral in Morpho Blue`,
        to: ADDR.MORPHO_BLUE,
        data: encodeFunctionData({ abi: morphoAbi, functionName: "supplyCollateral", args: [mp, p.amountIn, p.user, "0x"] }),
        value: 0n,
        approval: { token: edge.tokenIn, spender: ADDR.MORPHO_BLUE, amount: p.amountIn },
        followUps: [
          {
            label: `Borrow from Morpho Blue market ${m.name ?? m.id.slice(0, 10)}`,
            to: ADDR.MORPHO_BLUE,
            data: encodeFunctionData({ abi: morphoAbi, functionName: "borrow", args: [mp, p.minOut, 0n, p.user, p.user] }),
            value: 0n,
          },
        ],
      };
    }
    if (edge.action === "repay") {
      const shares = p.extra?.repayShares ? BigInt(p.extra.repayShares) : 0n;
      if (shares > 0n) {
        const approve = BigInt(p.extra!.approve!);
        return {
          to: ADDR.MORPHO_BLUE,
          data: encodeFunctionData({ abi: morphoAbi, functionName: "repay", args: [mp, 0n, shares, p.user, "0x"] }),
          value: 0n,
          approval: { token: edge.tokenIn, spender: ADDR.MORPHO_BLUE, amount: approve },
          // Interest accrues until the block the repay lands in, so the approval has a small margin. Clear what is left.
          followUps: [
            {
              label: "Set the Morpho allowance back to zero",
              to: edge.tokenIn,
              data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [ADDR.MORPHO_BLUE, 0n] }),
              value: 0n,
            },
          ],
        };
      }
      return {
        to: ADDR.MORPHO_BLUE,
        data: encodeFunctionData({ abi: morphoAbi, functionName: "repay", args: [mp, p.amountIn, 0n, p.user, "0x"] }),
        value: 0n,
        approval: { token: edge.tokenIn, spender: ADDR.MORPHO_BLUE, amount: p.amountIn },
      };
    }
    return {
      to: ADDR.MORPHO_BLUE,
      data: encodeFunctionData({ abi: morphoAbi, functionName: "supply", args: [mp, p.amountIn, 0n, p.user, "0x"] }),
      value: 0n,
      approval: { token: edge.tokenIn, spender: ADDR.MORPHO_BLUE, amount: p.amountIn },
    };
  },
  constraints: {
    approvals: "exact",
    simulation: "required",
    maxHops: 1,
    notes: [
      "Supply, collateral and debt are credited to your address in Morpho.",
      "Borrow and repay run step by step from your wallet; Netrona never borrows on your behalf.",
      "A position above the market's liquidation LTV can be liquidated by anyone, under Morpho's rules.",
    ],
    errors: {},
  },
  describe: (e, m) =>
    `${e.action === "borrow" ? "Borrow against collateral in" : e.action === "repay" ? "Repay debt in" : "Lend in"} Morpho Blue market ${m.name ?? m.id.slice(0, 10)}`,
};
