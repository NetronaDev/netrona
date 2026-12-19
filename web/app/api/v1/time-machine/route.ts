import { MAX_SHARE_CODE, backtest, decodeShare, isCuratedVault, netronaRouterAbi, validateWorkflow } from "@netrona/sdk";
import { apiError, deployment, getRegistry, json, shared } from "@/lib/server/data";
import { rpc } from "@/lib/server/rpc";
import { featureOff, history, originOk, rateLimit, clientIp, readBody } from "@/lib/server/features";
import { flags } from "@/lib/config";

export const runtime = "nodejs";

/** Netrona fee charged once on the input, read from the router; zero while NetronaRouter is not deployed on this network. */
async function routerFeeBps(): Promise<number> {
  const dep = deployment();
  if (!dep?.router) return 0;
  return shared("router-fee", 300_000, async () => Number(await rpc().readContract({ address: dep.router, abi: netronaRouterAbi, functionName: "feeBps" })));
}

/** GET -> what the history covers: days, vaults, price sources and how it was built. */
export async function GET() {
  const off = featureOff(flags.timeMachine);
  if (off) return off;
  const h = history();
  return json(
    {
      chainId: h.chainId,
      builtAt: h.builtAt,
      from: h.days[0]?.date ?? null,
      to: h.days.at(-1)?.date ?? null,
      days: h.days.length,
      vaults: h.vaults,
      priceSources: h.priceSources,
      method: h.method,
      routerFeeBps: await routerFeeBps().catch(() => null),
    },
    { cache: "short" },
  );
}

/** POST { workflow } or { w: share code }, optional from (YYYY-MM-DD) -> the backtest with its assumptions. Pure math, no chain calls. */
export async function POST(req: Request) {
  const off = featureOff(flags.timeMachine);
  if (off) return off;
  if (!originOk(req)) return apiError(403, "forbidden", "Runs can only be started from this site.");
  const limit = rateLimit(`tm:${clientIp(req)}`, 30, 60_000);
  if (!limit.ok) return apiError(429, "rate_limited", `Too many runs. Try again in ${limit.retryAfter}s.`);
  const b = await readBody(req);
  if (!b) return apiError(400, "bad_json", "Body must be a JSON object.");
  let wf: unknown = b.workflow;
  if (typeof b.w === "string") {
    if (b.w.length > MAX_SHARE_CODE) return apiError(400, "bad_code", "That share code is too long.");
    try {
      wf = decodeShare(b.w);
    } catch {
      return apiError(400, "bad_code", "That share code could not be read.");
    }
  }
  const reg = await getRegistry();
  const v = validateWorkflow(wf, reg);
  if (!v.spec || v.issues.some((i) => i.level === "error")) return json({ ok: false, issues: v.issues }, { status: 422 });
  if (v.spec.branches.some((br) => br.steps.some((s) => (s.action === "deposit" || s.action === "withdraw") && !isCuratedVault(s.vault)))) {
    return apiError(422, "off_list_vault", "Time Machine runs only workflows that use Netrona's curated vaults.");
  }
  const from = typeof b.from === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.from) ? b.from : undefined;
  let fee: number;
  try {
    fee = await routerFeeBps();
  } catch {
    return apiError(503, "chain_unavailable", "The Netrona fee could not be read from the chain. Try again shortly.");
  }
  const r = backtest(v.spec, history(), reg, { from, routerFeeBps: fee });
  return json(r, { status: r.ok ? 200 : 422, cache: "none" });
}
