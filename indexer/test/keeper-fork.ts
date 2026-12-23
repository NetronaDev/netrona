/**
 * Keeper test on a fork: `pnpm test:keeper-fork` (needs Foundry's anvil). Two identical "buy lower" orders, one from a
 * wallet with Netrona Pass and one without. Once the price is reached the Pass order must fill within 15 seconds, the
 * other within 70, each exactly once, by the real keeper.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseAbiItem, parseEther, parseUnits } from "viem";
import { ADDR, PASS_NTR } from "@netrona/sdk";
import deploymentJson from "../../sdk/data/deployment.4663.json" with { type: "json" };
import { RPC, buyLowerOrder, chain, dep, giveNtr, newWallet, quote, sellWeth, startFork, stopFork, usdgOf } from "./fork";

const AMOUNT = parseUnits("25", 6);
const LIMIT_SEC = { pass: 15, standard: 70 };
const step = (m: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let keeper: ReturnType<typeof spawn> | undefined;
let out = "";

try {
  step("starting the fork");
  await startFork();
  const [pass, standard, mover, runner] = [await newWallet(), await newWallet(), await newWallet("20000"), await newWallet()];
  await giveNtr(pass.address, PASS_NTR);
  for (const w of [pass, standard]) await sellWeth(w, parseEther("0.05"));
  assert((await usdgOf(pass.address)) >= AMOUNT && (await usdgOf(standard.address)) >= AMOUNT, "test wallets got no USDG");

  // 0.5% more WETH than the route gives now: not reached until the price falls
  const floor = ((await quote(ADDR.USDG, ADDR.WETH, AMOUNT)) * 1005n) / 1000n;
  const ids = { pass: await buyLowerOrder(pass, AMOUNT, floor), standard: await buyLowerOrder(standard, AMOUNT, floor) };
  step(`orders #${ids.pass} (Pass) and #${ids.standard} (standard) are waiting`);

  // only the order runner: the other keeper jobs would act on the fork's real positions
  const { positionGuard: _g, yieldRotator: _r, feeBurner: _f, ...deployment } = deploymentJson as Record<string, unknown>;
  const file = join(tmpdir(), "netrona-keeper-fork.json");
  writeFileSync(file, JSON.stringify(deployment));
  keeper = spawn(process.execPath, ["--import", "tsx", "src/keeper.ts", "--watch"], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: { ...process.env, RPC_URLS: RPC, KEEPER_PRIVATE_KEY: runner.key, NETRONA_DEPLOYMENT_FILE: file, KEEPER_INTERVAL_SEC: "60", NETRONA_NETWORK: "mainnet" },
  });
  keeper.stdout!.on("data", (d) => (out += d));
  keeper.stderr!.on("data", (d) => (out += d));
  for (let i = 0; !out.includes("at their price"); i++) {
    assert(i < 120 && keeper.exitCode === null, "the keeper did not finish a first pass");
    await wait(1000);
  }
  step("keeper has made its first pass, nothing filled");

  const from = (await chain.getBlockNumber({ cacheTime: 0 })) + 1n;
  for (let i = 0; (await quote(ADDR.USDG, ADDR.WETH, AMOUNT)) < floor; i++) {
    assert(i < 80, "the price did not reach the order");
    await sellWeth(mover, parseEther("25"));
  }
  const reached = Date.now();
  step("price reached");

  const event = parseAbiItem("event RuleRun(uint256 indexed id, address indexed caller, uint32 run, uint256 amountIn, uint256 amountOut)");
  const filled = new Map<bigint, number>();
  while (filled.size < 2 && Date.now() - reached < (LIMIT_SEC.standard + 10) * 1000) {
    for (const l of await chain.getLogs({ address: dep.automation!, event, fromBlock: from, toBlock: await chain.getBlockNumber({ cacheTime: 0 }) })) {
      if (!filled.has(l.args.id!)) {
        filled.set(l.args.id!, (Date.now() - reached) / 1000);
        step(`order #${l.args.id} filled after ${filled.get(l.args.id!)!.toFixed(1)} s`);
      }
    }
    await wait(500);
  }
  assert((filled.get(ids.pass) ?? Infinity) <= LIMIT_SEC.pass, `Pass order: not filled within ${LIMIT_SEC.pass} s`);
  assert((filled.get(ids.standard) ?? Infinity) <= LIMIT_SEC.standard, `standard order: not filled within ${LIMIT_SEC.standard} s`);

  await wait(12_000); // one more Pass lane round must not run anything again
  const runs = await chain.getLogs({ address: dep.automation!, event, fromBlock: from, toBlock: await chain.getBlockNumber({ cacheTime: 0 }) });
  for (const id of Object.values(ids)) assert.equal(runs.filter((l) => l.args.id === id).length, 1, `order #${id} did not run exactly once`);
  step("passed: each order ran once, inside its time");
} catch (e) {
  console.error(e);
  console.error("keeper output:\n" + out);
  process.exitCode = 1;
} finally {
  keeper?.kill();
  stopFork();
}
