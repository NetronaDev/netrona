import { describe, expect, it } from "vitest";
import { quoteStale } from "@/lib/quote";

const base = { at: 1_000, now: 1_000, running: false, done: false, maxAgeMs: 180_000 };

describe("quoteStale", () => {
  it("is fresh inside the window and stale after it", () => {
    expect(quoteStale(base)).toBe(false);
    expect(quoteStale({ ...base, now: 1_000 + 180_000 })).toBe(false);
    expect(quoteStale({ ...base, now: 1_000 + 180_001 })).toBe(true);
  });

  it("never marks a run under way or a finished run as expired", () => {
    expect(quoteStale({ ...base, now: 1_000_000, running: true })).toBe(false);
    expect(quoteStale({ ...base, now: 1_000_000, done: true })).toBe(false);
  });

  it("is not stale before any quote exists", () => {
    expect(quoteStale({ ...base, at: 0, now: 1_000_000 })).toBe(false);
  });
});
