#!/usr/bin/env node
/**
 * Netrona MCP server (stdio). Gives agents the same tools the site uses: discovery, the protocol graph, routes,
 * workflow building, validation, planning with simulation, and unsigned transactions.
 *
 * It never holds a key and never signs or sends anything. `prepare_execution` returns transactions for the user to
 * review and sign in their own wallet. Automation and marketplace tools read the deployed contracts and prepare
 * unsigned transactions the same way.
 */
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { getAddress, isAddress, parseUnits, zeroAddress, type Address, type Hex } from "viem";
import {
  CORE_TOKENS,
  PlanError,
  buildGraph,
  coreToken,
  createNetronaClient,
  IS_TESTNET,
  describePlan,
  explorerTx,
  findPaths,
  intentToWorkflow,
  marketLabel,
  noLiquidity,
  parseDeployment,
  parseIntent,
  planWorkflow,
  quoteEdge,
  readPositions,
  simulatePlan,
  tokenBySymbol,
  tokenLabel,
  validateWorkflow,
  adapters,
  CHAIN_ID,
  erc20Abi,
  readRules,
  ruleStepsFromPlan,
  createRuleTxs,
  cancelRuleTxs,
  openBudget,
  ORDER_MAX_FLOOR_BPS,
  ORDER_MAX_DAYS,
  orderMinUsd,
  orderValueUsd,
  readEthUsd,
  ntrAccess,
  parseNtrContracts,
  readNtrBalances,
  readListings,
  publishWorkflowTx,
  readLpPositions,
  lpActionTxs,
  robinhood,
  type Edge,
  type Intent,
  type Registry,
} from "@netrona/sdk";
import project from "../../project.config.json" with { type: "json" };

const require = createRequire(import.meta.url);
const registry = require(IS_TESTNET ? "@netrona/sdk/registry-testnet" : "@netrona/sdk/registry") as Registry;
const graph = buildGraph(registry);
const deploymentFile = (() => {
  const f = process.env.NETRONA_DEPLOYMENT_FILE;
  if (f && existsSync(f)) return JSON.parse(readFileSync(f, "utf8"));
  return require(IS_TESTNET ? "@netrona/sdk/deployment-testnet" : "@netrona/sdk/deployment");
})();
const deployment = parseDeployment(deploymentFile);
const ntr = parseNtrContracts(deploymentFile).ntr;
/**
 * Chain reads: RPC_URLS when set. Otherwise, with NETRONA_KEY (made on the site's NTR page), Netrona's read-only relay
 * at the limits of the wallet behind the key, then the public RPC for calls the relay does not carry.
 */
const RELAY = `${(process.env.NETRONA_URL ?? project.site).replace(/\/$/, "")}/api/rpc`;
const key = process.env.NETRONA_KEY?.trim();
const own = (process.env.RPC_URLS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const client = own.length || !key ? createNetronaClient(own) : createNetronaClient([RELAY, robinhood.rpcUrls.default.http[0]!], { headers: { [RELAY]: { "x-netrona-key": key } } });

const out = (v: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x), 2) }] });
const fail = (message: string) => ({ isError: true, content: [{ type: "text" as const, text: message }] });

const tok = (s: string): Address | undefined => {
  if (s.toUpperCase() === "ETH") return zeroAddress;
  if (isAddress(s)) return getAddress(s);
  return tokenBySymbol(s)?.address;
};

const server = new McpServer({ name: "netrona", version: "0.1.0" });

server.registerTool(
  "discover_protocols",
  {
    description: "List protocols Netrona has indexed on Robinhood Chain, with integration status (supported = executable, read-only, discovered), actions and market counts. No scores or rankings.",
    inputSchema: { category: z.string().optional(), integration: z.enum(["supported", "read-only", "discovered"]).optional() },
  },
  async ({ category, integration }) =>
    out({
      indexedAtBlock: registry.block,
      protocols: registry.protocols
        .filter((p) => (!category || p.category === category) && (!integration || p.integration === integration))
        .map((p) => ({ id: p.id, name: p.name, category: p.category, integration: p.integration, actions: p.actions, markets: p.indexed.markets, contracts: p.contracts })),
      newlyDeployedContracts: registry.discovered.length,
    }),
);

server.registerTool(
  "get_protocol_details",
  {
    description: "Contracts, markets (with indexed state) and graph edges of one protocol. Markets are capped by `limit`; funded markets come first.",
    inputSchema: { id: z.string(), limit: z.number().int().min(1).max(200).default(25) },
  },
  async ({ id, limit }) => {
    const p = registry.protocols.find((x) => x.id === id);
    if (!p) return fail(`No protocol with id "${id}". Call discover_protocols for the list.`);
    const markets = registry.markets.filter((m) => m.protocolId === id).sort((a, b) => Number(!!noLiquidity(a)) - Number(!!noLiquidity(b)));
    return out({
      protocol: p,
      marketCount: markets.length,
      markets: markets.slice(0, limit).map((m) => ({ id: m.id, label: marketLabel(registry, m), kind: m.kind, address: m.address, tokens: m.tokens, state: m.state, liquidity: noLiquidity(m) ?? "funded" })),
      edges: graph.actions.filter((e) => e.protocolId === id).slice(0, limit * 3),
    });
  },
);

server.registerTool(
  "get_supported_actions",
  {
    description: "Executable actions that take a given token (symbol or address) as input, or the actions of one market id. Theoretical edges are listed separately with the reason.",
    inputSchema: { token: z.string().optional(), market: z.string().optional() },
  },
  async ({ token, market }) => {
    let list: Edge[] = graph.actions;
    if (token) {
      const a = tok(token);
      if (!a) return fail(`Unknown token "${token}".`);
      const k = (a === zeroAddress ? "0x0bd7d308f8e1639fab988df18a8011f41eacad73" : a).toLowerCase();
      list = list.filter((e) => e.tokenIn.toLowerCase() === k);
    }
    if (market) list = list.filter((e) => e.marketId.toLowerCase() === market.toLowerCase());
    return out({
      executable: list.filter((e) => e.status === "executable").slice(0, 200).map((e) => ({ ...e, tokenInLabel: tokenLabel(registry, e.tokenIn), tokenOutLabel: e.tokenOut === zeroAddress ? "Lending position" : tokenLabel(registry, e.tokenOut) })),
      theoretical: list.filter((e) => e.status === "theoretical").length,
    });
  },
);

server.registerTool(
  "get_asset_compatibility",
  {
    description: "Where a token can go next: which tokens it swaps into (direct or in two hops), which funded vaults accept it, and which funded Morpho markets lend it.",
    inputSchema: { token: z.string() },
  },
  async ({ token }) => {
    const a = tok(token);
    if (!a) return fail(`Unknown token "${token}".`);
    const k = (a === zeroAddress ? "0x0bd7d308f8e1639fab988df18a8011f41eacad73" : a).toLowerCase();
    const swaps = new Set<string>();
    for (const t of CORE_TOKENS) if (t.address.toLowerCase() !== k && findPaths(graph, a, t.address, { maxHops: 2, limit: 1, actions: ["swap"] }).length) swaps.add(t.symbol);
    const vaults = registry.markets.filter((m) => m.kind === "erc4626-vault" && m.tokens[0]!.toLowerCase() === k && !noLiquidity(m)).map((m) => ({ address: m.address, name: m.name, totalAssets: m.state.totalAssets }));
    const lending = registry.markets.filter((m) => m.kind === "morpho-market" && m.tokens[0]!.toLowerCase() === k && !noLiquidity(m)).map((m) => ({ id: m.id, name: m.name, totalSupplyAssets: m.state.totalSupplyAssets }));
    return out({ token: tokenLabel(registry, a), swapsInto: [...swaps], vaults: vaults.slice(0, 50), vaultCount: vaults.length, lendingMarkets: lending.slice(0, 50), lendingCount: lending.length, note: "Counts and totals are as indexed; plan and simulate before acting." });
  },
);

server.registerTool(
  "get_wallet_positions",
  {
    description: "Wallet balances, Morpho vault shares and Morpho Blue positions of an address, read live from chain. Says which position types it does not read.",
    inputSchema: { address: z.string() },
  },
  async ({ address }) => {
    if (!isAddress(address)) return fail("Not an address.");
    try {
      return out(await readPositions(client, registry, getAddress(address)));
    } catch (e) {
      return fail(`Chain read failed: ${(e as Error).message.slice(0, 200)}`);
    }
  },
);

server.registerTool(
  "find_execution_routes",
  {
    description: "Every executable swap path between two tokens (up to two hops), each quoted on chain at the latest block, best first. Amount in human units of `from`.",
    inputSchema: { from: z.string(), to: z.string(), amount: z.string() },
  },
  async ({ from, to, amount }) => {
    const f = tok(from);
    const t = tok(to);
    if (!f || !t) return fail("Use a listed symbol or a token address.");
    let amt: bigint;
    try {
      amt = parseUnits(amount, f === zeroAddress ? 18 : coreToken(f)?.decimals ?? 18);
    } catch {
      return fail("Amount must be a decimal number.");
    }
    const paths = findPaths(graph, f, t, { maxHops: 2, limit: 16, actions: ["swap"] });
    if (!paths.length) return out({ routes: [], reason: "No executable path between these tokens." });
    const routes = await Promise.all(
      paths.map(async (p) => {
        let a = amt;
        const legs = [];
        try {
          for (const e of p) {
            const { q } = await quoteEdge(client, registry, e, a);
            legs.push({ adapter: e.adapterId, label: e.label, amountIn: a, amountOut: q.amountOut });
            a = q.amountOut;
          }
          return { ok: true, amountOut: a, legs };
        } catch (err) {
          return { ok: false, error: (err as Error).message.slice(0, 160), legs };
        }
      }),
    );
    const outOf = (r: { amountOut?: bigint }) => r.amountOut ?? 0n;
    routes.sort((x, y) => (outOf(y) > outOf(x) ? 1 : outOf(y) < outOf(x) ? -1 : 0));
    return out({ block: await client.getBlockNumber(), outputDecimals: t === zeroAddress ? 18 : coreToken(t)?.decimals ?? 18, routes });
  },
);

const intentSchema = z
  .object({
    kind: z.enum(["convert", "convert-and-deposit", "convert-and-lend", "allocate", "exit-vault"]),
  })
  .passthrough();

server.registerTool(
  "build_workflow",
  {
    description:
      'Build a netrona.workflow/1 spec from text ("convert 100 USDG to TSLA", "deposit 50 USDG into 0xVault", "lend 25 USDG in 0xMarketId") or from a structured intent. Returns the spec and its validation issues. Token symbols in intents may be addresses or listed symbols.',
    inputSchema: { text: z.string().optional(), intent: intentSchema.optional(), name: z.string().max(80).optional() },
  },
  async ({ text, intent, name }) => {
    let it: Intent | undefined;
    if (text) {
      const r = parseIntent(text);
      if (!r.intent) return fail(r.error ?? "Could not read the intent.");
      it = r.intent;
    } else if (intent) it = intent as unknown as Intent;
    else return fail("Pass text or intent.");
    const wf = intentToWorkflow(registry, it, name);
    const v = validateWorkflow(wf, registry);
    return out({ workflow: v.spec ?? wf, ok: v.ok, issues: v.issues });
  },
);

server.registerTool(
  "validate_workflow",
  {
    description: "Structural and asset-compatibility checks of a workflow spec against the registry (each step must accept what the previous one returns).",
    inputSchema: { workflow: z.record(z.unknown()) },
  },
  async ({ workflow }) => out(validateWorkflow(workflow, registry)),
);

async function plan(workflow: unknown, user: string, simulate: boolean) {
  if (!isAddress(user)) throw new PlanError("user must be the address that will sign.");
  const v = validateWorkflow(workflow, registry);
  if (!v.ok || !v.spec) return { ok: false, issues: v.issues };
  const p = await planWorkflow(client, registry, v.spec, { user: getAddress(user), deployment, graph });
  const simulation = simulate ? await simulatePlan(client, p) : null;
  return { ok: true, issues: v.issues, plan: p, simulation, summary: describePlan(registry, p) };
}

server.registerTool(
  "simulate_workflow",
  {
    description: "Plan a workflow for a wallet (live quotes, minimum outputs, fees, exact approvals) and simulate every transaction from that address at the latest block. Reports balance changes, unexpected transfers, gas and plain-English failures. A simulation is not a guarantee; prices can move.",
    inputSchema: { workflow: z.record(z.unknown()), user: z.string() },
  },
  async ({ workflow, user }) => {
    try {
      return out(await plan(workflow, user, true));
    } catch (e) {
      return fail(e instanceof PlanError ? e.message : `Chain read failed: ${(e as Error).message.slice(0, 200)}`);
    }
  },
);

server.registerTool(
  "prepare_execution",
  {
    description:
      "Unsigned transactions for a workflow, in order, for the user to review and sign in their own wallet. Send them one at a time and wait for each receipt (checkpoints). This tool never signs and never sends. Only prepare when the simulation passes.",
    inputSchema: { workflow: z.record(z.unknown()), user: z.string() },
  },
  async ({ workflow, user }) => {
    try {
      const r = await plan(workflow, user, true);
      if (!r.ok || !("plan" in r) || !r.plan) return out(r);
      const sim = r.simulation!;
      if (!sim.ok || sim.unexpected.length) return out({ ok: false, reason: "Simulation did not pass. Do not send.", simulation: sim });
      const txs = r.plan.branches.flatMap((b, bi) => b.txs.map((t) => ({ branch: bi, kind: t.kind, label: t.label, chainId: CHAIN_ID, from: getAddress(user), to: t.to, data: t.data, value: t.value })));
      return out({ ok: true, mode: r.plan.mode, quotedAtBlock: r.plan.quotedAtBlock, deadline: r.plan.deadline, summary: r.summary, fees: r.plan.fees, approvals: r.plan.approvals, transactions: txs, instructions: "The user signs each transaction in their wallet, in order, after the previous one is confirmed. Re-run if the quote is more than a minute old." });
    } catch (e) {
      return fail(e instanceof PlanError ? e.message : `Chain read failed: ${(e as Error).message.slice(0, 200)}`);
    }
  },
);

server.registerTool(
  "get_execution_status",
  {
    description: "Receipt status of submitted transaction hashes: pending, success or reverted, with block and explorer link.",
    inputSchema: { hashes: z.array(z.string().regex(/^0x[0-9a-fA-F]{64}$/)).min(1).max(20) },
  },
  async ({ hashes }) => {
    const res = await Promise.all(
      hashes.map(async (h) => {
        try {
          const r = await client.getTransactionReceipt({ hash: h as Hex });
          return { hash: h, status: r.status, block: r.blockNumber, gasUsed: r.gasUsed, explorer: explorerTx(h) };
        } catch {
          return { hash: h, status: "pending or unknown", explorer: explorerTx(h) };
        }
      }),
    );
    return out(res);
  },
);

const unsignedTxs = (user: Address, txs: Array<{ to: Address; data: Hex; value?: bigint; label?: string }>) =>
  txs.map((t) => ({ label: t.label, chainId: CHAIN_ID, from: user, to: t.to, data: t.data, value: t.value ?? 0n }));

server.registerTool(
  "list_automations",
  {
    description: "Automation rules on Netrona Automation, optionally only those of one owner: fixed route, amount per run, runs done and left, next due time, minimum output per run and past runs.",
    inputSchema: { owner: z.string().optional() },
  },
  async ({ owner }) => {
    if (!deployment?.automation) return out({ ok: false, reason: "Netrona Automation is not deployed on this network." });
    if (owner && !isAddress(owner)) return fail("owner must be an address.");
    try {
      return out({ ok: true, automation: deployment.automation, rules: await readRules(client, deployment, owner ? getAddress(owner) : undefined) });
    } catch (e) {
      return fail(`Chain read failed: ${(e as Error).message.slice(0, 200)}`);
    }
  },
);

server.registerTool(
  "create_automation",
  {
    description:
      "Unsigned transactions that create an automation rule from a one-branch workflow: the workflow's input amount is spent per run, through the router, on a fixed route, paid to the user. Returns today's quote, the minimum per run (floorBps of it), the exact budget approval and createRule. A floorBps above 10000 makes a price order: 12500 buys 20% cheaper than now, 15000 sells 50% higher; it waits until the route returns that much. Netrona's keeper runs one open rule per wallet and one more per 200,000 NTR held, oldest first; anyone may trigger a due run, and it can only do what the user signed.",
    inputSchema: {
      workflow: z.record(z.unknown()),
      user: z.string(),
      runs: z.number().int().min(1).max(1000),
      intervalMinutes: z.number().min(1).max(525_600),
      expiryDays: z.number().gt(0).max(365),
      floorBps: z.number().int().min(5000).max(ORDER_MAX_FLOOR_BPS).default(9800),
    },
  },
  async ({ workflow, user, runs, intervalMinutes, expiryDays, floorBps }) => {
    if (!deployment?.automation) return out({ ok: false, reason: "Netrona Automation is not deployed on this network." });
    if (!isAddress(user)) return fail("user must be the address that will sign.");
    const v = validateWorkflow(workflow, registry, { automation: true });
    if (!v.ok || !v.spec) return out({ ok: false, issues: v.issues });
    try {
      const u = getAddress(user);
      const p = await planWorkflow(client, registry, { ...v.spec, settings: { ...v.spec.settings, mode: "atomic" } }, { user: u, deployment, graph });
      const steps = ruleStepsFromPlan(p, deployment);
      const br = p.branches[0]!;
      if (floorBps > 10_000 && br.terminal) return out({ ok: false, reason: "This route ends in a position without a token, so it has no price to wait for. End it in a token or an ERC-4626 vault." });
      if (floorBps > 10_000 && expiryDays > ORDER_MAX_DAYS) return out({ ok: false, reason: `A price order lasts at most ${ORDER_MAX_DAYS} days.` });
      const floor = br.terminal ? 0n : (br.expectedFinal * BigInt(floorBps)) / 10_000n;
      if (!IS_TESTNET) {
        const usd = await orderValueUsd(client, { tokenIn: steps[0]!.tokenIn, tokenOut: br.finalToken, amountPerRun: br.amountIn, minOutPerRun: floor }, await readEthUsd(client));
        const min = orderMinUsd(br.finalToken);
        if (usd === null || usd < min) return out({ ok: false, reason: usd === null ? "Start or end the rule in Ethereum, USDG or a curated vault." : `Each run needs to be worth at least ${min} USD. This one is worth ${usd.toFixed(2)} USD.` });
      }
      const other = openBudget(await readRules(client, deployment, u), steps[0]!.tokenIn, Math.floor(Date.now() / 1000));
      const allowance = await client.readContract({ address: steps[0]!.tokenIn, abi: erc20Abi, functionName: "allowance", args: [u, deployment.automation] });
      const expiry = Math.floor(Date.now() / 1000) + Math.round(expiryDays * 86_400);
      const txs = createRuleTxs(deployment, steps, { amountPerRun: br.amountIn, minOutPerRun: floor, maxRuns: runs, intervalSeconds: runs > 1 ? Math.floor(intervalMinutes * 60) : 0, start: 0, expiry, unwrapEth: br.unwrapEth }, allowance, other);
      return out({
        ok: true,
        rule: { tokenIn: steps[0]!.tokenIn, amountPerRun: br.amountIn, budget: br.amountIn * BigInt(runs), runs, intervalMinutes, expiry, quotedOutPerRun: br.terminal ? null : br.expectedFinal, minOutPerRun: floor, route: br.legs.map((l) => l.description) },
        warnings: p.warnings,
        transactions: unsignedTxs(u, txs),
        instructions: "The user signs each transaction in order in their own wallet. The approval is exactly the budget (amount per run times runs) plus what the user's other open rules on the same token still need.",
      });
    } catch (e) {
      return fail(e instanceof PlanError ? e.message : `Could not prepare: ${(e as Error).message.slice(0, 200)}`);
    }
  },
);

server.registerTool(
  "cancel_automation",
  {
    description: "Unsigned transactions that cancel one of the user's rules and lower the allowance for Netrona Automation to what the user's other open rules still need (zero when there are none).",
    inputSchema: { id: z.number().int().min(1), user: z.string() },
  },
  async ({ id, user }) => {
    if (!deployment?.automation) return out({ ok: false, reason: "Netrona Automation is not deployed on this network." });
    if (!isAddress(user)) return fail("user must be the rule's owner.");
    try {
      const rules = await readRules(client, deployment, getAddress(user));
      const rule = rules.find((r) => r.id === id);
      if (!rule) return out({ ok: false, reason: `Rule #${id} does not belong to ${user}.` });
      if (!rule.active) return out({ ok: false, reason: `Rule #${id} is already ended.` });
      return out({ ok: true, transactions: unsignedTxs(getAddress(user), cancelRuleTxs(deployment, rule, openBudget(rules, rule.tokenIn, Math.floor(Date.now() / 1000), rule.id))) });
    } catch (e) {
      return fail(`Chain read failed: ${(e as Error).message.slice(0, 200)}`);
    }
  },
);

server.registerTool(
  "ntr_access",
  {
    description: "What a wallet's NTR balance opens on Netrona right now: whether Netrona Pass is open (1,000,000 NTR held), how often the keeper checks its orders, orders the keeper runs at once, Say it drafts per day, API and relay requests per minute and featured workflows. Read from the token's balanceOf; nothing is locked or spent.",
    inputSchema: { wallet: z.string() },
  },
  async ({ wallet }) => {
    if (!ntr) return out({ ok: false, reason: "NTR is not on this network." });
    if (!isAddress(wallet)) return fail("wallet must be an address.");
    const held = (await readNtrBalances(client, ntr, [wallet])).get(wallet.toLowerCase());
    if (held === null || held === undefined) return fail("The NTR balance could not be read from the chain.");
    return out({ ok: true, ntr, wallet: getAddress(wallet), balance: held, ...ntrAccess(held) });
  },
);

server.registerTool(
  "list_marketplace",
  {
    description: "Workflows published on Netrona Registry: name, author, steps, protocols used and how often each was forked. Every listing is checked against the current registry; listings that no longer validate are reported as hidden with the reason.",
    inputSchema: {},
  },
  async () => {
    if (!deployment?.registry) return out({ ok: false, reason: "Netrona Registry is not deployed on this network." });
    try {
      return out({ ok: true, registry: deployment.registry, ...(await readListings(client, deployment, registry)) });
    } catch (e) {
      return fail(`Chain read failed: ${(e as Error).message.slice(0, 200)}`);
    }
  },
);

server.registerTool(
  "prepare_publish",
  {
    description: "Unsigned transaction that publishes a valid workflow to Netrona Registry (optionally as a fork of listing forkOf). The spec is stored in the event log; the author can withdraw it later.",
    inputSchema: { workflow: z.record(z.unknown()), user: z.string(), forkOf: z.number().int().min(0).default(0) },
  },
  async ({ workflow, user, forkOf }) => {
    if (!deployment?.registry) return out({ ok: false, reason: "Netrona Registry is not deployed on this network." });
    if (!isAddress(user)) return fail("user must be the address that will sign.");
    const v = validateWorkflow(workflow, registry);
    if (!v.ok || !v.spec) return out({ ok: false, issues: v.issues });
    return out({ ok: true, transactions: unsignedTxs(getAddress(user), [{ label: `Publish ${v.spec.name}`, ...publishWorkflowTx(deployment, v.spec, forkOf) }]) });
  },
);

server.registerTool(
  "get_lp_positions",
  {
    description: "Open Uniswap V3 and V4 liquidity positions of an address: pool, fee, tick range, whether the price is inside it, what the position holds at the current price, and fees not yet collected.",
    inputSchema: { address: z.string() },
  },
  async ({ address }) => {
    if (!isAddress(address)) return fail("address must be an address.");
    try {
      return out(await readLpPositions(client, getAddress(address)));
    } catch (e) {
      return fail(`Chain read failed: ${(e as Error).message.slice(0, 200)}`);
    }
  },
);

server.registerTool(
  "prepare_lp_action",
  {
    description:
      "Unsigned transaction for the owner of a Uniswap position: collect fees, or remove a share of the liquidity (100 closes the position) with minimums from slippageBps. Built from a fresh read and simulated from the owner. To open a position, build a workflow with an addLiquidity step and use prepare_execution.",
    inputSchema: {
      user: z.string(),
      protocolId: z.enum(["uniswap-v3", "uniswap-v4"]),
      tokenId: z.string().regex(/^\d+$/),
      action: z.enum(["collect", "remove"]),
      pct: z.number().int().min(1).max(100).default(100),
      slippageBps: z.number().int().min(1).max(1000).default(50),
    },
  },
  async ({ user, protocolId, tokenId, action, pct, slippageBps }) => {
    if (!isAddress(user)) return fail("user must be the position's owner.");
    try {
      const u = getAddress(user);
      const pos = (await readLpPositions(client, u)).positions.find((p) => p.protocolId === protocolId && p.tokenId === tokenId);
      if (!pos) return out({ ok: false, reason: "This wallet holds no such open position." });
      const block = await client.getBlock();
      const txs = lpActionTxs(pos, action === "collect" ? { kind: "collect" } : { kind: "remove", pct }, u, block.timestamp + 1200n, slippageBps);
      const sims = await Promise.all(txs.map((t) => client.estimateGas({ account: u, to: t.to, data: t.data, value: t.value }).then(() => ({ ok: true }), (e) => ({ ok: false, error: String((e as Error).message).split("\n")[0] }))));
      if (!sims.every((x) => x.ok)) return out({ ok: false, reason: "Simulation did not pass. Do not send.", simulation: sims });
      return out({ ok: true, position: pos, transactions: unsignedTxs(u, txs) });
    } catch (e) {
      return fail(`Could not prepare: ${(e as Error).message.slice(0, 200)}`);
    }
  },
);

server.registerTool(
  "list_adapters",
  { description: "Registered adapters with tier (community, tested, maintained), version, actions and constraints.", inputSchema: {} },
  async () => out(adapters().map(({ spec, tier }) => ({ id: spec.id, protocolId: spec.protocolId, name: spec.name, version: spec.version, actions: spec.actions, constraints: spec.constraints, tier, onRouter: !!deployment?.adapters[spec.id] }))),
);

await server.connect(new StdioServerTransport());
console.error(`[netrona-mcp] ready · registry block ${registry.block} · ${registry.markets.length} markets · router ${deployment ? deployment.router : "not deployed (stepwise)"}`);
