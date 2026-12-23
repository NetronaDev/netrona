import { OG_SIZE, ogCard } from "@/lib/server/og";
import { flags, site } from "@/lib/config";
import { deployment } from "@/lib/server/data";

export const alt = `${site.name} workflow marketplace`;
export const size = OG_SIZE;
export const contentType = "image/png";
export const dynamic = "force-dynamic";

export default async function OG() {
  const live = flags.marketplace && !!deployment()?.registry;
  return ogCard({
    title: ["Plans from", "other builders."],
    sub: live ? "Published on chain to NetronaRegistry. No keys, no signatures." : "Post a plan, copy a plan, send it from your own wallet.",
    facts: ["Load", "Change", "Simulate", "Send"],
  });
}
