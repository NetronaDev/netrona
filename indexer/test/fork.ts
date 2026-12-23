/**
 * A local anvil fork of Robinhood Chain for the keeper test and the browser tests: fresh wallets, test balances taken
 * on the fork only, and price orders. Nothing here can reach the real chain: every send goes to 127.0.0.1.
 *
 * FORK_URL picks the upstream. Without it `scripts/rpc-proxy.mjs` is started in front of the public RPC, which serves
 * a forked block's state for only a few minutes: give an archive RPC in FORK_URL for longer runs.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createTestClient, createWalletClient, encodeAbiParameters, encodeFunctionData, http, parseAbi, parseEther, publicActions, type Account, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { ADDR, createRuleTxs, erc20Abi, netronaRouterAbi, parseDeployment, quoterV2Abi, robinhood, swapRouter02Abi } from "@netrona/sdk";
import deploymentJson from "../../sdk/data/deployment.4663.json" with { type: "json" };

export const PORT = Number(process.env.FORK_PORT ?? 8555);
export const RPC = `http://127.0.0.1:${PORT}`;
export const dep = parseDeployment(deploymentJson)!;
export const NTR = (deploymentJson as { ntr: Address }).ntr;
const FEE_TIER = 500;

export const chain = createTestClient({ mode: "anvil", chain: robinhood, transport: http(RPC, { timeout: 120_000, retryCount: 1 }) }).extend(publicActions);

const children: ChildProcess[] = [];
export function stopFork() {
  for (const c of children.splice(0)) c.kill();
}

export async function startFork() {
  let upstream = process.env.FORK_URL;
  if (!upstream) {
    children.push(spawn(process.execPath, [fileURLToPath(new URL("../../scripts/rpc-proxy.mjs", import.meta.url)), "--port", "8556"], { stdio: "ignore" }));
    upstream = "http://127.0.0.1:8556";
    await new Promise((r) => setTimeout(r, 1500));
  }
  children.push(spawn("anvil", ["--fork-url", upstream, "--port", String(PORT), "--chain-id", "4663", "--block-time", "1", "--retries", "10", "--fork-retry-backoff", "1000", "--silent"], { stdio: "ignore" }));
  for (let i = 0; i < 90; i++) {
    try {
      await chain.getBlockNumber({ cacheTime: 0 });
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  throw new Error("anvil did not come up (is Foundry installed and the upstream RPC reachable?)");
}

export async function send(from: Account | Address, tx: { to: Address; data?: Hex; value?: bigint }) {
  const wallet = createWalletClient({ account: from, chain: robinhood, transport: http(RPC, { timeout: 120_000 }) });
  const hash = await wallet.sendTransaction({ to: tx.to, data: tx.data, value: tx.value ?? 0n, gas: 3_000_000n } as never);
  const rc = await chain.waitForTransactionReceipt({ hash, pollingInterval: 250, timeout: 120_000 });
  if (rc.status !== "success") throw new Error(`transaction to ${tx.to} reverted`);
  return rc;
}

/** A new key with ETH: anvil's published accounts carry delegated code on mainnet, so they are not used. */
export async function newWallet(eth = "10") {
  const key = generatePrivateKey();
  const account = privateKeyToAccount(key);
  await chain.setBalance({ address: account.address, value: parseEther(eth) });
  return { key, account, address: account.address };
}

/** NTR for a test wallet, moved on the fork from the Uniswap V4 PoolManager, which holds the pool's share. */
export async function giveNtr(to: Address, amount: bigint) {
  const holder = ADDR.UNI_V4_POOL_MANAGER;
  await chain.impersonateAccount({ address: holder });
  await chain.setBalance({ address: holder, value: parseEther("1") });
  await send(holder, { to: NTR, data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, amount] }) });
  await chain.stopImpersonatingAccount({ address: holder });
}

/** What the order's route returns for `amountIn` now, after the router fee. */
export async function quote(tokenIn: Address, tokenOut: Address, amountIn: bigint): Promise<bigint> {
  const fee = BigInt(await chain.readContract({ address: dep.router, abi: netronaRouterAbi, functionName: "feeBps" }));
  const { result } = await chain.simulateContract({ address: ADDR.UNI_V3_QUOTER_V2, abi: quoterV2Abi, functionName: "quoteExactInputSingle", args: [{ tokenIn, tokenOut, amountIn: amountIn - (amountIn * fee) / 10_000n, fee: FEE_TIER, sqrtPriceLimitX96: 0n }] });
  return result[0];
}

/** Sells WETH (wrapped from the wallet's ETH) for USDG on Uniswap V3. */
export async function sellWeth(from: Awaited<ReturnType<typeof newWallet>>, amount: bigint) {
  await send(from.account, { to: ADDR.UNI_V3_SWAP_ROUTER02, value: amount, data: encodeFunctionData({ abi: swapRouter02Abi, functionName: "exactInputSingle", args: [{ tokenIn: ADDR.WETH, tokenOut: ADDR.USDG, fee: FEE_TIER, recipient: from.address, amountIn: amount, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }] }) });
}

export const usdgOf = (a: Address) => chain.readContract({ address: ADDR.USDG, abi: erc20Abi, functionName: "balanceOf", args: [a] });

/** A "buy lower" order: USDG into WETH once the route returns at least `minOut`. Returns the rule id. */
export async function buyLowerOrder(owner: Awaited<ReturnType<typeof newWallet>>, amountIn: bigint, minOut: bigint): Promise<bigint> {
  const data = encodeAbiParameters([{ type: "uint24" }], [FEE_TIER]);
  const steps = [{ adapter: dep.adapters["uniswap-v3"]!, tokenIn: ADDR.USDG, tokenOut: ADDR.WETH, minOut: 0n, data }];
  const expiry = Number((await chain.getBlock()).timestamp) + 7 * 86_400;
  for (const tx of createRuleTxs(dep, steps, { amountPerRun: amountIn, minOutPerRun: minOut, maxRuns: 1, intervalSeconds: 0, start: 0, expiry }, 0n)) await send(owner.account, tx);
  return chain.readContract({ address: dep.automation!, abi: parseAbi(["function ruleCount() view returns (uint256)"]), functionName: "ruleCount" });
}

