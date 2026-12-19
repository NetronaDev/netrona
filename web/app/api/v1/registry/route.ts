import { getRegistry, json, deployment, indexMeta, snapshotMeta } from "@/lib/server/data";

export const dynamic = "force-dynamic";

export async function GET() {
  const registry = await getRegistry();
  const d = deployment();
  return json(
    {
      chainId: registry.chainId,
      ...indexMeta(registry),
      ...snapshotMeta(),
      stats: registry.stats,
      protocols: registry.protocols.length,
      markets: registry.markets.length,
      router: d ? { address: d.router, adapters: d.adapters } : null,
      executionModes: d ? ["atomic", "stepwise"] : ["stepwise"],
    },
    { cache: "short" },
  );
}
