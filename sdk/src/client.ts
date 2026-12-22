import { createPublicClient, fallback, http, type PublicClient } from "viem";
import { robinhood } from "./chain";

/**
 * Public client for Robinhood Chain with automatic fallback: paid URLs first, the public RPC last.
 * Each transport fails fast so a dead or rate-limited URL hands over quickly. `headers` adds request headers per URL.
 */
export function createNetronaClient(urls?: string[], opts: { patient?: boolean; headers?: Record<string, Record<string, string>> } = {}): PublicClient {
  const list = (urls && urls.length ? urls : [robinhood.rpcUrls.default.http[0]]).filter(Boolean);
  return createPublicClient({
    chain: robinhood,
    batch: { multicall: { wait: 16 } },
    transport: fallback(
      list.map((u) => http(u, { retryCount: 0, timeout: 20_000, ...(opts.headers?.[u] ? { fetchOptions: { headers: opts.headers[u] } } : {}) })),
      opts.patient ? { retryCount: 7, retryDelay: 1500 } : { retryCount: 2, retryDelay: 400 },
    ),
  }) as PublicClient;
}
