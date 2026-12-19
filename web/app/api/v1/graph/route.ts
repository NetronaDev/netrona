import { json, protocolGraph, getRegistry, indexMeta } from "@/lib/server/data";

export const dynamic = "force-dynamic";

export async function GET() {
  const registry = await getRegistry();
  return json({ ...indexMeta(registry), ...protocolGraph(registry) }, { cache: "short" });
}
