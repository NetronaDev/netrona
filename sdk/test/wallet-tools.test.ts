import { describe, expect, it } from "vitest";
import { approvalPairs, ladderProblem, ladderTxs, rungAmounts, vaultFlows } from "../src";

const A = "0x0000000000000000000000000000000000000001";
const B = "0x0000000000000000000000000000000000000002";
const topic = (a: string) => `0x${a.slice(2).padStart(64, "0")}` as `0x${string}`;

describe("allowances", () => {
  it("keeps one pair per token and spender and skips ERC-721 approvals", () => {
    const log = { address: A as `0x${string}`, topics: [topic(A), topic(A), topic(B)] };
    expect(approvalPairs([log, log, { ...log, topics: [...log.topics, topic(B)] }])).toEqual([{ token: A, spender: B }]);
  });
});

describe("vault flows", () => {
  it("matches deposits and withdrawals to the share movements of the same transaction", () => {
    const flows = vaultFlows(
      [
        { tx: "0x1", direction: "in", shares: 90n },
        { tx: "0x2", direction: "out", shares: 40n },
      ],
      [
        { tx: "0x1", kind: "deposit", assets: 100n, shares: 90n },
        { tx: "0x2", kind: "withdraw", assets: 50n, shares: 40n },
      ],
    );
    expect(flows).toEqual({ deposited: 100n, withdrawn: 50n, netShares: 50n });
  });

  it("gives no figure when shares moved as a plain transfer", () => {
    expect(vaultFlows([{ tx: "0x3", direction: "in", shares: 5n }], [])).toBeNull();
  });

  it("uses each event once", () => {
    const move = { tx: "0x1" as const, direction: "in" as const, shares: 5n };
    expect(vaultFlows([move, move], [{ tx: "0x1", kind: "deposit", assets: 5n, shares: 5n }])).toBeNull();
  });
});

describe("ladder", () => {
  const rungs = [
    { percent: 33, gainPct: 5 },
    { percent: 33, gainPct: 10 },
    { percent: 34, gainPct: 20 },
  ];

  it("checks the rungs", () => {
    expect(ladderProblem(rungs)).toBeNull();
    expect(ladderProblem(rungs.slice(0, 1))).toMatch(/2 to/);
    expect(ladderProblem([rungs[0]!, rungs[1]!])).toMatch(/66%/);
    expect(ladderProblem([rungs[1]!, rungs[0]!, rungs[2]!])).toMatch(/higher/);
    expect(ladderProblem([{ percent: 50, gainPct: 0 }, { percent: 50, gainPct: 5 }])).toMatch(/above/);
  });

  it("splits an amount with nothing left over", () => {
    expect(rungAmounts(1_000_000_000_000_000_001n, rungs).reduce((a, b) => a + b, 0n)).toBe(1_000_000_000_000_000_001n);
  });

  it("approves the total once, exactly, then creates one rule per rung", () => {
    const dep = { chainId: 4663, router: A, automation: B, adapters: {} } as never;
    const steps = [{ adapter: A, tokenIn: A, tokenOut: B, minOut: 0n, data: "0x" }] as never;
    const input = (amountPerRun: bigint) => ({ amountPerRun, minOutPerRun: 1n, maxRuns: 1, intervalSeconds: 0, start: 0, expiry: 2_000_000_000 });
    const txs = ladderTxs(dep, [{ steps, input: input(3n) }, { steps, input: input(7n) }], 0n, 5n);
    expect(txs.map((t) => t.kind)).toEqual(["approval", "action", "action"]);
    expect(txs[0]!.data.endsWith((15).toString(16).padStart(64, "0"))).toBe(true);
  });
});
