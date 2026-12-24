import { decodeAbiParameters, getAddress, toEventSelector, zeroAddress, type Address, type Hex, type PublicClient } from "viem";
import { ADDR } from "../chain";
import { erc20Abi, erc4626Abi, morphoAbi } from "../abis";
import { addressTopic, ownerLogs, type OwnerLog } from "./ownerLogs";

const TOPIC = {
  transfer: toEventSelector("Transfer(address,address,uint256)"),
  deposit: toEventSelector("Deposit(address,address,uint256,uint256)"),
  withdraw: toEventSelector("Withdraw(address,address,address,uint256,uint256)"),
  supply: toEventSelector("Supply(bytes32,address,address,uint256,uint256)"),
  morphoWithdraw: toEventSelector("Withdraw(bytes32,address,address,address,uint256,uint256)"),
};

/** Most held vaults whose history is read for one wallet; the rest are shown without a figure. */
export const EARNINGS_MAX_VAULTS = 4;
/** Most transactions whose receipts are read for one address; vaults past it are reported as not computed. */
export const EARNINGS_MAX_TXS = 150;

/** One movement of shares in or out of the wallet. */
export type ShareMove = { tx: Hex; direction: "in" | "out"; shares: bigint };
/** A vault Deposit or Withdraw event. */
export type VaultEvent = { tx: Hex; kind: "deposit" | "withdraw"; assets: bigint; shares: bigint };

/**
 * What went in and came out of a vault in assets, from the wallet's share movements and the vault's events in the same
 * transactions. Matching on the share amount covers deposits made directly and through a router. Null when any
 * movement has no matching event (shares sent or received as a plain transfer): the cost is then unknown.
 */
export function vaultFlows(moves: ShareMove[], events: VaultEvent[]): { deposited: bigint; withdrawn: bigint; netShares: bigint } | null {
  const left = [...events];
  let deposited = 0n;
  let withdrawn = 0n;
  let netShares = 0n;
  for (const m of moves) {
    const kind = m.direction === "in" ? "deposit" : "withdraw";
    const i = left.findIndex((e) => e.tx === m.tx && e.kind === kind && e.shares === m.shares);
    if (i < 0) return null;
    const [e] = left.splice(i, 1);
    if (m.direction === "in") {
      deposited += e!.assets;
      netShares += m.shares;
    } else {
      withdrawn += e!.assets;
      netShares -= m.shares;
    }
  }
  return { deposited, withdrawn, netShares };
}

export type Earning = {
  kind: "vault" | "lending";
  /** vault address or Morpho market id */
  id: string;
  asset: Address;
  deposited: bigint;
  withdrawn: bigint;
  /** what the position is worth now */
  value: bigint;
  /** value + withdrawn - deposited; null when the history does not explain the position */
  earned: bigint | null;
};

const earnedOf = (value: bigint, deposited: bigint, withdrawn: bigint) => value + withdrawn - deposited;
const word = (data: Hex, i: number) => BigInt(`0x${data.slice(2 + 64 * i, 66 + 64 * i)}`);

export async function readEarnings(
  client: PublicClient,
  owner: Address,
  vaults: ReadonlyArray<{ address: Address; asset: Address }>,
  markets: ReadonlyArray<{ id: Hex; loanToken: Address }>,
): Promise<{ earnings: Earning[]; block: bigint }> {
  const block = await client.getBlockNumber();
  const me = addressTopic(owner);
  // only positions held now: the history of everything else is not read
  const shares = (await client.multicall({ allowFailure: false, contracts: vaults.map((v) => ({ address: v.address, abi: erc20Abi, functionName: "balanceOf", args: [owner] }) as const) })) as bigint[];
  const holding = vaults.map((v, i) => ({ ...v, shares: shares[i]! })).filter((v) => v.shares > 0n);
  const read = holding.slice(0, EARNINGS_MAX_VAULTS);
  const byVault = new Map(read.map((v) => [v.address.toLowerCase(), v]));
  const positions = markets.length
    ? ((await client.multicall({ allowFailure: false, contracts: markets.map((m) => ({ address: ADDR.MORPHO_BLUE, abi: morphoAbi, functionName: "position", args: [m.id, owner] }) as const) })) as unknown as Array<readonly bigint[]>)
    : [];
  const lentNow = markets.map((m, i) => ({ ...m, shares: positions[i]![0]! })).filter((m) => m.shares > 0n);
  const addresses = read.map((v) => v.address);
  const morpho = lentNow.length ? [ADDR.MORPHO_BLUE] : [];
  const [outLogs, inLogs, supplies, pulls] = await Promise.all([
    ownerLogs(client, addresses, [TOPIC.transfer, me], block),
    ownerLogs(client, addresses, [TOPIC.transfer, null, me], block),
    ownerLogs(client, morpho, [TOPIC.supply, null, null, me], block),
    ownerLogs(client, morpho, [TOPIC.morphoWithdraw, null, me], block),
  ]);

  // ---- ERC-4626 vaults
  const self = (l: OwnerLog) => l.topics[1] === l.topics[2];
  const moves = new Map<string, ShareMove[]>();
  const add = (l: OwnerLog, direction: "in" | "out") => {
    const k = l.address.toLowerCase();
    if (!moves.has(k)) moves.set(k, []);
    const [shares] = decodeAbiParameters([{ type: "uint256" }], l.data);
    moves.get(k)!.push({ tx: l.transactionHash, direction, shares });
  };
  for (const l of inLogs) if (!self(l)) add(l, "in");
  for (const l of outLogs) if (!self(l)) add(l, "out");

  const txs = [...new Set([...moves.values()].flat().map((m) => m.tx))].slice(0, EARNINGS_MAX_TXS);
  const events = new Map<string, VaultEvent[]>();
  for (let i = 0; i < txs.length; i += 8) {
    const receipts = await Promise.all(txs.slice(i, i + 8).map((hash) => client.getTransactionReceipt({ hash })));
    for (const r of receipts) {
      for (const l of r.logs) {
        const k = l.address.toLowerCase();
        const kind = l.topics[0] === TOPIC.deposit ? "deposit" : l.topics[0] === TOPIC.withdraw ? "withdraw" : null;
        if (!kind || !byVault.has(k)) continue;
        if (!events.has(k)) events.set(k, []);
        events.get(k)!.push({ tx: r.transactionHash, kind, assets: word(l.data, 0), shares: word(l.data, 1) });
      }
    }
  }

  const values = read.length ? ((await client.multicall({ allowFailure: false, contracts: read.map((v) => ({ address: v.address, abi: erc4626Abi, functionName: "convertToAssets", args: [v.shares] }) as const) })) as bigint[]) : [];
  const earnings: Earning[] = read.map((v, i) => {
    const k = v.address.toLowerCase();
    const flows = vaultFlows(moves.get(k) ?? [], events.get(k) ?? []);
    const value = values[i]!;
    const explained = !!flows && flows.netShares === v.shares;
    return { kind: "vault", id: v.address, asset: v.asset, deposited: flows?.deposited ?? 0n, withdrawn: flows?.withdrawn ?? 0n, value, earned: explained ? earnedOf(value, flows.deposited, flows.withdrawn) : null };
  });
  for (const v of holding.slice(EARNINGS_MAX_VAULTS)) earnings.push({ kind: "vault", id: v.address, asset: v.asset, deposited: 0n, withdrawn: 0n, value: (await client.readContract({ address: v.address, abi: erc4626Abi, functionName: "convertToAssets", args: [v.shares] })) as bigint, earned: null });

  // ---- Morpho Blue lending
  const byMarket = new Map(markets.map((m) => [m.id.toLowerCase(), m]));
  const lent = new Map<string, { deposited: bigint; withdrawn: bigint; netShares: bigint }>();
  const bump = (l: OwnerLog, sign: 1n | -1n, at: number) => {
    const k = l.topics[1]!.toLowerCase();
    if (!byMarket.has(k)) return;
    const cur = lent.get(k) ?? { deposited: 0n, withdrawn: 0n, netShares: 0n };
    // Supply data is (assets, shares); Withdraw data is (caller, assets, shares)
    const assets = word(l.data, at);
    if (sign === 1n) cur.deposited += assets;
    else cur.withdrawn += assets;
    cur.netShares += sign * word(l.data, at + 1);
    lent.set(k, cur);
  };
  for (const l of supplies) bump(l, 1n, 0);
  for (const l of pulls) bump(l, -1n, 1);
  const ids = lentNow;
  if (ids.length) {
    const r = await client.multicall({
      allowFailure: false,
      contracts: ids.map((m) => ({ address: ADDR.MORPHO_BLUE, abi: morphoAbi, functionName: "market", args: [m.id] }) as const),
    });
    ids.forEach((m, i) => {
      const f = lent.get(m.id.toLowerCase()) ?? { deposited: 0n, withdrawn: 0n, netShares: 0n };
      const shares = m.shares;
      const market = r[i] as readonly bigint[];
      // Morpho Blue's own conversion, with its virtual shares
      const value = (shares * (market[0]! + 1n)) / (market[1]! + 1_000_000n);
      earnings.push({ kind: "lending", id: m.id, asset: m.loanToken, deposited: f.deposited, withdrawn: f.withdrawn, value, earned: shares === f.netShares && m.loanToken !== zeroAddress ? earnedOf(value, f.deposited, f.withdrawn) : null });
    });
  }
  return { earnings: earnings.map((e) => ({ ...e, asset: getAddress(e.asset) })), block };
}
