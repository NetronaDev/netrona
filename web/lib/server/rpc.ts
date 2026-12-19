import "server-only";
import { lookup as dnsLookup } from "node:dns";
import { Agent, fetch as undiciFetch } from "undici";
import { createPublicClient, fallback, http, type PublicClient } from "viem";
import { parseRpcUrls, robinhood } from "@netrona/sdk";
export { isQuotaBody } from "@netrona/sdk";

/**
 * Server RPC. URLs come from RPC_URLS (paid first, public last) and never reach the browser.
 * Fallback rules: fail fast per URL, move on for network errors, 429/5xx, and quota errors hidden in a 200 body.
 * RPC_DNS_OVER_HTTPS=1 resolves hosts through Cloudflare/Google DoH (some ISPs hijack chain domains).
 */
export const RPC_URLS = parseRpcUrls(process.env.RPC_URLS, robinhood.rpcUrls.default.http[0]!);

const dohCache = new Map<string, { ip: string; until: number }>();
async function doh(host: string): Promise<string | undefined> {
  const hit = dohCache.get(host);
  if (hit && hit.until > Date.now()) return hit.ip;
  for (const base of ["https://1.1.1.1/dns-query", "https://8.8.8.8/resolve"]) {
    try {
      const r = await globalThis.fetch(`${base}?name=${encodeURIComponent(host)}&type=A`, { headers: { accept: "application/dns-json" } });
      const j = (await r.json()) as { Answer?: Array<{ type: number; data: string; TTL?: number }> };
      const a = j.Answer?.find((x) => x.type === 1);
      if (a) {
        dohCache.set(host, { ip: a.data, until: Date.now() + Math.max(30, a.TTL ?? 60) * 1000 });
        return a.data;
      }
    } catch {
      /* next resolver */
    }
  }
  return undefined;
}

const useDoh = process.env.RPC_DNS_OVER_HTTPS === "1";
const agent = useDoh
  ? new Agent({
      connect: {
        lookup: (host, opts, cb) => {
          doh(host).then(
            (ip) => (ip ? (opts as { all?: boolean }).all ? cb(null, [{ address: ip, family: 4 }] as never, 4) : cb(null, ip, 4) : dnsLookup(host, opts, cb)),
            () => dnsLookup(host, opts, cb),
          );
        },
      },
    })
  : undefined;

export const serverFetch: typeof fetch = agent
  ? ((input: RequestInfo | URL, init?: RequestInit) => undiciFetch(input as never, { ...(init as object), dispatcher: agent } as never) as unknown as Promise<Response>)
  : globalThis.fetch;

let client: PublicClient | undefined;
export function rpc(): PublicClient {
  if (!client) {
    client = createPublicClient({
      chain: robinhood,
      batch: { multicall: { wait: 10 } },
      transport: fallback(
        RPC_URLS.map((u) => http(u, { retryCount: 0, timeout: 12_000, fetchFn: serverFetch })),
        { retryCount: 3, retryDelay: 500 },
      ),
    }) as PublicClient;
  }
  return client;
}
