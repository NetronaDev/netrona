import { getAddress, isAddress } from "viem";
import { PlanError, describePlan, planWorkflow, simulatePlan, validateWorkflow } from "@netrona/sdk";
import { apiError, deployment, json, protocolGraph, getRegistry } from "@/lib/server/data";
import { rpc } from "@/lib/server/rpc";
import { flags } from "@/lib/config";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * POST { workflow, user, simulate = true } -> execution plan (quotes, minimums, fees, approvals, transactions)
 * plus a simulation of every transaction from the user's address. Nothing is signed or sent here.
 */
export async function POST(req: Request) {
  const registry = await getRegistry();
  let body: { workflow?: unknown; user?: string; simulate?: boolean };
  try {
    body = await req.json();
  } catch {
    return apiError(400, "bad_json", "Body must be JSON: { workflow, user }");
  }
  if (!body.user || !isAddress(body.user)) return apiError(400, "bad_user", "user must be the wallet address that will sign.");
  const v = validateWorkflow(body.workflow, registry, { automation: flags.automation });
  if (!v.ok || !v.spec) return json({ ok: false, issues: v.issues }, { status: 422 });
  const client = rpc();
  try {
    const plan = await planWorkflow(client, registry, v.spec, { user: getAddress(body.user), deployment: deployment(), graph: protocolGraph(registry) });
    const simulation = body.simulate === false ? null : await simulatePlan(client, plan);
    return json({ ok: true, issues: v.issues, plan, simulation, summary: describePlan(registry, plan) });
  } catch (e) {
    if (e instanceof PlanError) return json({ ok: false, issues: [...v.issues, { level: "error", path: "plan", message: e.message }] }, { status: 422 });
    console.error("[plan]", (e as Error).message);
    return apiError(503, "chain_unavailable", "Quotes could not be read from the chain. Try again shortly.");
  }
}
