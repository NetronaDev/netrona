import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { FeatureSoon } from "@/components/features/soon";
import { BacktestChart } from "@/components/features/chart";
import { TimeMachineView } from "@/components/features/time-machine-view";
import { samplePlanWorkflow, timeMachinePreview } from "@/lib/server/previews";
import { history } from "@/lib/server/features";
import { flags } from "@/lib/config";

export const revalidate = 300;
export const metadata: Metadata = { title: "Time Machine" };

export default async function TimeMachinePage() {
  const live = flags.timeMachine && history().days.length >= 2;
  const run = live ? null : await timeMachinePreview();
  return (
    <div className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6">
      <PageHeader eyebrow="Time Machine" title="Replay a plan on past weeks." lede="Feed a plan the recent vault share prices and pool prices from Robinhood Chain, and set the outcome beside what holding your starting tokens would have done." />
      {live ? (
        <TimeMachineView sample={await samplePlanWorkflow()} />
      ) : (
        <FeatureSoon
          id="timeMachine"
          previewTitle="Example replay: 1,000 USDG split between Steakhouse USDG and ETH"
          preview={
            run ? (
              <div>
                <BacktestChart points={run.points} holdLabel="Hold USDG" />
                <p className="mt-3 text-[12.5px] text-text-3">
                  {run.from} to {run.to}. One price a day, taken from chain events.
                </p>
              </div>
            ) : (
              <p className="text-[14px] text-text-2">The daily history is not built yet.</p>
            )
          }
        />
      )}
    </div>
  );
}
