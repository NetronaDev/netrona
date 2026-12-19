/**
 * RPC fallback used by the web proxy and any server that holds several RPC URLs (paid first, public last).
 * A URL is skipped on a network error, HTTP 429 or 5xx, and on a quota error inside an HTTP 200 body
 * (Alchemy answers "Monthly capacity limit exceeded" that way). A normal JSON-RPC error such as a revert
 * is a real answer and is returned as is, so it is never retried on another URL.
 */

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{
  status: number;
  json(): Promise<unknown>;
}>;

/** Quota or rate-limit errors that some providers return with HTTP 200. */
export function isQuotaBody(body: unknown): boolean {
  const items = Array.isArray(body) ? body : [body];
  return items.some((b) => {
    const e = (b as { error?: { code?: number; message?: string } } | null)?.error;
    if (!e) return false;
    return e.code === 429 || e.code === -32005 || /capacity|rate limit|exceeded|too many requests/i.test(e.message ?? "");
  });
}

export type ForwardResult = { ok: true; body: unknown; url: number } | { ok: false; reason: string };

/** Sends one JSON-RPC payload to each URL in order until one gives a usable answer. `url` is the index used. */
export async function forwardRpc(urls: string[], payload: unknown, fetchFn: FetchLike, timeoutMs = 12_000): Promise<ForwardResult> {
  let reason = "no RPC URL configured";
  for (let i = 0; i < urls.length; i++) {
    try {
      const r = await fetchFn(urls[i]!, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (r.status === 429 || r.status >= 500) {
        reason = `HTTP ${r.status}`;
        continue;
      }
      const body = await r.json();
      if (isQuotaBody(body)) {
        reason = "quota";
        continue;
      }
      return { ok: true, body, url: i };
    } catch (e) {
      reason = (e as Error).message || "network error";
    }
  }
  return { ok: false, reason };
}

/** Splits RPC_URLS ("a,b,c") and drops blanks and duplicates, keeping order. */
export function parseRpcUrls(raw: string | undefined, fallbackUrl: string): string[] {
  const list = (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const out = [...new Set(list)];
  return out.length ? out : [fallbackUrl];
}
