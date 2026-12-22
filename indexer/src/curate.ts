/**
 * Curated vault list. Writes sdk/data/curated-vaults.<chainId>.json: with the partner vaults in sdk/src/curated.ts, the only vaults the composer,
 * share links, the API and the MCP server accept for deposit and withdraw. Every other vault stays in the registry and shows
 * on Explorer as "discovered", with no action.
 *
 * A vault is curated when all of these hold:
 *   1. Known curator: Morpho's curator registry (api.morpho.org, `curators`) names the vault's curator, and the vault's
 *      on-chain `curator()` is one of the addresses that record lists.
 *   2. Age: created at least MIN_AGE_DAYS ago (creation block from the registry, block time read from chain).
 *   3. Size: at least MIN_TVL_USD of assets (`totalAssets()` on chain; a dollar stablecoin counts 1:1, other assets use
 *      Morpho's USD figure and say so).
 *   4. Timelock: `timelock(selector)` is above zero for addAdapter, increaseAbsoluteCap and increaseRelativeCap, the
 *      curator calls that could move depositors' assets to a new place.
 * Testnet: the Netrona test kit vault from contracts/deployments/46630.json is the list.
 *
 *   RPC_URLS=http://127.0.0.1:8546 pnpm --filter @netrona/indexer curate
 */
import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseAbi, toFunctionSelector, type Address } from "viem";
import { CHAIN_ID, IS_TESTNET, coreToken, createNetronaClient, type Registry } from "@netrona/sdk";

const here = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(here, `../../sdk/data/curated-vaults.${CHAIN_ID}.json`);
const REG = resolve(here, `../../sdk/data/registry.${CHAIN_ID}.json`);
const MIN_AGE_DAYS = Number(process.env.CURATE_MIN_AGE_DAYS ?? 7);
const MIN_TVL_USD = Number(process.env.CURATE_MIN_TVL_USD ?? 10_000);
const TIMELOCKED = ["addAdapter(address)", "increaseAbsoluteCap(bytes,uint256)", "increaseRelativeCap(bytes,uint256)"] as const;
const abi = parseAbi([
  "function curator() view returns (address)",
  "function timelock(bytes4) view returns (uint256)",
  "function totalAssets() view returns (uint256)",
  "function asset() view returns (address)",
  "function decimals() view returns (uint8)",
]);
const urls = (process.env.RPC_URLS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const client = createNetronaClient(urls, { patient: true });

type ApiVault = { address: string; name: string; curator: { address: string } | null; curators: { items: Array<{ name: string; addresses: Array<{ address: string }> }> }; totalAssetsUsd: number | null };

async function morphoVaults(): Promise<ApiVault[]> {
  const out: ApiVault[] = [];
  for (let skip = 0; ; skip += 50) {
    const query = `{ vaultV2s(first: 50, skip: ${skip}, where: {chainId_in: [${CHAIN_ID}]}) { items { address name curator { address } curators { items { name addresses { address } } } totalAssetsUsd } } }`;
    const res = await fetch("https://api.morpho.org/graphql", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query }) });
    const body = (await res.json()) as { data?: { vaultV2s: { items: ApiVault[] } }; errors?: unknown };
    // a chain Morpho does not index has no named curators, so none of its vaults can be curated
    if (!body.data && /unsupported chainId/.test(JSON.stringify(body.errors))) return out;
    if (!body.data) throw new Error(`Morpho API: ${JSON.stringify(body.errors).slice(0, 300)}`);
    out.push(...body.data.vaultV2s.items);
    if (body.data.vaultV2s.items.length < 50) return out;
  }
}

async function main() {
  const head = await client.getBlockNumber();
  const headBlock = await client.getBlock({ blockNumber: head });
  const checkedAt = new Date(Number(headBlock.timestamp) * 1000).toISOString();
  const criteria = { knownCurator: "named in Morpho's curator registry and equal to the vault's curator() on chain", minAgeDays: MIN_AGE_DAYS, minTvlUsd: MIN_TVL_USD, nonZeroTimelock: [...TIMELOCKED] };

  if (IS_TESTNET) {
    const dep = JSON.parse(await readFile(resolve(here, "../../contracts/deployments/46630.json"), "utf8")) as { testVault?: string };
    const vaults = dep.testVault ? [{ address: dep.testVault, name: "Netrona test kit vault", curator: "Netrona test kit" }] : [];
    await writeFile(OUT, JSON.stringify({ chainId: CHAIN_ID, checkedAt, checkedBlock: Number(head), criteria: { testKit: "the Netrona test kit vault only" }, vaults, rejected: [] }, null, 2) + "\n");
    console.log(`curated list written: ${vaults.length} vault(s)`);
    return;
  }

  const reg = JSON.parse(await readFile(REG, "utf8")) as Registry;
  const api = new Map((await morphoVaults()).map((v) => [v.address.toLowerCase(), v]));
  const regVaults = reg.markets.filter((m) => m.kind === "erc4626-vault" && m.address);
  const vaults: unknown[] = [];
  const rejected: Array<{ address: string; reason: string }> = [];
  const blockTime = new Map<number, number>();
  const timeOf = async (b: number) => {
    if (!blockTime.has(b)) blockTime.set(b, Number((await client.getBlock({ blockNumber: BigInt(b) })).timestamp));
    return blockTime.get(b)!;
  };

  for (const m of regVaults) {
    const address = m.address as Address;
    const rec = api.get(address.toLowerCase());
    const named = rec?.curators.items ?? [];
    if (!named.length) {
      rejected.push({ address, reason: "Curator not named in Morpho's curator registry" });
      continue;
    }
    const [curator, asset, totalAssets, decimals, ...locks] = await Promise.all([
      client.readContract({ address, abi, functionName: "curator" }),
      client.readContract({ address, abi, functionName: "asset" }),
      client.readContract({ address, abi, functionName: "totalAssets" }),
      client.readContract({ address, abi, functionName: "decimals" }).catch(() => 18),
      ...TIMELOCKED.map((f) => client.readContract({ address, abi, functionName: "timelock", args: [toFunctionSelector(`function ${f}`)] })),
    ]);
    const known = named.find((c) => c.addresses.some((a) => a.address.toLowerCase() === curator.toLowerCase()));
    if (!known) {
      rejected.push({ address, reason: `curator() ${curator} is not an address of ${named.map((c) => c.name).join(", ")}` });
      continue;
    }
    const created = m.createdBlock !== undefined ? Number(m.createdBlock) : undefined;
    const ageDays = created !== undefined ? (Number(headBlock.timestamp) - (await timeOf(created))) / 86_400 : 0;
    if (ageDays < MIN_AGE_DAYS) {
      rejected.push({ address, reason: `Younger than ${MIN_AGE_DAYS} days (${ageDays.toFixed(1)})` });
      continue;
    }
    const t = coreToken(asset);
    const units = Number(totalAssets) / 10 ** (t?.decimals ?? Number(decimals));
    const tvlUsd = t?.kind === "stablecoin" ? units : rec?.totalAssetsUsd ?? 0;
    const tvlSource = t?.kind === "stablecoin" ? "totalAssets() on chain, dollar stablecoin 1:1" : "Morpho API totalAssetsUsd";
    if (tvlUsd < MIN_TVL_USD) {
      rejected.push({ address, reason: `Assets about ${Math.round(tvlUsd).toLocaleString("en-US")} USD, below ${MIN_TVL_USD.toLocaleString("en-US")}` });
      continue;
    }
    const timelocks = Object.fromEntries(TIMELOCKED.map((f, i) => [f.split("(")[0], Number(locks[i])]));
    if (Object.values(timelocks).some((s) => s === 0)) {
      rejected.push({ address, reason: `Zero timelock on ${Object.entries(timelocks).filter(([, s]) => s === 0).map(([k]) => k).join(", ")}` });
      continue;
    }
    vaults.push({ address, name: m.name, curator: known.name, curatorAddress: curator, createdBlock: created, ageDays: Math.floor(ageDays), tvlUsd: Math.round(tvlUsd), tvlSource, timelockSeconds: timelocks });
  }

  await writeFile(OUT, JSON.stringify({ chainId: CHAIN_ID, checkedAt, checkedBlock: Number(head), criteria, source: "api.morpho.org curator registry + chain reads", vaults, rejected }, null, 2) + "\n");
  console.log(`curated list written: ${vaults.length} of ${regVaults.length} vaults at block ${head}`);
  for (const v of vaults as Array<{ name: string; curator: string; tvlUsd: number }>) console.log(`  + ${v.name} (${v.curator}, ${v.tvlUsd.toLocaleString("en-US")} USD)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
