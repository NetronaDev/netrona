/**
 * What an NTR balance opens on Netrona. Everything here reads `NTR.balanceOf(wallet)` at the moment it is needed:
 * nothing is locked, spent or paid out. One unit is 200,000 NTR and every limit is counted in units, so a holder can
 * read one number and know all of them. A limit may be raised for holders later, never lowered.
 */
const E18 = 10n ** 18n;

/** NTR in one access unit. */
export const NTR_UNIT = 200_000n * E18;

/**
 * Netrona Pass: a wallet that holds this much NTR. It is a balance read like every other limit here, so it opens with
 * the tokens and closes when they leave. The amount may go down later, never up.
 */
export const PASS_NTR = 1_000_000n * E18;
/** Seconds between two checks of an open order by Netrona's keeper. */
export const ORDER_CHECK_SEC = { standard: 60, pass: 10 } as const;

/** Netrona's keeper runs this many orders for every wallet, and one more per unit. */
export const ORDER_SLOTS = { free: 1, perUnit: 1, max: 100 } as const;
/** "Say it, build it" drafts per day. */
export const SAY_PER_DAY = { free: 60, perUnit: 20, max: 300 } as const;
/** Requests per minute to the HTTP API. */
export const API_PER_MINUTE = { free: 120, perUnit: 120, max: 1_200 } as const;
/** Requests per minute to the read-only RPC relay (used by the site and by the MCP server with a key). */
export const RPC_PER_MINUTE = { free: 600, perUnit: 600, max: 6_000 } as const;
/** NTR an author holds per featured workflow in the marketplace, and the most one author can feature. */
export const FEATURED = { ntrPerWorkflow: 1_000_000n * E18, max: 3 } as const;
/** NTR locked behind a Pons coin before Netrona opens routes to it. */
export const COIN_LOCK_NTR = 5_000_000n * E18;

type Limit = { free: number; perUnit: number; max: number };

/** Whole units in a balance. A balance that could not be read counts as zero units, so the free limits always hold. */
export function ntrUnits(balance: bigint | null | undefined): number {
  if (!balance || balance < NTR_UNIT) return 0;
  const u = balance / NTR_UNIT;
  return u > 1_000_000n ? 1_000_000 : Number(u);
}

/** True when a balance opens Netrona Pass. A balance that could not be read does not. */
export const hasPass = (balance: bigint | null | undefined): boolean => !!balance && balance >= PASS_NTR;
/** NTR still missing for the Pass; zero once it is open. */
export const passMissing = (balance: bigint | null | undefined): bigint => (hasPass(balance) ? 0n : PASS_NTR - (balance ?? 0n));
export const orderCheckSec = (balance: bigint | null | undefined): number => (hasPass(balance) ? ORDER_CHECK_SEC.pass : ORDER_CHECK_SEC.standard);

const limitOf = (l: Limit, balance: bigint | null | undefined) => Math.min(l.max, l.free + l.perUnit * ntrUnits(balance));

export const orderSlots = (balance: bigint | null | undefined): number => limitOf(ORDER_SLOTS, balance);
export const sayPerDay = (balance: bigint | null | undefined): number => limitOf(SAY_PER_DAY, balance);
export const apiPerMinute = (balance: bigint | null | undefined): number => limitOf(API_PER_MINUTE, balance);
export const rpcPerMinute = (balance: bigint | null | undefined): number => limitOf(RPC_PER_MINUTE, balance);

export function featuredSlots(balance: bigint | null | undefined): number {
  if (!balance || balance <= 0n) return 0;
  const n = balance / FEATURED.ntrPerWorkflow;
  return n >= BigInt(FEATURED.max) ? FEATURED.max : Number(n);
}

/** Every limit for one balance, for a page or an API answer. */
export function ntrAccess(balance: bigint | null | undefined) {
  return {
    pass: hasPass(balance),
    passMissing: passMissing(balance),
    orderCheckSec: orderCheckSec(balance),
    units: ntrUnits(balance),
    orders: orderSlots(balance),
    sayPerDay: sayPerDay(balance),
    apiPerMinute: apiPerMinute(balance),
    rpcPerMinute: rpcPerMinute(balance),
    featured: featuredSlots(balance),
  };
}

/**
 * Listings shown in the marketplace's Featured section: the newest workflows of authors who hold NTR, as many per
 * author as their balance covers. Order is publish order, never the size of the balance.
 */
export function featuredListings<T extends { id: number; author: string }>(listings: T[], balances: ReadonlyMap<string, bigint | null>): Array<{ id: number; held: bigint }> {
  const used = new Map<string, number>();
  const out: Array<{ id: number; held: bigint }> = [];
  for (const l of [...listings].sort((a, b) => b.id - a.id)) {
    const k = l.author.toLowerCase();
    const held = balances.get(k) ?? null;
    const n = used.get(k) ?? 0;
    if (held === null || n >= featuredSlots(held)) continue;
    used.set(k, n + 1);
    out.push({ id: l.id, held });
  }
  return out;
}
