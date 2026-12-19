import { minorVault } from "@netrona/sdk";
import { getRegistry, json, indexMeta } from "@/lib/server/data";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const registry = await getRegistry();
  const q = new URL(req.url).searchParams;
  const protocol = q.get("protocol");
  const token = q.get("token")?.toLowerCase();
  const kind = q.get("kind");
  // trial-named and tiny vaults are left out unless all=1 (same rule as the site lists)
  const all = q.get("all") === "1";
  const markets = registry.markets.filter(
    (m) =>
      (!protocol || m.protocolId === protocol) &&
      (!kind || m.kind === kind) &&
      (all || !minorVault(m, registry.block)) &&
      (!token || m.tokens.some((t) => t.toLowerCase() === token) || m.shareToken?.toLowerCase() === token),
  );
  return json({ ...indexMeta(registry), count: markets.length, markets }, { cache: "short" });
}
