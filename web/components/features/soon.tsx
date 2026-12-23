import Link from "next/link";
import type { ReactNode } from "react";
import { Arrow } from "@/components/brand";
import { FEATURES, feature, type FeatureId } from "@/lib/features";

/** The page a feature shows while its flag is off: what it is, three facts, and a preview built from real data. */
export function FeatureSoon({ id, preview, previewTitle }: { id: FeatureId; preview?: ReactNode; previewTitle?: string }) {
  const f = feature(id);
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_1.1fr]">
      <div className="rounded-2xl border border-line bg-card p-7 sm:p-9">
        <p className="eyebrow mb-3">Coming soon</p>
        <h2 className="display text-[34px] sm:text-[42px]">{f.name}</h2>
        <p className="mt-4 max-w-lg text-[15px] text-text-2">{f.pitch}</p>
        <ul className="mt-7 space-y-4">
          {f.facts.map(([t, d]) => (
            <li key={t} className="border-l-2 border-accent pl-4">
              <p className="font-medium">{t}</p>
              <p className="mt-0.5 text-[14px] text-text-2">{d}</p>
            </li>
          ))}
        </ul>
        <Link href="/soon" className="mt-8 inline-flex items-center gap-1.5 text-[14px] text-accent hover:text-accent-ink">
          See all tools <Arrow />
        </Link>
      </div>
      {preview && (
        <div className="rounded-2xl border border-line bg-card p-6 sm:p-7">
          <p className="eyebrow mb-4">{previewTitle ?? "Preview"}</p>
          {preview}
        </div>
      )}
    </div>
  );
}

/** Grid of the five features: "Coming soon" until a flag is on, then "Live" with a link to use it. */
export function FeatureCards({ compact = false }: { compact?: boolean }) {
  return (
    <ul className={`reveal-stagger grid gap-px overflow-clip rounded-xl border border-line bg-line ${compact ? "sm:grid-cols-2 lg:grid-cols-5" : "md:grid-cols-2 lg:grid-cols-3"}`}>
      {FEATURES.map((f, i) => (
        <li key={f.id} className={`flex flex-col bg-card ${compact ? "px-5 py-4 sm:p-6" : "p-6"}`}>
          <div className="flex items-center justify-between gap-3">
            <span className="num text-[12px] text-text-3">{String(i + 1).padStart(2, "0")}</span>
            <span className={`rounded-sm px-1.5 py-0.5 text-[11px] font-medium uppercase tracking-wide ${f.live ? "bg-accent-tint text-accent-ink" : "bg-raised text-text-2"}`}>{f.live ? "Live" : "Coming soon"}</span>
          </div>
          <p className="mt-4 text-[17px] font-medium">{f.name}</p>
          <p className={`mt-1.5 flex-1 text-[14px] text-text-2 ${compact ? "hidden sm:block" : ""}`}>{f.pitch}</p>
          <Link href={f.href} className={`inline-flex min-h-11 items-center gap-1.5 text-[13.5px] text-accent hover:text-accent-ink sm:min-h-0 ${compact ? "mt-2 sm:mt-5" : "mt-5"}`}>
            {f.live ? "Open" : "See how it works"} <Arrow />
          </Link>
        </li>
      ))}
    </ul>
  );
}
