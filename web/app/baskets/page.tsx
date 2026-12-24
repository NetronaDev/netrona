import type { Metadata } from "next";
import { CORE_TOKENS, ADDR, findPaths } from "@netrona/sdk";
import { PageHeader } from "@/components/ui";
import { FeatureSoon } from "@/components/features/soon";
import { BasketView } from "@/components/features/basket-view";
import { TokenIcon } from "@/components/tokens";
import { getRegistry, protocolGraph } from "@/lib/server/data";
import { flags } from "@/lib/config";

export const revalidate = 300;
export const metadata: Metadata = {
  title: "Baskets",
  description: "Pick up to four stock tokens on Robinhood Chain, set the split, and buy them with USDG in one reviewed plan with exact approvals.",
};

/** Stock tokens the registry has an executable swap route to from USDG, straight or through one other token. */
async function buyable() {
  const g = protocolGraph(await getRegistry());
  return CORE_TOKENS.filter((t) => t.kind === "stock" && findPaths(g, ADDR.USDG, t.address, { maxHops: 2, limit: 1, actions: ["swap"] }).length > 0);
}

export default async function BasketsPage() {
  const tokens = (await buyable()).map((t) => ({ address: t.address as string, symbol: t.symbol, decimals: t.decimals, kind: t.kind as string }));
  return (
    <div className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6">
      <PageHeader eyebrow="Baskets" title="Buy several stock tokens at once." lede="Choose up to four, set how your USDG is split, and review one plan with a live quote for each before you sign." />
      {flags.baskets ? (
        <BasketView tokens={tokens} />
      ) : (
        <FeatureSoon
          id="baskets"
          previewTitle={`${tokens.length} stock tokens have a route from USDG`}
          preview={
            <ul className="flex flex-wrap gap-2">
              {tokens.map((t) => (
                <li key={t.address} className="flex items-center gap-2 rounded-full border border-line px-3 py-1.5 text-[13.5px]">
                  <TokenIcon symbol={t.symbol} address={t.address} size={18} /> {t.symbol}
                </li>
              ))}
            </ul>
          }
        />
      )}
    </div>
  );
}
