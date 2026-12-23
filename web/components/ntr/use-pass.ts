"use client";

import { useEffect, useState } from "react";
import { flags } from "@/lib/config";

const FRESH_MS = 60_000;
const seen = new Map<string, { at: number; open: Promise<boolean> }>();

function passOf(account: string): Promise<boolean> {
  const k = account.toLowerCase();
  const hit = seen.get(k);
  if (hit && Date.now() - hit.at < FRESH_MS) return hit.open;
  const open = fetch(`/api/v1/ntr/pass?address=${account}`)
    .then(async (r) => {
      if (!r.ok) throw new Error(String(r.status));
      return (await r.json()).open === true;
    })
    .catch(() => {
      seen.delete(k); // read again next time instead of remembering a failure
      return false;
    });
  seen.set(k, { at: Date.now(), open });
  return open;
}

/** True once the chain says this wallet's NTR opens Netrona Pass; false while it is read or cannot be. */
export function usePass(account: string | null | undefined): boolean {
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    if (!flags.ntr || !account) return;
    let on = true;
    void passOf(account).then((v) => on && setOpen(v ? account : null));
    return () => {
      on = false;
    };
  }, [account]);
  return !!account && open === account;
}
