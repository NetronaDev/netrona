import { describe, expect, it } from "vitest";
import { BIRTH_TOPICS, birthsFromLogs } from "../src/discovery/births";

const Z = `0x${"0".repeat(64)}` as const;
const owner = `0x${"0".repeat(24)}${"ab".repeat(20)}` as const;
const one = `0x${"0".repeat(63)}1` as const;
const two = `0x${"0".repeat(63)}2` as const;
const log = (address: string, topics: string[], data: string, block: number) =>
  ({ address, topics, data, blockNumber: `0x${block.toString(16)}`, transactionHash: `0x${block.toString(16).padStart(64, "0")}` }) as never;
const A = "0x00000000000000000000000000000000000000a1";
const B = "0x00000000000000000000000000000000000000b2";

describe("new contracts from birth events", () => {
  it("counts an ownership transfer from the zero address", () => {
    const r = birthsFromLogs([log(A, [BIRTH_TOPICS.ownership, Z, owner], "0x", 10)]);
    expect(r).toHaveLength(1);
    expect(r[0]!.signal).toBe("owner");
  });

  it("ignores an ownership handover between two owners", () => {
    expect(birthsFromLogs([log(A, [BIRTH_TOPICS.ownership, owner, Z], "0x", 10)])).toEqual([]);
  });

  it("counts the first initializer and ignores a reinitializer", () => {
    expect(birthsFromLogs([log(A, [BIRTH_TOPICS.init8], one, 5)])).toHaveLength(1);
    expect(birthsFromLogs([log(A, [BIRTH_TOPICS.init64], two, 5)])).toEqual([]);
  });

  it("keeps one entry per contract at its earliest block, newest contracts first", () => {
    const r = birthsFromLogs([
      log(A, [BIRTH_TOPICS.init64], one, 7),
      log(A, [BIRTH_TOPICS.ownership, Z, owner], "0x", 6),
      log(B, [BIRTH_TOPICS.init8], one, 9),
    ]);
    expect(r.map((b) => [b.address.toLowerCase(), b.block])).toEqual([[B, 9], [A, 6]]);
  });
});
