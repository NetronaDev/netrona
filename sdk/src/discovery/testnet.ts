import { erc20Abi, getAddress, type Address, type PublicClient } from "viem";
import { ADDR, CHAIN_ID } from "../chain";
import type { Market, Protocol, Registry } from "../types";

const vaultAbi = [
  { type: "function", name: "asset", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "totalAssets", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
] as const;

/**
 * Registry for Robinhood Chain Testnet, read from chain. The mainnet protocols are not deployed there, so the
 * testnet registry holds WETH and the ERC-4626 vaults named in the testnet deploy file (contracts/script/DeployTestnet.s.sol).
 * Each vault is checked on chain: it must have code and its asset must be the testnet dollar.
 */
export async function buildTestnetRegistry(client: PublicClient, vaults: Address[]): Promise<Registry> {
  const block = await client.getBlockNumber();
  const markets: Market[] = [];
  for (const raw of vaults) {
    const v = getAddress(raw);
    const code = await client.getCode({ address: v });
    if (!code || code === "0x") throw new Error(`no contract at ${v}`);
    const [asset, totalAssets, name, symbol, decimals] = await Promise.all([
      client.readContract({ address: v, abi: vaultAbi, functionName: "asset" }),
      client.readContract({ address: v, abi: vaultAbi, functionName: "totalAssets" }),
      client.readContract({ address: v, abi: erc20Abi, functionName: "name" }),
      client.readContract({ address: v, abi: erc20Abi, functionName: "symbol" }),
      client.readContract({ address: v, abi: erc20Abi, functionName: "decimals" }),
    ]);
    if (getAddress(asset) !== ADDR.USDG) throw new Error(`vault ${v} asset ${asset} is not the testnet dollar ${ADDR.USDG}`);
    markets.push({
      id: v,
      protocolId: "test-vaults",
      kind: "erc4626-vault",
      address: v,
      tokens: [ADDR.USDG],
      shareToken: v,
      name,
      symbol,
      decimals,
      params: { standard: "erc4626", family: "netrona-test-vault" },
      state: { totalAssets: totalAssets.toString() },
    });
  }
  const protocols: Protocol[] = [
    {
      id: "test-vaults",
      name: "Netrona Test Vaults",
      category: "vault",
      integration: "supported",
      adapterIds: ["erc4626"],
      actions: ["deposit", "withdraw"],
      contracts: markets.map((m) => ({ address: m.address!, role: "ERC-4626 vault" })),
      indexed: { markets: markets.length },
      metadata: { description: "Plain ERC-4626 vaults on the development dollar, handled by the ERC-4626 plug-in Netrona shares across vaults.", source: "netrona-curated" },
    },
    {
      id: "weth",
      name: "Wrapped Ether",
      category: "wrapper",
      integration: "supported",
      adapterIds: [],
      actions: ["wrap", "unwrap"],
      contracts: [{ address: ADDR.WETH, role: "WETH9" }],
      indexed: { markets: 0 },
      metadata: { description: "ETH in ERC-20 form. When a plan starts or ends in ETH, Netrona wraps or unwraps it along the way.", source: "netrona-curated" },
    },
  ];
  return { chainId: CHAIN_ID, generatedAt: new Date().toISOString(), block: Number(block), protocols, markets, discovered: [], stats: { testVaults: markets.length } };
}
