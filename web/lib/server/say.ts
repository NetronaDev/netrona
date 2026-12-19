import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { sayJsonSchema, saySystemPrompt, type SayCatalog } from "@netrona/sdk";

/** Model behind "Say it, build it". */
export const SAY_MODEL = "claude-opus-5-5";

export const sayKeySet = () => Boolean(process.env.ANTHROPIC_API_KEY);

export type SayCall = { ok: true; draft: unknown } | { ok: false; reason: "refused" | "unavailable" | "busy" | "bad_answer" };

/**
 * One structured-output call: the model fills the draft schema whose choices are closed lists from the catalog.
 * Server-side fallbacks are on, so a refusal on the main model is retried on the default fallback before it reaches us.
 * Only the redacted plan text is sent; the key is read from env and never logged.
 */
export async function askForDraft(plan: string, cat: SayCatalog): Promise<SayCall> {
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 1, timeout: 45_000 });
  try {
    const msg = await client.beta.messages.create({
      model: SAY_MODEL,
      max_tokens: 4_000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: saySystemPrompt(cat),
      messages: [{ role: "user", content: `<plan>\n${plan}\n</plan>` }],
      output_config: { effort: "low", format: { type: "json_schema", schema: sayJsonSchema(cat) } },
    });
    if (msg.stop_reason === "refusal") return { ok: false, reason: "refused" };
    const text = msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
    try {
      return { ok: true, draft: JSON.parse(text) };
    } catch {
      return { ok: false, reason: "bad_answer" };
    }
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return { ok: false, reason: "busy" };
    // log the class and status only: never the request, which carries the key in its headers
    const status = e instanceof Anthropic.APIError ? e.status : undefined;
    console.error("[say]", (e as Error)?.constructor?.name ?? "error", status ?? "");
    return { ok: false, reason: "unavailable" };
  }
}
