import type { AdapterSpec } from "./types";
import type { Market } from "../types";
import { uniswapV3Adapter } from "./uniswapV3";
import { erc4626Adapter } from "./erc4626";
import { morphoBlueAdapter } from "./morphoBlue";
import { uniswapV4Adapter } from "./uniswapV4";
import { uniswapV4PonsAdapter, uniswapV4PonsV2Adapter } from "./uniswapV4Pons";
import { orbioExchangeAdapter } from "./orbioExchange";
import { deltaAdapter } from "./delta";
import { priorsAdapter } from "./priors";
import { texelAdapter } from "./texel";
import { blendAdapter } from "./blend";
import { uniswapV4IndexAdapter } from "./uniswapV4Index";

export type { AdapterSpec, DirectParams, DirectTx, AdapterConstraints, RouterLeg } from "./types";
export { uniswapV3Adapter, uniswapV4Adapter, uniswapV4PonsAdapter, uniswapV4PonsV2Adapter, orbioExchangeAdapter, erc4626Adapter, morphoBlueAdapter, deltaAdapter, priorsAdapter, texelAdapter, blendAdapter, uniswapV4IndexAdapter };
export { BLEND_BASKETS, blendPoolKey, isBlendBasket, quoteBlendSell } from "./blend";
export { PRIORS_EARLY_EXIT_BPS, PRIORS_MIN_HOLD, PRIORS_NAME, priorsMarket } from "./priors";
export { TEXEL_MAX_USDG, TEXEL_MIN_USDG, TEXEL_NAME, texelMarket } from "./texel";
export { readPriorsLend, priorsWithdrawTxs, type PriorsLend } from "./priorsPositions";
export { deltaFullRangeAmounts, deltaLiquidityFor, deltaRatioAmounts, deltaSharesFor, deltaSwapAmount, deltaVaultName } from "./delta";
export { deltaClaimTxs, deltaExitTxs, readDeltaStakes, type DeltaStake } from "./deltaStakes";
export { v4Blocker, V4_MAX_FEE, isPonsPool, ponsHookOf, isIndexPool } from "./uniswapV4";
export { marketParamsOf, morphoWithdrawSupplyTxs, morphoClosePositionTxs, type MarketParams, type WalletTx } from "./morphoBlue";

/**
 * Adapter registry. Adding a protocol = one new file + one line here (+ its Solidity twin for atomic mode).
 * Tier tells users who maintains it, without rating the underlying protocol.
 */
export type AdapterTier = "maintained" | "tested" | "community";
export type RegisteredAdapter = { spec: AdapterSpec; tier: AdapterTier; onchainKey: string };

const REGISTRY: RegisteredAdapter[] = [
  { spec: uniswapV3Adapter, tier: "maintained", onchainKey: "uniswapV3Adapter" },
  // before the plain V4 adapter: the first adapter that supports a market owns it
  { spec: uniswapV4PonsAdapter, tier: "maintained", onchainKey: "uniswapV4PonsAdapter" },
  { spec: uniswapV4PonsV2Adapter, tier: "maintained", onchainKey: "uniswapV4PonsV2Adapter" },
  // wallet only: no on-chain adapter for the $INDEX hook
  { spec: uniswapV4IndexAdapter, tier: "tested", onchainKey: "" },
  { spec: orbioExchangeAdapter, tier: "maintained", onchainKey: "orbioExchangeAdapter" },
  { spec: uniswapV4Adapter, tier: "maintained", onchainKey: "uniswapV4Adapter" },
  { spec: erc4626Adapter, tier: "maintained", onchainKey: "erc4626Adapter" },
  { spec: morphoBlueAdapter, tier: "maintained", onchainKey: "morphoBlueAdapter" },
  // fork tests pass (contracts/test/ForkDelta.t.sol); Delta publishes no source, so it is not "maintained"
  { spec: deltaAdapter, tier: "tested", onchainKey: "deltaVaultAdapter" },
  // fork tests pass (contracts/test/ForkPriors.t.sol) against the verified CreditPoolV2
  { spec: priorsAdapter, tier: "tested", onchainKey: "priorsPoolAdapter" },
  // wallet only: Texel credits the sender of the USDG, so there is no on-chain adapter
  { spec: texelAdapter, tier: "tested", onchainKey: "" },
  // wallet only: BlendRouter mints and redeems for the sender, and there is no on-chain adapter
  { spec: blendAdapter, tier: "tested", onchainKey: "" },
];

export const adapters = (): RegisteredAdapter[] => REGISTRY;
export const adapterById = (id: string): AdapterSpec | undefined => REGISTRY.find((a) => a.spec.id === id)?.spec;
export const adapterForMarket = (m: Market): AdapterSpec | undefined => REGISTRY.find((a) => a.spec.supportsMarket(m))?.spec;

/** Register an adapter at runtime (SDK users, tests). Community adapters never reach the default router. */
export function registerAdapter(spec: AdapterSpec, tier: AdapterTier = "community"): void {
  if (REGISTRY.some((a) => a.spec.id === spec.id)) throw new Error(`Adapter ${spec.id} is already registered`);
  REGISTRY.push({ spec, tier, onchainKey: "" });
}
