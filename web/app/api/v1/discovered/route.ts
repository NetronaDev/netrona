import { publicDiscovered } from "@netrona/sdk";
import { json, getRegistry, indexMeta } from "@/lib/server/data";

export const dynamic = "force-dynamic";

export async function GET() {
  const registry = await getRegistry();
  return json({ ...indexMeta(registry), contracts: registry.discovered.map(publicDiscovered) }, { cache: "short" });
}
