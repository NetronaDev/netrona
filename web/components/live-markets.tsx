"use client";

import { useEffect, useState } from "react";
import { explorerAddress } from "@netrona/sdk";
import { StatusPill } from "./ui";
import { compact, short } from "@/lib/format";

type Row = {
  id: string;
  kind: string;
  label: string;
  address: string | null;
  tokens: string[];
  dec: number[];
  sym: string[];
  decimals: number | null;
  executable: boolean;
  funded: boolean;
  /** trial name or tiny balance: hidden until "Show all" (sdk minorVault) */
  minor?: boolean;
  /** vault off Netrona's curated list: shown as "Discovered", no action */
  discovered?: boolean;
};
type Live = { block: string; states: Record<string, Record<string, string>> };

const KIND: Record<string, string> = {
  "uniswap-v3-pool": "Pool",
  "uniswap-v4-pool": "Pool",
  "erc4626-vault": "Vault",
  "morpho-market": "Market",
  "orbio-exchange": "Order book",
  "delta-vault": "Vault",
  "priors-pool": "Credit pool",
  "texel-credits": "Credits",
  "blend-basket": "Basket",
};

/** Market list with state read live from chain. On a failed read it says so and retries; it never shows old numbers as current. */
export function LiveMarkets({
  protocolId,
  rows,
  total,
}: {
  protocolId: string;
  rows: Row[];
  total: number;
}) {
  const [live, setLive] = useState<Live | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");

  const [attempt, setAttempt] = useState(0);
  const [gaveUp, setGaveUp] = useState(false);
  const [show, setShow] = useState<"all" | "funded" | "executable">("all");
  const [showMinor, setShowMinor] = useState(false);
  const minorCount = rows.filter((r) => r.minor).length;

  useEffect(() => {
    let alive = true;
    let tries = 0;
    setGaveUp(false);
    const load = () =>
      fetch(`/api/v1/protocols/${protocolId}`)
        .then(async (r) => {
          const j = await r.json();
          if (!r.ok)
            throw new Error(
              j?.error?.message ?? "The chain could not be read.",
            );
          if (alive) {
            setLive(j.live);
            setErr(null);
          }
        })
        .catch((e) => {
          if (!alive) return;
          setErr((e as Error).message);
          if (++tries < 4) setTimeout(load, 1500 * tries);
          else setGaveUp(true);
        });
    if (rows.length) load();
    return () => {
      alive = false;
    };
  }, [protocolId, rows.length, attempt]);

  const shown = rows.filter(
    (r) =>
      (showMinor || !r.minor) &&
      (show === "all" || (show === "funded" ? r.funded : r.executable)) &&
      (!q ||
        r.label.toLowerCase().includes(q.toLowerCase()) ||
        r.address?.toLowerCase().includes(q.toLowerCase()) ||
        r.id.toLowerCase().includes(q.toLowerCase())),
  );
  const count = {
    all: rows.filter((r) => showMinor || !r.minor).length,
    funded: rows.filter((r) => (showMinor || !r.minor) && r.funded).length,
    executable: rows.filter((r) => (showMinor || !r.minor) && r.executable).length,
  };

  if (!rows.length) {
    return (
      <section className="rounded-xl border border-dashed border-line-strong bg-card p-8 text-center text-[14px] text-text-2">
        No markets indexed for this protocol.
      </section>
    );
  }

  return (
    <section className="overflow-hidden rounded-xl border border-line bg-card">
      <div className="flex flex-col gap-3 border-b border-line px-4 py-3 md:flex-row md:items-center md:justify-between">
        <div>
          <p className="font-medium">Markets</p>
          <p className="eyebrow mt-0.5">
            {total > rows.length
              ? `First ${rows.length} of ${total.toLocaleString("en-US")}, funded first`
              : `${total} indexed`}
            {live &&
              ` · live at block ${Number(live.block).toLocaleString("en-US")}`}
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div
            role="group"
            aria-label="Show markets"
            className="inline-flex self-start rounded-lg border border-line bg-bg p-0.5 text-[12.5px]"
          >
            {(["all", "funded", "executable"] as const).map((k) => (
              <button
                key={k}
                onClick={() => setShow(k)}
                aria-pressed={show === k}
                className={`flex min-h-7 items-center gap-1 rounded-md px-2.5 transition-colors duration-150 ${show === k ? "bg-card text-text shadow-[var(--shadow-sm)]" : "text-text-2 hover:text-text"}`}
              >
                {k === "all" ? "All" : k === "funded" ? "Funded" : "Executable"}
                <span className="num text-[11px] text-text-3">{count[k]}</span>
              </button>
            ))}
          </div>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Filter by name or address"
            aria-label="Filter markets"
            className="h-8 w-full rounded-md border border-line bg-bg px-2.5 text-[13px] outline-none transition-colors focus:border-accent sm:w-56"
          />
        </div>
      </div>
      {err && !live && (
        <div className="flex items-center justify-between gap-3 border-b border-line bg-raised px-4 py-2 text-[13px]">
          <span className="text-down">{gaveUp ? err : `${err} Retrying.`}</span>
          {gaveUp && (
            <button
              onClick={() => setAttempt((a) => a + 1)}
              className="btn btn-secondary btn-sm shrink-0"
            >
              Try again
            </button>
          )}
        </div>
      )}
      <div className="max-h-[640px] overflow-auto">
        <table className="w-full text-left text-[13.5px]">
          <thead className="sticky top-0 border-b border-line bg-bg-deep text-[12px] text-text-3">
            <tr>
              <th className="px-4 py-2 font-normal">Market</th>
              <th className="hidden px-4 py-2 font-normal sm:table-cell">
                Type
              </th>
              <th className="px-4 py-2 text-right font-normal">
                {headerFor(rows[0]!.kind)}
              </th>
              <th className="hidden px-4 py-2 font-normal sm:table-cell">
                Status
              </th>
            </tr>
          </thead>
          <tbody key={`${show}-${q}`} className="fade-in">
            {shown.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-8 text-center text-text-2">
                  No market matches.{" "}
                  <button
                    onClick={() => {
                      setQ("");
                      setShow("all");
                      setShowMinor(true);
                    }}
                    className="font-medium text-accent hover:text-accent-ink"
                  >
                    Show all
                  </button>
                </td>
              </tr>
            )}
            {shown.map((r) => {
              const s = live?.states[r.id];
              return (
                <tr
                  key={r.id}
                  className="border-b border-line transition-colors duration-150 last:border-0 hover:bg-bg"
                >
                  <td className="px-4 py-2.5">
                    <p className="font-medium">{r.label}</p>
                    <span className="my-1 flex items-center gap-1.5 sm:hidden">
                      <StatusPill
                        status={r.executable ? "executable" : r.discovered ? "vault-discovered" : "read-only"}
                      />
                      {!r.funded && (
                        <span className="text-[11.5px] text-text-3">
                          No liquidity
                        </span>
                      )}
                    </span>
                    {r.address ? (
                      <a
                        className="num text-[12px] text-text-3 hover:text-accent"
                        href={explorerAddress(r.address)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {short(r.address, 6)}
                      </a>
                    ) : (
                      <span
                        className="num text-[12px] text-text-3"
                        title={r.id}
                      >
                        market id {short(r.id, 6)}
                      </span>
                    )}
                  </td>
                  <td className="hidden px-4 py-2.5 text-text-2 sm:table-cell">
                    {KIND[r.kind] ?? r.kind}
                  </td>
                  <td className="num px-4 py-2.5 text-right">
                    {live ? (
                      valueFor(r, s)
                        .split(" / ")
                        .map((x, i) => (
                          <span
                            key={i}
                            className="block whitespace-nowrap sm:inline"
                          >
                            {i > 0 && (
                              <span className="hidden sm:inline"> / </span>
                            )}
                            {x}
                          </span>
                        ))
                    ) : (
                      <span className="skeleton inline-block h-4 w-16 align-middle" />
                    )}
                  </td>
                  <td className="hidden px-4 py-2.5 sm:table-cell">
                    <StatusPill
                      status={r.executable ? "executable" : r.discovered ? "vault-discovered" : "read-only"}
                    />
                    {!r.funded && (
                      <p className="mt-0.5 text-[11.5px] text-text-3">
                        No liquidity
                      </p>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {minorCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-2.5 text-[12.5px] text-text-3">
          <span>{showMinor ? `Showing all ${rows.length}, including ${minorCount} trial or small vaults` : `${minorCount} trial or small vaults hidden`}</span>
          <button onClick={() => setShowMinor((v) => !v)} aria-pressed={showMinor} className="font-medium text-accent hover:text-accent-ink">
            {showMinor ? "Hide them" : "Show all"}
          </button>
        </div>
      )}
    </section>
  );
}

function headerFor(kind: string) {
  if (kind === "erc4626-vault") return "Total assets";
  if (kind === "morpho-market") return "Lent / borrowed";
  if (kind === "uniswap-v4-pool") return "Indexed";
  if (kind === "orbio-exchange") return "For sale";
  if (kind === "delta-vault") return "In the vault";
  if (kind === "priors-pool") return "Lent / idle";
  if (kind === "texel-credits") return "USDG held";
  if (kind === "blend-basket") return "Shares";
  return "Reserves";
}

function valueFor(r: Row, s: Record<string, string> | undefined) {
  if (!s) return "n/a";
  if (r.kind === "erc4626-vault")
    return s.totalAssets
      ? `${compact(s.totalAssets, r.dec[0] ?? 18)} ${r.sym[0] ?? ""}`
      : "n/a";
  if (r.kind === "blend-basket") return s.totalSupply ? compact(s.totalSupply, 18) : "n/a";
  if (r.kind === "texel-credits") return s.usdgHeld ? `${compact(s.usdgHeld, r.dec[0] ?? 6)} ${r.sym[0] ?? "USDG"}` : "n/a";
  if (r.kind === "priors-pool") {
    const d = r.dec[0] ?? 6;
    if (!s.totalAssets || !s.poolLiquidity) return "n/a";
    return `${compact(String(BigInt(s.totalAssets) - BigInt(s.poolLiquidity)), d)} / ${compact(s.poolLiquidity, d)} ${r.sym[0] ?? ""}`;
  }
  if (r.kind === "morpho-market") {
    const d = r.dec[0] ?? 18;
    return s.totalSupplyAssets
      ? `${compact(s.totalSupplyAssets, d)} / ${compact(s.totalBorrowAssets ?? "0", d)} ${r.sym[0] ?? ""}`
      : "n/a";
  }
  if (r.kind === "orbio-exchange")
    return s.creditAtoms ? `${compact(s.creditAtoms, r.dec[1] ?? 6)} ${r.sym[1] ?? "CREDIT"} for ${compact(s.usdgAtoms ?? "0", r.dec[0] ?? 6)} ${r.sym[0] ?? "USDG"}` : "n/a";
  if (s.reserve0 !== undefined)
    return `${compact(s.reserve0, r.dec[0] ?? 18)} ${r.sym[0]} / ${compact(s.reserve1 ?? "0", r.dec[1] ?? 18)} ${r.sym[1]}`;
  return "n/a";
}
