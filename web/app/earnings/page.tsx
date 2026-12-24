import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { FeatureSoon } from "@/components/features/soon";
import { EarningsView } from "@/components/features/earnings-view";
import { flags } from "@/lib/config";

export const metadata: Metadata = {
  title: "Earnings",
  description: "What your Robinhood Chain vault and Morpho lending positions have earned, worked out from your own deposits and withdrawals on chain.",
};

export default function EarningsPage() {
  return (
    <div className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6">
      <PageHeader eyebrow="Earnings" title="See what your money has made." lede="For each vault and lending position: what you put in, what you took out, what it is worth now, and the difference." />
      {flags.earnings ? <EarningsView /> : <FeatureSoon id="earnings" />}
    </div>
  );
}
