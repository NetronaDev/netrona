import { describe, expect, it } from "vitest";
import { BASKET_MAX, basketProblem, evenWeights } from "../lib/basket";

describe("basket", () => {
  it("splits evenly in whole percents that add up to 100", () => {
    for (let n = 1; n <= BASKET_MAX; n++) expect(evenWeights(n).reduce((a, b) => a + b, 0)).toBe(100);
    expect(evenWeights(3)).toEqual([34, 33, 33]);
  });

  it("says what stops a review", () => {
    expect(basketProblem("100", [])).toMatch(/Pick/);
    expect(basketProblem("", [100])).toMatch(/amount/);
    expect(basketProblem("0", [100])).toMatch(/amount/);
    expect(basketProblem("1.1234567", [100])).toMatch(/amount/);
    expect(basketProblem("100", [100, 0])).toMatch(/1 or more/);
    expect(basketProblem("100", [50, 40])).toMatch(/90%/);
    expect(basketProblem("100.5", [60, 40])).toBeNull();
  });
});
