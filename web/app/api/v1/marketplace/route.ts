import { readListings } from "@netrona/sdk";
import { apiError, deployment, json, getRegistry, shared } from "@/lib/server/data";
import { rpc } from "@/lib/server/rpc";

export const runtime = "nodejs";

/** GET /api/v1/marketplace : published workflows from NetronaRegistry events, each checked against the registry. */
export async function GET() {
  const registry = await getRegistry();
  const dep = deployment();
  if (!dep?.registry) return json({ deployed: false, listings: [], hidden: [] }, { cache: "short" });
  try {
    const r = await shared("marketplace", 15_000, () => readListings(rpc(), dep, registry));
    return json({ deployed: true, registry: dep.registry, ...r }, { cache: "short" });
  } catch (e) {
    console.error("[marketplace]", (e as Error).message);
    return apiError(503, "chain_unavailable", "Listings could not be read from the chain. Try again shortly.");
  }
}
