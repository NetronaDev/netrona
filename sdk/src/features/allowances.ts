import { encodeFunctionData, getAddress, toEventSelector, type Address, type Hex, type PublicClient } from "viem";
import { erc20Abi } from "../abis";
import { addressTopic, ownerLogs, type OwnerLog } from "./ownerLogs";

export const APPROVAL_TOPIC = toEventSelector("Approval(address,address,uint256)");

export type Allowance = { token: Address; spender: Address; allowance: bigint; balance: bigint };

/** Every (token, spender) pair the owner has ever approved, from ERC-20 Approval logs (three topics). */
export function approvalPairs(logs: ReadonlyArray<Pick<OwnerLog, "address" | "topics">>): Array<{ token: Address; spender: Address }> {
  const seen = new Map<string, { token: Address; spender: Address }>();
  for (const l of logs) {
    if (l.topics.length !== 3) continue; // ERC-721 approvals carry a fourth topic
    const token = getAddress(l.address);
    const spender = getAddress(`0x${l.topics[2]!.slice(-40)}`);
    seen.set(`${token}:${spender}`, { token, spender });
  }
  return [...seen.values()];
}

type Pair = { token: Address; spender: Address };

/** Of these pairs, those with an allowance above zero now, with the owner's balance of each token. */
async function openOnes(client: PublicClient, pairs: Pair[], owner: Address): Promise<Allowance[]> {
  if (!pairs.length) return [];
  const unique = [...new Map(pairs.map((p) => [`${getAddress(p.token)}:${getAddress(p.spender)}`, { token: getAddress(p.token), spender: getAddress(p.spender) }])).values()];
  const r = (await client.multicall({
    allowFailure: false,
    contracts: unique.flatMap((p) => [
      { address: p.token, abi: erc20Abi, functionName: "allowance", args: [owner, p.spender] } as const,
      { address: p.token, abi: erc20Abi, functionName: "balanceOf", args: [owner] } as const,
    ]),
  })) as bigint[];
  return unique.map((p, i) => ({ ...p, allowance: r[2 * i]!, balance: r[2 * i + 1]! })).filter((x) => x.allowance > 0n);
}

/**
 * The quick half: `known` pairs asked directly, and which of the tokens the wallet holds. Other spenders are found by
 * searching the approval history of one token at a time (`searchAllowances`), which takes much longer.
 */
export async function readAllowances(client: PublicClient, tokens: Address[], known: Pair[], owner: Address): Promise<{ allowances: Allowance[]; held: Address[]; block: bigint }> {
  const block = await client.getBlockNumber();
  const balances = (await client.multicall({ allowFailure: false, contracts: tokens.map((t) => ({ address: t, abi: erc20Abi, functionName: "balanceOf", args: [owner] }) as const) })) as bigint[];
  return { block, held: tokens.filter((_, i) => balances[i]! > 0n), allowances: await openOnes(client, known, owner) };
}

/** Every spender the owner ever approved on one token that can still spend it. */
export async function searchAllowances(client: PublicClient, token: Address, owner: Address): Promise<Allowance[]> {
  const head = await client.getBlockNumber();
  return openOnes(client, approvalPairs(await ownerLogs(client, [token], [APPROVAL_TOPIC, addressTopic(owner)], head)), owner);
}

export const revokeTx = (token: Address, spender: Address): { to: Address; data: Hex; value: bigint } => ({
  to: token,
  data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender, 0n] }),
  value: 0n,
});
