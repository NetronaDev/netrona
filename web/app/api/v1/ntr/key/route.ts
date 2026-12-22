import { isHex } from "viem";
import { apiError, json } from "@/lib/server/data";
import { clientIp, featureOff, originOk, rateLimit, readBody } from "@/lib/server/features";
import { issueKey, keysOn, signInHosts, verifySignIn } from "@/lib/server/ntr";
import { flags } from "@/lib/config";

export const runtime = "nodejs";

/** POST { message, signature } -> { key, address, expires }. The message is EIP-4361; nothing is stored on the server. */
export async function POST(req: Request) {
  const off = featureOff(flags.ntr);
  if (off) return off;
  if (!keysOn()) return apiError(503, "unavailable", "Access keys are being set up.");
  if (!originOk(req)) return apiError(403, "forbidden", "Access keys can only be made from this site.");
  const limit = rateLimit(`ntr-key:${clientIp(req)}`, 20, 60_000);
  if (!limit.ok) return apiError(429, "rate_limited", `Try again in ${limit.retryAfter}s.`);
  const b = await readBody(req);
  if (!b || typeof b.message !== "string" || b.message.length > 2_000 || typeof b.signature !== "string" || b.signature.length > 20_000 || !isHex(b.signature)) {
    return apiError(400, "bad_request", "Send { message, signature }.");
  }
  const address = await verifySignIn(b.message, b.signature, signInHosts());
  if (!address) return apiError(401, "bad_signature", "The signature does not match this wallet, site and network. Sign again.");
  return json({ address, ...issueKey(address) }, { cache: "none" });
}
