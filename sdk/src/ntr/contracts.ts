import { decodeEventLog, encodeFunctionData, erc20Abi, getAddress, isAddress, keccak256, parseAbi, toHex, type Address, type Hex, type PublicClient } from "viem";
import { scanLogs } from "../discovery/logs";
import { PLATFORM_TOKEN } from "../tokens";
import type { TxRequest } from "../types";

/**
 * NetronaLock (coin activation and author bonds), NetronaWorkflowPay (tips and paid workflows) and NetronaFeeBurner
 * (router fees into burned NTR). A contract that is missing from the deployment file keeps its feature hidden.
 */
export type NtrContracts = {
  /** the NTR token these contracts use */
  ntr?: Address;
  ntrLock?: Address;
  ntrLockBlock?: number;
  workflowPay?: Address;
  workflowPayBlock?: number;
  feeBurner?: Address;
  feeBurnerBlock?: number;
};

export function parseNtrContracts(raw: unknown): NtrContracts {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const a = (k: string) => (typeof r[k] === "string" && isAddress(r[k] as string) && !/^0x0{40}$/i.test(r[k] as string) ? getAddress(r[k] as string) : undefined);
  const n = (k: string) => (r[k] !== undefined && Number.isFinite(Number(r[k])) ? Number(r[k]) : undefined);
  return {
    ntr: a("ntr") ?? PLATFORM_TOKEN ?? undefined,
    ntrLock: a("ntrLock"),
    ntrLockBlock: n("ntrLockBlock"),
    workflowPay: a("workflowPay"),
    workflowPayBlock: n("workflowPayBlock"),
    feeBurner: a("feeBurner"),
    feeBurnerBlock: n("feeBurnerBlock"),
  };
}

export const ntrLockAbi = parseAbi([
  "function lock(address subject, uint256 amount)",
  "function requestUnlock(address subject, uint256 amount)",
  "function cancelUnlock(address subject)",
  "function withdraw(address subject)",
  "function positions(address subject, address account) view returns (uint256 active, uint256 leaving, uint64 readyAt)",
  "function activeOf(address subject) view returns (uint256)",
  "function NOTICE() view returns (uint256)",
  "event Locked(address indexed subject, address indexed account, uint256 amount, uint256 activeOfSubject)",
]);

export const workflowPayAbi = parseAbi([
  "function setPrice(uint256 id, uint256 price)",
  "function buy(uint256 id, uint256 maxPrice)",
  "function tip(uint256 id, uint256 amount)",
  "function priceOf(uint256 id) view returns (uint256)",
  "function hasBought(uint256 id, address buyer) view returns (bool)",
  "function salesOf(uint256 id) view returns (uint256)",
  "function tipsOf(uint256 id) view returns (uint256)",
]);

export const feeBurnerAbi = parseAbi([
  "struct Step { address adapter; address tokenIn; address tokenOut; uint256 minOut; bytes data; }",
  "function buyAndBurn(address tokenIn, uint256 amountIn, Step[] steps, uint256 minNtr) returns (uint256 burned)",
  "function burnHeld() returns (uint256 burned)",
  "function totalBurned() view returns (uint256)",
  "function operator() view returns (address)",
  "event BoughtAndBurned(address indexed tokenIn, uint256 amountIn, uint256 burned)",
  "event HeldBurned(uint256 burned)",
]);

export type LabelledTx = TxRequest & { label: string };

const need = (a: Address | undefined, what: string): Address => {
  if (!a) throw new Error(`${what} is not deployed on this network.`);
  return a;
};
const approve = (c: NtrContracts, spender: Address, amount: bigint): LabelledTx => ({
  label: "Approve exactly this much NTR",
  to: need(c.ntr, "NTR"),
  data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender, amount] }),
  value: 0n,
});
const lockCall = (c: NtrContracts, label: string, data: Hex): LabelledTx => ({ label, to: need(c.ntrLock, "NetronaLock"), data, value: 0n });
const payCall = (c: NtrContracts, label: string, data: Hex): LabelledTx => ({ label, to: need(c.workflowPay, "NetronaWorkflowPay"), data, value: 0n });

export function lockTxs(c: NtrContracts, subject: Address, amount: bigint): LabelledTx[] {
  return [approve(c, need(c.ntrLock, "NetronaLock"), amount), lockCall(c, "Lock the NTR", encodeFunctionData({ abi: ntrLockAbi, functionName: "lock", args: [subject, amount] }))];
}
export const requestUnlockTx = (c: NtrContracts, subject: Address, amount: bigint) => lockCall(c, "Start the 7 day notice", encodeFunctionData({ abi: ntrLockAbi, functionName: "requestUnlock", args: [subject, amount] }));
export const cancelUnlockTx = (c: NtrContracts, subject: Address) => lockCall(c, "Keep the NTR locked", encodeFunctionData({ abi: ntrLockAbi, functionName: "cancelUnlock", args: [subject] }));
export const withdrawLockTx = (c: NtrContracts, subject: Address) => lockCall(c, "Withdraw the NTR", encodeFunctionData({ abi: ntrLockAbi, functionName: "withdraw", args: [subject] }));

export function tipTxs(c: NtrContracts, id: number, amount: bigint): LabelledTx[] {
  return [approve(c, need(c.workflowPay, "NetronaWorkflowPay"), amount), payCall(c, `Tip the author of workflow #${id}`, encodeFunctionData({ abi: workflowPayAbi, functionName: "tip", args: [BigInt(id), amount] }))];
}
/** Buy a paid workflow at exactly `price`: a price raised in the meantime makes the purchase revert. */
export function buyWorkflowTxs(c: NtrContracts, id: number, price: bigint): LabelledTx[] {
  return [approve(c, need(c.workflowPay, "NetronaWorkflowPay"), price), payCall(c, `Buy workflow #${id}`, encodeFunctionData({ abi: workflowPayAbi, functionName: "buy", args: [BigInt(id), price] }))];
}
export const setPriceTx = (c: NtrContracts, id: number, price: bigint) =>
  payCall(c, price === 0n ? `Take workflow #${id} off sale` : `Set the price of workflow #${id}`, encodeFunctionData({ abi: workflowPayAbi, functionName: "setPrice", args: [BigInt(id), price] }));

/** NTR balances of many wallets; an address whose read failed maps to null. Keys are lower case. */
export async function readNtrBalances(client: PublicClient, ntr: Address, wallets: readonly string[]): Promise<Map<string, bigint | null>> {
  const list = [...new Set(wallets.map((w) => w.toLowerCase()))];
  if (!list.length) return new Map();
  const r = await client.multicall({ allowFailure: true, contracts: list.map((w) => ({ address: ntr, abi: erc20Abi, functionName: "balanceOf", args: [getAddress(w)] }) as const) });
  return new Map(list.map((w, i) => [w, r[i]!.status === "success" ? (r[i]!.result as bigint) : null]));
}

export type LockState = { active: bigint; leaving: bigint; readyAt: number };

/** Locks of (subject, account) pairs. Throws when the chain cannot be read: a lock is never shown from a guess. */
export async function readLocks(client: PublicClient, c: NtrContracts, pairs: ReadonlyArray<{ subject: Address; account: Address }>): Promise<LockState[]> {
  if (!pairs.length) return [];
  const address = need(c.ntrLock, "NetronaLock");
  const r = await client.multicall({ allowFailure: false, contracts: pairs.map((p) => ({ address, abi: ntrLockAbi, functionName: "positions", args: [p.subject, p.account] }) as const) });
  return r.map(([active, leaving, readyAt]) => ({ active, leaving, readyAt: Number(readyAt) }));
}

const TOPIC_LOCKED = keccak256(toHex("Locked(address,address,uint256,uint256)"));

/** Subjects that hold at least `min` active NTR right now (every subject that was ever locked for is checked). */
export async function readLockedSubjects(client: PublicClient, c: NtrContracts, min: bigint): Promise<Array<{ subject: Address; active: bigint }>> {
  if (!c.ntrLock) return [];
  const address = c.ntrLock;
  const latest = await client.getBlockNumber();
  const logs = await scanLogs(client, { address, topic0: TOPIC_LOCKED, fromBlock: BigInt(c.ntrLockBlock ?? 0), toBlock: latest });
  const subjects = [...new Set(logs.map((l) => getAddress(decodeEventLog({ abi: ntrLockAbi, eventName: "Locked", topics: l.topics as [Hex, ...Hex[]], data: l.data }).args.subject)))];
  if (!subjects.length) return [];
  const active = await client.multicall({ allowFailure: false, contracts: subjects.map((s) => ({ address, abi: ntrLockAbi, functionName: "activeOf", args: [s] }) as const) });
  return subjects.map((subject, i) => ({ subject, active: active[i]! })).filter((x) => x.active >= min);
}

export type OwnLock = LockState & { subject: Address };

/** Everything one account has locked, on any coin or vault: open locks and notices that can still be withdrawn. */
export async function readLocksOf(client: PublicClient, c: NtrContracts, account: Address): Promise<OwnLock[]> {
  if (!c.ntrLock) return [];
  const topic = `0x${account.slice(2).toLowerCase().padStart(64, "0")}` as Hex;
  const logs = await scanLogs(client, { address: c.ntrLock, topic0: TOPIC_LOCKED, topics: [null, topic], fromBlock: BigInt(c.ntrLockBlock ?? 0), toBlock: await client.getBlockNumber() });
  const subjects = [...new Set(logs.map((l) => getAddress(`0x${l.topics[1]!.slice(26)}`)))];
  const states = await readLocks(client, c, subjects.map((subject) => ({ subject, account })));
  return subjects.map((subject, i) => ({ subject, ...states[i]! })).filter((x) => x.active > 0n || x.leaving > 0n);
}

export type PayState = { price: bigint; sales: number; tips: bigint };

/** Price, sales and tips of workflows, in the order of `ids`. */
export async function readPay(client: PublicClient, c: NtrContracts, ids: readonly number[]): Promise<PayState[]> {
  if (!ids.length) return [];
  const address = need(c.workflowPay, "NetronaWorkflowPay");
  const fns = ["priceOf", "salesOf", "tipsOf"] as const;
  const r = await client.multicall({ allowFailure: false, contracts: ids.flatMap((id) => fns.map((functionName) => ({ address, abi: workflowPayAbi, functionName, args: [BigInt(id)] }) as const)) });
  return ids.map((_, i) => ({ price: r[i * 3] as bigint, sales: Number(r[i * 3 + 1]), tips: r[i * 3 + 2] as bigint }));
}
