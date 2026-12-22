import { getAddress, isAddress } from "viem";
import { COIN_LOCK_NTR, CORE_TOKENS, checkPonsCoin, ntrLockAbi } from "@netrona/sdk";
import { apiError, json, shared } from "@/lib/server/data";
import { featureOff } from "@/lib/server/features";
import { ntrContracts } from "@/lib/server/ntr";
import { rpc } from "@/lib/server/rpc";
import { flags } from "@/lib/config";

export const runtime = "nodejs";

/** GET /api/v1/ntr/coin?address=0x… : can this coin be opened on Netrona, how much NTR is locked for it, how much it needs. */
export async function GET(req: Request) {
  const c = ntrContracts();
  const off = featureOff(flags.ntr && !!c.ntrLock);
  if (off) return off;
  const raw = new URL(req.url).searchParams.get("address") ?? "";
  if (!isAddress(raw)) return apiError(400, "bad_address", "Enter the coin's contract address.");
  const token = getAddress(raw);
  try {
    const [check, locked] = await Promise.all([
      shared(`ntr-coin:${token}`, 15_000, () => checkPonsCoin(rpc(), token)),
      // never cached: the page asks again right after a lock is mined
      rpc().readContract({ address: c.ntrLock!, abi: ntrLockAbi, functionName: "activeOf", args: [token] }),
    ]);
    return json({ address: token, listed: CORE_TOKENS.some((t) => t.address.toLowerCase() === token.toLowerCase()), ...check, locked, needed: COIN_LOCK_NTR });
  } catch (e) {
    console.error("[ntr/coin]", (e as Error).message);
    return apiError(503, "chain_unavailable", "The coin could not be read from the chain. Try again shortly.");
  }
}
