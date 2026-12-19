import { encodeFunctionData, type Address } from "viem";
import { CHAIN_ID } from "../chain";
import { erc4626Abi } from "../abis";
import type { AdapterSpec } from "./types";
import type { Edge } from "../types";

/**
 * Shared-standard adapter: one implementation serves every ERC-4626 vault (Morpho Vaults V2 today).
 * Deposit = asset -> shares, withdraw = shares -> asset. Vault rules (gates, caps) are respected as they are:
 * a vault that refuses shows up as a failed simulation, never as a bypass.
 */
export const erc4626Adapter: AdapterSpec = {
  id: "erc4626",
  version: "1.0.0",
  protocolId: "morpho-vaults",
  name: "ERC-4626 vaults",
  category: "vault",
  chainId: CHAIN_ID,
  contracts: {},
  actions: ["deposit", "withdraw"],
  supportsMarket: (m) => m.kind === "erc4626-vault",
  edges(m) {
    const asset = m.tokens[0] as Address;
    const vault = m.address!;
    const funded = BigInt(m.state.totalAssets ?? "0") > 0n;
    const base = { adapterId: "erc4626", protocolId: m.protocolId, marketId: m.id } as const;
    const status = funded ? "executable" : "theoretical";
    const reason = funded ? undefined : "Vault holds no assets yet";
    const dep: Edge = { ...base, id: `erc4626:${vault}:deposit`, action: "deposit", tokenIn: asset, tokenOut: vault, label: `Deposit into ${m.name ?? "vault"}`, status, reason };
    const wd: Edge = { ...base, id: `erc4626:${vault}:withdraw`, action: "withdraw", tokenIn: vault, tokenOut: asset, label: `Withdraw from ${m.name ?? "vault"}`, status, reason };
    return [dep, wd];
  },
  async quote(client, edge, m, amountIn) {
    const fn = edge.action === "deposit" ? "previewDeposit" : "previewRedeem";
    const amountOut = await client.readContract({ address: m.address!, abi: erc4626Abi, functionName: fn, args: [amountIn] });
    return { amountOut, note: "Vault preview at the current block" };
  },
  encodeRouterData: () => "0x",
  buildDirect(edge, m, p) {
    if (edge.action === "deposit") {
      return {
        to: m.address!,
        data: encodeFunctionData({ abi: erc4626Abi, functionName: "deposit", args: [p.amountIn, p.user] }),
        value: 0n,
        approval: { token: edge.tokenIn, spender: m.address!, amount: p.amountIn },
      };
    }
    return {
      to: m.address!,
      data: encodeFunctionData({ abi: erc4626Abi, functionName: "redeem", args: [p.amountIn, p.user, p.user] }),
      value: 0n,
    };
  },
  constraints: {
    approvals: "exact",
    simulation: "required",
    maxHops: 1,
    notes: ["Morpho Vault V2 returns 0 from maxDeposit by design; eligibility is checked by simulation.", "Vault gates and caps apply unchanged."],
    errors: {},
  },
  describe: (e, m) => (e.action === "deposit" ? `Deposit into vault ${m.name ?? m.id}` : `Redeem shares of vault ${m.name ?? m.id}`),
};
