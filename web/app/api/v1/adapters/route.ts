import { adapters, hiddenByPartner } from "@netrona/sdk";
import { json, deployment } from "@/lib/server/data";

export const dynamic = "force-static";

export function GET() {
  const d = deployment();
  return json(
    {
      // adapters of a switched-off partner stay out, like its protocol and markets
      adapters: adapters().filter(({ spec }) => !hiddenByPartner({ protocolId: spec.protocolId })).map(({ spec, tier }) => ({
        id: spec.id,
        version: spec.version,
        protocolId: spec.protocolId,
        name: spec.name,
        category: spec.category,
        chainId: spec.chainId,
        tier,
        actions: spec.actions,
        contracts: spec.contracts,
        constraints: spec.constraints,
        onchain: d?.adapters[spec.id] ?? null,
      })),
    },
    { cache: "short" },
  );
}
