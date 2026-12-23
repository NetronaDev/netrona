import { notFound } from "next/navigation";
import { ORDER_CHECK_SEC, PASS_NTR } from "@netrona/sdk";
import { OG_SIZE, ogCard } from "@/lib/server/og";
import { site } from "@/lib/config";
import { ntrToken } from "@/lib/server/ntr";

const PASS = Number(PASS_NTR / 10n ** 18n).toLocaleString("en-US");

export const alt = `${site.name} Pass`;
export const size = OG_SIZE;
export const contentType = "image/png";
export const dynamic = "force-dynamic";

export default async function OG() {
  if (!ntrToken()) notFound();
  return ogCard({
    title: [`Hold ${PASS} NTR.`, "Your Pass is open."],
    sub: "One balanceOf read. The NTR stays in your wallet and nothing is approved.",
    facts: [`Orders checked every ${ORDER_CHECK_SEC.pass} s`, "Higher order, API and RPC limits"],
  });
}
