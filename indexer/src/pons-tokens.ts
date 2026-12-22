/**
 * Pons token list. Writes sdk/data/pons-tokens.<chainId>.json: tokens launched through Pons that Netrona lists, so
 * their pools on the Pons hooks are indexed and can be swapped (NTR, Orbio's agent tokens paired with ORBIO, and the
 * tokens of projects Netrona works with, listed by name in PARTNERS).
 *
 * A token is listed when all of these hold:
 *   1. Its pool is on a Pons hook Netrona checked (gen3 ADDR.PONS_HOOK or v2 ADDR.PONS_V2_HOOK) and registered there
 *      (`launches(poolId).registered`), with the token as the pool's memecoin.
 *   2. It is the platform token (project.config.json `platformTokenCA`) or a PARTNERS token (any quote ETH, USDG or
 *      ORBIO), or its quote token is ORBIO, or at least 5,000,000 NTR is locked for it in NetronaLock (`activated`,
 *      quote ETH, USDG or ORBIO). A coin whose lock drops below that leaves the list on the next run.
 *   3. Its runtime code is the PonsV2LauncherToken template (ORBIO's code, Sourcify exact_match), byte for byte except
 *      the constructor-set addresses and the compiler metadata: a plain ERC-20 with burn, no owner, no tax.
 *   4. 18 decimals, a plain symbol that reads like no link and copies no listed token or stock ticker.
 *   5. Selling 0.1% of its supply into the pool returns at least MIN_EXIT_USD (V4Quoter, priced through Uniswap V3
 *      against USDG). The platform token only needs a working quote.
 * At most MAX_TOKENS, platform token first, then partners, then activated coins, then largest exit.
 *
 *   RPC_URLS=http://127.0.0.1:8546 pnpm --filter @netrona/indexer pons
 */
import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { decodeAbiParameters, getAddress, keccak256, parseAbi, toHex, type Address, type Hex } from "viem";
import { ADDR, CHAIN_ID, COIN_LOCK_NTR, CORE_TOKENS, IS_TESTNET, LINKY, checkPonsCoin, createNetronaClient, isPonsTemplate, parseNtrContracts, ponsHookAbi, ponsV2HookAbi, readLockedSubjects, v4QuoterAbi } from "@netrona/sdk";

const here = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(here, `../../sdk/data/pons-tokens.${CHAIN_ID}.json`);
const CONFIG = resolve(here, "../../project.config.json");
const MIN_EXIT_USD = Number(process.env.PONS_MIN_EXIT_USD ?? 5);
const MAX_TOKENS = Number(process.env.PONS_MAX_TOKENS ?? 24);

const ORBIO = getAddress("0xaa07a0e9209e16ac99708c3ec70159c6ef3128a3");
/**
 * Tokens of projects Netrona works with. Each still passes checks 1 and 3 to 5.
 * PRIORS: Priors (priors.trade), launched on the Pons v2 hook against USDG.
 * RAETO: Raeto (raeto.cc), launched on the Pons v2 hook against ETH.
 * OFFROUTER: OffRouter (offrouter.org), launched on the Pons v2 hook against ETH.
 * OAK: Oak Agent Kit (oakagentkit.org), launched on the Pons v2 hook against ETH.
 * TEXEL: Texel (texel.run), launched on the Pons v2 hook against ETH.
 */
const PARTNERS: Record<string, string> = {
  [getAddress("0xeDBf91223639800BCd5756815CAf908Df3b890bE")]: "Priors",
  [getAddress("0x72bE1277E198D0C476869253Cb4E62807e14533c")]: "Raeto",
  [getAddress("0x47b537f7c2c2183967fE5ba883291B8ADA490dB6")]: "OffRouter",
  [getAddress("0x6511c233790Ec10f7d673c64DC82C3F941D57828")]: "Oak",
  [getAddress("0x0ddcab9ae04bda0c87ecc1640636fa11e8e613e8")]: "Texel",
};
/** Uniswap V3 pools used to price a quote token in USDG: ORBIO/USDG 1% and WETH/USDG 0.05%. */
const USD_POOL: Record<string, Address> = {
  [ORBIO.toLowerCase()]: getAddress("0x75Ee717303F5212CC1bE3C52ea21f7128954902e"),
};
const INIT = keccak256(toHex("Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)"));
const erc20 = parseAbi(["function symbol() view returns (string)", "function name() view returns (string)", "function decimals() view returns (uint8)", "function totalSupply() view returns (uint256)"]);
const v3 = parseAbi(["function slot0() view returns (uint160 sqrtPriceX96, int24, uint16, uint16, uint16, uint8, bool)", "function token0() view returns (address)"]);
const urls = (process.env.RPC_URLS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const client = createNetronaClient(urls, { patient: true });
const pad = (a: string) => `0x${a.slice(2).toLowerCase().padStart(64, "0")}` as Hex;

/** USDG per one whole quote token, from a Uniswap V3 pool against USDG (6 decimals). */
async function usdPerToken(token: Address, decimals: number): Promise<number> {
  const pool = USD_POOL[token.toLowerCase()];
  if (!pool) throw new Error(`no USD pool for ${token}`);
  const [[sqrt], t0] = await Promise.all([client.readContract({ address: pool, abi: v3, functionName: "slot0" }), client.readContract({ address: pool, abi: v3, functionName: "token0" })]);
  const p = (Number(sqrt) / 2 ** 96) ** 2; // token1 per token0 in raw units
  const raw = t0.toLowerCase() === token.toLowerCase() ? p : 1 / p; // USDG raw per token raw
  return raw * 10 ** decimals / 1e6;
}

async function initLogs(topics: Array<Hex | null>) {
  const head = await client.getBlockNumber();
  const out: Array<{ topics: Hex[]; data: Hex; blockNumber: Hex }> = [];
  for (let to = head; to > 0n; to -= 9_999_999n) {
    const from = to > 9_999_998n ? to - 9_999_998n : 0n;
    out.push(...((await client.request({ method: "eth_getLogs" as any, params: [{ address: ADDR.UNI_V4_POOL_MANAGER, topics: [INIT, ...topics], fromBlock: toHex(from), toBlock: toHex(to) }] as any })) as any[]));
  }
  return out;
}

async function main() {
  if (IS_TESTNET) {
    await writeFile(OUT, JSON.stringify({ chainId: CHAIN_ID, checkedAt: new Date().toISOString(), tokens: [] }, null, 2) + "\n");
    return;
  }
  const config = JSON.parse(await readFile(CONFIG, "utf8")) as { platformTokenCA?: Record<string, string | null> };
  const platform = config.platformTokenCA?.[String(CHAIN_ID)] ? getAddress(config.platformTokenCA[String(CHAIN_ID)]!) : null;
  const template = await client.getCode({ address: ORBIO });
  if (!template) throw new Error("ORBIO code missing");
  // the Pons tokens of the last run are in CORE_TOKENS too; a token must not be refused for copying itself
  const taken = new Set(["ETH", "WETH", ...CORE_TOKENS.filter((t) => t.source !== "pons").map((t) => t.symbol.toUpperCase())]);
  const ethUsd = await (async () => {
    const pool = getAddress("0x52e65B17fB6E5BA00Ed806f37Afcd2DaA50271Ca");
    USD_POOL[ADDR.WETH.toLowerCase()] = pool;
    USD_POOL["0x0000000000000000000000000000000000000000"] = pool;
    return usdPerToken(ADDR.WETH, 18);
  })();
  const orbioUsd = await usdPerToken(ORBIO, 18);
  const usdOf: Record<string, number> = { [ORBIO.toLowerCase()]: orbioUsd, [ADDR.WETH.toLowerCase()]: ethUsd, "0x0000000000000000000000000000000000000000": ethUsd, [ADDR.USDG.toLowerCase()]: 1 };

  const logs = [...(await initLogs([null, pad(ORBIO)])), ...(await initLogs([null, null, pad(ORBIO)]))];
  if (platform) logs.push(...(await initLogs([null, pad(platform)])), ...(await initLogs([null, null, pad(platform)])));
  for (const p of Object.keys(PARTNERS)) logs.push(...(await initLogs([null, pad(p)])), ...(await initLogs([null, null, pad(p)])));
  const seen = new Set<string>();
  const rows: Array<Record<string, unknown> & { exitUsd: number }> = [];
  const rejected: Record<string, number> = {};
  const reject = (why: string) => (rejected[why] = (rejected[why] ?? 0) + 1);

  for (const l of logs) {
    const id = l.topics[1]!;
    if (seen.has(id)) continue;
    seen.add(id);
    const [fee, tickSpacing, hooks] = decodeAbiParameters([{ type: "uint24" }, { type: "int24" }, { type: "address" }, { type: "uint160" }, { type: "int24" }], l.data);
    const gen = hooks.toLowerCase() === ADDR.PONS_HOOK.toLowerCase() ? "gen3" : hooks.toLowerCase() === ADDR.PONS_V2_HOOK.toLowerCase() ? "v2" : null;
    if (!gen) continue;
    const c0 = getAddress(`0x${l.topics[2]!.slice(26)}`);
    const c1 = getAddress(`0x${l.topics[3]!.slice(26)}`);
    const r =
      gen === "gen3"
        ? await client.readContract({ address: ADDR.PONS_HOOK, abi: ponsHookAbi, functionName: "launches", args: [id] })
        : await client.readContract({ address: ADDR.PONS_V2_HOOK, abi: ponsV2HookAbi, functionName: "launches", args: [id] });
    const [registered, memecoinIsCurrency0, memecoin, quoteToken] = r;
    if (!registered) { reject("not registered with the hook"); continue; }
    const token = getAddress(memecoin);
    const isPlatform = !!platform && token === platform;
    const partner = PARTNERS[token];
    if (partner && !(quoteToken.toLowerCase() in usdOf)) { reject("partner quote is not ETH, USDG or ORBIO"); continue; }
    if (!isPlatform && !partner && quoteToken.toLowerCase() !== ORBIO.toLowerCase()) { reject("quote is not ORBIO"); continue; }
    const code = await client.getCode({ address: token });
    if (!isPonsTemplate(code, template)) { reject("code is not the Pons token template"); continue; }
    const [symbol, name, decimals, supply] = await Promise.all(["symbol", "name", "decimals", "totalSupply"].map((fn) => client.readContract({ address: token, abi: erc20, functionName: fn as any }))) as [string, string, number, bigint];
    if (Number(decimals) !== 18) { reject("decimals are not 18"); continue; }
    if (!/^[A-Za-z0-9]{2,12}$/.test(symbol) || LINKY.test(symbol) || LINKY.test(name)) { reject("symbol or name not plain"); continue; }
    if (taken.has(symbol.toUpperCase())) { reject("symbol copies a listed token"); continue; }
    // exit: sell 0.1% of the supply into the pool
    let exitUsd = 0;
    try {
      const sell = supply / 1000n;
      const zeroForOne = memecoinIsCurrency0;
      const { result } = await client.simulateContract({ address: ADDR.UNI_V4_QUOTER, abi: v4QuoterAbi, functionName: "quoteExactInputSingle", args: [{ poolKey: { currency0: c0, currency1: c1, fee: Number(fee), tickSpacing: Number(tickSpacing), hooks }, zeroForOne, exactAmount: sell, hookData: "0x" }] });
      const quoteDecimals = quoteToken.toLowerCase() === ADDR.USDG.toLowerCase() ? 6 : 18;
      exitUsd = (Number(result[0]) / 10 ** quoteDecimals) * (usdOf[quoteToken.toLowerCase()] ?? 0);
    } catch {
      reject("no working quote");
      continue;
    }
    if (!isPlatform && exitUsd < MIN_EXIT_USD) { reject(`selling 0.1% returns under ${MIN_EXIT_USD} USD`); continue; }
    rows.push({ address: token, symbol, name: name.slice(0, 48), decimals: 18, quote: getAddress(quoteToken), hook: gen, poolId: id, platform: isPlatform || undefined, partner, exitUsd: Math.round(exitUsd * 100) / 100 });
    if (rows.length % 5 === 0) console.log(`${rows.length} tokens so far`);
  }
  // coins with enough NTR locked for them pass the same checks, whatever their quote token
  const deployment = JSON.parse(await readFile(process.env.NETRONA_DEPLOYMENT_FILE || resolve(here, `../../sdk/data/deployment.${CHAIN_ID}.json`), "utf8"));
  for (const { subject } of await readLockedSubjects(client, parseNtrContracts(deployment), COIN_LOCK_NTR)) {
    if (rows.some((r) => String(r.address).toLowerCase() === subject.toLowerCase())) continue;
    const r = await checkPonsCoin(client, subject);
    if (r.ok) rows.push({ ...r.coin, activated: true });
    else reject(`activated: ${r.reason}`);
  }
  const rank = (r: Record<string, unknown>) => (r.platform ? 3 : r.partner ? 2 : r.activated ? 1 : 0);
  rows.sort((a, b) => rank(b) - rank(a) || b.exitUsd - a.exitUsd);
  const tokens = rows.slice(0, MAX_TOKENS);
  const head = await client.getBlockNumber();
  const out = {
    chainId: CHAIN_ID,
    checkedAt: new Date().toISOString(),
    checkedBlock: Number(head),
    criteria: { hooks: { gen3: ADDR.PONS_HOOK, v2: ADDR.PONS_V2_HOOK }, quote: "ORBIO, or any for the platform token, or ETH, USDG or ORBIO for a partner token", partners: PARTNERS, template: `PonsV2LauncherToken, ORBIO's code (${ORBIO})`, minExitUsdForSelling0_1PctOfSupply: MIN_EXIT_USD, maxTokens: MAX_TOKENS },
    rejected,
    tokens,
  };
  await writeFile(OUT, JSON.stringify(out, null, 2) + "\n");
  console.log(`pons tokens: ${tokens.length} listed of ${rows.length} that pass; rejected ${JSON.stringify(rejected)}`);
  for (const t of tokens) console.log(`  ${String(t.symbol).padEnd(12)} ${t.address} exit ${t.exitUsd} USD`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
