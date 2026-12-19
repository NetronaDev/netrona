import { getAddress, isAddress } from "viem";
import { readRules } from "@netrona/sdk";
import { apiError, deployment, json, shared } from "@/lib/server/data";
import { rpc } from "@/lib/server/rpc";

export const runtime = "nodejs";

/** GET /api/v1/automation/rules?owner=0x… : automation rules read from NetronaAutomation, with their run history. */
export async function GET(req: Request) {
  const dep = deployment();
  if (!dep?.automation) return json({ deployed: false, rules: [] });
  const o = new URL(req.url).searchParams.get("owner");
  if (o && !isAddress(o)) return apiError(400, "bad_owner", "owner must be an address.");
  const owner = o ? getAddress(o) : undefined;
  try {
    const rules = await shared(`rules:${owner ?? "all"}`, 5_000, () => readRules(rpc(), dep, owner));
    return json({ deployed: true, automation: dep.automation, now: Math.floor(Date.now() / 1000), rules });
  } catch (e) {
    console.error("[automation/rules]", (e as Error).message);
    return apiError(503, "chain_unavailable", "Rules could not be read from the chain. Try again shortly.");
  }
}
