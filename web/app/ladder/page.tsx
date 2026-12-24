import type { Metadata } from "next";
import { ADDR, CORE_TOKENS, findPaths } from "@netrona/sdk";
import { PageHeader } from "@/components/ui";
import { FeatureSoon } from "@/components/features/soon";
import { LadderView } from "@/components/features/ladder-view";
import { deployment, getRegistry, protocolGraph } from "@/lib/server/data";
import { flags } from "@/lib/config";

export const revalidate = 300;
export const metadata: Metadata = {
  title: "Ladder orders",
  description: "Sell a token on Robinhood Chain in up to four steps, each at a higher price, as price orders on NetronaAutomation.",
};

export default async function LadderPage() {
  const live = flags.ladder && flags.automation && !!deployment()?.automation;
  let tokens: Array<{ address: string; symbol: string; decimals: number }> = [];
  if (live) {
    const g = protocolGraph(await getRegistry());
    tokens = CORE_TOKENS.filter((t) => t.kind !== "native" && t.address !== ADDR.USDG && findPaths(g, t.address, ADDR.USDG, { maxHops: 2, limit: 1, actions: ["swap"] }).length > 0).map((t) => ({
      address: t.address,
      symbol: t.symbol,
      decimals: t.decimals,
    }));
  }
  return (
    <div className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6">
      <PageHeader eyebrow="Ladder orders" title="Sell in steps as the price climbs." lede="Split one holding into up to four price orders, each with a higher target and its own minimum in USDG." />
      {live ? <LadderView tokens={tokens} /> : <FeatureSoon id="ladder" />}
    </div>
  );
}
