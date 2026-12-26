import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { sayJsonSchema, saySystemPrompt, type SayCatalog } from "@netrona/sdk";

/** Model behind "Say it, build it" on Anthropic. */
export const SAY_MODEL = "claude-opus-5-5";
/**
 * Model on OpenRouter when OPENROUTER_MODEL is empty: a free one with structured outputs (listed 2026-12-26). Free
 * models have a daily request cap for the whole key and can be withdrawn, so set SAY_DAILY_MAX to that cap.
 */
export const OPENROUTER_MODEL = "nvidia/nemotron-3.5-super-vl:free";
/** Model on OpenAI when OPENAI_MODEL is empty. The nano size drafts wrong amounts for "half my 200 USDG"; this one got 40 of 40 right (2026-12-26). */
export const OPENAI_MODEL = "gpt-5.4-mini";
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const OPENAI_URL = "https://api.openai.com/v1/chat/completions";
const TIMEOUT_MS = 45_000;
/** With a backup provider both tries have to fit the route's 60 s. */
const FIRST_TIMEOUT_MS = 15_000;
const BACKUP_TIMEOUT_MS = 40_000;

/** OpenAI first, with OpenRouter behind it; with neither key, Anthropic. */
export const sayKeySet = () => Boolean(process.env.OPENAI_API_KEY || process.env.OPENROUTER_API_KEY || process.env.ANTHROPIC_API_KEY);

export type SayCall = { ok: true; draft: unknown } | { ok: false; reason: "refused" | "unavailable" | "busy" | "bad_answer" };

/** One structured-output call. Only the redacted plan text is sent; keys are read from env and never logged. */
export async function askForDraft(plan: string, cat: SayCatalog): Promise<SayCall> {
  const { OPENAI_API_KEY: openai, OPENROUTER_API_KEY: openrouter } = process.env;
  // the two differ only in where the call goes and how the answer length and reasoning are set
  const viaOpenAI = (timeout: number) =>
    askChat("openai", OPENAI_URL, openai!, plan, cat, timeout, { model: process.env.OPENAI_MODEL || OPENAI_MODEL, max_completion_tokens: 8_000, reasoning_effort: "low" });
  // reasoning models spend part of max_tokens before the answer; require_parameters keeps providers that honor the schema
  const viaOpenRouter = (timeout: number) =>
    askChat("openrouter", OPENROUTER_URL, openrouter!, plan, cat, timeout, { model: process.env.OPENROUTER_MODEL || OPENROUTER_MODEL, max_tokens: 8_000, provider: { require_parameters: true } });
  if (openai) {
    if (!openrouter) return viaOpenAI(TIMEOUT_MS);
    const first = await viaOpenAI(FIRST_TIMEOUT_MS);
    // a refusal or an unusable draft is an answer; only a provider that could not serve goes to the next one
    return first.ok || (first.reason !== "unavailable" && first.reason !== "busy") ? first : viaOpenRouter(BACKUP_TIMEOUT_MS);
  }
  if (openrouter) return viaOpenRouter(TIMEOUT_MS);
  return askAnthropic(plan, cat);
}

const userMessage = (plan: string) => `<plan>\n${plan}\n</plan>`;

/** Some models wrap the JSON in a code fence even when asked for a schema. The draft is validated by the caller. */
function parseDraft(text: string): SayCall {
  try {
    return { ok: true, draft: JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, "")) };
  } catch {
    return { ok: false, reason: "bad_answer" };
  }
}

/** One chat completions call, the format OpenAI and OpenRouter share. */
async function askChat(provider: string, url: string, key: string, plan: string, cat: SayCatalog, timeout: number, params: Record<string, unknown>): Promise<SayCall> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      signal: AbortSignal.timeout(timeout),
      cache: "no-store",
      body: JSON.stringify({
        ...params,
        messages: [
          { role: "system", content: saySystemPrompt(cat) },
          { role: "user", content: userMessage(plan) },
        ],
        response_format: { type: "json_schema", json_schema: { name: "workflow_draft", strict: true, schema: sayJsonSchema(cat) } },
      }),
    });
    const body = (await res.json().catch(() => null)) as { choices?: Array<{ message?: { content?: string | null; refusal?: string | null } }>; error?: { code?: number | string } } | null;
    if (!res.ok || !body || body.error) {
      const code = body?.error?.code;
      // status and code only: the request carries the key in its headers
      console.error(`[say] ${provider}`, res.status, code ?? "");
      // an empty balance also answers 429, and waiting does not fix it
      const busy = (res.status === 429 || code === 429) && code !== "insufficient_quota";
      return { ok: false, reason: busy ? "busy" : "unavailable" };
    }
    const message = body.choices?.[0]?.message;
    if (message?.refusal) return { ok: false, reason: "refused" };
    return parseDraft(message?.content ?? "");
  } catch (e) {
    console.error(`[say] ${provider}`, (e as Error)?.name ?? "error");
    return { ok: false, reason: "unavailable" };
  }
}

/** Server-side fallbacks are on, so a refusal on the main model is retried on the default fallback before it reaches us. */
async function askAnthropic(plan: string, cat: SayCatalog): Promise<SayCall> {
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 1, timeout: TIMEOUT_MS });
  try {
    const msg = await client.beta.messages.create({
      model: SAY_MODEL,
      max_tokens: 4_000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: saySystemPrompt(cat),
      messages: [{ role: "user", content: userMessage(plan) }],
      output_config: { effort: "low", format: { type: "json_schema", schema: sayJsonSchema(cat) } },
    });
    if (msg.stop_reason === "refusal") return { ok: false, reason: "refused" };
    return parseDraft(msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join(""));
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return { ok: false, reason: "busy" };
    // log the class and status only: never the request, which carries the key in its headers
    const status = e instanceof Anthropic.APIError ? e.status : undefined;
    console.error("[say]", (e as Error)?.constructor?.name ?? "error", status ?? "");
    return { ok: false, reason: "unavailable" };
  }
}
