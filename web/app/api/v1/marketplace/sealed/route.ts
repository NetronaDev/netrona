import { randomBytes } from "node:crypto";
import { getAddress, isAddress, toHex } from "viem";
import { publishSealedTx, sealWorkflow, validateWorkflow } from "@netrona/sdk";
import { apiError, deployment, getRegistry, json } from "@/lib/server/data";
import { clientIp, featureOff, originOk, rateLimit, readBody } from "@/lib/server/features";
import { paidOn } from "@/lib/server/marketplace";
import { saveSealed } from "@/lib/server/sealed-store";

export const runtime = "nodejs";
const MAX_TEXT = 24_000;

/**
 * POST { workflow, author } -> { hash, txs }. Keeps the plan's text on this server and returns the transaction that
 * publishes its hash to NetronaRegistry. The text opens only for the author and for wallets that bought it.
 */
export async function POST(req: Request) {
  const dep = deployment();
  const off = featureOff(paidOn() && !!dep?.registry);
  if (off) return off;
  if (!originOk(req)) return apiError(403, "forbidden", "Plans can only be put on sale from this site.");
  const limit = rateLimit(`sealed:${clientIp(req)}`, 10, 3_600_000);
  if (!limit.ok) return apiError(429, "rate_limited", `Too many plans. Try again in ${Math.ceil(limit.retryAfter / 60)} min.`);
  const b = await readBody(req);
  if (!b) return apiError(400, "bad_json", "Body must be a JSON object.");
  if (typeof b.author !== "string" || !isAddress(b.author)) return apiError(400, "bad_author", "author must be the wallet that will publish.");
  const v = validateWorkflow(b.workflow, await getRegistry(), { automation: true });
  if (!v.ok || !v.spec) return json({ ok: false, issues: v.issues }, { status: 422 });
  const { text, stub } = sealWorkflow(v.spec, toHex(randomBytes(16)));
  if (text.length > MAX_TEXT) return apiError(413, "too_long", "This plan is too large to publish.");
  try {
    await saveSealed(stub.hash, { author: getAddress(b.author), text });
  } catch (e) {
    console.error("[marketplace/sealed]", (e as Error).message);
    return apiError(503, "unavailable", "The plan could not be saved. Try again shortly.");
  }
  return json({ ok: true, hash: stub.hash, txs: [{ label: "Publish the sealed plan", ...publishSealedTx(dep!, stub) }] }, { cache: "none" });
}
