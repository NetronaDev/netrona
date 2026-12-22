import Link from "next/link";
import { AsOfBlock } from "@/components/as-of-block";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { coreToken, explorerAddress, isWorkflowVault, marketLabel, noLiquidity, minorVault, tokenLabel } from "@netrona/sdk";
import { ProtocolIcon } from "@/components/tokens";
import { StatusPill } from "@/components/ui";
import { Arrow, ExternalIcon } from "@/components/brand";
import { CopyButton } from "@/components/copy-button";
import { LiveMarkets } from "@/components/live-markets";
import { protocolGraph, getRegistry, snapshot, indexMeta } from "@/lib/server/data";
import { actionLabel, short } from "@/lib/format";

export const dynamic = "force-static";
export const revalidate = 60;
export const dynamicParams = false;

export function generateStaticParams() {
  return snapshot.protocols.map((p) => ({ id: p.id }));
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const p = snapshot.protocols.find((x) => x.id === id);
  return {
    title: p?.name ?? "Protocol",
    ...(p && { description: `${p.name} on Robinhood Chain: contracts, markets and executable actions, indexed by Netrona from chain state.` }),
  };
}

export default async function ProtocolPage({ params }: { params: Promise<{ id: string }> }) {
  const registry = await getRegistry();
  const { id } = await params;
  const p = registry.protocols.find((x) => x.id === id);
  if (!p) notFound();
  // funded markets first; an empty market is still listed, as a fact
  const markets = registry.markets.filter((m) => m.protocolId === id).sort((a, b) => Number(!!noLiquidity(a)) - Number(!!noLiquidity(b)) || Number(!!minorVault(a, registry.block)) - Number(!!minorVault(b, registry.block)));
  const funded = markets.filter((m) => !noLiquidity(m)).length;
  const actions = protocolGraph(registry).actions.filter((e) => e.protocolId === id);
  const live = actions.filter((a) => a.status === "executable").length;
  const rows = markets.slice(0, 200).map((m) => ({
    id: m.id,
    kind: m.kind,
    label: marketLabel(registry, m),
    address: m.address ?? null,
    tokens: m.tokens,
    dec: m.tokens.map((t) => coreToken(t)?.decimals ?? 18),
    sym: m.tokens.map((t) => tokenLabel(registry, t)),
    decimals: m.decimals ?? null,
    executable: actions.some((a) => a.marketId === m.id && a.status === "executable"),
    funded: !noLiquidity(m),
    minor: !!minorVault(m, registry.block),
    discovered: m.kind === "erc4626-vault" && !isWorkflowVault(m.address),
  }));
  const supported = p.integration === "supported";

  return (
    <div className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6">
      <Link href="/explorer" className="eyebrow inline-flex items-center gap-1.5 transition-colors hover:text-text">
        <span aria-hidden>←</span> Explorer
      </Link>
      <div className="mt-5 flex flex-wrap items-end justify-between gap-6">
        <div className="flex min-w-0 items-center gap-4">
          <ProtocolIcon name={p.name} size={56} />
          <div className="min-w-0">
            <h1 className="display text-[40px] sm:text-[56px]">{p.name}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <StatusPill status={p.integration} />
              {supported &&
                p.actions.map((a) => (
                  <span key={a} className="rounded bg-raised px-1.5 py-0.5 text-[12px] text-text-2">
                    {actionLabel(a)}
                  </span>
                ))}
              {p.adapterIds.map((a) => (
                <span key={a} className="rounded border border-line px-1.5 py-0.5 font-mono text-[11.5px] text-text-3">
                  adapter {a}
                </span>
              ))}
            </div>
          </div>
        </div>
        <div className="flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row [&>a]:w-full sm:[&>a]:w-auto">
          <Link href="/graph" className="btn btn-secondary">
            Show on the map
          </Link>
          {supported ? (
            <Link href={`/composer?protocol=${p.id}`} className="btn btn-primary">
              Use in a workflow <Arrow size={14} />
            </Link>
          ) : p.adapterIds.length === 0 && (
            <Link href="/developers" className="btn btn-dark">
              Write an adapter <Arrow size={14} />
            </Link>
          )}
        </div>
      </div>

      <dl className="mt-10 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line md:grid-cols-4">
        {[
          ["Markets indexed", p.indexed.markets.toLocaleString("en-US"), null],
          ["Funded now", funded.toLocaleString("en-US"), p.indexed.markets ? `${Math.round((funded / p.indexed.markets) * 100)}% of markets` : null],
          ["Executable actions", live.toLocaleString("en-US"), supported ? "market and direction pairs" : null],
          ["Contracts", p.contracts.length.toLocaleString("en-US"), null],
        ].map(([k, v, hint]) => (
          <div key={k} className="bg-card px-4 py-4 sm:px-5">
            <dt className="text-[12px] text-text-3">{k}</dt>
            <dd className="num mt-0.5 text-[24px]">{v}</dd>
            {hint && <dd className="text-[12px] text-text-3">{hint}</dd>}
          </div>
        ))}
      </dl>
      <p className="eyebrow mt-2 px-1"><AsOfBlock block={registry.block} at={indexMeta(registry).indexedAt} prefix="Indexed by Netrona as of block" /></p>

      <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-4">
          {p.indexed.notes && p.indexed.notes.length > 0 && (
            <ul className="space-y-1 rounded-xl border border-line bg-card px-5 py-3 text-[13.5px] text-text-2">
              {p.indexed.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          <LiveMarkets protocolId={p.id} rows={rows} total={markets.length} />
        </div>

        <aside className="space-y-6 lg:sticky lg:top-20 lg:self-start">
          <section className="rounded-xl border border-line bg-card p-5">
            <p className="eyebrow mb-3">Contracts</p>
            <ul className="space-y-3">
              {p.contracts.map((c) => (
                <li key={c.address} className="border-b border-line pb-3 last:border-0 last:pb-0">
                  <p className="text-[13px] text-text-2">{c.role}</p>
                  <div className="mt-1 flex items-center justify-between gap-2">
                    <a href={explorerAddress(c.address)} target="_blank" rel="noreferrer" className="num inline-flex items-center gap-1 text-[13.5px] hover:text-accent">
                      {short(c.address, 6)} <ExternalIcon />
                    </a>
                    <CopyButton value={c.address} />
                  </div>
                  {c.interfaces && c.interfaces.length > 0 && <p className="mt-1 font-mono text-[11.5px] text-text-3">{c.interfaces.join(", ")}</p>}
                </li>
              ))}
            </ul>
          </section>
          <section className="rounded-xl border border-line bg-card p-5">
            <p className="eyebrow mb-3">About · {p.metadata.source === "developer-submitted" ? "text from the protocol team" : "text from Netrona"}</p>
            <p className="text-[14px] text-text-2">{p.metadata.description}</p>
            {(p.metadata.website || p.metadata.docs) && (
              <div className="mt-3 flex flex-wrap gap-3 text-[13.5px]">
                {p.metadata.website && (
                  <a href={p.metadata.website} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent hover:text-accent-ink">
                    Website <ExternalIcon />
                  </a>
                )}
                {p.metadata.docs && (
                  <a href={p.metadata.docs} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent hover:text-accent-ink">
                    Docs <ExternalIcon />
                  </a>
                )}
              </div>
            )}
            <p className="mt-4 border-t border-line pt-3 text-[12.5px] text-text-3">Indexed from public contracts, with no listing deal.</p>
          </section>
        </aside>
      </div>
    </div>
  );
}
