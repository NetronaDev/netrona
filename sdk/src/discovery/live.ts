import type { PublicClient } from "viem";
import type { Market, Registry } from "../types";
import { protocols, readMarketState, scanMarkets } from "./build";

/** A registry brought up to the chain head: markets created since the snapshot are added, every market's state is read at `block`. */
export type LiveRegistry = Registry & {
  /** unix seconds of `block` */
  blockTimestamp: number;
  /** block of the bundled full-pass snapshot this view grew from */
  snapshotBlock: number;
};

/**
 * Advance a registry to the chain head without a full pass.
 * Cost per call: one log query per indexed protocol and hub token for the blocks since `base.block`,
 * plus about 20 multicalls for the state of every market. The discovered-contracts list and factory
 * families stay as the snapshot has them; their own `discoveredThrough` / `familiesThrough` say how far they reach.
 */
export async function advanceRegistry(client: PublicClient, base: Registry, opts: { log?: (m: string) => void } = {}): Promise<LiveRegistry> {
  const head = await client.getBlock({ blockTag: "latest" });
  const to = head.number;
  const from = BigInt(base.block) + 1n;
  const stats = { ...base.stats };
  let markets: Market[] = base.markets;
  if (from <= to) {
    const delta = await scanMarkets(client, from, to, { log: opts.log, keepEmptyV4: 50 });
    const known = new Set(base.markets.map((m) => m.id.toLowerCase()));
    const fresh = delta.markets.filter((m) => !known.has(m.id.toLowerCase()));
    markets = [...base.markets, ...fresh];
    for (const k of ["uniswapV3ListedCandidates", "uniswapV3ListedPools", "uniswapV4ListedCandidates", "uniswapV4ListedPools", "morphoMarkets", "morphoListedMarkets", "morphoVaults", "deltaVaults", "deltaListedVaults"] as const) {
      stats[k] = (stats[k] ?? 0) + (delta.stats[k] ?? 0);
    }
  }
  markets = await readMarketState(client, markets, to);
  stats.uniswapV4LiquidPools = markets.filter((m) => m.kind === "uniswap-v4-pool" && BigInt(m.state.liquidity ?? "0") > 0n).length;
  stats.morphoListedVaults = markets.filter((m) => m.kind === "erc4626-vault").length;
  // Curated protocol facts (contracts, links) stay as the snapshot has them; only the market counts and notes move.
  const counted = new Map(protocols(markets, stats).map((p) => [p.id, p]));
  return {
    ...base,
    generatedAt: new Date(Number(head.timestamp) * 1000).toISOString(),
    block: Number(to),
    blockTimestamp: Number(head.timestamp),
    snapshotBlock: (base as Partial<LiveRegistry>).snapshotBlock ?? base.block,
    markets,
    stats,
    protocols: base.protocols.map((p) => {
      const c = counted.get(p.id);
      return c ? { ...p, indexed: c.indexed } : p;
    }),
  };
}
