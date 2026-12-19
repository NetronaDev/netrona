import type { Metadata } from "next";
import { ExplorerView } from "@/components/explorer/explorer-view";

export const dynamic = "force-static";
export const revalidate = 60;
export const metadata: Metadata = { title: "Newly deployed contracts" };

export default function NewContracts() {
  return <ExplorerView tab="new" />;
}
