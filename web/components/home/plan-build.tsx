"use client";

import { Check, PenLine } from "lucide-react";
import { STROKE } from "../icons";
import { ProtocolIcon, TokenIcon } from "../tokens";

/**
 * A small plan that puts itself together as the story scrolls: the protocols are found (step 1), wired from
 * the token in to the token out (2), rehearsed with a light running through it (3), then handed to the wallet (4).
 * It shows the flagship template's shape only; it states no amounts, so nothing here can be mistaken for a quote.
 */
export function PlanBuild({ stage }: { stage: number }) {
  const found = stage >= 0;
  const wired = stage >= 1;
  const rehearsed = stage >= 2;
  const signed = stage >= 3;
  const nodes = [
    { key: "in", label: "Put in", value: "ETH", icon: <TokenIcon symbol="ETH" size={16} />, io: true },
    { key: "swap", label: "Swap", value: "Uniswap V3", icon: <ProtocolIcon name="Uniswap V3" size={16} />, io: false },
    { key: "vault", label: "Deposit", value: "Morpho Vaults V2", icon: <ProtocolIcon name="Morpho Vaults V2" size={16} />, io: false },
    { key: "out", label: "Receive", value: "Vault shares", icon: <TokenIcon symbol="USDG" size={16} />, io: true },
  ];

  return (
    <div className="plan-build mt-6 rounded-xl border border-ink-line bg-ink-2/80 p-3" data-stage={stage} aria-hidden>
      <div className="relative">
        {nodes.map((n, i) => (
          <div key={n.key}>
            {i > 0 && (
              <div className="relative ml-[23px] h-3 w-px">
                <span className="absolute inset-0 bg-ink-line" />
                <span className="pb-wire absolute inset-0 origin-top bg-accent-bright" data-on={wired || undefined} style={{ transitionDelay: wired ? `${i * 120}ms` : "0ms" }} />
                {rehearsed && <span className="pb-spark absolute -left-[2.5px] h-1.5 w-1.5 rounded-full bg-accent-bright" style={{ animationDelay: `${i * 260}ms` }} />}
              </div>
            )}
            <div
              className="pb-node flex items-center gap-2.5 rounded-md border px-3 py-1.5"
              data-on={(n.io ? wired : found) || undefined}
              style={{ transitionDelay: n.io ? "0ms" : `${i * 90}ms` }}
            >
              <span className="grid h-5 w-5 shrink-0 place-items-center">{n.icon}</span>
              <span className="w-[58px] shrink-0 text-[11px] uppercase tracking-wide text-ink-text-2">{n.label}</span>
              <span className="min-w-0 flex-1 truncate text-[13px] text-ink-text">{n.value}</span>
              {n.key === "out" && (
                <span className="pb-check grid h-5 w-5 place-items-center rounded-full bg-accent-bright text-ink" data-on={rehearsed || undefined}>
                  <Check size={12} strokeWidth={3} />
                </span>
              )}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-2.5 grid grid-cols-2 gap-2 text-[12px]">
        <span className="pb-tag flex items-center gap-1.5 rounded-md border px-2.5 py-1.5" data-on={rehearsed || undefined}>
          <Check size={12} strokeWidth={STROKE} /> Dry run passed
        </span>
        <span className="pb-tag flex items-center gap-1.5 rounded-md border px-2.5 py-1.5" data-on={signed || undefined}>
          <PenLine size={12} strokeWidth={STROKE} /> Your wallet signs
        </span>
      </div>
    </div>
  );
}
