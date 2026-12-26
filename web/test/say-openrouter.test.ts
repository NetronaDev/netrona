import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askForDraft, sayKeySet, OPENAI_MODEL, OPENROUTER_MODEL } from "@/lib/server/say";

const cat = { tokens: [{ symbol: "USDG", address: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168" as const, name: "Global Dollar" }], vaults: [] };
const answer = (status: number, body: unknown) => vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
const reply = (content: string) => answer(200, { choices: [{ message: { content } }] });

beforeEach(() => vi.stubEnv("OPENAI_API_KEY", ""));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Say it on OpenRouter", () => {
  it("sends the schema and the plan only, and reads a fenced answer", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key-not-real");
    const fetch = reply('```json\n{"feasible":false}\n```');
    vi.stubGlobal("fetch", fetch);
    expect(sayKeySet()).toBe(true);
    expect(await askForDraft("put 1 USDG somewhere", cat)).toEqual({ ok: true, draft: { feasible: false } });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    const sent = JSON.parse(init.body);
    expect(sent.model).toBe(OPENROUTER_MODEL);
    expect(sent.response_format.type).toBe("json_schema");
    expect(sent.messages[1].content).toBe("<plan>\nput 1 USDG somewhere\n</plan>");
  });

  it("maps a full quota to busy and other failures to unavailable or bad answer", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key-not-real");
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", answer(429, {}));
    expect(await askForDraft("x", cat)).toEqual({ ok: false, reason: "busy" });
    vi.stubGlobal("fetch", answer(402, { error: { code: 402 } }));
    expect(await askForDraft("x", cat)).toEqual({ ok: false, reason: "unavailable" });
    vi.stubGlobal("fetch", reply("not json"));
    expect(await askForDraft("x", cat)).toEqual({ ok: false, reason: "bad_answer" });
  });
});

describe("Say it on OpenAI", () => {
  it("is asked first and tells an empty balance from a rate limit", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key-not-real");
    vi.stubEnv("OPENROUTER_API_KEY", "");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetch = reply('{"feasible":false}');
    vi.stubGlobal("fetch", fetch);
    expect((await askForDraft("x", cat)).ok).toBe(true);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://api.openai.com/v1/chat/completions");
    expect(JSON.parse(init.body).model).toBe(OPENAI_MODEL);
    vi.stubGlobal("fetch", answer(429, { error: { code: "insufficient_quota" } }));
    expect(await askForDraft("x", cat)).toEqual({ ok: false, reason: "unavailable" });
    vi.stubGlobal("fetch", answer(429, { error: { code: "rate_limit_exceeded" } }));
    expect(await askForDraft("x", cat)).toEqual({ ok: false, reason: "busy" });
  });

  it("falls back to OpenRouter only when OpenAI cannot serve", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key-not-real");
    vi.stubEnv("OPENROUTER_API_KEY", "test-key-not-real");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const good = reply('{"feasible":false}');
    const empty = answer(429, { error: { code: "insufficient_quota" } });
    const fetch = vi.fn((url: string, init: RequestInit) => (url.includes("openai.com") ? empty(url, init) : good(url, init)));
    vi.stubGlobal("fetch", fetch);
    expect((await askForDraft("x", cat)).ok).toBe(true);
    expect(fetch.mock.calls.map(([url]) => new URL(url).host)).toEqual(["api.openai.com", "openrouter.ai"]);
    const refusing = answer(200, { choices: [{ message: { refusal: "no" } }] });
    vi.stubGlobal("fetch", refusing);
    expect(await askForDraft("x", cat)).toEqual({ ok: false, reason: "refused" });
    expect(refusing).toHaveBeenCalledTimes(1);
  });
});
