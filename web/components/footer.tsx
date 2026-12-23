import Link from "next/link";
import { ADDR, IS_TESTNET, explorerAddress, hasContract } from "@netrona/sdk";
import { GitHubIcon, Wordmark, XIcon } from "./brand";
import { CHAIN_LOGO } from "./tokens";
import { short } from "@/lib/format";
import { deployment } from "@/lib/server/data";
import { flags, site } from "@/lib/config";
import { TOOL_LINKS } from "@/lib/features";

export function Footer() {
  const d = deployment();
  const contracts: Array<[string, string]> = d
    ? [["Netrona router", d.router], ...Object.entries(d.adapters).map(([k, v]) => [`Adapter · ${k}`, v] as [string, string])]
    : [];
  const external: Array<[string, string]> = (
    [
      ["Uniswap V3 SwapRouter02", ADDR.UNI_V3_SWAP_ROUTER02],
      ["Morpho Blue", ADDR.MORPHO_BLUE],
      ["Morpho VaultV2Factory", ADDR.MORPHO_VAULT_V2_FACTORY],
      ...(IS_TESTNET ? ([["WETH", ADDR.WETH], ["Development dollar (USDG)", ADDR.USDG]] as Array<[string, `0x${string}`]>) : []),
    ] as Array<[string, `0x${string}`]>
  ).filter(([, a]) => hasContract(a));
  return (
    <footer className="mt-24 border-t border-line bg-bg-deep">
      <div className="mx-auto grid max-w-[1280px] gap-10 px-4 py-12 sm:px-6 md:grid-cols-[1.3fr_1fr_1fr_1.4fr]">
        <div className="space-y-3">
          <Wordmark />
          <p className="max-w-xs text-[13.5px] text-text-2">{site.tagline}</p>
          <p className="text-[12.5px] text-text-3">Non-custodial. NetronaRouter holds no balance between transactions.</p>
          <p className="mt-1.5 inline-flex items-center gap-1.5 text-[12.5px] text-text-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={CHAIN_LOGO} alt="" width={14} height={14} className="rounded-[3px]" />
            Running on Robinhood Chain
          </p>
          {site.xUrl && (
            <a href={site.xUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-[13px] text-text-2 hover:text-text">
              <XIcon size={14} /> Follow on X
            </a>
          )}
          {site.githubUrl && (
            <a href={site.githubUrl} target="_blank" rel="noreferrer" className="mt-3 flex w-fit items-center gap-1.5 text-[13px] text-text-2 hover:text-text">
              <GitHubIcon size={14} /> Read the source on GitHub
            </a>
          )}
        </div>
        <div>
          <p className="eyebrow mb-3">Make</p>
          <ul className="text-[13.5px] sm:space-y-2">
            <li><Link href="/composer" className="block py-2.5 text-text-2 hover:text-text sm:inline sm:py-0">Plan builder</Link></li>
            <li><Link href="/composer?templates=1" className="block py-2.5 text-text-2 hover:text-text sm:inline sm:py-0">Starter plans</Link></li>
            {flags.automation && <li><Link href="/automation" className="block py-2.5 text-text-2 hover:text-text sm:inline sm:py-0">Automation</Link></li>}
            {TOOL_LINKS.filter((t) => !t.soon).map((t) => (
              <li key={t.href}><Link href={t.href} className="block py-2.5 text-text-2 hover:text-text sm:inline sm:py-0">{t.label}</Link></li>
            ))}
          </ul>
        </div>
        <div>
          <p className="eyebrow mb-3">Look around</p>
          <ul className="text-[13.5px] sm:space-y-2">
            <li><Link href="/explorer" className="block py-2.5 text-text-2 hover:text-text sm:inline sm:py-0">Protocols</Link></li>
            <li><Link href="/graph" className="block py-2.5 text-text-2 hover:text-text sm:inline sm:py-0">Protocol map</Link></li>
            <li><Link href="/portfolio" className="block py-2.5 text-text-2 hover:text-text sm:inline sm:py-0">Your positions</Link></li>
            <li><Link href="/developers" className="block py-2.5 text-text-2 hover:text-text sm:inline sm:py-0">API, SDK and MCP</Link></li>
            {flags.ntr && <li><Link href="/pass" className="block py-2.5 text-text-2 hover:text-text sm:inline sm:py-0">Netrona Pass</Link></li>}
            {flags.ntr && <li><Link href="/tokenomics" className="block py-2.5 text-text-2 hover:text-text sm:inline sm:py-0">Tokenomics</Link></li>}
            <li><Link href="/docs" className="block py-2.5 text-text-2 hover:text-text sm:inline sm:py-0">Docs</Link></li>
          </ul>
        </div>
        <div>
          <p className="eyebrow mb-3">On-chain addresses</p>
          <ul className="space-y-1.5 text-[12.5px]">
            {contracts.map(([n, a]) => (
              <li key={a} className="flex justify-between gap-3">
                <span className="text-text-2">{n}</span>
                <a className="num text-text hover:text-accent" href={explorerAddress(a)} target="_blank" rel="noreferrer">{short(a)}</a>
              </li>
            ))}
            {external.map(([n, a]) => (
              <li key={a} className="flex justify-between gap-3">
                <span className="text-text-3">{n}</span>
                <a className="num text-text-2 hover:text-accent" href={explorerAddress(a)} target="_blank" rel="noreferrer">{short(a)}</a>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="border-t border-line">
        <p className="mx-auto max-w-[1280px] px-4 py-4 text-[12px] text-text-3 sm:px-6">
          Protocols are indexed from their public factory events, without a listing deal. NetronaRouter and its adapters are verified on Sourcify with an exact match.
        </p>
      </div>
    </footer>
  );
}
