import { decodeEventLog, parseAbi, type Address, type Hex, type Log, type PublicClient } from "viem";
import { noLiquidity } from "./graph";
import type { Market, Registry } from "./types";

/**
 * Recent on-chain activity in the markets Netrona indexes: swaps in Uniswap V3 and V4 pools, deposits and withdrawals
 * in ERC-4626 vaults, and supply, borrow, repay and withdraw in Morpho Blue markets. Read straight from event logs;
 * nothing is estimated or filled in.
 */
export type ActivityKind = "swap" | "deposit" | "withdraw" | "supply" | "borrow" | "repay" | "supplyCollateral" | "withdrawCollateral";
export type ActivityEvent = {
  protocolId: string;
  marketId: string;
  kind: ActivityKind;
  /** token that went into the protocol */
  tokenIn: Address;
  amountIn: string;
  /** token that came out (swaps, withdrawals, borrows) */
  tokenOut?: Address;
  amountOut?: string;
  block: string;
  tx: Hex;
  logIndex: number;
};
export type Activity = { head: string; from: string; events: ActivityEvent[]; counts: Record<string, number> };

export const activityAbi = parseAbi([
  "event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)",
  "event Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares)",
  "event Withdraw(address indexed sender, address indexed receiver, address indexed owner, uint256 assets, uint256 shares)",
]);
export const v4SwapAbi = parseAbi(["event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)"]);
export const morphoEventsAbi = parseAbi([
  "event Supply(bytes32 indexed id, address indexed caller, address indexed onBehalf, uint256 assets, uint256 shares)",
  "event Withdraw(bytes32 indexed id, address caller, address indexed onBehalf, address indexed receiver, uint256 assets, uint256 shares)",
  "event Borrow(bytes32 indexed id, address caller, address indexed onBehalf, address indexed receiver, uint256 assets, uint256 shares)",
  "event Repay(bytes32 indexed id, address indexed caller, address indexed onBehalf, uint256 assets, uint256 shares)",
  "event SupplyCollateral(bytes32 indexed id, address indexed caller, address indexed onBehalf, uint256 assets)",
  "event WithdrawCollateral(bytes32 indexed id, address caller, address indexed onBehalf, address indexed receiver, uint256 assets)",
]);

const abs = (v: bigint) => (v < 0n ? -v : v);
const base = (m: Market, l: Log) => ({ protocolId: m.protocolId, marketId: m.id, block: String(l.blockNumber), tx: l.transactionHash as Hex, logIndex: Number(l.logIndex) });

/** Uniswap V3 Swap: amounts are the pool's balance change, so the positive one went in. */
export function decodeV3Swap(m: Market, l: Log): ActivityEvent | null {
  const { args } = decodeEventLog({ abi: activityAbi, eventName: "Swap", data: l.data, topics: l.topics as [Hex, ...Hex[]] });
  const [t0, t1] = m.tokens as [Address, Address];
  const zeroIn = args.amount0 > 0n;
  if (args.amount0 === 0n || args.amount1 === 0n) return null;
  return { ...base(m, l), kind: "swap", tokenIn: zeroIn ? t0 : t1, amountIn: String(abs(zeroIn ? args.amount0 : args.amount1)), tokenOut: zeroIn ? t1 : t0, amountOut: String(abs(zeroIn ? args.amount1 : args.amount0)) };
}

/** Uniswap V4 Swap: amounts are the swapper's balance change, so the negative one went in. */
export function decodeV4Swap(m: Market, l: Log): ActivityEvent | null {
  const { args } = decodeEventLog({ abi: v4SwapAbi, eventName: "Swap", data: l.data, topics: l.topics as [Hex, ...Hex[]] });
  const [t0, t1] = m.tokens as [Address, Address];
  if (args.amount0 === 0n || args.amount1 === 0n) return null;
  const zeroIn = args.amount0 < 0n;
  return { ...base(m, l), kind: "swap", tokenIn: zeroIn ? t0 : t1, amountIn: String(abs(zeroIn ? args.amount0 : args.amount1)), tokenOut: zeroIn ? t1 : t0, amountOut: String(abs(zeroIn ? args.amount1 : args.amount0)) };
}

export function decodeVault(m: Market, l: Log): ActivityEvent | null {
  const ev = decodeEventLog({ abi: activityAbi, data: l.data, topics: l.topics as [Hex, ...Hex[]] });
  const asset = m.tokens[0] as Address;
  if (ev.eventName === "Deposit") return { ...base(m, l), kind: "deposit", tokenIn: asset, amountIn: String(ev.args.assets) };
  if (ev.eventName === "Withdraw") return { ...base(m, l), kind: "withdraw", tokenIn: (m.shareToken ?? m.address) as Address, amountIn: String(ev.args.shares), tokenOut: asset, amountOut: String(ev.args.assets) };
  return null;
}

export function decodeMorpho(m: Market, l: Log): ActivityEvent | null {
  const ev = decodeEventLog({ abi: morphoEventsAbi, data: l.data, topics: l.topics as [Hex, ...Hex[]] });
  const loan = m.tokens[0] as Address;
  const coll = (m.params.collateralToken as Address | undefined) ?? loan;
  const a = String(ev.args.assets);
  switch (ev.eventName) {
    case "Supply":
      return { ...base(m, l), kind: "supply", tokenIn: loan, amountIn: a };
    case "Repay":
      return { ...base(m, l), kind: "repay", tokenIn: loan, amountIn: a };
    case "SupplyCollateral":
      return { ...base(m, l), kind: "supplyCollateral", tokenIn: coll, amountIn: a };
    case "Withdraw":
      return { ...base(m, l), kind: "withdraw", tokenIn: loan, amountIn: a, tokenOut: loan, amountOut: a };
    case "Borrow":
      return { ...base(m, l), kind: "borrow", tokenIn: coll, amountIn: "0", tokenOut: loan, amountOut: a };
    case "WithdrawCollateral":
      return { ...base(m, l), kind: "withdrawCollateral", tokenIn: coll, amountIn: "0", tokenOut: coll, amountOut: a };
  }
  return null;
}

/**
 * Events in the last `blocks` blocks (default 600, about a minute on Robinhood Chain) for funded indexed markets.
 * Newest first, at most `max` events; `counts` holds every event in the window per protocol.
 */
export async function readActivity(client: PublicClient, reg: Registry, opts: { blocks?: number; max?: number } = {}): Promise<Activity> {
  const head = await client.getBlockNumber();
  const from = head - BigInt(opts.blocks ?? 600);
  const live = reg.markets.filter((m) => !noLiquidity(m));
  const byAddr = new Map(reg.markets.filter((m) => m.address).map((m) => [m.address!.toLowerCase(), m]));
  // V4 and Morpho logs come from one singleton contract and are matched locally, so every listed market counts.
  const byId = new Map(reg.markets.map((m) => [m.id.toLowerCase(), m]));
  const v3 = live.filter((m) => m.kind === "uniswap-v3-pool" && m.address).map((m) => m.address as Address);
  const vaults = live.filter((m) => m.kind === "erc4626-vault" && m.address).map((m) => m.address as Address);
  const contract = (pid: string, role?: string) => reg.protocols.find((p) => p.id === pid)?.contracts.find((c) => !role || c.role === role)?.address as Address | undefined;
  const pm = contract("uniswap-v4", "PoolManager");
  const morpho = contract("morpho-blue", "Morpho");
  const range = { fromBlock: from + 1n, toBlock: head };

  const [s3, s4, mo, vd] = await Promise.all([
    v3.length ? client.getLogs({ address: v3, event: activityAbi[0], ...range }) : [],
    pm && reg.markets.some((m) => m.kind === "uniswap-v4-pool") ? client.getLogs({ address: pm, event: v4SwapAbi[0], ...range }) : [],
    morpho ? client.getLogs({ address: morpho, ...range }) : [],
    vaults.length ? client.getLogs({ address: vaults, events: [activityAbi[1], activityAbi[2]], ...range }) : [],
  ]);

  const out: ActivityEvent[] = [];
  const push = (fn: (m: Market, l: Log) => ActivityEvent | null, m: Market | undefined, l: Log) => {
    if (!m) return;
    try {
      const e = fn(m, l);
      if (e) out.push(e);
    } catch {
      /* a log this decoder does not know: skip it */
    }
  };
  for (const l of s3 as Log[]) push(decodeV3Swap, byAddr.get(l.address.toLowerCase()), l);
  for (const l of s4 as Log[]) push(decodeV4Swap, l.topics[1] ? byId.get(l.topics[1].toLowerCase()) : undefined, l);
  for (const l of mo as Log[]) push(decodeMorpho, l.topics[1] ? byId.get(l.topics[1].toLowerCase()) : undefined, l);
  for (const l of vd as Log[]) push(decodeVault, byAddr.get(l.address.toLowerCase()), l);

  out.sort((a, b) => (BigInt(b.block) === BigInt(a.block) ? b.logIndex - a.logIndex : BigInt(b.block) > BigInt(a.block) ? 1 : -1));
  const counts: Record<string, number> = {};
  for (const e of out) counts[e.protocolId] = (counts[e.protocolId] ?? 0) + 1;
  return { head: String(head), from: String(from + 1n), events: out.slice(0, opts.max ?? 60), counts };
}
