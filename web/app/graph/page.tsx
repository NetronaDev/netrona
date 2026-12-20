import type { Metadata } from "next";
import { AsOfBlock } from "@/components/as-of-block";
import { GraphView } from "@/components/graph-view";
import { RefreshIfStale } from "@/components/refresh-if-stale";
import { getRegistry, indexMeta } from "@/lib/server/data";
import { publicGraph } from "@/lib/server/graph";

export const dynamic = "force-static";
export const revalidate = 60;
export const metadata: Metadata = {
  title: "Protocol graph",
  description: "The protocol graph of Robinhood Chain: tokens as nodes, Uniswap pools, Morpho Blue markets and ERC-4626 vaults as edges, every path quoted on chain.",
};

export default async function GraphPage() {
  const registry = await getRegistry();
  const data = publicGraph(registry);
  const meta = indexMeta(registry);
  const pairs = new Set(data.edges.map((e) => [e.from, e.to].sort().join("|")));
  const live = new Set(data.edges.filter((e) => e.executable).map((e) => [e.from, e.to].sort().join("|")));
  const protocols = new Set(data.edges.map((e) => e.protocolId));
  const stats: Array<[string, number]> = [
    ["Tokens", data.tokens.length],
    ["Protocols", protocols.size],
    ["Linked pairs", pairs.size],
    ["Ready to run", live.size],
  ];
  return (
    <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
      <RefreshIfStale at={meta.indexedAt} />
      <div className="mb-5 flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <div className="max-w-2xl">
          <p className="eyebrow mb-2"><AsOfBlock block={registry.block} at={meta.indexedAt} prefix="Protocol map · block" /></p>
          <h1 className="display text-[34px] sm:text-[46px]">The protocol graph</h1>
          <p className="mt-3 text-[15px] text-text-2">Tokens are nodes and protocol markets are the edges between them. Point at a token to light up its markets, tap a line to see the pools behind it, or choose two tokens to list every path, each quoted on chain right now. Live trades run along the lines as they happen.</p>
        </div>
        <dl className="grid w-full grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line sm:w-auto sm:grid-cols-4">
          {stats.map(([k, v]) => (
            <div key={k} className="bg-card px-4 py-2.5 sm:px-5">
              <dt className="eyebrow text-[11px]">{k}</dt>
              <dd className="num mt-0.5 text-[20px] font-medium tracking-tight sm:text-[22px]">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
      <GraphView data={data} />
    </div>
  );
}
