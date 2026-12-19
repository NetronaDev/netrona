import { publicFactory } from "@netrona/sdk";
import { json, getRegistry, indexMeta } from "@/lib/server/data";

export const dynamic = "force-dynamic";

/** Factories of known designs found on chain, with the read-only checks behind each label (docs/FAMILY-DETECTION.md, Phase A). */
export async function GET() {
  const registry = await getRegistry();
  return json({ ...indexMeta(registry), eventsReadThrough: registry.familiesThrough ?? null, factories: (registry.families ?? []).map(publicFactory) }, { cache: "short" });
}
