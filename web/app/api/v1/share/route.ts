import { MAX_SHARE_CODE, decodeShare, isCuratedVault, encodeShare, shareIdFor, validateWorkflow } from "@netrona/sdk";
import { apiError, getRegistry, json } from "@/lib/server/data";
import { saveShare, shareStoreEnabled } from "@/lib/server/share-store";
import { flags, site } from "@/lib/config";

export const runtime = "nodejs";

function originOk(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  const allowed = [site.url, ...site.aliases, "http://localhost:3210", "http://127.0.0.1:3210"];
  const host = req.headers.get("host");
  if (host) allowed.push(`https://${host}`, `http://${host}`);
  return allowed.includes(origin);
}

/**
 * POST { w: <share code> } -> { id }. The server re-encodes the workflow itself, so what it keeps carries the steps
 * only: never the link's name, description or author. Only valid workflows are kept.
 */
export async function POST(req: Request) {
  if (!shareStoreEnabled()) return apiError(404, "not_enabled", "Short links are not enabled on this site.");
  if (!originOk(req)) return apiError(403, "forbidden", "Short links can only be made from this site.");
  let body: { w?: unknown };
  try {
    body = await req.json();
  } catch {
    return apiError(400, "bad_json", "Body must be JSON: { w }");
  }
  if (typeof body.w !== "string" || !body.w || body.w.length > MAX_SHARE_CODE) return apiError(400, "bad_code", "w must be a share code.");
  let decoded: unknown;
  try {
    decoded = decodeShare(body.w);
  } catch {
    return apiError(400, "bad_code", "That share code could not be read.");
  }
  const v = validateWorkflow(decoded, await getRegistry(), { automation: flags.automation });
  if (!v.spec || v.issues.some((i) => i.level === "error")) return json({ ok: false, issues: v.issues }, { status: 422 });
  // same rule as the opener: a link may only use vaults on Netrona's curated list
  if (v.spec.branches.some((br) => br.steps.some((s) => (s.action === "deposit" || s.action === "withdraw") && !isCuratedVault(s.vault)))) {
    return apiError(422, "off_list_vault", "That workflow uses a vault that is not on Netrona's curated list.");
  }
  const code = encodeShare(v.spec);
  const id = shareIdFor(code);
  try {
    await saveShare(id, code);
  } catch (e) {
    console.error("[share]", (e as Error).message);
    return apiError(503, "store_unavailable", "The short link could not be saved. Copy the full link instead.");
  }
  return json({ ok: true, id });
}
