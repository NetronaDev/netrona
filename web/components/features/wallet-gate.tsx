"use client";

import { ConnectButton } from "../connect";

/** What a wallet page shows before a wallet is connected. */
export function ConnectFirst({ text }: { text: string }) {
  return (
    <div className="rounded-2xl border border-line bg-card p-6 sm:p-7">
      <p className="mb-4 text-[14.5px] text-text-2">{text}</p>
      <ConnectButton />
    </div>
  );
}
