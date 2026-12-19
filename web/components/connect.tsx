"use client";

import { useEffect, useRef, useState } from "react";
import { useWallet } from "./wallet";
import { short } from "@/lib/format";

/** EIP-6963 connect: one wallet connects directly, several open a picker, none gives a neutral directory link. */
export function ConnectButton({ compact = false }: { compact?: boolean }) {
  const { wallets, account, wallet, connect, disconnect, connecting, wrongNetwork, switchNetwork, error } = useWallet();
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const [copied, setCopied] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) {
        setOpen(false);
        setMenu(false);
      }
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  if (account) {
    return (
      <div className="relative" ref={ref}>
        {wrongNetwork ? (
          <button onClick={() => switchNetwork().catch(() => {})} className="h-9 rounded-md bg-warn px-3 text-[13px] font-medium text-on-accent">
            Switch to Robinhood Chain
          </button>
        ) : (
          <button onClick={() => setMenu((m) => !m)} className="flex h-9 items-center gap-2 rounded-md border border-line-strong bg-card px-3 text-[13px] font-medium hover:bg-raised" aria-expanded={menu}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {wallet?.icon && <img src={wallet.icon} alt="" width={16} height={16} className="rounded" />}
            <span className="num">{short(account)}</span>
          </button>
        )}
        {menu && (
          <div className="absolute right-0 top-11 z-50 w-56 rounded-lg border border-line bg-card p-1.5 shadow-[var(--shadow-lg)]">
            <div className="px-2.5 py-2 text-[12px] text-text-3">{wallet?.name}</div>
            <button
              className="w-full rounded-md px-2.5 py-2 text-left text-[13px] hover:bg-raised"
              onClick={() => {
                navigator.clipboard.writeText(account);
                setCopied(true);
                setTimeout(() => setCopied(false), 1200);
              }}
            >
              {copied ? "Address copied" : "Copy address"}
            </button>
            <a className="block rounded-md px-2.5 py-2 text-[13px] hover:bg-raised" href={`/portfolio?address=${account}`}>
              Open portfolio
            </a>
            <button className="w-full rounded-md px-2.5 py-2 text-left text-[13px] text-down hover:bg-raised" onClick={disconnect}>
              Disconnect
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="relative" ref={ref}>
      <button
        disabled={connecting}
        onClick={() => (wallets.length === 1 ? connect(wallets[0]) : setOpen((o) => !o))}
        className="h-9 rounded-md bg-accent px-3.5 text-[13px] font-medium text-on-accent hover:bg-accent-ink disabled:opacity-60"
      >
        {connecting ? "Check your wallet" : compact ? "Connect" : "Connect wallet"}
      </button>
      {open && (
        <div className="absolute right-0 top-11 z-50 w-64 rounded-lg border border-line bg-card p-1.5 shadow-[var(--shadow-lg)]">
          {wallets.length === 0 ? (
            <div className="p-2.5 text-[13px] text-text-2">
              No wallet found in this browser.{" "}
              <a className="text-accent underline" href="https://ethereum.org/wallets/find-wallet" target="_blank" rel="noreferrer">
                Find a wallet
              </a>
            </div>
          ) : (
            wallets.map((w) => (
              <button
                key={w.uuid}
                onClick={() => {
                  setOpen(false);
                  connect(w);
                }}
                className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13px] hover:bg-raised"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={w.icon} alt="" width={20} height={20} className="rounded" />
                {w.name}
              </button>
            ))
          )}
          <p className="px-2.5 pb-1.5 pt-1 text-[11px] text-text-3">Connecting shares your address only. Nothing is signed.</p>
        </div>
      )}
      {error && <p className="absolute right-0 top-11 w-56 rounded-md bg-card p-2 text-[12px] text-down shadow">{error}</p>}
    </div>
  );
}
