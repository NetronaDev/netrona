import type { MetadataRoute } from "next";
import { flags, site } from "@/lib/config";
import { snapshot } from "@/lib/server/data";

/** Public pages on the main address. Feature pages are listed only while their flag is on. */
export default function sitemap(): MetadataRoute.Sitemap {
  const pages = ["", "/composer", "/explorer", "/explorer/families", "/graph", "/portfolio", "/developers", "/docs"];
  if (flags.marketplace) pages.push("/marketplace");
  if (flags.automation) pages.push("/automation");
  if (flags.ntr) pages.push("/pass", "/tokenomics");
  if (flags.sayIt) pages.push("/say");
  if (flags.positionGuard) pages.push("/guard");
  if (flags.strategyVaults) pages.push("/strategies");
  if (flags.timeMachine) pages.push("/time-machine");
  if (flags.yieldRotator) pages.push("/rotator");
  if (flags.baskets) pages.push("/baskets");
  if (flags.ladder && flags.automation) pages.push("/ladder");
  if (flags.allowances) pages.push("/allowances");
  if (flags.earnings) pages.push("/earnings");
  for (const p of snapshot.protocols) pages.push(`/explorer/${p.id}`);
  return pages.map((p) => ({ url: `${site.url}${p}` }));
}
