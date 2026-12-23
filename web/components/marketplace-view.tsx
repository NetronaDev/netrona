"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { encodeShare, workflowTitle, explorerAddress, explorerTx, withdrawWorkflowTx, type WorkflowSpec } from "@netrona/sdk";
import { useWallet } from "./wallet";
import { TxList, useTxRunner } from "./tx-runner";
import { PaidCard, SellPlan, Tip, TipsRow, type NtrMarket, type PaidPlan, type PayInfo } from "./ntr/plan-market";
import { short } from "@/lib/format";

type Listing = { id: number; author: string; forkOf: number; block: number; tx: string; spec: WorkflowSpec; protocols: string[]; forks: number };
type Resp = { deployed: boolean; registry?: string; listings: Listing[]; hidden: Array<{ id: number; author: string; reason: string }>; ntr: NtrMarket | null; featured: Array<{ id: number }>; paid: PaidPlan[]; pay: Record<string, PayInfo> };

const ACTION: Record<string, string> = { swap: "Swap", deposit: "Deposit", withdraw: "Withdraw", supply: "Lend", borrow: "Borrow", repay: "Repay", addLiquidity: "Add liquidity", condition: "Condition", monitor: "Monitor", notify: "Notify" };

export function MarketplaceView() {
  const { account } = useWallet();
  const [data, setData] = useState<Resp | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const runner = useTxRunner();

  useEffect(() => {
    let live = true;
    setErr(null);
    // the response allows stale-while-revalidate, and a reload after a transaction must not show the one before it
    fetch("/api/v1/marketplace", { cache: "no-store" })
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j?.error?.message ?? "Listings could not be read.");
        if (live) setData(j);
      })
      .catch((e) => live && setErr((e as Error).message));
    return () => {
      live = false;
    };
  }, [tick]);

  if (err)
    return (
      <div className="rounded-xl border border-down/40 bg-card p-6 text-[14px] text-down">
        {err}{" "}
        <button className="ml-2 underline" onClick={() => setTick((t) => t + 1)}>
          Retry
        </button>
      </div>
    );
  if (!data) return <div className="skeleton h-64" />;
  if (!data.deployed) return <p className="text-[14px] text-text-2">Published workflows: Coming soon.</p>;

  // the server answers from a 15 second cache, so read once now and once when it has turned over
  const reload = () => {
    setTick((t) => t + 1);
    setTimeout(() => setTick((t) => t + 1), 16_000);
  };
  const market = data.ntr;
  const featured = (data.featured ?? []).flatMap((f) => {
    const l = data.listings.find((x) => x.id === f.id) ?? data.paid.find((x) => x.id === f.id);
    return l ? [l] : [];
  });
  const isPaid = (x: Listing | PaidPlan): x is PaidPlan => "hash" in x;
  // a plan without a price yet is only its author's business
  const shown = (p: PaidPlan) => BigInt(data.pay[p.id]?.price ?? "0") > 0n || account?.toLowerCase() === p.author.toLowerCase();
  const top = featured.filter((x) => !isPaid(x) || shown(x));
  const rest = [...data.listings, ...(data.paid ?? []).filter(shown)].filter((x) => !top.some((f) => f.id === x.id)).sort((a, b) => b.id - a.id);
  const card = (x: Listing | PaidPlan) => (
    <li key={x.id}>{isPaid(x) ? <PaidCard plan={x} info={data.pay[x.id]} market={market!} registry={data.registry!} action={ACTION} done={reload} /> : openCard(x)}</li>
  );
  const openCard = (l: Listing) => (
    <div className="flex h-full flex-col rounded-2xl border border-line bg-card p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-mono text-[11.5px] text-text-3">#{l.id}{l.forkOf ? ` · fork of #${l.forkOf}` : ""}</p>
          {/* the publisher's name and description are never shown: the site writes the title from the steps */}
          <h3 className="mt-1 text-[17px] font-medium">{workflowTitle(l.spec)}</h3>
        </div>
        <span className="rounded bg-raised px-1.5 py-0.5 text-[12px] text-text-2">{l.spec.branches.length === 1 ? "1 branch" : `${l.spec.branches.length} branches`}</span>
      </div>
      <ol className="mt-3 flex flex-wrap gap-1.5 text-[12.5px]">
        {l.spec.branches.flatMap((b, bi) =>
          b.steps.map((s, si) => (
            <li key={`${bi}-${si}`} className="rounded border border-line px-1.5 py-0.5 text-text-2">
              {ACTION[s.action] ?? s.action}
            </li>
          )),
        )}
      </ol>
      <dl className="mt-4 grid grid-cols-2 gap-y-1 text-[12.5px]">
        <dt className="text-text-3">Protocols</dt>
        <dd className="text-text-2">{l.protocols.join(", ") || "none"}</dd>
        <dt className="text-text-3">Published by</dt>
        <dd>
          <a className="num text-text-2 hover:text-accent" href={explorerAddress(l.author)} target="_blank" rel="noreferrer">
            {short(l.author, 4)}
          </a>
        </dd>
        <dt className="text-text-3">Block</dt>
        <dd>
          <a className="num text-text-2 hover:text-accent" href={explorerTx(l.tx)} target="_blank" rel="noreferrer">
            {l.block.toLocaleString("en-US")}
          </a>
        </dd>
        <dt className="text-text-3">Forks</dt>
        <dd className="num text-text-2">{l.forks}</dd>
        <TipsRow tips={data.pay?.[l.id]?.tips} />
      </dl>
      <div className="mt-auto flex flex-wrap gap-2 pt-5">
        <Link href={`/composer?w=${encodeShare(l.spec)}&fork=${l.id}`} className="rounded-lg bg-ink px-3 py-1.5 text-[13px] font-medium text-ink-text hover:opacity-90">
          Open in composer
        </Link>
        {account?.toLowerCase() === l.author.toLowerCase() && (
          <button
            disabled={runner.running}
            onClick={async () => {
              const ok = await runner.run([{ label: `Withdraw listing #${l.id}`, ...withdrawWorkflowTx({ registry: data.registry } as never, l.id) }]);
              if (ok) setTick((t) => t + 1);
            }}
            className="rounded-lg border border-line-strong px-3 py-1.5 text-[13px] text-text-2 hover:text-text disabled:opacity-50"
          >
            Withdraw
          </button>
        )}
        {market && <Tip market={market} id={l.id} author={l.author} done={reload} />}
      </div>
    </div>
  );

  return (
    <div>
      <p className="mb-6 max-w-2xl text-[14px] text-text-2">
        Every listing is a spec its author published on chain to{" "}
        <a className="num text-accent hover:text-accent-ink" href={explorerAddress(data.registry!)} target="_blank" rel="noreferrer">
          {short(data.registry!, 4)}
        </a>
        . It is checked against today&apos;s protocol registry before it is shown. Open one in the composer, change what you like, and run it from your own wallet.
      </p>
      {top.length > 0 && (
        <section className="mb-10">
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
            <h2 className="display text-[28px]">Featured</h2>
            <p className="text-[13px] text-text-3">
              The newest plans from authors who hold NTR, one per 1,000,000.{" "}
              <Link href="/pass" className="text-accent hover:text-accent-ink">
                Feature yours
              </Link>
            </p>
          </div>
          <ul className="grid gap-4 md:grid-cols-2">{top.map(card)}</ul>
        </section>
      )}
      {top.length > 0 && rest.length > 0 && <h2 className="display mb-4 text-[28px]">More plans</h2>}
      {top.length + rest.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line-strong bg-card p-10 text-center text-[14px] text-text-2">
          No workflows published yet. Build one in the{" "}
          <Link href="/composer" className="text-accent hover:text-accent-ink">
            composer
          </Link>{" "}
          and press Publish.
        </div>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">{rest.map(card)}</ul>
      )}
      {market?.paid && <SellPlan done={reload} />}
      <TxList txs={runner.txs} />
      {data.hidden.length > 0 && <p className="mt-6 text-[12.5px] text-text-3">{data.hidden.length} published spec{data.hidden.length > 1 ? "s are" : " is"} hidden because {data.hidden.length > 1 ? "they no longer validate" : "it no longer validates"} against the registry.</p>}
    </div>
  );
}
