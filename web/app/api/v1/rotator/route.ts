import { getAddress, isAddress, type Address } from "viem";
import { CURATED_VAULTS, checkRotatorInput, erc20Abi, rankVaults, readRotatorRules, rotatorTxs } from "@netrona/sdk";
import { apiError, json, shared } from "@/lib/server/data";
import { rpc } from "@/lib/server/rpc";
import { featureContracts, featureOff, history, originOk, readBody } from "@/lib/server/features";
import { flags } from "@/lib/config";

export const runtime = "nodejs";
export const maxDuration = 30;

/** Curated vaults ranked by the yield their share price shows over the last `days` (from the daily history). */
function ranked(days: number) {
  const h = history();
  const vaults = (h.vaults.length ? h.vaults : CURATED_VAULTS.vaults.map((v) => ({ address: v.address as Address, name: v.name ?? "Vault", asset: "" as Address })));
  return { builtAt: h.builtAt, vaults: rankVaults(h, vaults, days).map((r) => ({ ...r, asset: vaults.find((v) => v.address.toLowerCase() === r.vault.toLowerCase())?.asset })) };
}

/** GET ?owner=&days= -> ranked curated vaults, and with an owner, that owner's rules and moves. */
export async function GET(req: Request) {
  const off = featureOff(flags.yieldRotator);
  if (off) return off;
  const url = new URL(req.url);
  const days = Math.min(30, Math.max(1, Math.floor(Number(url.searchParams.get("days") ?? 7)) || 7));
  const fc = featureContracts();
  const r = ranked(days);
  const owner = url.searchParams.get("owner");
  if (!fc.yieldRotator || !owner) return json({ deployed: Boolean(fc.yieldRotator), rotator: fc.yieldRotator ?? null, ...r, rules: [] }, { cache: "short" });
  if (!isAddress(owner)) return apiError(400, "bad_owner", "owner must be an address.");
  try {
    const rules = await shared(`rotator:${owner.toLowerCase()}`, 10_000, () => readRotatorRules(rpc(), fc, getAddress(owner)));
    return json({ deployed: true, rotator: fc.yieldRotator, ...r, rules }, { cache: "none" });
  } catch (e) {
    console.error("[rotator]", (e as Error).message);
    return apiError(503, "chain_unavailable", "Rules could not be read from the chain. Try again shortly.");
  }
}

/**
 * POST { owner, vault, minGapBps, maxLossBps, cooldownHours, expiryDays, maxGasGwei } -> exact approval of the owner's
 * current share balance, then createRule. The owner is needed only to read that balance.
 */
export async function POST(req: Request) {
  const off = featureOff(flags.yieldRotator);
  if (off) return off;
  if (!originOk(req)) return apiError(403, "forbidden", "Rules can only be prepared from this site.");
  const fc = featureContracts();
  if (!fc.yieldRotator) return apiError(503, "not_deployed", "Yield Rotator is not deployed on this network yet.");
  const b = await readBody(req);
  if (!b) return apiError(400, "bad_json", "Body must be a JSON object.");
  if (typeof b.owner !== "string" || !isAddress(b.owner)) return apiError(400, "bad_owner", "owner must be the wallet that will sign.");
  const vault = typeof b.vault === "string" ? CURATED_VAULTS.vaults.find((v) => v.address.toLowerCase() === b.vault!.toString().toLowerCase()) : undefined;
  if (!vault) return apiError(400, "bad_vault", "Pick a vault on Netrona's curated list.");
  const gwei = Number(b.maxGasGwei);
  if (!(gwei > 0 && gwei <= 10_000)) return apiError(400, "bad_gas", "Set a gas price ceiling between 0 and 10,000 gwei.");
  const days = Number(b.expiryDays);
  if (!(days > 0 && days <= 365)) return apiError(400, "bad_expiry", "The rule must end within 365 days.");
  let shares: bigint;
  try {
    shares = await rpc().readContract({ address: getAddress(vault.address), abi: erc20Abi, functionName: "balanceOf", args: [getAddress(b.owner)] });
  } catch {
    return apiError(503, "chain_unavailable", "Your share balance could not be read. Try again shortly.");
  }
  const input = {
    current: getAddress(vault.address),
    shares,
    minGapBps: Number(b.minGapBps),
    maxLossBps: Number(b.maxLossBps ?? 10),
    cooldownSeconds: Math.round(Number(b.cooldownHours) * 3_600),
    expiry: Math.floor(Date.now() / 1000) + Math.round(days * 86_400),
    maxGasPriceWei: BigInt(Math.round(gwei * 1e9)),
  };
  const errors = checkRotatorInput(input);
  if (errors.length) return json({ ok: false, errors }, { status: 422 });
  return json({ ok: true, shares, txs: rotatorTxs(fc, input) }, { cache: "none" });
}
