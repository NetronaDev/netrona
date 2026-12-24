import "server-only";
import { getAddress, type Address, type Hex } from "viem";
import { ADDR, CORE_TOKENS, isCuratedVault, marketLabel, type Registry } from "@netrona/sdk";
import { deploymentFile } from "./features";

/** ERC-20 tokens whose approvals Netrona reads: the listed tokens and the curated vault shares. */
export function approvalTokens(reg: Registry): Array<{ address: Address; symbol: string; decimals: number }> {
  return [
    ...CORE_TOKENS.filter((t) => t.kind !== "native").map((t) => ({ address: t.address, symbol: t.symbol, decimals: t.decimals })),
    ...reg.markets.filter((m) => m.kind === "erc4626-vault" && m.address && isCuratedVault(m.address)).map((m) => ({ address: m.address!, symbol: `${m.symbol ?? "vault"} shares`, decimals: m.decimals ?? 18 })),
  ];
}

/** "positionGuard" reads "Position Guard". */
const words = (key: string) => key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase()).replace(/ ([a-z])/g, (_, c: string) => ` ${c.toUpperCase()}`);

const PROTOCOL_CONTRACTS: Array<[keyof typeof ADDR, string]> = [
  ["PERMIT2", "Permit2"],
  ["MORPHO_BLUE", "Morpho Blue"],
  ["UNI_V3_SWAP_ROUTER02", "Uniswap V3 router"],
  ["UNI_UNIVERSAL_ROUTER", "Uniswap Universal Router"],
  ["UNI_V3_POSITION_MANAGER", "Uniswap V3 positions"],
  ["UNI_V4_POSITION_MANAGER", "Uniswap V4 positions"],
  ["ORBIO_EXCHANGE", "Orbio exchange"],
];

/** Names for contracts Netrona can vouch for: its own deployment, the chain's protocol contracts and indexed vaults. */
export function contractNames(reg: Registry): Map<string, string> {
  const names = new Map<string, string>();
  for (const [key, name] of PROTOCOL_CONTRACTS) names.set(ADDR[key].toLowerCase(), name);
  for (const m of reg.markets) if (m.kind === "erc4626-vault" && m.address) names.set(m.address.toLowerCase(), marketLabel(reg, m));
  for (const [key, a] of Object.entries((deploymentFile() ?? {}) as Record<string, unknown>)) {
    if (typeof a === "string" && /^0x[0-9a-fA-F]{40}$/.test(a) && !["owner", "feeRecipient", "ntr", "weth", "testDollar"].includes(key)) names.set(a.toLowerCase(), `Netrona ${words(key)}`);
  }
  return names;
}

/** Spenders asked about directly: Netrona's and the protocols' contracts for every token, each vault for its own asset. */
export function knownApprovals(reg: Registry, tokens: Address[]): Array<{ token: Address; spender: Address }> {
  const vaults = new Set(reg.markets.filter((m) => m.kind === "erc4626-vault" && m.address).map((m) => m.address!.toLowerCase()));
  const spenders = [...contractNames(reg).keys()].filter((a) => !vaults.has(a)) as Address[];
  const listed = new Set(tokens.map((t) => t.toLowerCase()));
  return [
    ...tokens.flatMap((token) => spenders.map((spender) => ({ token, spender }))),
    ...reg.markets.filter((m) => m.kind === "erc4626-vault" && m.address && m.tokens[0] && listed.has(m.tokens[0].toLowerCase())).map((m) => ({ token: m.tokens[0]!, spender: m.address! })),
  ];
}

export function earningSources(reg: Registry) {
  return {
    vaults: reg.markets.filter((m) => m.kind === "erc4626-vault" && m.address && m.tokens[0]).map((m) => ({ address: getAddress(m.address!), asset: getAddress(m.tokens[0]!) })),
    markets: reg.markets.filter((m) => m.kind === "morpho-market" && m.tokens[0]).map((m) => ({ id: m.id as Hex, loanToken: getAddress(m.tokens[0]!) })),
  };
}
