import Link from "next/link";
import { noLiquidity, publicDiscovered } from "@netrona/sdk";
import { ProtocolIcon } from "@/components/tokens";
import { PageHeader, StatusPill } from "@/components/ui";
import { Arrow } from "@/components/brand";
import { DiscoveredList } from "@/components/explorer/discovered-list";
import { FamiliesList } from "@/components/explorer/families-list";
import { getRegistry, indexMeta } from "@/lib/server/data";
import { AsOfBlock } from "@/components/as-of-block";
import { actionLabel, short } from "@/lib/format";

const CATEGORY: Record<string, string> = { amm: "AMM", dlmm: "DLMM", lending: "Lending", vault: "Vaults", wrapper: "Wrapper", rwa: "Tokenized stocks", unknown: "Unknown" };

export async function ExplorerView({ tab }: { tab: "protocols" | "new" | "families" }) {
  const registry = await getRegistry();
  const families = registry.families ?? [];
  // executable protocols first, then by number of markets
  const protocols = [...registry.protocols]
    .map((p) => ({ p, funded: registry.markets.filter((m) => m.protocolId === p.id && !noLiquidity(m)).length }))
    .sort((a, b) => Number(b.p.integration === "supported") - Number(a.p.integration === "supported") || b.p.indexed.markets - a.p.indexed.markets);
  const totals = {
    executable: registry.protocols.filter((p) => p.integration === "supported").length,
    markets: protocols.reduce((s, x) => s + x.p.indexed.markets, 0),
    funded: protocols.reduce((s, x) => s + x.funded, 0),
  };

  return (
    <div className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6">
      <PageHeader
        eyebrow={<AsOfBlock block={registry.block} at={indexMeta(registry).indexedAt} prefix="Protocols · block" />}
        title="What runs on Robinhood Chain"
        lede="Each row is indexed from factory events and read from its contracts at the newest block. Netrona records the facts, every description names its author, and nothing is scored or ranked."
      />

      <nav aria-label="Explorer sections" className="scroll-x mb-6 flex gap-1 overflow-x-auto border-b border-line">
        {[
          { href: "/explorer", label: "Protocols", n: registry.protocols.length, on: tab === "protocols" },
          { href: "/explorer/families", label: "Detected designs", n: families.filter((f) => f.confidence !== "none").length, on: tab === "families" },
          { href: "/explorer/new", label: "Newly deployed contracts", n: registry.discovered.length, on: tab === "new" },
        ].map((t) => (
          <Link
            key={t.href}
            href={t.href}
            aria-current={t.on ? "page" : undefined}
            className={`-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-2.5 text-[14px] transition-colors duration-150 ${t.on ? "border-accent text-text" : "border-transparent text-text-2 hover:text-text"}`}
          >
            {t.label} <span className="num text-text-3">{t.n}</span>
          </Link>
        ))}
      </nav>

      {tab === "families" ? (
        <FamiliesList factories={families} block={registry.block} through={registry.familiesThrough ?? null} />
      ) : tab === "protocols" ? (
        <>
          <dl className="stagger mb-6 grid grid-cols-3 gap-px overflow-hidden rounded-xl border border-line bg-line">
            {[
              ["Executable protocols", `${totals.executable} of ${registry.protocols.length}`],
              ["Markets indexed", totals.markets.toLocaleString("en-US")],
              ["Funded markets", totals.funded.toLocaleString("en-US")],
            ].map(([k, v]) => (
              <div key={k} className="bg-card px-4 py-3 sm:px-5 sm:py-4">
                <dt className="text-[12px] text-text-3">{k}</dt>
                <dd className="num mt-0.5 text-[20px] sm:text-[24px]">{v}</dd>
              </div>
            ))}
          </dl>

          <div className="overflow-hidden rounded-xl border border-line bg-card">
            <div className="hidden grid-cols-[minmax(0,1.6fr)_140px_120px_minmax(0,1.2fr)_minmax(150px,1fr)_24px] gap-4 border-b border-line bg-bg-deep px-5 py-2.5 text-[12px] text-text-3 md:grid">
              <span>Protocol</span>
              <span>Category</span>
              <span>Integration</span>
              <span>Actions</span>
              <span className="text-right">Markets · funded</span>
              <span />
            </div>
            <ul className="stagger">
              {protocols.map(({ p, funded }) => {
                const share = p.indexed.markets ? funded / p.indexed.markets : 0;
                return (
                  <li key={p.id} className="border-b border-line last:border-0">
                    <Link
                      href={`/explorer/${p.id}`}
                      className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 py-3.5 transition-colors duration-150 hover:bg-bg sm:px-5 md:grid-cols-[minmax(0,1.6fr)_140px_120px_minmax(0,1.2fr)_minmax(150px,1fr)_24px]"
                    >
                      <span className="flex min-w-0 items-center gap-3">
                        <ProtocolIcon name={p.name} size={32} />
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{p.name}</span>
                          <span className="num block text-[12px] text-text-3">{short(p.contracts[0]?.address ?? "")}</span>
                        </span>
                      </span>
                      <span className="hidden text-[14px] text-text-2 md:block">{CATEGORY[p.category] ?? p.category}</span>
                      <span className="justify-self-end md:justify-self-start">
                        <StatusPill status={p.integration} />
                      </span>
                      <span className="col-span-2 flex flex-wrap gap-1 md:col-span-1">
                        {p.integration === "supported" && p.actions.length ? (
                          p.actions.map((a) => (
                            <span key={a} className="rounded bg-raised px-1.5 py-0.5 text-[12px] text-text-2">
                              {actionLabel(a)}
                            </span>
                          ))
                        ) : (
                          <span className="text-[13px] text-text-3">{p.integration === "supported" ? "Wrapping" : "Read only"}</span>
                        )}
                      </span>
                      <span className="col-span-2 md:col-span-1">
                        <span className="flex items-baseline justify-between gap-2 text-[13px] md:justify-end">
                          <span className="text-text-3 md:hidden">Markets · funded</span>
                          <span className="num">
                            {p.indexed.markets.toLocaleString("en-US")} <span className="text-text-3">· {funded.toLocaleString("en-US")}</span>
                          </span>
                        </span>
                        {p.indexed.markets > 0 && (
                          <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-raised" aria-hidden>
                            <span className="block h-full rounded-full bg-up/70" style={{ width: `${Math.max(2, Math.round(share * 100))}%` }} />
                          </span>
                        )}
                      </span>
                      <span className="hidden text-text-3 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-text md:block">
                        <Arrow size={14} />
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
          <p className="mt-3 px-1 text-[12.5px] text-text-3">
            Funded means the market has liquidity at this moment. Protocol not here?{" "}
            <Link href="/developers" className="underline decoration-line-strong underline-offset-2 hover:text-text">
              Add an adapter
            </Link>
            .
          </p>
        </>
      ) : (
        <DiscoveredList
          through={registry.discoveredThrough ?? null}
          rows={registry.discovered.map(publicDiscovered).map((d) => ({ address: d.address, symbol: d.symbol ?? null, name: d.name ?? null, classification: d.classification, interfaces: d.interfaces, block: d.block, family: d.family?.confidence === "compatible" || d.family?.confidence === "exact" ? "ERC-4626 compatible" : null }))}
        />
      )}
    </div>
  );
}
