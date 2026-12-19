import type { Metadata } from "next";
import { AsOfBlock } from "@/components/as-of-block";
import { CORE_TOKENS, tokenLabel, type Registry } from "@netrona/sdk";
import { zeroAddress } from "viem";
import { GraphView, type GraphData } from "@/components/graph-view";
import { protocolGraph, getRegistry, indexMeta } from "@/lib/server/data";

export const dynamic = "force-static";
export const revalidate = 60;
export const metadata: Metadata = {
  title: "Protocol graph",
  description: "The protocol graph of Robinhood Chain: tokens as nodes, Uniswap pools, Morpho Blue markets and ERC-4626 vaults as edges, every path quoted on chain.",
};

/**
 * Compact form of the protocol graph for the browser: listed tokens are nodes, each protocol is a node, and vault
 * shares or lending positions of one protocol collapse into one "positions" node so the picture stays readable.
 */
function compactGraph(registry: Registry): GraphData {
  const g = protocolGraph(registry);
  const core = new Set(CORE_TOKENS.map((t) => t.address.toLowerCase()));
  const tokenIds = new Set<string>();
  const edges = new Map<string, GraphData["edges"][number]>();
  const nodeOf = (a: string, protocolId: string) => {
    const k = a.toLowerCase();
    if (k === zeroAddress || core.has(k)) {
      tokenIds.add(k);
      return `t:${k}`;
    }
    return `pos:${protocolId}`;
  };
  for (const e of g.actions) {
    const a = nodeOf(e.tokenIn, e.protocolId);
    const b = e.tokenOut === zeroAddress ? `pos:${e.protocolId}` : nodeOf(e.tokenOut, e.protocolId);
    const key = `${e.protocolId}|${a}|${b}`;
    const cur = edges.get(key) ?? { id: key, protocolId: e.protocolId, adapterId: e.adapterId, action: e.action, from: a, to: b, markets: 0, executable: false };
    cur.markets++;
    cur.executable ||= e.status === "executable";
    edges.set(key, cur);
  }
  // read-only protocols still appear, linked to the tokens their markets hold
  for (const m of registry.markets) {
    const p = registry.protocols.find((x) => x.id === m.protocolId);
    if (!p || p.integration === "supported") continue;
    const [t0, t1] = m.tokens;
    if (!t0 || !t1 || !core.has(t0.toLowerCase()) || !core.has(t1.toLowerCase())) continue;
    tokenIds.add(t0.toLowerCase());
    tokenIds.add(t1.toLowerCase());
    const key = `${p.id}|t:${t0.toLowerCase()}|t:${t1.toLowerCase()}`;
    const cur = edges.get(key) ?? { id: key, protocolId: p.id, adapterId: "", action: "read", from: `t:${t0.toLowerCase()}`, to: `t:${t1.toLowerCase()}`, markets: 0, executable: false };
    cur.markets++;
    edges.set(key, cur);
  }
  tokenIds.add(zeroAddress);
  const positions = new Set([...edges.values()].flatMap((e) => [e.from, e.to]).filter((x) => x.startsWith("pos:")));
  return {
    block: registry.block,
    tokens: [...tokenIds].map((a) => ({ id: `t:${a}`, address: a, label: a === zeroAddress ? "ETH" : tokenLabel(registry, a) })),
    positions: [...positions].map((id) => {
      const pid = id.slice(4);
      const p = registry.protocols.find((x) => x.id === pid);
      const label = pid === "morpho-blue" ? "Lending positions" : pid.startsWith("uniswap") ? "Liquidity positions" : "Vault shares";
      return { id, protocolId: pid, label, protocolName: p?.name ?? pid };
    }),
    protocols: registry.protocols.map((p) => ({ id: p.id, name: p.name, integration: p.integration })),
    edges: [...edges.values()],
    unsupported: g.unsupported.length,
  };
}

export default async function GraphPage() {
  const registry = await getRegistry();
  const data = compactGraph(registry);
  const pairs = new Set(data.edges.map((e) => [e.from, e.to].sort().join("|")));
  const live = new Set(data.edges.filter((e) => e.executable).map((e) => [e.from, e.to].sort().join("|")));
  const protocols = new Set(data.edges.map((e) => e.protocolId));
  const stats: Array<[string, number]> = [
    ["Tokens", data.tokens.length],
    ["Protocols", protocols.size],
    ["Links", pairs.size],
    ["Executable", live.size],
  ];
  return (
    <div className="mx-auto max-w-[1440px] px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <div className="max-w-2xl">
          <p className="eyebrow mb-2"><AsOfBlock block={registry.block} at={indexMeta(registry).indexedAt} prefix="Protocol map · block" /></p>
          <h1 className="display text-[34px] sm:text-[46px]">The protocol graph</h1>
          <p className="mt-3 text-[15px] text-text-2">Tokens are nodes and protocol markets are the edges between them. Point at a token to light up its markets, or choose two to list every path linking them, each quoted on chain right now.</p>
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
