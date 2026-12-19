import type { Metadata } from "next";
import { ExplorerView } from "@/components/explorer/explorer-view";

export const dynamic = "force-static";
export const revalidate = 60;
export const metadata: Metadata = {
  title: "Explorer",
  description: "Protocols on Robinhood Chain, indexed from factory events: Uniswap V3 and V4 pools, Morpho Blue markets and ERC-4626 vaults, with their contracts and live state.",
};

export default function Explorer() {
  return <ExplorerView tab="protocols" />;
}
