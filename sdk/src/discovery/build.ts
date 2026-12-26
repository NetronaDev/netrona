import { decodeAbiParameters, getAddress, keccak256, parseAbi, toHex, type Address, type Hex, type PublicClient } from "viem";
import { ADDR, CHAIN_ID, hasContract } from "../chain";
import { blendFactoryAbi, blendHookAbi, blendVaultAbi, deltaFarmAbi, deltaVaultAbi, erc20Abi, erc4626Abi, morphoAbi, orbioExchangeAbi, priorsPoolAbi, texelCreditsAbi, uniV3PoolAbi, v4StateViewAbi } from "../abis";
import { priorsMarket } from "../adapters/priors";
import { BLEND_BASKETS } from "../adapters/blend";
import { texelMarket } from "../adapters/texel";
import { deltaVaultName } from "../adapters/delta";
import { CORE_TOKENS, HIDDEN_PARTNER_TOKENS, coreToken, safeName, safeSymbol, shortAddr } from "../tokens";
import type { DiscoveredContract, Market, Protocol, Registry } from "../types";
import { scanLogs } from "./logs";

const vaultOwnerAbi = parseAbi(["function owner() view returns (address)"]);
import { classifyContract } from "./classify";

const TOPIC = {
  v3PoolCreated: keccak256(toHex("PoolCreated(address,address,uint24,int24,address)")),
  v4Initialize: keccak256(toHex("Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)")),
  morphoCreateMarket: keccak256(toHex("CreateMarket(bytes32,(address,address,address,address,uint256))")),
  vaultV2Created: keccak256(toHex("CreateVaultV2(address,address,bytes32,address)")),
  deltaVaultCreated: keccak256(toHex("VaultCreated(address,address,address,address,uint24)")),
} as const;

const core = new Set(CORE_TOKENS.filter((t) => t.kind !== "native").map((t) => t.address.toLowerCase()));
const isCore = (a: string) => core.has(a.toLowerCase());
const PONS_HOOKS: ReadonlySet<string> = new Set([ADDR.PONS_HOOK, ADDR.PONS_V2_HOOK].map((a) => a.toLowerCase()));
/**
 * Which Uniswap V4 pools discovery keeps: both sides listed (ETH counts), or the Pons launch pool of a partner that is
 * switched off. A switched-off partner is hidden where the registry is served, so its pool must stay indexed here;
 * otherwise a refresh would drop it and switching the partner on would show a token with no route.
 */
export function keepsV4Pool(currency0: string, currency1: string, hooks: string): boolean {
  const known = (a: string) => a === "0x0000000000000000000000000000000000000000" || isCore(a);
  if (known(currency0) && isCore(currency1)) return true;
  if (!PONS_HOOKS.has(hooks.toLowerCase())) return false;
  const partner = (a: string) => HIDDEN_PARTNER_TOKENS.has(a.toLowerCase());
  return (known(currency0) || partner(currency0)) && (known(currency1) || partner(currency1));
}
const asTopic = (a: string) => `0x${a.slice(2).toLowerCase().padStart(64, "0")}` as Hex;
/** Hub tokens: every listed pool pairs one of these (the RPC allows one value per topic position over wide ranges). */
const HUBS = [ADDR.USDG, ADDR.WETH].map(asTopic);
/** ORBIO is also a hub in Uniswap V4: Orbio's agent tokens trade against it (on Pons hooks). */
const V4_EXTRA_HUBS = CORE_TOKENS.filter((t) => t.symbol === "ORBIO" && t.source === "listed").map((t) => asTopic(t.address));

async function scanByHubs(client: PublicClient, address: Address, topic0: Hex, positions: number[], latest: bigint, extra: Hex[] = [], fromBlock = 0n) {
  const seen = new Set<string>();
  const out: Awaited<ReturnType<typeof scanLogs>> = [];
  for (const pos of positions) {
    for (const hub of [...HUBS, ...extra]) {
      const topics: Array<Hex | null> = [];
      for (let i = 1; i < pos; i++) topics.push(null);
      topics.push(hub);
      const logs = await scanLogs(client, { address, topic0, topics, fromBlock, toBlock: latest });
      for (const l of logs) {
        const k = `${l.transactionHash}:${l.topics.join()}`;
        if (!seen.has(k)) {
          seen.add(k);
          out.push(l);
        }
      }
    }
  }
  return out;
}
const topicAddr = (t: Hex | undefined) => getAddress(`0x${(t ?? "0x").slice(-40)}`);

type Log = (msg: string) => void;

/** Chunked multicall so one huge list never blows a request. */
async function multi<T>(client: PublicClient, calls: any[], size = 150, blockNumber?: bigint, parallel = 1): Promise<Array<{ status: string; result?: T }>> {
  const chunks: any[][] = [];
  for (let i = 0; i < calls.length; i += size) chunks.push(calls.slice(i, i + size));
  const results: Array<Array<{ status: string; result?: T }>> = new Array(chunks.length);
  let next = 0;
  const worker = async () => {
    while (next < chunks.length) {
      const k = next++;
      results[k] = (await client.multicall({ contracts: chunks[k]!, allowFailure: true, ...(blockNumber !== undefined ? { blockNumber } : {}) })) as any;
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(parallel, chunks.length)) }, worker));
  return results.flat();
}

async function tokenMeta(client: PublicClient, addrs: Address[]) {
  const meta = new Map<string, { symbol: string; decimals: number }>();
  const unknown = addrs.filter((a) => !coreToken(a));
  for (const a of addrs) {
    const t = coreToken(a);
    if (t) meta.set(a.toLowerCase(), { symbol: t.symbol, decimals: t.decimals });
  }
  const r = await multi<any>(
    client,
    unknown.flatMap((a) => [
      { address: a, abi: erc20Abi, functionName: "symbol" },
      { address: a, abi: erc20Abi, functionName: "decimals" },
    ]),
  );
  unknown.forEach((a, i) => {
    const s = r[i * 2]!;
    const d = r[i * 2 + 1]!;
    meta.set(a.toLowerCase(), {
      symbol: safeSymbol(s.status === "success" ? (s.result as string) : undefined, a),
      decimals: d.status === "success" ? Number(d.result) : 18,
    });
  });
  return meta;
}

export async function buildRegistry(
  client: PublicClient,
  opts: { log?: Log; recentBlocks?: number; previous?: Registry } = {},
): Promise<Registry> {
  const log = opts.log ?? (() => {});
  const latest = await client.getBlockNumber();
  log(`latest block ${latest}`);
  const { markets, stats } = await scanMarkets(client, 0n, latest, { log });

  // ---------------------------------------------------------------- recent deployments (any contract)
  const discovered = await scanRecentDeployments(client, latest, opts.recentBlocks ?? 0, log);
  const prevDisc = opts.previous?.discovered ?? [];
  const seen = new Set(discovered.map((d) => d.address.toLowerCase()));
  const allDisc = [...discovered, ...prevDisc.filter((d) => !seen.has(d.address.toLowerCase()))].slice(0, 500);
  stats.discoveredContracts = allDisc.length;

  return {
    chainId: CHAIN_ID,
    generatedAt: new Date().toISOString(),
    block: Number(latest),
    protocols: protocols(markets, stats),
    markets,
    discovered: allDisc,
    stats,
  };
}

/**
 * Markets created in [fromBlock, toBlock] by the four indexed protocols, with their state at toBlock.
 * buildRegistry scans from block 0; advanceRegistry (live.ts) scans only the blocks after the snapshot.
 * Stats count what this window found (totals when fromBlock is 0).
 * `keepEmptyV4` bounds how many V4 pools without liquidity are kept (the full pass keeps 100 for the explorer).
 */
export async function scanMarkets(
  client: PublicClient,
  fromBlock: bigint,
  latest: bigint,
  opts: { log?: Log; keepEmptyV4?: number } = {},
): Promise<{ markets: Market[]; stats: Record<string, number> }> {
  const log = opts.log ?? (() => {});
  const markets: Market[] = [];
  const stats: Record<string, number> = {};

  // ---------------------------------------------------------------- Orbio CREDIT exchange (one known contract)
  // A fixed address, not a factory: it joins on the full pass and live updates keep it from the snapshot.
  // Read first, while `latest` is still a recent block the RPC keeps state for.
  if (fromBlock === 0n && hasContract(ADDR.ORBIO_EXCHANGE)) {
    const [orbio] = await readMarketState(
      client,
      [
        {
          id: ADDR.ORBIO_EXCHANGE,
          protocolId: "orbio",
          kind: "orbio-exchange",
          address: ADDR.ORBIO_EXCHANGE,
          tokens: [ADDR.USDG, ADDR.ORBIO_CREDIT],
          name: "Orbio CREDIT exchange",
          params: { maxFills: 64 },
          state: {},
        },
      ],
      latest,
    );
    markets.push(orbio!);
    log(`orbio: CREDIT exchange, ${Number(orbio!.state.creditAtoms ?? 0) / 1e6} CREDIT for sale`);
  }

  // ---------------------------------------------------------------- Priors credit pool (one known contract)
  if (fromBlock === 0n && hasContract(ADDR.PRIORS_POOL)) {
    const [priors] = await readMarketState(client, [priorsMarket({})], latest);
    markets.push(priors!);
    log(`priors: credit pool, ${Number(priors!.state.totalAssets ?? 0) / 1e6} USDG`);
  }

  // ---------------------------------------------------------------- Texel credits (one known contract)
  if (fromBlock === 0n && hasContract(ADDR.TEXEL_CREDITS)) {
    const [texel] = await readMarketState(client, [texelMarket({})], latest);
    markets.push(texel!);
    log(`texel: credits contract, ${Number(texel!.state.usdgHeld ?? 0) / 1e6} USDG held`);
  }

  // ---------------------------------------------------------------- Blend baskets (the listed ones)
  if (fromBlock === 0n && hasContract(ADDR.BLEND_FACTORY)) {
    const baskets = await blendMarkets(client, latest);
    markets.push(...baskets);
    log(`blend: ${baskets.length} listed baskets`);
  }

  // ---------------------------------------------------------------- Uniswap V3
  log("scanning Uniswap V3 PoolCreated");
  const v3Logs = await scanByHubs(client, ADDR.UNI_V3_FACTORY, TOPIC.v3PoolCreated, [1, 2], latest, [], fromBlock);
  stats.uniswapV3ListedCandidates = v3Logs.length;
  const v3 = v3Logs
    .map((l) => {
      const [tickSpacing, pool] = decodeAbiParameters([{ type: "int24" }, { type: "address" }], l.data);
      return { token0: topicAddr(l.topics[1]), token1: topicAddr(l.topics[2]), fee: Number(BigInt(l.topics[3]!)), tickSpacing, pool: getAddress(pool), block: Number(l.blockNumber) };
    })
    .filter((p) => isCore(p.token0) && isCore(p.token1));
  const v3State = await multi<bigint>(client, v3.map((p) => ({ address: p.pool, abi: uniV3PoolAbi, functionName: "liquidity" })));
  const v3Slot0 = await multi<readonly [bigint, number]>(client, v3.map((p) => ({ address: p.pool, abi: uniV3PoolAbi, functionName: "slot0" })));
  v3.forEach((p, i) => {
    markets.push({
      id: p.pool,
      protocolId: "uniswap-v3",
      kind: "uniswap-v3-pool",
      address: p.pool,
      tokens: [p.token0, p.token1],
      params: { fee: p.fee, tickSpacing: p.tickSpacing },
      state: { liquidity: String(v3State[i]?.result ?? 0n), sqrtPriceX96: String(v3Slot0[i]?.result?.[0] ?? 0n), tick: String(v3Slot0[i]?.result?.[1] ?? 0) },
      createdBlock: p.block,
    });
  });
  stats.uniswapV3ListedPools = v3.length;
  log(`uniswap v3: ${v3.length} pools between listed tokens`);

  // ---------------------------------------------------------------- Uniswap V4
  log("scanning Uniswap V4 Initialize");
  const v4Logs = await scanByHubs(client, ADDR.UNI_V4_POOL_MANAGER, TOPIC.v4Initialize, [2, 3], latest, [`0x${"0".repeat(64)}` as Hex, ...V4_EXTRA_HUBS], fromBlock);
  stats.uniswapV4ListedCandidates = v4Logs.length;
  const v4 = v4Logs.filter((l) => {
    const [, , hooks] = decodeAbiParameters([{ type: "uint24" }, { type: "int24" }, { type: "address" }, { type: "uint160" }, { type: "int24" }], l.data);
    return keepsV4Pool(topicAddr(l.topics[2]), topicAddr(l.topics[3]), hooks);
  });
  // Liquidity and price of every listed pool; all pools with liquidity are kept, plus up to 100 empty ones for the explorer.
  const v4Ids = v4.map((l) => l.topics[1]! as Hex);
  const v4Liq = await multi<bigint>(client, v4Ids.map((id) => ({ address: ADDR.UNI_V4_STATE_VIEW, abi: v4StateViewAbi, functionName: "getLiquidity", args: [id] })));
  const liquidIdx = v4.map((_, i) => i).filter((i) => ((v4Liq[i]?.result as bigint | undefined) ?? 0n) > 0n);
  const emptyIdx = v4.map((_, i) => i).filter((i) => !(((v4Liq[i]?.result as bigint | undefined) ?? 0n) > 0n)).slice(0, opts.keepEmptyV4 ?? 100);
  const keep = [...liquidIdx, ...emptyIdx];
  const v4Slot0 = await multi<readonly [bigint, number, number, number]>(client, keep.map((i) => ({ address: ADDR.UNI_V4_STATE_VIEW, abi: v4StateViewAbi, functionName: "getSlot0", args: [v4Ids[i]!] })));
  keep.forEach((i, k) => {
    const l = v4[i]!;
    const [fee, tickSpacing, hooks] = decodeAbiParameters([{ type: "uint24" }, { type: "int24" }, { type: "address" }, { type: "uint160" }, { type: "int24" }], l.data);
    const s0 = v4Slot0[k]?.result;
    markets.push({
      id: l.topics[1]!,
      protocolId: "uniswap-v4",
      kind: "uniswap-v4-pool",
      tokens: [topicAddr(l.topics[2]), topicAddr(l.topics[3])],
      params: { fee: Number(fee), tickSpacing: Number(tickSpacing), hooks: getAddress(hooks) },
      state: { liquidity: String((v4Liq[i]?.result as bigint | undefined) ?? 0n), sqrtPriceX96: String(s0?.[0] ?? 0n), tick: String(s0?.[1] ?? 0) },
      createdBlock: Number(l.blockNumber),
    });
  });
  stats.uniswapV4ListedPools = v4.length;
  stats.uniswapV4LiquidPools = liquidIdx.length;
  log(`uniswap v4: ${v4.length} pools between listed tokens, ${liquidIdx.length} with liquidity`);

  // ---------------------------------------------------------------- Morpho Blue
  log("scanning Morpho Blue CreateMarket");
  const mLogs = await scanLogs(client, { address: ADDR.MORPHO_BLUE, topic0: TOPIC.morphoCreateMarket, fromBlock, toBlock: latest });
  stats.morphoMarkets = mLogs.length;
  const mk = mLogs
    .map((l) => {
      const [p] = decodeAbiParameters(
        [{ type: "tuple", components: [{ name: "loanToken", type: "address" }, { name: "collateralToken", type: "address" }, { name: "oracle", type: "address" }, { name: "irm", type: "address" }, { name: "lltv", type: "uint256" }] }],
        l.data,
      );
      return { id: l.topics[1]!, p, block: Number(l.blockNumber) };
    })
    .filter((m) => isCore(m.p.loanToken));
  const mState = await multi<readonly bigint[]>(client, mk.map((m) => ({ address: ADDR.MORPHO_BLUE, abi: morphoAbi, functionName: "market", args: [m.id] })));
  const collMeta = await tokenMeta(client, [...new Set(mk.map((m) => getAddress(m.p.collateralToken)))]);
  mk.forEach((m, i) => {
    const s = mState[i]?.result;
    const loan = coreToken(m.p.loanToken)!;
    const coll = collMeta.get(m.p.collateralToken.toLowerCase());
    markets.push({
      id: m.id,
      protocolId: "morpho-blue",
      kind: "morpho-market",
      tokens: [getAddress(m.p.loanToken), getAddress(m.p.collateralToken)],
      name: `${coll?.symbol ?? "?"} / ${loan.symbol} · ${(Number(m.p.lltv) / 1e16).toFixed(1)}% LLTV`,
      params: {
        loanToken: getAddress(m.p.loanToken),
        collateralToken: getAddress(m.p.collateralToken),
        oracle: getAddress(m.p.oracle),
        irm: getAddress(m.p.irm),
        lltv: m.p.lltv.toString(),
      },
      state: s ? { totalSupplyAssets: String(s[0]), totalBorrowAssets: String(s[2]) } : {},
      createdBlock: m.block,
    });
  });
  stats.morphoListedMarkets = mk.length;
  log(`morpho blue: ${mLogs.length} markets, ${mk.length} lending a listed token`);

  // ---------------------------------------------------------------- Morpho Vaults V2 (ERC-4626)
  log("scanning Morpho VaultV2Factory");
  const vLogs = await scanLogs(client, { address: ADDR.MORPHO_VAULT_V2_FACTORY, topic0: TOPIC.vaultV2Created, fromBlock, toBlock: latest });
  stats.morphoVaults = vLogs.length;
  const vaults = vLogs.map((l) => ({ asset: topicAddr(l.topics[2]), vault: topicAddr(l.topics[3]), block: Number(l.blockNumber) })).filter((v) => isCore(v.asset));
  const vr = await multi<any>(
    client,
    vaults.flatMap((v) => [
      { address: v.vault, abi: erc20Abi, functionName: "name" },
      { address: v.vault, abi: erc20Abi, functionName: "symbol" },
      { address: v.vault, abi: erc20Abi, functionName: "decimals" },
      { address: v.vault, abi: erc4626Abi, functionName: "totalAssets" },
      { address: v.vault, abi: erc4626Abi, functionName: "asset" },
      { address: v.vault, abi: vaultOwnerAbi, functionName: "owner" },
    ]),
  );
  vaults.forEach((v, i) => {
    const g = (k: number) => vr[i * 6 + k];
    if (g(4)?.status !== "success" || (g(4)!.result as string).toLowerCase() !== v.asset.toLowerCase()) return;
    // Longbow runs its vaults on Morpho Vaults V2; its vaults (by owner) get their own protocol page
    const longbow = g(5)?.status === "success" && (g(5)!.result as string).toLowerCase() === ADDR.LONGBOW_VAULT_OWNER.toLowerCase();
    markets.push({
      id: v.vault,
      protocolId: longbow ? "longbow" : "morpho-vaults",
      kind: "erc4626-vault",
      address: v.vault,
      tokens: [v.asset],
      shareToken: v.vault,
      name: safeName(g(0)?.result as string, `Vault ${v.vault.slice(0, 8)}`),
      symbol: safeSymbol(g(1)?.result as string, v.vault),
      decimals: g(2)?.status === "success" ? Number(g(2)!.result) : 18,
      params: { standard: "erc4626", family: "morpho-vault-v2" },
      state: { totalAssets: String(g(3)?.result ?? 0n) },
      createdBlock: v.block,
    });
  });
  stats.morphoListedVaults = markets.filter((m) => m.kind === "erc4626-vault").length;
  log(`morpho vaults: ${vLogs.length} vaults, ${stats.morphoListedVaults} holding a listed token`);

  // ---------------------------------------------------------------- Delta stake vaults
  if (hasContract(ADDR.DELTA_VAULT_FACTORY)) {
    log("scanning Delta VaultFactory");
    const dLogs = await scanLogs(client, { address: ADDR.DELTA_VAULT_FACTORY, topic0: TOPIC.deltaVaultCreated, fromBlock, toBlock: latest });
    stats.deltaVaults = dLogs.length;
    const dv = dLogs
      .map((l) => {
        const [token0, token1, fee] = decodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint24" }], l.data);
        return { pool: topicAddr(l.topics[1]), vault: topicAddr(l.topics[2]), token0: getAddress(token0), token1: getAddress(token1), fee: Number(fee), block: Number(l.blockNumber) };
      })
      // both tokens listed and a pool fee Netrona routes (1% or less)
      .filter((v) => isCore(v.token0) && isCore(v.token1) && v.fee <= 10_000);
    const dr = await multi<any>(
      client,
      dv.flatMap((v) => [
        { address: v.vault, abi: deltaVaultAbi, functionName: "pool" },
        { address: v.vault, abi: deltaVaultAbi, functionName: "token0" },
        { address: v.vault, abi: deltaVaultAbi, functionName: "token1" },
        { address: v.vault, abi: deltaVaultAbi, functionName: "farm" },
        { address: v.vault, abi: deltaVaultAbi, functionName: "feeBps" },
        { address: ADDR.DELTA_VAULT_FACTORY, abi: deltaVaultAbi, functionName: "vaultOf", args: [v.pool] },
      ]),
    );
    const found: Market[] = [];
    dv.forEach((v, i) => {
      const g = (k: number) => (dr[i * 6 + k]?.status === "success" ? (dr[i * 6 + k]!.result as any) : undefined);
      const same = (a: unknown, b: string) => typeof a === "string" && a.toLowerCase() === b.toLowerCase();
      // the vault answers for the pool and tokens of its creation event, and the factory still names it for that pool
      if (!same(g(0), v.pool) || !same(g(1), v.token0) || !same(g(2), v.token1) || !same(g(5), v.vault) || !g(3) || BigInt(g(3)) === 0n) return;
      const base = { tokens: [v.token0, v.token1] as Address[], params: { pool: v.pool, fee: v.fee, farm: getAddress(g(3) as string), feeBps: Number(g(4) ?? 0) } };
      found.push({
        id: v.vault,
        protocolId: "delta",
        kind: "delta-vault",
        address: v.vault,
        shareToken: v.vault,
        name: deltaVaultName(base),
        symbol: "DELTA-LP",
        decimals: 18,
        ...base,
        state: {},
        createdBlock: v.block,
      });
    });
    // read at the head, like the pools above: the scan takes minutes and the RPC may no longer hold state at `latest`
    markets.push(...(found.length ? await readMarketState(client, found, await client.getBlockNumber()) : []));
    stats.deltaListedVaults = found.length;
    log(`delta: ${dLogs.length} vaults, ${found.length} pairing two listed tokens`);
  }
  return { markets, stats };
}

/** State of every market at `blockNumber`: pool liquidity and price, Morpho supply and borrow, vault assets. */
export async function blendMarkets(client: PublicClient, blockNumber: bigint): Promise<Market[]> {
  const out: Market[] = [];
  for (const { address, name } of BLEND_BASKETS) {
    const [known, key, assets] = await Promise.all([
      client.readContract({ address: ADDR.BLEND_FACTORY, abi: blendFactoryAbi, functionName: "isBasket", args: [address], blockNumber }),
      client.readContract({ address: ADDR.BLEND_HOOK, abi: blendHookAbi, functionName: "poolKeyFor", args: [address, ADDR.USDG], blockNumber }),
      client.readContract({ address, abi: blendVaultAbi, functionName: "constituents", blockNumber }),
    ]);
    if (!known) throw new Error(`${address} is not a Blend basket`);
    const meta = await tokenMeta(client, [address, ...assets]);
    out.push({
      id: address,
      protocolId: "blend",
      kind: "blend-basket",
      address,
      shareToken: address,
      tokens: [ADDR.USDG],
      name,
      symbol: meta.get(address.toLowerCase())?.symbol,
      decimals: 18,
      params: {
        currency0: key.currency0,
        currency1: key.currency1,
        fee: key.fee,
        tickSpacing: key.tickSpacing,
        hooks: key.hooks,
        assets: assets.map((a) => meta.get(a.toLowerCase())?.symbol ?? shortAddr(a)).join(", "),
      },
      state: {},
    });
  }
  return readMarketState(client, out, blockNumber);
}

export async function readMarketState(client: PublicClient, markets: Market[], blockNumber: bigint): Promise<Market[]> {
  const calls: any[] = [];
  const slots: Array<{ i: number; n: number }> = [];
  markets.forEach((m, i) => {
    const start = calls.length;
    if (m.kind === "uniswap-v3-pool" && m.address) {
      calls.push({ address: m.address, abi: uniV3PoolAbi, functionName: "liquidity" }, { address: m.address, abi: uniV3PoolAbi, functionName: "slot0" });
    } else if (m.kind === "uniswap-v4-pool") {
      calls.push(
        { address: ADDR.UNI_V4_STATE_VIEW, abi: v4StateViewAbi, functionName: "getLiquidity", args: [m.id] },
        { address: ADDR.UNI_V4_STATE_VIEW, abi: v4StateViewAbi, functionName: "getSlot0", args: [m.id] },
      );
    } else if (m.kind === "morpho-market") {
      calls.push({ address: ADDR.MORPHO_BLUE, abi: morphoAbi, functionName: "market", args: [m.id] });
    } else if (m.kind === "erc4626-vault" && m.address) {
      calls.push({ address: m.address, abi: erc4626Abi, functionName: "totalAssets" });
    } else if (m.kind === "orbio-exchange" && m.address) {
      calls.push(
        { address: m.address, abi: orbioExchangeAbi, functionName: "depth" },
        { address: m.address, abi: orbioExchangeAbi, functionName: "paused" },
        { address: m.address, abi: orbioExchangeAbi, functionName: "feeBps" },
        { address: m.address, abi: orbioExchangeAbi, functionName: "bestPrice" },
      );
    } else if (m.kind === "texel-credits" && m.address) {
      calls.push(
        { address: ADDR.USDG, abi: erc20Abi, functionName: "balanceOf", args: [m.address] },
        { address: m.address, abi: texelCreditsAbi, functionName: "operator" },
      );
    } else if (m.kind === "blend-basket" && m.address) {
      calls.push({ address: m.address, abi: blendVaultAbi, functionName: "totalSupply" }, { address: m.address, abi: blendVaultAbi, functionName: "paused" });
    } else if (m.kind === "priors-pool" && m.address) {
      calls.push(
        { address: m.address, abi: priorsPoolAbi, functionName: "totalAssets" },
        { address: m.address, abi: priorsPoolAbi, functionName: "totalShares" },
        { address: m.address, abi: priorsPoolAbi, functionName: "poolLiquidity" },
        { address: m.address, abi: priorsPoolAbi, functionName: "seeded" },
        { address: m.address, abi: priorsPoolAbi, functionName: "pausedUntil" },
      );
    } else if (m.kind === "delta-vault" && m.address) {
      calls.push(
        { address: m.address, abi: deltaVaultAbi, functionName: "totalSupply" },
        { address: m.address, abi: deltaVaultAbi, functionName: "totalLiquidity" },
        { address: m.params.pool as Address, abi: uniV3PoolAbi, functionName: "slot0" },
        { address: m.params.farm as Address, abi: deltaFarmAbi, functionName: "totalStaked" },
        { address: m.params.farm as Address, abi: deltaFarmAbi, functionName: "paused" },
      );
    }
    slots.push({ i: start, n: calls.length - start });
  });
  const r = await multi<any>(client, calls, 150, blockNumber, 6);
  // A read that failed keeps no number: the caller sees an error state, never an old value.
  const failed = r.filter((x) => x.status !== "success").length;
  if (failed > calls.length / 2) throw new Error(`state read failed for ${failed} of ${calls.length} calls`);
  return markets.map((m, k) => {
    const { i, n } = slots[k]!;
    if (!n) return m;
    const g = (j: number) => (r[i + j]?.status === "success" ? r[i + j]!.result : undefined);
    if (m.kind === "uniswap-v3-pool" || m.kind === "uniswap-v4-pool") {
      const liq = g(0) as bigint | undefined;
      const s0 = g(1) as readonly [bigint, number] | undefined;
      if (liq === undefined || !s0) return { ...m, state: {} };
      return { ...m, state: { liquidity: String(liq), sqrtPriceX96: String(s0[0]), tick: String(s0[1]) } };
    }
    if (m.kind === "delta-vault") {
      const supply = g(0) as bigint | undefined;
      const liq = g(1) as bigint | undefined;
      const s0 = g(2) as readonly [bigint, number] | undefined;
      if (supply === undefined || liq === undefined || !s0) return { ...m, state: {} };
      const staked = g(3) as bigint | undefined;
      const paused = g(4) as boolean | undefined;
      return {
        ...m,
        state: {
          totalSupply: String(supply),
          totalLiquidity: String(liq),
          sqrtPriceX96: String(s0[0]),
          tick: String(s0[1]),
          ...(staked !== undefined ? { totalStaked: String(staked) } : {}),
          ...(paused !== undefined ? { farmPaused: String(paused) } : {}),
        },
      };
    }
    if (m.kind === "blend-basket") {
      const supply = g(0) as bigint | undefined;
      const paused = g(1) as boolean | undefined;
      return { ...m, state: supply === undefined || paused === undefined ? {} : { totalSupply: String(supply), paused: String(paused) } };
    }
    if (m.kind === "texel-credits") {
      const held = g(0) as bigint | undefined;
      const operator = g(1) as string | undefined;
      return { ...m, state: held === undefined || operator === undefined ? {} : { usdgHeld: String(held), operator } };
    }
    if (m.kind === "priors-pool") {
      const ta = g(0) as bigint | undefined;
      const ts = g(1) as bigint | undefined;
      const liq = g(2) as bigint | undefined;
      const seeded = g(3) as boolean | undefined;
      if (ta === undefined || ts === undefined || liq === undefined || seeded === undefined) return { ...m, state: {} };
      return { ...m, state: { totalAssets: String(ta), totalShares: String(ts), poolLiquidity: String(liq), seeded: String(seeded), pausedUntil: String(g(4) ?? "0") } };
    }
    if (m.kind === "morpho-market") {
      const s = g(0) as readonly bigint[] | undefined;
      return { ...m, state: s ? { totalSupplyAssets: String(s[0]), totalBorrowAssets: String(s[2]) } : {} };
    }
    if (m.kind === "orbio-exchange") {
      const dp = g(0) as readonly [bigint, bigint, bigint] | undefined;
      const paused = g(1) as boolean | undefined;
      if (!dp || paused === undefined) return { ...m, state: {} };
      // bestPrice: USDG per CREDIT scaled by 10,000
      return { ...m, state: { creditAtoms: String(dp[0]), usdgAtoms: String(dp[1]), levels: String(dp[2]), paused: String(paused), feeBps: String(g(2) ?? ""), bestPrice: String(g(3) ?? "") } };
    }
    const ta = g(0) as bigint | undefined;
    return { ...m, state: ta === undefined ? {} : { totalAssets: String(ta) } };
  });
}

/** Contracts created by plain deployment transactions in the last `n` blocks, classified by interface probes. */
export async function scanRecentDeployments(client: PublicClient, latest: bigint, n: number, log: Log): Promise<DiscoveredContract[]> {
  if (n <= 0) return [];
  log(`scanning the last ${n} blocks for new contracts`);
  const out: DiscoveredContract[] = [];
  const nums = Array.from({ length: n }, (_, i) => latest - BigInt(i));
  for (let i = 0; i < nums.length; i += 10) {
    const blocks = await Promise.all(nums.slice(i, i + 10).map((b) => client.getBlock({ blockNumber: b, includeTransactions: true }).catch(() => null)));
    for (const b of blocks) {
      if (!b) continue;
      for (const tx of b.transactions) {
        if (typeof tx === "string" || tx.to) continue;
        const rc = await client.getTransactionReceipt({ hash: tx.hash }).catch(() => null);
        if (!rc?.contractAddress || rc.status !== "success") continue;
        const d = await classifyContract(client, getAddress(rc.contractAddress), Number(b.number));
        d.tx = tx.hash;
        out.push(d);
      }
    }
  }
  log(`found ${out.length} new contracts`);
  return out;
}

export function protocols(markets: Market[], stats: Record<string, number>): Protocol[] {
  const n = (id: string) => markets.filter((m) => m.protocolId === id).length;
  return [
    {
      id: "uniswap-v3",
      name: "Uniswap V3",
      category: "amm",
      integration: "supported",
      adapterIds: ["uniswap-v3"],
      actions: ["swap", "addLiquidity"],
      contracts: [
        { address: ADDR.UNI_V3_FACTORY, role: "Factory" },
        { address: ADDR.UNI_V3_SWAP_ROUTER02, role: "SwapRouter02" },
        { address: ADDR.UNI_V3_QUOTER_V2, role: "QuoterV2" },
        { address: ADDR.UNI_V3_POSITION_MANAGER, role: "NonfungiblePositionManager" },
      ],
      indexed: { markets: n("uniswap-v3"), notes: ["Tracked pools join two listed tokens (ETH, USDG, a stock token or a token Netrona lists after checking its contract). Pools outside that set are left out."] },
      metadata: { description: "Concentrated-liquidity AMM. Netrona prices trades with the official quoter, trades through the official router, and handles positions (open, collect, close) through the official position manager.", website: "https://app.uniswap.org", docs: "https://developers.uniswap.org", source: "netrona-curated" },
    },
    {
      id: "morpho-blue",
      name: "Morpho Blue",
      category: "lending",
      integration: "supported",
      adapterIds: ["morpho-blue"],
      actions: ["supply"],
      contracts: [
        { address: ADDR.MORPHO_BLUE, role: "Morpho" },
        { address: ADDR.MORPHO_ADAPTIVE_IRM, role: "Adaptive Curve IRM" },
      ],
      indexed: { markets: n("morpho-blue"), notes: [`${stats.morphoMarkets} markets exist; tracked ones lend a listed token.`] },
      metadata: { description: "Isolated lending markets. Netrona lends the loan token for you, and the position sits in Morpho under your address.", website: "https://app.morpho.org", docs: "https://docs.morpho.org", source: "netrona-curated" },
    },
    {
      id: "morpho-vaults",
      name: "Morpho Vaults V2",
      category: "vault",
      integration: "supported",
      adapterIds: ["erc4626"],
      actions: ["deposit", "withdraw"],
      contracts: [{ address: ADDR.MORPHO_VAULT_V2_FACTORY, role: "VaultV2Factory" }],
      indexed: { markets: n("morpho-vaults"), notes: [`${stats.morphoVaults} vaults come from the factory, each run by its own curator.`] },
      metadata: { description: "ERC-4626 vaults spreading deposits over Morpho markets, handled by the ERC-4626 plug-in Netrona shares across vaults.", website: "https://app.morpho.org", docs: "https://docs.morpho.org", source: "netrona-curated" },
    },
    {
      id: "longbow",
      name: "Longbow",
      category: "vault",
      integration: "supported",
      adapterIds: ["erc4626"],
      actions: ["deposit", "withdraw"],
      contracts: [
        { address: ADDR.MORPHO_VAULT_V2_FACTORY, role: "VaultV2Factory" },
        { address: ADDR.LONGBOW_VAULT_OWNER, role: "Vault owner" },
      ],
      indexed: {
        markets: n("longbow"),
        notes: [
          "Morpho Vaults V2 owned by Longbow's address; the ERC-4626 plug-in handles them like any Morpho vault.",
          "Longbow Core USDG and Longbow Frontier USDG take deposits and withdrawals in workflows; the other vaults are listed for reading.",
        ],
      },
      metadata: {
        description: "The RWA lending layer for Robinhood Chain. Lenders deposit USDG or ETH into Longbow's vaults, which lend on Morpho against tokenized stocks, RWAs and memecoins.",
        website: "https://www.longbow.finance",
        source: "netrona-curated",
      },
    },
    {
      id: "uniswap-v4",
      name: "Uniswap V4",
      category: "amm",
      integration: "supported",
      adapterIds: ["uniswap-v4"],
      actions: ["swap", "addLiquidity"],
      contracts: [
        { address: ADDR.UNI_V4_POOL_MANAGER, role: "PoolManager" },
        { address: ADDR.UNI_V4_STATE_VIEW, role: "StateView" },
        { address: ADDR.UNI_V4_QUOTER, role: "V4Quoter" },
        { address: ADDR.UNI_UNIVERSAL_ROUTER, role: "UniversalRouter" },
        { address: ADDR.UNI_V4_POSITION_MANAGER, role: "PositionManager" },
      ],
      indexed: { markets: n("uniswap-v4"), notes: [`${stats.uniswapV4ListedPools} pools between listed tokens, ${stats.uniswapV4LiquidPools ?? 0} with liquidity. Plans use pools without hooks and with an LP fee of 1% or less, and pools on the two Pons hooks Netrona checked (NTR and Orbio agent tokens), and the one $INDEX pool, step by step from your wallet.`] },
      metadata: { description: "Singleton AMM with hooks. In pools without hooks, Netrona trades through the official Universal Router and handles positions through the official PositionManager.", website: "https://app.uniswap.org", docs: "https://developers.uniswap.org", source: "netrona-curated" },
    },
    ...(hasContract(ADDR.ORBIO_EXCHANGE)
      ? [
          {
            id: "orbio",
            name: "Orbio",
            category: "orderbook" as const,
            integration: "supported" as const,
            adapterIds: ["orbio-exchange"],
            actions: ["swap" as const],
            contracts: [
              { address: ADDR.ORBIO_EXCHANGE, role: "Exchange" },
              { address: ADDR.ORBIO_CREDIT, role: "CREDIT" },
            ],
            indexed: { markets: n("orbio"), notes: ["One on-chain ask book: sellers list CREDIT for USDG, and Netrona buys from the cheapest asks."] },
            metadata: { description: "AI usage on chain: 1 CREDIT pays for 1 USD of Orbio inference. Netrona buys CREDIT from Orbio's own exchange, cheapest asks first.", website: "https://orbio.so", docs: "https://orbio.so/docs", source: "netrona-curated" as const },
          },
        ]
      : []),
    {
      id: "delta",
      name: "Delta",
      category: "vault",
      integration: "supported",
      adapterIds: ["delta"],
      actions: ["deposit", "withdraw"],
      contracts: [{ address: ADDR.DELTA_VAULT_FACTORY, role: "VaultFactory" }],
      indexed: { markets: n("delta"), notes: [`${stats.deltaVaults ?? 0} stake vaults come from the factory; tracked ones pair two listed tokens in a pool with a fee of 1% or less.`] },
      metadata: {
        description: "Stake vaults that each hold one full-range Uniswap V3 position. Netrona deposits one token (swapping part of it into the other through the same pool) and stakes the shares in the vault's farm, which pays the pool fees as WETH rewards.",
        website: "https://deltaliquidity.app",
        docs: "https://deltaliquidity.app/docs",
        source: "netrona-curated",
      },
    },
    ...(hasContract(ADDR.PRIORS_POOL)
      ? [
          {
            id: "priors",
            name: "Priors",
            category: "lending" as const,
            integration: "supported" as const,
            adapterIds: ["priors"],
            actions: ["deposit" as const],
            contracts: [{ address: ADDR.PRIORS_POOL, role: "CreditPoolV2" }],
            indexed: { markets: n("priors"), notes: ["One credit pool: lenders deposit USDG, the pool lends it to ERC-8004 AI agents whose lines a sponsor backs in full."] },
            metadata: {
              description: "Credit for AI agents. Lenders deposit USDG for pool shares; every loan is backed 1:1 by a sponsor's staked shares, so a default is paid from the sponsor's stake. Shares stay in the lender's name and are withdrawn from Positions.",
              website: "https://priors.trade",
              docs: "https://github.com/priors-agents/priors",
              source: "netrona-curated" as const,
            },
          },
        ]
      : []),
    ...(hasContract(ADDR.BLEND_FACTORY)
      ? [
          {
            id: "blend",
            name: "Blend",
            category: "vault" as const,
            integration: "supported" as const,
            adapterIds: ["blend"],
            actions: ["deposit" as const, "withdraw" as const],
            contracts: [
              { address: ADDR.BLEND_FACTORY, role: "BasketFactory" },
              { address: ADDR.BLEND_ROUTER, role: "BlendRouter" },
              { address: ADDR.BLEND_LENS, role: "BlendLens" },
              { address: ADDR.BLEND_HOOK, role: "BlendHook" },
            ],
            indexed: { markets: n("blend"), notes: ["Baskets of stock tokens held as one share. Anyone can create a basket on Blend, so workflows take the ones Netrona lists."] },
            metadata: {
              description: "Stock token baskets as one ERC-20 share. Netrona buys a basket with USDG and sells it back through Blend's own router, straight from your wallet.",
              website: "https://blend.theindex.finance",
              docs: "https://blend.theindex.finance/docs",
              source: "netrona-curated" as const,
            },
          },
        ]
      : []),
    ...(hasContract(ADDR.TEXEL_CREDITS)
      ? [
          {
            id: "texel",
            name: "Texel",
            category: "compute" as const,
            integration: "supported" as const,
            adapterIds: ["texel"],
            actions: ["deposit" as const],
            contracts: [
              { address: ADDR.TEXEL_CREDITS, role: "TexelCredits" },
              { address: getAddress("0x48c545Fdd2Ea5b286B319F03575683019C2f1EF5"), role: "Receipts" },
              { address: getAddress("0x8722779110FC73d9d6f189843FC48F7cd04238BC"), role: "TexelEarn" },
            ],
            indexed: { markets: n("texel"), notes: ["Credits are bought with a plain USDG transfer from the user's own wallet, 5 to 1,000 USDG at a time, and booked by Texel to that wallet."] },
            metadata: {
              description: "GPU cloud and AI models paid in Texel credits. Start from any token: Netrona swaps it to USDG and your wallet pays Texel's credits contract. Texel adds the credits to the wallet that pays, and refunds unused ones there when you ask on texel.run.",
              website: "https://texel.run",
              docs: "https://texel.run/docs",
              source: "netrona-curated" as const,
            },
          },
        ]
      : []),
    {
      id: "weth",
      name: "Wrapped Ether",
      category: "wrapper",
      integration: "supported",
      adapterIds: [],
      actions: ["wrap", "unwrap"],
      contracts: [{ address: ADDR.WETH, role: "WETH9" }],
      indexed: { markets: 0 },
      metadata: { description: "ETH in ERC-20 form. When a plan starts or ends in ETH, Netrona wraps or unwraps it along the way.", source: "netrona-curated" },
    },
    {
      id: "stock-tokens",
      name: "All Robinhood Projects",
      category: "rwa",
      integration: "read-only",
      adapterIds: [],
      actions: [],
      contracts: [{ address: ADDR.STOCK_TOKEN_REGISTRY, role: "Stock token registry (beacon)" }],
      indexed: { markets: 0, notes: [`${CORE_TOKENS.filter((t) => t.kind === "stock").length} stock tokens listed, each confirmed against the registry beacon.`] },
      metadata: { description: "Stock tokens issued on Robinhood Chain. Any listed pool holding one can trade it, subject to the issuer's eligibility rules.", source: "netrona-curated" },
    },
  ];
}
