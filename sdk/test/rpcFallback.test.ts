import { describe, expect, it } from "vitest";
import { forwardRpc, isQuotaBody, parseRpcUrls } from "../src/rpcFallback";

type Reply = { status: number; body?: unknown; throws?: string };

function fakeFetch(replies: Record<string, Reply>) {
  const calls: string[] = [];
  const fn = async (url: string) => {
    calls.push(url);
    const r = replies[url]!;
    if (r.throws) throw new Error(r.throws);
    return { status: r.status, json: async () => r.body };
  };
  return { fn, calls };
}

const ok = { jsonrpc: "2.0", id: 1, result: "0x1" };
const req = { jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] };

describe("rpc fallback", () => {
  it("uses the first URL when it answers", async () => {
    const f = fakeFetch({ alchemy: { status: 200, body: ok }, public: { status: 200, body: ok } });
    const r = await forwardRpc(["alchemy", "public"], req, f.fn);
    expect(r).toEqual({ ok: true, body: ok, url: 0 });
    expect(f.calls).toEqual(["alchemy"]);
  });

  it("moves on after HTTP 429 and 5xx", async () => {
    const f = fakeFetch({ a: { status: 429 }, b: { status: 503 }, public: { status: 200, body: ok } });
    const r = await forwardRpc(["a", "b", "public"], req, f.fn);
    expect(r.ok && r.url).toBe(2);
  });

  it("moves on after a quota error inside an HTTP 200 body (Alchemy monthly capacity)", async () => {
    const quota = { jsonrpc: "2.0", id: 1, error: { code: 429, message: "Monthly capacity limit exceeded." } };
    const f = fakeFetch({ alchemy: { status: 200, body: quota }, public: { status: 200, body: ok } });
    const r = await forwardRpc(["alchemy", "public"], req, f.fn);
    expect(r).toEqual({ ok: true, body: ok, url: 1 });
  });

  it("moves on after a network error", async () => {
    const f = fakeFetch({ alchemy: { status: 0, throws: "fetch failed" }, public: { status: 200, body: ok } });
    const r = await forwardRpc(["alchemy", "public"], req, f.fn);
    expect(r.ok && r.url).toBe(1);
  });

  it("returns a normal revert as the answer and does not retry it elsewhere", async () => {
    const revert = { jsonrpc: "2.0", id: 1, error: { code: 3, message: "execution reverted" } };
    const f = fakeFetch({ alchemy: { status: 200, body: revert }, public: { status: 200, body: ok } });
    const r = await forwardRpc(["alchemy", "public"], req, f.fn);
    expect(r).toEqual({ ok: true, body: revert, url: 0 });
    expect(f.calls).toEqual(["alchemy"]);
  });

  it("reports failure when every URL fails", async () => {
    const f = fakeFetch({ a: { status: 500 }, b: { status: 429 } });
    const r = await forwardRpc(["a", "b"], req, f.fn);
    expect(r).toEqual({ ok: false, reason: "HTTP 429" });
  });

  it("detects quota errors in batches and by code -32005", () => {
    expect(isQuotaBody([ok, { error: { code: -32005, message: "limit" } }])).toBe(true);
    expect(isQuotaBody({ error: { code: -32000, message: "Too Many Requests" } })).toBe(true);
    expect(isQuotaBody({ error: { code: 3, message: "execution reverted" } })).toBe(false);
    expect(isQuotaBody(ok)).toBe(false);
  });

  it("parses RPC_URLS in order and falls back to the public URL", () => {
    expect(parseRpcUrls(" a , b,,a ", "pub")).toEqual(["a", "b"]);
    expect(parseRpcUrls("", "pub")).toEqual(["pub"]);
    expect(parseRpcUrls(undefined, "pub")).toEqual(["pub"]);
  });
});
