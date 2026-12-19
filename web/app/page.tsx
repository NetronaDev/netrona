import Link from "next/link";
import type { Metadata, ResolvingMetadata } from "next";
import { AsOfBlock } from "@/components/as-of-block";
import { CORE_TOKENS, explorerAddress, noLiquidity } from "@netrona/sdk";
import { WorkflowStory } from "@/components/home/workflow-story";
import { WorkflowCalc } from "@/components/home/workflow-calc";
import { HeroGraph } from "@/components/hero-graph";
import { LiveTicker } from "@/components/live-activity";
import { RouteProbe } from "@/components/route-probe";
import { Arrow, ExternalIcon } from "@/components/brand";
import { TokenCA } from "@/components/token-ca";
import { ProtocolIcon, TokenIcon } from "@/components/tokens";
import { CodeBlock } from "@/components/code-block";
import { FeatureCards } from "@/components/features/soon";
import { allLive } from "@/lib/features";
import { protocolGraph, getRegistry, deployment, indexMeta, snapshotMeta } from "@/lib/server/data";
import { short } from "@/lib/format";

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
            <p className="eyebrow mb-5">Protocol composition · Robinhood Chain</p>
            <h1 className="display text-[44px] sm:text-[64px] lg:text-[72px] xl:text-[84px]">
              Every Robinhood Chain protocol,
              <br />
              <span className="text-accent">wired together.</span>
            </h1>
            <p className="mt-6 max-w-[520px] text-[16.5px] text-text-2">
              Netrona finds protocols from their own factory contracts, with no listing needed: Uniswap V3 and V4, Morpho Blue, <span className="whitespace-nowrap">ERC-4626</span> vaults and V2 or V3 compatible DEXes. It joins their actions into one plan, simulates it with eth_simulateV1 on the newest block, and executes each branch atomically in one NetronaRouter transaction.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/composer" className="btn btn-primary">
                Start a plan <Arrow />
              </Link>
              <Link href="/graph" className="btn btn-secondary">
                See the map
              </Link>
            </div>
            <TokenCA />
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
        <p className="eyebrow mb-3">Execution model</p>
        <h2 className="display mb-8 text-[40px] sm:text-[48px]">Checked on chain, signed by you.</h2>
        <div className="reveal-stagger grid gap-px overflow-clip rounded-xl border border-line bg-line md:grid-cols-3">
          {[
            ["Factory discovery", "Protocols enter from their factory events: PoolCreated, Initialize, CreateMarket and CreateVaultV2. No listing deal needed."],
            ["Non-custodial router", "NetronaRouter snapshots its balances before a plan and returns any excess after it, so it holds nothing between transactions."],
            ["eth_simulateV1 first", "Every call is simulated on the newest block with transfer tracing, listing each token in and out before you sign."],
            ["Exact ERC-20 approvals", "Each approval equals the amount its step spends. Netrona never requests an unlimited allowance."],
            ["Allowlisted adapters", "The router calls only adapters on its isAdapter allowlist, and each adapter calls only its protocol's official contracts."],
            ["Interface detection", "New contracts are probed for ERC-20, ERC-721, ERC-1155 and ERC-4626. One that no adapter can read is listed with no actions."],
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
              Read an on-chain quote.
            </h2>
          </div>
          <p className="max-w-md text-[15px] text-text-2">Each keystroke requests a fresh route quote from the chain. The composer uses the same math for minFinalOut, the exact approval and the price.</p>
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
                text: `Netrona scans factory events: PoolCreated from Uniswap V3, Initialize from the Uniswap V4 PoolManager, CreateMarket from Morpho Blue and CreateVaultV2 from Morpho. Market state refreshes to the newest block when you open a page; the protocol set comes from the full pass at block ${snap.snapshotBlock.toLocaleString("en-US")}.`,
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
                text: `Each market is an edge in the protocol graph, from the token it takes to the token it returns. Right now ${executable.toLocaleString("en-US")} of those edges can carry a step.`,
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
                title: "Simulate",
                text: "Before your wallet opens, the plan gets a fresh quote and an eth_simulateV1 run on the newest block. You see each token going in and out.",
                visual: <RouteProbe />,
              },
              {
                id: "sign",
                title: "Sign",
                text: atomic
                  ? "Send a branch as one NetronaRouter.execute call that reverts past its deadline or below minFinalOut, or step by step to each protocol. Wallets with EIP-5792 receive the steps as one wallet_sendCalls batch."
                  : "Your wallet sends each step to the protocol contract itself. Wallets with EIP-5792 receive the steps as one wallet_sendCalls batch.",
                visual: (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="rounded-xl border border-ink-line bg-ink-2 p-4 text-ink-text">
                      <p className="eyebrow-dark">You sign</p>
                      <p className="mt-1 text-[14px]">Nothing moves without your signature, and each ERC-20 approval covers only what its step spends.</p>
                    </div>
                    <div className="rounded-xl border border-ink-line bg-ink-2 p-4 text-ink-text">
                      <p className="eyebrow-dark">Fees in view</p>
                      <p className="mt-1 text-[14px]">Protocols keep their own pool and vault fees. The router fee comes from feeFor(), appears before you sign, and is capped at 50 bps by MAX_FEE_BPS.</p>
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
              <p className="eyebrow mb-3">Contract registry</p>
              <h2 className="display text-[40px] sm:text-[48px]">
                Read the contracts
                <br />
                Netrona calls.
              </h2>
            </div>
            <p className="max-w-md text-[15px] text-text-2">
              Open any address below on the explorer. Netrona reads from and calls only these. The JSON endpoints beside them return the same data, <AsOfBlock block={registry.block} at={indexMeta(registry).indexedAt} prefix="as of block" />.
            </p>
          </div>
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <ul className="reveal grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2">
              {registry.protocols
                .flatMap((p) => p.contracts.map((c) => ({ p, c })))
                .map(({ p, c }, i) => (
                  <li key={`${p.id}-${c.address}`} className={`bg-card ${i >= 6 ? "hidden sm:block" : ""}`}>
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
                ))}
              {registry.protocols.reduce((n, p) => n + p.contracts.length, 0) > 6 && (
                <li className="bg-card sm:hidden">
                  <Link href="/explorer" className="flex min-h-11 items-center px-4 text-[13.5px] text-accent">
                    All {registry.protocols.reduce((n, p) => n + p.contracts.length, 0)} contracts on Explorer
                  </Link>
                </li>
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
              Each screen here calls a public HTTP endpoint you can call too: protocols, the graph, routes, simulated plans and positions. The TypeScript SDK runs the same engine on viem. The MCP server prepares unsigned transactions for agents, and a person signs them.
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
          <Link href="/soon" className="inline-flex min-h-11 items-center gap-1.5 text-[14px] text-accent hover:text-accent-ink sm:min-h-0">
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
              Every protocol.
              <br />
              One plan.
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
