/**
 * Whether a quote in the review is too old to sign. A run under way is never interrupted, and a finished run
 * has nothing left to sign, so neither counts as stale.
 */
export function quoteStale(q: { at: number; now: number; running: boolean; done: boolean; maxAgeMs: number }): boolean {
  return q.at > 0 && !q.running && !q.done && q.now - q.at > q.maxAgeMs;
}
