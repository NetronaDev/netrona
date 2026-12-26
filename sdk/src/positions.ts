import { zeroAddress, type Address, type PublicClient } from "viem";
import { ADDR, IS_TESTNET } from "./chain";
import { erc20Abi, erc4626Abi, morphoAbi } from "./abis";
import { CORE_TOKENS } from "./tokens";
import type { Registry } from "./types";
import { marketLabel } from "./graph";
import { marketParamsOf, type MarketParams } from "./adapters/morphoBlue";
import { readDeltaStakes, type DeltaStake } from "./adapters/deltaStakes";
import { quoteBlendSell } from "./adapters/blend";
import { readPriorsLend, type PriorsLend } from "./adapters/priorsPositions";

export type Position =
  | { kind: "wallet"; protocolId: "wallet"; token: Address; symbol: string; decimals: number; amount: bigint }
  | { kind: "vault"; protocolId: string; marketId: string; name: string; shares: bigint; shareDecimals: number; asset: Address; assets: bigint }
  | { kind: "lending-supply"; protocolId: "morpho-blue"; marketId: string; name: string; loanToken: Address; supplyShares: bigint; assets: bigint; params: MarketParams }
  | { kind: "lending-borrow"; protocolId: "morpho-blue"; marketId: string; name: string; loanToken: Address; borrowShares: bigint; debt: bigint; collateral: bigint; collateralToken: Address; params: MarketParams }
  | ({ kind: "delta-stake"; protocolId: "delta" } & DeltaStake)
  | ({ kind: "priors-lend"; protocolId: "priors" } & PriorsLend);

export type PositionReport = {
  user: Address;
  block: bigint;
  positions: Position[];
  /** what this report reads; anything else is not covered yet */
  coverage: string[];
  notCovered: string[];
  /** reads that failed even after a retry; when above zero the list may be incomplete */
  failedReads: number;
};

/**
 * Every supported position of an address, read straight from chain with Multicall3.
 * Each position stays attributed to the protocol that holds it.
 */
export async function readPositions(client: PublicClient, reg: Registry, user: Address): Promise<PositionReport> {
  const block = await client.getBlockNumber();
  const tokens = CORE_TOKENS.filter((t) => t.address !== zeroAddress);
  const vaults = reg.markets.filter((m) => m.kind === "erc4626-vault" || m.kind === "blend-basket");
  const baskets = vaults.filter((v) => v.kind === "blend-basket").length;
  const morpho = reg.markets.filter((m) => m.kind === "morpho-market");

  const deltaVaults = reg.markets.filter((m) => m.kind === "delta-vault").length;
  const hasPriors = reg.markets.some((m) => m.kind === "priors-pool");
  const [eth, delta, priors, ...rest] = await Promise.all([
    client.getBalance({ address: user, blockNumber: block }),
    readDeltaStakes(client, reg, user, block).catch(() => ({ stakes: [] as DeltaStake[], failedReads: deltaVaults })),
    readPriorsLend(client, reg, user, block).then(
      (p) => ({ p, failed: 0 }),
      () => ({ p: null as PriorsLend | null, failed: hasPriors ? 1 : 0 }),
    ),
    client.multicall({
      blockNumber: block,
      allowFailure: true,
      contracts: [
        ...tokens.map((t) => ({ address: t.address, abi: erc20Abi, functionName: "balanceOf" as const, args: [user] as const })),
        ...vaults.map((v) => ({ address: v.address!, abi: erc20Abi, functionName: "balanceOf" as const, args: [user] as const })),
        ...morpho.map((m) => ({ address: ADDR.MORPHO_BLUE, abi: morphoAbi, functionName: "position" as const, args: [m.id as `0x${string}`, user] as const })),
      ],
    }),
  ]);
  const r = rest[0] as Array<{ status: string; result?: unknown }>;
  // Retry failed reads once (rate limits, flaky RPC). Whatever still fails is reported, never shown as zero.
  const failedIdx = r.map((x, i) => (x.status === "success" ? -1 : i)).filter((i) => i >= 0);
  if (failedIdx.length) {
    const all = [
      ...tokens.map((t) => ({ address: t.address, abi: erc20Abi, functionName: "balanceOf" as const, args: [user] as const })),
      ...vaults.map((v) => ({ address: v.address!, abi: erc20Abi, functionName: "balanceOf" as const, args: [user] as const })),
      ...morpho.map((m) => ({ address: ADDR.MORPHO_BLUE, abi: morphoAbi, functionName: "position" as const, args: [m.id as `0x${string}`, user] as const })),
    ];
    const again = await client.multicall({ blockNumber: block, allowFailure: true, contracts: failedIdx.map((i) => all[i]!) as never });
    failedIdx.forEach((i, k) => {
      if ((again[k] as { status: string }).status === "success") r[i] = again[k] as { status: string; result?: unknown };
    });
  }
  let failedSales = 0;
  const failedReads = r.filter((x) => x.status !== "success").length + delta.failedReads + priors.failed;
  const positions: Position[] = [];
  if (eth > 0n) positions.push({ kind: "wallet", protocolId: "wallet", token: zeroAddress as Address, symbol: "ETH", decimals: 18, amount: eth });
  tokens.forEach((t, i) => {
    const v = r[i]?.status === "success" ? (r[i]!.result as bigint) : 0n;
    if (v > 0n) positions.push({ kind: "wallet", protocolId: "wallet", token: t.address, symbol: t.symbol, decimals: t.decimals, amount: v });
  });

  const off = tokens.length;
  const heldVaults = vaults.map((v, i) => ({ v, shares: r[off + i]?.status === "success" ? (r[off + i]!.result as bigint) : 0n })).filter((x) => x.shares > 0n);
  if (heldVaults.length) {
    const conv = await client.multicall({
      blockNumber: block,
      allowFailure: true,
      contracts: heldVaults.map((x) => ({ address: x.v.address!, abi: erc4626Abi, functionName: "convertToAssets" as const, args: [x.shares] as const })),
    });
    // a basket share is worth what selling it pays now; a failed quote counts as a failed read
    const sales = await Promise.all(heldVaults.map((x) => (x.v.kind === "blend-basket" ? quoteBlendSell(client, x.v, x.shares).catch(() => null) : null)));
    failedSales = heldVaults.filter((x, i) => x.v.kind === "blend-basket" && sales[i] === null).length;
    heldVaults.forEach((x, i) =>
      x.v.kind === "blend-basket" && sales[i] === null ? 0 : positions.push({
        kind: "vault",
        protocolId: x.v.protocolId,
        marketId: x.v.id,
        name: marketLabel(reg, x.v),
        shares: x.shares,
        shareDecimals: x.v.decimals ?? 18,
        asset: x.v.tokens[0]!,
        assets: x.v.kind === "blend-basket" ? sales[i]! : conv[i]?.status === "success" ? (conv[i]!.result as bigint) : 0n,
      }),
    );
  }

  const off2 = off + vaults.length;
  const held = morpho
    .map((m, i) => ({ m, p: r[off2 + i]?.status === "success" ? (r[off2 + i]!.result as readonly [bigint, bigint, bigint]) : undefined }))
    .filter((x) => x.p && (x.p[0] > 0n || x.p[1] > 0n || x.p[2] > 0n));
  if (held.length) {
    const mk = await client.multicall({
      blockNumber: block,
      allowFailure: true,
      contracts: held.map((x) => ({ address: ADDR.MORPHO_BLUE, abi: morphoAbi, functionName: "market" as const, args: [x.m.id as `0x${string}`] as const })),
    });
    held.forEach((x, i) => {
      const s = mk[i]?.status === "success" ? (mk[i]!.result as readonly bigint[]) : undefined;
      const [supplyShares, borrowShares, collateral] = x.p!;
      const loanToken = x.m.params.loanToken as Address;
      const mp = marketParamsOf(x.m);
      if (supplyShares > 0n) {
        const assets = s && s[1]! > 0n ? (supplyShares * s[0]!) / s[1]! : 0n;
        positions.push({ kind: "lending-supply", protocolId: "morpho-blue", marketId: x.m.id, name: marketLabel(reg, x.m), loanToken, supplyShares, assets, params: mp });
      }
      if (borrowShares > 0n || collateral > 0n) {
        const debt = s && s[3]! > 0n ? (borrowShares * s[2]! + s[3]! - 1n) / s[3]! : 0n; // round up
        positions.push({ kind: "lending-borrow", protocolId: "morpho-blue", marketId: x.m.id, name: marketLabel(reg, x.m), loanToken, borrowShares, debt, collateral, collateralToken: x.m.params.collateralToken as Address, params: mp });
      }
    });
  }

  for (const s of delta.stakes) positions.push({ kind: "delta-stake", protocolId: "delta", ...s });
  if (priors.p) positions.push({ kind: "priors-lend", protocolId: "priors", ...priors.p });

  return {
    user,
    block,
    positions,
    coverage: IS_TESTNET
      ? ["ETH and listed tokens", `${vaults.length} ERC-4626 vault${vaults.length === 1 ? "" : "s"}`]
      : ["ETH and listed tokens", `${vaults.length - baskets} Morpho vaults`, ...(baskets ? [`${baskets} Blend baskets`] : []), `${morpho.length} Morpho Blue markets (supply, debt, collateral)`, ...(deltaVaults ? [`${deltaVaults} Delta vaults (staked and unstaked shares, reward owed)`] : []), ...(hasPriors ? ["Priors credit pool (shares lent, early exit fee)"] : [])],
    notCovered: [],
    failedReads: failedReads + failedSales,
  };
}
