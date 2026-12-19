import { isShareId } from "@netrona/sdk";
import { apiError, json } from "@/lib/server/data";
import { loadShare, shareStoreEnabled } from "@/lib/server/share-store";

export const runtime = "nodejs";

/** GET -> { w } for a short link id. Only codes this site wrote are stored, so the opener can trust their shape. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!shareStoreEnabled()) return apiError(404, "not_enabled", "Short links are not enabled on this site.");
  const { id } = await ctx.params;
  if (!isShareId(id)) return apiError(400, "bad_id", "That is not a short link id.");
  try {
    const w = await loadShare(id);
    if (!w) return apiError(404, "not_found", "That short link does not exist or has expired.");
    return json({ ok: true, w });
  } catch (e) {
    console.error("[share]", (e as Error).message);
    return apiError(503, "store_unavailable", "The short link could not be read. Try again shortly.");
  }
}
