import { intentToWorkflow, parseIntent, validateWorkflow, type Intent } from "@netrona/sdk";
import { apiError, json, getRegistry } from "@/lib/server/data";
import { flags } from "@/lib/config";

export const runtime = "nodejs";

/** POST { text } or { intent } -> workflow spec + validation. */
export async function POST(req: Request) {
  const registry = await getRegistry();
  let body: { text?: string; intent?: Intent; name?: string };
  try {
    body = await req.json();
  } catch {
    return apiError(400, "bad_json", "Body must be JSON: { text } or { intent }");
  }
  let intent = body.intent;
  if (!intent && typeof body.text === "string") {
    const r = parseIntent(body.text.slice(0, 300));
    if (!r.intent) return json({ ok: false, error: r.error }, { status: 422 });
    intent = r.intent;
  }
  if (!intent) return apiError(400, "missing_intent", "Send { text } or { intent }.");
  try {
    const wf = intentToWorkflow(registry, intent, body.name);
    const v = validateWorkflow(wf, registry, { automation: flags.automation });
    return json({ ok: v.ok, intent, workflow: v.spec ?? wf, issues: v.issues });
  } catch (e) {
    return json({ ok: false, error: (e as Error).message }, { status: 422 });
  }
}
