import { NextResponse, type NextRequest } from "next/server";
import { apiPerMinute, rpcPerMinute } from "@netrona/sdk";
import { flags } from "@/lib/config";
import { clientIp, rateLimit } from "@/lib/server/features";
import { heldBy, walletOf } from "@/lib/server/ntr";

/**
 * Requests per minute, for the HTTP API and the read-only RPC relay. Without a key they count per IP address; with an
 * access key they count per wallet, and the wallet's NTR raises the limit. Counting is in memory, per server process.
 */
export async function proxy(req: NextRequest) {
  if (!flags.ntr) return NextResponse.next();
  const relay = req.nextUrl.pathname === "/api/rpc";
  const wallet = walletOf(req);
  const who = wallet ?? clientIp(req);
  if (who === "unknown") return NextResponse.next(); // nothing in front of the server names the visitor: local runs only
  const held = wallet ? await heldBy(wallet) : null;
  const limit = relay ? rpcPerMinute(held) : apiPerMinute(held);
  const r = rateLimit(`${relay ? "rpc" : "api"}:${who}`, limit, 60_000);
  if (r.ok) return NextResponse.next({ headers: { "x-ratelimit-limit": String(limit) } });
  const message = `${limit.toLocaleString("en-US")} requests per minute used. Try again in ${r.retryAfter}s.`;
  const headers = { "retry-after": String(r.retryAfter), "x-ratelimit-limit": String(limit), "access-control-allow-origin": "*", "cache-control": "no-store" };
  return relay
    ? NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32005, message } }, { status: 429, headers })
    : NextResponse.json({ error: { code: "rate_limited", message } }, { status: 429, headers });
}

export const config = { matcher: ["/api/v1/:path*", "/api/rpc"] };
