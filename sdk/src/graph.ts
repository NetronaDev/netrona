import { zeroAddress, type Address } from "viem";
import { adapterForMarket } from "./adapters";
import { ADDR } from "./chain";
import { LINKY, coreToken, safeSymbol, safeTag } from "./tokens";
import { isWorkflowVault } from "./curated";
import type { Edge, Market, Registry } from "./types";

/**
 * On-chain protocol graph (brief §5). It is the data structure the planner searches, not a picture:
 * token nodes are linked by action edges (one per adapter + market + direction). Structural nodes (protocols,
 * markets) and edges (holds, belongs-to, depends-on) are included for the explorer and for agents.
 */
export type NodeKind = "token" | "protocol" | "market" | "position";
export type GraphNode = { id: string; kind: NodeKind; label: string; protocolId?: string; address?: string };
export type StructEdge = { from: string; to: string; kind: "belongs-to" | "holds" | "wraps" | "issues-shares" | "credits-position" };

export type ProtocolGraph = {
  nodes: GraphNode[];
  actions: Edge[]; // token -> token (or position) executable / theoretical edges
  structure: StructEdge[];
  unsupported: Array<{ marketId: string; protocolId: string; reason: string }>;
};

export function tokenLabel(reg: Registry, a: string): string {
  if (a.toLowerCase() === zeroAddress) return "ETH";
  const t = coreToken(a);
  if (t) return t.symbol;
  const v = reg.markets.find((m) => m.shareToken?.toLowerCase() === a.toLowerCase());
  if (v) return safeSymbol(v.symbol, a);
  return safeSymbol(undefined, a);
}

/** Reason given for a vault that is listed but not on Netrona's curated list. */
export const DISCOVERED = "Discovered: not on Netrona's curated vault list";

export function buildGraph(reg: Registry, opts: { curated?: (address: string | undefined) => boolean } = {}): ProtocolGraph {
  const curated = opts.curated ?? isWorkflowVault;
  const nodes = new Map<string, GraphNode>();
  const actions: Edge[] = [];
  const structure: StructEdge[] = [];
  const unsupported: ProtocolGraph["unsupported"] = [];
  const addToken = (a: Address) => {
    const id = `token:${a.toLowerCase()}`;
    if (!nodes.has(id)) nodes.set(id, { id, kind: "token", label: tokenLabel(reg, a), address: a });
    return id;
  };

  for (const p of reg.protocols) nodes.set(`protocol:${p.id}`, { id: `protocol:${p.id}`, kind: "protocol", label: p.name, protocolId: p.id });

  for (const m of reg.markets) {
    const mid = `market:${m.id.toLowerCase()}`;
    nodes.set(mid, { id: mid, kind: "market", label: marketLabel(reg, m), protocolId: m.protocolId, address: m.address });
    structure.push({ from: mid, to: `protocol:${m.protocolId}`, kind: "belongs-to" });
    for (const t of m.tokens) structure.push({ from: mid, to: addToken(t), kind: "holds" });
    if (m.shareToken) structure.push({ from: mid, to: addToken(m.shareToken), kind: "issues-shares" });

    // a vault that is neither curated nor a partner's is "discovered": listed, never an action
    if (m.kind === "erc4626-vault" && !curated(m.address)) {
      unsupported.push({ marketId: m.id, protocolId: m.protocolId, reason: DISCOVERED });
      continue;
    }
    const ad = adapterForMarket(m);
    if (!ad) {
      unsupported.push({ marketId: m.id, protocolId: m.protocolId, reason: "No execution adapter yet (read only)" });
      continue;
    }
    const dry = noLiquidity(m);
    for (const e of ad.edges(m, reg)) {
      if (dry && e.status === "executable") {
        e.status = "theoretical";
        e.reason = dry;
      }
      addToken(e.tokenIn);
      if (e.tokenOut !== zeroAddress) addToken(e.tokenOut);
      else structure.push({ from: mid, to: `position:${m.id.toLowerCase()}`, kind: "credits-position" });
      actions.push(e);
    }
  }
  // ETH <-> WETH is always available (router wraps / unwraps).
  structure.push({ from: addToken(zeroAddress as Address), to: addToken(ADDR.WETH), kind: "wraps" });
  nodes.get(`token:${zeroAddress}`)!.label = "ETH";
  return { nodes: [...nodes.values()], actions, structure, unsupported };
}

const big = (s: string | undefined) => {
  try {
    return BigInt(s ?? "0");
  } catch {
    return 0n;
  }
};

/**
 * A market with nothing in it at the indexed block cannot carry a real route, so its edges are theoretical.
 * This is a fact read from chain, not a rating. Returns the reason, or null when the market holds liquidity.
 */
export function noLiquidity(m: Market): string | null {
  switch (m.kind) {
    case "uniswap-v3-pool":
    case "uniswap-v4-pool":
      return big(m.state.liquidity) > 0n ? null : "No in-range liquidity at the indexed block";
    case "erc4626-vault":
      return big(m.state.totalAssets) > 0n ? null : "Vault holds no assets at the indexed block";
    case "morpho-market":
      return big(m.state.totalSupplyAssets) > 0n ? null : "Market has no supply at the indexed block";
    case "orbio-exchange":
      if (m.state.paused === "true") return "Orbio has paused the exchange";
      return big(m.state.creditAtoms) > 0n ? null : "No CREDIT for sale at the indexed block";
    case "delta-vault":
      return big(m.state.totalLiquidity) > 0n ? null : "Vault holds no liquidity at the indexed block";
    case "texel-credits":
      return m.state.operator && !/^0x0{40}$/.test(m.state.operator) ? null : "Texel is not taking payments right now";
    case "blend-basket":
      // shares are minted on demand from each asset's pool; a paused basket still sells
      return m.state.totalSupply === undefined ? "The basket could not be read at the indexed block" : null;
    case "priors-pool":
      if (m.state.seeded === "false") return "The pool is not open yet";
      return big(m.state.totalAssets) > 0n ? null : "Pool holds no USDG at the indexed block";
    default:
      return null;
  }
}

/** Words curators use for vaults they are still trying out. Matched as whole words in the vault name. */
const TRIAL_NAME = /\b(demo|test\w*|qa|pilot|beta|develop(ment)?|dev|sandbox|staging|sample|mock)\b/i;
/** Smallest balance a vault needs to be listed by default, per asset kind (about 100 US dollars or more). */
const MIN_ASSETS: Record<string, number> = { stablecoin: 100, native: 0.03, wrapped: 0.03, stock: 0.5 };

/** Robinhood Chain makes a block about every 101 ms: 7 days is about 6,000,000 blocks. */
export const MIN_VAULT_AGE_BLOCKS = 6_000_000;

/**
 * Why a vault is left out of default lists and refused in shared links, or null when it is listed: its name marks it
 * as a trial (demo, test, pilot, beta, develop) or reads like a link, it holds less than the minimum for its asset, or
 * (when `head` is given) it is younger than 7 days. Every vault stays in the registry and the API.
 */
export function minorVault(m: Market, head?: number): string | null {
  if (m.kind !== "erc4626-vault") return null;
  if (m.name && TRIAL_NAME.test(m.name)) return "Name marks a trial vault";
  if (m.name && LINKY.test(m.name)) return "Name reads like a link";
  if (head !== undefined && m.createdBlock !== undefined && head - Number(m.createdBlock) < MIN_VAULT_AGE_BLOCKS) return "Younger than 7 days";
  const t = coreToken(m.tokens[0] ?? "");
  const min = t ? MIN_ASSETS[t.kind] : undefined;
  if (t && min !== undefined) {
    const held = Number(big(m.state.totalAssets)) / 10 ** t.decimals;
    if (held < min) return `Holds less than ${min} ${t.symbol}`;
  }
  return null;
}

const dupNames = new WeakMap<Registry, Set<string>>();
/** names shared by more than one market (e.g. four WETH / USDG markets with the same LLTV and other oracles) */
function sharedNames(reg: Registry): Set<string> {
  let s = dupNames.get(reg);
  if (!s) {
    const seen = new Set<string>();
    s = new Set<string>();
    for (const x of reg.markets) {
      if (!x.name) continue;
      if (seen.has(x.name)) s.add(x.name);
      seen.add(x.name);
    }
    dupNames.set(reg, s);
  }
  return s;
}

/** Short tag for a vault: its name cut to a safe tag, or its short address when the name reads like a link. */
export function vaultTag(m: Market): string {
  return safeTag(m.name, m.address ?? m.id);
}

/** Display name of a market. When two markets share a name, the start of the market id tells them apart. */
export function marketLabel(reg: Registry, m: Market): string {
  if (m.kind === "erc4626-vault") return sharedNames(reg).has(m.name ?? "") ? `${vaultTag(m)} · ${m.id.slice(0, 6)}` : vaultTag(m);
  if (m.name) return sharedNames(reg).has(m.name) ? `${m.name} · ${m.id.slice(0, 6)}` : m.name;
  const pair = m.tokens.map((t) => tokenLabel(reg, t)).join(" / ");
  if (m.kind === "uniswap-v3-pool") return `${pair} · ${(Number(m.params.fee) / 10_000).toFixed(2)}%`;
  if (m.kind === "uniswap-v4-pool") return `${pair} · v4`;
  return pair;
}

/**
 * Paths of executable edges from tokenIn to tokenOut, shortest first, at most `maxHops` edges and `limit` paths.
 * A terminal edge (Morpho supply) is only allowed as the last hop and only when the target is that market.
 */
export function findPaths(
  g: ProtocolGraph,
  tokenIn: Address,
  tokenOut: Address,
  opts: { maxHops?: number; limit?: number; actions?: Edge["action"][]; includeTheoretical?: boolean } = {},
): Edge[][] {
  const maxHops = opts.maxHops ?? 3;
  const limit = opts.limit ?? 12;
  const from = (tokenIn === zeroAddress ? ADDR.WETH : tokenIn).toLowerCase();
  const to = (tokenOut === zeroAddress ? ADDR.WETH : tokenOut).toLowerCase();
  const usable = g.actions.filter(
    (e) => (opts.includeTheoretical || e.status === "executable") && e.tokenOut !== zeroAddress && (!opts.actions || opts.actions.includes(e.action)),
  );
  const out = new Map<string, Edge[]>();
  for (const e of usable) {
    const k = e.tokenIn.toLowerCase();
    if (!out.has(k)) out.set(k, []);
    out.get(k)!.push(e);
  }
  const results: Edge[][] = [];
  const queue: Array<{ at: string; path: Edge[]; seen: Set<string> }> = [{ at: from, path: [], seen: new Set([from]) }];
  while (queue.length && results.length < limit) {
    const cur = queue.shift()!;
    if (cur.path.length >= maxHops) continue;
    for (const e of out.get(cur.at) ?? []) {
      const nxt = e.tokenOut.toLowerCase();
      if (cur.seen.has(nxt)) continue;
      const path = [...cur.path, e];
      if (nxt === to) {
        results.push(path);
        if (results.length >= limit) break;
        continue;
      }
      queue.push({ at: nxt, path, seen: new Set([...cur.seen, nxt]) });
    }
  }
  return results;
}

/** Everything reachable from a token in up to `maxHops` executable steps (used by the composer and agents). */
export function reachable(g: ProtocolGraph, tokenIn: Address, maxHops = 2): Map<string, number> {
  const start = (tokenIn === zeroAddress ? ADDR.WETH : tokenIn).toLowerCase();
  const dist = new Map<string, number>([[start, 0]]);
  let frontier = [start];
  for (let h = 1; h <= maxHops; h++) {
    const next: string[] = [];
    for (const t of frontier) {
      for (const e of g.actions) {
        if (e.status !== "executable" || e.tokenIn.toLowerCase() !== t) continue;
        const k = e.tokenOut === zeroAddress ? `position:${e.marketId.toLowerCase()}` : e.tokenOut.toLowerCase();
        if (!dist.has(k)) {
          dist.set(k, h);
          if (e.tokenOut !== zeroAddress) next.push(k);
        }
      }
    }
    frontier = next;
  }
  return dist;
}
