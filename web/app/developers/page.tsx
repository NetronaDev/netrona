import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { flags, site } from "@/lib/config";
import { AdapterRegistry } from "@/components/adapter-registry";
import { CodeBlock } from "@/components/code-block";
import { Arrow, ExternalIcon } from "@/components/brand";
import { Bot, Braces, Package, Plug } from "lucide-react";
import { STROKE } from "@/components/icons";
import { deployment } from "@/lib/server/data";

export const metadata: Metadata = {
  title: "Developers",
  description: "Netrona API, TypeScript SDK and MCP server: protocol discovery, the protocol graph, route quotes, planning and eth_simulateV1 simulation on Robinhood Chain.",
};

type Endpoint = { m: "GET" | "POST"; p: string; d: string; try?: string };

/** Endpoints grouped by what a builder is trying to do. `try` is a real request that opens the live JSON. */
const API: Array<{ group: string; items: Endpoint[] }> = [
  {
    group: "Protocols and markets",
    items: [
      {
        m: "GET",
        p: "/api/v1/registry",
        d: "Everything Netrona tracks in one response: protocols, markets, found contracts and the block they were read at.",
        try: "/api/v1/registry",
      },
      {
        m: "GET",
        p: "/api/v1/protocols",
        d: "Each protocol with its status, its actions and its contracts.",
        try: "/api/v1/protocols",
      },
      {
        m: "GET",
        p: "/api/v1/protocols/:id",
        d: "A single protocol in depth: markets, wires on the map, live state.",
        try: "/api/v1/protocols/morpho-blue",
      },
      {
        m: "GET",
        p: "/api/v1/markets?protocol=&token=&kind=",
        d: "Markets, narrowed by protocol, token or type.",
        try: "/api/v1/markets?protocol=uniswap-v3",
      },
      {
        m: "GET",
        p: "/api/v1/adapters",
        d: "Every adapter on record, with its tier, version, actions and limits.",
        try: "/api/v1/adapters",
      },
      {
        m: "GET",
        p: "/api/v1/graph",
        d: "The map itself: tokens, ready wires and faint wires.",
        try: "/api/v1/graph",
      },
      {
        m: "GET",
        p: "/api/v1/discovered",
        d: "Recent deployments and the interfaces Netrona spotted in them.",
        try: "/api/v1/discovered",
      },
      {
        m: "GET",
        p: "/api/v1/families",
        d: "Factories built from a known design (Uniswap V2, Uniswap V3), the checks behind each label, and their pools between listed tokens.",
        try: "/api/v1/families",
      },
    ],
  },
  {
    group: "Prices and plans",
    items: [
      {
        m: "GET",
        p: "/api/v1/routes?from=&to=&amount=",
        d: "All ready paths from one token to another, each priced on chain.",
        try: "/api/v1/routes?from=USDG&to=TSLA&amount=100",
      },
      {
        m: "POST",
        p: "/api/v1/intent",
        d: "{ text } or { intent } to a workflow spec, validated.",
      },
      {
        m: "POST",
        p: "/api/v1/workflows/validate",
        d: "{ workflow } to structural and asset-compatibility issues.",
      },
      {
        m: "POST",
        p: "/api/v1/workflows/plan",
        d: "{ workflow, user, simulate } to quotes, minimums, fees, approvals, transactions and a simulation.",
      },
    ],
  },
  {
    group: "Positions",
    items: [
      {
        m: "GET",
        p: "/api/v1/positions/:address",
        d: "For one address: tokens held, vault shares, and Morpho supply, debt and collateral.",
      },
      {
        m: "GET",
        p: "/api/v1/lp/:address",
        d: "Uniswap V3 and V4 positions still open, valued at today's price, with fees waiting to collect.",
      },
      {
        m: "GET",
        p: "/api/v1/activity",
        d: "The latest 600 blocks of swaps, deposits, withdrawals and Morpho actions in tracked markets, newest on top.",
      },
    ],
  },
];

const NTR_API: { group: string; items: Endpoint[] } = {
  group: "NTR",
  items: [
    { m: "GET", p: "/api/v1/ntr", d: "NTR supply read from the chain, the contracts that use it and what a balance opens. Add ?address= for one wallet.", try: "/api/v1/ntr" },
    { m: "GET", p: "/api/v1/ntr/pass?address=", d: "Whether a wallet's NTR balance opens Netrona Pass, how much is missing and how often the keeper checks its orders." },
    { m: "POST", p: "/api/v1/ntr/key", d: "Trade a signed EIP-4361 message for an access key. Send it as x-netrona-key and requests use that wallet's limits." },
    { m: "GET", p: "/api/v1/ntr/coin?address=", d: "Whether a Pons coin passes the listing checks, and how much NTR is locked behind it." },
  ],
};

const MCP: Array<[string, string]> = [
  [
    "discover_protocols",
    "Protocols, narrowed by category or status.",
  ],
  ["get_protocol_details", "One protocol: its contracts, markets and actions."],
  ["get_supported_actions", "Actions ready to run for a token or a market."],
  [
    "get_asset_compatibility",
    "Vaults, markets and swaps that take a given token.",
  ],
  ["get_wallet_positions", "What an address holds, protocol by protocol."],
  ["find_execution_routes", "Priced paths from one token to another."],
  ["build_workflow", "A plan drafted from a goal or a sentence."],
  ["validate_workflow", "Problems found in a plan."],
  ["simulate_workflow", "Price a plan and dry-run it for a wallet."],
  [
    "prepare_execution",
    "Transactions ready for the user's wallet, unsigned.",
  ],
  ["get_execution_status", "Whether sent transactions have landed."],
];
/** The automation tools follow the NetronaAutomation deployment, like the tools themselves. */
const mcpTools = (automation: boolean): Array<[string, string]> => [
  ...MCP,
  ["create_automation", automation ? "Transactions for a scheduled plan or a price order, unsigned." : "Replies that automation is switched off for now."],
  ["cancel_automation", automation ? "Transactions that cancel a rule and set its allowance back, unsigned." : "Replies that automation is switched off for now."],
  ...(flags.ntr ? ([["ntr_access", "What a wallet's NTR balance opens: Netrona Pass, orders, API and relay limits."]] as Array<[string, string]>) : []),
];

const ENTRY = [
  {
    href: "#api",
    k: "API",
    t: "Public API",
    d: "Plain JSON, any origin, no sign-up.",
  },
  {
    href: "#sdk",
    k: "SDK",
    t: "TypeScript SDK",
    d: "Run discovery, the graph, the planner and eth_simulateV1 inside your own app.",
  },
  {
    href: "#mcp",
    k: "MCP",
    t: "MCP server",
    d: "Give an agent the same tools over stdio. A person still signs.",
  },
  {
    href: "#adapter",
    k: "ADP",
    t: "Write an adapter",
    d: "Add a new protocol with an AdapterSpec; the engine stays as it is.",
  },
];

const PLAN_SAMPLE = `curl -X POST ${site.url}/api/v1/workflows/plan \\
  -H 'content-type: application/json' \\
  -d '{
    "user": "0xYourAddress",
    "workflow": {
      "spec": "netrona.workflow/1", "name": "ETH to TSLA", "chainId": 4663,
      "input": { "token": "0x0000000000000000000000000000000000000000", "amount": "0.05" },
      "branches": [{ "shareBps": 10000, "steps": [
        { "id": "s1", "action": "swap", "tokenOut": "<TSLA address>", "via": "best" }
      ]}]
    }
  }'`;

const REPO = "https://github.com/NetronaDev/netrona";

const CLONE_STEPS = `git clone ${REPO}
cd netrona
pnpm install`;

const SDK_INSTALL = `# in the netrona folder
pnpm --filter @netrona/sdk build
cd sdk
pnpm pack --pack-destination ../..

# in your app, a folder beside netrona
npm i ../netrona-sdk-0.1.0.tgz viem`;

const SDK_SAMPLE = `import { createNetronaClient, buildGraph, findPaths,
  planWorkflow, simulatePlan } from "@netrona/sdk";
import registry from "@netrona/sdk/registry" with { type: "json" };

const client = createNetronaClient();
const graph = buildGraph(registry);
const plan = await planWorkflow(client, registry, workflow,
  { user, graph });
const sim = await simulatePlan(client, plan);
// the user's wallet sends plan.branches[i].txs`;

const ADAPTER_SAMPLE = `import { registerAdapter, type AdapterSpec } from "@netrona/sdk";

const myDex: AdapterSpec = {
  id: "my-dex", protocolId: "my-dex", name: "My DEX",
  version: "1.0.0", actions: ["swap"],
  supportsMarket: (m) => m.kind === "my-dex-pool",
  edges: (m) => [/* tokenIn -> tokenOut */],
  quote: async (client, edge, m, amountIn) => ({ amountOut }),
  encodeRouterData: (edge, m) => "0x...",
  buildDirect: (edge, m, p) => ({ to, data, value, approval }),
  constraints: { approvals: "exact", simulation: "required", maxHops: 1,
    notes: ["Official router only"], errors: {} },
  describe: (edge, m) => "Swap on My DEX",
};
registerAdapter(myDex); // community tier`;

const MCP_SAMPLE = `{
  "mcpServers": {
    "netrona": { "command": "pnpm", "args": ["--silent", "--dir", "/full/path/to/netrona", "mcp"] }
  }
}`;

function SectionTitle({
  id,
  eyebrow,
  title,
  children,
}: {
  id: string;
  eyebrow: string;
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <div id={id} className="mb-5 scroll-mt-24">
      <p className="eyebrow mb-2">{eyebrow}</p>
      <h2 className="display text-[30px] sm:text-[36px]">{title}</h2>
      {children && (
        <p className="mt-3 max-w-2xl text-[14.5px] text-text-2">{children}</p>
      )}
    </div>
  );
}

export default function Developers() {
  return (
    <div className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6">
      <PageHeader
        eyebrow="Builders · API, SDK, MCP"
        title="Build on the Netrona engine"
        lede="This site runs on a public HTTP API, and so can your app. The TypeScript SDK, built on viem, brings discovery, the protocol graph, the planner and eth_simulateV1 simulation into your code. The MCP server prepares unsigned transactions for agents; a person signs them."
      />

      <ul className="stagger mb-14 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {ENTRY.map((e) => (
          <li key={e.href}>
            <a
              href={e.href}
              className="card-link group flex h-full flex-col rounded-xl border border-line bg-card p-4"
            >
              <span className="flex items-center gap-2">
                <EntryIcon k={e.k} />
                <span className="num text-[11px] text-accent">{e.k}</span>
              </span>
              <span className="mt-2 flex items-center justify-between gap-2 font-medium">
                {e.t}
                <span className="arrow text-text-3 group-hover:text-text">
                  <Arrow size={13} />
                </span>
              </span>
              <span className="mt-1 text-[13.5px] text-text-2">{e.d}</span>
            </a>
          </li>
        ))}
      </ul>

      <section className="mb-16">
        <SectionTitle id="api" eyebrow="HTTP" title="Open API">
          Plain JSON over HTTPS, callable from any origin, no sign-up. Amounts
          come as whole-number strings in the token&apos;s smallest unit. An
          error returns a code plus a short readable message. Press Try on any
          GET to see a live answer.
        </SectionTitle>
        <div className="space-y-4">
          {[...API, ...(flags.ntr ? [NTR_API] : [])].map((g) => (
            <div
              key={g.group}
              className="overflow-hidden rounded-xl border border-line bg-card"
            >
              <p className="border-b border-line bg-bg-deep px-4 py-2 text-[12px] text-text-3">
                {g.group}
              </p>
              <ul>
                {g.items.map((e) => (
                  <li
                    key={e.p}
                    className="grid gap-x-4 gap-y-1 border-b border-line px-4 py-3 last:border-0 md:grid-cols-[52px_minmax(0,300px)_minmax(0,1fr)_64px] md:items-center"
                  >
                    <span className="flex items-center gap-2 md:contents">
                      <span
                        className={`w-fit rounded px-1.5 py-0.5 font-mono text-[11px] font-medium ${e.m === "GET" ? "bg-up/10 text-up" : "bg-accent-tint text-accent-ink"}`}
                      >
                        {e.m}
                      </span>
                      <code className="min-w-0 break-all font-mono text-[12.5px] text-text">
                        {e.p}
                      </code>
                    </span>
                    <span className="text-[13.5px] text-text-2">{e.d}</span>
                    <span className="md:text-right">
                      {e.try && (
                        <a
                          href={e.try}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[12.5px] font-medium text-accent hover:text-accent-ink"
                          aria-label={`Try ${e.p}`}
                        >
                          Try <ExternalIcon />
                        </a>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <p className="mb-2 mt-6 text-[13px] text-text-3">
          Price and dry-run a plan with one swap:
        </p>
        <CodeBlock code={PLAN_SAMPLE} />
      </section>

      <section className="mb-16 grid gap-10 lg:grid-cols-2">
        <div className="min-w-0">
          <SectionTitle id="sdk" eyebrow="SDK" title="TypeScript SDK">
            Built on viem, and identical to what powers this site: protocol
            data, adapters, path search, planning, eth_simulateV1 simulation and position reads.
          </SectionTitle>
          <p className="mb-2 text-[13px] text-text-3">Get the code. You need Node 20 or newer and pnpm.</p>
          <CodeBlock code={CLONE_STEPS} />
          <p className="mb-2 mt-4 text-[13px] text-text-3">Add the SDK to your app:</p>
          <CodeBlock code={SDK_INSTALL} />
          <p className="mb-2 mt-4 text-[13px] text-text-3">Then, in an ES module such as plan.mjs:</p>
          <CodeBlock code={SDK_SAMPLE} />
        </div>
        <div className="min-w-0">
          <SectionTitle
            id="adapter"
            eyebrow="Adapters"
            title="Write an adapter"
          >
            An adapter declares the markets it can read, the edges they add to
            the graph, how to quote a step and how to encode it. Once registered,
            the graph, the composer and the API pick it up with no change to
            the engine.
          </SectionTitle>
          <CodeBlock code={ADAPTER_SAMPLE} />
          <ul className="mt-4 grid gap-2 text-[13px] sm:grid-cols-3">
            {[
              ["Community", "On record, not yet reviewed."],
              ["Tested", "Passes fork tests on the live contracts."],
              ["Maintained", "Looked after by the Netrona maintainers."],
            ].map(([t, d]) => (
              <li key={t} className="rounded-lg border border-line bg-card p-3">
                <p className="font-medium">{t}</p>
                <p className="mt-0.5 text-text-2">{d}</p>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[13px] text-text-3">
            To run inside a single transaction, the adapter also needs an
            on-chain contract that implements INetronaAdapter and is enabled
            in the NetronaRouter isAdapter allowlist.
          </p>
        </div>
      </section>

      {deployment()?.registry && (
        <section className="mb-16">
          <SectionTitle
            id="registry"
            eyebrow="Registry"
            title="Adapters on record"
          />
          <AdapterRegistry />
        </section>
      )}

      <section>
        <SectionTitle id="mcp" eyebrow="Agents" title="MCP server">
          A stdio server that any MCP client can launch. Clone the repository,
          run <code className="font-mono text-text">pnpm install</code>, then point your client config at it. The agent looks
          things up, drafts a plan and readies the transactions; a person signs
          them in their own wallet.
        </SectionTitle>
        <div className="grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-3">
          {mcpTools(!!deployment()?.automation).map(([n, d]) => (
            <div key={n} className="bg-card p-4">
              <p className="break-all font-mono text-[13px] text-accent-ink">
                {n}
              </p>
              <p className="mt-1 text-[13px] text-text-2">{d}</p>
            </div>
          ))}
        </div>
        <p className="mb-2 mt-6 text-[13px] text-text-3">Get the code:</p>
        <CodeBlock code={CLONE_STEPS} />
        <p className="mb-2 mt-4 text-[13px] text-text-3">
          Client config, with <code className="font-mono">/full/path/to/netrona</code> replaced by the folder the clone made:
        </p>
        <CodeBlock code={MCP_SAMPLE} />
        {flags.ntr && (
          <p className="mt-4 text-[14px] text-text-2">
            Without an RPC of your own the server reads through Netrona&apos;s relay. Add <code className="font-mono text-text">NETRONA_KEY</code> to its environment and the relay uses your wallet&apos;s limits.{" "}
            <Link href="/pass#key" className="text-accent hover:text-accent-ink">
              Make a key
            </Link>
          </p>
        )}
      </section>

      <div className="mt-16 flex flex-col items-start justify-between gap-4 rounded-2xl bg-ink p-6 text-ink-text sm:flex-row sm:items-center sm:p-8">
        <div>
          <p className="display text-[26px]">Watch the engine work first</p>
          <p className="mt-1 text-[14px] text-ink-text-2">
            The plan builder calls this very API. Put a plan together there and
            inspect what comes back.
          </p>
        </div>
        <Link href="/composer" className="btn btn-primary shrink-0">
          Start a plan <Arrow size={14} />
        </Link>
      </div>
    </div>
  );
}

const ENTRY_ICON = { API: Braces, SDK: Package, MCP: Bot } as const;
function EntryIcon({ k }: { k: string }) {
  const I = ENTRY_ICON[k as keyof typeof ENTRY_ICON] ?? Plug;
  return (
    <span className="grid h-8 w-8 place-items-center rounded-md bg-raised text-text-2 transition-colors group-hover:bg-accent-tint group-hover:text-accent-ink" aria-hidden>
      <I size={17} strokeWidth={STROKE} />
    </span>
  );
}
