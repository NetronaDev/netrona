import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { FeatureCards } from "@/components/features/soon";
import { toolsCopy } from "@/lib/features";

export const metadata: Metadata = { title: toolsCopy.metaTitle, description: toolsCopy.summary };

export default function SoonPage() {
  return (
    <div className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6">
      <PageHeader eyebrow={toolsCopy.eyebrow} title={toolsCopy.title} lede={`${toolsCopy.summary} Each is held to the rules everything else here follows: your signature on each transaction, exact ERC-20 approvals sized to the step, and numbers read straight from chain state.`} />
      <FeatureCards />
    </div>
  );
}
