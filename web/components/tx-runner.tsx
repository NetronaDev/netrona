"use client";

import { useCallback, useState } from "react";
import type { Address, Hex } from "viem";
import { explorerTx } from "@netrona/sdk";
import { browserClient, useWallet } from "./wallet";
import { confirmations, runCalls } from "./run-calls";
import { short } from "@/lib/format";

export type RunTx = { label: string; to: Address; data: Hex; value: bigint | string };
type TxState = { label: string; status: "waiting" | "sent" | "confirmed" | "failed" | "not sent"; hash?: Hex; error?: string };

/** Sends transactions from the connected wallet: one batch and one confirmation when the wallet supports it, else one by one. */
export function useTxRunner() {
  const w = useWallet();
  const [txs, setTxs] = useState<TxState[]>([]);
  const [running, setRunning] = useState(false);

  const run = useCallback(
    async (list: RunTx[]): Promise<boolean> => {
      setRunning(true);
      const state: TxState[] = list.map((t) => ({ label: t.label, status: "waiting" }));
      setTxs([...state]);
      try {
        return await runCalls(w, browserClient(), list.map((t) => ({ to: t.to, data: t.data, value: BigInt(t.value) })), (i, u) => {
          const status = u.status === "signing" ? "waiting" : u.status === "skipped" ? "not sent" : u.status === "pending" ? "sent" : u.status;
          state[i] = { ...state[i]!, status, hash: u.hash ?? state[i]!.hash, error: u.error };
          setTxs([...state]);
        });
      } finally {
        setRunning(false);
      }
    },
    [w],
  );

  return { txs, running, run, reset: () => setTxs([]), confirmationsFor: (n: number) => confirmations(w.canBatch, n) };
}

export function TxList({ txs }: { txs: TxState[] }) {
  if (!txs.length) return null;
  return (
    <ol className="mt-3 space-y-1.5 text-[13px]">
      {txs.map((t, i) => (
        <li key={i} className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-text-3">{i + 1}.</span>
          <span className="text-text">{t.label}</span>
          <span className={t.status === "confirmed" ? "text-up" : t.status === "failed" ? "text-down" : "text-text-3"}>{t.status}</span>
          {t.hash && (
            <a href={explorerTx(t.hash)} target="_blank" rel="noreferrer" className="num text-[12px] text-accent hover:text-accent-ink">
              {short(t.hash, 4)}
            </a>
          )}
          {t.error && <span className="basis-full text-[12px] text-down">{t.error}</span>}
        </li>
      ))}
    </ol>
  );
}
