/**
 * Keeper for NetronaAutomation: finds rules that are due, simulates each run, and sends the ones that pass.
 * A keeper has no special power. The contract checks the route, the schedule, the budget and the minimum output,
 * and pays the rule's owner; a keeper only pays gas. Anyone can run this, and users can press Run now themselves.
 *
 *   pnpm keeper            one pass
 *   pnpm keeper --watch    every KEEPER_INTERVAL_SEC (default 60)
 *
 * Env: KEEPER_PRIVATE_KEY (a dedicated wallet with a little ETH for gas), RPC_URLS, NETRONA_NETWORK=testnet for 46630.
 * The key is read from env only and never printed.
 */
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createWalletClient, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { CHAIN_ID, createNetronaClient, isDue, netronaAutomationAbi, parseDeployment, readRules, robinhood } from "@netrona/sdk";

const here = dirname(fileURLToPath(import.meta.url));
const log = (m: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);
const urls = (process.env.RPC_URLS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const key = process.env.KEEPER_PRIVATE_KEY as Hex | undefined;
if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) {
  console.error("KEEPER_PRIVATE_KEY is not set (a 0x-prefixed private key of a wallet that only pays gas).");
  process.exit(1);
}
const dep = parseDeployment(JSON.parse(await readFile(resolve(here, `../../sdk/data/deployment.${CHAIN_ID}.json`), "utf8")));
if (!dep?.automation) {
  // Nothing to run yet on this network; a scheduled job should not fail for it.
  console.log(`Netrona Automation is not deployed on chain ${CHAIN_ID}; nothing to run.`);
  process.exit(0);
}
const client = createNetronaClient(urls, { patient: true });
const account = privateKeyToAccount(key);
const wallet = createWalletClient({ account, chain: robinhood, transport: http(urls[0] ?? robinhood.rpcUrls.default.http[0]) });

async function pass() {
  const now = Number((await client.getBlock()).timestamp);
  const due = (await readRules(client, dep!)).filter((r) => isDue(r, now));
  log(`${due.length} rule(s) due`);
  for (const r of due) {
    try {
      const { request } = await client.simulateContract({ account, address: dep!.automation!, abi: netronaAutomationAbi, functionName: "run", args: [BigInt(r.id), r.steps] });
      const hash = await wallet.writeContract(request);
      const rc = await client.waitForTransactionReceipt({ hash });
      log(`rule #${r.id} run ${r.runs + 1}/${r.maxRuns}: ${rc.status} ${hash}`);
    } catch (e) {
      // A run below the owner's minimum, a spent allowance or an empty balance reverts in simulation: skip it.
      const m = String((e as { shortMessage?: string }).shortMessage ?? (e as Error).message).split("\n")[0];
      log(`rule #${r.id} skipped: ${m}`);
    }
  }
}

await pass();
if (process.argv.includes("--watch")) {
  const every = Number(process.env.KEEPER_INTERVAL_SEC ?? 60) * 1000;
  for (;;) {
    await new Promise((res) => setTimeout(res, every));
    await pass().catch((e) => log(`pass failed: ${(e as Error).message}`));
  }
}
