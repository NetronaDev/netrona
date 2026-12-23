import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

/** Starts the fork in its own process (indexer/test/browser-fork.ts, run by tsx) and hands the wallets to the tests. */
export default async function setup() {
  const fork = spawn(process.execPath, ["--import", "tsx", "test/browser-fork.ts"], { cwd: fileURLToPath(new URL("../../indexer", import.meta.url)), stdio: ["ignore", "inherit", "inherit", "ipc"] });
  const wallets = await new Promise<{ below: string; pass: string }>((resolve, reject) => {
    fork.once("message", (m) => resolve(m as { below: string; pass: string }));
    fork.once("exit", (code) => reject(new Error(`the fork stopped with code ${code}`)));
  });
  process.env.E2E_BELOW = wallets.below;
  process.env.E2E_PASS = wallets.pass;
  return async () => {
    const gone = new Promise((r) => fork.once("exit", r));
    fork.send("stop");
    await gone;
  };
}
