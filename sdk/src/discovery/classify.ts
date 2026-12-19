import { getAddress, type Address, type PublicClient } from "viem";
import { erc165Abi, erc20Abi, erc4626Abi, uniV3PoolAbi } from "../abis";
import { ADDR } from "../chain";
import { safeName, safeSymbol } from "../tokens";
import type { DiscoveredContract } from "../types";
import { readVaultVerdict } from "./families";

const EIP1967_IMPL = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc" as const;
const EIP1967_BEACON = "0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50" as const;

const slotAddr = (v: string | undefined) => {
  if (!v || /^0x0*$/.test(v)) return undefined;
  return getAddress(`0x${v.slice(-40)}`);
};

/**
 * Interface probes for an unknown contract. Read-only, allowFailure, nothing trusted from its strings beyond
 * sanitised labels. Unknown contracts stay "unsupported" until an adapter can interpret them.
 */
export async function classifyContract(client: PublicClient, address: Address, block: number): Promise<DiscoveredContract> {
  const c = { address, allowFailure: true } as const;
  const r = await client.multicall({
    contracts: [
      { ...c, abi: erc20Abi, functionName: "symbol" },
      { ...c, abi: erc20Abi, functionName: "decimals" },
      { ...c, abi: erc20Abi, functionName: "totalSupply" },
      { ...c, abi: erc20Abi, functionName: "name" },
      { ...c, abi: erc165Abi, functionName: "supportsInterface", args: ["0x80ac58cd"] },
      { ...c, abi: erc165Abi, functionName: "supportsInterface", args: ["0xd9b67a26"] },
      { ...c, abi: erc4626Abi, functionName: "asset" },
      { ...c, abi: uniV3PoolAbi, functionName: "token0" },
      { ...c, abi: uniV3PoolAbi, functionName: "fee" },
    ],
  });
  const [impl, beacon] = await Promise.all([
    client.getStorageAt({ address, slot: EIP1967_IMPL }).catch(() => undefined),
    client.getStorageAt({ address, slot: EIP1967_BEACON }).catch(() => undefined),
  ]);
  const ok = (i: number) => r[i]!.status === "success";
  const interfaces: string[] = [];
  if (ok(0) && ok(1) && ok(2)) interfaces.push("erc20");
  if (ok(4) && r[4]!.result === true) interfaces.push("erc721");
  if (ok(5) && r[5]!.result === true) interfaces.push("erc1155");
  if (ok(6)) interfaces.push("erc4626");
  if (ok(7) && ok(8)) interfaces.push("pool-v3-like");
  const implementation = slotAddr(impl);
  const beaconAddr = slotAddr(beacon);
  if (implementation) interfaces.push("eip1967-proxy");
  if (beaconAddr) interfaces.push("eip1967-beacon-proxy");

  // answering asset() is not enough to be a vault: the ERC-4626 reads must all work (families.ts)
  const family = interfaces.includes("erc4626") ? await readVaultVerdict(client, address).catch(() => undefined) : undefined;
  const isVault = family?.confidence === "compatible" || family?.confidence === "exact";
  if (family && !isVault) interfaces.splice(interfaces.indexOf("erc4626"), 1, "asset()-only");

  let classification = "unknown";
  if (beaconAddr && beaconAddr === ADDR.STOCK_TOKEN_REGISTRY) classification = "stock-token";
  else if (isVault) classification = "vault";
  else if (interfaces.includes("pool-v3-like")) classification = "liquidity-pool";
  else if (interfaces.includes("erc721")) classification = "nft-collection";
  else if (interfaces.includes("erc1155")) classification = "multi-token";
  else if (interfaces.includes("erc20")) classification = "token";
  else if (implementation || beaconAddr) classification = "proxy";

  return {
    address,
    block,
    ...(family && isVault ? { family } : {}),
    interfaces,
    classification,
    supported: false, // only registry markets built by factory scanners get adapters
    implementation: implementation ?? beaconAddr,
    symbol: ok(0) ? safeSymbol(r[0]!.result as string, address) : undefined,
    name: ok(3) ? safeName(r[3]!.result as string, "") || undefined : undefined,
  };
}
