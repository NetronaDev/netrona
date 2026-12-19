import { getAddress, isAddress, zeroAddress, type Address } from "viem";
import { coreToken, readRouterRuns, tokenLabel, type Registry } from "@netrona/sdk";
import { apiError, deployment, getRegistry, json, shared } from "@/lib/server/data";
import { rpc } from "@/lib/server/rpc";

export const runtime = "nodejs";

function token(reg: Registry, a: Address) {
  const decimals = a.toLowerCase() === zeroAddress ? 18 : (coreToken(a)?.decimals ?? reg.markets.find((m) => m.shareToken?.toLowerCase() === a.toLowerCase())?.decimals ?? null);
  return { address: a, symbol: tokenLabel(reg, a), decimals };
}

/** Plans one address ran through the Netrona router, newest first, straight from the router's logs on chain. */
export async function GET(_req: Request, ctx: { params: Promise<{ address: string }> }) {
  const { address } = await ctx.params;
  if (!isAddress(address)) return apiError(400, "bad_address", "Not an address.");
  const user = getAddress(address);
  const dep = deployment();
  if (!dep || dep.startBlock === undefined) return json({ available: false, runs: [] });
  const registry = await getRegistry();
  try {
    const r = await shared(`history:${user}`, 10_000, () => readRouterRuns(rpc(), dep.router, user, BigInt(dep.startBlock!)));
    return json({
      available: true,
      router: dep.router,
      head: r.head.toString(),
      runs: r.runs.map((x) => ({
        tx: x.tx,
        block: x.block.toString(),
        time: x.time ?? null,
        steps: x.steps,
        in: { ...token(registry, x.tokenIn), amount: x.amountIn.toString() },
        out: { ...token(registry, x.tokenOut), amount: x.amountOut.toString() },
        fee: x.fee.toString(),
      })),
    });
  } catch (e) {
    console.error("[history]", (e as Error).message);
    return apiError(503, "chain_unavailable", "History could not be read from the chain. Try again shortly.");
  }
}
