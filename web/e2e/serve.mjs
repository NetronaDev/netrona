// The site the browser tests run against: a production build with every live feature on, then `next start` reading
// from the local fork. The build itself does not use the fork, which does not exist yet at that point.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

const cwd = fileURLToPath(new URL("..", import.meta.url));
const [port, rpc] = process.argv.slice(2);
const env = { ...process.env, NETRONA_KEY_SECRET: randomBytes(32).toString("hex") };
for (const f of ["AUTOMATION", "MARKETPLACE", "NTR", "POSITION_GUARD", "STRATEGY_VAULTS", "TIME_MACHINE", "YIELD_ROTATOR", "UNISWAP_V4"]) env[`NEXT_PUBLIC_FEATURE_${f}`] = "1";

if (!process.env.E2E_SKIP_BUILD) {
  const built = spawnSync("pnpm exec next build", { cwd, env, shell: true, stdio: "inherit" });
  if (built.status !== 0) process.exit(built.status ?? 1);
}
const next = fileURLToPath(new URL("../node_modules/next/dist/bin/next", import.meta.url));
const server = spawn(process.execPath, [next, "start", "-p", port], { cwd, env: { ...env, RPC_URLS: rpc }, stdio: "inherit" });
server.on("exit", (code) => process.exit(code ?? 0));
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => server.kill());
