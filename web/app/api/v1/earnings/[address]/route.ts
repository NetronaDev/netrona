import { getAddress, isAddress } from "viem";
import { coreToken, marketLabel, readEarnings } from "@netrona/sdk";
import { apiError, json, getRegistry, shared } from "@/lib/server/data";
import { clientIp, featureOff, rateLimit } from "@/lib/server/features";
import { earningSources } from "@/lib/server/wallet-tools";
import { rpc } from "@/lib/server/rpc";
import { flags } from "@/lib/config";

export const runtime = "nodejs";
export const maxDuration = 30;

/** GET /api/v1/earnings/{address} : what each vault and Morpho lending position has earned, from the wallet's own events. */
export async function GET(req: Request, ctx: { params: Promise<{ address: string }> }) {
  const off = featureOff(flags.earnings);
  if (off) return off;
  const { address } = await ctx.params;
  if (!isAddress(address)) return apiError(400, "bad_address", "Not an address.");
  if (!rateLimit(`earnings:${clientIp(req)}`, 10, 60_000).ok) return apiError(429, "rate_limited", "Too many requests. Wait a minute and try again.");
  const owner = getAddress(address);
  const registry = await getRegistry();
  const { vaults, markets } = earningSources(registry);
  try {
    const r = await shared(`earn:${owner}`, 30_000, () => readEarnings(rpc(), owner, vaults, markets));
    const rows = r.earnings.map((e) => {
      const m = registry.markets.find((x) => (e.kind === "vault" ? x.address : x.id)?.toLowerCase() === e.id.toLowerCase())!;
      const asset = coreToken(e.asset);
      return { ...e, name: marketLabel(registry, m), symbol: asset?.symbol ?? null, decimals: asset?.decimals ?? null };
    });
    return json({ block: r.block, earnings: rows.filter((x) => x.decimals !== null), unlisted: rows.filter((x) => x.decimals === null).length });
  } catch (e) {
    console.error("[earnings]", (e as Error).message);
    return apiError(503, "chain_unavailable", "Your history could not be read from the chain. Try again shortly.");
  }
}
