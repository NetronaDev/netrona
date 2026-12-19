import { minorVault, noLiquidity } from "@netrona/sdk";
import { getRegistry, json, apiError, protocolGraph } from "@/lib/server/data";
import { liveState } from "@/lib/server/live";

export const runtime = "nodejs";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const registry = await getRegistry();
  const { id } = await ctx.params;
  const p = registry.protocols.find((x) => x.id === id);
  if (!p) return apiError(404, "not_found", `No protocol with id ${id}`);
  const markets = registry.markets.filter((m) => m.protocolId === id).sort((a, b) => Number(!!noLiquidity(a)) - Number(!!noLiquidity(b)) || Number(!!minorVault(a, registry.block)) - Number(!!minorVault(b, registry.block)))
    .map((m) => ({ ...m, minor: minorVault(m, registry.block) }));
  const actions = protocolGraph(registry).actions.filter((e) => e.protocolId === id);
  const withLive = new URL(req.url).searchParams.get("live") !== "0";
  let live = null;
  if (withLive && markets.length) {
    try {
      live = await liveState(markets.slice(0, 300));
    } catch (e) {
      console.error("[protocol live]", (e as Error).message);
      return apiError(503, "chain_unavailable", "The chain could not be read. Try again shortly.");
    }
  }
  return json({ protocol: p, markets, actions, live }, { cache: "short" });
}
