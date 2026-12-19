import { decodeAbiParameters, getAddress, keccak256, parseAbi, toHex, zeroAddress, type Address, type Hex, type PublicClient } from "viem";
import { ADDR } from "../chain";
import { CORE_TOKENS, safeName } from "../tokens";
import type { DetectedFactory, DetectedPool, FamilyCheck, FamilyConfidence, FamilyId, FamilyVerdict } from "../types";
import { BIRTH_SPAN, getLogs } from "./births";

/**
 * Phase A of docs/FAMILY-DETECTION.md: find contracts that copy a design Netrona already understands, and say so
 * only when every read-only check passes. Nothing here makes a contract executable.
 *
 * Factories are found by their pool-creation event topic with no address filter, so unknown forks are caught.
 * The checks are pure functions over facts read on chain (`judgeV2`, `judgeV3`, `judgeVault`), so a fake contract
 * that passes some checks but not all can be tested without a chain.
 */

export const FAMILY_TOPICS = {
  v2PairCreated: keccak256(toHex("PairCreated(address,address,address,uint256)")),
  v3PoolCreated: keccak256(toHex("PoolCreated(address,address,uint24,int24,address)")),
} as const;

export const FAMILY_LABEL: Record<FamilyId, string> = {
  "uniswap-v2": "Uniswap V2",
  "uniswap-v3": "Uniswap V3",
  erc4626: "ERC-4626 vault",
};

const EIP1967_IMPL = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc" as const;
const EIP1967_BEACON = "0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50" as const;
const EIP1167_PREFIX = "0x363d3d373d3d3d363d73";
const V3_FEES = [100, 500, 3000, 10000] as const;

const v2FactoryAbi = parseAbi(["function allPairsLength() view returns (uint256)", "function getPair(address,address) view returns (address)"]);
const v2PairAbi = parseAbi([
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function getReserves() view returns (uint112,uint112,uint32)",
  "function factory() view returns (address)",
  "function name() view returns (string)",
]);
const v3FactoryAbi = parseAbi(["function feeAmountTickSpacing(uint24) view returns (int24)", "function getPool(address,address,uint24) view returns (address)"]);
const v3PoolAbi = parseAbi([
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function fee() view returns (uint24)",
  "function tickSpacing() view returns (int24)",
  "function maxLiquidityPerTick() view returns (uint128)",
  "function liquidity() view returns (uint128)",
  "function factory() view returns (address)",
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16, uint16, uint16, uint8, bool)",
]);
const vaultAbi = parseAbi([
  "function asset() view returns (address)",
  "function totalAssets() view returns (uint256)",
  "function convertToShares(uint256) view returns (uint256)",
  "function convertToAssets(uint256) view returns (uint256)",
  "function previewDeposit(uint256) view returns (uint256)",
  "function previewRedeem(uint256) view returns (uint256)",
  "function maxDeposit(address) view returns (uint256)",
  "function decimals() view returns (uint8)",
]);

const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
const isAddr = (a?: string): a is Address => !!a && /^0x[0-9a-fA-F]{40}$/.test(a) && a.toLowerCase() !== zeroAddress;

function verdict(family: FamilyId, checks: FamilyCheck[], exact: boolean): FamilyVerdict {
  const all = checks.every((c) => c.pass);
  const confidence: FamilyConfidence = !all ? "none" : exact ? "exact" : "compatible";
  return { family, confidence, checks };
}

// ------------------------------------------------------------------ pure checks

export type ProxyFacts = { implSlot?: Hex; beaconSlot?: Hex; code: Hex };

/** True when the code is a minimal clone or an EIP-1967 proxy, whose logic can change or live elsewhere. */
export function isProxy(f: ProxyFacts): boolean {
  const set = (v?: Hex) => !!v && !/^0x0*$/.test(v);
  return set(f.implSlot) || set(f.beaconSlot) || f.code.toLowerCase().startsWith(EIP1167_PREFIX);
}

/** Zero every 32-byte word holding one of the values, so clones that differ only in immutables hash the same. */
export function maskImmutables(code: Hex, values: bigint[]): Hex {
  let s = code.toLowerCase().slice(2);
  const zero = "0".repeat(64);
  for (const v of values) {
    if (v <= 0n) continue;
    const word = v.toString(16).padStart(64, "0");
    let i = s.indexOf(word);
    while (i !== -1) {
      if (i % 2 === 0) s = s.slice(0, i) + zero + s.slice(i + 64);
      i = s.indexOf(word, i + 2);
    }
  }
  return `0x${s}`;
}

export type V2Facts = {
  factory: Address;
  pair: Address;
  factoryHasCode: boolean;
  pairsLength?: bigint;
  token0?: Address;
  token1?: Address;
  reservesOk: boolean;
  pairFactory?: Address;
  getPair?: Address;
  proxy: boolean;
};

export function judgeV2(f: V2Facts): FamilyVerdict {
  const checks: FamilyCheck[] = [
    { id: "factory-code", label: "Factory has code", pass: f.factoryHasCode },
    { id: "pairs-length", label: "Factory answers allPairsLength()", pass: f.pairsLength !== undefined && f.pairsLength > 0n },
    { id: "pair-shape", label: "Pair answers token0(), token1() and getReserves()", pass: isAddr(f.token0) && isAddr(f.token1) && !same(f.token0, f.token1) && f.reservesOk },
    { id: "pair-factory", label: "Pair names this factory in factory()", pass: same(f.pairFactory, f.factory) },
    { id: "get-pair", label: "Factory returns this pair for its two tokens", pass: same(f.getPair, f.pair) },
    { id: "not-proxy", label: "Pair code is fixed, not an upgradeable proxy or clone", pass: !f.proxy },
  ];
  // No Uniswap V2 is integrated by Netrona, so there is no reference code: the best label is "compatible".
  return verdict("uniswap-v2", checks, false);
}

export type V3Facts = {
  factory: Address;
  pool: Address;
  factoryHasCode: boolean;
  tickSpacing500?: number;
  tickSpacing3000?: number;
  token0?: Address;
  token1?: Address;
  fee?: number;
  tickSpacing?: number;
  slot0Ok: boolean;
  liquidityOk: boolean;
  poolFactory?: Address;
  getPool?: Address;
  proxy: boolean;
  factoryCodeHash?: Hex;
  poolCodeHash?: Hex;
  /** hashes of the integrated Uniswap V3 factory and one of its pools, same masking */
  reference?: { factoryCodeHash: Hex; poolCodeHash: Hex };
};

export function judgeV3(f: V3Facts): FamilyVerdict {
  const checks: FamilyCheck[] = [
    { id: "factory-code", label: "Factory has code", pass: f.factoryHasCode },
    { id: "fee-tiers", label: "Factory answers feeAmountTickSpacing()", pass: (f.tickSpacing500 ?? 0) > 0 || (f.tickSpacing3000 ?? 0) > 0 },
    {
      id: "pool-shape",
      label: "Pool answers token0(), token1(), fee(), tickSpacing(), slot0() and liquidity()",
      pass: isAddr(f.token0) && isAddr(f.token1) && !same(f.token0, f.token1) && f.fee !== undefined && (f.tickSpacing ?? 0) > 0 && f.slot0Ok && f.liquidityOk,
    },
    { id: "pool-factory", label: "Pool names this factory in factory()", pass: same(f.poolFactory, f.factory) },
    { id: "get-pool", label: "Factory returns this pool for its tokens and fee", pass: same(f.getPool, f.pool) },
    { id: "not-proxy", label: "Pool code is fixed, not an upgradeable proxy or clone", pass: !f.proxy },
  ];
  const exact =
    !!f.reference && !!f.factoryCodeHash && !!f.poolCodeHash && f.factoryCodeHash === f.reference.factoryCodeHash && f.poolCodeHash === f.reference.poolCodeHash;
  return verdict("uniswap-v3", checks, exact);
}

export type VaultFacts = {
  assetDecimals?: number;
  totalAssetsOk: boolean;
  convertToSharesOk: boolean;
  convertToAssetsOk: boolean;
  previewDepositOk: boolean;
  previewRedeemOk: boolean;
  maxDepositOk: boolean;
  proxy: boolean;
};

export function judgeVault(f: VaultFacts): FamilyVerdict {
  const checks: FamilyCheck[] = [
    { id: "asset", label: "asset() is a token with decimals()", pass: f.assetDecimals !== undefined && f.assetDecimals <= 36 },
    { id: "total-assets", label: "Answers totalAssets()", pass: f.totalAssetsOk },
    { id: "convert", label: "Answers convertToShares() and convertToAssets()", pass: f.convertToSharesOk && f.convertToAssetsOk },
    { id: "preview", label: "Answers previewDeposit() and previewRedeem()", pass: f.previewDepositOk && f.previewRedeemOk },
    { id: "max-deposit", label: "Answers maxDeposit()", pass: f.maxDepositOk },
  ];
  // Upgradeable vaults are common and fine for ERC-4626 (Morpho Vault V2 is one); the label stays "compatible".
  return verdict("erc4626", checks, false);
}

// ------------------------------------------------------------------ sightings

export type FactorySighting = { address: Address; family: "uniswap-v2" | "uniswap-v3"; count: number; firstBlock: number; lastBlock: number; samplePool: Address };

type RawLog = { address: Address; topics: Hex[]; data: Hex; blockNumber: Hex };

/** Pure: group pool-creation logs by the factory that emitted them. The newest pool is the sample. */
export function sightingsFromLogs(logs: RawLog[]): FactorySighting[] {
  const out = new Map<string, FactorySighting>();
  for (const l of logs) {
    let family: FactorySighting["family"];
    let pool: Address;
    try {
      if (l.topics[0] === FAMILY_TOPICS.v2PairCreated && l.topics.length === 3) {
        family = "uniswap-v2";
        pool = decodeAbiParameters([{ type: "address" }, { type: "uint256" }], l.data)[0];
      } else if (l.topics[0] === FAMILY_TOPICS.v3PoolCreated && l.topics.length === 4) {
        family = "uniswap-v3";
        pool = decodeAbiParameters([{ type: "int24" }, { type: "address" }], l.data)[1];
      } else continue;
    } catch {
      continue;
    }
    const address = getAddress(l.address);
    const block = Number(BigInt(l.blockNumber));
    const key = `${family}:${address}`;
    const prev = out.get(key);
    if (!prev) out.set(key, { address, family, count: 1, firstBlock: block, lastBlock: block, samplePool: getAddress(pool) });
    else {
      prev.count++;
      prev.firstBlock = Math.min(prev.firstBlock, block);
      if (block >= prev.lastBlock) {
        prev.lastBlock = block;
        prev.samplePool = getAddress(pool);
      }
    }
  }
  return [...out.values()].sort((a, b) => b.count - a.count);
}

/** Every factory that created a V2 pair or V3 pool between two blocks, in windows the RPC accepts. */
export async function scanFactorySightings(client: PublicClient, fromBlock: bigint, toBlock: bigint, log?: (m: string) => void): Promise<FactorySighting[]> {
  const logs: RawLog[] = [];
  for (let from = fromBlock; from <= toBlock; from += BIRTH_SPAN + 1n) {
    const to = from + BIRTH_SPAN > toBlock ? toBlock : from + BIRTH_SPAN;
    const [v2, v3] = await Promise.all([getLogs(client, [FAMILY_TOPICS.v2PairCreated], from, to), getLogs(client, [FAMILY_TOPICS.v3PoolCreated], from, to)]);
    logs.push(...v2, ...v3);
  }
  const s = sightingsFromLogs(logs);
  log?.(`families: ${s.length} factories created pools in blocks ${fromBlock}..${toBlock}`);
  return s;
}

// ------------------------------------------------------------------ chain reads

type R = { status: string; result?: unknown };
const val = <T>(r: R | undefined) => (r?.status === "success" ? (r.result as T) : undefined);

async function proxyFacts(client: PublicClient, address: Address): Promise<ProxyFacts & { code: Hex }> {
  const [code, implSlot, beaconSlot] = await Promise.all([
    client.getCode({ address }).then((c) => c ?? "0x").catch(() => "0x" as Hex),
    client.getStorageAt({ address, slot: EIP1967_IMPL }).catch(() => undefined),
    client.getStorageAt({ address, slot: EIP1967_BEACON }).catch(() => undefined),
  ]);
  return { code: code as Hex, implSlot, beaconSlot };
}

export async function readV2Facts(client: PublicClient, factory: Address, pair: Address): Promise<V2Facts & { poolCodeHash?: Hex; poolName?: string }> {
  const [fCode, p, r] = await Promise.all([
    client.getCode({ address: factory }).catch(() => undefined),
    proxyFacts(client, pair),
    client.multicall({
      allowFailure: true,
      contracts: [
        { address: factory, abi: v2FactoryAbi, functionName: "allPairsLength" },
        { address: pair, abi: v2PairAbi, functionName: "token0" },
        { address: pair, abi: v2PairAbi, functionName: "token1" },
        { address: pair, abi: v2PairAbi, functionName: "getReserves" },
        { address: pair, abi: v2PairAbi, functionName: "factory" },
        { address: pair, abi: v2PairAbi, functionName: "name" },
      ],
    }) as Promise<R[]>,
  ]);
  const token0 = val<Address>(r[1]);
  const token1 = val<Address>(r[2]);
  let getPair: Address | undefined;
  if (isAddr(token0) && isAddr(token1)) getPair = await client.readContract({ address: factory, abi: v2FactoryAbi, functionName: "getPair", args: [token0, token1] }).catch(() => undefined);
  return {
    factory,
    pair,
    factoryHasCode: !!fCode && fCode !== "0x",
    pairsLength: val<bigint>(r[0]),
    token0,
    token1,
    reservesOk: r[3]?.status === "success",
    pairFactory: val<Address>(r[4]),
    getPair,
    proxy: isProxy(p),
    poolCodeHash: p.code !== "0x" ? keccak256(p.code) : undefined,
    poolName: val<string>(r[5]),
  };
}

/**
 * Masked code hash of a V3 pool: its immutables zeroed (factory, tokens, fee, spacing, max liquidity per tick, and its own
 * address, which NoDelegateCall stores).
 */
async function v3PoolHash(client: PublicClient, pool: Address, code: Hex, factory?: Address): Promise<Hex | undefined> {
  if (code === "0x") return undefined;
  const r = (await client.multicall({
    allowFailure: true,
    contracts: (["token0", "token1", "fee", "tickSpacing", "maxLiquidityPerTick", "factory"] as const).map((fn) => ({ address: pool, abi: v3PoolAbi, functionName: fn })),
  })) as R[];
  const vals = r.map((x) => val<string | number | bigint>(x)).filter((x) => x !== undefined).map((x) => BigInt(x as never));
  vals.push(BigInt(pool));
  if (factory) vals.push(BigInt(factory));
  return keccak256(maskImmutables(code, vals));
}

export type V3Reference = { factoryCodeHash: Hex; poolCodeHash: Hex };

/** Hashes of the integrated Uniswap V3 factory and one of its pools. */
export async function readV3Reference(client: PublicClient, pool: Address): Promise<V3Reference | undefined> {
  const [fCode, p] = await Promise.all([client.getCode({ address: ADDR.UNI_V3_FACTORY }).catch(() => undefined), proxyFacts(client, pool)]);
  const poolCodeHash = await v3PoolHash(client, pool, p.code);
  if (!fCode || fCode === "0x" || !poolCodeHash) return undefined;
  return { factoryCodeHash: keccak256(maskImmutables(fCode, [BigInt(ADDR.UNI_V3_FACTORY)])), poolCodeHash };
}

export async function readV3Facts(client: PublicClient, factory: Address, pool: Address, reference?: V3Reference): Promise<V3Facts & { poolName?: string }> {
  const [fCode, p, r] = await Promise.all([
    client.getCode({ address: factory }).catch(() => undefined),
    proxyFacts(client, pool),
    client.multicall({
      allowFailure: true,
      contracts: [
        { address: factory, abi: v3FactoryAbi, functionName: "feeAmountTickSpacing", args: [500] },
        { address: factory, abi: v3FactoryAbi, functionName: "feeAmountTickSpacing", args: [3000] },
        { address: pool, abi: v3PoolAbi, functionName: "token0" },
        { address: pool, abi: v3PoolAbi, functionName: "token1" },
        { address: pool, abi: v3PoolAbi, functionName: "fee" },
        { address: pool, abi: v3PoolAbi, functionName: "tickSpacing" },
        { address: pool, abi: v3PoolAbi, functionName: "slot0" },
        { address: pool, abi: v3PoolAbi, functionName: "liquidity" },
        { address: pool, abi: v3PoolAbi, functionName: "factory" },
      ],
    }) as Promise<R[]>,
  ]);
  const token0 = val<Address>(r[2]);
  const token1 = val<Address>(r[3]);
  const fee = val<number>(r[4]);
  let getPool: Address | undefined;
  if (isAddr(token0) && isAddr(token1) && fee !== undefined)
    getPool = await client.readContract({ address: factory, abi: v3FactoryAbi, functionName: "getPool", args: [token0, token1, fee] }).catch(() => undefined);
  return {
    factory,
    pool,
    factoryHasCode: !!fCode && fCode !== "0x",
    tickSpacing500: val<number>(r[0]),
    tickSpacing3000: val<number>(r[1]),
    token0,
    token1,
    fee,
    tickSpacing: val<number>(r[5]),
    slot0Ok: r[6]?.status === "success",
    liquidityOk: r[7]?.status === "success",
    poolFactory: val<Address>(r[8]),
    getPool,
    proxy: isProxy(p),
    // the factory stores its own address (NoDelegateCall), so it is masked like a pool immutable
    factoryCodeHash: fCode && fCode !== "0x" ? keccak256(maskImmutables(fCode, [BigInt(factory)])) : undefined,
    poolCodeHash: await v3PoolHash(client, pool, p.code),
    reference,
  };
}

export async function readVaultVerdict(client: PublicClient, vault: Address): Promise<FamilyVerdict> {
  const one = 10n ** 6n;
  const r = (await client.multicall({
    allowFailure: true,
    contracts: [
      { address: vault, abi: vaultAbi, functionName: "asset" },
      { address: vault, abi: vaultAbi, functionName: "totalAssets" },
      { address: vault, abi: vaultAbi, functionName: "convertToShares", args: [one] },
      { address: vault, abi: vaultAbi, functionName: "convertToAssets", args: [one] },
      { address: vault, abi: vaultAbi, functionName: "previewDeposit", args: [one] },
      { address: vault, abi: vaultAbi, functionName: "previewRedeem", args: [one] },
      { address: vault, abi: vaultAbi, functionName: "maxDeposit", args: [ADDR.WETH] },
    ],
  })) as R[];
  const asset = val<Address>(r[0]);
  const assetDecimals = isAddr(asset) ? await client.readContract({ address: asset, abi: vaultAbi, functionName: "decimals" }).catch(() => undefined) : undefined;
  return judgeVault({
    assetDecimals,
    totalAssetsOk: r[1]?.status === "success",
    convertToSharesOk: r[2]?.status === "success",
    convertToAssetsOk: r[3]?.status === "success",
    previewDepositOk: r[4]?.status === "success",
    previewRedeemOk: r[5]?.status === "success",
    maxDepositOk: r[6]?.status === "success",
    proxy: false,
  });
}

// ------------------------------------------------------------------ pools between listed tokens

const LISTED = CORE_TOKENS.filter((t) => t.kind !== "native").map((t) => t.address);
const tokenPairs = () => LISTED.flatMap((a, i) => LISTED.slice(i + 1).map((b) => [a, b] as [Address, Address]));

async function multi(client: PublicClient, calls: any[], size = 150): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < calls.length; i += size) out.push(...((await client.multicall({ contracts: calls.slice(i, i + size), allowFailure: true })) as R[]));
  return out;
}

/** Pools on a detected factory where both tokens are listed (ETH, USDG, stock tokens), with their reserves or liquidity. */
export async function readListedPools(client: PublicClient, factory: Address, family: "uniswap-v2" | "uniswap-v3"): Promise<DetectedPool[]> {
  const pairs = tokenPairs();
  const out: DetectedPool[] = [];
  if (family === "uniswap-v2") {
    const r = await multi(client, pairs.map(([a, b]) => ({ address: factory, abi: v2FactoryAbi, functionName: "getPair", args: [a, b] })));
    const found = pairs.map((p, i) => ({ p, pool: val<Address>(r[i]) })).filter((x) => isAddr(x.pool)) as Array<{ p: [Address, Address]; pool: Address }>;
    const s = await multi(client, found.flatMap((x) => [{ address: x.pool, abi: v2PairAbi, functionName: "getReserves" }, { address: x.pool, abi: v2PairAbi, functionName: "token0" }]));
    found.forEach((x, i) => {
      const res = val<readonly [bigint, bigint, number]>(s[i * 2]);
      const t0 = val<Address>(s[i * 2 + 1]);
      const tokens: [Address, Address] = same(t0, x.p[1]) ? [x.p[1], x.p[0]] : x.p;
      out.push({ address: getAddress(x.pool), tokens, state: res ? { reserve0: String(res[0]), reserve1: String(res[1]) } : {} });
    });
  } else {
    const q = pairs.flatMap(([a, b]) => V3_FEES.map((fee) => ({ a, b, fee })));
    const r = await multi(client, q.map((x) => ({ address: factory, abi: v3FactoryAbi, functionName: "getPool", args: [x.a, x.b, x.fee] })));
    const found = q.map((x, i) => ({ ...x, pool: val<Address>(r[i]) })).filter((x) => isAddr(x.pool)) as Array<{ a: Address; b: Address; fee: number; pool: Address }>;
    const s = await multi(client, found.flatMap((x) => [{ address: x.pool, abi: v3PoolAbi, functionName: "liquidity" }, { address: x.pool, abi: v3PoolAbi, functionName: "token0" }]));
    found.forEach((x, i) => {
      const liq = val<bigint>(s[i * 2]);
      const t0 = val<Address>(s[i * 2 + 1]);
      const tokens: [Address, Address] = same(t0, x.b) ? [x.b, x.a] : [x.a, x.b];
      out.push({ address: getAddress(x.pool), tokens, fee: x.fee, state: liq !== undefined ? { liquidity: String(liq) } : {} });
    });
  }
  return out;
}

// ------------------------------------------------------------------ one pass

/**
 * Check every known factory again (new sightings merged into the previous list) and return the detected list.
 * `v3ReferencePool` is a pool of the integrated Uniswap V3 factory, used for the "exact" code comparison.
 */
export async function detectFamilies(
  client: PublicClient,
  opts: { sightings: FactorySighting[]; previous?: DetectedFactory[]; v3ReferencePool?: Address; log?: (m: string) => void },
): Promise<DetectedFactory[]> {
  const log = opts.log ?? (() => {});
  const byKey = new Map<string, { family: "uniswap-v2" | "uniswap-v3"; address: Address; seen: number; first: number; last: number; sample?: Address }>();
  for (const p of opts.previous ?? []) {
    if (p.family === "erc4626") continue;
    byKey.set(`${p.family}:${p.address}`, {
      family: p.family,
      address: p.address,
      seen: p.poolsCounted === "seen" ? p.pools : 0,
      first: p.firstSeenBlock,
      last: p.lastSeenBlock,
      sample: p.samplePool,
    });
  }
  for (const s of opts.sightings) {
    const k = `${s.family}:${s.address}`;
    const prev = byKey.get(k);
    if (!prev) byKey.set(k, { family: s.family, address: s.address, seen: s.count, first: s.firstBlock, last: s.lastBlock, sample: s.samplePool });
    else {
      prev.seen += s.count;
      prev.first = Math.min(prev.first, s.firstBlock);
      if (s.lastBlock >= prev.last) {
        prev.last = s.lastBlock;
        prev.sample = s.samplePool;
      }
    }
  }
  // the integrated factory is always listed, as the reference
  const refKey = `uniswap-v3:${ADDR.UNI_V3_FACTORY}`;
  if (!byKey.has(refKey) && opts.v3ReferencePool) byKey.set(refKey, { family: "uniswap-v3", address: ADDR.UNI_V3_FACTORY, seen: 0, first: 0, last: 0, sample: opts.v3ReferencePool });

  const reference = opts.v3ReferencePool ? await readV3Reference(client, opts.v3ReferencePool) : undefined;
  const out: DetectedFactory[] = [];
  for (const f of byKey.values()) {
    if (!f.sample) continue;
    const integrated = same(f.address, ADDR.UNI_V3_FACTORY);
    try {
      if (f.family === "uniswap-v2") {
        const facts = await readV2Facts(client, f.address, f.sample);
        const v = judgeV2(facts);
        out.push({
          ...v,
          address: f.address,
          integrated: false,
          samplePool: f.sample,
          poolCodeHash: facts.poolCodeHash,
          pools: Number(facts.pairsLength ?? BigInt(f.seen)),
          poolsCounted: facts.pairsLength !== undefined ? "total" : "seen",
          firstSeenBlock: f.first,
          lastSeenBlock: f.last,
          poolName: facts.poolName ? safeName(facts.poolName, "") || undefined : undefined,
          listedPools: v.confidence === "none" ? [] : await readListedPools(client, f.address, "uniswap-v2"),
        });
      } else {
        const facts = await readV3Facts(client, f.address, f.sample, reference);
        const v = judgeV3(facts);
        out.push({
          ...v,
          address: f.address,
          integrated,
          samplePool: f.sample,
          poolCodeHash: facts.poolCodeHash,
          pools: f.seen,
          poolsCounted: "seen",
          firstSeenBlock: f.first,
          lastSeenBlock: f.last,
          listedPools: v.confidence === "none" || integrated ? [] : await readListedPools(client, f.address, "uniswap-v3"),
        });
      }
    } catch (e) {
      log(`families: ${f.address} not checked (${(e as Error).message.slice(0, 80)})`);
    }
  }
  const rank = { exact: 0, compatible: 1, none: 2 } as const;
  out.sort((a, b) => Number(b.integrated) - Number(a.integrated) || rank[a.confidence] - rank[b.confidence] || b.pools - a.pools);
  log(`families: ${out.filter((f) => f.confidence !== "none").length} of ${out.length} factories match a known design`);
  return out;
}
