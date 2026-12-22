import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { NtrView } from "@/components/ntr/ntr-view";
import { PageHeader } from "@/components/ui";
import { flags } from "@/lib/config";
import { deployment } from "@/lib/server/data";
import { featureContracts } from "@/lib/server/features";
import { keysOn, ntrContracts, ntrToken } from "@/lib/server/ntr";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "NTR",
  description: `What an NTR balance opens on Netrona: open orders run by the keeper, ${flags.sayIt ? "daily drafts, " : ""}API and RPC relay requests, featured workflows. Read from the ERC-20's balanceOf.`,
};

export default function NtrPage() {
  const token = ntrToken();
  if (!token) notFound();
  const c = ntrContracts();
  return (
    <div className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6">
      <PageHeader
        eyebrow="NTR"
        title="Hold NTR, run more of Netrona."
        lede="Netrona reads your wallet's NTR balance when it runs an order, counts a request or lists a workflow. The tokens stay with you and nothing is approved."
      >
        <Link href="/tokenomics" className="btn btn-secondary btn-sm">
          Tokenomics
        </Link>
      </PageHeader>
      <NtrView
        contracts={{ ntr: token, ntrLock: c.ntrLock }}
        keys={keysOn()}
        live={{ orders: flags.automation && !!deployment()?.automation, say: flags.sayIt, marketplace: flags.marketplace && !!deployment()?.registry, strategies: flags.strategyVaults && !!featureContracts().strategyFactory }}
      />
    </div>
  );
}
