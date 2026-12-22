import type { Metadata } from "next";
import { STRATEGY_MAX_FEE_BPS } from "@netrona/sdk";
import { PageHeader } from "@/components/ui";
import { FeatureSoon } from "@/components/features/soon";
import { StrategiesView } from "@/components/features/strategies-view";
import { YieldTable } from "@/components/features/rotator-view";
import { rotatorPreview } from "@/lib/server/previews";
import { featureContracts } from "@/lib/server/features";
import { ntrContracts, ntrToken } from "@/lib/server/ntr";
import { flags } from "@/lib/config";

export const revalidate = 300;
export const metadata: Metadata = { title: "Strategy Vaults" };

export default function StrategiesPage() {
  const live = flags.strategyVaults && !!featureContracts().strategyFactory;
  const p = live ? null : rotatorPreview(7);
  const c = ntrToken() ? ntrContracts() : null;
  const bond = c?.ntr && c.ntrLock ? { ntr: c.ntr, ntrLock: c.ntrLock } : null;
  return (
    <div className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6">
      <PageHeader eyebrow="Strategy Vaults" title="Back a plan you like, in one deposit." lede="Any published plan can be turned into an ERC-4626 vault. Backers deposit a single time, and the author takes a share of gains no larger than the cap fixed in the contract." />
      {live ? (
        <StrategiesView maxFeeBps={STRATEGY_MAX_FEE_BPS} bond={bond} />
      ) : (
        <FeatureSoon
          id="strategies"
          previewTitle="Curated vaults a strategy may hold"
          preview={
            <div>
              {p ? <YieldTable ranked={p.ranked} days={7} /> : <p className="text-[14px] text-text-2">The daily history is not built yet.</p>}
              <p className="mt-4 text-[13px] text-text-2">
                A strategy holds at most four, in weights fixed at creation. Highest author fee: <span className="num text-text">{STRATEGY_MAX_FEE_BPS / 100}%</span> of gains.
              </p>
            </div>
          }
        />
      )}
    </div>
  );
}
