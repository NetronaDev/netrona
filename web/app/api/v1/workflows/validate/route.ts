import { validateWorkflow } from "@netrona/sdk";
import { apiError, json, getRegistry } from "@/lib/server/data";
import { flags } from "@/lib/config";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const registry = await getRegistry();
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return apiError(400, "bad_json", "Body must be JSON: { workflow }");
  }
  const wf = (body as { workflow?: unknown })?.workflow ?? body;
  const r = validateWorkflow(wf, registry, { automation: flags.automation });
  return json({ ok: r.ok, issues: r.issues, workflow: r.spec ?? null });
}
