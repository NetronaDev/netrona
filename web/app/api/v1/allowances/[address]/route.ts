import { getAddress, isAddress } from "viem";
import { readAllowances, searchAllowances, type Allowance } from "@netrona/sdk";
import { apiError, json, getRegistry, shared } from "@/lib/server/data";
import { clientIp, featureOff, rateLimit } from "@/lib/server/features";
import { approvalTokens, contractNames, knownApprovals } from "@/lib/server/wallet-tools";
import { rpc } from "@/lib/server/rpc";
import { flags } from "@/lib/config";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * GET /api/v1/allowances/{address} : approvals above zero held by Netrona's and the protocols' contracts on the listed
 * tokens and curated vault shares, plus which of those tokens the wallet holds.
 * With ?token={address} : every spender that can still spend that one token, found in the wallet's approval history.
 */
export async function GET(req: Request, ctx: { params: Promise<{ address: string }> }) {
  const off = featureOff(flags.allowances);
  if (off) return off;
  const { address } = await ctx.params;
  if (!isAddress(address)) return apiError(400, "bad_address", "Not an address.");
  if (!rateLimit(`allowances:${clientIp(req)}`, 90, 60_000).ok) return apiError(429, "rate_limited", "Too many requests. Wait a minute and try again.");
  const owner = getAddress(address);
  const registry = await getRegistry();
  const tokens = approvalTokens(registry);
  const meta = new Map(tokens.map((t) => [t.address.toLowerCase(), t]));
  const names = contractNames(registry);
  const rows = (list: Allowance[]) => list.map((a) => ({ ...a, symbol: meta.get(a.token.toLowerCase())!.symbol, decimals: meta.get(a.token.toLowerCase())!.decimals, spenderName: names.get(a.spender.toLowerCase()) ?? null }));
  const one = new URL(req.url).searchParams.get("token");
  if (one && !meta.has(one.toLowerCase())) return apiError(400, "bad_token", "That token is not one Netrona lists.");
  try {
    if (one) {
      const token = meta.get(one.toLowerCase())!.address;
      const found = await shared(`allow:${owner}:${token}`, 30_000, () => searchAllowances(rpc(), token, owner));
      return json({ allowances: rows(found) });
    }
    const addresses = tokens.map((t) => t.address);
    const r = await shared(`allow:${owner}`, 5_000, () => readAllowances(rpc(), addresses, knownApprovals(registry, addresses), owner));
    return json({ block: r.block, checked: tokens.length, held: r.held.map((t) => ({ token: t, symbol: meta.get(t.toLowerCase())!.symbol })), allowances: rows(r.allowances) });
  } catch (e) {
    console.error("[allowances]", (e as Error).message);
    return apiError(503, "chain_unavailable", "Approvals could not be read from the chain. Try again shortly.");
  }
}
