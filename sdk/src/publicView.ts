import type { DetectedFactory, DiscoveredContract } from "./types";
import { safeSymbol, safeTag } from "./tokens";

/**
 * Text read from chain is written by whoever deployed the contract. Before the site or the public API shows it,
 * a name becomes a short safe tag and a symbol a plain ticker; a pool's own name() is not passed on at all.
 */
export function publicDiscovered(d: DiscoveredContract): DiscoveredContract {
  const { name, symbol, ...rest } = d;
  return {
    ...rest,
    ...(symbol ? { symbol: safeSymbol(symbol, d.address) } : {}),
    ...(name ? { name: safeTag(name, d.address) } : {}),
  };
}

export function publicFactory(f: DetectedFactory): DetectedFactory {
  const { poolName: _poolName, ...rest } = f;
  return rest;
}
