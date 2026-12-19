import Link from "next/link";
import type { Metadata, ResolvingMetadata } from "next";
import { AsOfBlock } from "@/components/as-of-block";
import { CORE_TOKENS, adapters, explorerAddress, noLiquidity } from "@netrona/sdk";
import { WorkflowStory } from "@/components/home/workflow-story";
import { WorkflowCalc } from "@/components/home/workflow-calc";
import { HeroGraph } from "@/components/hero-graph";
import { LiveTicker } from "@/components/live-activity";
import { RouteProbe } from "@/components/route-probe";
import { Arrow, ExternalIcon } from "@/components/brand";
import { ProtocolIcon, TokenIcon } from "@/components/tokens";
import { CodeBlock } from "@/components/code-block";
import { FeatureCards } from "@/components/features/soon";
import { allLive } from "@/lib/features";
import { protocolGraph, getRegistry, deployment, indexMeta, snapshotMeta } from "@/lib/server/data";
import { actionLabel, short } from "@/lib/format";

const API_SAMPLE = `# best route, quoted on chain
curl "$NETRONA/api/v1/routes?from=ETH&to=USDG&amount=0.1"

# turn a goal into a workflow
curl -X POST $NETRONA/api/v1/intent \\
  -d '{"text":"convert 100 USDG to TSLA"}'

# plan + simulate for a wallet (nothing is signed)
curl -X POST $NETRONA/api/v1/workflows/plan \\
  -d '{"workflow":{...},"user":"0xYou"}'`;

export const dynamic = "force-static";
export const revalidate = 60;

// The layout's relative canonical ("./") resolves to /index on the home page; point it at the site root.
export async function generateMetadata(_: unknown, parent: ResolvingMetadata): Promise<Metadata> {
  const p = await parent;
  return { alternates: { canonical: "/" }, openGraph: { ...(p.openGraph as Metadata["openGraph"]), url: "/" } };
}

export default async function Home() {
  const registry = await getRegistry();
  const snap = snapshotMeta();
  const g = protocolGraph(registry);
  const executable = g.actions.filter((e) => e.status === "executable").length;
  const supported = registry.protocols.filter((p) => p.integration === "supported").length;
  const live = registry.markets.filter((m) => !noLiquidity(m));
  const vaults = live.filter((m) => m.kind === "erc4626-vault").length;
  const pools = live.filter((m) => m.kind.includes("pool") && m.kind !== "uniswap-v4-pool").length;
  const lending = live.filter((m) => m.kind === "morpho-market").length;
  const atomic = !!deployment();

  return (
    <>
      {/* Hero */}
      <section className="relative overflow-hidden border-b border-line">
        <div className="grid-paper pointer-events-none absolute inset-0 opacity-60 [mask-image:radial-gradient(ellipse_at_70%_40%,black,transparent_70%)]" aria-hidden />
        <div className="relative mx-auto grid max-w-[1280px] grid-cols-[minmax(0,1fr)] items-center gap-10 px-4 pb-16 pt-14 sm:px-6 lg:grid-cols-[1.05fr_1fr] lg:pt-20">
          <div className="stagger">
            <p className="eyebrow mb-5">Protocol wiring · Robinhood Chain</p>
            <h1 className="display text-[44px] sm:text-[64px] lg:text-[72px] xl:text-[84px]">
              Wire Robinhood Chain
              <br />
              <span className="text-accent">into one plan.</span>
            </h1>
            <p className="mt-6 max-w-[520px] text-[16.5px] text-text-2">
              Pick actions from any protocol found on chain: a swap here, a vault deposit there. Netrona joins them into one plan, rehearses it on the newest block, then hands it to your wallet.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/composer" className="btn btn-primary">
                Start a plan <Arrow />
              </Link>
              <Link href="/graph" className="btn btn-secondary">
                See the map
              </Link>
            </div>
            <p className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[12px] text-text-3">
              <AsOfBlock block={registry.block} at={indexMeta(registry).indexedAt} prefix="Market data at block" />
              <span title="Protocols and their contracts come from Netrona's full index pass">Protocols found by block {snap.snapshotBlock.toLocaleString("en-US")} · {snap.snapshotAt.slice(0, 10)}</span>
              <span>{supported} protocols ready to run</span>
              <span>{executable} actions ready</span>
            </p>
            <LiveTicker names={Object.fromEntries(registry.protocols.map((p) => [p.id, p.name]))} />
          </div>
          <div className="rise mx-auto w-full max-w-[560px]" style={{ animationDelay: "120ms" }}>
            <HeroGraph reg={registry} />
          </div>
        </div>
      </section>

      {/* Stats */}
      <section className="border-b border-line bg-card">
        <ul className="stagger mx-auto grid max-w-[1280px] grid-cols-2 px-4 sm:px-6 md:grid-cols-5" aria-label="Indexed on Robinhood Chain">
          {(
            [
              [registry.protocols.length, "protocols found", "/explorer"],
              [pools, "pools holding liquidity", "/explorer/uniswap-v3"],
              [vaults, "vaults with deposits", "/explorer/morpho-vaults"],
              [lending, "lending markets in use", "/explorer/morpho-blue"],
              [executable, "actions ready to run", "/graph"],
            ] as Array<[number, string, string]>
          ).map(([v, l, href], i) => (
            <li key={l} className={`border-line ${i > 0 ? "md:border-l" : ""} ${i % 2 === 1 ? "border-l md:border-l" : ""} ${i > 1 ? "border-t md:border-t-0" : ""} ${i === 4 ? "col-span-2 md:col-span-1" : ""}`}>
              <Link href={href} className="group block px-4 py-6 transition-colors hover:bg-bg md:px-5">
                <span className="eyebrow flex items-center justify-between gap-2">
                  {l}
                  <span className="text-text-3 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                    <Arrow size={12} />
                  </span>
                </span>
                <span className="num mt-1 block text-[28px] font-medium tracking-tight">{v.toLocaleString("en-US")}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      {/* Principles */}
      <section className="mx-auto max-w-[1280px] px-4 py-20 sm:px-6">
        <p className="eyebrow mb-3">What stays yours</p>
        <h2 className="display mb-8 text-[40px] sm:text-[48px]">Your wallet, your call.</h2>
        <div className="reveal-stagger grid gap-px overflow-hidden rounded-xl border border-line bg-line md:grid-cols-3">
          {[
            ["Open entry", "Any protocol with public contracts can be wired in. No listing deal needed."],
            ["Your custody", "Funds move from your wallet to the protocol. Once a transaction ends, the router holds nothing."],
            ["Rehearsed first", "A dry run on the newest block comes before your signature, listing every token in and out."],
            ["Exact spend", "You approve what a step uses. Netrona never asks for an unlimited allowance."],
            ["Facts, not ratings", "Protocol pages show what their contracts report. Nothing is scored or ranked."],
            ["Unknown stays unknown", "A contract Netrona cannot read is shown as found, with no actions offered."],
          ].map(([t, d]) => (
            <div key={t} className="bg-card p-6">
              <p className="font-medium">{t}</p>
              <p className="mt-1.5 text-[14px] text-text-2">{d}</p>
            </div>
          ))}
        </div>
      </section>

      {/* 04 One workflow, computed */}
      <section className="mx-auto max-w-[1280px] px-4 py-20 sm:px-6">
        <div className="reveal mb-8 flex flex-wrap items-end justify-between gap-6">
          <div>
            <p className="eyebrow mb-3">Try the numbers</p>
            <h2 className="display text-[40px] sm:text-[48px]">
              Type an amount.
              <br />
              Read a real quote.
            </h2>
          </div>
          <p className="max-w-md text-[15px] text-text-2">Each keystroke asks the chain again. The composer uses this exact math for the floor you accept, the approval and the price.</p>
        </div>
        <WorkflowCalc />
      </section>

      {/* 03 How it works: pinned scroll story with a section index */}
      <section className="relative bg-ink text-ink-text">
        <div className="grid-ink pointer-events-none absolute inset-0 opacity-40" aria-hidden />
        <div className="relative mx-auto max-w-[1280px] px-4 py-20 sm:px-6">
          <WorkflowStory
            steps={[
              {
                id: "discover",
                title: "Find",
                text: `Factories on chain tell Netrona which contracts exist and what each one accepts. No list is kept by hand. Market numbers refresh to the newest block when you open a page; the protocol set comes from the full pass at block ${snap.snapshotBlock.toLocaleString("en-US")}.`,
                visual: (
                  <ul className="grid gap-px overflow-hidden rounded-xl border border-ink-line bg-ink-line sm:grid-cols-2">
                    {registry.protocols.map((p) => (
                      <li key={p.id} className="flex items-center justify-between gap-3 bg-ink-2 px-4 py-3 text-ink-text">
                        <span className="flex min-w-0 items-center gap-2.5">
                          <ProtocolIcon name={p.name} size={22} />
                          <span className="truncate text-[14px]">{p.name}</span>
                        </span>
                        <span className="num text-[13px] text-ink-text-2">{p.indexed.markets.toLocaleString("en-US")}</span>
                      </li>
                    ))}
                  </ul>
                ),
              },
              {
                id: "link",
                title: "Connect",
                text: `A market is a wire from the token it takes to the token it gives back. Right now ${executable.toLocaleString("en-US")} of those wires can carry a step.`,
                visual: (
                  <div className="flex flex-wrap gap-1.5">
                    {CORE_TOKENS.slice(0, 18).map((t) => (
                      <span key={t.address} className="inline-flex items-center gap-1.5 rounded-md border border-ink-line bg-ink-2 px-2 py-1 font-mono text-[12px] text-ink-text">
                        <TokenIcon symbol={t.symbol} address={t.address} size={14} />
                        {t.symbol}
                      </span>
                    ))}
                  </div>
                ),
              },
              {
                id: "simulate",
                title: "Rehearse",
                text: "Before your wallet opens, the plan gets a fresh quote and a dry run on the newest block. You see each token going in and out.",
                visual: <RouteProbe />,
              },
              {
                id: "sign",
                title: "Sign",
                text: atomic ? "Send it as one transaction through the Netrona router, or step by step to each protocol." : "Your wallet sends each step to the protocol contract itself.",
                visual: (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="rounded-xl border border-ink-line bg-ink-2 p-4 text-ink-text">
                      <p className="eyebrow-dark">You sign</p>
                      <p className="mt-1 text-[14px]">Nothing leaves without your signature, and each approval covers only what the step spends.</p>
                    </div>
                    <div className="rounded-xl border border-ink-line bg-ink-2 p-4 text-ink-text">
                      <p className="eyebrow-dark">Fees in view</p>
                      <p className="mt-1 text-[14px]">Protocols keep their own pool and vault fees. A Netrona fee, when there is one, appears before you sign.</p>
                    </div>
                  </div>
                ),
              },
            ]}
          />
        </div>
      </section>

      {/* 06 Proof */}
      <section className="border-t border-line">
        <div className="mx-auto max-w-[1280px] px-4 py-20 sm:px-6">
          <div className="reveal mb-8 flex flex-wrap items-end justify-between gap-6">
            <div>
              <p className="eyebrow mb-3">Receipts</p>
              <h2 className="display text-[40px] sm:text-[48px]">
                Read the contracts
                <br />
                we touch.
              </h2>
            </div>
            <p className="max-w-md text-[15px] text-text-2">
              Open any address below on the explorer. Netrona reads from and calls only these. The endpoints beside them return the same data, <AsOfBlock block={registry.block} at={indexMeta(registry).indexedAt} prefix="as of block" />.
            </p>
          </div>
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <ul className="reveal grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2">
              {registry.protocols.flatMap((p) =>
                p.contracts.map((c) => (
                  <li key={`${p.id}-${c.address}`} className="bg-card">
                    <a href={explorerAddress(c.address)} target="_blank" rel="noreferrer" className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-bg">
                      <span className="min-w-0">
                        <span className="block truncate text-[13.5px]">
                          {p.name} · {c.role}
                        </span>
                        <span className="num block text-[12px] text-text-3">{short(c.address, 6)}</span>
                      </span>
                      <span className="text-text-3">
                        <ExternalIcon />
                      </span>
                    </a>
                  </li>
                )),
              )}
            </ul>
            <ul className="reveal space-y-px self-start overflow-hidden rounded-xl border border-line bg-line">
              {[
                ["/api/health", "Our block next to the chain head"],
                ["/api/v1/registry", "Every protocol and market we track"],
                ["/api/v1/families", "Copies of known designs and their checks"],
                ["/api/v1/routes?from=USDG&to=TSLA&amount=100", "Price a route right now"],
              ].map(([u, d]) => (
                <li key={u} className="bg-card">
                  <a href={u} className="block px-4 py-3 transition-colors hover:bg-bg">
                    <span className="num block truncate text-[13px] text-accent">{u}</span>
                    <span className="block text-[12.5px] text-text-3">{d}</span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* Adapters */}
      <section className="mx-auto max-w-[1280px] px-4 py-20 sm:px-6">
        <div className="reveal mb-10 flex flex-wrap items-end justify-between gap-6">
          <div>
            <p className="eyebrow mb-3">Plug-ins</p>
            <h2 className="display text-[40px] sm:text-[48px]">
              Add a protocol,
              <br />
              not a rewrite.
            </h2>
          </div>
          <p className="max-w-md text-[15px] text-text-2">
            Each plug-in teaches Netrona to price, build and verify the actions of one protocol. Register a new plug-in and the map, the composer and the API can use it at once.
          </p>
        </div>
        <div className="reveal-stagger grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {adapters().map(({ spec, tier }) => {
            const p = registry.protocols.find((x) => x.id === spec.protocolId);
            return (
              <Link key={spec.id} href={`/explorer/${spec.protocolId}`} className="card-link flex flex-col rounded-xl border border-line bg-card p-5">
                <div className="flex items-center justify-between">
                  <ProtocolIcon name={spec.name} />
                  <span className="rounded bg-raised px-1.5 py-0.5 font-mono text-[11px] text-text-2">
                    {spec.id}@{spec.version}
                  </span>
                </div>
                <p className="mt-4 font-medium">{spec.name}</p>
                <p className="mt-1 text-[13px] text-text-2">{spec.actions.map(actionLabel).join(" · ")}</p>
                <p className="mt-auto flex items-center justify-between pt-4 font-mono text-[12px] text-text-3">
                  <span>
                    {(p?.indexed.markets ?? 0).toLocaleString("en-US")} markets · {tier}
                  </span>
                  <span className="text-accent">
                    <Arrow size={12} />
                  </span>
                </p>
              </Link>
            );
          })}
        </div>
      </section>

      {/* Builders */}
      <section className="border-y border-line bg-card">
        <div className="mx-auto grid max-w-[1280px] gap-10 px-4 py-20 sm:px-6 lg:grid-cols-2">
          <div className="reveal">
            <p className="eyebrow mb-3">API and agents</p>
            <h2 className="display text-[40px] sm:text-[48px]">
              Same engine,
              <br />
              open to your code.
            </h2>
            <p className="mt-5 max-w-md text-[15px] text-text-2">
              Each screen here calls a public endpoint you can call too: protocols, the map, routes, plans with a dry run, and positions. AI agents get the same tools over MCP. They draft; a person signs.
            </p>
            <div className="mt-6 flex gap-3">
              <Link href="/developers" className="btn btn-dark btn-sm">
                Read the API <Arrow />
              </Link>
            </div>
          </div>
          <CodeBlock className="reveal" code={API_SAMPLE} />
        </div>
      </section>

      {/* Coming soon */}
      <section className="mx-auto max-w-[1280px] px-4 pb-20 sm:px-6">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="eyebrow mb-3">{allLive ? "New" : "Coming soon"}</p>
            <h2 className="display text-[40px] sm:text-[48px]">{allLive ? "Just switched on." : "On the workbench."}</h2>
          </div>
          <Link href="/soon" className="inline-flex items-center gap-1.5 text-[14px] text-accent hover:text-accent-ink">
            See all five <Arrow />
          </Link>
        </div>
        <FeatureCards compact />
      </section>

      {/* Closing */}
      <section className="mx-auto max-w-[1280px] px-4 sm:px-6">
        <div className="reveal relative overflow-hidden rounded-2xl bg-ink px-6 py-14 text-ink-text sm:px-12">
          <div className="grid-ink pointer-events-none absolute inset-0 opacity-40" aria-hidden />
          <div className="relative flex flex-wrap items-end justify-between gap-6">
            <h2 className="display text-[44px] sm:text-[64px] lg:text-[80px]">
              Your next move
              <br />
              runs across protocols.
            </h2>
            <p className="eyebrow-dark absolute -top-8 left-0">Ready</p>
            <Link href="/composer" className="btn btn-primary">
              Start a plan <Arrow />
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
