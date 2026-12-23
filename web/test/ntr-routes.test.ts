import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createSiweMessage } from "viem/siwe";
import type { NextRequest } from "next/server";
import deployment from "../../sdk/data/deployment.4663.json";

/** NTR routes: access keys, limits, sealed plans and price orders. No chain: each test says what the chain answers. */

const chain: Record<string, (...a: any[]) => unknown> = {};
const cached: Record<string, unknown> = {};
vi.mock("@/lib/server/data", async (orig) => {
  const m = await orig<typeof import("@/lib/server/data")>();
  return { ...m, getRegistry: async () => m.snapshot, shared: (k: string, _ttl: number, fn: () => Promise<unknown>) => (k in cached ? Promise.resolve(cached[k]) : fn()) };
});
vi.mock("@/lib/server/rpc", async (orig) => {
  const m = await orig<typeof import("@/lib/server/rpc")>();
  const client = new Proxy({}, { get: (_t, k: string) => async (...a: unknown[]) => { if (!chain[k]) throw new Error(`no chain in tests: ${k}`); return chain[k]!(...a); } });
  return { ...m, rpc: () => client };
});
const askForDraft = vi.fn();
vi.mock("@/lib/server/say", () => ({ SAY_MODEL: "test", sayKeySet: () => true, askForDraft: (...a: unknown[]) => askForDraft(...a) }));

const SITE = "http://localhost:3210";
const STEAK = "0xBeEff033F34C046626B8D0A041844C5d1A5409dd";
const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const NTR = 10n ** 18n;
const author = privateKeyToAccount(generatePrivateKey());
const other = privateKeyToAccount(generatePrivateKey());
const plan = { spec: "netrona.workflow/1", name: "Dollar vault", chainId: 4663, input: { token: USDG, amount: "123.45" }, branches: [{ shareBps: 10_000, steps: [{ id: "s1", action: "deposit", vault: STEAK }] }], settings: { slippageBps: 50, deadlineMinutes: 20, mode: "auto" } };

const env0 = { ...process.env };
let dir: string;
beforeEach(() => {
  vi.resetModules();
  for (const k of Object.keys(chain)) delete chain[k];
  for (const k of Object.keys(cached)) delete cached[k];
  dir = mkdtempSync(join(tmpdir(), "netrona-ntr-"));
  const file = join(dir, "deployment.json");
  writeFileSync(file, JSON.stringify({ ...deployment, ntr: "0x50A35D87Ab0f24482eE0A09A9eC95896AAD9FD58", ntrLock: "0x1000000000000000000000000000000000000001", ntrLockBlock: 1, workflowPay: "0x1000000000000000000000000000000000000002", workflowPayBlock: 1 }));
  Object.assign(process.env, { NEXT_PUBLIC_FEATURE_NTR: "1", NEXT_PUBLIC_FEATURE_MARKETPLACE: "1", NEXT_PUBLIC_FEATURE_SAY_IT: "1", NEXT_PUBLIC_FEATURE_AUTOMATION: "1", NETRONA_KEY_SECRET: "k".repeat(32), NETRONA_DATA_DIR: dir, NETRONA_DEPLOYMENT_FILE: file });
});
afterEach(() => {
  process.env = { ...env0 };
  rmSync(dir, { recursive: true, force: true });
});

type Handler = (req: Request, ctx?: unknown) => Promise<Response>;
const route = async (path: string) => (await import(/* @vite-ignore */ `${process.cwd()}/app/api/v1/${path}/route.ts`)) as { GET: Handler; POST: Handler };
const request = (path: string, o: { body?: unknown; key?: string; ip?: string; origin?: string } = {}) =>
  new Request(`${SITE}${path}`, { method: o.body === undefined ? "GET" : "POST", headers: { "content-type": "application/json", origin: o.origin ?? SITE, "x-forwarded-for": o.ip ?? "10.1.0.1", ...(o.key ? { "x-netrona-key": o.key } : {}) }, ...(o.body === undefined ? {} : { body: JSON.stringify(o.body) }) });
const signIn = async (who = author, over: Record<string, unknown> = {}, signer = who) => {
  const message = createSiweMessage({ address: who.address, chainId: 4663, domain: "localhost:3210", nonce: "abcdefgh1234", uri: SITE, version: "1", issuedAt: new Date(), ...over });
  return { message, signature: await signer.signMessage({ message }) };
};
const keyOf = async (who = author) => (await import("@/lib/server/ntr")).issueKey(who.address).key;
/** What balanceOf answers for every wallet. */
const holds = (raw: bigint) => {
  chain.multicall = ({ contracts, allowFailure }: any) => contracts.map(() => (allowFailure === false ? raw : { status: "success", result: raw }));
};

describe("flag off", () => {
  it("answers 404 on every NTR route and counts nothing", async () => {
    process.env.NEXT_PUBLIC_FEATURE_NTR = "";
    for (const p of ["ntr", "ntr/coin"]) expect((await (await route(p)).GET(request(`/api/v1/${p}`))).status).toBe(404);
    for (const p of ["ntr/key", "marketplace/sealed"]) expect((await (await route(p)).POST(request(`/api/v1/${p}`, { body: {} }))).status).toBe(404);
    const { proxy } = await import("../proxy");
    expect((await proxy({ headers: new Headers({ "x-forwarded-for": "10.9.9.9" }), nextUrl: new URL(`${SITE}/api/rpc`) } as unknown as NextRequest)).headers.get("x-ratelimit-limit")).toBeNull();
  });
});

describe("access keys", () => {
  it("turns a signed EIP-4361 message into a key for that wallet", async () => {
    const r = await (await route("ntr/key")).POST(request("/api/v1/ntr/key", { body: await signIn() }));
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j.address).toBe(author.address);
    const { walletOfKey } = await import("@/lib/server/ntr");
    expect(walletOfKey(j.key)).toBe(author.address);
    // the address, the expiry and the tag are all covered
    expect(walletOfKey(j.key.replace(author.address.slice(2).toLowerCase(), other.address.slice(2).toLowerCase()))).toBeNull();
    expect(walletOfKey(j.key.replace(String(j.expires), String(j.expires + 1)))).toBeNull();
    expect(walletOfKey(j.key, (j.expires + 1) * 1000)).toBeNull();
    process.env.NETRONA_KEY_SECRET = "z".repeat(32);
    expect(walletOfKey(j.key)).toBeNull();
  });
  it("refuses another site, another chain, an old message, another signer and a foreign origin", async () => {
    const { POST } = await route("ntr/key");
    const status = async (body: unknown, origin?: string) => (await POST(request("/api/v1/ntr/key", { body, origin }))).status;
    expect(await status(await signIn(author, { domain: "evil.example" }))).toBe(401);
    expect(await status(await signIn(author, { chainId: 1 }))).toBe(401);
    expect(await status(await signIn(author, { issuedAt: new Date(Date.now() - 11 * 60_000) }))).toBe(401);
    expect(await status(await signIn(author, {}, other))).toBe(401);
    expect(await status({ message: "hello", signature: "0x12" })).toBe(401);
    expect(await status({ message: 1 })).toBe(400);
    expect(await status(await signIn(), "https://evil.example")).toBe(403);
  });
  it("makes no keys without a secret", async () => {
    process.env.NETRONA_KEY_SECRET = "short";
    expect((await (await route("ntr/key")).POST(request("/api/v1/ntr/key", { body: await signIn() }))).status).toBe(503);
  });
});

describe("request limits", () => {
  const hit = async (o: { ip?: string; key?: string; path?: string }) => {
    const { proxy } = await import("../proxy");
    return proxy({ headers: new Headers({ ...(o.ip ? { "x-forwarded-for": o.ip } : {}), ...(o.key ? { "x-netrona-key": o.key } : {}) }), nextUrl: new URL(`${SITE}${o.path ?? "/api/v1/markets"}`) } as unknown as NextRequest);
  };
  it("counts per IP address without a key", async () => {
    for (let i = 0; i < 120; i++) expect((await hit({ ip: "10.2.0.1" })).status).toBe(200);
    const r = await hit({ ip: "10.2.0.1" });
    expect(r.status).toBe(429);
    expect(Number(r.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await hit({ ip: "10.2.0.2" })).status).toBe(200);
    // the relay has its own counter and answers in JSON-RPC
    expect((await hit({ ip: "10.2.0.1", path: "/api/rpc" })).headers.get("x-ratelimit-limit")).toBe("600");
  });
  it("raises the limit with the wallet's NTR, and counts per wallet whatever the IP address", async () => {
    holds(400_000n * NTR);
    const key = await keyOf();
    expect((await hit({ ip: "10.3.0.1", key })).headers.get("x-ratelimit-limit")).toBe("360");
    for (let i = 1; i < 360; i++) await hit({ ip: `10.3.1.${i % 200}`, key });
    expect((await hit({ ip: "10.3.2.1", key })).status).toBe(429);
    expect((await hit({ ip: "10.3.2.1", key: await keyOf(other) })).status).toBe(200);
  });
  it("falls back to the open limit when the balance cannot be read or the key is made up", async () => {
    expect((await hit({ ip: "10.4.0.1", key: await keyOf() })).headers.get("x-ratelimit-limit")).toBe("120");
    expect((await hit({ ip: "10.4.0.1", key: `ntr1.${"a".repeat(40)}.9999999999.${"0".repeat(64)}` })).headers.get("x-ratelimit-limit")).toBe("120");
  });
  it("Say it counts drafts per wallet and gives a holder more", async () => {
    askForDraft.mockResolvedValue({ ok: false, reason: "bad_answer" });
    holds(200_000n * NTR);
    const { POST } = await route("say");
    const key = await keyOf();
    const say = (i: number, k?: string) => POST(request("/api/v1/say", { body: { text: "put 100 USDG in a vault" }, key: k, ip: `10.5.${i % 250}.1` }));
    for (let i = 0; i < 80; i++) expect((await say(i, key)).status).toBe(422);
    const over = await say(81, key);
    expect(over.status).toBe(429);
    expect((await over.json()).error.message).toMatch(/^80 drafts/);
  });
});

describe("sealed plans", () => {
  const publish = async () => {
    const r = await (await route("marketplace/sealed")).POST(request("/api/v1/marketplace/sealed", { body: { workflow: plan, author: author.address } }));
    return { status: r.status, j: await r.json() };
  };
  const listed = (hash: string, by = author.address) => {
    cached.marketplace = { listings: [], hidden: [], sealed: [{ id: 7, author: by, hash, block: 1, tx: "0x", withdrawn: false }] };
  };
  const open = async (key?: string) => {
    const r = await (await route("marketplace/sealed/[id]")).GET(request("/api/v1/marketplace/sealed/7", { key }), { params: Promise.resolve({ id: "7" }) });
    return { status: r.status, j: await r.json() };
  };

  it("keeps the text here and puts only its hash in the transaction", async () => {
    const { status, j } = await publish();
    expect(status).toBe(200);
    expect(readdirSync(join(dir, "sealed"))).toEqual([`${j.hash}.json`]);
    const stored = JSON.parse(readFileSync(join(dir, "sealed", `${j.hash}.json`), "utf8"));
    expect(stored.author).toBe(author.address);
    expect(stored.text).toContain("123.45");
    const hex = (s: string) => Buffer.from(s).toString("hex");
    expect(j.txs[0].data).toContain(hex(j.hash));
    expect(j.txs[0].data).not.toContain(hex("123.45"));
  });
  it("opens for the author and for a buyer, and for nobody else", async () => {
    const { j } = await publish();
    listed(j.hash);
    expect((await open()).status).toBe(401);
    expect((await open(await keyOf())).j.workflow.input.amount).toBe("123.45");
    chain.readContract = () => false;
    expect((await open(await keyOf(other))).status).toBe(403);
    chain.readContract = () => true;
    expect((await open(await keyOf(other))).status).toBe(200);
    delete chain.readContract;
    expect((await open(await keyOf(other))).status).toBe(503);
  });
  it("shows nothing for a copied hash, and lists a plan without its amounts or vault", async () => {
    const { j } = await publish();
    chain.multicall = ({ contracts }: any) => contracts.map(() => ({ status: "success", result: 0n }));
    chain.getBlockNumber = () => 1n;
    cached["marketplace-pay"] = { 7: { price: 5n * NTR, sales: 0, tips: 0n } };
    cached["marketplace-ntr"] = new Map([[author.address.toLowerCase(), 1_000_000n * NTR]]);
    const market = async () => (await (await route("marketplace")).GET(request("/api/v1/marketplace"))).text();
    listed(j.hash, other.address);
    expect(JSON.parse(await market()).paid).toEqual([]);
    expect((await open(await keyOf(other))).status).toBe(404);
    listed(j.hash);
    const text = await market();
    const m = JSON.parse(text);
    expect(m.paid[0]).toMatchObject({ id: 7, actions: [["deposit"]] });
    expect(m.pay["7"].price).toBe(String(5n * NTR));
    expect(m.featured.map((f: { id: number }) => f.id)).toEqual([7]);
    expect(text).not.toContain("123.45");
    expect(text.toLowerCase()).not.toContain(STEAK.toLowerCase());
  });
  it("refuses a plan that does not validate, and stays off without a data folder", async () => {
    const bad = await (await route("marketplace/sealed")).POST(request("/api/v1/marketplace/sealed", { body: { workflow: { ...plan, branches: [] }, author: author.address } }));
    expect(bad.status).toBe(422);
    vi.resetModules();
    process.env.NETRONA_DATA_DIR = "";
    expect((await publish()).status).toBe(404);
  });
});

describe("price orders", () => {
  it("refuses shapes the keeper would never fill, before any chain read", async () => {
    const { POST } = await route("automation/prepare");
    const code = async (o: Record<string, unknown>) => (await (await POST(request("/api/v1/automation/prepare", { body: { workflow: plan, user: author.address, runs: 1, intervalMinutes: 0, expiryDays: 7, floorBps: 12_500, ...o } }))).json()).error?.code;
    expect(await code({ runs: 3, intervalMinutes: 60 })).toBe("bad_runs");
    expect(await code({ expiryDays: 31 })).toBe("bad_expiry");
    expect(await code({ floorBps: 100_001 })).toBe("bad_floor");
    expect(await code({ floorBps: 4_999 })).toBe("bad_floor");
    expect(await code({})).toBe("chain_unavailable");
  });
});

describe("Netrona Pass", () => {
  const ask = async (q = `?address=${author.address}`) => (await route("ntr/pass")).GET(request(`/api/v1/ntr/pass${q}`));
  it("opens at 1,000,000 NTR and says what is missing below it", async () => {
    holds(1_000_000n * NTR);
    expect(await (await ask()).json()).toMatchObject({ address: author.address, open: true, missing: "0", orderCheckSec: 10 });
    vi.resetModules();
    holds(1_000_000n * NTR - 1n);
    expect(await (await ask()).json()).toMatchObject({ open: false, missing: "1", orderCheckSec: 60 });
  });
  it("answers an error, never an open Pass, when the balance cannot be read", async () => {
    expect((await ask()).status).toBe(503);
    expect((await ask("?address=0x12")).status).toBe(400);
    process.env.NEXT_PUBLIC_FEATURE_NTR = "";
    vi.resetModules();
    expect((await ask()).status).toBe(404);
  });
});
