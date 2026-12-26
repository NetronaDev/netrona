import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ADDR, CORE_TOKENS, isCuratedVault } from "@netrona/sdk";
import { ComingSoon, PageHeader } from "@/components/ui";
import { AutomationView } from "@/components/automation-view";
import { flags } from "@/lib/config";
import { deployment, getRegistry } from "@/lib/server/data";
import { ntrToken } from "@/lib/server/ntr";

export const metadata: Metadata = { title: "Automation" };

export default async function Automation() {
  const registry = await getRegistry();
  // feature flags hide everything when off
  if (!flags.automation) notFound();
  const dep = deployment();
  const live = flags.automation && !!dep?.automation;
  // Listed tokens plus vault share tokens, so amounts read in their own units.
  const tokens = [
    ...CORE_TOKENS.map((t) => ({ address: t.address, symbol: t.symbol, decimals: t.decimals })),
    ...registry.markets.filter((m) => m.kind === "erc4626-vault" && m.address).map((m) => ({ address: m.address!, symbol: `${m.symbol ?? "vault"} shares`, decimals: m.decimals ?? 18 })),
  ];
  // orders: every listed token by name, and the curated vaults a sale can end in
  const orders = ntrToken()
    ? {
        usdg: ADDR.USDG,
        tokens: CORE_TOKENS.filter((t) => t.kind !== "wrapped" && t.address !== ADDR.INDEX_TOKEN).map((t) => ({ address: t.address, symbol: t.symbol, name: t.kind === "native" ? "Ethereum" : t.name })),
        vaults: registry.markets.filter((m) => m.kind === "erc4626-vault" && m.address && isCuratedVault(m.address) && m.tokens[0]).map((m) => ({ address: m.address!, name: m.name ?? m.symbol ?? "Vault", asset: m.tokens[0]! })),
      }
    : null;
  return (
    <div className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6">
      <PageHeader
        eyebrow="Automation layer"
        title={orders ? "Orders and rules that run themselves" : "Workflows that run themselves"}
        lede={
          live && orders
            ? "Buy lower, sell higher, buy on a schedule. Each order is one NetronaAutomation rule: a fixed route, an exact budget, an end date and a minimum output the contract enforces on every run."
            : live
            ? "Turn a workflow into a rule: the same route on a schedule, with a budget, an end date and a minimum output per run. Cancel it any time."
            : "Conditions, monitors and notifications already live in the workflow spec. You can add them in the composer and save them with a workflow today."
        }
      />
      {live ? (
        <Suspense fallback={<div className="skeleton h-64" />}>
          <AutomationView tokens={tokens} automation={dep!.automation!} orders={orders} />
        </Suspense>
      ) : (
        <>
          <ComingSoon
            title="Scoped, revocable, never your keys"
            items={[
              ["Scoped permissions", "You grant one workflow the right to act within limits you set: tokens, amounts, protocols and an end date."],
              ["Conditions", "Run on a schedule, and only when the route returns at least the minimum you set."],
              ["Revoke any time", "One transaction removes the permission. Nothing runs after that."],
              ["Every run on chain", "Each automated execution is a normal transaction you can look up, simulated before it is sent."],
            ]}
          />
          <p className="mt-6 text-[14px] text-text-2">
            Build the workflow now in the{" "}
            <Link href="/composer" className="text-accent hover:text-accent-ink">
              composer
            </Link>
            . Automation blocks are saved with it and skipped when you execute by hand.
          </p>
        </>
      )}
    </div>
  );
}
