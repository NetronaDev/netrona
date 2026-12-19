import { decodeEventLog, encodeFunctionData, erc20Abi, getAddress, keccak256, toHex, type Address, type Hex, type PublicClient } from "viem";
import { scanLogs } from "../discovery/logs";
import type { TxRequest } from "../types";
import { yieldRotatorAbi, type FeatureContracts } from "./contracts";
import type { History } from "./history";

/**
 * Yield Rotator (NetronaYieldRotator): moves a vault position to the curated vault of the same asset that pays more.
 * The contract decides from its own on-chain share-price readings; this module shows the same comparison from the
 * daily history so a person can see why a move would or would not happen.
 */

export type VaultYield = { vault: Address; name: string; yieldBps: number | null; days: number; from?: string; to?: string };

/** Yearly yield of a vault over the last `days` of history, in basis points; null when there is not enough data. */
export function historyYieldBps(h: History, vault: string, days = 7): { bps: number | null; from?: string; to?: string } {
  const key = vault.toLowerCase();
  const pts = h.days.filter((d) => d.vaults[key] !== undefined);
  if (pts.length < 2) return { bps: null };
  const end = pts[pts.length - 1]!;
  const startIdx = Math.max(0, pts.length - 1 - days);
  const start = pts[startIdx]!;
  const span = (end.ts - start.ts) / 86_400;
  if (span < 1) return { bps: null };
  const p0 = Number(start.vaults[key]);
  const p1 = Number(end.vaults[key]);
  if (!(p0 > 0) || !(p1 > 0)) return { bps: null };
  return { bps: Math.round(((p1 / p0 - 1) * 365 * 10_000) / span), from: start.date, to: end.date };
}

/** Curated vaults of one asset ranked by recent yield, best first. */
export function rankVaults(h: History, vaults: Array<{ address: string; name: string }>, days = 7): VaultYield[] {
  return vaults
    .map((v) => {
      const y = historyYieldBps(h, v.address, days);
      return { vault: getAddress(v.address), name: v.name, yieldBps: y.bps, days, from: y.from, to: y.to };
    })
    .sort((a, b) => (b.yieldBps ?? -1e9) - (a.yieldBps ?? -1e9));
}

export type RotationAdvice = { move: boolean; to?: Address; gapBps: number | null; reason: string };

/** Would a rule move out of `current` now? Same test as the contract: best minus current at least the minimum gap. */
export function adviseRotation(ranked: VaultYield[], current: string, minGapBps: number): RotationAdvice {
  const cur = ranked.find((r) => r.vault.toLowerCase() === current.toLowerCase());
  const best = ranked.find((r) => r.vault.toLowerCase() !== current.toLowerCase() && r.yieldBps !== null);
  if (!cur || cur.yieldBps === null) return { move: false, gapBps: null, reason: "No recent yield reading for the vault you hold." };
  if (!best || best.yieldBps === null) return { move: false, gapBps: null, reason: "No other curated vault of this asset has a reading." };
  const gap = best.yieldBps - cur.yieldBps;
  if (gap < minGapBps) return { move: false, to: best.vault, gapBps: gap, reason: `The best other vault pays ${(gap / 100).toFixed(2)} points more, under your ${(minGapBps / 100).toFixed(2)} point minimum.` };
  return { move: true, to: best.vault, gapBps: gap, reason: `${best.name} pays ${(gap / 100).toFixed(2)} points more a year.` };
}

export type RotatorInput = {
  current: Address;
  /** share amount the rotator may move (exact approval) */
  shares: bigint;
  minGapBps: number;
  maxLossBps: number;
  cooldownSeconds: number;
  expiry: number;
  maxGasPriceWei: bigint;
};

export function checkRotatorInput(r: RotatorInput, now = Math.floor(Date.now() / 1000)): string[] {
  const e: string[] = [];
  if (r.shares <= 0n) e.push("You hold no shares of this vault.");
  if (!Number.isInteger(r.minGapBps) || r.minGapBps < 1 || r.minGapBps > 5_000) e.push("Set a minimum gap between 0.01 and 50 points.");
  if (!Number.isInteger(r.maxLossBps) || r.maxLossBps < 0 || r.maxLossBps > 100) e.push("The most a move may lose is 1%.");
  if (!Number.isInteger(r.cooldownSeconds) || r.cooldownSeconds < 3_600) e.push("Wait at least one hour between moves.");
  if (!Number.isInteger(r.expiry) || r.expiry <= now) e.push("Pick an end date in the future.");
  if (r.maxGasPriceWei <= 0n) e.push("Set a gas price ceiling above zero.");
  return e;
}

/** Exact share approval, then createRule. */
export function rotatorTxs(fc: FeatureContracts, r: RotatorInput): TxRequest[] {
  if (!fc.yieldRotator) throw new Error("Yield Rotator is not deployed on this network.");
  return [
    { to: r.current, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [fc.yieldRotator, r.shares] }), value: 0n },
    {
      to: fc.yieldRotator,
      data: encodeFunctionData({ abi: yieldRotatorAbi, functionName: "createRule", args: [r.current, r.minGapBps, r.maxLossBps, r.cooldownSeconds, BigInt(r.expiry), r.maxGasPriceWei] }),
      value: 0n,
    },
  ];
}

export function cancelRotatorTx(fc: FeatureContracts, id: number): TxRequest {
  if (!fc.yieldRotator) throw new Error("Yield Rotator is not deployed on this network.");
  return { to: fc.yieldRotator, data: encodeFunctionData({ abi: yieldRotatorAbi, functionName: "cancelRule", args: [BigInt(id)] }), value: 0n };
}

export type RotatorRule = {
  id: number;
  asset: Address;
  current: Address;
  minGapBps: number;
  maxLossBps: number;
  cooldown: number;
  expiry: number;
  lastRun: number;
  active: boolean;
  maxGasPrice: bigint;
  moves: Array<{ from: Address; to: Address; assets: bigint; gapBps: number; tx: Hex; block: number }>;
};

const TOPIC_CREATED = keccak256(toHex("RuleCreated(uint256,address,address,address,uint16,uint16,uint32,uint64,uint256)"));
const TOPIC_ROTATED = keccak256(toHex("Rotated(uint256,address,address,address,uint256,uint256,uint256,int256)"));

export async function readRotatorRules(client: PublicClient, fc: FeatureContracts, owner: Address): Promise<RotatorRule[]> {
  if (!fc.yieldRotator) return [];
  const latest = await client.getBlockNumber();
  const from = BigInt(fc.yieldRotatorBlock ?? 0);
  const ownerTopic = `0x${owner.slice(2).toLowerCase().padStart(64, "0")}` as Hex;
  const created = await scanLogs(client, { address: fc.yieldRotator, topic0: TOPIC_CREATED, topics: [null, ownerTopic], fromBlock: from, toBlock: latest });
  if (!created.length) return [];
  const ids = created.map((l) => BigInt(l.topics[1]!));
  const moves = await scanLogs(client, { address: fc.yieldRotator, topic0: TOPIC_ROTATED, topics: [ids.map((i) => toHex(i, { size: 32 }))], fromBlock: from, toBlock: latest });
  const reads = await client.multicall({ allowFailure: true, contracts: ids.map((id) => ({ address: fc.yieldRotator!, abi: yieldRotatorAbi, functionName: "rules", args: [id] }) as const) });
  return ids
    .map((id, i) => {
      const r = reads[i]!;
      if (r.status !== "success") return null;
      const [, minGap, maxLoss, cooldown, expiry, asset, lastRun, active, current, maxGas] = r.result as readonly [Address, number, number, number, bigint, Address, bigint, boolean, Address, bigint];
      return {
        id: Number(id),
        asset: getAddress(asset),
        current: getAddress(current),
        minGapBps: minGap,
        maxLossBps: maxLoss,
        cooldown,
        expiry: Number(expiry),
        lastRun: Number(lastRun),
        active,
        maxGasPrice: maxGas,
        moves: moves
          .filter((l) => BigInt(l.topics[1]!) === id)
          .map((l) => {
            const ev = decodeEventLog({ abi: yieldRotatorAbi, eventName: "Rotated", topics: l.topics as [Hex, ...Hex[]], data: l.data });
            return { from: getAddress(ev.args.from), to: getAddress(ev.args.to), assets: ev.args.assets, gapBps: Number(ev.args.gapBps), tx: l.transactionHash!, block: Number(l.blockNumber) };
          }),
      } satisfies RotatorRule;
    })
    .filter((x): x is RotatorRule => x !== null)
    .sort((a, b) => b.id - a.id);
}
