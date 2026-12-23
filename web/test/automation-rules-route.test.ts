import { beforeEach, describe, expect, it, vi } from "vitest";

/** The rules route: which due price orders may be offered to run. No chain: each test says what it answers. */

const OWNER = "0x1111111111111111111111111111111111111111";
const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const WETH = "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73";
const now = () => Math.floor(Date.now() / 1000);

const rule = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  owner: OWNER,
  tokenIn: USDG,
  tokenOut: WETH,
  amountPerRun: 25_000_000n,
  minOutPerRun: 1n,
  maxRuns: 1,
  runs: 0,
  interval: 0,
  start: 0,
  expiry: now() + 86_400,
  lastRun: 0,
  active: true,
  unwrapEth: false,
  steps: [],
  dueAt: now() - 60,
  createdBlock: 1,
  history: [],
  ...over,
});

let rules: ReturnType<typeof rule>[] = [];
const asked: number[] = [];
let reachable = new Set<number>();

vi.mock("@netrona/sdk", async (orig) => ({
  ...(await orig<typeof import("@netrona/sdk")>()),
  readRules: async () => rules,
  quoteRule: async (_c: unknown, _r: unknown, _g: unknown, _d: unknown, r: { id: number }) => (r.id === 9 ? null : BigInt(r.id) * 100n),
  canRunRule: async (_c: unknown, _d: unknown, r: { id: number }) => (asked.push(r.id), reachable.has(r.id)),
}));
vi.mock("@/lib/server/data", async (orig) => {
  const m = await orig<typeof import("@/lib/server/data")>();
  return { ...m, getRegistry: async () => ({ markets: [] }), protocolGraph: () => ({}), deployment: () => ({ automation: "0x2000000000000000000000000000000000000002" }), shared: (_k: string, _ttl: number, fn: () => Promise<unknown>) => fn() };
});
vi.mock("@/lib/server/rpc", async (orig) => ({ ...(await orig<typeof import("@/lib/server/rpc")>()), rpc: () => ({ readContract: async () => 10 }) }));
vi.mock("@/lib/server/ntr", async (orig) => ({ ...(await orig<typeof import("@/lib/server/ntr")>()), ntrToken: () => null }));

const get = async (query: string) => {
  const { GET } = await import("../app/api/v1/automation/rules/route");
  return (await GET(new Request(`http://localhost:3210/api/v1/automation/rules${query}`))).json();
};

describe("GET /api/v1/automation/rules", () => {
  beforeEach(() => {
    asked.length = 0;
    reachable = new Set();
  });

  it("lists a price order as runnable only when its run would succeed", async () => {
    rules = [rule(1), rule(2)];
    reachable = new Set([2]);
    expect((await get(`?owner=${OWNER}`)).runnable).toEqual([2]);
    expect(asked.sort()).toEqual([1, 2]);
  });

  it("simulates only open, due price orders", async () => {
    rules = [
      rule(1, { maxRuns: 4, interval: 3600 }),
      rule(2, { dueAt: now() + 600 }),
      rule(3, { expiry: now() - 1 }),
      rule(4, { active: false }),
      rule(5, { runs: 1, active: false }),
    ];
    expect((await get(`?owner=${OWNER}`)).runnable).toEqual([]);
    expect(asked).toEqual([]);
  });

  it("quotes each open price order, and leaves out one it cannot quote", async () => {
    rules = [rule(2, { dueAt: now() + 600 }), rule(9), rule(4, { active: false }), rule(5, { maxRuns: 4 })];
    expect((await get(`?owner=${OWNER}`)).quotes).toEqual({ "2": "200" });
  });

  it("asks nothing without an owner", async () => {
    rules = [rule(1)];
    reachable = new Set([1]);
    expect((await get("")).runnable).toEqual([]);
    expect(asked).toEqual([]);
  });
});
