import { getAddress, isAddress } from "viem";
import { orderCheckSec, hasPass, passMissing } from "@netrona/sdk";
import { apiError, json } from "@/lib/server/data";
import { featureOff } from "@/lib/server/features";
import { heldBy, ntrToken } from "@/lib/server/ntr";
import { flags } from "@/lib/config";

export const runtime = "nodejs";

/** GET /api/v1/ntr/pass?address=0x… : whether a wallet's NTR balance opens Netrona Pass. One balanceOf read, at most a minute old. */
export async function GET(req: Request) {
  const off = featureOff(flags.ntr && !!ntrToken());
  if (off) return off;
  const raw = new URL(req.url).searchParams.get("address");
  if (!raw || !isAddress(raw)) return apiError(400, "bad_address", "address must be a wallet address.");
  const held = await heldBy(raw);
  if (held === null) return apiError(503, "chain_unavailable", "The NTR balance could not be read from the chain. Try again shortly.");
  return json({ address: getAddress(raw), open: hasPass(held), balance: held, missing: passMissing(held), orderCheckSec: orderCheckSec(held) }, { cache: "none" });
}
