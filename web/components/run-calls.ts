"use client";

import type { Address, Hex, PublicClient } from "viem";

export type Call = { to: Address; data: Hex; value: bigint };
export type CallStatus = "signing" | "pending" | "confirmed" | "failed" | "skipped";
export type CallUpdate = { status: CallStatus; hash?: Hex; error?: string };

type WalletApi = {
  canBatch: boolean | null;
  sendTransaction: (tx: Call) => Promise<Hex>;
  sendCalls: (calls: Call[]) => Promise<string>;
  callsStatus: (id: string) => Promise<{ state: "pending" | "confirmed" | "failed"; hashes: Hex[] }>;
};

/** Wallets cap the size of one batch; MetaMask takes 10 calls. A longer workflow is split into the fewest batches. */
export const MAX_BATCH = 10;

export const batchCount = (n: number) => Math.max(1, Math.ceil(n / MAX_BATCH));

/** How many wallet confirmations a list of calls needs with this wallet. */
export const confirmations = (canBatch: boolean | null, n: number) => (canBatch && n > 1 ? batchCount(n) : n);

export function plainError(e: unknown): string {
  const code = (e as { code?: number })?.code;
  const m = String((e as { shortMessage?: string; message?: string })?.shortMessage ?? (e as Error)?.message ?? e);
  if (code === 4001 || /user rejected|user denied|rejected the request/i.test(m)) return "You rejected it in the wallet.";
  const first = m.split("\n")[0]!;
  return first.length > 180 ? `${first.slice(0, 180)}…` : first;
}

/** Wallets that do not implement EIP-5792 answer with one of these codes; the calls then go one by one. */
const unsupported = (e: unknown) => {
  const code = (e as { code?: number })?.code;
  const m = String((e as Error)?.message ?? "");
  return code === -32601 || code === 4200 || code === 5700 || code === 5710 || code === 5750 || /not supported|does not exist|unsupported/i.test(m);
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Sends the calls in order. When the wallet supports atomic batching, each chunk of up to MAX_BATCH calls is one
 * confirmation and runs all or nothing. Otherwise every call is its own transaction, sent only after the one before
 * it is confirmed. Returns true when every call is confirmed on chain.
 */
export async function runCalls(w: WalletApi, client: PublicClient, calls: Call[], set: (i: number, u: CallUpdate) => void): Promise<boolean> {
  const skipFrom = (i: number) => {
    for (let j = i; j < calls.length; j++) set(j, { status: "skipped" });
  };

  if (w.canBatch && calls.length > 1) {
    for (let start = 0; start < calls.length; start += MAX_BATCH) {
      const chunk = calls.slice(start, start + MAX_BATCH);
      const idx = chunk.map((_, k) => start + k);
      idx.forEach((i) => set(i, { status: "signing" }));
      let id: string;
      try {
        id = await w.sendCalls(chunk);
      } catch (e) {
        if (start === 0 && unsupported(e)) return runOneByOne(w, client, calls, set);
        idx.forEach((i) => set(i, { status: "failed", error: i === start ? plainError(e) : undefined }));
        skipFrom(start + chunk.length);
        return false;
      }
      idx.forEach((i) => set(i, { status: "pending" }));
      const until = Date.now() + 300_000;
      let res: Awaited<ReturnType<WalletApi["callsStatus"]>> = { state: "pending", hashes: [] };
      while (Date.now() < until) {
        await sleep(1_500);
        try {
          res = await w.callsStatus(id);
        } catch {
          continue;
        }
        if (res.state !== "pending") break;
      }
      // One hash per call, or a single hash when the wallet ran the whole batch as one transaction.
      const hashOf = (k: number) => res.hashes[res.hashes.length === chunk.length ? k : 0];
      if (res.state !== "confirmed") {
        const msg = res.state === "pending" ? "Still pending after 5 minutes. Check your wallet's activity." : "The batch reverted on chain. Nothing in it was applied.";
        idx.forEach((i, k) => set(i, { status: "failed", hash: hashOf(k), error: k === 0 ? msg : undefined }));
        skipFrom(start + chunk.length);
        return false;
      }
      idx.forEach((i, k) => set(i, { status: "confirmed", hash: hashOf(k) }));
    }
    return true;
  }
  return runOneByOne(w, client, calls, set);
}

async function runOneByOne(w: WalletApi, client: PublicClient, calls: Call[], set: (i: number, u: CallUpdate) => void): Promise<boolean> {
  for (let i = 0; i < calls.length; i++) {
    set(i, { status: "signing" });
    let hash: Hex | undefined;
    try {
      hash = await w.sendTransaction(calls[i]!);
      set(i, { status: "pending", hash });
      // Checkpoint: the next transaction is sent only after this one is confirmed on chain.
      const r = await client.waitForTransactionReceipt({ hash, timeout: 180_000 });
      if (r.status !== "success") throw new Error("Reverted on chain. Nothing after it was sent.");
      set(i, { status: "confirmed", hash });
    } catch (e) {
      set(i, { status: "failed", hash, error: plainError(e) });
      for (let j = i + 1; j < calls.length; j++) set(j, { status: "skipped" });
      return false;
    }
  }
  return true;
}
