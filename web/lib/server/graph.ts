import { ADDR, coreToken, CORE_TOKENS, deltaFullRangeAmounts, explorerAddress, priceFromSqrt, tokenLabel, type Market, type Registry } from "@netrona/sdk";
import { zeroAddress } from "viem";
import { protocolGraph } from "./data";

export type GraphEdge = {
  id: string;
  protocolId: string;
  adapterId: string;
  action: string;
  from: string;
  to: string;
  markets: number;
  executable: boolean;
};

export type GraphData = {
  block: number;
  tokens: Array<{ id: string; address: string; label: string }>;
  positions: Array<{ id: string; protocolId: string; label: string; protocolName: string }>;
  protocols: Array<{ id: string; name: string; integration: string }>;
  edges: GraphEdge[];
  unsupported: number;
};

type Full = GraphData & { marketIds: Map<string, Set<string>> };

/**
 * Compact form of the protocol graph: listed tokens are nodes, and vault shares or lending positions of one protocol
 * collapse into one "positions" node so the picture stays readable. Each edge keeps the markets behind it (server only,
 * for the pair detail), so the page itself stays small.
 */
const cache = new Map<number, Full>();
export function compactGraph(registry: Registry): Full {
  const hit = cache.get(registry.block);
  if (hit) return hit;
  const g = protocolGraph(registry);
  const core = new Set(CORE_TOKENS.map((t) => t.address.toLowerCase()));
  const tokenIds = new Set<string>();
  const edges = new Map<string, GraphEdge>();
  const marketIds = new Map<string, Set<string>>();
  const nodeOf = (a: string, protocolId: string) => {
    const k = a.toLowerCase();
    if (k === zeroAddress || core.has(k)) {
      tokenIds.add(k);
      return `t:${k}`;
    }
    return `pos:${protocolId}`;
  };
  const add = (key: string, mk: string) => marketIds.set(key, (marketIds.get(key) ?? new Set()).add(mk));
  for (const e of g.actions) {
    const a = nodeOf(e.tokenIn, e.protocolId);
    const b = e.tokenOut === zeroAddress ? `pos:${e.protocolId}` : nodeOf(e.tokenOut, e.protocolId);
    const key = `${e.protocolId}|${a}|${b}`;
    const cur = edges.get(key) ?? { id: key, protocolId: e.protocolId, adapterId: e.adapterId, action: e.action, from: a, to: b, markets: 0, executable: false };
    cur.markets++;
    cur.executable ||= e.status === "executable";
    edges.set(key, cur);
    add(key, e.marketId);
  }
  // read-only protocols still appear, linked to the tokens their markets hold
  for (const m of registry.markets) {
    const p = registry.protocols.find((x) => x.id === m.protocolId);
    if (!p || p.integration === "supported") continue;
    const [t0, t1] = m.tokens;
    if (!t0 || !t1 || !core.has(t0.toLowerCase()) || !core.has(t1.toLowerCase())) continue;
    tokenIds.add(t0.toLowerCase());
    tokenIds.add(t1.toLowerCase());
    const key = `${p.id}|t:${t0.toLowerCase()}|t:${t1.toLowerCase()}`;
    const cur = edges.get(key) ?? { id: key, protocolId: p.id, adapterId: "", action: "read", from: `t:${t0.toLowerCase()}`, to: `t:${t1.toLowerCase()}`, markets: 0, executable: false };
    cur.markets++;
    edges.set(key, cur);
    add(key, m.id);
  }
  tokenIds.add(zeroAddress);
  const positions = new Set([...edges.values()].flatMap((e) => [e.from, e.to]).filter((x) => x.startsWith("pos:")));
  const out: Full = {
    block: registry.block,
    tokens: [...tokenIds].map((a) => ({ id: `t:${a}`, address: a, label: a === zeroAddress ? "ETH" : tokenLabel(registry, a) })),
    positions: [...positions].map((id) => {
      const pid = id.slice(4);
      const p = registry.protocols.find((x) => x.id === pid);
      const label = pid === "morpho-blue" ? "Lending positions" : pid.startsWith("uniswap") ? "Liquidity positions" : pid === "delta" ? "Staked vault shares" : pid === "texel" ? "Texel credits" : pid === "priors" ? "Pool shares, lent" : "Vault shares";
      return { id, protocolId: pid, label, protocolName: p?.name ?? pid };
    }),
    protocols: registry.protocols.map((p) => ({ id: p.id, name: p.name, integration: p.integration })),
    edges: [...edges.values()],
    unsupported: g.unsupported.length,
    marketIds,
  };
  cache.clear();
  cache.set(registry.block, out);
  return out;
}

/** The graph without the server-only market lists, for the page. */
export function publicGraph(registry: Registry): GraphData {
  const { marketIds: _drop, ...rest } = compactGraph(registry);
  return rest;
}

const Q96 = 2n ** 96n;
const decOf = (a: string) => (a.toLowerCase() === zeroAddress ? 18 : (coreToken(a)?.decimals ?? 18));
const symOf = (reg: Registry, a: string) => tokenLabel(reg, a);
/** Raw integer to a short decimal string with up to 6 significant digits. */
function units(raw: bigint, dec: number): string {
  const v = Number(raw) / 10 ** dec;
  if (!Number.isFinite(v)) return "0";
  if (v === 0) return "0";
  if (v >= 1000) return Math.round(v).toLocaleString("en-US");
  return Number(v.toPrecision(6)).toString();
}

export type PairMarket = {
  id: string;
  protocolId: string;
  protocolName: string;
  kind: Market["kind"];
  name: string;
  executable: boolean;
  /** explorer link for the pool, market or vault contract */
  link: string;
  /** what the row shows, each value read from chain and kept as text so units stay exact */
  facts: Array<{ label: string; value: string }>;
  /** a size to sort by inside one kind: depth near the price, supply or assets */
  weight: number;
};

/** Everything behind one line of the map: the markets on both directions of the node pair, deepest first. */
export function pairDetail(registry: Registry, a: string, b: string): PairMarket[] {
  const g = compactGraph(registry);
  const ids = new Set<string>();
  const exec = new Set<string>();
  for (const e of g.edges) {
    if (!((e.from === a && e.to === b) || (e.from === b && e.to === a))) continue;
    for (const id of g.marketIds.get(e.id) ?? []) {
      ids.add(id);
      if (e.executable) exec.add(id);
    }
  }
  const protocolName = (pid: string) => registry.protocols.find((p) => p.id === pid)?.name ?? pid;
  const rows: PairMarket[] = [];
  for (const id of ids) {
    const m = registry.markets.find((x) => x.id === id);
    if (!m) continue;
    const facts: PairMarket["facts"] = [];
    let weight = 0;
    let name = m.name ?? "";
    let link = m.address ? explorerAddress(m.address) : explorerAddress(m.protocolId === "uniswap-v4" ? ADDR.UNI_V4_POOL_MANAGER : ADDR.MORPHO_BLUE);
    if (m.kind === "uniswap-v3-pool" || m.kind === "uniswap-v4-pool") {
      const [t0, t1] = m.tokens as [string, string];
      const fee = Number(m.params.fee ?? 0);
      name = `${symOf(registry, t0)} / ${symOf(registry, t1)}`;
      // 0x800000 is Uniswap V4's dynamic fee flag: the hook sets the fee on each swap
      facts.push({ label: "Fee", value: m.kind === "uniswap-v4-pool" && fee === 0x800000 ? "Set by the hook" : `${(fee / 10_000).toFixed(fee % 100 ? 3 : 2).replace(/0+$/, "").replace(/\.$/, "")}%` });
      const L = BigInt(m.state.liquidity ?? "0");
      const sp = BigInt(m.state.sqrtPriceX96 ?? "0");
      if (sp > 0n) {
        const p = priceFromSqrt(sp, decOf(t0), decOf(t1));
        facts.push({ label: "Price", value: `1 ${symOf(registry, t0)} = ${Number(p.toPrecision(6))} ${symOf(registry, t1)}` });
        // tokens the active liquidity holds between the price and 2% either way: x = L(1/√P - 1/√Pb), y = L(√P - √Pa),
        // with √Pb = √P·√1.02 and √Pa = √P/√1.02, so both sides scale by 1 - 1/√1.02 = 0.009852
        const k = 9_852n;
        const r0 = (L * Q96 * k) / sp / 1_000_000n;
        const r1 = (L * sp * k) / Q96 / 1_000_000n;
        facts.push({ label: "Within 2% of price", value: `${units(r0, decOf(t0))} ${symOf(registry, t0)} + ${units(r1, decOf(t1))} ${symOf(registry, t1)}` });
        weight = Number(r0) / 10 ** decOf(t0) + (Number(r1) / 10 ** decOf(t1)) / (p || 1);
      } else {
        facts.push({ label: "Price", value: "Not set" });
      }
      if (m.kind === "uniswap-v4-pool" && typeof m.params.hooks === "string" && m.params.hooks !== zeroAddress) facts.push({ label: "Hooks", value: `${m.params.hooks.slice(0, 6)}…${m.params.hooks.slice(-4)}` });
    } else if (m.kind === "morpho-market") {
      const loan = String(m.params.loanToken ?? "");
      const lltv = BigInt(String(m.params.lltv ?? "0"));
      const supply = BigInt(m.state.totalSupplyAssets ?? "0");
      const borrow = BigInt(m.state.totalBorrowAssets ?? "0");
      facts.push({ label: "LLTV", value: `${Number(lltv * 1000n / 10n ** 18n) / 10}%` });
      facts.push({ label: "Supplied", value: `${units(supply, decOf(loan))} ${symOf(registry, loan)}` });
      facts.push({ label: "Borrowed", value: `${units(borrow, decOf(loan))} ${symOf(registry, loan)}` });
      if (supply > 0n) facts.push({ label: "Utilisation", value: `${Number((borrow * 1000n) / supply) / 10}%` });
      weight = Number(supply) / 10 ** decOf(loan);
    } else if (m.kind === "orbio-exchange") {
      const [usdg, credit] = m.tokens as [string, string];
      const forSale = BigInt(m.state.creditAtoms ?? "0");
      const asked = BigInt(m.state.usdgAtoms ?? "0");
      const best = Number(m.state.bestPrice ?? 0);
      name = "Orbio CREDIT exchange";
      facts.push({ label: "For sale", value: `${units(forSale, decOf(credit))} ${symOf(registry, credit)} for ${units(asked, decOf(usdg))} ${symOf(registry, usdg)}` });
      if (best > 0) facts.push({ label: "Cheapest ask", value: `1 ${symOf(registry, credit)} = ${best / 10_000} ${symOf(registry, usdg)}` });
      if (m.state.feeBps) facts.push({ label: "Exchange fee", value: `${Number(m.state.feeBps) / 100}% of the USDG put in` });
      facts.push({ label: "Direction", value: `Buys ${symOf(registry, credit)} only` });
      weight = Number(asked) / 10 ** decOf(usdg);
    } else if (m.kind === "delta-vault") {
      const [t0, t1] = m.tokens as [string, string];
      const fee = Number(m.params.fee ?? 0);
      const sp = BigInt(m.state.sqrtPriceX96 ?? "0");
      const { amount0, amount1 } = deltaFullRangeAmounts(BigInt(m.state.totalLiquidity ?? "0"), sp);
      facts.push({ label: "Position", value: `Full range in the ${symOf(registry, t0)} / ${symOf(registry, t1)} ${fee / 10_000}% Uniswap V3 pool` });
      facts.push({ label: "In the vault", value: `${units(amount0, decOf(t0))} ${symOf(registry, t0)} + ${units(amount1, decOf(t1))} ${symOf(registry, t1)}` });
      const supply = BigInt(m.state.totalSupply ?? "0");
      if (supply > 0n && m.state.totalStaked) facts.push({ label: "Staked", value: `${Number((BigInt(m.state.totalStaked) * 1000n) / supply) / 10}% of shares` });
      const cut = Number(m.params.feeBps ?? 0);
      facts.push({ label: "Rewards", value: `Pool fees in WETH to staked shares${cut > 0 ? `, ${cut / 100}% to Delta` : ""}` });
      const p = sp > 0n ? priceFromSqrt(sp, decOf(t0), decOf(t1)) : 0;
      weight = Number(amount0) / 10 ** decOf(t0) + (p ? Number(amount1) / 10 ** decOf(t1) / p : 0);
      if (m.address) link = explorerAddress(m.address);
    } else if (m.kind === "texel-credits") {
      const usdg = m.tokens[0] ?? "";
      facts.push({ label: "Held for unused credits", value: `${units(BigInt(m.state.usdgHeld ?? "0"), decOf(usdg))} ${symOf(registry, usdg)}` });
      facts.push({ label: "One payment", value: `5 to 1,000 ${symOf(registry, usdg)}, straight from your wallet` });
      facts.push({ label: "Credits", value: "Added by Texel to the wallet that pays; refunds are asked for on texel.run" });
      weight = Number(m.state.usdgHeld ?? "0") / 10 ** decOf(usdg);
      if (m.address) link = explorerAddress(m.address);
    } else if (m.kind === "blend-basket") {
      const supply = BigInt(m.state.totalSupply ?? "0");
      facts.push({ label: "Holds", value: String(m.params.assets ?? "") });
      facts.push({ label: "Shares", value: units(supply, 18) });
      facts.push({ label: "Trade", value: "Bought with USDG and sold back to it, straight from your wallet" });
      weight = Number(supply) / 1e18;
      if (m.address) link = explorerAddress(m.address);
    } else if (m.kind === "priors-pool") {
      const usdg = m.tokens[0] ?? "";
      const total = BigInt(m.state.totalAssets ?? "0");
      const idle = BigInt(m.state.poolLiquidity ?? "0");
      const shares = BigInt(m.state.totalShares ?? "0");
      facts.push({ label: "In the pool", value: `${units(total, decOf(usdg))} ${symOf(registry, usdg)}, ${units(total - idle, decOf(usdg))} lent to agents` });
      if (shares > 0n) facts.push({ label: "One share pays", value: `${Number((total * 10_000n) / shares) / 10_000} ${symOf(registry, usdg)}` });
      facts.push({ label: "Exit", value: "From the USDG the pool holds; 0.5% within 7 days of a deposit" });
      weight = Number(total) / 10 ** decOf(usdg);
      if (m.address) link = explorerAddress(m.address);
    } else if (m.kind === "erc4626-vault") {
      const asset = m.tokens[0] ?? "";
      const assets = BigInt(m.state.totalAssets ?? "0");
      facts.push({ label: "Assets", value: `${units(assets, decOf(asset))} ${symOf(registry, asset)}` });
      weight = Number(assets) / 10 ** decOf(asset);
      if (m.address) link = explorerAddress(m.address);
    }
    rows.push({ id, protocolId: m.protocolId, protocolName: protocolName(m.protocolId), kind: m.kind, name, executable: exec.has(id), link, facts, weight });
  }
  // pools first, then lending markets, then vaults; inside each, ready to run first and the largest first
  const rank = (k: Market["kind"]) => (k === "uniswap-v3-pool" || k === "uniswap-v4-pool" ? 0 : k === "morpho-market" ? 1 : 2);
  return rows.sort((x, y) => rank(x.kind) - rank(y.kind) || Number(y.executable) - Number(x.executable) || y.weight - x.weight);
}
