import type { Address, Hex, PublicClient } from "viem";
import type { ActionKind, Edge, Market, ProtocolCategory, Quote, Registry, TxRequest } from "../types";

/**
 * Universal adapter specification (owner brief §4). An adapter translates one protocol architecture into Netrona's
 * standard shape. The core (graph, planner, router, composer, MCP) only talks to this interface, so adding a protocol
 * means adding one adapter file and registering it, not touching the core.
 */
export interface AdapterSpec {
  /** stable id, matches the on-chain adapter's protocolId() */
  id: string;
  version: string;
  protocolId: string;
  name: string;
  category: ProtocolCategory;
  chainId: number;
  /** contracts the adapter calls, by role */
  contracts: Record<string, Address>;
  actions: ActionKind[];
  /** markets this adapter can act on */
  supportsMarket(m: Market): boolean;
  /** executable edges for one market */
  edges(m: Market, reg: Registry): Edge[];
  /** read-only quote for an edge; ctx carries the user and step options when the action depends on them */
  quote(client: PublicClient, edge: Edge, market: Market, amountIn: bigint, ctx?: QuoteContext): Promise<Quote>;
  /** actions that only run stepwise, straight from the user's wallet (never through NetronaRouter) */
  stepwiseOnly?: ActionKind[];
  /** actions whose direct transaction can take native ETH as msg.value (no separate wrap first) */
  nativeActions?: ActionKind[];
  /** data for the on-chain adapter inside NetronaRouter (atomic mode); `leg` carries the quote when the plan has one */
  encodeRouterData(edge: Edge, market: Market, leg?: RouterLeg): Hex;
  /** direct transaction against the protocol (stepwise mode, no Netrona contract involved) */
  buildDirect(edge: Edge, market: Market, p: DirectParams): DirectTx;
  /** approval the direct transaction needs, if any */
  constraints: AdapterConstraints;
  /** human description of the edge, used in plans and simulations */
  describe(edge: Edge, market: Market): string;
}

export type QuoteContext = {
  user?: Address;
  /** borrow: target loan-to-value as a share of the market's liquidation LTV, in basis points */
  ltvBps?: number;
  /** addLiquidity: price range, the whole curve or +/- pct around the current price */
  range?: "full" | number;
  /** slippage the step must respect, in basis points (addLiquidity sets its own minimums) */
  slippageBps?: number;
};

/** The quoted step an adapter encodes router data for (atomic mode). */
export type RouterLeg = {
  amountIn: bigint;
  expectedOut: bigint;
  slippageBps: number;
  /** Quote.extra of this step */
  extra?: Record<string, string>;
};

export type DirectParams = {
  amountIn: bigint;
  minOut: bigint;
  user: Address;
  deadline: bigint;
  /** input is native ETH (wrapped by the protocol call) */
  nativeIn: boolean;
  /** Quote.extra from the quote this transaction is built from */
  extra?: Record<string, string>;
};

export type DirectTx = TxRequest & {
  /** label of this transaction when it differs from the step description */
  label?: string;
  /** token the user must approve to `spender` first (exact amount) */
  approval?: { token: Address; spender: Address; amount: bigint };
  /** Permit2 allowance the transaction spends (after `approval` gives Permit2 the exact amount); expires after 30 minutes */
  permit2?: { token: Address; spender: Address; amount: bigint };
  /** further transactions of the same step, sent in order after this one */
  followUps?: Array<TxRequest & { label: string }>;
};

export type AdapterConstraints = {
  /** approvals are always exact amounts */
  approvals: "exact";
  /** simulation required before execution */
  simulation: "required";
  /** maximum hops a single edge spans */
  maxHops: number;
  /** notes about protocol rules respected unchanged (gates, caps, pauses) */
  notes: string[];
  /** error mapping: revert selector or text fragment to plain words */
  errors: Record<string, string>;
};
