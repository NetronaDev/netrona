import project from "../../project.config.json";

/** Product identity. The only source is project.config.json, overridable by env (web3-ship rule). */
function parseX(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    const host = u.hostname.replace(/^www\./, "");
    if (host !== "x.com" && host !== "twitter.com") return null;
    const handle = u.pathname.replace(/\//g, "");
    return handle ? `https://x.com/${handle}` : null;
  } catch {
    return null;
  }
}

/** Public source repository: a github.com owner or owner/repo URL over https, anything else hides the link. */
export function parseGithub(raw: string | null | undefined): string | null {
  const m = /^https:\/\/(www\.)?github\.com\/([A-Za-z0-9-]{1,39})(\/[A-Za-z0-9._-]{1,100})?\/?$/.exec((raw ?? "").trim());
  return m ? `https://github.com/${m[2]}${m[3] ?? ""}` : null;
}

const ca = process.env.NEXT_PUBLIC_PLATFORM_CA_4663 || project.platformTokenCA["4663"];

export const site = {
  name: project.name,
  tagline: project.tagline,
  description: project.description,
  url: project.site,
  aliases: project.siteAliases as string[],
  xUrl: parseX(process.env.NEXT_PUBLIC_X_URL || project.x),
  githubUrl: parseGithub(process.env.NEXT_PUBLIC_GITHUB_URL || project.github),
  ticker: project.platformTicker,
  tokenCA: ca && /^0x[0-9a-fA-F]{40}$/.test(ca) && !/^0x0{40}$/.test(ca) ? (ca as `0x${string}`) : null,
};

export const flags = {
  automation: process.env.NEXT_PUBLIC_FEATURE_AUTOMATION === "1",
  marketplace: process.env.NEXT_PUBLIC_FEATURE_MARKETPLACE === "1",
  /** Uniswap V4 swaps and V4 liquidity. Off: V4 pools stay listed read only, as before the adapter existed. */
  uniswapV4: process.env.NEXT_PUBLIC_FEATURE_UNISWAP_V4 === "1",
  devWallet: process.env.NEXT_PUBLIC_DEV_WALLET === "1",
  // Post-launch features (all off by default; each shows a Coming soon page until its flag is "1").
  /** Say it, build it: a plan in words becomes a workflow (needs an OpenAI, OpenRouter or Anthropic key on the server). */
  sayIt: process.env.NEXT_PUBLIC_FEATURE_SAY_IT === "1",
  /** Position Guard: Morpho borrow protection (needs NetronaPositionGuard in the deployment file). */
  positionGuard: process.env.NEXT_PUBLIC_FEATURE_POSITION_GUARD === "1",
  /** Strategy Vaults: follow a published workflow through an ERC-4626 vault (needs NetronaStrategyFactory and NetronaRegistry). */
  strategyVaults: process.env.NEXT_PUBLIC_FEATURE_STRATEGY_VAULTS === "1",
  /** Time Machine: run a workflow against the daily history (no contract needed). */
  timeMachine: process.env.NEXT_PUBLIC_FEATURE_TIME_MACHINE === "1",
  /** Yield Rotator: move a vault position to the best curated vault (needs NetronaYieldRotator). */
  yieldRotator: process.env.NEXT_PUBLIC_FEATURE_YIELD_ROTATOR === "1",
  /** Baskets: buy several stock tokens with USDG from one plan (no contract needed). */
  baskets: process.env.NEXT_PUBLIC_FEATURE_BASKETS === "1",
  /** Ladder orders: several price orders on one token (needs Automation on). */
  ladder: process.env.NEXT_PUBLIC_FEATURE_LADDER === "1",
  /** Allowances: see and revoke token approvals (no contract needed). */
  allowances: process.env.NEXT_PUBLIC_FEATURE_ALLOWANCES === "1",
  /** Earnings: what vault and lending positions have earned, from chain events (no contract needed). */
  earnings: process.env.NEXT_PUBLIC_FEATURE_EARNINGS === "1",
  /** What NTR opens on Netrona, the NTR and tokenomics pages. Parts with a contract also need it in the deployment file. */
  ntr: process.env.NEXT_PUBLIC_FEATURE_NTR === "1",
};

/** WalletConnect (Reown) project id: env first, then project.config.json. Null hides "Wallet on your phone". */
export const walletConnectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID?.trim() || project.walletConnectProjectId?.trim() || null;

/** X handle without "@", read from the X URL; null until the X URL is set. Feeds the twitter:site meta (G-3). */
export const xHandle = site.xUrl ? site.xUrl.replace("https://x.com/", "") : null;

export const title = (page?: string) => (page ? `${page} · ${site.name}` : `${site.name} · ${site.tagline}`);
