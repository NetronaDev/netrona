import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { zeroAddress } from "viem";
import { ADDR, COIN_LOCK_NTR, NTR_LAUNCH_TX, explorerAddress, explorerTx, ponsPoolKey, readNtrSupply, type NtrSupply } from "@netrona/sdk";
import { Arrow } from "@/components/brand";
import { CopyButton } from "@/components/copy-button";
import { HolderDial } from "@/components/ntr/holder-dial";
import { flags } from "@/lib/config";
import { SupplyField, type SupplyPart } from "@/components/ntr/supply-field";
import { PageHeader } from "@/components/ui";
import { ntr, pct, short } from "@/lib/format";
import { deployment, shared } from "@/lib/server/data";
import { ntrContracts, ntrToken } from "@/lib/server/ntr";
import { rpc } from "@/lib/server/rpc";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "NTR tokenomics",
  description: "NTR is a fixed-supply ERC-20 on Robinhood Chain: 1,000,000,000 minted once, no mint function. Supply, Uniswap V4 pool balance, locks and fees read from the chain at the latest block.",
};

function Section({ id, title, lead, children }: { id: string; title: string; lead: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="mt-16 scroll-mt-24 sm:mt-20">
      <div className="mb-7 grid gap-x-10 gap-y-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-end">
        <h2 className="display text-[30px] sm:text-[40px]">{title}</h2>
        <p className="max-w-xl text-[15px] text-text-2">{lead}</p>
      </div>
      {children}
    </section>
  );
}

export default async function Tokenomics() {
  const token = ntrToken();
  if (!token) notFound();
  const c = ntrContracts();
  const dep = deployment();
  let s: NtrSupply | null = null;
  try {
    s = await shared("ntr-supply", 30_000, () => readNtrSupply(rpc(), token, c, dep));
  } catch (e) {
    console.error("[tokenomics]", (e as Error).message);
  }
  const pool = ponsPoolKey(token, zeroAddress, ADDR.PONS_HOOK);

  const parts: SupplyPart[] = s
    ? [
        { id: "pools", label: "In Uniswap V4", note: "Held by the PoolManager, ready to trade.", value: s.inPools, color: "--accent-bright" },
        { id: "held", label: "In wallets", note: "Held outside the pools and locks.", value: s.held, color: "--ink-text" },
        ...(s.locked > 0n ? [{ id: "locked", label: "Locked on Netrona", note: "In NetronaLock, behind coins and strategy vaults.", value: s.locked, color: "--graph-blue" }] : []),
        ...(s.burned > 0n ? [{ id: "burned", label: "Burned", note: "Gone from totalSupply for good.", value: s.burned, color: "--ink-text-2", hollow: true }] : []),
      ]
    : [];

  const uses: Array<[string, string, string]> = [
    ...(c.workflowPay
      ? ([
          ["Tip an author", "Any amount", "NetronaWorkflowPay sends it from your wallet to the author's in one transfer. The author receives all of it."],
          ["Buy a sealed plan", "The author's price", "One payment opens the plan for that wallet. The author receives all of it, and the purchase is recorded on chain."],
        ] as Array<[string, string, string]>)
      : []),
    ...(c.ntrLock
      ? ([
          ["Open a coin on Netrona", `${ntr(COIN_LOCK_NTR)} locked`, "Routes, workflows and orders open for a Pons coin while the lock stands. Whoever locked the NTR takes it back after a 7 day notice."],
          ["Bond a strategy vault", "Any amount locked", "An author locks NTR behind their own vault and followers see the amount before they deposit. It returns to the author after a 7 day notice."],
        ] as Array<[string, string, string]>)
      : []),
  ];

  const contracts: Array<[string, string, string]> = [
    ["NTR, ERC-20 token", token, explorerAddress(token)],
    ["Launch transaction", NTR_LAUNCH_TX, explorerTx(NTR_LAUNCH_TX)],
    ["Uniswap V4 PoolManager", ADDR.UNI_V4_POOL_MANAGER, explorerAddress(ADDR.UNI_V4_POOL_MANAGER)],
    ["Launch pool id", pool.id, ""],
    ...(c.ntrLock ? ([["NetronaLock", c.ntrLock, explorerAddress(c.ntrLock)]] as Array<[string, string, string]>) : []),
    ...(c.workflowPay ? ([["NetronaWorkflowPay", c.workflowPay, explorerAddress(c.workflowPay)]] as Array<[string, string, string]>) : []),
    ...(c.feeBurner ? ([["NetronaFeeBurner", c.feeBurner, explorerAddress(c.feeBurner)]] as Array<[string, string, string]>) : []),
    ...(dep ? ([["NetronaRouter", dep.router, explorerAddress(dep.router)]] as Array<[string, string, string]>) : []),
  ];

  return (
    <div className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6">
      <PageHeader
        eyebrow="NTR tokenomics"
        title="One billion, minted once."
        lede="NTR is a fixed-supply ERC-20 on Robinhood Chain. Its launch transaction minted 1,000,000,000 tokens into a Uniswap V4 pool, and the contract has a burn function and no mint function."
      />

      {s ? (
        <>
          <SupplyField parts={parts} total={s.launch} />
          <p className="num mt-3 text-[12px] text-text-3">Read at block {s.block.toLocaleString("en-US")}</p>
        </>
      ) : (
        <p className="rounded-xl border border-line bg-card p-6 text-[14px] text-text-2">The supply appears here as soon as the chain answers. Reload in a moment.</p>
      )}

      {s?.router?.toBurner && (
        <Section id="burn" title="Plans buy NTR and burn it" lead={<>NetronaRouter keeps {pct(s.router.feeBps)} of a plan&apos;s input. That fee goes to NetronaFeeBurner, a contract with one use for it.</>}>
          <ol className="grid gap-px overflow-hidden rounded-xl border border-line bg-line md:grid-cols-4">
            {[
              ["A plan executes", `NetronaRouter sends ${pct(s.router.feeBps)} of the input to NetronaFeeBurner.`],
              ["Fees collect", "They wait in the contract until a buy is worth its gas."],
              ["NTR is bought", "Through the same allow-listed adapters your plans use, with a minimum output on every buy."],
              ["burn() is called", "In the same transaction, so totalSupply falls by exactly what was bought."],
            ].map(([t, d], i) => (
              <li key={t} className="bg-card p-5">
                <span className="num text-[12px] text-accent">{i + 1}</span>
                <p className="mt-2 font-medium">{t}</p>
                <p className="mt-1 text-[13.5px] text-text-2">{d}</p>
              </li>
            ))}
          </ol>
        </Section>
      )}

      <Section id="access" title="A balance opens more of Netrona" lead={<>Netrona reads balanceOf when it runs an order, counts a request or lists a workflow. The NTR stays in the wallet: these limits take no deposit and no payment.</>}>
        <HolderDial say={flags.sayIt} />
        <p className="mt-4 text-[14px]">
          <Link href="/ntr" className="inline-flex items-center gap-1.5 text-accent hover:text-accent-ink">
            See what your wallet opens <Arrow />
          </Link>
        </p>
      </Section>

      {uses.length > 0 && (
        <Section id="uses" title="Where NTR is paid and locked" lead="Each use below is a contract call you sign, with an ERC-20 approval for exactly that amount.">
          <dl className="border-t border-line-strong">
            {uses.map(([t, a, d]) => (
              <div key={t} className="grid gap-x-8 gap-y-1 border-b border-line py-5 md:grid-cols-[1.1fr_1fr_2.2fr]">
                <dt className="text-[16px] font-medium">{t}</dt>
                <dd className="num text-[14px] text-accent-ink">{a}</dd>
                <dd className="text-[14px] text-text-2">{d}</dd>
              </div>
            ))}
          </dl>
        </Section>
      )}

      {s && (
        <Section id="fees" title="Fees, as the contracts set them" lead="Each fee is read from the contract that charges it.">
          <div className="overflow-x-auto rounded-xl border border-line bg-card">
            <table className="w-full min-w-[560px] text-left text-[14px]">
              <thead className="border-b border-line bg-bg-deep text-[12px] text-text-3">
                <tr>
                  <th className="px-5 py-2.5 font-normal">When</th>
                  <th className="px-5 py-2.5 font-normal">Fee</th>
                  <th className="px-5 py-2.5 font-normal">Where it goes</th>
                </tr>
              </thead>
              <tbody>
                {s.trade && (
                  <>
                    <tr className="border-b border-line">
                      <td className="px-5 py-3">A trade in the launch pool, hook fee</td>
                      <td className="num px-5 py-3">{pct(s.trade.hookFeeBps)}</td>
                      <td className="px-5 py-3 text-text-2">
                        {pct(10_000 - s.trade.launcherShareBps)} creator, {pct(s.trade.launcherShareBps)} Pons
                      </td>
                    </tr>
                    <tr className="border-b border-line">
                      <td className="px-5 py-3">A trade in the launch pool, creator fee</td>
                      <td className="num px-5 py-3">{pct(s.trade.creatorFeeBps)}</td>
                      <td className="px-5 py-3 text-text-2">Creator</td>
                    </tr>
                  </>
                )}
                {s.router && (
                  <tr>
                    <td className="px-5 py-3">A plan executed by NetronaRouter</td>
                    <td className="num px-5 py-3">{pct(s.router.feeBps)}</td>
                    <td className="px-5 py-3 text-text-2">{s.router.toBurner ? "Buys NTR and burns it" : "Netrona"}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      <Section id="contracts" title="Check it on chain" lead="Every figure on this page comes from these addresses.">
        <dl className="border-t border-line-strong">
          {contracts.map(([name, value, href]) => (
            <div key={name} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-line py-3">
              <dt className="text-[14px] text-text-2">{name}</dt>
              <dd className="flex items-center gap-2">
                {href ? (
                  <a href={href} target="_blank" rel="noreferrer" title={value} className="num text-[13.5px] hover:text-accent">
                    {short(value, 8)}
                  </a>
                ) : (
                  <span className="num text-[13.5px]" title={value}>
                    {short(value, 8)}
                  </span>
                )}
                <CopyButton value={value} />
              </dd>
            </div>
          ))}
        </dl>
      </Section>
    </div>
  );
}
