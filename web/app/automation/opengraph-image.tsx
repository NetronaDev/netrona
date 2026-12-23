import { notFound } from "next/navigation";
import { OG_SIZE, ogCard } from "@/lib/server/og";
import { flags, site } from "@/lib/config";

export const alt = `${site.name} Automation`;
export const size = OG_SIZE;
export const contentType = "image/png";
export const dynamic = "force-dynamic";

export default async function OG() {
  if (!flags.automation) notFound();
  return ogCard({
    title: ["Buy lower. Sell higher.", "Buy on a schedule."],
    sub: "Each order is one NetronaAutomation rule, run from your own wallet's allowance.",
    facts: ["Exact budget", "End date", "Minimum output enforced on chain"],
  });
}
