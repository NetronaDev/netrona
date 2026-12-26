import { defineChain, getAddress, zeroAddress, type Address, type Chain } from "viem";

import testnetDeployment from "../data/deployment.46630.json";

/** Netrona test dollar on Robinhood Chain Testnet (synced from contracts/deployments/46630.json). Zero until deployed. */
const TESTNET_TEST_DOLLAR: string = (testnetDeployment as { testDollar?: string }).testDollar ?? "0x0000000000000000000000000000000000000000";

/**
 * Network profile. NEXT_PUBLIC_NETRONA_NETWORK (web, inlined at build) or NETRONA_NETWORK (node) = "testnet" selects
 * Robinhood Chain Testnet (46630); anything else is mainnet (4663). The literal `process.env.X` reads let Next inline them.
 */
function readNetwork(): "mainnet" | "testnet" {
  let v: string | undefined;
  try {
    v = process.env.NEXT_PUBLIC_NETRONA_NETWORK || process.env.NETRONA_NETWORK;
  } catch {
    v = undefined;
  }
  return v === "testnet" ? "testnet" : "mainnet";
}
export const NETWORK = readNetwork();
export const IS_TESTNET = NETWORK === "testnet";

const MAINNET = {
  id: 4663,
  name: "Robinhood Chain",
  rpc: "https://rpc.mainnet.chain.robinhood.com",
  explorer: "https://robinhoodchain.blockscout.com",
} as const;
/** Testnet facts checked 2026-11-28: eth_chainId 0xb626, official WETH has code (docs.robinhood.com/chain/protocol-contracts). */
const TESTNET = {
  id: 46630,
  name: "Robinhood Chain Testnet",
  rpc: "https://rpc.testnet.chain.robinhood.com",
  explorer: "https://explorer.testnet.chain.robinhood.com",
} as const;
const NET = IS_TESTNET ? TESTNET : MAINNET;

/** Robinhood Chain (mainnet facts checked on chain 2026-11-27). */
export const robinhood: Chain = defineChain({
  id: NET.id,
  name: NET.name,
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [NET.rpc] } },
  blockExplorers: { default: { name: "Blockscout", url: NET.explorer } },
  contracts: { multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" } },
});

export const CHAIN_ID: number = NET.id;
export const EXPLORER: string = NET.explorer;

const Z = zeroAddress;
const MAINNET_ADDR = {
  WETH: getAddress("0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73"),
  USDG: getAddress("0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168"),
  MULTICALL3: getAddress("0xcA11bde05977b3631167028862bE2a173976CA11"),
  PERMIT2: getAddress("0x000000000022D473030F116dDEE9F6B43aC78BA3"),
  UNI_V3_FACTORY: getAddress("0x1f7d7550b1b028f7571e69a784071f0205fd2efa"),
  UNI_V3_QUOTER_V2: getAddress("0x33e885ed0ec9bf04ecfb19341582aadcb4c8a9e7"),
  UNI_V3_SWAP_ROUTER02: getAddress("0xcaf681a66d020601342297493863e78c959e5cb2"),
  UNI_V4_POOL_MANAGER: getAddress("0x8366a39CC670B4001A1121B8F6A443A643e40951"),
  UNI_V4_STATE_VIEW: getAddress("0xF3334192D15450CdD385c8B70e03f9A6bD9E673b"),
  UNI_V4_QUOTER: getAddress("0x8Dc178eFB8111BB0973Dd9d722ebeFF267c98F94"),
  UNI_V3_POSITION_MANAGER: getAddress("0x73991a25c818bf1f1128deaab1492d45638de0d3"),
  UNI_V4_POSITION_MANAGER: getAddress("0x58daec3116aae6d93017baaea7749052e8a04fa7"),
  /** Universal Router 2.1.2 (V4 swaps step by step; uses the V4 router params with minHopPriceX36) */
  UNI_UNIVERSAL_ROUTER: getAddress("0x204FAca1764B154221e35c0d20aBb3c525710498"),
  MORPHO_BLUE: getAddress("0x9D53d5E3bd5E8d4Cbfa6DB1ca238AEA02E651010"),
  MORPHO_ADAPTIVE_IRM: getAddress("0x2BD3d5965B26B51814AC95127B2b80dD6CcC0fa1"),
  MORPHO_VAULT_V2_FACTORY: getAddress("0x0FBad98595b0186dA120E41f77C102beb49f803c"),
  STOCK_TOKEN_REGISTRY: getAddress("0xe10b6f6B275de231345c20D14Ab812db62151b00"),
  /** Pons gen3 meme hook (PonsV2MemeHook, Sourcify exact_match, checked 2026-12-20): NTR and Orbio agent pools use it */
  PONS_HOOK: getAddress("0xB496109611aAFb4F4B3792fff19F7bc80e5D65Cc"),
  /** Pons v2 meme hook (PonsV2MemeHook, Sourcify match, checked 2026-12-20): Orbio's older agent pools (KIVO, OCTIO) use it */
  PONS_V2_HOOK: getAddress("0xE5e702641eA86f4AE6cc3cDaeD2b886f976be044"),
  /** Orbio's CREDIT exchange, an on-chain ask book in USDG (ERC1967 proxy to OrbioExchange, Sourcify exact_match, checked 2026-12-20) */
  ORBIO_EXCHANGE: getAddress("0x6951ffd32630b05e06f50062aea801625a58ebc0"),
  /** Orbio Credit (CREDIT), 6 decimals, 1 CREDIT = 1 USD of Orbio AI usage */
  ORBIO_CREDIT: getAddress("0xe33322da1380e61e5ae5dfb21e7f62924c73004c"),
  /** Delta (deltaliquidity.app) VaultFactory: stake vaults, one full-range Uniswap V3 position each; no verified source, not a proxy (read from bytecode and simulation, 2026-12-20) */
  DELTA_VAULT_FACTORY: getAddress("0x68EDc4948F60D21c4a7Dcbb8Ed4500cE6D0b153c"),
  /** Blend (blend.theindex.finance) basket factory, router, lens and V4 hook (all Sourcify match, checked 2026-12-26) */
  BLEND_FACTORY: getAddress("0x40bd43B7ff1D673e03B129dCE371761a6E81E305"),
  BLEND_ROUTER: getAddress("0x70DDEa1f1C509cE6554de3E12370Bf8A29bA4604"),
  BLEND_LENS: getAddress("0xbB95752f5F1464e2Bb4f17652daF68c7f75f6c05"),
  BLEND_HOOK: getAddress("0x219B93D7c067f3cCc9E25aecDbecf1279D1Fc888"),
  /** The Index (theindex.finance): $INDEX and the hook of its ETH pool on Uniswap V4. Neither has published source (read on chain and simulated, 2026-12-26) */
  INDEX_TOKEN: getAddress("0x56910D4409F3a0C78C64DD8D0545FF0705389870"),
  INDEX_HOOK: getAddress("0x2cD91bD228ff4c537031d6b8204782090c84c0cC"),
  /** Priors (priors.trade) CreditPoolV2: lenders deposit USDG for shares that cannot be transferred (Sourcify exact_match, not a proxy, checked 2026-12-21) */
  PRIORS_POOL: getAddress("0x281210097f0de7A8FB6F87310AF0f089c9C8DE21"),
  /** Texel (texel.run) TexelCredits: takes USDG for credits in a plain transfer (Sourcify exact_match, not a proxy, checked 2026-12-22) */
  TEXEL_CREDITS: getAddress("0x0F9Ca8534Fe3E2282d3E483861319381219445f0"),
  /** Longbow (longbow.finance): owner() of the Morpho Vaults V2 that Longbow's app lists (Core, Frontier, ETH, partner), read 2026-12-21 */
  LONGBOW_VAULT_OWNER: getAddress("0x396ae0BD5623c3750e15fd222770F1e972153ED4"),
} as const satisfies Record<string, Address>;

/**
 * Testnet: only WETH, Multicall3 and Permit2 exist; USDG is Netrona's test dollar from contracts/script/DeployTestnet.s.sol
 * (address set after the deploy). Protocols that are not on testnet are the zero address and stay switched off.
 */
const TESTNET_ADDR: Record<keyof typeof MAINNET_ADDR, Address> = {
  ...Object.fromEntries(Object.keys(MAINNET_ADDR).map((k) => [k, Z])),
  WETH: getAddress("0x7943e237c7F95DA44E0301572D358911207852Fa"),
  USDG: getAddress(TESTNET_TEST_DOLLAR),
  MULTICALL3: MAINNET_ADDR.MULTICALL3,
  PERMIT2: MAINNET_ADDR.PERMIT2,
} as Record<keyof typeof MAINNET_ADDR, Address>;

/** Every external contract Netrona reads or calls on the selected network. */
export const ADDR: Record<keyof typeof MAINNET_ADDR, Address> = IS_TESTNET ? TESTNET_ADDR : MAINNET_ADDR;
/** True when the protocol contract exists on the selected network. */
export const hasContract = (a: Address) => a !== Z;

/** Max block span the public RPC accepts for eth_getLogs (measured 2026-11-27: 10,000,000). */
export const LOG_SPAN = 9_999_999n;

export const explorerAddress = (a: string) => `${EXPLORER}/address/${a}`;
export const explorerTx = (h: string) => `${EXPLORER}/tx/${h}`;
export const networkName = (_id?: number) => robinhood.name;
