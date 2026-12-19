import type { AdapterSpec } from "./types";
import type { Market } from "../types";
import { uniswapV3Adapter } from "./uniswapV3";
import { erc4626Adapter } from "./erc4626";
import { morphoBlueAdapter } from "./morphoBlue";
import { uniswapV4Adapter } from "./uniswapV4";

export type { AdapterSpec, DirectParams, DirectTx, AdapterConstraints } from "./types";
export { uniswapV3Adapter, uniswapV4Adapter, erc4626Adapter, morphoBlueAdapter };
export { v4Blocker, V4_MAX_FEE } from "./uniswapV4";
export { marketParamsOf, morphoWithdrawSupplyTxs, morphoClosePositionTxs, type MarketParams, type WalletTx } from "./morphoBlue";

/**
 * Adapter registry. Adding a protocol = one new file + one line here (+ its Solidity twin for atomic mode).
 * Tier tells users who maintains it, without rating the underlying protocol.
 */
export type AdapterTier = "maintained" | "tested" | "community";
export type RegisteredAdapter = { spec: AdapterSpec; tier: AdapterTier; onchainKey: string };

const REGISTRY: RegisteredAdapter[] = [
  { spec: uniswapV3Adapter, tier: "maintained", onchainKey: "uniswapV3Adapter" },
  { spec: uniswapV4Adapter, tier: "maintained", onchainKey: "uniswapV4Adapter" },
  { spec: erc4626Adapter, tier: "maintained", onchainKey: "erc4626Adapter" },
  { spec: morphoBlueAdapter, tier: "maintained", onchainKey: "morphoBlueAdapter" },
];

export const adapters = (): RegisteredAdapter[] => REGISTRY;
export const adapterById = (id: string): AdapterSpec | undefined => REGISTRY.find((a) => a.spec.id === id)?.spec;
export const adapterForMarket = (m: Market): AdapterSpec | undefined => REGISTRY.find((a) => a.spec.supportsMarket(m))?.spec;

/** Register an adapter at runtime (SDK users, tests). Community adapters never reach the default router. */
export function registerAdapter(spec: AdapterSpec, tier: AdapterTier = "community"): void {
  if (REGISTRY.some((a) => a.spec.id === spec.id)) throw new Error(`Adapter ${spec.id} is already registered`);
  REGISTRY.push({ spec, tier, onchainKey: "" });
}
