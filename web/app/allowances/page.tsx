import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { FeatureSoon } from "@/components/features/soon";
import { AllowancesView } from "@/components/features/allowances-view";
import { flags } from "@/lib/config";

export const metadata: Metadata = {
  title: "Allowances",
  description: "See which contracts on Robinhood Chain may spend your tokens, read from chain, and revoke any of them.",
};

export default function AllowancesPage() {
  return (
    <div className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6">
      <PageHeader eyebrow="Allowances" title="See who can spend your tokens." lede="Every open ERC-20 approval on the tokens Netrona lists, with the contract that holds it. Revoke one, or all of them." />
      {flags.allowances ? <AllowancesView /> : <FeatureSoon id="allowances" />}
    </div>
  );
}
