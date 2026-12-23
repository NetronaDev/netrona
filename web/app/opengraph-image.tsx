import { getRegistry } from "@/lib/server/data";
import { OG_SIZE, ogCard } from "@/lib/server/og";
import { site } from "@/lib/config";

export const alt = `${site.name} · ${site.tagline}`;
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function OG() {
  const registry = await getRegistry();
  const executable = registry.protocols.filter((p) => p.integration === "supported").length;
  return ogCard({
    title: ["Every Robinhood Chain", "protocol, wired together."],
    sub: "Factory discovery · eth_simulateV1 · atomic NetronaRouter execution",
    facts: [`${registry.protocols.length} protocols indexed`, `${executable} executable`],
  });
}
