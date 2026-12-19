import { getAddress, isAddress, parseUnits, zeroAddress, type Address } from "viem";
import { CORE_TOKENS, coreToken, findPaths, quoteEdge, tokenBySymbol, type Edge } from "@netrona/sdk";
import { apiError, json, protocolGraph, getRegistry, shared } from "@/lib/server/data";
import { rpc } from "@/lib/server/rpc";

export const runtime = "nodejs";

const tok = (s: string | null): Address | undefined => {
  if (!s) return undefined;
  if (s.toUpperCase() === "ETH") return zeroAddress;
  if (isAddress(s)) return getAddress(s);
  return tokenBySymbol(s)?.address;
};

/** GET /api/v1/routes?from=USDG&to=TSLA&amount=100 : every executable path, each quoted on chain. */
export async function GET(req: Request) {
  const registry = await getRegistry();
  const q = new URL(req.url).searchParams;
  // The bare URL (as a link or a crawler opens it) answers with how to ask, not an error
  if (!q.has("from") && !q.has("to")) {
    return json(
      {
        usage: "GET /api/v1/routes?from=<symbol or address>&to=<symbol or address>&amount=<decimal>",
        params: { from: "token in, a listed symbol (USDG, ETH, TSLA) or address", to: "token out", amount: "amount in, decimal, default 1" },
        example: "/api/v1/routes?from=USDG&to=TSLA&amount=100",
        tokens: CORE_TOKENS.map((t) => t.symbol),
      },
      { cache: "short" },
    );
  }
  const from = tok(q.get("from"));
  const to = tok(q.get("to"));
  if (!from || !to) return apiError(400, "bad_token", "Use a listed symbol or a token address for from and to.");
  const dec = from === zeroAddress ? 18 : coreToken(from)?.decimals ?? 18;
  let amountIn: bigint;
  try {
    amountIn = parseUnits(q.get("amount") ?? "1", dec);
  } catch {
    return apiError(400, "bad_amount", "Amount must be a decimal number, e.g. 100.5");
  }
  const paths = findPaths(protocolGraph(registry), from, to, { maxHops: 2, limit: 16, actions: ["swap"] });
  if (!paths.length) return json({ from, to, amountIn, routes: [], best: null, reason: "No executable path between these tokens." });
  try {
    const result = await shared(`routes:${from}:${to}:${amountIn}`, 8_000, async () => {
      const client = rpc();
      const quoted = await Promise.all(
        paths.map(async (path: Edge[]) => {
          let amt = amountIn;
          const legs: Array<{ edge: Edge; amountIn: bigint; amountOut: bigint; fee?: unknown }> = [];
          try {
            for (const e of path) {
              const { q: qq } = await quoteEdge(client, registry, e, amt);
              legs.push({ edge: e, amountIn: amt, amountOut: qq.amountOut, fee: qq.protocolFee });
              amt = qq.amountOut;
            }
            return { legs, amountOut: amt, ok: true as const };
          } catch (err) {
            return { legs, amountOut: 0n, ok: false as const, error: (err as Error).message.slice(0, 160) };
          }
        }),
      );
      quoted.sort((a, b) => (b.amountOut > a.amountOut ? 1 : b.amountOut < a.amountOut ? -1 : 0));
      const block = await client.getBlockNumber();
      return { block, quoted };
    });
    return json({ from, to, amountIn, block: result.block, routes: result.quoted, best: result.quoted.find((r) => r.ok && r.amountOut > 0n) ?? null });
  } catch (e) {
    console.error("[routes]", (e as Error).message);
    return apiError(503, "chain_unavailable", "The chain could not be read. Try again shortly.");
  }
}
