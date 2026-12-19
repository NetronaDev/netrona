// Copies contracts/deployments/<chainId>.json (written by Deploy.s.sol) into the SDK, so site, API and MCP use it.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const chainId = process.argv[2] ?? "4663";
const src = new URL(`../contracts/deployments/${chainId}.json`, import.meta.url);
const dst = new URL(`../sdk/data/deployment.${chainId}.json`, import.meta.url);
if (!existsSync(src)) {
  console.error(`No ${src.pathname}. Run the deploy script first.`);
  process.exit(1);
}
const d = JSON.parse(readFileSync(src, "utf8"));
const required = chainId === "46630" ? ["router", "erc4626Adapter", "testDollar", "testVault", "weth"] : ["router", "uniswapV3Adapter", "erc4626Adapter", "morphoBlueAdapter", "uniswapV4Adapter"];
for (const k of required) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(d[k] ?? "")) {
    console.error(`deployment is missing ${k}`);
    process.exit(1);
  }
}
writeFileSync(dst, JSON.stringify({ chainId: Number(chainId), ...d }, null, 2) + "\n");
console.log(`wrote ${dst.pathname}`);
