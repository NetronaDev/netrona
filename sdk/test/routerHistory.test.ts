import { describe, expect, it, vi } from "vitest";
import type { Address, Hex, PublicClient } from "viem";
import { logWindows, readRouterRuns } from "../src/routerHistory";

const router = "0x00000000000000000000000000000000000000aa" as Address;
const user = "0x00000000000000000000000000000000000000bb" as Address;
const tIn = "0x00000000000000000000000000000000000000c1" as Address;
const tOut = "0x00000000000000000000000000000000000000c2" as Address;
const log = (block: bigint, logIndex: number, amountIn = 10n) => ({
  transactionHash: (("0x" + block.toString(16).padStart(64, "0")) as Hex),
  blockNumber: block,
  logIndex,
  args: { user, tokenIn: tIn, amountIn, tokenOut: tOut, amountOut: 7n, fee: 1n, steps: 2n },
});

describe("logWindows", () => {
  it("covers the range newest first without gaps or overlap", () => {
    const w = logWindows(100n, 125n, 10n);
    expect(w).toEqual([
      { fromBlock: 116n, toBlock: 125n },
      { fromBlock: 106n, toBlock: 115n },
      { fromBlock: 100n, toBlock: 105n },
    ]);
  });
  it("is one window when the range fits", () => {
    expect(logWindows(5n, 5n, 10n)).toEqual([{ fromBlock: 5n, toBlock: 5n }]);
  });
  it("is empty when the head is before the start or the span is not positive", () => {
    expect(logWindows(10n, 9n)).toEqual([]);
    expect(logWindows(0n, 9n, 0n)).toEqual([]);
  });
  it("stops at the window cap", () => {
    expect(logWindows(0n, 1_000n, 10n, 3)).toHaveLength(3);
  });
  it("keeps every window inside the RPC limit of 10,000,000 blocks", () => {
    for (const w of logWindows(141_761_239n, 200_000_000n)) expect(w.toBlock - w.fromBlock + 1n <= 10_000_000n).toBe(true);
  });
});

describe("readRouterRuns", () => {
  it("asks only for this user's runs and returns them newest first with block times", async () => {
    const getLogs = vi.fn().mockResolvedValueOnce([log(150n, 0), log(160n, 1), log(160n, 4)]);
    const client = {
      getBlockNumber: async () => 200n,
      getLogs,
      getBlock: async ({ blockNumber }: { blockNumber: bigint }) => {
        if (blockNumber === 150n) throw new Error("gone");
        return { timestamp: blockNumber * 10n };
      },
    } as unknown as PublicClient;
    const r = await readRouterRuns(client, router, user, 100n);
    expect(getLogs).toHaveBeenCalledTimes(1);
    expect(getLogs.mock.calls[0]![0]).toMatchObject({ address: router, args: { user }, fromBlock: 100n, toBlock: 200n });
    expect(r.runs.map((x) => [x.block, x.logIndex])).toEqual([
      [160n, 4],
      [160n, 1],
      [150n, 0],
    ]);
    expect(r.runs[0]).toMatchObject({ tokenIn: tIn, tokenOut: tOut, amountIn: 10n, amountOut: 7n, fee: 1n, steps: 2, time: 1600 });
    expect(r.runs[2]!.time).toBeUndefined();
  });

  it("stops searching older windows once it has enough rows, and keeps the limit", async () => {
    const getLogs = vi.fn().mockResolvedValue([log(30_000_000n, 0), log(30_000_001n, 0)]);
    const client = { getLogs, getBlock: async () => ({ timestamp: 1n }) } as unknown as PublicClient;
    const r = await readRouterRuns(client, router, user, 0n, { limit: 1, head: 30_000_001n });
    expect(getLogs).toHaveBeenCalledTimes(1);
    expect(r.runs).toHaveLength(1);
    expect(r.runs[0]!.block).toBe(30_000_001n);
  });

  it("returns nothing for an address that never ran a plan", async () => {
    const client = { getBlockNumber: async () => 50n, getLogs: async () => [], getBlock: async () => ({ timestamp: 1n }) } as unknown as PublicClient;
    expect((await readRouterRuns(client, router, user, 10n)).runs).toEqual([]);
  });

  it("passes a chain failure up so the caller can answer with an error", async () => {
    const client = { getBlockNumber: async () => 50n, getLogs: async () => Promise.reject(new Error("rpc down")) } as unknown as PublicClient;
    await expect(readRouterRuns(client, router, user, 10n)).rejects.toThrow("rpc down");
  });
});
