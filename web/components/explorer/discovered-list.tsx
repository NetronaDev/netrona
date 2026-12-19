"use client";

import { useMemo, useState } from "react";
import { explorerAddress } from "@netrona/sdk";
import { StatusPill } from "@/components/ui";
import { ExternalIcon } from "@/components/brand";
import { short } from "@/lib/format";

type Row = { address: string; symbol: string | null; name?: string | null; classification: string; interfaces: string[]; block: number; family?: string | null };

const KIND: Record<string, string> = { token: "Token", proxy: "Proxy", vault: "Vault", "nft-collection": "NFT collection", "multi-token": "Multi-token", unknown: "Unknown" };
const kindOf = (c: string) => KIND[c] ?? c.charAt(0).toUpperCase() + c.slice(1).replace(/-/g, " ");
const PAGE = 50;

/** Newly deployed contracts, newest first, with a type filter and search. Everything shown is from the indexed registry. */
export function DiscoveredList({ rows, through }: { rows: Row[]; through: number | null }) {
  const [kind, setKind] = useState("all");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(PAGE);

  const kinds = useMemo(() => {
    const c = new Map<string, number>();
    for (const r of rows) c.set(r.classification, (c.get(r.classification) ?? 0) + 1);
    return [...c.entries()].sort((a, b) => b[1] - a[1]);
  }, [rows]);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return [...rows]
      .sort((a, b) => b.block - a.block)
      .filter((r) => (kind === "all" || r.classification === kind) && (!s || r.address.toLowerCase().includes(s) || r.symbol?.toLowerCase().includes(s) || r.name?.toLowerCase().includes(s) || r.interfaces.some((i) => i.toLowerCase().includes(s))));
  }, [rows, kind, q]);

  return (
    <div>
      <p className="mb-5 max-w-2xl text-[14px] text-text-2">
        Contracts born on Robinhood Chain since the last pass, found from their first owner or first initializer event, so factory clones count too. Each one is classified by interface probes. Discovery does not mean support: none of these has actions until an adapter can interpret it.
        {through ? <span className="num text-text-3"> Scanned through block {through.toLocaleString("en-US")}.</span> : null}
      </p>

      {rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line-strong bg-card p-10 text-center text-[14px] text-text-2">No new contracts in the scanned blocks yet. The next indexer pass continues from the last scanned block.</div>
      ) : (
        <>
          <div className="mb-3 flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
            <div role="group" aria-label="Contract type" className="scroll-x -mx-4 flex gap-1.5 overflow-x-auto px-4 text-[13px] md:mx-0 md:px-0">
              {[["all", rows.length] as const, ...kinds].map(([k, n]) => (
                <button
                  key={k}
                  onClick={() => {
                    setKind(k);
                    setLimit(PAGE);
                  }}
                  aria-pressed={kind === k}
                  className={`flex min-h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 transition-colors duration-150 ${kind === k ? "border-ink bg-ink text-ink-text" : "border-line-strong bg-card text-text-2 hover:bg-raised"}`}
                >
                  {k === "all" ? "All" : kindOf(k)}
                  <span className={`num text-[11px] ${kind === k ? "text-ink-text-2" : "text-text-3"}`}>{n}</span>
                </button>
              ))}
            </div>
            <input
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setLimit(PAGE);
              }}
              placeholder="Search address, symbol or interface"
              aria-label="Search contracts"
              className="h-9 w-full rounded-md border border-line bg-card px-3 text-[13.5px] outline-none transition-colors focus:border-accent md:w-72"
            />
          </div>

          {shown.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line-strong bg-card p-8 text-center text-[14px] text-text-2">
              No contract matches.{" "}
              <button
                onClick={() => {
                  setQ("");
                  setKind("all");
                }}
                className="font-medium text-accent hover:text-accent-ink"
              >
                Clear the filters
              </button>
            </div>
          ) : (
            <div className="overflow-hidden rounded-xl border border-line bg-card">
              <div className="hidden grid-cols-[minmax(0,1.3fr)_130px_minmax(0,1.6fr)_110px_auto] gap-4 border-b border-line bg-bg-deep px-5 py-2.5 text-[12px] text-text-3 md:grid">
                <span>Contract</span>
                <span>Looks like</span>
                <span>Interfaces</span>
                <span className="text-right">Block</span>
                <span>Status</span>
              </div>
              <ul key={`${kind}-${q}`} className="fade-in">
                {shown.slice(0, limit).map((d) => (
                  <li
                    key={d.address}
                    className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 border-b border-line px-4 py-3 text-[13.5px] last:border-0 sm:px-5 md:grid-cols-[minmax(0,1.3fr)_130px_minmax(0,1.6fr)_110px_auto] md:items-center"
                  >
                    <span className="min-w-0">
                      <a className="num inline-flex items-center gap-1 hover:text-accent" href={explorerAddress(d.address)} target="_blank" rel="noreferrer">
                        {short(d.address, 6)} <ExternalIcon />
                      </a>
                      {(d.symbol || d.name) && <span className="ml-2 truncate text-text-3">{d.symbol ?? d.name}</span>}
                    </span>
                    <span className="text-right text-text-2 md:text-left">
                      {kindOf(d.classification)}
                      {d.family && <span className="block text-[12px] text-text-3">{d.family}</span>}
                    </span>
                    <span className="col-span-2 truncate font-mono text-[12px] text-text-3 md:col-span-1" title={d.interfaces.join(", ")}>
                      {d.interfaces.join(", ") || "none detected"}
                    </span>
                    <span className="num text-[12.5px] text-text-3 md:text-right md:text-[13.5px] md:text-text-2">
                      <span className="md:hidden">Block </span>
                      {d.block.toLocaleString("en-US")}
                    </span>
                    <span className="justify-self-end md:justify-self-start">
                      <StatusPill status="discovered" />
                    </span>
                  </li>
                ))}
              </ul>
              {shown.length > limit && (
                <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-3 sm:px-5">
                  <span className="text-[13px] text-text-3">
                    Showing {limit} of {shown.length}
                  </span>
                  <button onClick={() => setLimit((l) => l + PAGE)} className="btn btn-secondary btn-sm">
                    Show {Math.min(PAGE, shown.length - limit)} more
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
