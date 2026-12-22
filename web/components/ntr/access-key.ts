"use client";

import { useCallback, useEffect, useState } from "react";
import { toHex } from "viem";
import { createSiweMessage, generateSiweNonce } from "viem/siwe";
import { CHAIN_ID } from "@netrona/sdk";
import { useWallet } from "@/components/wallet";

/** The wallet's access key, kept in this browser. It moves nothing: it only tells the API which wallet is asking. */
type Stored = { address: string; key: string; expires: number };
const SLOT = "netrona:access-key";
const CHANGED = "netrona:access-key-changed";

function read(): Stored | null {
  try {
    const v = JSON.parse(localStorage.getItem(SLOT) ?? "null") as Stored | null;
    return v?.key && v.expires * 1000 > Date.now() ? v : null;
  } catch {
    return null;
  }
}

/** Header for a request that should count for this wallet; empty without a key. */
export function keyHeader(account?: string | null): Record<string, string> {
  if (typeof window === "undefined") return {};
  const v = read();
  return v && (!account || v.address.toLowerCase() === account.toLowerCase()) ? { "x-netrona-key": v.key } : {};
}

export function useAccessKey() {
  const { account, wallet } = useWallet();
  const [stored, setStored] = useState<Stored | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const sync = () => setStored(read());
    sync();
    window.addEventListener(CHANGED, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(CHANGED, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const save = (v: Stored | null) => {
    if (v) localStorage.setItem(SLOT, JSON.stringify(v));
    else localStorage.removeItem(SLOT);
    window.dispatchEvent(new Event(CHANGED));
  };

  /** Signs an EIP-4361 message in the wallet and trades it for a key. Returns the key, or null when it did not work. */
  const make = useCallback(async (): Promise<string | null> => {
    if (!account || !wallet) return null;
    setBusy(true);
    setError(null);
    try {
      const message = createSiweMessage({
        address: account,
        chainId: CHAIN_ID,
        domain: window.location.host,
        nonce: generateSiweNonce(),
        uri: window.location.origin,
        version: "1",
        issuedAt: new Date(),
        statement: "Make an access key for Netrona. This signature sends no transaction and approves no token.",
      });
      const signature = (await wallet.provider.request({ method: "personal_sign", params: [toHex(message), account] })) as string;
      const r = await fetch("/api/v1/ntr/key", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message, signature }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j?.error?.message ?? "The key could not be made. Try again.");
      save({ address: j.address, key: j.key, expires: j.expires });
      return j.key as string;
    } catch (e) {
      setError((e as { code?: number }).code === 4001 ? "Signature cancelled." : (e as Error).message || "The key could not be made. Try again.");
      return null;
    } finally {
      setBusy(false);
    }
  }, [account, wallet]);

  const mine = stored && account && stored.address.toLowerCase() === account.toLowerCase() ? stored : null;
  return { key: mine?.key ?? null, expires: mine?.expires ?? null, busy, error, make, forget: () => save(null) };
}
