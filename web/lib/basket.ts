/** Most tokens one basket can hold: a workflow has at most four branches. */
export const BASKET_MAX = 4;

/** Whole percents that add up to 100, as even as they can be: 3 tokens give 34, 33, 33. */
export function evenWeights(n: number): number[] {
  const base = Math.floor(100 / n);
  return Array.from({ length: n }, (_, i) => base + (i < 100 - base * n ? 1 : 0));
}

/** What is stopping the basket from being reviewed, in words; null when it is ready. */
export function basketProblem(amount: string, weights: number[]): string | null {
  if (!weights.length) return "Pick at least one token.";
  if (!/^\d+(\.\d{1,6})?$/.test(amount) || Number(amount) <= 0) return "Enter a USDG amount above zero, with at most 6 decimals.";
  if (weights.some((w) => !Number.isInteger(w) || w < 1)) return "Give every token a whole percent of 1 or more, or remove it.";
  const total = weights.reduce((a, b) => a + b, 0);
  if (total !== 100) return `The split adds up to ${total}%. It has to be 100%.`;
  return null;
}
