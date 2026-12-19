import { getAddress, isAddress, zeroAddress, type Address, type Hex } from "viem";
import { GUARD_ACTIONS, checkGuardInput, coreToken, guardTxs, lltvBps, readGuards, type GuardAction } from "@netrona/sdk";
import { apiError, getRegistry, json, shared } from "@/lib/server/data";
import { rpc } from "@/lib/server/rpc";
import { featureContracts, featureOff, originOk, parseAmount, readBody } from "@/lib/server/features";
import { flags } from "@/lib/config";

export const runtime = "nodejs";
export const maxDuration = 30;

/** Morpho markets a guard can watch: a real oracle, a liquidation LTV, and listed loan and collateral tokens. */
async function guardableMarkets() {
  const reg = await getRegistry();
  return reg.markets
    .filter((m) => m.kind === "morpho-market")
    .filter((m) => String(m.params.oracle ?? zeroAddress) !== zeroAddress && BigInt(String(m.params.lltv ?? "0")) > 0n)
    .filter((m) => coreToken(String(m.params.loanToken)) && coreToken(String(m.params.collateralToken)))
    .map((m) => {
      const loan = coreToken(String(m.params.loanToken))!;
      const coll = coreToken(String(m.params.collateralToken))!;
      return { id: m.id as Hex, name: m.name ?? `${coll.symbol} / ${loan.symbol}`, lltvBps: lltvBps(String(m.params.lltv)), loanToken: { address: loan.address, symbol: loan.symbol, decimals: loan.decimals }, collateralToken: { address: coll.address, symbol: coll.symbol, decimals: coll.decimals }, borrowed: m.state.totalBorrowAssets ?? "0" };
    })
    .sort((a, b) => Number(BigInt(b.borrowed) / 10n ** BigInt(b.loanToken.decimals)) - Number(BigInt(a.borrowed) / 10n ** BigInt(a.loanToken.decimals)));
}

/** GET ?owner= -> guardable markets and, with an owner, that owner's guards with live LTV and run history. */
export async function GET(req: Request) {
  const off = featureOff(flags.positionGuard);
  if (off) return off;
  const fc = featureContracts();
  const markets = await guardableMarkets();
  const owner = new URL(req.url).searchParams.get("owner");
  if (!fc.positionGuard) return json({ deployed: false, markets, guards: [] }, { cache: "short" });
  if (!owner) return json({ deployed: true, guard: fc.positionGuard, markets, guards: [] }, { cache: "short" });
  if (!isAddress(owner)) return apiError(400, "bad_owner", "owner must be an address.");
  try {
    const reg = await getRegistry();
    const guards = await shared(`guards:${owner.toLowerCase()}`, 10_000, () => readGuards(rpc(), fc, reg, getAddress(owner)));
    return json({ deployed: true, guard: fc.positionGuard, markets, guards }, { cache: "none" });
  } catch (e) {
    console.error("[guard]", (e as Error).message);
    return apiError(503, "chain_unavailable", "Guards could not be read from the chain. Try again shortly.");
  }
}

/**
 * POST { marketId, action, triggerLtvBps, targetLtvBps, cooldownMinutes, expiryDays, maxPerRun, budget, feed?, maxFeedAgeSeconds? }
 * -> the two transactions to sign: exact approval of the budget, then createGuard. Nothing is signed or sent here.
 */
export async function POST(req: Request) {
  const off = featureOff(flags.positionGuard);
  if (off) return off;
  if (!originOk(req)) return apiError(403, "forbidden", "Guards can only be prepared from this site.");
  const fc = featureContracts();
  if (!fc.positionGuard) return apiError(503, "not_deployed", "Position Guard is not deployed on this network yet.");
  const b = await readBody(req);
  if (!b) return apiError(400, "bad_json", "Body must be a JSON object.");
  const market = (await guardableMarkets()).find((m) => typeof b.marketId === "string" && m.id.toLowerCase() === b.marketId.toLowerCase());
  if (!market) return apiError(400, "bad_market", "Pick a Morpho market from the list.");
  if (!GUARD_ACTIONS.includes(b.action as GuardAction)) return apiError(400, "bad_action", "Action must be add-collateral or repay.");
  const action = b.action as GuardAction;
  const spend = action === "repay" ? market.loanToken : market.collateralToken;
  const maxPerRun = parseAmount(b.maxPerRun, spend.decimals);
  const budget = parseAmount(b.budget, spend.decimals);
  if (maxPerRun === null || budget === null) return apiError(400, "bad_amount", `Amounts must be plain numbers of ${spend.symbol}.`);
  const feed = typeof b.feed === "string" && b.feed ? b.feed : undefined;
  if (feed && !isAddress(feed)) return apiError(400, "bad_feed", "The price feed must be an address.");
  const days = Number(b.expiryDays);
  if (!(days > 0 && days <= 365)) return apiError(400, "bad_expiry", "The guard must end within 365 days.");
  const input = {
    marketId: market.id,
    action,
    triggerLtvBps: Number(b.triggerLtvBps),
    targetLtvBps: Number(b.targetLtvBps),
    cooldownSeconds: Math.round(Number(b.cooldownMinutes) * 60),
    expiry: Math.floor(Date.now() / 1000) + Math.round(days * 86_400),
    maxPerRun,
    budget,
    feed: feed ? (getAddress(feed) as Address) : undefined,
    maxFeedAgeSeconds: b.maxFeedAgeSeconds === undefined ? undefined : Number(b.maxFeedAgeSeconds),
  };
  const check = checkGuardInput(input, BigInt(market.lltvBps) * 10n ** 14n);
  if (!check.ok) return json({ ok: false, errors: check.errors }, { status: 422 });
  return json({ ok: true, market, spend, txs: guardTxs(fc, input, spend.address) }, { cache: "none" });
}
