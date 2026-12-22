import { apiError, json } from "@/lib/server/data";
import { marketplace } from "@/lib/server/marketplace";

export const runtime = "nodejs";

/**
 * GET /api/v1/marketplace : published workflows from NetronaRegistry events, each checked against the registry. With
 * NTR on: `featured` (the newest workflows of authors who hold NTR), `paid` (sealed plans, without their content) and
 * `pay` (price, sales and tips per workflow, from NetronaWorkflowPay).
 */
export async function GET() {
  try {
    const m = await marketplace();
    if (!m) return json({ deployed: false, listings: [], hidden: [] }, { cache: "short" });
    return json({ deployed: true, ...m }, { cache: "short" });
  } catch (e) {
    console.error("[marketplace]", (e as Error).message);
    return apiError(503, "chain_unavailable", "Listings could not be read from the chain. Try again shortly.");
  }
}
