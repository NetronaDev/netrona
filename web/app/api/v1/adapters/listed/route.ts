import { readAdapters } from "@netrona/sdk";
import { apiError, deployment, json, shared } from "@/lib/server/data";
import { rpc } from "@/lib/server/rpc";

export const runtime = "nodejs";

/** GET /api/v1/adapters/listed : adapters submitted to NetronaRegistry, their tier and router status. */
export async function GET() {
  const dep = deployment();
  if (!dep?.registry) return json({ deployed: false, adapters: [] }, { cache: "short" });
  try {
    const adapters = await shared("adapters:listed", 30_000, () => readAdapters(rpc(), dep));
    return json({ deployed: true, registry: dep.registry, router: dep.router, adapters }, { cache: "short" });
  } catch (e) {
    console.error("[adapters/listed]", (e as Error).message);
    return apiError(503, "chain_unavailable", "Adapters could not be read from the chain. Try again shortly.");
  }
}
