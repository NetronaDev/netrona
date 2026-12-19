import Link from "next/link";
import { FAMILY_LABEL, coreToken, explorerAddress, type DetectedFactory, type DetectedPool } from "@netrona/sdk";
import { TokenIcon } from "@/components/tokens";
import { StatusPill } from "@/components/ui";
import { short } from "@/lib/format";
import { DESIGN_LOGO, factoryProject } from "@/lib/factory-projects";

const funded = (p: DetectedPool) => (p.state.liquidity !== undefined ? BigInt(p.state.liquidity) > 0n : BigInt(p.state.reserve0 ?? 0) > 0n && BigInt(p.state.reserve1 ?? 0) > 0n);
const sym = (a: string) => coreToken(a)?.symbol ?? short(a);

function title(f: DetectedFactory) {
  const name = FAMILY_LABEL[f.family];
  if (f.integrated) return `${name}, integrated`;
  if (f.confidence === "exact") return `Identical to ${name}`;
  if (f.confidence === "compatible") return `${name} compatible`;
  return `Not a ${name} match`;
}

const CONF: Record<DetectedFactory["confidence"], { label: string; cls: string }> = {
  exact: { label: "Exact copy", cls: "bg-up/10 text-up" },
  compatible: { label: "Compatible", cls: "bg-raised text-text" },
  none: { label: "Not matched", cls: "border border-line-strong text-text-3" },
};

function Check({ pass }: { pass: boolean | null }) {
  if (pass === null)
    return (
      <span className="mt-0.5 inline-grid h-4 w-4 shrink-0 place-items-center rounded-full bg-raised text-[10px] text-text-3" aria-label="Not applicable">
        ·
      </span>
    );
  return (
    <span className={`mt-0.5 inline-grid h-4 w-4 shrink-0 place-items-center rounded-full text-[10px] ${pass ? "bg-up/15 text-up" : "bg-down/15 text-down"}`} aria-label={pass ? "Passed" : "Failed"}>
      {pass ? "✓" : "✕"}
    </span>
  );
}

/** The operator's logo when the factory is known; otherwise the copied design's logo, greyed, with its version. */
function FactoryLogo({ f }: { f: DetectedFactory }) {
  const project = factoryProject(f.address);
  const version = f.family === "uniswap-v2" ? "V2" : "V3";
  if (project)
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={project.logo} alt="" width={32} height={32} className="h-8 w-8 shrink-0 rounded-md object-cover" aria-hidden />
    );
  return (
    <span className="relative h-8 w-8 shrink-0" aria-hidden>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={DESIGN_LOGO} alt="" width={32} height={32} className="h-8 w-8 rounded-md bg-raised object-contain p-1 opacity-60 grayscale" />
      <span className="absolute -bottom-1 -right-1 rounded bg-ink px-1 font-display text-[9px] leading-[14px] text-ink-text">{version}</span>
    </span>
  );
}

function FactoryRow({ f, block }: { f: DetectedFactory; block: number }) {
  const project = factoryProject(f.address);
  const listedFunded = f.listedPools.filter(funded).length;
  const failed = f.checks.filter((c) => !c.pass);
  return (
    <li className="border-b border-line last:border-0">
      <details className="group">
        <summary className="grid cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 py-3.5 transition-colors duration-150 hover:bg-bg sm:px-5 md:grid-cols-[minmax(0,1.6fr)_120px_minmax(0,1fr)_minmax(0,1fr)_110px_20px] [&::-webkit-details-marker]:hidden">
          <span className="flex min-w-0 items-center gap-3">
            <FactoryLogo f={f} />
            <span className="min-w-0">
              <span className="block truncate font-medium">{project && !f.integrated ? project.name : title(f)}</span>
              <span className="num block truncate text-[12px] text-text-3">
                Factory {short(f.address)}
              </span>
            </span>
          </span>
          <span className="justify-self-end md:justify-self-start">
            <span className={`inline-flex whitespace-nowrap rounded px-1.5 py-0.5 text-[12px] font-medium ${CONF[f.confidence].cls}`}>{f.integrated ? "Reference" : CONF[f.confidence].label}</span>
          </span>
          <span className="col-span-2 flex items-baseline justify-between gap-2 text-[13px] md:col-span-1 md:block">
            <span className="text-text-3 md:hidden">Pools</span>
            <span>
              <span className="num">{f.pools.toLocaleString("en-US")}</span>{" "}
              <span className="text-text-3">{f.poolsCounted === "total" ? "in total" : f.firstSeenBlock ? `since block ${f.firstSeenBlock.toLocaleString("en-US")}` : "seen"}</span>
            </span>
          </span>
          <span className="col-span-2 flex items-baseline justify-between gap-2 text-[13px] md:col-span-1 md:block">
            <span className="text-text-3 md:hidden">Between listed tokens</span>
            {f.confidence === "none" ? (
              <span className="text-text-3">{failed.length} of {f.checks.length} checks missed</span>
            ) : f.integrated ? (
              <Link href="/explorer/uniswap-v3" className="text-text-2 underline decoration-line-strong underline-offset-2 hover:text-text">
                On the protocol page
              </Link>
            ) : (
              <span>
                <span className="num">{f.listedPools.length}</span> <span className="text-text-3">· {listedFunded} funded</span>
              </span>
            )}
          </span>
          <span className="hidden md:block">
            <StatusPill status={f.integrated ? "supported" : "read-only"} />
          </span>
          <span className="hidden text-text-3 transition-transform duration-150 group-open:rotate-90 md:block" aria-hidden>
            ›
          </span>
        </summary>

        <div className="grid gap-6 border-t border-line bg-bg px-4 py-5 sm:px-5 md:grid-cols-2">
          <div>
            <p className="eyebrow mb-3">Checks read on chain</p>
            <ul className="space-y-2 text-[13.5px]">
              {f.checks.map((c) => (
                <li key={c.id} className="flex gap-2.5">
                  <Check pass={c.pass} />
                  <span className={c.pass ? "text-text-2" : "text-text"}>{c.label}</span>
                </li>
              ))}
              {f.family !== "erc4626" && (
                <li className="flex gap-2.5">
                  <Check pass={f.family === "uniswap-v2" ? null : f.confidence === "exact"} />
                  <span className="text-text-2">
                    {f.family === "uniswap-v2" ? "No integrated Uniswap V2 to compare code with" : "Factory and pool code equal the integrated Uniswap V3"}
                  </span>
                </li>
              )}
            </ul>
            <p className="mt-4 text-[12.5px] text-text-3">
              Sample pool{" "}
              {f.samplePool ? (
                <a href={explorerAddress(f.samplePool)} target="_blank" rel="noreferrer" className="num underline decoration-line-strong underline-offset-2 hover:text-text">
                  {short(f.samplePool)}
                </a>
              ) : (
                "none"
              )}
              {" · "}
              <a href={explorerAddress(f.address)} target="_blank" rel="noreferrer" className="underline decoration-line-strong underline-offset-2 hover:text-text">
                Factory on the block explorer
              </a>
              {" · "}checked at block {block.toLocaleString("en-US")}
            </p>
          </div>
          {!f.integrated && f.confidence !== "none" && (
            <div>
              <p className="eyebrow mb-3">Pools between listed tokens</p>
              {f.listedPools.length === 0 ? (
                <p className="text-[13.5px] text-text-3">None. Its pools pair tokens Netrona does not list.</p>
              ) : (
                <ul className="divide-y divide-line rounded-lg border border-line bg-card text-[13.5px]">
                  {f.listedPools.slice(0, 12).map((p) => (
                    <li key={p.address} className="flex items-center justify-between gap-3 px-3 py-2">
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="flex -space-x-1.5">
                          <TokenIcon symbol={sym(p.tokens[0])} size={18} />
                          <TokenIcon symbol={sym(p.tokens[1])} size={18} />
                        </span>
                        <span className="truncate">
                          {sym(p.tokens[0])} / {sym(p.tokens[1])}
                          {p.fee !== undefined && <span className="text-text-3"> · {p.fee / 10000}%</span>}
                        </span>
                      </span>
                      <a href={explorerAddress(p.address)} target="_blank" rel="noreferrer" className="flex shrink-0 items-center gap-2 text-text-3 hover:text-text">
                        <span className={funded(p) ? "text-up" : ""}>{funded(p) ? "Funded" : "Empty"}</span>
                        <span className="num">{short(p.address)}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              )}
              {f.listedPools.length > 12 && <p className="mt-2 text-[12.5px] text-text-3">And {f.listedPools.length - 12} more in the API.</p>}
            </div>
          )}
        </div>
      </details>
    </li>
  );
}

export function FamiliesList({ factories, block, through }: { factories: DetectedFactory[]; block: number; through: number | null }) {
  if (!factories.length) {
    return (
      <div className="rounded-xl border border-line bg-card px-6 py-10 text-center">
        <p className="font-medium">No factory scan in this index yet</p>
        <p className="mt-1 text-[14px] text-text-2">The next indexer pass reads pool-creation events from every contract and lists what it finds here.</p>
      </div>
    );
  }
  const matched = factories.filter((f) => f.confidence !== "none");
  const other = factories.filter((f) => f.confidence === "none");
  const listed = matched.filter((f) => !f.integrated).flatMap((f) => f.listedPools);
  const head = (
    <div className="hidden grid-cols-[minmax(0,1.6fr)_120px_minmax(0,1fr)_minmax(0,1fr)_110px_20px] gap-4 border-b border-line bg-bg-deep px-5 py-2.5 text-[12px] text-text-3 md:grid">
      <span>Factory</span>
      <span>Match</span>
      <span>Pools</span>
      <span>Between listed tokens</span>
      <span>Integration</span>
      <span />
    </div>
  );
  return (
    <>
      <p className="mb-6 max-w-3xl text-[14.5px] text-text-2">
        Factories built from a design Netrona can already read. Their pool-creation events give them away, and read-only calls then test them. Only a factory passing every
        test gets a label. For now their pools can be viewed, not used in a plan.{" "}
        <Link href="/docs#families" className="underline decoration-line-strong underline-offset-2 hover:text-text">
          How detection works
        </Link>
      </p>
      <dl className="stagger mb-6 grid grid-cols-3 gap-px overflow-hidden rounded-xl border border-line bg-line">
        {[
          ["Factories matched", String(matched.length), `of ${factories.length} found`],
          ["Pools on them", matched.reduce((s, f) => s + f.pools, 0).toLocaleString("en-US"), "created by matched factories"],
          ["Listed-token pools", String(listed.length), `${listed.filter(funded).length} funded`],
        ].map(([k, v, hint]) => (
          <div key={k} className="bg-card px-3 py-3 sm:px-5 sm:py-4">
            <dt className="text-[12px] text-text-3">{k}</dt>
            <dd className="num mt-0.5 text-[20px] sm:text-[24px]">{v}</dd>
            <dd className="text-[12px] text-text-3">{hint}</dd>
          </div>
        ))}
      </dl>
      <div className="overflow-hidden rounded-xl border border-line bg-card">
        {head}
        <ul className="stagger">
          {matched.map((f) => (
            <FactoryRow key={`${f.family}:${f.address}`} f={f} block={block} />
          ))}
        </ul>
      </div>
      {other.length > 0 && (
        <>
          <h2 className="mt-10 mb-1 font-medium">No match</h2>
          <p className="mb-4 text-[13.5px] text-text-2">They emit the same event yet miss one or more tests, so no label is given. Expand a row for the details.</p>
          <div className="overflow-hidden rounded-xl border border-line bg-card">
            {head}
            <ul>
              {other.map((f) => (
                <FactoryRow key={`${f.family}:${f.address}`} f={f} block={block} />
              ))}
            </ul>
          </div>
        </>
      )}
      <p className="mt-3 px-1 text-[12.5px] text-text-3">
        {through ? `Pool-creation events checked up to block ${through.toLocaleString("en-US")}. ` : ""}The complete list in JSON lives at{" "}
        <a href="/api/v1/families" className="underline decoration-line-strong underline-offset-2 hover:text-text">
          /api/v1/families
        </a>
        .
      </p>
    </>
  );
}
