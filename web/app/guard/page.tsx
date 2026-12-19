import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { FeatureSoon } from "@/components/features/soon";
import { GuardView } from "@/components/features/guard-view";
import { guardPreview } from "@/lib/server/previews";
import { featureContracts } from "@/lib/server/features";
import { flags } from "@/lib/config";
import { compact, pct } from "@/lib/format";

export const revalidate = 300;
export const metadata: Metadata = { title: "Position Guard" };

export default async function GuardPage() {
  const guard = featureContracts().positionGuard;
  const live = flags.positionGuard && !!guard;
  const p = live ? null : await guardPreview();
  return (
    <div className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6">
      <PageHeader eyebrow="Position Guard" title="A loan with a seatbelt." lede="Choose the LTV that should set it off and the LTV it should bring you back to. When Morpho shows the trigger, the guard tops up collateral or pays down debt, never past the limits you signed." />
      {live ? (
        <GuardView guard={guard!} />
      ) : (
        <FeatureSoon
          id="guard"
          previewTitle={`Guards can watch ${p?.count ?? 0} Morpho markets. Biggest USDG loans:`}
          preview={
            p && p.top.length ? (
              <table className="w-full text-[14px]">
                <thead>
                  <tr className="border-b border-line text-left text-[12px] text-text-3">
                    <th className="py-2 font-normal">Market</th>
                    <th className="py-2 text-right font-normal">Liquidation LTV</th>
                    <th className="py-2 text-right font-normal">Borrowed</th>
                  </tr>
                </thead>
                <tbody>
                  {p.top.map((m) => (
                    <tr key={m.id} className="border-b border-line last:border-0">
                      <td className="py-2.5">{m.name}</td>
                      <td className="num py-2.5 text-right">{pct(m.lltvBps)}</td>
                      <td className="num py-2.5 text-right">
                        {compact(m.borrowed, m.loan.decimals)} {m.loan.symbol}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-[14px] text-text-2">No Morpho market with a price oracle is indexed yet.</p>
            )
          }
        />
      )}
    </div>
  );
}
