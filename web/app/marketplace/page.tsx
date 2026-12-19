import type { Metadata } from "next";
import Link from "next/link";
import { ComingSoon, PageHeader } from "@/components/ui";
import { MarketplaceView } from "@/components/marketplace-view";
import { flags } from "@/lib/config";
import { deployment } from "@/lib/server/data";

export const metadata: Metadata = { title: "Workflow marketplace" };

export default function Marketplace() {
  const live = flags.marketplace && !!deployment()?.registry;
  return (
    <div className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6">
      <PageHeader
        eyebrow="Workflow marketplace"
        title="Plans from other builders"
        lede="A plan is a small JSON file that travels well. Its author posts it on chain, and anyone can load it, tweak it and send it from their own wallet."
      />
      {live ? (
        <MarketplaceView />
      ) : (
        <>
          <ComingSoon
            title="Post, copy, send"
            items={[
              ["Post a plan", "Post a plan on chain under your own address. It carries no keys and no signatures."],
              ["Copy and change", "Load any listed plan, change what you like and send it from your wallet."],
              ["Plain listings", "Every listing names the protocols it uses, its author, its date and how many copies were made. Nothing is scored."],
              ["Take it down", "One transaction from the author removes a listing."],
            ]}
          />
          <p className="mt-6 text-[14px] text-text-2">
            Until then, hand a plan to anyone with the Share button in the{" "}
            <Link href="/composer" className="text-accent hover:text-accent-ink">
              composer
            </Link>
            .
          </p>
        </>
      )}
    </div>
  );
}
