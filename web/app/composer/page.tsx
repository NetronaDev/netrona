import { Suspense } from "react";
import type { Metadata } from "next";
import { CORE_TOKENS, isWorkflowVault, marketLabel, minorVault, noLiquidity, tokenLabel, v4Blocker, type Market } from "@netrona/sdk";
import { Composer, type ComposerData } from "@/components/composer/composer";
import { deployment, getRegistry } from "@/lib/server/data";
import { flags } from "@/lib/config";
import { shareStoreEnabled } from "@/lib/server/share-store";

export const dynamic = "force-static";
export const revalidate = 60;
export const metadata: Metadata = {
  title: "Composer",
  description: "Compose swaps, ERC-4626 vault deposits and Morpho Blue supply into one plan, simulate it with eth_simulateV1, and execute it through NetronaRouter with a minimum output.",
};

const big = (s?: string) => {
  try {
    return BigInt(s ?? "0");
  } catch {
    return 0n;
  }
};

/** What the composer needs from the registry: listed tokens and the vaults and lending markets that hold liquidity. */
async function composerData(): Promise<ComposerData> {
  const registry = await getRegistry();
  const slim = (m: Market) => ({ id: m.id, protocolId: m.protocolId, kind: m.kind, address: m.address, tokens: m.tokens, shareToken: m.shareToken, name: m.name, symbol: m.symbol, decimals: m.decimals, params: m.params, state: {} });
  const vaults = registry.markets
    // only curated and partner vaults can be used in a workflow; the rest stay on Explorer as "discovered"
    .filter((m) => m.kind === "erc4626-vault" && !noLiquidity(m) && isWorkflowVault(m.address))
    .sort((a, b) => Number(!!minorVault(a, registry.block)) - Number(!!minorVault(b, registry.block)) || (big(b.state.totalAssets) > big(a.state.totalAssets) ? 1 : -1));
  // Delta stake vaults with liquidity: a deposit takes either token and ends staked for the user
  const deltaVaults = registry.markets
    .filter((m) => m.kind === "delta-vault" && !noLiquidity(m) && m.address)
    .sort((a, b) => (big(b.state.totalLiquidity) > big(a.state.totalLiquidity) ? 1 : -1));
  // Priors credit pool: a USDG deposit ends as pool shares lent in the user's name (withdrawn from Positions)
  const priorsPools = registry.markets.filter((m) => m.kind === "priors-pool" && !noLiquidity(m) && m.address);
  // Texel credits: the wallet pays USDG, Texel books the credits to it
  const texel = registry.markets.filter((m) => m.kind === "texel-credits" && !noLiquidity(m) && m.address);
  // Blend baskets: bought with USDG and sold back to it, both from the wallet
  const baskets = registry.markets.filter((m) => m.kind === "blend-basket" && m.address && !noLiquidity(m) && isWorkflowVault(m.address));
  const lending = registry.markets
    .filter((m) => m.kind === "morpho-market" && !noLiquidity(m))
    .sort((a, b) => (big(b.state.totalSupplyAssets) > big(a.state.totalSupplyAssets) ? 1 : -1));
  const pools = registry.markets
    .filter((m) => (m.kind === "uniswap-v3-pool" && !noLiquidity(m)) || (flags.uniswapV4 && m.kind === "uniswap-v4-pool" && !v4Blocker(m)))
    .sort((a, b) => a.protocolId.localeCompare(b.protocolId) || marketLabel(registry, a).localeCompare(marketLabel(registry, b)) || Number(a.params.fee) - Number(b.params.fee));
  return {
    block: registry.block,
    atomic: !!deployment(),
    automation: flags.automation,
    v4: flags.uniswapV4,
    registry: flags.marketplace && deployment()?.registry ? deployment()!.registry : undefined,
    canAutomate: flags.automation && !!deployment()?.automation,
    shortShare: shareStoreEnabled(),
    tokens: CORE_TOKENS.map((t) => ({ address: t.address, symbol: t.symbol, decimals: t.decimals, kind: t.kind })),
    vaults: [
      ...vaults.map((m) => ({ address: m.address!, label: marketLabel(registry, m), asset: m.tokens[0]!, assetSymbol: tokenLabel(registry, m.tokens[0]!), totalAssets: m.state.totalAssets ?? "0", decimals: m.decimals ?? 18, minor: !!minorVault(m, registry.block), ...(m.protocolId === "longbow" ? { longbow: true as const } : {}) })),
      ...baskets.map((m) => ({ address: m.address!, label: m.name ?? marketLabel(registry, m), asset: m.tokens[0]!, assetSymbol: tokenLabel(registry, m.tokens[0]!), totalAssets: "0", decimals: m.decimals ?? 18, blend: true as const })),
      ...deltaVaults.map((m) => ({
        address: m.address!,
        label: m.name ?? marketLabel(registry, m),
        asset: m.tokens[0]!,
        assetSymbol: m.tokens.map((t) => tokenLabel(registry, t)).join(" or "),
        totalAssets: "0",
        decimals: m.decimals ?? 18,
        // under 0.001 in Uniswap liquidity units (about the geometric mean of what the vault holds): nearly empty
        minor: big(m.state.totalLiquidity) < 10n ** 15n,
        delta: { tokens: [m.tokens[0]!, m.tokens[1]!] as [string, string] },
      })),
      ...priorsPools.map((m) => ({
        address: m.address!,
        label: m.name ?? marketLabel(registry, m),
        asset: m.tokens[0]!,
        assetSymbol: tokenLabel(registry, m.tokens[0]!),
        totalAssets: m.state.totalAssets ?? "0",
        decimals: 6,
        priors: true as const,
      })),
      ...texel.map((m) => ({
        address: m.address!,
        label: m.name ?? marketLabel(registry, m),
        asset: m.tokens[0]!,
        assetSymbol: tokenLabel(registry, m.tokens[0]!),
        totalAssets: m.state.usdgHeld ?? "0",
        decimals: 6,
        texel: true as const,
      })),
    ],
    lending: lending.map((m) => ({
      id: m.id,
      label: marketLabel(registry, m),
      loanToken: m.tokens[0]!,
      loanSymbol: tokenLabel(registry, m.tokens[0]!),
      supplied: m.state.totalSupplyAssets ?? "0",
      collateralToken: (m.params.collateralToken as string) ?? "",
      collateralSymbol: m.params.collateralToken ? tokenLabel(registry, m.params.collateralToken as string) : "",
      available: (big(m.state.totalSupplyAssets) - big(m.state.totalBorrowAssets)).toString(),
      lltv: String(m.params.lltv ?? "0"),
    })),
    pools: pools.map((m) => ({
      id: m.id,
      protocolId: m.protocolId,
      // pair and fee once: "TSLA / USDG · 0.05%" (marketLabel already carries the fee for V3 pools)
      label: `${m.tokens.map((t) => tokenLabel(registry, t)).join(" / ")} · ${(Number(m.params.fee) / 10_000).toFixed(Number(m.params.fee) % 100 === 0 ? 2 : 3)}%`,
      tokens: [m.tokens[0]!, m.tokens[1]!] as [string, string],
      fee: Number(m.params.fee),
    })),
    markets: [...vaults, ...baskets, ...deltaVaults, ...priorsPools, ...texel, ...lending, ...pools].map(slim),
  };
}

export default async function ComposerPage() {
  const data = await composerData();
  return (
    <Suspense fallback={<div className="mx-auto h-[70vh] max-w-[1440px] px-4 py-10 sm:px-6"><div className="skeleton h-full" /></div>}>
      <Composer data={data} />
    </Suspense>
  );
}
