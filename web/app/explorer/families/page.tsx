import type { Metadata } from "next";
import { ExplorerView } from "@/components/explorer/explorer-view";

export const dynamic = "force-static";
export const revalidate = 60;
export const metadata: Metadata = { title: "Detected designs" };

export default function Families() {
  return <ExplorerView tab="families" />;
}
