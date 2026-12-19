import { erc4626Abi, getAddress, keccak256, toHex, zeroAddress, type Address, type Hex, type PublicClient } from "viem";
import { ADDR, CHAIN_ID } from "../chain";
import { scanLogs } from "../discovery/logs";
import { CORE_TOKENS } from "../tokens";
import { CURATED_VAULTS } from "../curated";
import type { Registry } from "../types";

/**
 * Daily history for Time Machine and Yield Rotator, kept small in the repo (sdk/data/history.<chain>.json).
 * Robinhood Chain's public RPC keeps no historical state, so every past point is computed from event logs, which it does
 * keep: a curated vault's share price is assets / shares of its last Deposit or Withdraw of the day, and a token's
 * USDG price is the sqrtPriceX96 of the last swap of the day in its deepest Uniswap pool against USDG.
 * The newest point is read live (convertToAssets, current pool price) when the file is built.
 */

export type HistoryDay = {
  /** UTC date, YYYY-MM-DD */
  date: string;
  /** unix seconds of the block the point was read at (last block of the day, or the build time for today) */
  ts: number;
  block: number;
  /** curated vault (lowercase) -> assets per whole share, in asset units */
  vaults: Record<string, number>;
  /** token (lowercase) -> USDG per whole token */
  prices: Record<string, number>;
};

export type PriceSource = { token: Address; pool: string; kind: "uniswap-v3-pool" | "uniswap-v4-pool"; feeBps: number };

export type History = {
  chainId: number;
  builtAt: string;
  days: HistoryDay[];
  priceSources: PriceSource[];
  vaults: Array<{ address: Address; name: string; asset: Address }>;
  method: string;
};

const T_DEPOSIT = keccak256(toHex("Deposit(address,address,uint256,uint256)"));
const T_WITHDRAW = keccak256(toHex("Withdraw(address,address,address,uint256,uint256)"));
const T_V3_SWAP = keccak256(toHex("Swap(address,address,int256,int256,uint160,uint128,int24)"));
const T_V4_SWAP = keccak256(toHex("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)"));

const Q96 = 2 ** 96;

/** Price of token1 in token0 units from sqrtPriceX96, both in whole tokens. */
export function priceFromSqrt(sqrtPriceX96: bigint, dec0: number, dec1: number): number {
  const s = Number(sqrtPriceX96) / Q96;
  return s * s * 10 ** (dec0 - dec1);
}

/** USDG per whole `token` from a pool's sqrtPriceX96, whichever side USDG is on. */
export function usdgPrice(sqrtPriceX96: bigint, token0: string, token1: string, dec0: number, dec1: number): number {
  const p = priceFromSqrt(sqrtPriceX96, dec0, dec1); // token1 per token0
  if (token0.toLowerCase() === ADDR.USDG.toLowerCase()) return p > 0 ? 1 / p : 0;
  return p;
}

const decOf = (t: string) => (t.toLowerCase() === zeroAddress ? 18 : (CORE_TOKENS.find((x) => x.address.toLowerCase() === t.toLowerCase())?.decimals ?? 18));

/** Deepest Uniswap pool pairing each listed token with USDG (V3 first, V4 when no V3 pool exists). ETH uses WETH. */
export function priceSources(reg: Registry): PriceSource[] {
  const usdg = ADDR.USDG.toLowerCase();
  const out: PriceSource[] = [];
  for (const t of CORE_TOKENS) {
    const a = t.address.toLowerCase();
    if (a === usdg || a === zeroAddress) continue;
    const pick = (kind: "uniswap-v3-pool" | "uniswap-v4-pool") =>
      reg.markets
        .filter((m) => m.kind === kind && m.tokens.length === 2 && m.tokens.some((x) => x.toLowerCase() === a) && m.tokens.some((x) => x.toLowerCase() === usdg))
        .filter((m) => kind === "uniswap-v3-pool" || !m.params.hooks || /^0x0{40}$/i.test(String(m.params.hooks)))
        .sort((x, y) => (BigInt(y.state.liquidity ?? 0) > BigInt(x.state.liquidity ?? 0) ? 1 : -1))[0];
    const m = pick("uniswap-v3-pool") ?? pick("uniswap-v4-pool");
    if (!m) continue;
    const fee = Number(m.params.fee ?? 0);
    out.push({ token: t.address, pool: m.id, kind: m.kind as PriceSource["kind"], feeBps: fee > 1_000_000 ? 30 : fee / 100 });
  }
  return out;
}

/** Last block with timestamp <= ts, by interpolation (block times vary) with bisection as the fallback. */
async function blockAt(client: PublicClient, ts: number, lo: bigint, hi: bigint): Promise<bigint> {
  const tsOf = async (n: bigint) => Number((await client.getBlock({ blockNumber: n })).timestamp);
  let tLo = await tsOf(lo);
  let tHi = await tsOf(hi);
  if (tHi <= ts) return hi;
  let step = 0;
  while (hi - lo > 1n) {
    let mid: bigint;
    if (step++ % 2 === 0 && tHi > tLo) {
      const f = (ts - tLo) / (tHi - tLo);
      mid = lo + BigInt(Math.floor(Number(hi - lo) * f));
      if (mid <= lo) mid = lo + 1n;
      if (mid >= hi) mid = hi - 1n;
    } else {
      mid = (lo + hi) / 2n;
    }
    const t = await tsOf(mid);
    if (t <= ts) {
      lo = mid;
      tLo = t;
    } else {
      hi = mid;
      tHi = t;
    }
  }
  return lo;
}

export type BuildHistoryOptions = { days?: number; previous?: History | null; log?: (s: string) => void };

/** Build (or extend) the daily history from event logs. */
export async function buildHistory(client: PublicClient, reg: Registry, opts: BuildHistoryOptions = {}): Promise<History> {
  const log = opts.log ?? (() => {});
  const days = opts.days ?? 45;
  const head = await client.getBlock();
  const headTs = Number(head.timestamp);
  const today = Math.floor(headTs / 86_400) * 86_400;
  const keep = new Map((opts.previous?.days ?? []).filter((d) => d.ts < today).map((d) => [d.date, d]));
  const dayEnds: number[] = [];
  for (let i = days; i >= 1; i--) dayEnds.push(today - (i - 1) * 86_400 - 1);
  const missing = dayEnds.filter((t) => !keep.has(new Date(t * 1000).toISOString().slice(0, 10)));

  // day-end blocks for the days still missing
  const firstNeeded = missing[0] ?? today - 1;
  let lo = 1n;
  const approx = head.number - BigInt(Math.ceil((headTs - firstNeeded + 86_400) / 0.05));
  if (approx > 1n) {
    const b = await client.getBlock({ blockNumber: approx });
    if (Number(b.timestamp) <= firstNeeded) lo = approx;
  }
  const ends = new Map<number, bigint>();
  let cursor = lo;
  for (const t of missing) {
    const blk = await blockAt(client, t, cursor, head.number);
    ends.set(t, blk);
    cursor = blk;
    log(`day ${new Date(t * 1000).toISOString().slice(0, 10)} ends at block ${blk}`);
  }
  const fromBlock = missing.length ? (await blockAt(client, missing[0]! - 86_400, lo, ends.get(missing[0]!)!)) : head.number;

  const vaultList = CURATED_VAULTS.vaults
    .map((v) => {
      const m = reg.markets.find((x) => x.kind === "erc4626-vault" && x.address?.toLowerCase() === v.address.toLowerCase());
      return m ? { address: getAddress(v.address), name: v.name ?? m.name ?? "Vault", asset: getAddress(m.tokens[0]!), shareDec: m.decimals ?? 18 } : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
  const sources = priceSources(reg);

  // vault share prices from Deposit / Withdraw events
  const vaultEvents = new Map<string, Array<{ block: bigint; pps: number }>>();
  for (const v of vaultList) {
    const assetDec = decOf(v.asset);
    const evs: Array<{ block: bigint; pps: number }> = [];
    if (missing.length) {
      for (const [topic, assetsWord] of [
        [T_DEPOSIT, 0],
        [T_WITHDRAW, 0],
      ] as const) {
        const logs = await scanLogs(client, { address: v.address, topic0: topic, fromBlock, toBlock: head.number });
        for (const l of logs) {
          const data = l.data.slice(2);
          const assets = BigInt(`0x${data.slice(assetsWord * 64, assetsWord * 64 + 64)}`);
          const shares = BigInt(`0x${data.slice(64, 128)}`);
          if (shares === 0n || assets < 10n ** BigInt(assetDec)) continue; // skip dust: rounding would distort the price
          evs.push({ block: l.blockNumber!, pps: (Number(assets) / 10 ** assetDec) / (Number(shares) / 10 ** v.shareDec) });
        }
      }
    }
    evs.sort((a, b) => (a.block < b.block ? -1 : 1));
    vaultEvents.set(v.address.toLowerCase(), evs);
    log(`vault ${v.name}: ${evs.length} events`);
  }

  // token prices: the last swap before each day end, found in a short window that widens only when the pool was quiet
  // (busy pools have more swaps a day than one log query may return)
  const lastSwap = async (src: PriceSource, m: Registry["markets"][number], end: bigint): Promise<{ block: bigint; price: number } | undefined> => {
    const [t0, t1] = [m.tokens[0]!, m.tokens[1]!];
    for (const span of [5_000n, 50_000n, 500_000n, 2_000_000n]) {
      const from = end > span ? end - span : 0n;
      let logs: Array<{ data: Hex; blockNumber: Hex }>;
      try {
        logs = (await client.request({
          method: "eth_getLogs",
          params: [
            src.kind === "uniswap-v3-pool"
              ? { address: m.address!, topics: [T_V3_SWAP], fromBlock: toHex(from), toBlock: toHex(end) }
              : { address: ADDR.UNI_V4_POOL_MANAGER, topics: [T_V4_SWAP, src.pool as Hex], fromBlock: toHex(from), toBlock: toHex(end) },
          ],
        })) as unknown as Array<{ data: Hex; blockNumber: Hex }>;
      } catch {
        return undefined; // too many logs even in the smallest window: should not happen, skip the day
      }
      const l = logs[logs.length - 1];
      if (!l) continue;
      const sqrt = BigInt(`0x${l.data.slice(2).slice(128, 192)}`);
      const p = usdgPrice(sqrt, t0, t1, decOf(t0), decOf(t1));
      if (p > 0 && Number.isFinite(p)) return { block: BigInt(l.blockNumber), price: p };
    }
    return undefined;
  };
  const priceEvents = new Map<string, Array<{ block: bigint; price: number }>>();
  for (const s of sources) {
    const m = reg.markets.find((x) => x.id === s.pool)!;
    const evs: Array<{ block: bigint; price: number }> = [];
    for (const t of missing) {
      const e = await lastSwap(s, m, ends.get(t)!);
      if (e) evs.push(e);
    }
    const now = await lastSwap(s, m, head.number);
    if (now) evs.push(now);
    evs.sort((a, b) => (a.block < b.block ? -1 : 1));
    priceEvents.set(s.token.toLowerCase(), evs);
    log(`price ${CORE_TOKENS.find((t) => t.address === s.token)?.symbol}: ${evs.length} points`);
  }

  const lastBefore = <T extends { block: bigint }>(arr: T[], blk: bigint): T | undefined => {
    let found: T | undefined;
    for (const e of arr) {
      if (e.block <= blk) found = e;
      else break;
    }
    return found;
  };

  const out: HistoryDay[] = [];
  const carry: { vaults: Record<string, number>; prices: Record<string, number> } = { vaults: {}, prices: {} };
  const prevSorted = [...keep.values()].sort((a, b) => a.ts - b.ts);
  if (prevSorted.length) {
    Object.assign(carry.vaults, prevSorted[prevSorted.length - 1]!.vaults);
    Object.assign(carry.prices, prevSorted[prevSorted.length - 1]!.prices);
  }
  for (const t of dayEnds) {
    const date = new Date(t * 1000).toISOString().slice(0, 10);
    const kept = keep.get(date);
    if (kept) {
      out.push(kept);
      Object.assign(carry.vaults, kept.vaults);
      Object.assign(carry.prices, kept.prices);
      continue;
    }
    const blk = ends.get(t)!;
    const vaults: Record<string, number> = {};
    for (const v of vaultList) {
      const k = v.address.toLowerCase();
      const e = lastBefore(vaultEvents.get(k) ?? [], blk);
      const val = e?.pps ?? carry.vaults[k];
      if (val !== undefined) vaults[k] = val;
    }
    const prices: Record<string, number> = { [ADDR.USDG.toLowerCase()]: 1 };
    for (const s of sources) {
      const k = s.token.toLowerCase();
      const e = lastBefore(priceEvents.get(k) ?? [], blk);
      const val = e?.price ?? carry.prices[k];
      if (val !== undefined) prices[k] = val;
    }
    Object.assign(carry.vaults, vaults);
    Object.assign(carry.prices, prices);
    out.push({ date, ts: t, block: Number(blk), vaults, prices });
  }

  // today, read live
  const live = await client.multicall({
    allowFailure: true,
    contracts: vaultList.map((v) => ({ address: v.address, abi: erc4626Abi, functionName: "convertToAssets", args: [10n ** BigInt(v.shareDec)] }) as const),
  });
  const todayVaults: Record<string, number> = {};
  vaultList.forEach((v, i) => {
    const r = live[i]!;
    if (r.status === "success") todayVaults[v.address.toLowerCase()] = Number(r.result as bigint) / 10 ** decOf(v.asset);
  });
  const todayPrices: Record<string, number> = { [ADDR.USDG.toLowerCase()]: 1 };
  for (const s of sources) {
    const m = reg.markets.find((x) => x.id === s.pool)!;
    const evs = priceEvents.get(s.token.toLowerCase()) ?? [];
    const last = evs[evs.length - 1]?.price;
    const fromState = m.state.sqrtPriceX96 ? usdgPrice(BigInt(m.state.sqrtPriceX96), m.tokens[0]!, m.tokens[1]!, decOf(m.tokens[0]!), decOf(m.tokens[1]!)) : undefined;
    const p = last ?? fromState ?? carry.prices[s.token.toLowerCase()];
    if (p !== undefined) todayPrices[s.token.toLowerCase()] = p;
  }
  out.push({ date: new Date(today * 1000).toISOString().slice(0, 10), ts: headTs, block: Number(head.number), vaults: todayVaults, prices: todayPrices });

  return {
    chainId: CHAIN_ID,
    builtAt: new Date(headTs * 1000).toISOString(),
    days: out,
    priceSources: sources,
    vaults: vaultList.map(({ address, name, asset }) => ({ address, name, asset })),
    method:
      "Past points come from event logs: vault share price = assets / shares of the vault's last Deposit or Withdraw of the UTC day (deposits under 1 unit skipped); token price = last swap of the day in the token's deepest Uniswap pool against USDG. A day without an event repeats the previous day. The last point is read live.",
  };
}
