import { notFound } from "next/navigation";
import { readNtrSupply, type NtrSupply } from "@netrona/sdk";
import { OG_SIZE, ogCard } from "@/lib/server/og";
import { site } from "@/lib/config";
import { ntr } from "@/lib/format";
import { deployment, shared } from "@/lib/server/data";
import { ntrContracts, ntrToken } from "@/lib/server/ntr";
import { rpc } from "@/lib/server/rpc";

export const alt = `${site.name} NTR tokenomics`;
export const size = OG_SIZE;
export const contentType = "image/png";
export const dynamic = "force-dynamic";

export default async function OG() {
  const token = ntrToken();
  if (!token) notFound();
  let s: NtrSupply | null = null;
  try {
    s = await shared("ntr-supply", 30_000, () => readNtrSupply(rpc(), token, ntrContracts(), deployment()));
  } catch (e) {
    console.error("[tokenomics share image]", (e as Error).message);
  }
  return ogCard({
    title: ["NTR", "tokenomics."],
    sub: "A fixed supply ERC-20 on Robinhood Chain with no mint function.",
    // a failed read leaves the numbers out instead of showing old ones
    facts: s ? [`${ntr(s.total)} total supply`, `${ntr(s.inPools)} in Uniswap V4`] : ["Supply, pools and locks read from the chain"],
  });
}
