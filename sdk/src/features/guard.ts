import { decodeEventLog, encodeFunctionData, erc20Abi, getAddress, keccak256, toHex, zeroAddress, type Address, type Hex, type PublicClient } from "viem";
import { scanLogs } from "../discovery/logs";
import type { Registry, TxRequest } from "../types";
import { positionGuardAbi, type FeatureContracts } from "./contracts";

/**
 * Position Guard (NetronaPositionGuard): keeps a Morpho Blue borrow away from liquidation. The math here mirrors the
 * contract exactly, so the page can show what a run would do before anything is signed.
 */

export const GUARD_ACTIONS = ["add-collateral", "repay"] as const;
export type GuardAction = (typeof GUARD_ACTIONS)[number];

const ORACLE_SCALE = 10n ** 36n;
const VIRTUAL_SHARES = 10n ** 6n;
const VIRTUAL_ASSETS = 1n;

const ceilDiv = (a: bigint, b: bigint) => (a === 0n ? 0n : (a - 1n) / b + 1n);

export type BorrowState = {
  borrowShares: bigint;
  collateral: bigint;
  totalBorrowAssets: bigint;
  totalBorrowShares: bigint;
  /** Morpho oracle price, scaled by 1e36 */
  price: bigint;
};

/** Debt in loan units, rounded up like Morpho. */
export function debtOf(s: BorrowState): bigint {
  return ceilDiv(s.borrowShares * (s.totalBorrowAssets + VIRTUAL_ASSETS), s.totalBorrowShares + VIRTUAL_SHARES);
}

/** Collateral value in loan units, rounded down. */
export function collateralValue(s: BorrowState): bigint {
  return (s.collateral * s.price) / ORACLE_SCALE;
}

/** LTV in basis points, rounded up (contract: ltvBps). null = no debt. */
export function ltvBpsOf(s: BorrowState): bigint | null {
  const debt = debtOf(s);
  if (debt === 0n) return null;
  const v = collateralValue(s);
  if (v === 0n) return 2n ** 256n - 1n;
  return ceilDiv(debt * 10_000n, v);
}

export type GuardLimits = { action: GuardAction; triggerLtvBps: number; targetLtvBps: number; maxPerRun: bigint; budgetLeft: bigint };

/** What one run moves: the smallest amount that brings LTV to the target, capped. 0 when the guard would not run. */
export function guardAmount(s: BorrowState, g: GuardLimits): bigint {
  const ltv = ltvBpsOf(s);
  if (ltv === null || s.collateral === 0n || ltv < BigInt(g.triggerLtvBps)) return 0n;
  const debt = debtOf(s);
  const value = collateralValue(s);
  let need: bigint;
  if (g.action === "repay") {
    const targetDebt = (value * BigInt(g.targetLtvBps)) / 10_000n;
    need = debt > targetDebt ? debt - targetDebt : 0n;
  } else {
    const targetValue = ceilDiv(debt * 10_000n, BigInt(g.targetLtvBps));
    const add = targetValue > value ? targetValue - value : 0n;
    need = ceilDiv(add * ORACLE_SCALE, s.price);
  }
  if (need > g.maxPerRun) need = g.maxPerRun;
  if (need > g.budgetLeft) need = g.budgetLeft;
  return need;
}

/** LTV the market liquidates at, in basis points. */
export const lltvBps = (lltv: bigint | string) => Number(BigInt(lltv) / 10n ** 14n);

export type GuardInput = {
  marketId: Hex;
  action: GuardAction;
  triggerLtvBps: number;
  targetLtvBps: number;
  cooldownSeconds: number;
  expiry: number;
  maxPerRun: bigint;
  budget: bigint;
  feed?: Address;
  maxFeedAgeSeconds?: number;
};

export type GuardCheck = { ok: boolean; errors: string[] };

/** Same checks as createGuard, with words a person can act on. */
export function checkGuardInput(g: GuardInput, lltv: bigint | string, now = Math.floor(Date.now() / 1000)): GuardCheck {
  const errors: string[] = [];
  const liq = lltvBps(lltv);
  if (!/^0x[0-9a-fA-F]{64}$/.test(g.marketId)) errors.push("Pick a Morpho market.");
  if (!Number.isInteger(g.triggerLtvBps) || g.triggerLtvBps <= 0 || g.triggerLtvBps >= liq) errors.push(`The trigger must be under the liquidation LTV (${liq / 100}%).`);
  if (!Number.isInteger(g.targetLtvBps) || g.targetLtvBps <= 0 || g.targetLtvBps + 100 > g.triggerLtvBps) errors.push("The target must be at least 1 point under the trigger.");
  if (!Number.isInteger(g.cooldownSeconds) || g.cooldownSeconds < 60) errors.push("Wait at least one minute between runs.");
  if (!Number.isInteger(g.expiry) || g.expiry <= now) errors.push("Pick an end date in the future.");
  if (g.maxPerRun <= 0n || g.budget <= 0n) errors.push("Set a limit per run and a total budget above zero.");
  if (g.maxPerRun > g.budget) errors.push("The limit per run cannot be above the total budget.");
  if (g.feed && g.feed !== zeroAddress && !(g.maxFeedAgeSeconds && g.maxFeedAgeSeconds > 0)) errors.push("Set how old the price feed may be.");
  return { ok: errors.length === 0, errors };
}

/** Exact approval of the budget, then createGuard. Two transactions; wallets that batch sign them once. */
export function guardTxs(fc: FeatureContracts, g: GuardInput, spendToken: Address): TxRequest[] {
  if (!fc.positionGuard) throw new Error("Position Guard is not deployed on this network.");
  return [
    { to: spendToken, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [fc.positionGuard, g.budget] }), value: 0n },
    {
      to: fc.positionGuard,
      data: encodeFunctionData({
        abi: positionGuardAbi,
        functionName: "createGuard",
        args: [
          {
            marketId: g.marketId,
            action: g.action === "repay" ? 1 : 0,
            triggerLtvBps: g.triggerLtvBps,
            targetLtvBps: g.targetLtvBps,
            cooldown: g.cooldownSeconds,
            expiry: BigInt(g.expiry),
            feed: g.feed ?? zeroAddress,
            maxFeedAge: g.maxFeedAgeSeconds ?? 0,
            maxPerRun: g.maxPerRun,
            budget: g.budget,
          },
        ],
      }),
      value: 0n,
    },
  ];
}

export function cancelGuardTx(fc: FeatureContracts, id: number): TxRequest {
  if (!fc.positionGuard) throw new Error("Position Guard is not deployed on this network.");
  return { to: fc.positionGuard, data: encodeFunctionData({ abi: positionGuardAbi, functionName: "cancelGuard", args: [BigInt(id)] }), value: 0n };
}

export type GuardRecord = {
  id: number;
  owner: Address;
  marketId: Hex;
  marketName: string;
  action: GuardAction;
  triggerLtvBps: number;
  targetLtvBps: number;
  cooldown: number;
  expiry: number;
  lastRun: number;
  active: boolean;
  maxPerRun: bigint;
  budget: bigint;
  spent: bigint;
  ltvNowBps: number | null;
  nextRunAmount: bigint;
  runs: Array<{ ltvBeforeBps: number; ltvAfterBps: number; amount: bigint; tx: Hex; block: number }>;
};

const TOPIC_CREATED = keccak256(toHex("GuardCreated(uint256,address,bytes32,(bytes32,uint8,uint16,uint16,uint32,uint64,address,uint32,uint256,uint256))"));
const TOPIC_RUN = keccak256(toHex("GuardRun(uint256,address,uint256,uint256,uint256)"));

/** Guards of one owner, with their live LTV and run history, read from the contract and its events. */
export async function readGuards(client: PublicClient, fc: FeatureContracts, reg: Registry, owner: Address): Promise<GuardRecord[]> {
  if (!fc.positionGuard) return [];
  const latest = await client.getBlockNumber();
  const from = BigInt(fc.positionGuardBlock ?? 0);
  const ownerTopic = `0x${owner.slice(2).toLowerCase().padStart(64, "0")}` as Hex;
  const created = await scanLogs(client, { address: fc.positionGuard, topic0: TOPIC_CREATED, topics: [null, ownerTopic], fromBlock: from, toBlock: latest });
  if (!created.length) return [];
  const ids = created.map((l) => BigInt(l.topics[1]!));
  const runs = await scanLogs(client, { address: fc.positionGuard, topic0: TOPIC_RUN, topics: [ids.map((i) => toHex(i, { size: 32 }))], fromBlock: from, toBlock: latest });
  const reads = await client.multicall({
    allowFailure: true,
    contracts: ids.flatMap((id) => [
      { address: fc.positionGuard!, abi: positionGuardAbi, functionName: "guards", args: [id] } as const,
      { address: fc.positionGuard!, abi: positionGuardAbi, functionName: "preview", args: [id] } as const,
    ]),
  });
  return ids
    .map((id, i) => {
      const g = reads[i * 2]!;
      if (g.status !== "success") return null;
      const [o, action, trig, target, cooldown, expiry, lastRun, active, , , marketId, maxPerRun, budget, spent] = g.result as readonly [Address, number, number, number, number, bigint, bigint, boolean, Address, number, Hex, bigint, bigint, bigint];
      const pv = reads[i * 2 + 1]!;
      const [nextRunAmount, ltvNow] = pv.status === "success" ? (pv.result as readonly [bigint, bigint]) : [0n, 0n];
      const m = reg.markets.find((x) => x.id.toLowerCase() === marketId.toLowerCase());
      return {
        id: Number(id),
        owner: getAddress(o),
        marketId,
        marketName: m?.name ?? `${marketId.slice(0, 10)}…`,
        action: action === 1 ? "repay" : "add-collateral",
        triggerLtvBps: trig,
        targetLtvBps: target,
        cooldown,
        expiry: Number(expiry),
        lastRun: Number(lastRun),
        active,
        maxPerRun,
        budget,
        spent,
        ltvNowBps: pv.status === "success" ? Number(ltvNow) : null,
        nextRunAmount,
        runs: runs
          .filter((l) => BigInt(l.topics[1]!) === id)
          .map((l) => {
            const ev = decodeEventLog({ abi: positionGuardAbi, eventName: "GuardRun", topics: l.topics as [Hex, ...Hex[]], data: l.data });
            return { ltvBeforeBps: Number(ev.args.ltvBeforeBps), ltvAfterBps: Number(ev.args.ltvAfterBps), amount: ev.args.amount, tx: l.transactionHash!, block: Number(l.blockNumber) };
          }),
      } satisfies GuardRecord;
    })
    .filter((x): x is GuardRecord => x !== null)
    .sort((a, b) => b.id - a.id);
}
