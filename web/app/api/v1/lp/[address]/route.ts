import { getAddress, isAddress, zeroAddress, type Address, type PublicClient } from "viem";
import { IS_TESTNET, coreToken, erc20Abi, readLpPositions } from "@netrona/sdk";
import { apiError, json, shared } from "@/lib/server/data";
import { rpc } from "@/lib/server/rpc";

export const runtime = "nodejs";
export const maxDuration = 30;

/** GET /api/v1/lp/0x… : open Uniswap V3 and V4 positions of an address, with amounts at the current price and uncollected fees. */
export async function GET(_req: Request, ctx: { params: Promise<{ address: string }> }) {
  const { address } = await ctx.params;
  if (!isAddress(address)) return apiError(400, "bad_address", "Not an address.");
  if (IS_TESTNET) return json({ positions: [], failed: [] });
  const user = getAddress(address);
  try {
    const r = await shared(`lp:${user}`, 5_000, async () => {
      const lp = await readLpPositions(rpc(), user);
      return { ...lp, tokens: await tokenMeta(rpc(), [...new Set(lp.positions.flatMap((p) => [p.token0, p.token1]))] as Address[]) };
    });
    if (r.failed.length && !r.positions.length) return apiError(503, "chain_unavailable", "Liquidity positions could not be read from the chain. Try again shortly.");
    return json(r);
  } catch (e) {
    console.error("[lp]", (e as Error).message);
    return apiError(503, "chain_unavailable", "Liquidity positions could not be read from the chain. Try again shortly.");
  }
}

/** Symbol and decimals of each position token: native ETH, the core list, or read from the token itself. */
async function tokenMeta(client: PublicClient, list: Address[]) {
  const rest = list.filter((a) => a !== zeroAddress && !coreToken(a));
  const read = rest.length
    ? await client.multicall({ contracts: rest.flatMap((a) => [{ address: a, abi: erc20Abi, functionName: "symbol" } as const, { address: a, abi: erc20Abi, functionName: "decimals" } as const]) })
    : [];
  return list.map((a) => {
    if (a === zeroAddress) return { address: a, symbol: "ETH", decimals: 18 };
    const c = coreToken(a);
    if (c) return { address: a, symbol: c.symbol, decimals: c.decimals };
    const i = rest.indexOf(a);
    const sym = read[2 * i]?.result;
    const dec = read[2 * i + 1]?.result;
    // A token whose decimals cannot be read is left out, so the page shows its address instead of a wrong amount.
    return typeof dec === "number" ? { address: a, symbol: typeof sym === "string" && /^[ -~]{1,16}$/.test(sym) ? sym : `${a.slice(0, 6)}…`, decimals: dec } : null;
  }).filter(Boolean);
}
