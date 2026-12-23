import { getAddress, isAddress } from "viem";
import { assignSlots, orderCheckSec, orderSlots, readRules } from "@netrona/sdk";
import { apiError, deployment, json, shared } from "@/lib/server/data";
import { rpc } from "@/lib/server/rpc";
import { heldBy, ntrToken } from "@/lib/server/ntr";

export const runtime = "nodejs";

/**
 * GET /api/v1/automation/rules?owner=0x… : automation rules read from NetronaAutomation, with their run history. With
 * NTR on and an owner given, `slots` says how many open rules Netrona's keeper runs for that wallet and which wait.
 */
export async function GET(req: Request) {
  const dep = deployment();
  if (!dep?.automation) return json({ deployed: false, rules: [] });
  const o = new URL(req.url).searchParams.get("owner");
  if (o && !isAddress(o)) return apiError(400, "bad_owner", "owner must be an address.");
  const owner = o ? getAddress(o) : undefined;
  try {
    const rules = await shared(`rules:${owner ?? "all"}`, 5_000, () => readRules(rpc(), dep, owner));
    const now = Math.floor(Date.now() / 1000);
    let slots = null;
    if (owner && ntrToken()) {
      const held = await heldBy(owner);
      slots = { held, count: orderSlots(held), checkSec: orderCheckSec(held), waiting: assignSlots(rules, now, new Map([[owner.toLowerCase(), held]])).waiting.map((r) => r.id) };
    }
    return json({ deployed: true, automation: dep.automation, now, rules, slots });
  } catch (e) {
    console.error("[automation/rules]", (e as Error).message);
    return apiError(503, "chain_unavailable", "Rules could not be read from the chain. Try again shortly.");
  }
}
