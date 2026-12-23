/**
 * The fork behind the browser tests, run by web/e2e/setup.ts: makes a wallet below Netrona Pass and one holding exactly
 * enough for it, prints their addresses as one JSON line, and keeps the fork up until it is told to stop.
 */
import { parseEther } from "viem";
import { PASS_NTR } from "@netrona/sdk";
import { giveNtr, newWallet, startFork, stopFork } from "./fork";

process.on("message", () => {
  stopFork();
  process.exit(0);
});
process.on("disconnect", () => {
  stopFork();
  process.exit(0);
});
await startFork();
const below = await newWallet("1");
const pass = await newWallet("1");
await giveNtr(below.address, parseEther("10000"));
await giveNtr(pass.address, PASS_NTR);
process.send!({ below: below.address, pass: pass.address });
