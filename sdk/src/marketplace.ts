import { decodeEventLog, encodeFunctionData, getAddress, keccak256, toHex, type Address, type Hex, type PublicClient } from "viem";
import { netronaRegistryAbi, netronaRouterAbi } from "./abis";
import { scanLogs } from "./discovery/logs";
import { validateWorkflow, type WorkflowSpec } from "./workflow";
import { parseSealedStub } from "./ntr/sealed";
import type { Deployment } from "./deployments";
import type { Registry, TxRequest } from "./types";

/**
 * Workflow marketplace and adapter registry, read from NetronaRegistry's events. Nothing is stored off chain: a
 * listing is the spec its author published, checked against the current protocol registry before it is shown.
 */

const TOPIC = {
  published: keccak256(toHex("WorkflowPublished(uint256,address,uint256,bytes32,string)")),
  withdrawn: keccak256(toHex("WorkflowWithdrawn(uint256,address)")),
  submitted: keccak256(toHex("AdapterSubmitted(address,address,string,string)")),
  tier: keccak256(toHex("AdapterTierSet(address,uint8)")),
} as const;

export type Listing = {
  id: number;
  author: Address;
  forkOf: number;
  block: number;
  tx: Hex;
  spec: WorkflowSpec;
  /** protocols the workflow's steps touch */
  protocols: string[];
  /** number of listed workflows that name this one as their origin */
  forks: number;
};

export type HiddenListing = { id: number; author: Address; block: number; reason: string };
/** A paid workflow: only the hash of its text is on chain (see ntr/sealed.ts). */
export type SealedListing = { id: number; author: Address; block: number; tx: Hex; hash: Hex; /** taken down by its author; people who bought it can still open it */ withdrawn: boolean };

export const ONCHAIN_TIERS = ["None", "Community", "Tested", "Maintained"] as const;
export type OnchainTier = (typeof ONCHAIN_TIERS)[number];

export type ListedAdapter = {
  address: Address;
  submitter: Address;
  protocolId: string;
  metadata: string;
  tier: OnchainTier;
  /** enabled on NetronaRouter's allow-list: only then can it execute */
  enabledOnRouter: boolean;
  block: number;
};

export function protocolsOf(spec: WorkflowSpec, reg: Registry): string[] {
  const out = new Set<string>();
  for (const b of spec.branches) {
    for (const s of b.steps) {
      if (s.action === "swap") out.add(s.via === "uniswap-v4" ? "Uniswap V4" : s.via === "uniswap-v3" ? "Uniswap V3" : "Uniswap");
      if (s.action === "deposit" || s.action === "withdraw") {
        const m = reg.markets.find((x) => x.address?.toLowerCase() === s.vault.toLowerCase());
        out.add(m ? reg.protocols.find((p) => p.id === m.protocolId)?.name ?? m.protocolId : "ERC-4626 vault");
      }
      if (s.action === "supply" || s.action === "borrow" || s.action === "repay") out.add("Morpho Blue");
    }
  }
  return [...out];
}

/** Every published workflow, newest first. Sealed (paid) ones and specs that no longer validate are returned separately. */
export async function readListings(client: PublicClient, dep: Deployment, reg: Registry): Promise<{ listings: Listing[]; hidden: HiddenListing[]; sealed: SealedListing[] }> {
  if (!dep.registry) return { listings: [], hidden: [], sealed: [] };
  const latest = await client.getBlockNumber();
  const from = BigInt(dep.registryBlock ?? dep.startBlock ?? 0);
  const [pub, wd] = await Promise.all([
    scanLogs(client, { address: dep.registry, topic0: TOPIC.published, fromBlock: from, toBlock: latest }),
    scanLogs(client, { address: dep.registry, topic0: TOPIC.withdrawn, fromBlock: from, toBlock: latest }),
  ]);
  const withdrawn = new Set(wd.map((l) => BigInt(l.topics[1]!).toString()));
  const listings: Listing[] = [];
  const hidden: HiddenListing[] = [];
  const sealed: SealedListing[] = [];
  for (const l of pub) {
    const ev = decodeEventLog({ abi: netronaRegistryAbi, eventName: "WorkflowPublished", topics: l.topics as [Hex, ...Hex[]], data: l.data });
    const id = Number(ev.args.id);
    const author = getAddress(ev.args.author);
    const block = Number(l.blockNumber);
    const gone = withdrawn.has(String(id));
    let parsed: unknown;
    try {
      parsed = JSON.parse(ev.args.spec);
    } catch {
      if (!gone) hidden.push({ id, author, block, reason: "Not valid JSON" });
      continue;
    }
    const stub = parseSealedStub(parsed);
    if (stub) {
      sealed.push({ id, author, block, tx: l.transactionHash!, hash: stub.hash, withdrawn: gone });
      continue;
    }
    if (gone) continue;
    const v = validateWorkflow(parsed, reg, { automation: true });
    if (!v.ok || !v.spec) {
      hidden.push({ id, author, block, reason: v.issues.find((i) => i.level === "error")?.message ?? "Does not validate" });
      continue;
    }
    listings.push({ id, author, forkOf: Number(ev.args.forkOf), block, tx: l.transactionHash!, spec: v.spec, protocols: protocolsOf(v.spec, reg), forks: 0 });
  }
  for (const x of listings) x.forks = listings.filter((y) => y.forkOf === x.id).length;
  listings.sort((a, b) => b.id - a.id);
  sealed.sort((a, b) => b.id - a.id);
  return { listings, hidden, sealed };
}

/** Publish a workflow. The amount is kept as the author's example; whoever opens it sets their own. */
export function publishWorkflowTx(dep: Deployment, spec: WorkflowSpec, forkOf = 0): TxRequest {
  if (!dep.registry) throw new Error("Netrona Registry is not deployed on this network.");
  const clean: WorkflowSpec = { ...spec, meta: { ...spec.meta, author: undefined } };
  return { to: dep.registry, data: encodeFunctionData({ abi: netronaRegistryAbi, functionName: "publishWorkflow", args: [JSON.stringify(clean), BigInt(forkOf)] }), value: 0n };
}

/** Publish the stub of a sealed workflow. */
export function publishSealedTx(dep: Deployment, stub: { spec: string; hash: Hex }): TxRequest {
  if (!dep.registry) throw new Error("Netrona Registry is not deployed on this network.");
  return { to: dep.registry, data: encodeFunctionData({ abi: netronaRegistryAbi, functionName: "publishWorkflow", args: [JSON.stringify({ spec: stub.spec, hash: stub.hash }), 0n] }), value: 0n };
}

export function withdrawWorkflowTx(dep: Deployment, id: number): TxRequest {
  if (!dep.registry) throw new Error("Netrona Registry is not deployed on this network.");
  return { to: dep.registry, data: encodeFunctionData({ abi: netronaRegistryAbi, functionName: "withdrawWorkflow", args: [BigInt(id)] }), value: 0n };
}

export function submitAdapterTx(dep: Deployment, adapter: Address, protocolId: string, metadata: string): TxRequest {
  if (!dep.registry) throw new Error("Netrona Registry is not deployed on this network.");
  return { to: dep.registry, data: encodeFunctionData({ abi: netronaRegistryAbi, functionName: "submitAdapter", args: [adapter, protocolId, metadata] }), value: 0n };
}

/** Every submitted adapter with its current tier and whether the router lets it execute. */
export async function readAdapters(client: PublicClient, dep: Deployment): Promise<ListedAdapter[]> {
  if (!dep.registry) return [];
  const latest = await client.getBlockNumber();
  const logs = await scanLogs(client, { address: dep.registry, topic0: TOPIC.submitted, fromBlock: BigInt(dep.registryBlock ?? dep.startBlock ?? 0), toBlock: latest });
  const subs = logs.map((l) => {
    const ev = decodeEventLog({ abi: netronaRegistryAbi, eventName: "AdapterSubmitted", topics: l.topics as [Hex, ...Hex[]], data: l.data });
    return { address: getAddress(ev.args.adapter), submitter: getAddress(ev.args.submitter), protocolId: ev.args.protocolId, metadata: ev.args.metadata, block: Number(l.blockNumber) };
  });
  if (!subs.length) return [];
  const r = await client.multicall({
    allowFailure: true,
    contracts: subs.flatMap((s) => [
      { address: dep.registry!, abi: netronaRegistryAbi, functionName: "adapters", args: [s.address] } as const,
      { address: dep.router, abi: netronaRouterAbi, functionName: "isAdapter", args: [s.address] } as const,
    ]),
  });
  return subs
    .map((s, i) => {
      const entry = r[i * 2]!;
      const tierNum = entry.status === "success" ? Number((entry.result as readonly unknown[])[2]) : 0;
      const enabled = r[i * 2 + 1]!;
      return { ...s, tier: ONCHAIN_TIERS[tierNum] ?? "None", enabledOnRouter: enabled.status === "success" && enabled.result === true };
    })
    .sort((a, b) => ONCHAIN_TIERS.indexOf(b.tier) - ONCHAIN_TIERS.indexOf(a.tier) || b.block - a.block);
}

