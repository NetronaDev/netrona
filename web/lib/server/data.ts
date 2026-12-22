import "server-only";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import mainnetRegistry from "@netrona/sdk/registry";
import mainnetDeployment from "@netrona/sdk/deployment";
import testnetRegistry from "@netrona/sdk/registry-testnet";
import testnetDeployment from "@netrona/sdk/deployment-testnet";
import { IS_TESTNET, advanceRegistry, buildGraph, hiddenByPartner, minorVault, parseDeployment, type Deployment, type ProtocolGraph, type Registry } from "@netrona/sdk";
import { after } from "next/server";
import { flags } from "@/lib/config";
import { rpc } from "./rpc";

/** Registry snapshot built by `pnpm discover` (or `pnpm discover:testnet`) from chain reads (see indexer/). */
const rawRegistry = (IS_TESTNET ? testnetRegistry : mainnetRegistry) as unknown as Registry;

/** With the Uniswap V4 flag off, V4 is shown as it was before its adapter: indexed and read only, nothing executed. */
function gateV4(reg: Registry): Registry {
  if (flags.uniswapV4) return reg;
  return {
    ...reg,
    protocols: reg.protocols.map((p) =>
      p.id !== "uniswap-v4"
        ? p
        : {
            ...p,
            integration: "read-only",
            adapterIds: [],
            actions: [],
            contracts: p.contracts.filter((c) => c.role !== "UniversalRouter" && c.role !== "PositionManager"),
            indexed: { ...p.indexed, notes: (p.indexed?.notes ?? []).filter((n) => !n.includes("routed")) },
            metadata: { ...p.metadata, description: "Singleton AMM with hooks. Indexed and readable." },
          },
    ),
  };
}

/** A partner left out of NEXT_PUBLIC_PARTNERS stays in the registry but is not served: its protocol and markets drop out. */
function gatePartners(reg: Registry): Registry {
  if (!reg.protocols.some(hiddenByPartner) && !reg.markets.some(hiddenByPartner)) return reg;
  const markets = reg.markets.filter((m) => !hiddenByPartner(m));
  // market counts cover what is served, not the hidden pools
  const count = new Map<string, number>();
  for (const m of markets) count.set(m.protocolId, (count.get(m.protocolId) ?? 0) + 1);
  const protocols = reg.protocols.filter((p) => !hiddenByPartner(p)).map((p) => ({ ...p, indexed: { ...p.indexed, markets: count.get(p.id) ?? 0 } }));
  return { ...reg, protocols, markets };
}

/** Every gate a served registry passes. */
const gate = (reg: Registry): Registry => gateV4(gatePartners(reg));

/**
 * What every page and API serves. `block` is the block the markets and their state were read at;
 * `blockTimestamp` its time; `snapshotBlock` the bundled full pass it grew from; `live` false when the
 * chain could not be read and the snapshot is served as it is (its own block, never relabelled).
 */
export type ServedRegistry = Registry & { blockTimestamp: number | null; snapshotBlock: number; live: boolean };

/** Bundled snapshot: static facts only (protocol ids for static params). Numbers come from getRegistry(). */
export const snapshot: ServedRegistry = { ...gate(rawRegistry), blockTimestamp: null, snapshotBlock: rawRegistry.block, live: false };

// The snapshot is only a starting point. getRegistry() advances it to the chain head (new markets, state of
// every market) and keeps the result in memory. Fresh for FRESH_MS; up to SERVE_MS old it is served while a refresh
// runs after the response; older than that the request waits for the refresh. 3 minutes is about 1,800 blocks.
const FRESH_MS = 30_000;
const SERVE_MS = 3 * 60_000;
const WAIT_MS = 25_000;
let current: { reg: ServedRegistry; at: number } | undefined;
let pending: Promise<ServedRegistry> | undefined;

function refresh(): Promise<ServedRegistry> {
  pending ??= advanceRegistry(rpc(), current?.reg ?? rawRegistry)
    .then((r) => {
      const reg: ServedRegistry = { ...gate(r), blockTimestamp: r.blockTimestamp, snapshotBlock: r.snapshotBlock, live: true };
      current = { reg, at: Date.now() };
      return reg;
    })
    .finally(() => {
      pending = undefined;
    });
  return pending;
}

export async function getRegistry(): Promise<ServedRegistry> {
  if (IS_TESTNET) return snapshot; // the testnet kit changes only when Netrona deploys it; discovery:testnet rebuilds it
  const age = current ? Date.now() - current.at : Infinity;
  if (current && age < FRESH_MS) return current.reg;
  if (current && age < SERVE_MS) {
    const run = () => refresh().then(() => undefined, () => undefined);
    try {
      after(run);
    } catch {
      void run();
    }
    return current.reg;
  }
  try {
    return await Promise.race([refresh(), new Promise<never>((_, no) => setTimeout(() => no(new Error("registry refresh timed out")), WAIT_MS))]);
  } catch {
    return current?.reg ?? snapshot;
  }
}

const graphs = new Map<number, ProtocolGraph>();
export function protocolGraph(registry: Registry): ProtocolGraph {
  const hit = graphs.get(registry.block);
  if (hit) return hit;
  // trial-named and tiny vaults are not offered as graph actions; they stay in the registry for validation
  const g = buildGraph({ ...registry, markets: registry.markets.filter((m) => !minorVault(m, registry.block)) });
  if (!flags.uniswapV4) {
    // every V4 adapter, the Pons ones included
    const v4 = new Set(g.actions.filter((e) => e.protocolId === "uniswap-v4").map((e) => e.marketId));
    g.actions = g.actions.filter((e) => e.protocolId !== "uniswap-v4");
    for (const id of v4) g.unsupported.push({ marketId: id, protocolId: "uniswap-v4", reason: "No execution adapter yet (read only)" });
  }
  graphs.clear();
  graphs.set(registry.block, g);
  return g;
}

const deploymentJson: unknown = IS_TESTNET ? testnetDeployment : mainnetDeployment;

let dep: Deployment | null | undefined;
/** NetronaRouter deployment, or null when it is not deployed (stepwise mode only). */
export function deployment(): Deployment | null {
  if (dep !== undefined) return dep;
  // Local fork runs point at a fresh deploy file; production uses the bundled copy.
  const candidates = [process.env.NETRONA_DEPLOYMENT_FILE].filter(Boolean) as string[];
  for (const f of candidates) {
    if (existsSync(f)) {
      try {
        dep = parseDeployment(JSON.parse(readFileSync(f, "utf8")));
        if (dep) return dep;
      } catch {
        /* try next */
      }
    }
  }
  dep = parseDeployment(deploymentJson);
  return dep;
}

/** JSON with bigint as decimal strings. */
export function toJson(v: unknown): unknown {
  return JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)));
}

export function json(v: unknown, init: ResponseInit & { cache?: "short" | "none" } = {}) {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json");
  headers.set("access-control-allow-origin", "*");
  headers.set("cache-control", init.cache === "short" ? "public, s-maxage=10, stale-while-revalidate=30" : "no-store");
  return new Response(JSON.stringify(toJson(v)), { ...init, headers });
}

export function apiError(status: number, code: string, message: string, extra?: Record<string, unknown>) {
  return json({ error: { code, message, ...extra } }, { status });
}

/** Share one in-flight read between requests that arrive together; reuse a good result for `ttl` ms. */
const inflight = new Map<string, { p: Promise<unknown>; at: number; ok?: boolean }>();
export async function shared<T>(key: string, ttl: number, fn: () => Promise<T>): Promise<T> {
  const hit = inflight.get(key);
  if (hit && (hit.ok === undefined || (hit.ok && Date.now() - hit.at < ttl))) return hit.p as Promise<T>;
  const entry: { p: Promise<unknown>; at: number; ok?: boolean } = { p: Promise.resolve(), at: Date.now() };
  entry.p = fn().then(
    (v) => {
      entry.ok = true;
      entry.at = Date.now();
      return v;
    },
    (e) => {
      inflight.delete(key);
      throw e;
    },
  );
  inflight.set(key, entry);
  return entry.p as Promise<T>;
}

/** Max age of the bundled full-pass snapshot (protocol list, discovered contracts, families) before /api/health fails. */
export const SNAPSHOT_MAX_AGE_H = Number(process.env.HEALTH_MAX_SNAPSHOT_AGE_HOURS ?? 24);

/** The bundled full pass the served registry grew from: its block, when it was made and how old it is. */
export function snapshotMeta() {
  const at = rawRegistry.generatedAt;
  const ageHours = Math.round(((Date.now() - Date.parse(at)) / 3_600_000) * 10) / 10;
  return { snapshotBlock: rawRegistry.block, snapshotAt: at, snapshotAgeHours: ageHours, snapshotMaxAgeHours: SNAPSHOT_MAX_AGE_H };
}

/** Fields every indexed API response carries: the block its numbers were read at and that block's time. */
export function indexMeta(r: ServedRegistry) {
  const ts = r.blockTimestamp ?? Math.floor(Date.parse(r.generatedAt) / 1000);
  return { indexedAtBlock: r.block, indexedAt: new Date(ts * 1000).toISOString(), readAtRequest: r.live };
}
