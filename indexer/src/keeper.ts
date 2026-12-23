/**
 * Keeper for the Netrona automation layer. Each pass it:
 *   - runs due NetronaAutomation rules: per owner the oldest open rules first, one for every wallet and one more per
 *     200,000 NTR held, each worth at least ORDER_MIN_USD per run; between two passes the rules of wallets with
 *     Netrona Pass (1,000,000 NTR held) are checked again every ORDER_CHECK_SEC.pass seconds,
 *   - runs NetronaPositionGuard guards whose position is at or above its trigger LTV,
 *   - records a daily NetronaYieldRotator checkpoint for every curated vault,
 *   - rotates a NetronaYieldRotator rule into the curated vault that beats its current vault by the owner's minimum gap,
 *   - turns router fees held by NetronaFeeBurner into NTR and burns it, once a token's balance is worth BURN_MIN_USD.
 * Guards, checkpoints and rotations never depend on an NTR balance.
 * Every call is simulated first and sent only when the simulation passes.
 * A keeper has no special power: each contract checks the owner's limits itself (route, schedule, budget, minimum
 * output, trigger, cooldown, gas price ceiling, loss limit) and pays the owner; a keeper only pays gas.
 *
 *   pnpm keeper            one pass
 *   pnpm keeper --watch    every KEEPER_INTERVAL_SEC (default 60), counted from the start of a pass
 *
 * Env: KEEPER_PRIVATE_KEY (a dedicated wallet with a little ETH for gas), RPC_URLS, NETRONA_NETWORK=testnet for 46630,
 * KEEPER_ORDER_SLOTS=0 to run every rule whatever its owner holds, BURN_MIN_USD (default 25) and BURN_MAX_USD (default 100).
 * The key is read from env only and never printed.
 */
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createWalletClient, erc20Abi, erc4626Abi, formatUnits, getAddress, http, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  ADDR,
  CHAIN_ID,
  CORE_TOKENS,
  CURATED_VAULTS,
  IS_TESTNET,
  NTR_UNIT,
  ORDER_CHECK_SEC,
  assignSlots,
  buildGraph,
  createNetronaClient,
  feeBurnerAbi,
  isDue,
  isNative,
  netronaAutomationAbi,
  orderMinUsd,
  orderValueUsd,
  parseDeployment,
  parseFeatureContracts,
  parseNtrContracts,
  passRules,
  planWorkflow,
  positionGuardAbi,
  readEthUsd,
  readNtrBalances,
  readRules,
  robinhood,
  ruleStepsFromPlan,
  stableUsd,
  yieldRotatorAbi,
  type Registry,
  type Rule,
} from "@netrona/sdk";

const here = dirname(fileURLToPath(import.meta.url));
const log = (m: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);
const urls = (process.env.RPC_URLS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const key = process.env.KEEPER_PRIVATE_KEY as Hex | undefined;
if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) {
  console.error("KEEPER_PRIVATE_KEY is not set (a 0x-prefixed private key of a wallet that only pays gas).");
  process.exit(1);
}
const raw = JSON.parse(await readFile(process.env.NETRONA_DEPLOYMENT_FILE || resolve(here, `../../sdk/data/deployment.${CHAIN_ID}.json`), "utf8"));
const dep = parseDeployment(raw);
const fc = parseFeatureContracts(raw);
const nc = parseNtrContracts(raw);
if (!dep?.automation && !fc.positionGuard && !fc.yieldRotator && !nc.feeBurner) {
  // Nothing to run yet on this network; a scheduled job should not fail for it.
  console.log(`No Netrona automation contracts are deployed on chain ${CHAIN_ID}; nothing to run.`);
  process.exit(0);
}
const client = createNetronaClient(urls, { patient: true });
const account = privateKeyToAccount(key);
const wallet = createWalletClient({ account, chain: robinhood, transport: http(urls[0] ?? robinhood.rpcUrls.default.http[0]) });

const DAY = 86_400;
const reason = (e: unknown) => String((e as { shortMessage?: string }).shortMessage ?? (e as Error).message).split("\n")[0];
const ids = (n: bigint) => Array.from({ length: Number(n) }, (_, i) => BigInt(i + 1));

const SLOTS_ON = process.env.KEEPER_ORDER_SLOTS !== "0" && !!nc.ntr;
/** Runs checked together in one eth_call; a pass starts at a different rule each time, so none is always last. */
const CHECK_BATCH = 20;
let turn = 0;

/**
 * Rules whose run would succeed right now, checked in batches so a book of waiting orders costs a few calls, not one
 * each. Past `until` (milliseconds) no further batch is read: the next pass starts with other rules.
 */
async function runnable(rules: Rule[], until = Infinity): Promise<Rule[]> {
  const out: Rule[] = [];
  for (let i = 0; i < rules.length && Date.now() < until; i += CHECK_BATCH) {
    const part = rules.slice(i, i + CHECK_BATCH);
    const r = await client.multicall({
      allowFailure: true,
      batchSize: 0,
      contracts: part.map((x) => ({ address: dep!.automation!, abi: netronaAutomationAbi, functionName: "run", args: [BigInt(x.id), x.steps] })) as never,
    });
    part.forEach((x, k) => (r as Array<{ status: string }>)[k]!.status === "success" && out.push(x));
  }
  return out;
}

/** Served rules of wallets with Netrona Pass, from the last full pass that could read the rules and the balances. */
let fast: Rule[] = [];
/** A rule that was sent, or is too small to send, waits for the next full pass, which reads its new state from the chain. */
const leaveLane = (rule: Rule) => void (fast = fast.filter((r) => r.id !== rule.id));

async function automationPass(now: number) {
  fast = [];
  if (!dep?.automation) return;
  let rules = await readRules(client, dep);
  if (SLOTS_ON) {
    const open = rules.filter((r) => r.active && now <= r.expiry);
    const held = await readNtrBalances(client, nc.ntr!, open.map((r) => r.owner));
    const { served, waiting } = assignSlots(rules, now, held);
    if (waiting.length) log(`automation: ${waiting.length} rule(s) wait for a slot`);
    rules = served;
    fast = passRules(served, held);
  }
  await runDue(rules, now);
}

/** Checks the rules of Netrona Pass wallets again between two full passes. Costs nothing while there are none. */
async function passLane(until: number) {
  if (fast.length) await runDue(fast, Math.floor(Date.now() / 1000), until);
}

/** Runs every due rule that would succeed now. With `until` set it is the lane between passes and yields to the next one. */
async function runDue(rules: Rule[], now: number, until = Infinity) {
  const due = rules.filter((r) => isDue(r, now));
  if (!due.length) return;
  const start = turn++ % due.length;
  const ready = await runnable([...due.slice(start), ...due.slice(0, start)], until);
  if (until === Infinity) log(`automation: ${due.length} rule(s) due, ${ready.length} at their price`);
  else if (ready.length) log(`pass lane: ${ready.length} of ${due.length} rule(s) at their price`);
  if (!ready.length) return;
  const ethUsd = await readEthUsd(client);
  for (const r of ready) {
    if (Date.now() >= until) return;
    try {
      const usd = IS_TESTNET ? null : await orderValueUsd(client, r, ethUsd);
      if (!IS_TESTNET && (usd === null || usd < orderMinUsd(r.tokenOut))) {
        log(`rule #${r.id} skipped: worth ${usd === null ? "an unknown amount" : `${usd.toFixed(2)} USD`} per run, under the minimum`);
        leaveLane(r);
        continue;
      }
      const { request } = await client.simulateContract({ account, address: dep!.automation!, abi: netronaAutomationAbi, functionName: "run", args: [BigInt(r.id), r.steps] });
      leaveLane(r);
      const hash = await wallet.writeContract(request);
      const rc = await client.waitForTransactionReceipt({ hash });
      log(`rule #${r.id} run ${r.runs + 1}/${r.maxRuns}: ${rc.status} ${hash}`);
    } catch (e) {
      // A run below the owner's minimum, a spent allowance or an empty balance reverts in simulation: skip it.
      log(`rule #${r.id} skipped: ${reason(e)}`);
    }
  }
}

const BURN_MIN_USD = Number(process.env.BURN_MIN_USD ?? 25);
const BURN_MAX_USD = Number(process.env.BURN_MAX_USD ?? 100);
/** The swap into NTR may return this share of its quote at worst. */
const BURN_FLOOR_BPS = 9_700n;
let registry: Registry | undefined;

/** Router fees held by NetronaFeeBurner into NTR, burned in the same transaction. One buy per token and pass, at most BURN_MAX_USD. */
async function burnPass() {
  const address = nc.feeBurner;
  if (!address || !nc.ntr || !dep) return;
  if (getAddress(await client.readContract({ address, abi: feeBurnerAbi, functionName: "operator" })) !== account.address) return;
  const tokens = CORE_TOKENS.filter((t) => !isNative(t.address));
  const held = await client.multicall({ allowFailure: false, contracts: tokens.map((t) => ({ address: t.address, abi: erc20Abi, functionName: "balanceOf", args: [address] }) as const) });
  const ethUsd = await readEthUsd(client);
  for (const [i, t] of tokens.entries()) {
    const balance = held[i]!;
    if (balance === 0n) continue;
    try {
      if (t.address === nc.ntr) {
        if (balance < NTR_UNIT) continue;
        const { request } = await client.simulateContract({ account, address, abi: feeBurnerAbi, functionName: "burnHeld" });
        const hash = await wallet.writeContract(request);
        log(`burned ${formatUnits(balance, 18)} NTR held as fees: ${(await client.waitForTransactionReceipt({ hash })).status} ${hash}`);
        continue;
      }
      registry ??= JSON.parse(await readFile(process.env.NETRONA_REGISTRY_FILE || resolve(here, `../../sdk/data/registry.${CHAIN_ID}.json`), "utf8")) as Registry;
      const graph = buildGraph(registry);
      const plan = (amount: bigint, to: Address) =>
        planWorkflow(
          client,
          registry!,
          { spec: "netrona.workflow/1", name: "Fees", chainId: CHAIN_ID, input: { token: t.address, amount: formatUnits(amount, t.decimals) }, branches: [{ id: "b", shareBps: 10_000, steps: [{ id: "s", action: "swap", tokenOut: to, via: "best" }] }], settings: { slippageBps: 300, deadlineMinutes: 20, mode: "atomic" }, meta: { version: 1 } } as never,
          { user: address, deployment: dep, graph },
        );
      const usd = stableUsd(t.address, balance, ethUsd) ?? stableUsd(ADDR.USDG, (await plan(balance, ADDR.USDG)).branches[0]!.expectedFinal, ethUsd)!;
      if (usd < BURN_MIN_USD) continue;
      const amount = usd > BURN_MAX_USD ? (balance * BigInt(Math.floor((BURN_MAX_USD / usd) * 1e6))) / 1_000_000n : balance;
      const p = await plan(amount, nc.ntr);
      const br = p.branches[0]!;
      const { request } = await client.simulateContract({ account, address, abi: feeBurnerAbi, functionName: "buyAndBurn", args: [t.address, br.amountIn, ruleStepsFromPlan(p, dep), (br.expectedFinal * BURN_FLOOR_BPS) / 10_000n] });
      const hash = await wallet.writeContract(request);
      log(`bought and burned NTR with ${formatUnits(br.amountIn, t.decimals)} ${t.symbol} of fees: ${(await client.waitForTransactionReceipt({ hash })).status} ${hash}`);
    } catch (e) {
      log(`burn from ${t.symbol} skipped: ${reason(e)}`);
    }
  }
}

async function guardPass(now: number) {
  const address = fc.positionGuard;
  if (!address) return;
  const count = await client.readContract({ address, abi: positionGuardAbi, functionName: "guardCount" });
  for (const id of ids(count)) {
    const [, , triggerLtvBps, , cooldown, expiry, lastRun, active] = await client.readContract({ address, abi: positionGuardAbi, functionName: "guards", args: [id] });
    if (!active || now > Number(expiry) || (lastRun > 0n && now < Number(lastRun) + cooldown)) continue;
    let amount: bigint;
    let ltv: bigint;
    try {
      [amount, ltv] = await client.readContract({ address, abi: positionGuardAbi, functionName: "preview", args: [id] });
    } catch {
      continue; // closed position or unreadable market: nothing to protect right now
    }
    if (amount === 0n || ltv < BigInt(triggerLtvBps)) continue;
    try {
      const { request } = await client.simulateContract({ account, address, abi: positionGuardAbi, functionName: "run", args: [id] });
      const hash = await wallet.writeContract(request);
      const rc = await client.waitForTransactionReceipt({ hash });
      log(`guard #${id} run at LTV ${Number(ltv) / 100}%: ${rc.status} ${hash}`);
    } catch (e) {
      log(`guard #${id} skipped: ${reason(e)}`);
    }
  }
}

async function rotatorPass(now: number) {
  const address = fc.yieldRotator;
  if (!address || !fc.curatedList) return;
  const listed = CURATED_VAULTS.vaults.map((v) => getAddress(v.address));
  const onList = await Promise.all(listed.map((v) => client.readContract({ address: fc.curatedList!, abi: curatedListAbi, functionName: "isCurated", args: [v] })));
  const vaults = listed.filter((_, i) => onList[i]);

  // One reading a day per curated vault; the contract ignores a call made less than a day after the last one.
  for (const vault of vaults) {
    try {
      const [, , t1] = await client.readContract({ address, abi: rotatorCheckpointAbi, functionName: "checkpoints", args: [vault] });
      if (t1 !== 0n && now < Number(t1) + DAY) continue;
      const { request } = await client.simulateContract({ account, address, abi: yieldRotatorAbi, functionName: "checkpoint", args: [vault] });
      const hash = await wallet.writeContract(request);
      const rc = await client.waitForTransactionReceipt({ hash });
      log(`checkpoint ${vault}: ${rc.status} ${hash}`);
    } catch (e) {
      log(`checkpoint ${vault} skipped: ${reason(e)}`);
    }
  }

  const count = await client.readContract({ address, abi: yieldRotatorAbi, functionName: "ruleCount" });
  if (count === 0n) return;
  const gasPrice = await client.getGasPrice();
  const assetOf = new Map<Address, Address>();
  for (const v of vaults) {
    try {
      assetOf.set(v, getAddress(await client.readContract({ address: v, abi: erc4626Abi, functionName: "asset" })));
    } catch {
      /* unreadable vault: never a target */
    }
  }
  for (const id of ids(count)) {
    const [, minGapBps, , cooldown, expiry, asset, lastRun, active, current, maxGasPrice] = await client.readContract({ address, abi: yieldRotatorAbi, functionName: "rules", args: [id] });
    if (!active || now > Number(expiry) || (lastRun > 0n && now < Number(lastRun) + cooldown)) continue;
    if (gasPrice > maxGasPrice) continue;
    let best: { to: Address; gap: bigint } | null = null;
    for (const to of vaults) {
      if (to === getAddress(current) || assetOf.get(to) !== getAddress(asset)) continue;
      try {
        const gap = await client.readContract({ address, abi: yieldRotatorAbi, functionName: "gapBps", args: [id, to] });
        if (gap >= BigInt(minGapBps) && (!best || gap > best.gap)) best = { to, gap };
      } catch {
        /* no fresh reading for one side yet */
      }
    }
    if (!best) continue;
    try {
      const { request } = await client.simulateContract({ account, address, abi: yieldRotatorAbi, functionName: "rotate", args: [id, best.to], gasPrice });
      const hash = await wallet.writeContract(request);
      const rc = await client.waitForTransactionReceipt({ hash });
      log(`rotator #${id} to ${best.to} (gap ${best.gap} bps): ${rc.status} ${hash}`);
    } catch (e) {
      log(`rotator #${id} skipped: ${reason(e)}`);
    }
  }
}

const curatedListAbi = [
  { type: "function", name: "isCurated", stateMutability: "view", inputs: [{ name: "vault", type: "address" }], outputs: [{ name: "", type: "bool" }] },
] as const;

const rotatorCheckpointAbi = [
  {
    type: "function",
    name: "checkpoints",
    stateMutability: "view",
    inputs: [{ name: "vault", type: "address" }],
    outputs: [
      { name: "t0", type: "uint64" },
      { name: "p0", type: "uint192" },
      { name: "t1", type: "uint64" },
      { name: "p1", type: "uint192" },
    ],
  },
] as const;

async function pass() {
  const now = Number((await client.getBlock()).timestamp);
  let due = 0;
  for (const [name, run] of [
    ["automation", automationPass],
    ["guard", guardPass],
    ["rotator", rotatorPass],
    ["burn", burnPass],
  ] as const) {
    try {
      await run(now);
      due++;
    } catch (e) {
      log(`${name} pass failed: ${reason(e)}`);
    }
  }
  log(`pass done (${due}/4 parts ran)`);
}

let started = Date.now();
await pass();
if (process.argv.includes("--watch")) {
  // One loop sends everything, so two transactions never race for a nonce.
  const every = Number(process.env.KEEPER_INTERVAL_SEC ?? ORDER_CHECK_SEC.standard) * 1000;
  const lane = ORDER_CHECK_SEC.pass * 1000;
  const sleepUntil = (at: number) => new Promise((res) => setTimeout(res, Math.max(0, at - Date.now())));
  for (;;) {
    // a pass that took longer than the interval still leaves a pause before the next one
    const next = Math.max(started + every, Date.now() + 5_000);
    for (let at = started + lane; at < next; at += lane) {
      if (at < Date.now()) continue;
      await sleepUntil(at);
      await passLane(next).catch((e) => log(`pass lane failed: ${reason(e)}`));
    }
    await sleepUntil(next);
    started = Date.now();
    await pass().catch((e) => log(`pass failed: ${(e as Error).message}`));
  }
}
