import { encodeFunctionData, formatUnits, parseUnits, zeroAddress, type Address, type Hex, type PublicClient } from "viem";
import { adapterById, adapterForMarket } from "./adapters";
import type { QuoteContext } from "./adapters/types";
import { ADDR } from "./chain";
import { erc20Abi, netronaRouterAbi, permit2Abi, wethAbi } from "./abis";
import { PERMIT2_TTL } from "./adapters/uniswapShared";
import { buildGraph, findPaths, marketLabel, tokenLabel, type ProtocolGraph } from "./graph";
import { coreToken, isNative } from "./tokens";
import type { Edge, Market, Registry } from "./types";
import { isAutomationStep, type ExecWorkflowStep, type WorkflowSpec } from "./workflow";
import type { Deployment } from "./deployments";

export type Leg = {
  edge: Edge;
  market: Market;
  description: string;
  amountIn: bigint;
  expectedOut: bigint;
  minOut: bigint;
  protocolFee?: { amount: bigint; token: Address; label: string };
  /** adapter facts from the quote, used to build the direct transaction */
  extra?: Record<string, string>;
  /** quote options of the step (e.g. borrow LTV) */
  ctx?: QuoteContext;
  note?: string;
};

export type PlannedTx = {
  kind: "approval" | "wrap" | "action" | "unwrap";
  label: string;
  to: Address;
  data: Hex;
  value: bigint;
  /** stepwise legs are rebuilt from the real amount received before signing (checkpoints) */
  legIndexes: number[];
};

export type BranchPlan = {
  shareBps: number;
  amountIn: bigint;
  legs: Leg[];
  skipped: string[];
  finalToken: Address; // zeroAddress = ETH, or position for terminal
  terminal: boolean;
  expectedFinal: bigint;
  minFinal: bigint;
  txs: PlannedTx[];
  unwrapEth: boolean;
};

export type ExecutionPlan = {
  mode: "atomic" | "stepwise";
  user: Address;
  inputToken: Address;
  amountIn: bigint;
  branches: BranchPlan[];
  approvals: Array<{ token: Address; spender: Address; amount: bigint; current: bigint }>;
  fees: {
    netrona: { bps: number; amount: bigint; token: Address; recipient?: Address };
    protocol: Array<{ label: string; amount: bigint; token: Address }>;
  };
  slippageBps: number;
  deadline: bigint;
  warnings: string[];
  atomic: boolean;
  quotedAtBlock: bigint;
};

const bps = (x: bigint, b: number) => (x * BigInt(b)) / 10_000n;
/** ERC-20 approve or Permit2 approve calldata */
const isApprovalData = (d: string) => d.startsWith("0x095ea7b3") || d.startsWith("0x87517c45");

export class PlanError extends Error {}

/** Quote one edge with the adapter. */
export async function quoteEdge(client: PublicClient, reg: Registry, edge: Edge, amountIn: bigint, ctx?: QuoteContext) {
  const m = reg.markets.find((x) => x.id === edge.marketId)!;
  const ad = adapterById(edge.adapterId)!;
  try {
    return { market: m, adapter: ad, q: await ad.quote(client, edge, m, amountIn, ctx) };
  } catch (e) {
    // Adapter refusals (no liquidity, no debt, no oracle price) are plain sentences meant for the user.
    if (edge.action === "borrow" || edge.action === "repay" || edge.action === "addLiquidity" || edge.adapterId === "texel") throw new PlanError(`${ad.describe(edge, m)}: ${(e as Error).message}`);
    throw e;
  }
}

/** Actions that never run through NetronaRouter (see AdapterSpec.stepwiseOnly). */
const STEPWISE_ONLY = new Set(["borrow", "repay", "addLiquidity"]);
/** A payment the protocol books to its sender (Texel credits): only the user's own wallet may send it. */
const paysFromWallet = (reg: Registry, s: WorkflowSpec["branches"][number]["steps"][number]) =>
  s.action === "deposit" && reg.markets.some((m) => m.kind === "texel-credits" && m.address?.toLowerCase() === s.vault.toLowerCase());

/** Blend trades its baskets for whoever calls its router, and Netrona has no on-chain adapter for it. */
const tradesBasket = (reg: Registry, s: WorkflowSpec["branches"][number]["steps"][number]) =>
  (s.action === "deposit" || s.action === "withdraw") && reg.markets.some((m) => m.kind === "blend-basket" && m.address?.toLowerCase() === s.vault.toLowerCase());

/** Best path for a swap step: quote every candidate path (max 2 hops) and keep the highest output. */
export async function bestSwapPath(
  client: PublicClient,
  reg: Registry,
  g: ProtocolGraph,
  tokenIn: Address,
  tokenOut: Address,
  amountIn: bigint,
  via: "best" | "uniswap-v3" | "uniswap-v4" = "best",
  /** only routes whose every adapter passes (atomic mode: adapters enabled on the router) */
  allow?: (adapterId: string) => boolean,
): Promise<{ legs: Array<{ edge: Edge; market: Market; out: bigint; fee?: Leg["protocolFee"] }>; out: bigint; tried: number }> {
  let paths = findPaths(g, tokenIn, tokenOut, { maxHops: 2, limit: 16, actions: ["swap"] });
  // "Uniswap V4 only" takes every V4 adapter, the Pons ones included
  if (via !== "best") paths = paths.filter((p) => p.every((e) => e.protocolId === via));
  if (allow) paths = paths.filter((p) => p.every((e) => allow(e.adapterId)));
  if (!paths.length) throw new PlanError(`No executable swap route from ${tokenLabel(reg, tokenIn)} to ${tokenLabel(reg, tokenOut)}.`);
  const results = await Promise.all(
    paths.map(async (path) => {
      try {
        let amt = amountIn;
        const legs: Array<{ edge: Edge; market: Market; out: bigint; fee?: Leg["protocolFee"] }> = [];
        for (const e of path) {
          const { market, q } = await quoteEdge(client, reg, e, amt);
          legs.push({ edge: e, market, out: q.amountOut, fee: q.protocolFee });
          amt = q.amountOut;
        }
        return { legs, out: amt };
      } catch {
        return null;
      }
    }),
  );
  const ok = results.filter((r): r is NonNullable<typeof r> => !!r && r.out > 0n);
  if (!ok.length) throw new PlanError(`Every route from ${tokenLabel(reg, tokenIn)} to ${tokenLabel(reg, tokenOut)} failed to quote.`);
  ok.sort((a, b) => (b.out > a.out ? 1 : b.out < a.out ? -1 : 0));
  return { ...ok[0]!, tried: paths.length };
}

/** A step's adapter is not allowlisted on the deployed router yet (waiting for the owner's Safe). */
const NOT_ON_ROUTER = "An adapter in this plan is not deployed on the router.";

function resolveStepEdge(reg: Registry, g: ProtocolGraph, s: ExecWorkflowStep, cur: Address): Edge {
  const curErc = isNative(cur) ? ADDR.WETH : cur;
  const find = (pred: (e: Edge) => boolean, msg: string) => {
    const e = g.actions.find(pred);
    if (!e) throw new PlanError(msg);
    return e;
  };
  if (s.action === "deposit")
    return find(
      (e) =>
        e.action === "deposit" &&
        // ERC-4626 deposits return shares; a Delta deposit ends staked (terminal edge on the vault's market)
        (e.tokenOut.toLowerCase() === s.vault.toLowerCase() || (e.tokenOut === zeroAddress && e.marketId.toLowerCase() === s.vault.toLowerCase())) &&
        e.tokenIn.toLowerCase() === curErc.toLowerCase(),
      "Vault does not accept this token.",
    );
  if (s.action === "withdraw")
    return find((e) => e.action === "withdraw" && e.tokenIn.toLowerCase() === s.vault.toLowerCase(), "Vault not found.");
  if (s.action === "supply")
    return find((e) => e.action === "supply" && e.marketId.toLowerCase() === s.market.toLowerCase() && e.tokenIn.toLowerCase() === curErc.toLowerCase(), "Market does not lend this token.");
  if (s.action === "borrow")
    return find((e) => e.action === "borrow" && e.marketId.toLowerCase() === s.market.toLowerCase() && e.tokenIn.toLowerCase() === curErc.toLowerCase(), "Market does not take this token as collateral.");
  if (s.action === "addLiquidity")
    return find((e) => e.action === "addLiquidity" && e.marketId.toLowerCase() === s.market.toLowerCase() && e.tokenIn.toLowerCase() === curErc.toLowerCase(), "This pool does not hold the token this step receives.");
  if (s.action === "repay")
    return find((e) => e.action === "repay" && e.marketId.toLowerCase() === s.market.toLowerCase() && e.tokenIn.toLowerCase() === curErc.toLowerCase(), "Market debt is in another token.");
  throw new PlanError("Unsupported step");
}

/**
 * Compile a workflow into an execution plan with live quotes. Atomic mode routes every branch through
 * NetronaRouter (one transaction per branch, all-or-nothing). Stepwise mode calls each protocol directly from the
 * user's wallet: no Netrona contract and no Netrona fee, one transaction per step with a checkpoint after each.
 */
export async function planWorkflow(
  client: PublicClient,
  reg: Registry,
  wf: WorkflowSpec,
  opts: { user: Address; deployment?: Deployment | null; graph?: ProtocolGraph },
): Promise<ExecutionPlan> {
  const dep = opts.deployment;
  const stepwise = () => planOnce(client, reg, { ...wf, settings: { ...wf.settings, mode: "stepwise" } }, opts);
  let atomic: ExecutionPlan;
  try {
    atomic = await planOnce(client, reg, wf, opts);
  } catch (e) {
    // A route that needs an adapter the router does not run yet (a new on-chain adapter waiting for the owner) still
    // works step by step, straight to the protocol. Only for "auto": a workflow that asked for atomic keeps the error.
    const noPool = e instanceof PlanError && e.message.startsWith("No executable swap route");
    const noAdapter = e instanceof PlanError && e.message === NOT_ON_ROUTER;
    if (wf.settings.mode !== "auto" || !dep || !(noPool || noAdapter)) throw e;
    const p = await stepwise();
    p.warnings.unshift(
      noPool
        ? "A pool on this route is not run by the Netrona router yet, so this plan runs step by step from your wallet."
        : "A protocol in this plan is not run by the Netrona router yet, so this plan runs step by step from your wallet.",
    );
    return p;
  }
  // "auto" picked the router, which only sees adapters it runs. When a swap could also go through a protocol the
  // router does not run yet, compare: step by step wins only when every branch gets at least as much and one gets
  // over 1% more (it costs more transactions and gas).
  if (wf.settings.mode !== "auto" || !dep || atomic.mode !== "atomic" || !wf.branches.some((b) => b.steps.some((s) => s.action === "swap"))) return atomic;
  const g = opts.graph ?? buildGraph(reg);
  if (!g.actions.some((e) => e.action === "swap" && e.status === "executable" && !dep.adapters[e.adapterId])) return atomic;
  let alt: ExecutionPlan;
  try {
    alt = await stepwise();
  } catch {
    return atomic;
  }
  const pairs = atomic.branches.map((b, i) => [b, alt.branches[i]] as const);
  const better =
    pairs.every(([a, s]) => !!s && !a.terminal && !s.terminal && s.finalToken === a.finalToken && s.expectedFinal >= a.expectedFinal) &&
    pairs.some(([a, s]) => s!.expectedFinal * 10_000n > a.expectedFinal * 10_100n);
  if (!better) return atomic;
  const gain = pairs.reduce((m, [a, s]) => {
    const pct = a.expectedFinal > 0n ? Number(((s!.expectedFinal - a.expectedFinal) * 10_000n) / a.expectedFinal) / 100 : 0;
    return Math.max(m, pct);
  }, 0);
  alt.warnings.unshift(`Step by step through a protocol the Netrona router does not run yet gives about ${gain.toFixed(1)}% more, so this plan runs from your wallet.`);
  return alt;
}

async function planOnce(
  client: PublicClient,
  reg: Registry,
  wf: WorkflowSpec,
  opts: { user: Address; deployment?: Deployment | null; graph?: ProtocolGraph },
): Promise<ExecutionPlan> {
  const g = opts.graph ?? buildGraph(reg);
  const dep = opts.deployment ?? null;
  const warnings: string[] = [];
  const inTok = wf.input.token as Address;
  const decimals = isNative(inTok) ? 18 : coreToken(inTok)?.decimals ?? reg.markets.find((m) => m.shareToken?.toLowerCase() === inTok.toLowerCase())?.decimals ?? 18;
  const amountIn = parseUnits(wf.input.amount, decimals);
  if (amountIn === 0n) throw new PlanError("Enter an amount above zero.");

  let mode: "atomic" | "stepwise" = wf.settings.mode === "auto" ? (dep ? "atomic" : "stepwise") : wf.settings.mode;
  if (mode === "atomic" && wf.branches.some((b) => b.steps.some((s) => STEPWISE_ONLY.has(s.action)))) {
    warnings.push("Borrow, repay and adding liquidity run step by step from your wallet, so this workflow runs stepwise.");
    mode = "stepwise";
  }
  if (mode === "atomic" && wf.branches.some((b) => b.steps.some((s) => paysFromWallet(reg, s)))) {
    warnings.push("Texel adds credits to the wallet that pays, so this workflow runs step by step from your wallet.");
    mode = "stepwise";
  }
  if (mode === "atomic" && wf.branches.some((b) => b.steps.some((s) => tradesBasket(reg, s)))) {
    warnings.push("Blend baskets are traded straight from your wallet, so this workflow runs step by step.");
    mode = "stepwise";
  }
  if (mode === "atomic" && !dep) {
    warnings.push("This workflow runs step by step, straight to each protocol.");
    mode = "stepwise";
  }
  let feeBps = 0;
  let feeRecipient: Address | undefined;
  if (mode === "atomic" && dep) {
    const [fb, fr, paused] = await Promise.all([
      client.readContract({ address: dep.router, abi: netronaRouterAbi, functionName: "feeBps" }),
      client.readContract({ address: dep.router, abi: netronaRouterAbi, functionName: "feeRecipient" }),
      client.readContract({ address: dep.router, abi: netronaRouterAbi, functionName: "paused" }),
    ]);
    if (paused) {
      warnings.push("The Netrona router is paused. Using stepwise execution.");
      mode = "stepwise";
    } else {
      feeBps = Number(fb);
      feeRecipient = fr;
    }
  }

  const block = await client.getBlockNumber();
  const now = (await client.getBlock({ blockNumber: block })).timestamp;
  const deadline = now + BigInt(wf.settings.deadlineMinutes * 60);
  const slip = wf.settings.slippageBps;
  const protocolFees: ExecutionPlan["fees"]["protocol"] = [];
  const branches: BranchPlan[] = [];
  let feeTotal = 0n;
  let allocated = 0n;

  for (let bi = 0; bi < wf.branches.length; bi++) {
    const b = wf.branches[bi]!;
    const bAmount = bi === wf.branches.length - 1 ? amountIn - allocated : bps(amountIn, b.shareBps);
    allocated += bAmount;
    const fee = mode === "atomic" ? bps(bAmount, feeBps) : 0n;
    feeTotal += fee;
    let amt = bAmount - fee;
    let cur: Address = inTok;
    const legs: Leg[] = [];
    const skipped: string[] = [];
    let wantEthOut = false;

    for (const s of b.steps) {
      if (isAutomationStep(s)) {
        skipped.push(`${s.action} (needs automation)`);
        continue;
      }
      if (s.action === "swap") {
        if (isNative(s.tokenOut) && (cur.toLowerCase() === ADDR.WETH.toLowerCase() || isNative(cur))) {
          wantEthOut = true;
          cur = zeroAddress as Address;
          continue;
        }
        const target = isNative(s.tokenOut) ? ADDR.WETH : s.tokenOut;
        const best = await bestSwapPath(client, reg, g, cur, target, amt, s.via, mode === "atomic" && dep ? (id) => !!dep.adapters[id] : undefined);
        for (const l of best.legs) {
          legs.push({ edge: l.edge, market: l.market, description: adapterById(l.edge.adapterId)!.describe(l.edge, l.market), amountIn: amt, expectedOut: l.out, minOut: 1n, protocolFee: l.fee });
          if (l.fee) protocolFees.push({ label: l.fee.label, amount: l.fee.amount, token: l.fee.token });
          amt = l.out;
        }
        if (isNative(s.tokenOut)) wantEthOut = true;
        cur = isNative(s.tokenOut) ? (zeroAddress as Address) : target;
        continue;
      }
      const edge = resolveStepEdge(reg, g, s, cur);
      const ctx: QuoteContext = { user: opts.user, ltvBps: s.action === "borrow" ? s.ltvPct * 100 : undefined, range: s.action === "addLiquidity" ? s.range : undefined, slippageBps: slip };
      const { market, adapter, q } = await quoteEdge(client, reg, edge, amt, ctx);
      if (edge.status === "theoretical") warnings.push(`${adapter.describe(edge, market)}: ${edge.reason ?? "not live"}. The simulation shows whether it accepts this step.`);
      if (edge.action === "addLiquidity") warnings.push(`${adapter.describe(edge, market)}: ${q.note}. The position earns fees only while the price is inside the range; any balance the pool does not take stays in your wallet.`);
      if (edge.action === "borrow" && q.note) warnings.push(`${q.note}. Above the liquidation LTV, anyone can liquidate the position under Morpho's rules.`);
      legs.push({ edge, market, description: adapter.describe(edge, market), amountIn: amt, expectedOut: q.amountOut, minOut: edge.tokenOut === zeroAddress ? 0n : 1n, protocolFee: q.protocolFee, extra: q.extra, ctx, note: q.note });
      amt = q.amountOut;
      cur = edge.tokenOut;
    }
    if (!legs.length) throw new PlanError(`Branch ${bi + 1} has nothing to execute.`);
    const last = legs[legs.length - 1]!;
    const terminal = last.edge.tokenOut === zeroAddress;
    const minFinal = terminal ? 0n : bps(last.expectedOut, 10_000 - slip);
    let minFinalOut = minFinal;
    // Stepwise: every transaction protects itself, and each step spends only what the previous step guarantees
    // (its minimum). It can never fail for lack of balance; anything received above the minimum stays in the wallet.
    if (mode === "stepwise") {
      for (let i = 0; i < legs.length; i++) {
        const l = legs[i]!;
        if (i > 0) {
          l.amountIn = legs[i - 1]!.minOut;
          const { q } = await quoteEdge(client, reg, l.edge, l.amountIn, l.ctx);
          l.expectedOut = q.amountOut;
          l.protocolFee = q.protocolFee;
          l.extra = q.extra;
        }
        // A borrow returns exactly what it asks for: no slippage to allow for.
        l.minOut = l.edge.tokenOut === zeroAddress ? 0n : l.edge.action === "borrow" ? l.expectedOut : bps(l.expectedOut, 10_000 - slip);
      }
      minFinalOut = terminal ? 0n : last.minOut;
      if (legs.length > 1) warnings.push("Each step spends the minimum the step before it guarantees. Anything received above that stays in your wallet.");
    } else if (!terminal) {
      last.minOut = minFinal;
    }

    branches.push({
      shareBps: b.shareBps,
      amountIn: bAmount,
      legs,
      skipped,
      finalToken: wantEthOut ? (zeroAddress as Address) : terminal ? (zeroAddress as Address) : last.edge.tokenOut,
      terminal,
      expectedFinal: last.expectedOut,
      minFinal: minFinalOut,
      txs: [],
      unwrapEth: wantEthOut,
    });
  }

  // ------------------------------------------------------------ transactions
  const approvals: ExecutionPlan["approvals"] = [];
  const allowance = async (token: Address, spender: Address) =>
    client.readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [opts.user, spender] });
  const nativeIn = isNative(inTok);

  if (mode === "atomic" && dep) {
    if (!nativeIn) {
      const cur = await allowance(inTok, dep.router);
      approvals.push({ token: inTok, spender: dep.router, amount: amountIn, current: cur });
    }
    for (const br of branches) {
      const tokenIn = nativeIn ? ADDR.WETH : inTok;
      const steps = br.legs.map((l) => ({
        adapter: dep.adapters[l.edge.adapterId] as Address,
        tokenIn: l.edge.tokenIn,
        tokenOut: l.edge.tokenOut,
        minOut: l.minOut,
        data: adapterById(l.edge.adapterId)!.encodeRouterData(l.edge, l.market, { amountIn: l.amountIn, expectedOut: l.expectedOut, slippageBps: slip, extra: l.extra }),
      }));
      if (steps.some((s) => !s.adapter)) throw new PlanError(NOT_ON_ROUTER);
      const unwrap = br.unwrapEth;
      const data = encodeFunctionData({
        abi: netronaRouterAbi,
        functionName: "execute",
        args: [{ tokenIn, amountIn: br.amountIn, steps, recipient: opts.user, minFinalOut: br.minFinal, deadline, unwrapEth: unwrap }],
      });
      br.txs.push({ kind: "action", label: `Run ${br.legs.length} step${br.legs.length > 1 ? "s" : ""} atomically through the Netrona router`, to: dep.router, data, value: nativeIn ? br.amountIn : 0n, legIndexes: br.legs.map((_, i) => i) });
    }
    const need = approvals[0];
    if (need && need.current < need.amount) {
      branches[0]!.txs.unshift({
        kind: "approval",
        label: `Approve exactly ${formatUnits(need.amount, decimals)} ${tokenLabel(reg, inTok)} for the Netrona router`,
        to: inTok,
        data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [dep.router, need.amount] }),
        value: 0n,
        legIndexes: [],
      });
    }
  } else {
    for (const br of branches) {
      let first = true;
      for (let i = 0; i < br.legs.length; i++) {
        const l = br.legs[i]!;
        const ad = adapterById(l.edge.adapterId)!;
        const useNative = first && nativeIn;
        const takesEth = !!ad.nativeActions?.includes(l.edge.action);
        if (useNative && !takesEth) {
          br.txs.push({ kind: "wrap", label: `Wrap ${formatUnits(br.amountIn, 18)} ETH to WETH`, to: ADDR.WETH, data: encodeFunctionData({ abi: wethAbi, functionName: "deposit" }), value: br.amountIn, legIndexes: [] });
        }
        const tx = ad.buildDirect(l.edge, l.market, { amountIn: l.amountIn, minOut: l.minOut, user: opts.user, deadline, nativeIn: useNative && takesEth, extra: l.extra });
        if (tx.approval) {
          const current = await allowance(tx.approval.token, tx.approval.spender).catch(() => 0n);
          approvals.push({ ...tx.approval, current });
          if (current < tx.approval.amount) {
            br.txs.push({
              kind: "approval",
              label: `Approve exactly ${fmt(reg, tx.approval.token, tx.approval.amount)} for ${tx.approval.spender.toLowerCase() === ADDR.PERMIT2.toLowerCase() ? "Permit2" : tx.approval.spender.toLowerCase() === ADDR.UNI_V3_SWAP_ROUTER02.toLowerCase() ? "the Uniswap V3 router" : l.market.kind === "erc4626-vault" ? `the vault ${marketLabel(reg, l.market)}` : ad.name}`,
              to: tx.approval.token,
              data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [tx.approval.spender, tx.approval.amount] }),
              value: 0n,
              legIndexes: [i],
            });
          }
        }
        if (tx.permit2) {
          const [p2amount, p2exp] = await client
            .readContract({ address: ADDR.PERMIT2, abi: permit2Abi, functionName: "allowance", args: [opts.user, tx.permit2.token, tx.permit2.spender] })
            .catch(() => [0n, 0] as const);
          const live = Number(p2exp) > Number(now) + 60;
          approvals.push({ ...tx.permit2, current: live ? p2amount : 0n });
          if (!live || p2amount < tx.permit2.amount) {
            br.txs.push({
              kind: "approval",
              label: `Allow ${ad.name} to spend exactly ${fmt(reg, tx.permit2.token, tx.permit2.amount)} through Permit2 for 30 minutes`,
              to: ADDR.PERMIT2,
              data: encodeFunctionData({ abi: permit2Abi, functionName: "approve", args: [tx.permit2.token, tx.permit2.spender, tx.permit2.amount, Number(deadline) + PERMIT2_TTL] }),
              value: 0n,
              legIndexes: [i],
            });
          }
        }
        const mainLabel = tx.label ?? l.description;
        br.txs.push({ kind: "action", label: mainLabel, to: tx.to, data: tx.data, value: tx.value, legIndexes: [i] });
        for (const f of tx.followUps ?? []) br.txs.push({ kind: isApprovalData(f.data) ? "approval" : "action", label: f.label, to: f.to, data: f.data, value: f.value, legIndexes: [i] });
        first = false;
      }
      if (br.unwrapEth) {
        br.txs.push({ kind: "unwrap", label: `Unwrap ${fmt(reg, ADDR.WETH, br.minFinal)} to ETH`, to: ADDR.WETH, data: encodeFunctionData({ abi: wethAbi, functionName: "withdraw", args: [br.minFinal] }), value: 0n, legIndexes: [] });
      }
    }
    if (branches.some((b) => b.txs.filter((t) => t.kind !== "approval").length > 1)) {
      warnings.push("Stepwise: each step is its own transaction. If a later step fails, earlier steps stay done and you keep their output.");
    }
  }
  if (branches.length > 1) warnings.push(`Allocation across ${branches.length} branches runs as ${branches.length} separate executions.`);

  return {
    mode,
    user: opts.user,
    inputToken: inTok,
    amountIn,
    branches,
    approvals,
    fees: { netrona: { bps: feeBps, amount: feeTotal, token: nativeIn ? ADDR.WETH : inTok, recipient: feeRecipient }, protocol: protocolFees },
    slippageBps: slip,
    deadline,
    warnings,
    atomic: mode === "atomic",
    quotedAtBlock: block,
  };
}

export function fmt(reg: Registry, token: Address, amount: bigint): string {
  const t = coreToken(token);
  const dec = isNative(token) ? 18 : t?.decimals ?? reg.markets.find((m) => m.shareToken?.toLowerCase() === token.toLowerCase())?.decimals ?? 18;
  return `${trim(formatUnits(amount, dec))} ${tokenLabel(reg, token)}`;
}

export function trim(s: string, max = 6): string {
  const [i, d] = s.split(".");
  if (!d) return i!;
  const cut = d.slice(0, max).replace(/0+$/, "");
  if (!cut && i === "0" && /[1-9]/.test(d)) return `<0.${"0".repeat(max - 1)}1`;
  return cut ? `${i}.${cut}` : i!;
}

/** Plain-language summary of a plan, e.g. for an agent or a review panel. */
export function describePlan(reg: Registry, p: ExecutionPlan): string[] {
  const lines: string[] = [];
  lines.push(`${p.mode === "atomic" ? "Atomic" : "Stepwise"} execution of ${fmt(reg, p.inputToken, p.amountIn)}.`);
  p.branches.forEach((b, i) => {
    if (p.branches.length > 1) lines.push(`Branch ${i + 1} (${b.shareBps / 100}%): ${fmt(reg, p.inputToken, b.amountIn)}`);
    b.legs.forEach((l) => lines.push(`· ${l.description}: ${fmt(reg, l.edge.tokenIn, l.amountIn)} → ${l.edge.tokenOut === zeroAddress ? "position" : fmt(reg, l.edge.tokenOut, l.expectedOut)}`));
    const last = b.legs.at(-1)!;
    const delta = b.terminal && last.market.kind === "delta-vault";
    const priors = b.terminal && last.market.kind === "priors-pool";
    lines.push(
      !b.terminal
        ? `· At least ${fmt(reg, b.finalToken, b.minFinal)}`
        : delta
          ? `· Ends as about ${trim(formatUnits(b.expectedFinal, 18))} shares of ${marketLabel(reg, last.market)}, staked in its farm for you`
          : last.market.kind === "texel-credits"
            ? `· Pays ${fmt(reg, last.edge.tokenIn, last.amountIn)} for Texel credits, added by Texel to your wallet's account`
          : priors
            ? `· Ends as about ${trim(formatUnits(b.expectedFinal, 6))} shares of the ${marketLabel(reg, last.market)}, lent in your name`
          : `· Ends as a lending position worth ${fmt(reg, last.edge.tokenIn, b.expectedFinal)}`,
    );
  });
  if (p.fees.netrona.amount > 0n) lines.push(`Netrona fee ${p.fees.netrona.bps / 100}%: ${fmt(reg, p.fees.netrona.token, p.fees.netrona.amount)}.`);
  else lines.push("No Netrona fee.");
  return lines;
}

export { adapterForMarket };
