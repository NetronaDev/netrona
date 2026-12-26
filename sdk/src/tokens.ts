import { formatUnits, getAddress, zeroAddress, type Address } from "viem";
import { ADDR, IS_TESTNET } from "./chain";
import ponsList from "../data/pons-tokens.4663.json";

export type TokenKind = "native" | "wrapped" | "stablecoin" | "stock" | "vault-share" | "token";

export type Token = {
  address: Address; // zeroAddress = native ETH
  symbol: string;
  name: string;
  decimals: number;
  kind: TokenKind;
  /** Where the listing fact comes from. */
  source: "chain-config" | "stock-registry" | "listed" | "pons" | "discovered";
};

export const NATIVE = zeroAddress;

/**
 * Stock tokens: each address read on chain 2026-11-26 (name ends in "• Robinhood Token", 18 decimals, beacon is the
 * stock token registry). Other contracts using the same tickers exist, so only these addresses are listed.
 */
const STOCKS: Record<string, string> = {
  TSLA: "0x322F0929c4625eD5bAd873c95208D54E1c003b2d",
  NVDA: "0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC",
  AAPL: "0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9",
  AMZN: "0x12f190a9F9d7D37a250758b26824B97CE941bF54",
  MSFT: "0xe93237C50D904957Cf27E7B1133b510C669c2e74",
  GOOGL: "0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3",
  META: "0xc0D6457C16Cc70d6790Dd43521C899C87ce02f35",
  SPY: "0x117cc2133c37B721F49dE2A7a74833232B3B4C0C",
  QQQ: "0xD5f3879160bc7c32ebb4dC785F8a4F505888de68",
  COIN: "0x6330D8C3178a418788dF01a47479c0ce7CCF450b",
  MSTR: "0xec262a75e413fAfD0dF80480274532C79D42da09",
  AMD: "0x86923f96303D656E4aa86D9d42D1e57ad2023fdC",
  PLTR: "0x894E1EC2D74FFE5AEF8Dc8A9e84686acCB964F2A",
  MU: "0xfF080c8ce2E5feadaCa0Da81314Ae59D232d4afD",
  INTC: "0xc72b96e0E48ecd4DC75E1e45396e26300BC39681",
  ORCL: "0xb0992820E760d836549ba69BC7598b4af75dEE03",
  QCOM: "0x0f17206447090e464C277571124dD2688E48AEA9",
  SPCX: "0x4a0E65A3EcceC6dBe60AE065F2e7bb85Fae35eEa",
  GME: "0x1b0E319c6A659F002271B69dB8A7df2F911c153E",
};

/**
 * Other tokens Netrona lists by hand, each checked before it goes in: verified source, plain ERC-20 (no transfer tax,
 * no owner, not a proxy) and a pool with liquidity against ETH or USDG. Mainnet only.
 * ORBIO, checked 2026-12-20: Sourcify exact_match as PonsV2LauncherToken (OpenZeppelin ERC20 + ERC20Burnable),
 * empty EIP-1967 slot, 18 decimals; Uniswap V3 pools ORBIO/USDG 1% and ORBIO/WETH 0.3% hold liquidity (orbio.so).
 * INDEX, checked 2026-12-26, is the one entry without published source. Read on chain: not a proxy, no mint,
 * tax or blacklist function (it does have an owner), and a simulated buy and sell move exactly the quoted amounts.
 */
const LISTED: Array<{ symbol: string; name: string; address: string; decimals: number }> = [
  { symbol: "ORBIO", name: "Orbio", address: "0xaa07a0e9209e16ac99708c3ec70159c6ef3128a3", decimals: 18 },
  // Orbio Credit: plain ERC-20 behind an ERC1967 proxy (OrbioCreditV5, Sourcify exact_match), bought on Orbio's exchange
  { symbol: "CREDIT", name: "Orbio Credit", address: "0xe33322da1380e61e5ae5dfb21e7f62924c73004c", decimals: 6 },
  { symbol: "INDEX", name: "The Index", address: "0x56910D4409F3a0C78C64DD8D0545FF0705389870", decimals: 18 },
];

type PonsEntry = { address: string; symbol: string; name: string; decimals: number; partner?: string; platform?: boolean };
const PONS_TOKENS = ponsList.tokens as PonsEntry[];
/** Netrona's own token on mainnet (the list marks it from project.config.json), or null on another network. */
export const PLATFORM_TOKEN: Address | null = (() => {
  const t = IS_TESTNET ? undefined : PONS_TOKENS.find((x) => x.platform);
  return t ? getAddress(t.address) : null;
})();

/**
 * Partner integrations shown on the site. NEXT_PUBLIC_PARTNERS lists the partners switched on, by id, comma separated
 * (for example "priors,raeto"). A partner left out stays indexed but is hidden: its Pons token leaves the token list,
 * and the web drops its protocol and every market that touches its token (`hiddenByPartner`). The literal
 * `process.env.X` read lets Next inline it in client bundles.
 */
const PARTNERS_ON = new Set(
  (process.env.NEXT_PUBLIC_PARTNERS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
);
/** Every partner id the token list knows (lower case): the `partner` of each partner token. */
export const PARTNER_IDS: ReadonlySet<string> = new Set(PONS_TOKENS.flatMap((t) => (t.partner ? [t.partner.toLowerCase()] : [])));
export const partnerOn = (id: string): boolean => PARTNERS_ON.has(id.toLowerCase());
/** Token addresses (lower case) of partners that are switched off. */
export const HIDDEN_PARTNER_TOKENS: ReadonlySet<string> = new Set(
  PONS_TOKENS.filter((t) => t.partner && !partnerOn(t.partner)).map((t) => t.address.toLowerCase()),
);
/** True when a protocol or market belongs to a partner that is switched off. */
export function hiddenByPartner(x: { protocolId?: string; id?: string; tokens?: readonly string[] }): boolean {
  const pid = (x.protocolId ?? x.id ?? "").toLowerCase();
  if (PARTNER_IDS.has(pid) && !partnerOn(pid)) return true;
  return !!x.tokens?.some((t) => HIDDEN_PARTNER_TOKENS.has(t.toLowerCase()));
}

export const CORE_TOKENS: Token[] = [
  { address: NATIVE, symbol: "ETH", name: "Ether", decimals: 18, kind: "native", source: "chain-config" },
  { address: ADDR.WETH, symbol: "WETH", name: "Wrapped Ether", decimals: 18, kind: "wrapped", source: "chain-config" },
  { address: ADDR.USDG, symbol: "USDG", name: IS_TESTNET ? "Netrona Test Dollar" : "Global Dollar", decimals: 6, kind: "stablecoin", source: "chain-config" },
  // Stock tokens are mainnet contracts; the testnet has none.
  ...Object.entries(IS_TESTNET ? {} : STOCKS).map(([symbol, a]) => ({
    address: getAddress(a),
    symbol,
    name: `${symbol} stock token`,
    decimals: 18,
    kind: "stock" as const,
    source: "stock-registry" as const,
  })),
  ...(IS_TESTNET ? [] : LISTED).map((t) => ({
    address: getAddress(t.address),
    symbol: t.symbol,
    name: t.name,
    decimals: t.decimals,
    kind: "token" as const,
    source: "listed" as const,
  })),
  // Tokens launched through Pons that passed `pnpm --filter @netrona/indexer pons` (NTR and Orbio's traded agents),
  // and partner tokens whose partner is switched on (NEXT_PUBLIC_PARTNERS)
  ...(IS_TESTNET ? [] : PONS_TOKENS.filter((t) => !t.partner || partnerOn(t.partner))).map((t) => ({
    address: getAddress(t.address),
    symbol: t.symbol,
    name: t.name,
    decimals: t.decimals,
    kind: "token" as const,
    source: "pons" as const,
  })),
];

const SYMBOL_OK = /^[A-Za-z0-9._$+-]{1,16}$/;

/**
 * Text that reads like a web address or a call to action. Names read from a contract that match are
 * never shown; the site writes a short address instead.
 */
export const LINKY =
  /(https?:|www\.|\/\/|@|\b[a-z0-9-]+\.(fun|xyz|com|io|app|net|org|finance|money|gg|co|ai|site|link|vip|top|club|me|cc|to|lol|pro|live|world|online|info|biz|tech)\b|\b(claim|reward|rewards|airdrop|bonus|free|giveaway|visit|connect|verify|sign|eligible|win|gift|mint now|act now)\b)/i;

/** Short address written by the site, e.g. 0x1a2B…9fC0. */
export const shortAddr = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

/** On-chain text is untrusted: print a symbol only if it is plain and not link-like, otherwise the short address. */
export function safeSymbol(symbol: string | undefined | null, address: string): string {
  if (symbol && SYMBOL_OK.test(symbol) && !LINKY.test(symbol)) return symbol;
  return shortAddr(address);
}

/**
 * A name read from chain reduced to a short safe tag: letters, digits, `._$+-` and single spaces between words
 * (a hyphen standing alone between spaces is dropped),
 * at most 16 characters. A name that reads like a link or a call to action, or has nothing left, becomes the short address.
 */
export function safeTag(name: string | undefined | null, address: string): string {
  const raw = (name ?? "").normalize("NFKC");
  if (LINKY.test(raw)) return shortAddr(address);
  const clean = raw.replace(/[^A-Za-z0-9._$+\- ]+/g, " ").replace(/\s+-+(?=\s)/g, " ").replace(/\s+/g, " ").trim();
  if (!clean || LINKY.test(clean)) return shortAddr(address);
  return clean.length > 16 ? clean.slice(0, 16).trimEnd() : clean;
}

export function safeName(name: string | undefined | null, fallback: string): string {
  if (!name) return fallback;
  const clean = name.replace(/[^\p{L}\p{N} ._()+\-/&•]/gu, "").trim().slice(0, 48);
  return clean || fallback;
}

const byAddr = new Map(CORE_TOKENS.map((t) => [t.address.toLowerCase(), t]));
export function coreToken(address: string): Token | undefined {
  return byAddr.get(address.toLowerCase());
}
export function tokenBySymbol(symbol: string): Token | undefined {
  const s = symbol.toUpperCase();
  return CORE_TOKENS.find((t) => t.symbol.toUpperCase() === s);
}
export const isNative = (a: string) => a.toLowerCase() === NATIVE;
/** Contracts work with WETH; ETH is wrapped by the router. */
export const erc20Of = (a: Address): Address => (isNative(a) ? ADDR.WETH : a);

/** Symbol of a listed token (WETH for ETH's wrapped form), "tokens" when it is not listed. */
export function tokenSymbol(address: string): string {
  if (isNative(address)) return "ETH";
  return coreToken(address)?.symbol ?? "tokens";
}

/** "1.25 USDG": an amount in plain units with at most six decimals, for labels. */
export function tokenAmount(address: string, amount: bigint): string {
  const dec = isNative(address) ? 18 : coreToken(address)?.decimals ?? 18;
  const [i, d = ""] = formatUnits(amount, dec).split(".");
  const cut = d.slice(0, 6).replace(/0+$/, "");
  const shown = cut ? `${i}.${cut}` : !cut && i === "0" && /[1-9]/.test(d) ? "<0.000001" : i;
  return `${shown} ${tokenSymbol(address)}`;
}
