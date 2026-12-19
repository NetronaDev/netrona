/**
 * Discovery engine runner (brief §3). Rebuilds the protocol registry from Robinhood Chain and writes
 * sdk/data/registry.<chainId>.json. Every entry comes from chain reads; nothing is typed in by hand.
 * NETRONA_NETWORK=testnet indexes Robinhood Chain Testnet (46630): WETH plus the test vaults in contracts/deployments/46630.json.
 *
 *   pnpm discover                 one full pass
 *   pnpm index:watch              keep running: full pass every INDEX_INTERVAL_MIN (default 30) minutes,
 *                                 new contracts every minute
 * New contracts: every pass scans birth events (see sdk/src/discovery/births.ts) from the block after
 * registry.discoveredThrough, so runs every few hours still miss nothing. First run looks back NEW_LOOKBACK blocks
 * (default 360,000, about 12 hours); the newest NEW_CLASSIFY_MAX (default 300) are classified, the list keeps 500.
 * Families: every full pass scans PairCreated / PoolCreated from any address since registry.familiesThrough (first run FAMILY_LOOKBACK
 * blocks) and checks each factory again (sdk/src/discovery/families.ts).
 * RPC: RPC_URLS (comma separated, paid first). Behind a DNS block use `pnpm rpc:proxy` and RPC_URLS=http://127.0.0.1:8546.
 */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BIRTH_SPAN, CHAIN_ID, IS_TESTNET, buildRegistry, buildTestnetRegistry, classifyBirths, createNetronaClient, detectFamilies, scanFactorySightings, scanBirths, type DiscoveredContract, type Registry } from "@netrona/sdk";

const here = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(here, `../../sdk/data/registry.${CHAIN_ID}.json`);
const TESTNET_DEPLOY = resolve(here, "../../contracts/deployments/46630.json");
const args = process.argv.slice(2);
const LOOKBACK = BigInt(process.env.NEW_LOOKBACK ?? 360_000);
const MAX_SPAN = BIRTH_SPAN * 40n; // bound one pass (about 1.2M blocks, about 40 hours)
const CLASSIFY_MAX = Number(process.env.NEW_CLASSIFY_MAX ?? 300);
// first factory scan looks back this far (default 1.2M blocks, about 40 hours); later passes continue from familiesThrough
const FAMILY_LOOKBACK = BigInt(process.env.FAMILY_LOOKBACK ?? 1_200_000);
const watch = args.includes("--watch");
const urls = (process.env.RPC_URLS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const client = createNetronaClient(urls, { patient: true });
const log = (m: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);

const json = (r: Registry) => JSON.stringify(r, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2);

async function previous(): Promise<Registry | undefined> {
  try {
    return JSON.parse(await readFile(OUT, "utf8"));
  } catch {
    return undefined;
  }
}

async function fullPass() {
  let reg: Registry;
  if (IS_TESTNET) {
    const dep = JSON.parse(await readFile(TESTNET_DEPLOY, "utf8")) as { testVault?: `0x${string}` };
    if (!dep.testVault) throw new Error("contracts/deployments/46630.json has no testVault. Run DeployTestnet.s.sol first.");
    reg = await buildTestnetRegistry(client, [dep.testVault]);
  } else {
    const prev = await previous();
    reg = await buildRegistry(client, { log, previous: prev });
    await addNewContracts(reg, prev);
    await addFamilies(reg, prev);
  }
  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, json(reg));
  log(`registry written: ${reg.markets.length} markets, ${reg.protocols.length} protocols, ${reg.discovered.length} discovered contracts, block ${reg.block}`);
}

/** Merge contracts born since the last covered block into reg.discovered (newest first, 500 kept). */
async function addNewContracts(reg: Registry, prev: Registry | undefined, latest = BigInt(reg.block)) {
  let from = prev?.discoveredThrough !== undefined ? BigInt(prev.discoveredThrough) + 1n : latest - LOOKBACK;
  if (latest - from > MAX_SPAN) {
    log(`new contracts: gap of ${latest - from} blocks, scanning the newest ${MAX_SPAN}`);
    from = latest - MAX_SPAN;
  }
  if (from > latest) return;
  const births = await scanBirths(client, from, latest, log);
  const older = (prev?.discovered ?? reg.discovered).filter((d) => !births.some((b) => b.address.toLowerCase() === d.address.toLowerCase()));
  const found: DiscoveredContract[] = await classifyBirths(client, births, CLASSIFY_MAX, log);
  reg.discovered = [...found, ...older].sort((a, b) => b.block - a.block).slice(0, 500);
  reg.discoveredThrough = Number(latest);
  reg.stats.discoveredContracts = reg.discovered.length;
  reg.stats.newContractsLastPass = births.length;
}

/** Phase A of docs/FAMILY-DETECTION.md: factories of known designs, checked again on every full pass. */
async function addFamilies(reg: Registry, prev: Registry | undefined, latest = BigInt(reg.block)) {
  let from = prev?.familiesThrough !== undefined ? BigInt(prev.familiesThrough) + 1n : latest - FAMILY_LOOKBACK;
  if (latest - from > MAX_SPAN) from = latest - MAX_SPAN;
  const sightings = from <= latest ? await scanFactorySightings(client, from, latest, log) : [];
  const v3ReferencePool = reg.markets.find((m) => m.kind === "uniswap-v3-pool" && m.address)?.address;
  reg.families = await detectFamilies(client, { sightings, previous: prev?.families, v3ReferencePool, log });
  reg.familiesThrough = Number(latest);
  reg.stats.familyFactories = reg.families.filter((f) => f.confidence !== "none").length;
}

async function newContracts() {
  const reg = await previous();
  if (!reg) return;
  await addNewContracts(reg, reg, await client.getBlockNumber());
  await writeFile(OUT, json(reg));
}

await fullPass();
if (watch && !IS_TESTNET) {
  const every = Number(process.env.INDEX_INTERVAL_MIN ?? 30) * 60_000;
  let lastFull = Date.now();
  for (;;) {
    await new Promise((r) => setTimeout(r, 60_000));
    try {
      await newContracts();
      if (Date.now() - lastFull > every) {
        await fullPass();
        lastFull = Date.now();
      }
    } catch (e) {
      log(`pass failed: ${(e as Error).message}`);
    }
  }
}
