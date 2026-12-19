import { zeroAddress, type Address } from "viem";
import { coreToken, erc20Abi, readActivity } from "@netrona/sdk";
import { apiError, json, getRegistry, shared } from "@/lib/server/data";
import { rpc } from "@/lib/server/rpc";

export const runtime = "nodejs";
export const maxDuration = 20;

/** Token symbols and decimals never change, so a read is kept for the life of the server. */
const metaCache = new Map<string, { symbol: string; decimals: number } | null>();

async function tokenMeta(list: Address[]) {
  const registry = await getRegistry();
  const vaults = new Map(registry.markets.filter((m) => m.shareToken && m.symbol && typeof m.decimals === "number").map((m) => [m.shareToken!.toLowerCase(), { symbol: m.symbol!, decimals: m.decimals! }]));
  const known = (a: Address) => {
    if (a === zeroAddress) return { symbol: "ETH", decimals: 18 };
    const c = coreToken(a);
    return c ? { symbol: c.symbol, decimals: c.decimals } : vaults.get(a.toLowerCase());
  };
  const rest = list.filter((a) => !known(a) && !metaCache.has(a.toLowerCase()));
  if (rest.length) {
    const r = await rpc().multicall({ contracts: rest.flatMap((a) => [{ address: a, abi: erc20Abi, functionName: "symbol" } as const, { address: a, abi: erc20Abi, functionName: "decimals" } as const]) });
    rest.forEach((a, i) => {
      const sym = r[2 * i]?.result;
      const dec = r[2 * i + 1]?.result;
      // Without readable decimals an amount would be wrong, so the token is left without metadata and no amount is shown.
      metaCache.set(a.toLowerCase(), typeof dec === "number" ? { symbol: typeof sym === "string" && /^[ -~]{1,16}$/.test(sym) ? sym : `${a.slice(0, 6)}…`, decimals: dec } : null);
    });
  }
  const out: Record<string, { symbol: string; decimals: number }> = {};
  for (const a of list) {
    const m = known(a) ?? metaCache.get(a.toLowerCase());
    if (m) out[a.toLowerCase()] = m;
  }
  return out;
}

/**
 * GET /api/v1/activity : swaps, deposits, withdrawals and Morpho actions in indexed markets over the last 600 blocks
 * (about a minute), newest first, read from event logs. `seconds` is the real time the window covers.
 */
export async function GET() {
  const registry = await getRegistry();
  try {
    const body = await shared("activity", 6_000, async () => {
      const client = rpc();
      const act = await readActivity(client, registry, { blocks: 600, max: 40 });
      const [h, f] = await Promise.all([client.getBlock({ blockNumber: BigInt(act.head) }), client.getBlock({ blockNumber: BigInt(act.from) })]);
      const tokens = await tokenMeta([...new Set(act.events.flatMap((e) => [e.tokenIn, e.tokenOut].filter(Boolean) as Address[]))]);
      return { ...act, headTime: Number(h.timestamp), seconds: Number(h.timestamp - f.timestamp), tokens };
    });
    const res = json(body);
    // Live feed: a CDN copy may be a few seconds old, never more.
    res.headers.set("cache-control", "public, s-maxage=4, stale-while-revalidate=4");
    return res;
  } catch (e) {
    console.error("[activity]", (e as Error).message);
    return apiError(503, "chain_unavailable", "Live activity could not be read from the chain.");
  }
}
