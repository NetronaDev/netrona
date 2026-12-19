import { getRegistry, json, indexMeta } from "@/lib/server/data";

export const dynamic = "force-dynamic";

export async function GET() {
  const registry = await getRegistry();
  return json({ ...indexMeta(registry), protocols: registry.protocols }, { cache: "short" });
}
