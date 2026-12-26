import mainnetList from "../data/curated-vaults.4663.json";
import testnetList from "../data/curated-vaults.46630.json";
import type { Address } from "viem";
import { isBlendBasket } from "./adapters/blend";
import { IS_TESTNET } from "./chain";

/**
 * Netrona's curated vault list, written by `pnpm --filter @netrona/indexer curate` from Morpho's curator
 * registry and chain reads: known curator, minimum age, minimum assets and a non-zero timelock on the curator calls that could
 * move depositors' assets. Workflows accept these vaults and the partner vaults below: the composer, share
 * links, the public API and the MCP server refuse the rest. Other vaults stay in the registry as "discovered", with no action.
 * Yield Rotator, Strategy Vaults, Say it and Time Machine use the curated list alone.
 */
export type CuratedVault = { address: string; name?: string; curator: string };
export type CuratedList = { chainId: number; checkedAt: string; checkedBlock: number; criteria: Record<string, unknown>; vaults: CuratedVault[] };

export const CURATED_VAULTS = (IS_TESTNET ? testnetList : mainnetList) as CuratedList;
const curated = new Set(CURATED_VAULTS.vaults.map((v) => v.address.toLowerCase()));

/** True when the vault is on Netrona's curated list for this network. */
export function isCuratedVault(address: string | undefined): boolean {
  return !!address && curated.has(address.toLowerCase());
}

/**
 * Vaults of integrated partners, open for deposit and withdraw in workflows without being on the curated list.
 * Longbow (longbow.finance): Core and Frontier USDG, Morpho Vaults V2 with no gates and a 3 day timelock on new adapters.
 */
export const PARTNER_VAULTS: ReadonlyArray<{ address: Address; partner: string }> = IS_TESTNET
  ? []
  : [
      { address: "0x026df18fbd2A7639089D0a16293383ec687A5Ca1", partner: "Longbow" },
      { address: "0x65dC90cd3a0BCDE967c8AE6019d6790b616E78F7", partner: "Longbow" },
    ];
const partnerVaults = new Set(PARTNER_VAULTS.map((v) => v.address.toLowerCase()));

/** True when a workflow may deposit into or withdraw from the vault: on the curated list, a partner vault, or a listed Blend basket. */
export function isWorkflowVault(address: string | undefined): boolean {
  return isCuratedVault(address) || (!!address && partnerVaults.has(address.toLowerCase())) || (!IS_TESTNET && isBlendBasket(address));
}

/** Curator name for a curated vault (from Morpho's curator registry), or null. */
export function vaultCurator(address: string | undefined): string | null {
  if (!address) return null;
  return CURATED_VAULTS.vaults.find((v) => v.address.toLowerCase() === address.toLowerCase())?.curator ?? null;
}
