import { parseAbiItem, type Address, type Hex, type PublicClient } from "viem";

/** The event NetronaRouter emits once per plan it runs. `user` is indexed, so one address's runs can be asked for directly. */
export const ROUTER_EXECUTED = parseAbiItem(
  "event Executed(address indexed user, address indexed tokenIn, uint256 amountIn, address tokenOut, uint256 amountOut, uint256 fee, uint256 steps)",
);

export type RouterRun = {
  tx: Hex;
  block: bigint;
  logIndex: number;
  tokenIn: Address;
  amountIn: bigint;
  tokenOut: Address;
  amountOut: bigint;
  fee: bigint;
  steps: number;
  /** Unix seconds; missing when the block could not be read */
  time?: number;
};

/**
 * Block windows to search, newest first, from `head` back to `from`. The chain RPC answers at most 10,000,000
 * blocks per log request, so a span a little under that keeps every request valid. `max` bounds the work.
 */
export function logWindows(from: bigint, head: bigint, span = 9_500_000n, max = 24): Array<{ fromBlock: bigint; toBlock: bigint }> {
  const out: Array<{ fromBlock: bigint; toBlock: bigint }> = [];
  if (span <= 0n || head < from) return out;
  let to = head;
  while (to >= from && out.length < max) {
    const lo = to - span + 1n > from ? to - span + 1n : from;
    out.push({ fromBlock: lo, toBlock: to });
    to = lo - 1n;
  }
  return out;
}

/**
 * Plans an address ran through the Netrona router, newest first, read from the chain's own logs.
 * Plans sent step by step to each protocol leave no router event and are not listed here.
 */
export async function readRouterRuns(
  client: PublicClient,
  router: Address,
  user: Address,
  fromBlock: bigint,
  opts: { limit?: number; head?: bigint } = {},
): Promise<{ runs: RouterRun[]; head: bigint }> {
  const limit = opts.limit ?? 25;
  const head = opts.head ?? (await client.getBlockNumber());
  const runs: RouterRun[] = [];
  for (const w of logWindows(fromBlock, head)) {
    const logs = await client.getLogs({ address: router, event: ROUTER_EXECUTED, args: { user }, fromBlock: w.fromBlock, toBlock: w.toBlock });
    for (const l of logs) {
      const a = l.args;
      if (!l.transactionHash || l.blockNumber === null || !a.tokenIn || !a.tokenOut) continue;
      runs.push({
        tx: l.transactionHash,
        block: l.blockNumber,
        logIndex: l.logIndex ?? 0,
        tokenIn: a.tokenIn,
        amountIn: a.amountIn ?? 0n,
        tokenOut: a.tokenOut,
        amountOut: a.amountOut ?? 0n,
        fee: a.fee ?? 0n,
        steps: Number(a.steps ?? 0n),
      });
    }
    if (runs.length >= limit) break;
  }
  runs.sort((x, y) => (x.block === y.block ? y.logIndex - x.logIndex : x.block > y.block ? -1 : 1));
  const shown = runs.slice(0, limit);
  // Block times for the rows shown; a block that cannot be read just leaves its time out.
  const blocks = [...new Set(shown.map((r) => r.block))];
  const times = new Map<bigint, number>();
  await Promise.all(
    blocks.map(async (b) => {
      try {
        times.set(b, Number((await client.getBlock({ blockNumber: b })).timestamp));
      } catch {
        /* time stays unknown */
      }
    }),
  );
  for (const r of shown) r.time = times.get(r.block);
  return { runs: shown, head };
}
