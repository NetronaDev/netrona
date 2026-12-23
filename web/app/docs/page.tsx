import type { Metadata } from "next";
import Link from "next/link";
import { explorerAddress } from "@netrona/sdk";
import { PageHeader } from "@/components/ui";
import { Arrow } from "@/components/brand";
import { flags } from "@/lib/config";
import { deployment } from "@/lib/server/data";
import { short } from "@/lib/format";
import { DocsToc } from "@/components/docs-toc";
import { CopyButton } from "@/components/copy-button";

export const metadata: Metadata = {
  title: "Docs",
  description: "How Netrona indexes Robinhood Chain protocols from factory events, builds a plan, simulates it with eth_simulateV1 and executes it atomically through NetronaRouter.",
};

const SECTIONS: Array<{ id: string; title: string; body: React.ReactNode }> = [
  {
    id: "what",
    title: "The short version",
    body: (
      <p>
        Netrona wires every Robinhood Chain protocol with public contracts
        together. It indexes each protocol from its factory events, links
        them in one protocol graph,
        and turns a sequence of their actions into transactions for your
        wallet, simulated first and executed atomically through NetronaRouter.
        Netrona
        trades, lends and holds nothing itself: a swap happens in the pool, a
        deposit in the vault, each under the rules and fees of its owner.
      </p>
    ),
  },
  {
    id: "discovery",
    title: "How protocols are found",
    body: (
      <>
        <p>
          Factory events are the starting point: <code>PoolCreated</code> from
          the Uniswap V3 factory, <code>Initialize</code> from the Uniswap V4
          PoolManager, <code>CreateMarket</code> from Morpho Blue and{" "}
          <code>CreateVaultV2</code> from the Morpho VaultV2Factory. Netrona
          keeps every market that touches a listed token and reads its live
          state.
        </p>
        <p>
          Fresh deployments get a second look for common interfaces (ERC-20,
          ERC-721, ERC-1155, ERC-4626, proxy slots). When no adapter can read
          a contract, it appears as found and offers no actions.
        </p>
      </>
    ),
  },
  {
    id: "families",
    title: "Copies of known designs",
    body: (
      <>
        <p>
          Plenty of protocols reuse a design that already exists. Netrona
          watches pool-creation events from every contract, wired in or not,
          and puts each new factory through read-only checks. Does the pool
          answer the calls its design defines? Does it point back to this
          factory? Does the factory return this pool for its token pair? Is
          the code fixed, rather than an upgradeable proxy?
        </p>
        <p>
          A factory earns a label only by passing all of them. &quot;Same
          code&quot; says factory and pool match the Uniswap V3 Netrona
          already uses once per-pool values are masked. &quot;Compatible&quot;
          says the behaviour matches while the code differs. A factory that
          misses a check stays on the list with that check named and no label.
          These pools can be viewed but not yet used in a plan.
        </p>
      </>
    ),
  },
  {
    id: "graph",
    title: "Reading the graph",
    body: (
      <p>
        Each token is a node in the protocol graph. Adapters draw edges
        between them for every market: two for a pool (one each way), a
        deposit and a withdraw for an ERC-4626 vault, a supply for a Morpho
        Blue market. An edge counts as executable when an adapter can build it
        and its market had liquidity at the indexed block. Edges that fail
        either test are drawn faintly, and plans never use them.
      </p>
    ),
  },
  {
    id: "workflows",
    title: "What a plan contains",
    body: (
      <>
        <p>
          A plan is plain JSON tagged <code>netrona.workflow/1</code>. It
          names the token and amount you start with, splits that amount over
          up to four branches, and gives each branch up to eight steps: swap,
          deposit, withdraw, supply, borrow, repay or add liquidity. Triggers,
          watchers and alerts can be stored in it too. To run a plan on a
          schedule, turn it into an Automation rule.
        </p>
        <p>
          While you build, each step is checked against its neighbour. A vault
          has to accept what the previous step hands it, and a lending market
          has to lend that token. Plans carry no keys and no signatures, so
          you can export them and pass them around freely, or publish them on
          chain to <code>NetronaRegistry</code>, where the marketplace lists
          them.
        </p>
      </>
    ),
  },
  {
    id: "execution",
    title: "Sending a plan",
    body: (
      <>
        <p>
          <strong>Step by step.</strong> Your wallet sends every step as a
          separate transaction to the protocol contract, with no Netrona
          contract and no Netrona fee in the path. Every transaction carries
          its own floor on what you receive. A step waits until the one before
          it is confirmed, and spends only what that step produced, so a
          shortfall cannot stop it. Should a later step fail, everything before
          it is already complete and its tokens are in your wallet. Wallets
          that support EIP-5792 receive the steps as one atomic{" "}
          <code>wallet_sendCalls</code> batch.
        </p>
        <p>
          <strong>As one transaction.</strong> A whole branch can go out as a
          single <code>NetronaRouter.execute</code> call that completes in full
          or reverts. It reverts after the plan&apos;s deadline, when a step
          returns less than its <code>minOut</code>, or when the final amount
          is below <code>minFinalOut</code>. The router calls only adapters on
          its <code>isAdapter</code> allowlist, snapshots its balances first
          and returns anything above them, so it holds no tokens once the
          transaction ends. Uniswap V4 steps run only in pools without hooks
          or on the two Pons hooks Netrona checked, and a Pons pool goes
          through an adapter fixed to its hook. The V4 adapters accept their
          callback only from the PoolManager.
        </p>
        <p>
          Every ERC-20 approval is for the exact amount a step uses. An
          unlimited allowance is never requested. Sent step by step, a Uniswap
          V4 swap goes through the Universal Router with a Permit2 approval for
          that same amount, which expires after 30 minutes.
        </p>
        <p>
          <strong>On a schedule.</strong> An Automation rule repeats one route
          through <code>NetronaAutomation</code>. You sign the exact steps, the
          input amount per run, how many runs, the time between them, an end
          date and the minimum output of each run. Once a run is due, any
          address may call <code>run</code>: the contract checks the route,
          the schedule and the minimum, takes the input from your allowance and
          sends the output to you. A keeper sends due runs every minute and
          pays their gas, and <code>cancelRule</code> stops a rule at any time.
        </p>
      </>
    ),
  },
  {
    id: "simulation",
    title: "Simulation",
    body: (
      <p>
        Every transaction in your plan is first played from your address on
        the newest block using <code>eth_simulateV1</code> with transfer
        tracing. You then see each
        call, its gas, how every balance of yours changes, and any token that
        would leave for an address the plan never mentions. Signing stays
        locked until that simulation succeeds. Prices may still shift between
        the simulation and your transaction landing; the floor on each step is there
        for exactly that.
      </p>
    ),
  },
  {
    id: "fees",
    title: "What you pay",
    body: (
      <p>
        Protocols keep their own pool, vault and lending fees, and every quote
        already includes them. Sending step by step adds nothing for Netrona.
        Sending a branch as one transaction through NetronaRouter adds the
        router fee, read from <code>feeFor()</code> and shown in the review
        before you sign. <code>MAX_FEE_BPS</code> caps it at 50 bps.
      </p>
    ),
  },
  {
    id: "adapters",
    title: "Adapters",
    body: (
      <p>
        Anyone may write the adapter for a protocol. A new one starts in the
        community tier, becomes tested when its fork tests pass against the
        live contracts, and becomes maintained once the maintainers take on
        keeping it current. The{" "}
        <Link href="/developers" className="text-accent hover:text-accent-ink">
          builders page
        </Link>{" "}
        shows how.
      </p>
    ),
  },
  {
    id: "neutral",
    title: "No favourites",
    body: (
      <p>
        Netrona never rates protocols or orders them by preference. Facts read
        from contracts sit apart from descriptions, and each description names
        its author. No protocol needs a deal to be wired in. A protocol&apos;s
        own access rules still apply: if a vault takes deposits only from
        certain addresses, the dry run says so and Netrona will not find a way
        around it.
      </p>
    ),
  },
];

const NTR_SECTION = {
  id: "ntr",
  title: "What NTR does",
  body: (
    <>
      <p>
        NTR is an ERC-20 with a fixed supply and a <code>burn</code> function.
        Netrona reads <code>balanceOf</code> when it runs an order, counts a
        request or lists a workflow, so holding it takes no deposit. Every{" "}
        <strong>200,000 NTR</strong> adds one open order for the keeper to run,
        plus more {flags.sayIt ? "drafts, " : ""}API requests and RPC relay requests. Every{" "}
        <strong>1,000,000 NTR</strong> features one of your published workflows.
      </p>
      <p>
        A wallet with <strong>1,000,000 NTR</strong> holds{" "}
        <strong>Netrona Pass</strong>: the keeper simulates its open orders every
        10 seconds instead of every 60, so an order fills sooner after the route
        returns its price.
      </p>
      <p>
        NTR is also paid and locked through contracts you call yourself: a tip
        or a sealed plan goes from your wallet to its author, and a lock in{" "}
        <code>NetronaLock</code> stands behind a coin or a strategy vault until
        you start its 7 day notice.
      </p>
      <p>
        <Link href="/pass" className="text-accent hover:text-accent-ink">
          See what your wallet opens
        </Link>{" "}
        or read the{" "}
        <Link href="/tokenomics" className="text-accent hover:text-accent-ink">
          supply and fees
        </Link>
        .
      </p>
    </>
  ),
};

export default function Docs() {
  const dep = deployment();
  const sections = flags.ntr ? [...SECTIONS, NTR_SECTION] : SECTIONS;
  const toc = [
    ...sections.map((s) => ({ id: s.id, title: s.title })),
    { id: "contracts", title: "Contracts" },
  ];
  return (
    <div className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6">
      <PageHeader
        eyebrow="Docs"
        title="Inside Netrona"
        lede="How Netrona indexes protocols from factory events, builds a plan, simulates it with eth_simulateV1 and executes it through NetronaRouter."
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-x-12 lg:grid-cols-[220px_minmax(0,1fr)]">
        <DocsToc items={toc} />
        <div className="max-w-3xl">
          {sections.map((s, i) => (
            <section
              key={s.id}
              id={s.id}
              className="scroll-mt-32 space-y-3 border-b border-line pb-10 pt-2 text-[15px] leading-relaxed text-text-2 first:pt-0 lg:scroll-mt-24 [&_code]:rounded [&_code]:bg-raised [&_code]:px-1 [&_code]:font-mono [&_code]:text-[13px] [&_code]:text-text [&_strong]:text-text [&+section]:pt-10"
            >
              <p className="num text-[12px] text-text-3">
                {String(i + 1).padStart(2, "0")}
              </p>
              <h2 className="display text-[28px] text-text sm:text-[32px]">
                {s.title}
              </h2>
              {s.body}
            </section>
          ))}
          <section
            id="contracts"
            className="scroll-mt-32 space-y-3 pt-10 text-[15px] text-text-2 lg:scroll-mt-24"
          >
            <p className="num text-[12px] text-text-3">
              {String(sections.length + 1).padStart(2, "0")}
            </p>
            <h2 className="display text-[28px] text-text sm:text-[32px]">
              Contracts
            </h2>
            {dep ? (
              <ul className="overflow-hidden rounded-xl border border-line bg-card">
                {[
                  ["Netrona router", dep.router],
                  ...Object.entries(dep.adapters).map(([k, v]) => [
                    `Adapter ${k}`,
                    v,
                  ]),
                ].map(([n, a]) => (
                  <li
                    key={a}
                    className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5 text-[14px] last:border-0"
                  >
                    <span className="text-text">{n}</span>
                    <span className="flex items-center gap-2">
                      <a
                        href={explorerAddress(a!)}
                        target="_blank"
                        rel="noreferrer"
                        className="num text-text-2 hover:text-accent"
                      >
                        {short(a!, 6)}
                      </a>
                      <CopyButton value={a!} />
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p>
                For now, plans go out step by step to the contracts of each
                protocol. You will find those addresses in the footer and on
                every{" "}
                <Link
                  href="/explorer"
                  className="text-accent hover:text-accent-ink"
                >
                  protocol page
                </Link>
                .
              </p>
            )}
          </section>
          <div className="mt-12 grid gap-3 sm:grid-cols-2">
            <Link
              href="/composer"
              className="card-link group rounded-xl border border-line bg-card p-4"
            >
              <p className="eyebrow">Hands on</p>
              <p className="mt-1 flex items-center justify-between font-medium">
                Start a plan{" "}
                <span className="arrow">
                  <Arrow size={13} />
                </span>
              </p>
            </Link>
            <Link
              href="/developers"
              className="card-link group rounded-xl border border-line bg-card p-4"
            >
              <p className="eyebrow">For code</p>
              <p className="mt-1 flex items-center justify-between font-medium">
                API, SDK and MCP{" "}
                <span className="arrow">
                  <Arrow size={13} />
                </span>
              </p>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
