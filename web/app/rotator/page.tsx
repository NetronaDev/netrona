import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { FeatureSoon } from "@/components/features/soon";
import { RotatorView, YieldTable } from "@/components/features/rotator-view";
import { rotatorPreview } from "@/lib/server/previews";
import { featureContracts } from "@/lib/server/features";
import { flags } from "@/lib/config";

export const revalidate = 300;
export const metadata: Metadata = { title: "Yield Rotator" };

export default function RotatorPage() {
  const rotator = featureContracts().yieldRotator;
  const live = flags.yieldRotator && !!rotator;
  const p = live ? null : rotatorPreview(7);
  return (
    <div className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6">
      <PageHeader eyebrow="Yield Rotator" title="Chase the better rate, on your terms." lede="Decide how big a rate difference justifies a hop. Once another curated vault for the same asset beats yours by that much, your position moves over and stays in your name." />
      {live ? (
        <RotatorView rotator={rotator!} />
      ) : (
        <FeatureSoon id="rotator" previewTitle="Curated USDG vaults today" preview={p ? <YieldTable ranked={p.ranked} days={7} /> : <p className="text-[14px] text-text-2">The daily history is not built yet.</p>} />
      )}
    </div>
  );
}
