import { getAddress, isAddress, type Address } from "viem";
import { CHAIN_ID } from "./chain";

/** NetronaRouter and on-chain adapters for one network (written by contracts/script/Deploy.s.sol). */
export type Deployment = {
  chainId: number;
  router: Address;
  startBlock?: number;
  /** adapter id (SDK) -> on-chain adapter address */
  adapters: Record<string, Address>;
  /** NetronaRegistry (workflow marketplace, adapter tiers) and the L2 block it was deployed in */
  registry?: Address;
  registryBlock?: number;
  /** NetronaAutomation (scoped rules) and the L2 block it was deployed in */
  automation?: Address;
  automationBlock?: number;
};

/**
 * Parse a deployment file. Returns null when the router is not deployed: the planner then uses stepwise mode,
 * which needs no Netrona contract at all.
 */
export function parseDeployment(raw: unknown): Deployment | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const a = (k: string) => (typeof r[k] === "string" && isAddress(r[k] as string) ? getAddress(r[k] as string) : undefined);
  const router = a("router");
  if (!router) return null;
  const adapters: Record<string, Address> = {};
  const map: Record<string, string> = { "uniswap-v3": "uniswapV3Adapter", "uniswap-v4": "uniswapV4Adapter", "uniswap-v4-pons": "uniswapV4PonsAdapter", "uniswap-v4-pons-v2": "uniswapV4PonsV2Adapter", "orbio-exchange": "orbioExchangeAdapter", erc4626: "erc4626Adapter", "morpho-blue": "morphoBlueAdapter", delta: "deltaVaultAdapter", priors: "priorsPoolAdapter" };
  for (const [id, key] of Object.entries(map)) {
    const v = a(key);
    if (v) adapters[id] = v;
  }
  const n = (k: string) => (r[k] !== undefined && Number.isFinite(Number(r[k])) ? Number(r[k]) : undefined);
  return {
    chainId: Number(r.chainId ?? CHAIN_ID),
    router,
    startBlock: n("startBlock"),
    adapters,
    registry: a("registry"),
    registryBlock: n("registryBlock"),
    automation: a("automation"),
    automationBlock: n("automationBlock"),
  };
}
