#!/usr/bin/env node
// Compares two registry snapshots and exits 0 when the change matters to users, 1 when it does not.
// "Matters": a market, protocol or discovered contract was added or removed, or a market became funded or empty.
// Liquidity numbers move every block, so they alone never trigger a redeploy.
//   node scripts/registry-changed.mjs <old.json> <new.json>
import { readFileSync } from "node:fs";

const [a, b] = process.argv.slice(2);
const load = (f) => {
  try {
    return JSON.parse(readFileSync(f, "utf8"));
  } catch {
    return null;
  }
};
const before = load(a);
const after = load(b);
if (!after) {
  console.error("new registry missing or unreadable");
  process.exit(2);
}
if (!before) {
  console.log("no previous registry: changed");
  process.exit(0);
}

const big = (v) => {
  try {
    return BigInt(v ?? 0);
  } catch {
    return 0n;
  }
};
// Same rule as noLiquidity() in sdk/src/graph.ts.
const funded = (m) => {
  const s = m.state ?? {};
  switch (m.kind) {
    case "uniswap-v3-pool":
      return big(s.liquidity) > 0n;
    case "erc4626-vault":
      return big(s.totalAssets) > 0n;
    case "morpho-market":
      return big(s.totalSupplyAssets) > 0n;
    default:
      return true;
  }
};
const sig = (r) => ({
  markets: new Set(r.markets.map((m) => `${m.protocolId}:${m.id}:${funded(m) ? 1 : 0}`)),
  protocols: new Set(r.protocols.map((p) => `${p.id}:${p.integration}`)),
  discovered: new Set((r.discovered ?? []).map((d) => d.address.toLowerCase())),
});
const x = sig(before);
const y = sig(after);
const diff = (p, q) => [...q].filter((k) => !p.has(k));
const changes = {
  marketsAddedOrFlipped: diff(x.markets, y.markets).length,
  marketsRemovedOrFlipped: diff(y.markets, x.markets).length,
  protocols: diff(x.protocols, y.protocols).length + diff(y.protocols, x.protocols).length,
  discovered: diff(x.discovered, y.discovered).length,
};
const total = Object.values(changes).reduce((s, n) => s + n, 0);
console.log(JSON.stringify({ block: [before.block, after.block], ...changes }));
process.exit(total > 0 ? 0 : 1);
