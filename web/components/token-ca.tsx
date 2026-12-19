"use client";

import { useEffect, useState } from "react";
import { CopyButton } from "./copy-button";
import { ExternalIcon } from "./brand";

type Token = { address: string | null; symbol?: string; explorer?: string };

/** The platform token's contract address under the hero buttons: fetched at runtime, hidden until one is set. */
export function TokenCA() {
  const [t, setT] = useState<Token | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/api/v1/token", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: Token | null) => live && setT(j))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  if (!t?.address) return null;
  const short = `${t.address.slice(0, 6)}…${t.address.slice(-4)}`;
  return (
    <div className="mt-5 inline-flex max-w-full flex-wrap items-center gap-2 rounded-full border border-line bg-card py-1.5 pl-3 pr-1.5">
      <span className="font-mono text-[12px] font-medium text-text-2">{t.symbol ? `${t.symbol} CA` : "CA"}</span>
      <span className="num font-mono text-[13px] text-text" title={t.address}>
        {short}
      </span>
      <CopyButton value={t.address} label="Copy" />
      {t.explorer && (
        <a href={t.explorer} target="_blank" rel="noreferrer" aria-label="Token on the explorer" className="inline-flex h-7 items-center gap-1 rounded-md border border-line px-2 font-mono text-[11px] text-text-3 transition-colors duration-150 hover:bg-raised hover:text-text">
          Explorer <ExternalIcon size={11} />
        </a>
      )}
    </div>
  );
}
