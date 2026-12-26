import type { Address, Hex } from "viem";

export type ProtocolCategory =
  | "amm"
  | "dlmm"
  | "lending"
  | "compute"
  | "vault"
  | "wrapper"
  | "rwa"
  | "launchpad"
  | "orderbook"
  | "staking"
  | "governance"
  | "unknown";

/** supported: adapter can execute · read-only: indexed and readable, no execution · discovered: seen, not interpreted */
export type IntegrationStatus = "supported" | "read-only" | "discovered";

export type ActionKind = "swap" | "deposit" | "withdraw" | "supply" | "borrow" | "repay" | "addLiquidity" | "wrap" | "unwrap";

export type ContractRef = {
  address: Address;
  role: string;
  /** interfaces detected by probes, e.g. "erc20", "erc4626", "eip1967-proxy" */
  interfaces?: string[];
};

export type Protocol = {
  id: string;
  name: string;
  category: ProtocolCategory;
  integration: IntegrationStatus;
  adapterIds: string[];
  actions: ActionKind[];
  contracts: ContractRef[];
  /** Facts indexed from chain by Netrona */
  indexed: { markets: number; firstBlock?: number; notes?: string[] };
  /** Descriptive metadata. `source` says who wrote it; it is not an endorsement. */
  metadata: { description: string; website?: string; docs?: string; source: "netrona-curated" | "developer-submitted" };
};

export type MarketKind = "uniswap-v3-pool" | "uniswap-v4-pool" | "erc4626-vault" | "morpho-market" | "orbio-exchange" | "delta-vault" | "priors-pool" | "texel-credits" | "blend-basket";

export type Market = {
  /** pool/vault address, or the Morpho market id (bytes32) */
  id: string;
  protocolId: string;
  kind: MarketKind;
  address?: Address;
  tokens: Address[];
  /** for vaults: the share token (the vault itself) */
  shareToken?: Address;
  name?: string;
  symbol?: string;
  decimals?: number;
  /** adapter-specific parameters needed to build a step */
  params: Record<string, string | number | boolean>;
  /** latest liquidity facts read on chain (raw integers as strings) */
  state: Record<string, string>;
  createdBlock?: number;
};

export type DiscoveredContract = {
  address: Address;
  block: number;
  tx?: Hex;
  interfaces: string[];
  classification: string;
  /** an adapter can act on it */
  supported: boolean;
  implementation?: Address;
  name?: string;
  symbol?: string;
  /** set when the contract behaves like a known design (see docs/FAMILY-DETECTION.md) */
  family?: FamilyVerdict;
};

/** Designs Netrona can recognise in contracts it did not integrate by hand. */
export type FamilyId = "uniswap-v2" | "uniswap-v3" | "erc4626";

/** One read-only check behind a family label. */
export type FamilyCheck = { id: string; label: string; pass: boolean };

/**
 * exact: same runtime code as the reference Netrona already integrates (immutables masked).
 * compatible: every behaviour check passed, code differs.
 * none: at least one check failed, so no label is shown.
 */
export type FamilyConfidence = "exact" | "compatible" | "none";

export type FamilyVerdict = { family: FamilyId; confidence: FamilyConfidence; checks: FamilyCheck[] };

/** A pool between two listed tokens found on a detected factory. Read only until Phase B. */
export type DetectedPool = { address: Address; tokens: [Address, Address]; fee?: number; state: Record<string, string> };

/** A factory that emitted a known pool-creation event, with the checks run on it and one of its pools. */
export type DetectedFactory = FamilyVerdict & {
  address: Address;
  /** the factory Netrona already integrates (the reference for "exact") */
  integrated: boolean;
  /** pool or pair whose behaviour was checked */
  samplePool?: Address;
  /** keccak of the sample pool's runtime code, immutables masked; equal hashes mean the same code */
  poolCodeHash?: Hex;
  /** allPairsLength() for V2; pool-creation events seen since firstSeenBlock for V3 */
  pools: number;
  poolsCounted: "total" | "seen";
  firstSeenBlock: number;
  lastSeenBlock: number;
  /** sanitised name() of the sample pool, untrusted text */
  poolName?: string;
  listedPools: DetectedPool[];
};

export type Registry = {
  chainId: number;
  generatedAt: string;
  block: number;
  protocols: Protocol[];
  markets: Market[];
  discovered: DiscoveredContract[];
  /** factories of known designs found on chain (Phase A of docs/FAMILY-DETECTION.md) */
  families?: DetectedFactory[];
  /** last block the factory scan covered */
  familiesThrough?: number;
  /** last block the new-contract scan covered; the next run starts after it so no block is skipped */
  discoveredThrough?: number;
  stats: Record<string, number>;
};

export type Quote = {
  amountOut: bigint;
  /** protocol fee charged by the underlying protocol, in tokenIn units when known */
  protocolFee?: { amount: bigint; token: Address; label: string };
  gasEstimate?: bigint;
  note?: string;
  /** adapter facts the direct transaction needs (e.g. repay by shares), passed back to buildDirect */
  extra?: Record<string, string>;
};

/** One executable token-to-token (or token-to-position) edge on one market through one adapter. */
export type Edge = {
  id: string;
  adapterId: string;
  protocolId: string;
  action: ActionKind;
  marketId: string;
  tokenIn: Address;
  /** zeroAddress for terminal edges (position credited in the protocol, e.g. Morpho supply) */
  tokenOut: Address;
  label: string;
  status: "executable" | "theoretical";
  reason?: string;
};

export type TxRequest = { to: Address; data: Hex; value: bigint };
