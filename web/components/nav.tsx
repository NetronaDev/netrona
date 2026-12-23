"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Arrow, GitHubIcon, Wordmark, XIcon } from "./brand";
import { ConnectButton } from "./connect";
import { Menu, X } from "lucide-react";
import { STROKE } from "./icons";
import { flags } from "@/lib/config";
import { allLive } from "@/lib/features";

const LINKS = [
  { href: "/composer", label: "Build" },
  { href: "/explorer", label: "Protocols" },
  { href: "/graph", label: "Map" },
  { href: "/portfolio", label: "Positions" },
  // feature flags hide everything when off
  ...(flags.automation ? [{ href: "/automation", label: "Automation" }] : []),
  ...(flags.ntr ? [{ href: "/pass", label: "Pass" }] : []),
  { href: "/soon", label: allLive ? "New" : "Coming soon" },
  { href: "/developers", label: "Builders" },
  { href: "/docs", label: "Docs" },
];

export function Nav({ xUrl, githubUrl }: { xUrl: string | null; githubUrl: string | null }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const isActive = (href: string) => path === href || path.startsWith(`${href}/`);

  // Close the mobile menu on navigation and on Escape.
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-bg/85 backdrop-blur-md">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:text-[14px] focus:shadow-[var(--shadow-md)]">
        Skip to content
      </a>
      <div className="mx-auto flex h-14 max-w-[1280px] items-center gap-3 px-4 sm:gap-6 sm:px-6 lg:gap-4 xl:gap-6">
        <Link href="/" aria-label="Netrona home" className="shrink-0">
          <Wordmark />
        </Link>
        <nav className="hidden h-full items-stretch lg:flex xl:gap-1" aria-label="Main">
          {LINKS.map((l) => {
            const active = isActive(l.href);
            return (
              <Link
                key={l.href}
                href={l.href}
                aria-current={active ? "page" : undefined}
                className={`relative flex items-center whitespace-nowrap px-2 text-[13.5px] transition-colors duration-150 after:absolute after:inset-x-2 xl:px-2.5 xl:after:inset-x-2.5 after:-bottom-px after:h-0.5 after:rounded-full after:bg-accent after:transition-transform after:duration-200 ${active ? "font-medium text-text after:scale-x-100" : "text-text-2 after:scale-x-0 hover:text-text"}`}
              >
                {l.label}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          {/* No chain chip beside Connect: ConnectButton shows "Switch to Robinhood Chain" only when the wallet is on another chain. */}
          {xUrl && (
            <a href={xUrl} target="_blank" rel="noreferrer" aria-label="Netrona on X" className="grid h-9 w-9 place-items-center rounded-md text-text-2 transition-colors hover:bg-raised hover:text-text">
              <XIcon />
            </a>
          )}
          {githubUrl && (
            <a href={githubUrl} target="_blank" rel="noreferrer" aria-label="Netrona source code on GitHub" title="Source code on GitHub" className="grid h-9 w-9 place-items-center rounded-md text-text-2 transition-colors hover:bg-raised hover:text-text">
              <GitHubIcon />
            </a>
          )}
          <ConnectButton compact />
          <button className="grid h-11 w-11 place-items-center rounded-md transition-colors hover:bg-raised lg:hidden" aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} aria-controls="mobile-menu" onClick={() => setOpen((o) => !o)}>
            {open ? <X size={19} strokeWidth={STROKE} aria-hidden /> : <Menu size={19} strokeWidth={STROKE} aria-hidden />}
          </button>
        </div>
      </div>
      {open && (
        <nav id="mobile-menu" className="menu-drop border-t border-line bg-bg px-4 pb-4 pt-2 shadow-[var(--shadow-md)] lg:hidden" aria-label="Mobile">
          <ul>
            {LINKS.map((l) => {
              const active = isActive(l.href);
              return (
                <li key={l.href}>
                  <Link
                    href={l.href}
                    aria-current={active ? "page" : undefined}
                    className={`flex items-center justify-between rounded-md px-3 py-3 text-[15px] transition-colors ${active ? "bg-raised font-medium text-text" : "text-text-2 hover:bg-raised hover:text-text"}`}
                  >
                    {l.label}
                    {active && <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden />}
                  </Link>
                </li>
              );
            })}
          </ul>
          <div className="mt-3 flex items-center justify-between gap-3 border-t border-line pt-3">
            <span aria-hidden />
            {!isActive("/composer") && (
              <Link href="/composer" className="btn btn-primary btn-sm">
                Open the composer <Arrow size={12} />
              </Link>
            )}
          </div>
        </nav>
      )}
    </header>
  );
}
