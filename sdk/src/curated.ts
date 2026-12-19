import mainnetList from "../data/curated-vaults.4663.json";
import testnetList from "../data/curated-vaults.46630.json";
import { IS_TESTNET } from "./chain";

/**
 * Netrona's curated vault list, written by `pnpm --filter @netrona/indexer curate` from Morpho's curator
 * registry and chain reads: known curator, minimum age, minimum assets and a non-zero timelock on the curator calls that could
 * move depositors' assets. Only these vaults can be used in a workflow: the composer, share
 * links, the public API and the MCP server refuse the rest. Other vaults stay in the registry as "discovered", with no action.
 */
export type CuratedVault = { address: string; name?: string; curator: string };
export type CuratedList = { chainId: number; checkedAt: string; checkedBlock: number; criteria: Record<string, unknown>; vaults: CuratedVault[] };

export const CURATED_VAULTS = (IS_TESTNET ? testnetList : mainnetList) as CuratedList;
const curated = new Set(CURATED_VAULTS.vaults.map((v) => v.address.toLowerCase()));

/** True when the vault is on Netrona's curated list for this network. */
export function isCuratedVault(address: string | undefined): boolean {
  return !!address && curated.has(address.toLowerCase());
}

/** Curator name for a curated vault (from Morpho's curator registry), or null. */
export function vaultCurator(address: string | undefined): string | null {
  if (!address) return null;
  return CURATED_VAULTS.vaults.find((v) => v.address.toLowerCase() === address.toLowerCase())?.curator ?? null;
}
