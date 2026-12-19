import { decodeEventLog, encodeFunctionData, erc20Abi, getAddress, keccak256, toHex, type Address, type Hex, type PublicClient } from "viem";
import { scanLogs } from "../discovery/logs";
import { isCuratedVault } from "../curated";
import type { Registry, TxRequest } from "../types";
import type { Listing } from "../marketplace";
import { isAutomationStep, type WorkflowSpec } from "../workflow";
import { STRATEGY_MAX_FEE_BPS, strategyFactoryAbi, strategyVaultAbi, type FeatureContracts } from "./contracts";

/**
 * Strategy Vaults: a published marketplace workflow that splits one asset across curated ERC-4626 vaults can become a
 * vault anyone follows (NetronaStrategyFactory). The creator's fee is a share of gains only, capped at 20%, shown on
 * every listing, and can only go down.
 */

export type StrategyShape = { ok: true; asset: Address; targets: Address[]; weights: number[] } | { ok: false; reason: string };

/** Can this workflow be followed as a vault? Each branch must be exactly one deposit into a curated vault of the input asset. */
export function strategyShape(wf: WorkflowSpec, reg: Registry): StrategyShape {
  const asset = wf.input.token;
  const targets: Address[] = [];
  const weights: number[] = [];
  if (wf.branches.length > 4) return { ok: false, reason: "A strategy vault follows at most 4 vaults." };
  for (const b of wf.branches) {
    const steps = b.steps.filter((s) => !isAutomationStep(s));
    if (steps.length !== 1 || steps[0]!.action !== "deposit") return { ok: false, reason: "Each branch must be a single deposit into a curated vault." };
    const s = steps[0] as { vault: Address };
    const m = reg.markets.find((x) => x.kind === "erc4626-vault" && x.address?.toLowerCase() === s.vault.toLowerCase());
    if (!m || !isCuratedVault(s.vault)) return { ok: false, reason: "Every vault must be on Netrona's curated list." };
    if (m.tokens[0]!.toLowerCase() !== asset.toLowerCase()) return { ok: false, reason: "Every vault must take the workflow's input token." };
    if (targets.some((t) => t.toLowerCase() === s.vault.toLowerCase())) return { ok: false, reason: "Each vault may appear once." };
    targets.push(getAddress(s.vault));
    weights.push(b.shareBps);
  }
  if (weights.reduce((a, b) => a + b, 0) !== 10_000) return { ok: false, reason: "Branch shares must add up to 100%." };
  return { ok: true, asset: getAddress(asset), targets, weights };
}

/** Workflow listings that can become a strategy vault, with their shape. */
export function strategyCandidates(listings: Listing[], reg: Registry) {
  return listings.map((l) => ({ listing: l, shape: strategyShape(l.spec, reg) }));
}

/** Creator fee on a gain, in asset units (mirror of the vault's accrual, before share rounding). */
export function creatorFee(gain: bigint, feeBps: number): bigint {
  if (gain <= 0n) return 0n;
  return (gain * BigInt(Math.min(feeBps, STRATEGY_MAX_FEE_BPS))) / 10_000n;
}

export function createStrategyTx(fc: FeatureContracts, workflowId: number, shape: Extract<StrategyShape, { ok: true }>, feeBps: number, name: string, symbol: string): TxRequest {
  if (!fc.strategyFactory) throw new Error("Strategy Vaults are not deployed on this network.");
  if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps > STRATEGY_MAX_FEE_BPS) throw new Error(`The fee must be between 0% and ${STRATEGY_MAX_FEE_BPS / 100}% of gains.`);
  return {
    to: fc.strategyFactory,
    data: encodeFunctionData({ abi: strategyFactoryAbi, functionName: "create", args: [BigInt(workflowId), shape.asset, shape.targets, shape.weights, feeBps, name.slice(0, 40), symbol.slice(0, 12)] }),
    value: 0n,
  };
}

/** Follow a strategy: exact approval of the deposit, then deposit. */
export function followTxs(vault: Address, asset: Address, amount: bigint, receiver: Address): TxRequest[] {
  return [
    { to: asset, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [vault, amount] }), value: 0n },
    { to: vault, data: encodeFunctionData({ abi: strategyVaultAbi, functionName: "deposit", args: [amount, receiver] }), value: 0n },
  ];
}

export function leaveTx(vault: Address, shares: bigint, owner: Address): TxRequest {
  return { to: vault, data: encodeFunctionData({ abi: strategyVaultAbi, functionName: "redeem", args: [shares, owner, owner] }), value: 0n };
}

export type StrategyVaultInfo = {
  vault: Address;
  workflowId: number;
  creator: Address;
  asset: Address;
  targets: Address[];
  weights: number[];
  feeBps: number;
  maxFeeBps: number;
  totalAssets: bigint;
  totalSupply: bigint;
  /** assets per whole share */
  sharePrice: bigint;
  decimals: number;
  block: number;
  tx: Hex;
};

const TOPIC_CREATED = keccak256(toHex("StrategyCreated(address,uint256,address,address,address[],uint16[],uint16)"));

export async function readStrategies(client: PublicClient, fc: FeatureContracts): Promise<StrategyVaultInfo[]> {
  if (!fc.strategyFactory) return [];
  const latest = await client.getBlockNumber();
  const logs = await scanLogs(client, { address: fc.strategyFactory, topic0: TOPIC_CREATED, fromBlock: BigInt(fc.strategyFactoryBlock ?? 0), toBlock: latest });
  if (!logs.length) return [];
  const created = logs.map((l) => {
    const ev = decodeEventLog({ abi: strategyFactoryAbi, eventName: "StrategyCreated", topics: l.topics as [Hex, ...Hex[]], data: l.data });
    return { vault: getAddress(ev.args.vault), workflowId: Number(ev.args.workflowId), creator: getAddress(ev.args.creator), asset: getAddress(ev.args.asset), targets: ev.args.targets.map((t) => getAddress(t)), weights: ev.args.weights.map(Number), block: Number(l.blockNumber), tx: l.transactionHash! };
  });
  const fns = ["feeBps", "totalAssets", "totalSupply", "sharePrice", "decimals", "MAX_FEE_BPS"] as const;
  const r = await client.multicall({ allowFailure: true, contracts: created.flatMap((c) => fns.map((f) => ({ address: c.vault, abi: strategyVaultAbi, functionName: f }) as const)) });
  return created
    .map((c, i) => {
      const get = (k: number) => {
        const x = r[i * fns.length + k]!;
        return x.status === "success" ? x.result : undefined;
      };
      if (get(1) === undefined) return null;
      return {
        ...c,
        feeBps: Number(get(0) ?? 0),
        totalAssets: (get(1) as bigint) ?? 0n,
        totalSupply: (get(2) as bigint) ?? 0n,
        sharePrice: (get(3) as bigint) ?? 0n,
        decimals: Number(get(4) ?? 18),
        maxFeeBps: Number(get(5) ?? STRATEGY_MAX_FEE_BPS),
      } satisfies StrategyVaultInfo;
    })
    .filter((x): x is StrategyVaultInfo => x !== null)
    .sort((a, b) => b.block - a.block);
}
