import { decodeErrorResult, formatEther, getAddress, parseAbi, zeroAddress, type Address, type Hex, type PublicClient } from "viem";
import type { ExecutionPlan, PlannedTx } from "./planner";
import { adapterById } from "./adapters";
import { ADDR } from "./chain";

/** Pseudo-address eth_simulateV1 uses for native ETH transfers when traceTransfers is on. */
const NATIVE_TRACE = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

export type SimCall = { label: string; kind: PlannedTx["kind"]; ok: boolean; gasUsed: bigint; error?: string };
export type BalanceChange = { token: Address; delta: bigint }; // token zeroAddress = ETH
export type Movement = { token: Address; from: Address; to: Address; amount: bigint };

export type Simulation = {
  ok: boolean;
  method: "eth_simulateV1" | "eth_call";
  block: bigint;
  calls: SimCall[];
  /** net change of the user's balances across all simulated transactions */
  userChanges: BalanceChange[];
  /** transfers out of the user's wallet to an address the plan does not name */
  unexpected: Movement[];
  movements: Movement[];
  gasUsed: bigint;
  gasPrice: bigint;
  gasCostWei: bigint;
  note: string;
};

const errorAbi = parseAbi([
  "error Error(string)",
  "error Expired()",
  "error BadSteps()",
  "error UnknownAdapter(address)",
  "error BrokenChain(uint256)",
  "error StepSlippage(uint256,uint256,uint256)",
  "error FinalSlippage(uint256,uint256)",
  "error BadValue()",
  "error TransferAmountMismatch()",
  "error EnforcedPause()",
  "error Unsupported()",
  "error NoPool()",
  "error Slippage()",
  "error ERC20InsufficientBalance(address,uint256,uint256)",
  "error ERC20InsufficientAllowance(address,uint256,uint256)",
]);

const PLAIN: Record<string, string> = {
  Expired: "The deadline passed. Quote again.",
  StepSlippage: "A step returned less than its minimum. The price moved; quote again.",
  FinalSlippage: "The result is below your minimum. Raise slippage or quote again.",
  Slippage: "Price moved past your slippage limit.",
  UnknownAdapter: "This plan uses an adapter the router does not allow.",
  EnforcedPause: "The router is paused. Switch to stepwise execution.",
  Unsupported: "A protocol refused this step (wrong token or market).",
  NoPool: "The pool does not exist.",
  TransferAmountMismatch: "This token takes a fee on transfer, which the router does not accept.",
  ERC20InsufficientBalance: "Your balance is too low for this amount.",
  ERC20InsufficientAllowance: "The approval is lower than the amount.",
};

export function explainRevert(data: Hex | undefined, message?: string): string {
  if (data && data !== "0x") {
    try {
      const d = decodeErrorResult({ abi: errorAbi, data });
      if (d.errorName === "Error") return humanize(String(d.args?.[0] ?? "Reverted"));
      return PLAIN[d.errorName] ?? d.errorName;
    } catch {
      /* unknown selector */
    }
  }
  return humanize(message ?? "The transaction would revert.");
}

function humanize(raw: string): string {
  // RPC errors carry request dumps and docs links; keep the reason only.
  const reason = /reverted with the following reason:\s*([^\n]+)/i.exec(raw)?.[1] ?? /execution reverted:?\s*([^\n"]*)/i.exec(raw)?.[1] ?? raw.split("\n")[0]!;
  const m = reason.trim();
  if (/STF|transfer amount exceeds balance|insufficient balance|insufficient funds/i.test(raw)) return "Your balance is too low for this amount.";
  if (/allowance/i.test(raw)) return "The approval is lower than the amount.";
  if (/too little received|slippage/i.test(raw)) return "Price moved past your slippage limit.";
  if (/insufficient liquidity/i.test(raw)) return "The market does not have that much liquidity right now.";
  if (/healthy|insufficient collateral/i.test(raw)) return "The position would be above its liquidation LTV.";
  if (!m || /^(execution reverted|reverted|the contract function .* reverted\.?)$/i.test(m) || /^(Missing or invalid parameters|HTTP request failed|RPC Request failed|Internal error)/i.test(m)) {
    return "The protocol refused this step at the current block.";
  }
  return m.length > 140 ? `${m.slice(0, 137)}...` : m;
}

const addrTopic = (t: string) => getAddress(`0x${t.slice(-40)}`);

/**
 * Simulate every transaction of a plan in order, from the user's address, on the latest block, with transfer
 * tracing. Shows the expected balance changes in plain numbers. A simulation is not a promise: state can change
 * before the transactions land, which is what each minimum output protects against.
 */
export async function simulatePlan(client: PublicClient, plan: ExecutionPlan): Promise<Simulation> {
  const txs = plan.branches.flatMap((b) => b.txs);
  const user = plan.user;
  const block = await client.getBlockNumber();
  const gasPrice = await client.getGasPrice().catch(() => 0n);
  const calls: SimCall[] = [];
  const movements: Movement[] = [];
  let method: Simulation["method"] = "eth_simulateV1";

  try {
    const res = (await client.request({
      method: "eth_simulateV1" as never,
      params: [
        {
          blockStateCalls: [{ calls: txs.map((t) => ({ from: user, to: t.to, data: t.data, value: `0x${t.value.toString(16)}` })) }],
          validation: false,
          traceTransfers: true,
        },
        `0x${block.toString(16)}`,
      ] as never,
    })) as unknown as Array<{ calls: Array<{ status: Hex; gasUsed: Hex; returnData: Hex; error?: { message: string; data?: Hex }; logs: Array<{ address: string; topics: string[]; data: Hex }> }> }>;
    const r = res[0]!.calls;
    r.forEach((c, i) => {
      const ok = c.status === "0x1";
      calls.push({ label: txs[i]!.label, kind: txs[i]!.kind, ok, gasUsed: BigInt(c.gasUsed), error: ok ? undefined : explainRevert(c.error?.data ?? c.returnData, c.error?.message) });
      if (!ok) return;
      for (const l of c.logs) {
        if (l.topics[0] !== TRANSFER || l.topics.length < 3) continue;
        const token = l.address.toLowerCase() === NATIVE_TRACE ? (zeroAddress as Address) : getAddress(l.address);
        movements.push({ token, from: addrTopic(l.topics[1]!), to: addrTopic(l.topics[2]!), amount: BigInt(l.data === "0x" ? 0 : l.data) });
      }
    });
  } catch {
    // Fallback: eth_call each transaction alone. Later calls cannot see earlier ones, so only the first is reliable.
    method = "eth_call";
    for (const t of txs) {
      try {
        await client.call({ account: user, to: t.to, data: t.data, value: t.value });
        calls.push({ label: t.label, kind: t.kind, ok: true, gasUsed: 0n });
      } catch (e) {
        const err = e as { data?: Hex; shortMessage?: string; message?: string };
        calls.push({ label: t.label, kind: t.kind, ok: false, gasUsed: 0n, error: explainRevert(err.data, err.shortMessage ?? err.message) });
      }
    }
  }

  const net = new Map<string, bigint>();
  const u = user.toLowerCase();
  for (const m of movements) {
    if (m.from.toLowerCase() === u) net.set(m.token, (net.get(m.token) ?? 0n) - m.amount);
    if (m.to.toLowerCase() === u) net.set(m.token, (net.get(m.token) ?? 0n) + m.amount);
  }
  const unexpected = unexpectedMovements(plan, txs, movements, user);
  const gasUsed = calls.reduce((s, c) => s + c.gasUsed, 0n);
  const ok = calls.length > 0 && calls.every((c) => c.ok) && unexpected.length === 0;
  return {
    ok,
    method,
    block,
    calls,
    userChanges: [...net.entries()].filter(([, d]) => d !== 0n).map(([token, delta]) => ({ token: token as Address, delta })),
    unexpected,
    movements,
    gasUsed,
    gasPrice,
    gasCostWei: gasUsed * gasPrice,
    note:
      method === "eth_simulateV1"
        ? `Simulated on block ${block} with transfer tracing. Network fee about ${formatEther(gasUsed * gasPrice)} ETH.`
        : "Each transaction was checked on its own at the latest block, so a step that relies on the one before it may show as failing.",
  };
}

/**
 * Transfers out of the user's wallet that go somewhere the plan does not name. Named: every transaction target,
 * every approved spender, every market the plan touches (routers pay pools straight from the wallet, wrapping sends
 * ETH to WETH), plus the burn of a vault's own shares when the plan withdraws from that vault.
 */
export function unexpectedMovements(plan: Pick<ExecutionPlan, "approvals" | "branches">, txs: Array<{ to: Address; data?: Hex }>, movements: Movement[], user: Address): Movement[] {
  const u = user.toLowerCase();
  const ZERO = "0x0000000000000000000000000000000000000000";
  const named = new Set<string>(txs.map((t) => t.to.toLowerCase()));
  for (const a of plan.approvals) named.add(a.spender.toLowerCase());
  // routers pay pools straight from the wallet (Uniswap callback), and wrapping sends ETH to WETH
  for (const b of plan.branches) for (const l of b.legs) if (l.market.address) named.add(l.market.address.toLowerCase());
  // the official contracts of every adapter the plan uses (e.g. Uniswap V4 pays the PoolManager through Permit2)
  for (const b of plan.branches) for (const l of b.legs) for (const a of Object.values(adapterById(l.edge.adapterId)?.contracts ?? {}) as string[]) named.add(a.toLowerCase());
  // Redeeming vault shares burns them (a transfer to the zero address). That burn is expected only for the share
  // token of a vault this plan withdraws from, never for any other token.
  const burnable = new Set<string>();
  for (const br of plan.branches)
    for (const l of br.legs) if (l.edge.action === "withdraw") burnable.add((l.market.shareToken ?? l.market.address ?? "").toLowerCase());
  // Unwrapping WETH (withdraw) logs a WETH transfer to the zero address on this chain; expected only when the plan
  // itself sends a WETH withdraw.
  const weth = ADDR.WETH.toLowerCase();
  if (txs.some((t) => t.to.toLowerCase() === weth && t.data?.slice(0, 10).toLowerCase() === "0x2e1a7d4d")) burnable.add(weth);
  const isPlannedBurn = (m: Movement) => m.to.toLowerCase() === ZERO && burnable.has(m.token.toLowerCase());
  return movements.filter((m) => m.from.toLowerCase() === u && !named.has(m.to.toLowerCase()) && !isPlannedBurn(m));
}
