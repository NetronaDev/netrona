import { getAddress, isAddress } from "viem";
import { readPositions } from "@netrona/sdk";
import { apiError, json, getRegistry, shared } from "@/lib/server/data";
import { rpc } from "@/lib/server/rpc";

export const runtime = "nodejs";

export async function GET(_req: Request, ctx: { params: Promise<{ address: string }> }) {
  const registry = await getRegistry();
  const { address } = await ctx.params;
  if (!isAddress(address)) return apiError(400, "bad_address", "Not an address.");
  const user = getAddress(address);
  try {
    const r = await shared(`pos:${user}`, 5_000, () => readPositions(rpc(), registry, user));
    return json(r);
  } catch (e) {
    console.error("[positions]", (e as Error).message);
    return apiError(503, "chain_unavailable", "Positions could not be read from the chain. Try again shortly.");
  }
}
