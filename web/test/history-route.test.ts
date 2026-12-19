import { beforeEach, describe, expect, it, vi } from "vitest";

/** The history route reads the router's Executed logs for one address. The chain is mocked: no network calls. */
const USER = "0x164C6F6c7b36aE459Ff52EF9379224dF8093C9bf";
const WETH = "0x0Bd7D308f8E1639fAb988df18A8011f41eACAD73";
const STEAK = "0xBeEff033F34C046626B8D0A041844C5d1A5409dd";

let client: Record<string, unknown> = {};
vi.mock("@/lib/server/data", async (orig) => {
  const m = await orig<typeof import("@/lib/server/data")>();
  return { ...m, getRegistry: async () => m.snapshot, shared: (_k: string, _ms: number, f: () => unknown) => f() };
});
vi.mock("@/lib/server/rpc", async (orig) => {
  const m = await orig<typeof import("@/lib/server/rpc")>();
  return { ...m, rpc: () => client };
});

async function call(address: string) {
  const { GET } = await import("../app/api/v1/history/[address]/route");
  const res = await GET(new Request(`http://localhost/api/v1/history/${address}`), { params: Promise.resolve({ address }) });
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

describe("GET /api/v1/history/[address]", () => {
  beforeEach(() => {
    client = {};
  });

  it("rejects a value that is not an address", async () => {
    const r = await call("not-an-address");
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("bad_address");
  });

  it("lists the address's router runs with token names, decimals and amounts as strings", async () => {
    const getLogs = vi.fn().mockResolvedValue([
      {
        transactionHash: "0x67ed4afbd8279c3ec1f673dd1722c436b7757b786eb21385dbf4fd086f806bca",
        blockNumber: 141_780_000n,
        logIndex: 2,
        args: { user: USER, tokenIn: WETH, amountIn: 500_000_000_000_000n, tokenOut: STEAK, amountOut: 777_232_000_000_000_000n, fee: 500_000_000_000n, steps: 2n },
      },
    ]);
    client = { getBlockNumber: async () => 141_800_000n, getLogs, getBlock: async () => ({ timestamp: 1_797_000_000n }) };
    const r = await call(USER.toLowerCase());
    expect(r.status).toBe(200);
    expect(getLogs.mock.calls[0]![0]).toMatchObject({ args: { user: USER }, fromBlock: 141_761_239n });
    expect(r.body.available).toBe(true);
    expect(r.body.runs).toHaveLength(1);
    const run = r.body.runs[0];
    expect(run).toMatchObject({ block: "141780000", time: 1_797_000_000, steps: 2, fee: "500000000000" });
    expect(run.in).toMatchObject({ symbol: "WETH", decimals: 18, amount: "500000000000000" });
    expect(run.out.amount).toBe("777232000000000000");
    expect(typeof run.out.symbol).toBe("string");
  });

  it("returns an empty list for an address with no runs", async () => {
    client = { getBlockNumber: async () => 141_800_000n, getLogs: async () => [], getBlock: async () => ({ timestamp: 1n }) };
    const r = await call(USER);
    expect(r.status).toBe(200);
    expect(r.body.runs).toEqual([]);
  });

  it("answers 503 with a plain message when the chain cannot be read", async () => {
    client = { getBlockNumber: async () => Promise.reject(new Error("rpc down")) };
    const r = await call(USER);
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe("chain_unavailable");
    expect(JSON.stringify(r.body)).not.toContain("rpc down");
  });
});
