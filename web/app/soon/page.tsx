import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { FeatureCards } from "@/components/features/soon";
import { allLive } from "@/lib/features";

export const metadata: Metadata = { title: allLive ? "New on Netrona" : "Coming soon", description: "Five additions being finished for Netrona: Say it, build it, Position Guard, Strategy Vaults, Time Machine and Yield Rotator." };

export default function SoonPage() {
  return (
    <div className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6">
      <PageHeader eyebrow={allLive ? "New" : "Coming soon"} title={allLive ? "Just switched on." : "On the workbench."} lede="Five additions, held to the rules everything else here follows: your signature on each transaction, exact ERC-20 approvals sized to the step, and numbers read straight from chain state." />
      <FeatureCards />
    </div>
  );
}
