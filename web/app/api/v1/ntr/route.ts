import { getAddress, isAddress } from "viem";
import { API_PER_MINUTE, COIN_LOCK_NTR, FEATURED, NTR_UNIT, ORDER_CHECK_SEC, ORDER_SLOTS, PASS_NTR, RPC_PER_MINUTE, SAY_PER_DAY, coreToken, ntrAccess, readLocksOf, readNtrSupply } from "@netrona/sdk";
import { apiError, deployment, json, shared } from "@/lib/server/data";
import { featureOff } from "@/lib/server/features";
import { heldBy, keysOn, ntrContracts, ntrToken } from "@/lib/server/ntr";
import { rpc } from "@/lib/server/rpc";
import { flags } from "@/lib/config";

export const runtime = "nodejs";

/**
 * GET /api/v1/ntr : the NTR token, its supply and fees read from the chain, the limits a balance opens and the
 * contracts that use it. With ?address=0x… also what that wallet holds and what it opens right now.
 */
export async function GET(req: Request) {
  const off = featureOff(flags.ntr && !!ntrToken());
  if (off) return off;
  const token = ntrToken()!;
  const c = ntrContracts();
  const raw = new URL(req.url).searchParams.get("address");
  if (raw && !isAddress(raw)) return apiError(400, "bad_address", "address must be a wallet address.");
  const wallet = raw ? getAddress(raw) : null;
  try {
    const [supply, held, locks] = await Promise.all([
      shared("ntr-supply", 30_000, () => readNtrSupply(rpc(), token, c, deployment())),
      wallet ? heldBy(wallet, 1_000) : null, // the page asks again right after a transaction
      wallet && c.ntrLock ? readLocksOf(rpc(), c, wallet) : [],
    ]);
    if (wallet && held === null) return apiError(503, "chain_unavailable", "The NTR balance could not be read from the chain. Try again shortly.");
    return json(
      {
        chainId: 4663,
        token,
        contracts: { lock: c.ntrLock ?? null, workflowPay: c.workflowPay ?? null, feeBurner: c.feeBurner ?? null },
        supply,
        unit: NTR_UNIT,
        pass: { ntr: PASS_NTR, orderCheckSec: ORDER_CHECK_SEC },
        limits: { orders: ORDER_SLOTS, sayPerDay: SAY_PER_DAY, apiPerMinute: API_PER_MINUTE, rpcPerMinute: RPC_PER_MINUTE, featured: FEATURED, coinLock: COIN_LOCK_NTR },
        keys: keysOn(),
        wallet: wallet ? { address: wallet, balance: held, ...ntrAccess(held), locks: locks.map((l) => ({ ...l, symbol: coreToken(l.subject)?.symbol ?? null })) } : null,
      },
      { cache: wallet ? "none" : "short" },
    );
  } catch (e) {
    console.error("[ntr]", (e as Error).message);
    return apiError(503, "chain_unavailable", "NTR could not be read from the chain. Try again shortly.");
  }
}
