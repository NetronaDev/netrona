import { encodeFunctionData, type Address, type PublicClient } from "viem";
import { priorsPoolAbi } from "../abis";
import type { Registry, TxRequest } from "../types";
import { PRIORS_EARLY_EXIT_BPS, PRIORS_MIN_HOLD, PRIORS_NAME } from "./priors";

/** What one address lends in the Priors credit pool. */
export type PriorsLend = {
  marketId: string;
  name: string;
  pool: Address;
  /** pool shares in the pool's own ledger; they cannot be transferred */
  shares: bigint;
  /** what those shares are worth now, before any exit fee */
  assets: bigint;
  /** USDG a withdraw of every share pays now (exit fee taken off inside the hold period) */
  payout: bigint;
  /** exit fee a full withdraw pays now, 0 after the hold period */
  exitFee: bigint;
  /** unix seconds when the 0.5% exit fee stops applying (0 when it no longer does) */
  feeFreeAt: number;
  /** USDG the pool holds right now; a withdraw above it reverts until loans are repaid */
  poolLiquidity: bigint;
};

/** The Priors position of `user`, read at `block`; null when the address lends nothing there. */
export async function readPriorsLend(client: PublicClient, reg: Pick<Registry, "markets">, user: Address, block?: bigint): Promise<PriorsLend | null> {
  const m = reg.markets.find((x) => x.kind === "priors-pool" && x.address);
  if (!m) return null;
  const pool = m.address!;
  const at = block !== undefined ? { blockNumber: block } : {};
  const [shares, last, liquidity] = await client.multicall({
    ...at,
    allowFailure: false,
    contracts: [
      { address: pool, abi: priorsPoolAbi, functionName: "shares", args: [user] },
      { address: pool, abi: priorsPoolAbi, functionName: "lastDepositAt", args: [user] },
      { address: pool, abi: priorsPoolAbi, functionName: "poolLiquidity" },
    ],
  });
  if (shares === 0n) return null;
  const assets = await client.readContract({ ...at, address: pool, abi: priorsPoolAbi, functionName: "convertToAssets", args: [shares] });
  const now = Math.floor(Date.now() / 1000);
  const feeFreeAt = Number(last) + PRIORS_MIN_HOLD;
  const exitFee = now < feeFreeAt ? (assets * BigInt(PRIORS_EARLY_EXIT_BPS)) / 10_000n : 0n;
  return { marketId: m.id, name: PRIORS_NAME, pool, shares, assets, payout: assets - exitFee, exitFee, feeFreeAt: now < feeFreeAt ? feeFreeAt : 0, poolLiquidity: liquidity };
}

/** Withdraw every share to the wallet. Only the owner can send it; the pool pays from the USDG it holds. */
export function priorsWithdrawTxs(p: PriorsLend, user: Address): Array<TxRequest & { label: string }> {
  return [
    {
      to: p.pool,
      data: encodeFunctionData({ abi: priorsPoolAbi, functionName: "withdraw", args: [p.shares, user] }),
      value: 0n,
      label: `Withdraw from the ${PRIORS_NAME}`,
    },
  ];
}
