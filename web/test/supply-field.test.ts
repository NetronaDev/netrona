import { describe, expect, it } from "vitest";
import { cellsFor } from "@/components/ntr/supply-field";

describe("the supply drawing", () => {
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  it("always draws 1,000 squares and rounds to the nearest whole one", () => {
    expect(cellsFor([513_140_000n, 486_860_000n], 1_000_000_000n)).toEqual([513, 487]);
    for (const v of [[1n, 1n, 1n], [999n, 1n], [333n, 333n, 334n], [7n, 0n, 13n]]) expect(sum(cellsFor(v, v.reduce((a, b) => a + b, 0n)))).toBe(1_000);
  });
  it("gives a small part one square and an empty one none", () => {
    expect(cellsFor([1_000_000_000n - 5n, 5n, 0n], 1_000_000_000n)).toEqual([999, 1, 0]);
  });
});
