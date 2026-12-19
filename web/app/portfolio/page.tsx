import { Suspense } from "react";
import type { Metadata } from "next";
import { CORE_TOKENS, IS_TESTNET } from "@netrona/sdk";
import { PageHeader } from "@/components/ui";
import { PortfolioView } from "@/components/portfolio-view";

export const metadata: Metadata = { title: "Portfolio" };

export default function Portfolio() {
  const tokens = CORE_TOKENS.map((t) => ({ address: t.address, symbol: t.symbol, decimals: t.decimals }));
  return (
    <div className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6">
      <PageHeader
        eyebrow="Positions · live from chain"
        title="Everything one address holds"
        lede={`Tokens${IS_TESTNET ? " and vault shares" : ", vault shares, Morpho loans and deposits, and Uniswap liquidity"}, grouped by the protocol that holds them. Fetched fresh each time; nothing is saved.`}
      />
      <Suspense fallback={<div className="skeleton h-64" />}>
        <PortfolioView tokens={tokens} />
      </Suspense>
    </div>
  );
}
