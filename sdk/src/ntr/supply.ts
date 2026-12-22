import { erc20Abi, zeroAddress, type Address, type Hex, type PublicClient } from "viem";
import { netronaRouterAbi, ponsHookAbi } from "../abis";
import { ADDR } from "../chain";
import type { Deployment } from "../deployments";
import { ponsPoolKey } from "./coin";
import type { NtrContracts } from "./contracts";

/** NTR minted by its launch transaction. The token has no mint function, so supply only ever goes down from here. */
export const NTR_LAUNCH_SUPPLY = 1_000_000_000n * 10n ** 18n;
export const NTR_LAUNCH_TX: Hex = "0x332eb77344d9086b74e5bbe2f942fe575e5e4acc1fc6b8ff6062d5342b753e4c";

export type NtrSupply = {
  launch: bigint;
  total: bigint;
  /** launch supply minus today's total supply */
  burned: bigint;
  /** NTR inside Uniswap V4's PoolManager */
  inPools: bigint;
  /** NTR inside NetronaLock (coins, author bonds and notices) */
  locked: bigint;
  /** everything else: held in wallets and other contracts */
  held: bigint;
  /** the fee the launch pool's hook takes from every trade, in basis points; null when the pool has no such record */
  trade: { hookFeeBps: number; creatorFeeBps: number; launcherShareBps: number } | null;
  /** the router's own fee, and whether it is paid into NetronaFeeBurner */
  router: { feeBps: number; toBurner: boolean } | null;
  block: number;
};

/** NTR supply and fees, all from one block. Throws when any part cannot be read, so no figure is ever a guess. */
export async function readNtrSupply(client: PublicClient, ntr: Address, c: NtrContracts, dep: Deployment | null): Promise<NtrSupply> {
  const blockNumber = await client.getBlockNumber();
  const pool = ponsPoolKey(ntr, zeroAddress, ADDR.PONS_HOOK);
  const balance = (a: Address) => client.readContract({ address: ntr, abi: erc20Abi, functionName: "balanceOf", args: [a], blockNumber });
  const [total, inPools, locked, launch, feeBps, feeRecipient] = await Promise.all([
    client.readContract({ address: ntr, abi: erc20Abi, functionName: "totalSupply", blockNumber }),
    balance(ADDR.UNI_V4_POOL_MANAGER),
    c.ntrLock ? balance(c.ntrLock) : 0n,
    client.readContract({ address: ADDR.PONS_HOOK, abi: ponsHookAbi, functionName: "launches", args: [pool.id], blockNumber }),
    dep ? client.readContract({ address: dep.router, abi: netronaRouterAbi, functionName: "feeBps", blockNumber }) : null,
    dep ? client.readContract({ address: dep.router, abi: netronaRouterAbi, functionName: "feeRecipient", blockNumber }) : null,
  ]);
  return {
    launch: NTR_LAUNCH_SUPPLY,
    total,
    burned: NTR_LAUNCH_SUPPLY - total,
    inPools,
    locked,
    held: total - inPools - locked,
    trade: launch[0] ? { hookFeeBps: launch[9], creatorFeeBps: launch[6], launcherShareBps: launch[7] } : null,
    router: feeBps === null ? null : { feeBps: Number(feeBps), toBurner: !!c.feeBurner && String(feeRecipient).toLowerCase() === c.feeBurner.toLowerCase() },
    block: Number(blockNumber),
  };
}
