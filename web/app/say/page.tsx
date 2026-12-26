import type { Metadata } from "next";
import { SAY_MAX_CHARS } from "@netrona/sdk";
import { PageHeader } from "@/components/ui";
import { FeatureSoon } from "@/components/features/soon";
import { SayView } from "@/components/features/say-view";
import { WorkflowSteps } from "@/components/features/workflow-steps";
import { SAMPLE_PLAN, samplePlanWorkflow } from "@/lib/server/previews";
import { sayKeySet } from "@/lib/server/say";
import { flags } from "@/lib/config";

export const metadata: Metadata = { title: "Say it, build it" };
export const dynamic = "force-dynamic";

export default async function SayPage() {
  const sample = flags.sayIt ? null : await samplePlanWorkflow();
  return (
    <div className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6">
      {flags.sayIt ? (
        <div className="mx-auto mb-8 max-w-[760px] text-center">
          <p className="eyebrow mb-3">Say it, build it</p>
          <h1 className="display text-[38px] sm:text-[52px]">Say it. See it. Sign it.</h1>
          <p className="mx-auto mt-3 max-w-xl text-[15.5px] text-text-2">Write the move in everyday words. Netrona draws the plan from listed tokens and curated vaults.</p>
        </div>
      ) : (
  <PageHeader eyebrow="Say it, build it" title="One sentence in, a plan out." lede="Tell Netrona the move in everyday words. It assembles a draft from listed tokens and curated vaults, and the plan builder takes it from there: you check it, dry-run it and sign it." />
      )}
      {flags.sayIt ? (
        <SayView maxChars={SAY_MAX_CHARS} available={sayKeySet()} />
      ) : (
        <FeatureSoon
          id="say"
          previewTitle="From words to steps"
          preview={
            <div>
              <blockquote className="rounded-md border-l-2 border-accent bg-bg p-4 text-[15px] text-text">{SAMPLE_PLAN}</blockquote>
              <div className="mt-5">{sample ? <WorkflowSteps wf={sample} /> : <p className="text-[14px] text-down">The preview could not be built from the registry.</p>}</div>
              <p className="mt-4 text-[12.5px] text-text-3">An example sentence, drafted into steps by the very check the live feature runs.</p>
            </div>
          }
        />
      )}
    </div>
  );
}
