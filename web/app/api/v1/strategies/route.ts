import { getAddress, isAddress } from "viem";
import { STRATEGY_MAX_FEE_BPS, coreToken, readLocks, createStrategyTx, followTxs, leaveTx, readListings, readStrategies, strategyCandidates, strategyShape } from "@netrona/sdk";
import { apiError, deployment, getRegistry, json, shared } from "@/lib/server/data";
import { rpc } from "@/lib/server/rpc";
import { featureContracts, featureOff, originOk, parseAmount, readBody } from "@/lib/server/features";
import { ntrContracts, ntrToken } from "@/lib/server/ntr";
import { flags } from "@/lib/config";

export const runtime = "nodejs";
export const maxDuration = 30;

async function load() {
  const fc = featureContracts();
  const dep = deployment();
  const reg = await getRegistry();
  const [vaults, listings] = await Promise.all([
    fc.strategyFactory ? shared("strategies", 15_000, () => readStrategies(rpc(), fc)) : Promise.resolve([]),
    dep?.registry ? shared("marketplace", 15_000, () => readListings(rpc(), dep, reg)).then((r) => r.listings) : Promise.resolve([]),
  ]);
  return { fc, reg, vaults, listings };
}

/** GET -> strategy vaults (live totals from chain) and published workflows that can become one. */
export async function GET() {
  const off = featureOff(flags.strategyVaults);
  if (off) return off;
  try {
    const { fc, reg, vaults, listings } = await load();
    const taken = new Set(vaults.map((v) => v.workflowId));
    const candidates = strategyCandidates(listings, reg)
      .filter((c) => !taken.has(c.listing.id))
      .map((c) => ({ id: c.listing.id, author: c.listing.author, name: c.listing.spec.name, shape: c.shape }));
    // what each author has locked behind their own vault, in NTR
    const nc = ntrToken() ? ntrContracts() : null;
    const bonds = nc?.ntrLock ? await shared("strategy-bonds", 15_000, async () => Object.fromEntries((await readLocks(rpc(), nc, vaults.map((v) => ({ subject: v.vault, account: v.creator })))).map((l, i) => [vaults[i]!.vault, l.active]))) : null;
    return json({ bonds, deployed: Boolean(fc.strategyFactory), factory: fc.strategyFactory ?? null, maxFeeBps: STRATEGY_MAX_FEE_BPS, vaults, candidates }, { cache: "short" });
  } catch (e) {
    console.error("[strategies]", (e as Error).message);
    return apiError(503, "chain_unavailable", "Strategy vaults could not be read from the chain. Try again shortly.");
  }
}

/**
 * POST { kind: "create", workflowId, feeBps, name, symbol }
 *    | { kind: "follow", vault, amount, receiver }
 *    | { kind: "leave", vault, shares, owner }
 * -> the transactions to sign. Follow approves exactly the deposit. Nothing is signed or sent here.
 */
export async function POST(req: Request) {
  const off = featureOff(flags.strategyVaults);
  if (off) return off;
  if (!originOk(req)) return apiError(403, "forbidden", "Strategy transactions can only be prepared from this site.");
  const b = await readBody(req);
  if (!b) return apiError(400, "bad_json", "Body must be a JSON object.");
  let ctx: Awaited<ReturnType<typeof load>>;
  try {
    ctx = await load();
  } catch {
    return apiError(503, "chain_unavailable", "Strategy vaults could not be read from the chain. Try again shortly.");
  }
  const { fc, reg, vaults, listings } = ctx;
  if (!fc.strategyFactory) return apiError(503, "not_deployed", "Strategy Vaults are not deployed on this network yet.");

  if (b.kind === "create") {
    const listing = listings.find((l) => l.id === Number(b.workflowId));
    if (!listing) return apiError(400, "bad_workflow", "Pick a published workflow.");
    if (vaults.some((v) => v.workflowId === listing.id)) return apiError(409, "exists", "This workflow already has a strategy vault.");
    const shape = strategyShape(listing.spec, reg);
    if (!shape.ok) return json({ ok: false, errors: [shape.reason] }, { status: 422 });
    const feeBps = Number(b.feeBps);
    if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps > STRATEGY_MAX_FEE_BPS) return apiError(400, "bad_fee", `The fee must be between 0% and ${STRATEGY_MAX_FEE_BPS / 100}% of gains.`);
    const clean = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/[^\w .-]/g, "").trim().slice(0, n) : "");
    const name = clean(b.name, 40) || `Netrona ${listing.spec.name}`.slice(0, 40);
    const symbol = (clean(b.symbol, 12) || `nx${listing.id}`).replace(/\s/g, "");
    return json({ ok: true, author: listing.author, shape, txs: [createStrategyTx(fc, listing.id, shape, feeBps, name, symbol)] }, { cache: "none" });
  }

  const v = typeof b.vault === "string" ? vaults.find((x) => x.vault.toLowerCase() === b.vault!.toString().toLowerCase()) : undefined;
  if (b.kind === "follow") {
    if (!v) return apiError(400, "bad_vault", "Pick a strategy vault made by Netrona's factory.");
    if (typeof b.receiver !== "string" || !isAddress(b.receiver)) return apiError(400, "bad_receiver", "receiver must be the wallet that will sign.");
    const dec = coreToken(v.asset)?.decimals ?? v.decimals - 6;
    const amount = parseAmount(b.amount, dec);
    if (!amount) return apiError(400, "bad_amount", "Enter an amount above zero.");
    return json({ ok: true, txs: followTxs(v.vault, v.asset, amount, getAddress(b.receiver)) }, { cache: "none" });
  }
  if (b.kind === "leave") {
    if (!v) return apiError(400, "bad_vault", "Pick a strategy vault made by Netrona's factory.");
    if (typeof b.owner !== "string" || !isAddress(b.owner)) return apiError(400, "bad_owner", "owner must be the wallet that will sign.");
    if (typeof b.shares !== "string" || !/^\d{1,78}$/.test(b.shares) || BigInt(b.shares) === 0n) return apiError(400, "bad_shares", "shares must be a whole number of share units.");
    return json({ ok: true, txs: [leaveTx(v.vault, BigInt(b.shares), getAddress(b.owner))] }, { cache: "none" });
  }
  return apiError(400, "bad_kind", "kind must be create, follow or leave.");
}
