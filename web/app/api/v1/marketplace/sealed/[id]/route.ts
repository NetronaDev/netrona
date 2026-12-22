import { apiError, json } from "@/lib/server/data";
import { featureOff } from "@/lib/server/features";
import { bought, openWorkflow, paidOn, publishedWorkflows } from "@/lib/server/marketplace";
import { walletOf } from "@/lib/server/ntr";

export const runtime = "nodejs";

/**
 * GET /api/v1/marketplace/sealed/{id}, header x-netrona-key : the full plan, for its author and for wallets that
 * bought it (also after the author took it down). `text` hashes to the value the author published on chain.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const off = featureOff(paidOn());
  if (off) return off;
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) return apiError(400, "bad_id", "id must be a workflow number.");
  const wallet = walletOf(req);
  if (!wallet) return apiError(401, "no_key", "Sign in with your wallet to open this plan.");
  try {
    const m = await publishedWorkflows();
    const s = m?.sealed.find((x) => x.id === id);
    if (!m || !s) return apiError(404, "not_found", "There is no paid plan with this number.");
    if (s.author.toLowerCase() !== wallet.toLowerCase() && !(await bought(id, wallet))) return apiError(403, "not_bought", "This wallet has not bought the plan.");
    const o = await openWorkflow(s, m.reg);
    if (!o) return apiError(404, "not_found", "This plan cannot be opened right now.");
    return json({ id, author: s.author, hash: s.hash, text: o.text, workflow: o.spec }, { cache: "none" });
  } catch (e) {
    console.error("[marketplace/sealed/id]", (e as Error).message);
    return apiError(503, "chain_unavailable", "The purchase could not be read from the chain. Try again shortly.");
  }
}
