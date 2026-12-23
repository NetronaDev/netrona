import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ORDER_CHECK_SEC, PASS_NTR } from "@netrona/sdk";
import { NtrView } from "@/components/ntr/ntr-view";
import { PageHeader } from "@/components/ui";
import { flags } from "@/lib/config";
import { deployment } from "@/lib/server/data";
import { featureContracts } from "@/lib/server/features";
import { keysOn, ntrContracts, ntrToken } from "@/lib/server/ntr";

const PASS = Number(PASS_NTR / 10n ** 18n).toLocaleString("en-US");

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Netrona Pass",
  description: `Netrona Pass opens at ${PASS} NTR, read from the ERC-20's balanceOf: order checks every ${ORDER_CHECK_SEC.pass} seconds, more open orders, ${flags.sayIt ? "daily drafts, " : ""}API and RPC relay requests, a featured workflow.`,
};

export default function PassPage() {
  const token = ntrToken();
  if (!token) notFound();
  const c = ntrContracts();
  return (
    <div className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6">
      <PageHeader
        eyebrow="Netrona Pass"
        title={`Hold ${PASS} NTR. Your Pass is open.`}
        lede={`Netrona Pass is one balanceOf read on the NTR ERC-20. At ${PASS} NTR the keeper simulates your open orders every ${ORDER_CHECK_SEC.pass} seconds, and your order, API and RPC limits rise with it. The NTR stays in your wallet and nothing is approved.`}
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
