import "server-only";

/**
 * Store for short share links (`/composer?s=<id>`). Redis over REST (Upstash, also sold as Vercel KV / Upstash
 * on the Vercel Marketplace). Off while the URL or token is missing: the composer then shares `?w=` links as before.
 */
const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || "";
const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || "";

/** A short link is kept for one year after it was last saved. */
const TTL_SECONDS = 365 * 24 * 60 * 60;
const key = (id: string) => `share:${id}`;

export const shareStoreEnabled = () => !!url && !!token;

async function command(args: (string | number)[]): Promise<unknown> {
  const res = await fetch(url, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(args),
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`share store ${res.status}`);
  const body = (await res.json()) as { result?: unknown; error?: string };
  if (body.error) throw new Error("share store error");
  return body.result;
}

/** Keeps `code` under `id` and renews its expiry. */
export async function saveShare(id: string, code: string): Promise<void> {
  await command(["SET", key(id), code, "EX", TTL_SECONDS]);
}

/** The code stored under `id`, or null when there is none. */
export async function loadShare(id: string): Promise<string | null> {
  const v = await command(["GET", key(id)]);
  return typeof v === "string" ? v : null;
}
