import { Suspense } from "react";
import type { Metadata } from "next";
import { CORE_TOKENS, IS_TESTNET, partnerOn } from "@netrona/sdk";
import { PageHeader } from "@/components/ui";
import { PortfolioView } from "@/components/portfolio-view";

export const metadata: Metadata = {
  title: "Portfolio",
  description: `Positions of any Robinhood Chain address: ERC-20 balances, ERC-4626 vault shares, Delta stakes, ${partnerOn("priors") ? "Priors lending, " : ""}Morpho Blue loans and collateral, and Uniswap liquidity, read at the newest block.`,
};

export default function Portfolio() {
  const tokens = CORE_TOKENS.map((t) => ({ address: t.address, symbol: t.symbol, decimals: t.decimals }));
  return (
    <div className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6">
      <PageHeader
        eyebrow="Positions · live from chain"
        title="Everything one address holds"
        lede={`ERC-20 balances${IS_TESTNET ? " and ERC-4626 vault shares" : `, ERC-4626 vault shares, Delta stakes, ${partnerOn("priors") ? "Priors lending, " : ""}Morpho Blue loans and deposits, and Uniswap liquidity`}, grouped by the protocol that holds them. Read from chain at the newest block on every load; nothing is stored.`}
      />
      <Suspense fallback={<div className="skeleton h-64" />}>
        <PortfolioView tokens={tokens} />
      </Suspense>
    </div>
  );
}
