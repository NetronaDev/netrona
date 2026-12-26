import { zeroAddress } from "viem";
import { Vault } from "lucide-react";

const LOGOS: Record<string, string> = {
  ETH: "/tokens/eth.svg",
  WETH: "/tokens/eth.svg",
  USDG: "/tokens/usdg.png",
  TSLA: "/tokens/tsla.svg",
  NVDA: "/tokens/nvda.svg",
  AAPL: "/tokens/aapl.svg",
  AMZN: "/tokens/amzn.svg",
  MSFT: "/tokens/msft.svg",
  GOOGL: "/tokens/googl.svg",
  META: "/tokens/meta.svg",
  PLTR: "/tokens/pltr.svg",
  QCOM: "/tokens/qcom.svg",
  COIN: "/tokens/coin.svg",
  AMD: "/tokens/amd.svg",
  INTC: "/tokens/intc.svg",
  MSTR: "/tokens/mstr.svg",
  SPCX: "/tokens/spcx.svg",
  ORBIO: "/tokens/orbio.png", // orbio.so/icon.png, the issuer's own mark, 2026-12-20
  NTR: "/netrona-icon.svg", // Netrona's own token
  PRIORS: "/protocols/priors.svg", // Priors' token: the Priors mark (priors.trade/logo.svg)
  RAETO: "/tokens/raeto.svg", // raeto.cc/favicon.svg without its C2PA metadata block, 2026-12-21
  OFFROUTER: "/tokens/offrouter.png", // offrouter.org/favicon.png, 2026-12-22
  OAK: "/tokens/oak.png", // oakagentkit.org/favicon-180x180.png scaled to 128 px, 2026-12-22
  TEXEL: "/tokens/texel.svg", // texel.run/icon.svg as served, 2026-12-22
  // Orbio agent tokens: the image each launch shows on its Pons page (ponsfamily.com/launchpad/<address>), scaled to 128 px, 2026-12-20
  KIVO: "/tokens/kivo.png",
  ORBANCY: "/tokens/orbancy.png",
  MVA: "/tokens/mva.png",
  OCTIO: "/tokens/octio.png",
  INDEX: "/tokens/index.svg", // theindex.finance/favicon.svg as served, 2026-12-26
};

/** Logo file of a token, or undefined when it has none (callers then draw a lettered tile). */
export function tokenLogo(symbol: string, address?: string): string | undefined {
  return address?.toLowerCase() === zeroAddress ? LOGOS.ETH : LOGOS[symbol.toUpperCase()];
}

/** Token logo: the issuer's own mark as a round badge, otherwise a lettered tile. Never a broken image. */
export function TokenIcon({ symbol, address, size = 20 }: { symbol: string; address?: string; size?: number }) {
  const s = symbol.toUpperCase();
  const logo = tokenLogo(s, address);
  if (logo) {
    return (
      <span className="relative inline-grid shrink-0 place-items-center rounded-full ring-1 ring-line" style={{ width: size, height: size }} aria-hidden>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={logo} alt="" width={size} height={size} className="rounded-full" loading="lazy" decoding="async" />
        {s === "WETH" && <span className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full border border-card bg-accent-bright" />}
      </span>
    );
  }
  const t = tileOf(address ?? s);
  return (
    <span
      className="inline-grid shrink-0 place-items-center rounded-full font-display font-semibold leading-none tracking-tight ring-1 ring-line"
      style={{ width: size, height: size, fontSize: Math.max(8, size * 0.4), background: `var(--tile-${t}-bg)`, color: `var(--tile-${t}-fg)` }}
      aria-hidden
    >
      {s.replace(/^(TOKEN-|0x)/, "").slice(0, 2)}
    </span>
  );
}

/** One of eight tile colours (globals.css --tile-N-*), fixed per token so a token keeps its colour everywhere. */
function tileOf(key: string): number {
  let h = 0;
  for (const c of key.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return (h % 8) + 1;
}

const PROTOCOL_LOGOS: Array<[RegExp, string]> = [
  [/uniswap/i, "/protocols/uniswap.svg"],
  [/^longbow\b/i, "/protocols/longbow.png"], // longbow.finance/favicon.png on a white tile (Longbow's own light theme), 2026-12-21
  [/morpho/i, "/protocols/morpho.svg"],
  [/orbio/i, "/tokens/orbio.png"],
  [/^delta\b/i, "/protocols/delta.svg"], // deltaliquidity.app/icon.svg on Delta's own background, 2026-12-21
  [/^priors\b/i, "/protocols/priors.svg"], // priors.trade/logo.svg (its own 64 px tile), 2026-12-21
  [/^texel\b/i, "/tokens/texel.svg"], // texel.run/icon.svg, 2026-12-22
  [/^blend\b/i, "/protocols/blend.svg"], // blend.theindex.finance/icon.svg as served, 2026-12-26
  [/wrapped ether|^weth$/i, "/protocols/weth.svg"],
  [/robinhood|stock token/i, "/protocols/robinhood.svg"],
];

/** Logo file of a protocol by name, or undefined. */
export function protocolLogo(name: string): string | undefined {
  return PROTOCOL_LOGOS.find(([re]) => re.test(name))?.[1];
}

/** Robinhood Chain mark (the Robinhood feather), for the chain itself. */
export const CHAIN_LOGO = "/protocols/robinhood.svg";

/** Protocol tile: the protocol's own mark when known, otherwise a monogram. Identification only, not endorsement. */
export function ProtocolIcon({ name, size = 28 }: { name: string; size?: number }) {
  const logo = protocolLogo(name);
  if (logo) {
    return (
      <span className="inline-grid shrink-0 overflow-hidden rounded-md ring-1 ring-line" style={{ width: size, height: size }} aria-hidden>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={logo} alt="" width={size} height={size} loading="lazy" decoding="async" />
      </span>
    );
  }
  // A standard rather than a protocol (any ERC-4626 vault): a vault icon, not letters.
  if (/4626|^vaults?$/i.test(name)) {
    return (
      <span className="inline-grid shrink-0 place-items-center rounded-md bg-ink text-ink-text" style={{ width: size, height: size }} aria-hidden>
        <Vault size={Math.round(size * 0.58)} strokeWidth={1.75} />
      </span>
    );
  }
  const letters = name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return (
    <span className="inline-grid shrink-0 place-items-center rounded-md bg-ink font-display text-ink-text" style={{ width: size, height: size, fontSize: size * 0.42 }} aria-hidden>
      {letters}
    </span>
  );
}
