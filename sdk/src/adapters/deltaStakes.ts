import { encodeFunctionData, type Address, type PublicClient } from "viem";
import { deltaFarmAbi, deltaVaultAbi, erc20Abi, uniV3PoolAbi } from "../abis";
import type { Market, Registry, TxRequest } from "../types";
import { deltaFullRangeAmounts, deltaVaultName } from "./delta";

/** What one address holds in one Delta vault: shares staked in its farm, shares in the wallet, and the farm reward owed. */
export type DeltaStake = {
  marketId: string;
  name: string;
  vault: Address;
  farm: Address;
  token0: Address;
  token1: Address;
  /** shares staked in the farm (only the owner can unstake them) */
  staked: bigint;
  /** unstaked shares in the wallet; they earn nothing */
  wallet: bigint;
  /** what all those shares pay out now, pro rata of the vault's full-range position */
  amount0: bigint;
  amount1: bigint;
  rewardToken: Address;
  /** reward claim() pays now, after the farm's claim fee */
  reward: bigint;
};

const ACC = 10n ** 18n;

/**
 * Delta positions of `user` in the given vault markets (all Delta vaults of the registry by default), read at `block`.
 * Reward owed follows the farm's own bookkeeping: balances * currentAccRewardPerShare / 1e18 - rewardDebt + rewards.
 */
export async function readDeltaStakes(
  client: PublicClient,
  reg: Pick<Registry, "markets">,
  user: Address,
  block?: bigint,
): Promise<{ stakes: DeltaStake[]; failedReads: number }> {
  const vaults = reg.markets.filter((m): m is Market & { address: Address } => m.kind === "delta-vault" && !!m.address && typeof m.params.farm === "string");
  if (!vaults.length) return { stakes: [], failedReads: 0 };
  const at = block !== undefined ? { blockNumber: block } : {};
  const r = await client.multicall({
    ...at,
    allowFailure: true,
    contracts: vaults.flatMap((v) => {
      const farm = v.params.farm as Address;
      return [
        { address: v.address, abi: erc20Abi, functionName: "balanceOf", args: [user] },
        { address: farm, abi: deltaFarmAbi, functionName: "balances", args: [user] },
        { address: farm, abi: deltaFarmAbi, functionName: "rewards", args: [user] },
        { address: farm, abi: deltaFarmAbi, functionName: "rewardDebt", args: [user] },
      ] as const;
    }),
  });
  let failedReads = r.filter((x) => x.status !== "success").length;
  const n = (i: number) => (r[i]?.status === "success" ? (r[i]!.result as bigint) : 0n);
  const held = vaults
    .map((v, k) => ({ v, wallet: n(k * 4), staked: n(k * 4 + 1), owed: n(k * 4 + 2), debt: n(k * 4 + 3) }))
    .filter((x) => x.wallet > 0n || x.staked > 0n || x.owed > 0n);
  if (!held.length) return { stakes: [], failedReads };
  const s = await client.multicall({
    ...at,
    allowFailure: true,
    contracts: held.flatMap(({ v }) => {
      const farm = v.params.farm as Address;
      return [
        { address: v.address, abi: deltaVaultAbi, functionName: "totalSupply" },
        { address: v.address, abi: deltaVaultAbi, functionName: "totalLiquidity" },
        { address: v.params.pool as Address, abi: uniV3PoolAbi, functionName: "slot0" },
        { address: farm, abi: deltaFarmAbi, functionName: "currentAccRewardPerShare" },
        { address: farm, abi: deltaFarmAbi, functionName: "claimFeeBps" },
        { address: farm, abi: deltaFarmAbi, functionName: "rewardToken" },
      ] as const;
    }),
  });
  failedReads += s.filter((x) => x.status !== "success").length;
  const g = (i: number) => (s[i]?.status === "success" ? s[i]!.result : undefined);
  const stakes: DeltaStake[] = [];
  held.forEach((x, k) => {
    const supply = g(k * 6) as bigint | undefined;
    const liq = g(k * 6 + 1) as bigint | undefined;
    const slot0 = g(k * 6 + 2) as readonly [bigint, ...unknown[]] | undefined;
    const acc = g(k * 6 + 3) as bigint | undefined;
    const fee = (g(k * 6 + 4) as bigint | undefined) ?? 0n;
    const rewardToken = g(k * 6 + 5) as Address | undefined;
    // a position whose value cannot be read is left out and counted, never shown as zero
    if (supply === undefined || liq === undefined || !slot0 || acc === undefined || !rewardToken) return;
    const shares = x.staked + x.wallet;
    const { amount0, amount1 } = supply > 0n ? deltaFullRangeAmounts((shares * liq) / supply, slot0[0]) : { amount0: 0n, amount1: 0n };
    const accrued = (x.staked * acc) / ACC + x.owed;
    const gross = accrued > x.debt ? accrued - x.debt : 0n;
    stakes.push({
      marketId: x.v.id,
      name: x.v.name ?? deltaVaultName(x.v),
      vault: x.v.address,
      farm: x.v.params.farm as Address,
      token0: x.v.tokens[0]!,
      token1: x.v.tokens[1]!,
      staked: x.staked,
      wallet: x.wallet,
      amount0,
      amount1,
      rewardToken,
      reward: gross - (gross * fee) / 10_000n,
    });
  });
  return { stakes, failedReads };
}

type LabeledTx = TxRequest & { label: string };

/**
 * Everything back to the wallet: exit() unstakes every share and pays the reward (claim() when only a reward is left),
 * then withdraw() burns all shares for both tokens, each at least `slippageBps` under what the shares pay now.
 */
export function deltaExitTxs(s: DeltaStake, user: Address, slippageBps = 50): LabeledTx[] {
  const txs: LabeledTx[] = [];
  if (s.staked > 0n) txs.push({ to: s.farm, data: encodeFunctionData({ abi: deltaFarmAbi, functionName: "exit" }), value: 0n, label: `Unstake your shares from the farm of ${s.name} and take the reward` });
  else if (s.reward > 0n) txs.push(...deltaClaimTxs(s));
  const shares = s.staked + s.wallet;
  if (shares > 0n) {
    const keep = BigInt(10_000 - slippageBps);
    txs.push({
      to: s.vault,
      data: encodeFunctionData({ abi: deltaVaultAbi, functionName: "withdraw", args: [shares, (s.amount0 * keep) / 10_000n, (s.amount1 * keep) / 10_000n, user] }),
      value: 0n,
      label: `Withdraw both tokens from ${s.name}`,
    });
  }
  return txs;
}

/** Take the farm reward and leave the shares staked. */
export function deltaClaimTxs(s: DeltaStake): LabeledTx[] {
  return [{ to: s.farm, data: encodeFunctionData({ abi: deltaFarmAbi, functionName: "claim" }), value: 0n, label: `Claim the reward of ${s.name}` }];
}
