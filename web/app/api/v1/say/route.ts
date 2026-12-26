import { SAY_MAX_CHARS, draftToWorkflow, encodeShare, redactPlan, sayCatalog, sayPerDay } from "@netrona/sdk";
import { apiError, getRegistry, json } from "@/lib/server/data";
import { clientIp, featureOff, originOk, rateLimit } from "@/lib/server/features";
import { askForDraft, sayKeySet } from "@/lib/server/say";
import { heldBy, walletOf } from "@/lib/server/ntr";
import { flags } from "@/lib/config";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Drafts per day over all visitors, so the bill for the drafting model has a ceiling whatever anyone holds. */
const DAILY_MAX = Number(process.env.SAY_DAILY_MAX) || 1_000;

/** GET: is the feature usable here (flag on and a key set)? */
export async function GET() {
  const off = featureOff(flags.sayIt);
  if (off) return off;
  return json({ available: sayKeySet(), maxChars: SAY_MAX_CHARS }, { cache: "none" });
}

/**
 * POST { text } -> { ok, workflow, issues, note, composer }. The text is cut to SAY_MAX_CHARS and stripped of
 * addresses, emails, links and long numbers before it is sent. The draft is validated like any workflow; nothing is
 * signed here, the composer link opens it for review and simulation.
 */
export async function POST(req: Request) {
  const off = featureOff(flags.sayIt);
  if (off) return off;
  if (!sayKeySet()) return apiError(503, "unavailable", "Say it, build it is unavailable right now.");
  if (!originOk(req)) return apiError(403, "forbidden", "Plans can only be sent from this site.");
  const limit = rateLimit(`say:${clientIp(req)}`, 6, 60_000);
  if (!limit.ok) return apiError(429, "rate_limited", `Too many plans. Try again in ${limit.retryAfter}s.`);
  // per wallet with an access key (its NTR raises the limit), else per IP address
  const wallet = walletOf(req);
  const perDay = sayPerDay(wallet ? await heldBy(wallet) : null);
  const day = rateLimit(`say-day:${wallet ?? clientIp(req)}`, perDay, 86_400_000);
  if (!day.ok) return apiError(429, "rate_limited", `${perDay} drafts used today. The next ones open tomorrow, and the composer is always open.`);

  let body: { text?: unknown };
  try {
    body = await req.json();
  } catch {
    return apiError(400, "bad_json", "Body must be JSON: { text }");
  }
  if (typeof body.text !== "string" || !body.text.trim()) return apiError(400, "bad_text", "Write a plan first.");
  if (body.text.length > SAY_MAX_CHARS * 2) return apiError(413, "too_long", `Keep the plan under ${SAY_MAX_CHARS} characters.`);

  const registry = await getRegistry();
  const cat = sayCatalog(registry);
  const { text } = redactPlan(body.text, cat);
  if (text.length < 4) return apiError(400, "bad_text", "Write a plan in words, for example: put 100 USDG in the Steakhouse USDG vault.");

  if (!rateLimit("say-all", DAILY_MAX, 86_400_000).ok) return apiError(429, "busy", "Drafting is fully booked today. Build this plan in the composer.");
  const call = await askForDraft(text, cat);
  if (!call.ok) {
    if (call.reason === "refused") return json({ ok: false, issues: [], note: "That plan cannot be built here." }, { status: 422 });
    if (call.reason === "busy") return apiError(429, "busy", "Many plans at once. Try again in a minute.");
    if (call.reason === "bad_answer") return json({ ok: false, issues: [], note: "No usable draft came back. Try rewording the plan." }, { status: 422 });
    return apiError(503, "unavailable", "Say it, build it is unavailable right now.");
  }
  const r = draftToWorkflow(call.draft, cat, registry);
  if (!r.ok || !r.workflow) return json({ ok: false, issues: r.issues, note: r.note }, { status: 422 });
  return json({ ok: true, workflow: r.workflow, issues: r.issues, note: r.note, composer: `/composer?w=${encodeShare(r.workflow)}` }, { cache: "none" });
}
