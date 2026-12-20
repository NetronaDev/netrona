import { apiError, getRegistry, indexMeta, json } from "@/lib/server/data";
import { pairDetail } from "@/lib/server/graph";

export const dynamic = "force-dynamic";

const NODE = /^(t:0x[0-9a-f]{40}|pos:[a-z0-9-]{1,40})$/;

/** GET /api/v1/graph/pair?a=<node>&b=<node> : the markets behind one line of the protocol map, deepest first. */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const a = (q.get("a") ?? "").toLowerCase();
  const b = (q.get("b") ?? "").toLowerCase();
  if (!NODE.test(a) || !NODE.test(b) || a === b) return apiError(400, "bad_pair", "Give two different map nodes as a and b, like t:0x… or pos:morpho-blue.");
  const registry = await getRegistry();
  return json({ ...indexMeta(registry), a, b, markets: pairDetail(registry, a, b) }, { cache: "short" });
}
