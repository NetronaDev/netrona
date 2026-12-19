"use client";

import { robinhood } from "@netrona/sdk";
import { site } from "@/lib/config";
import type { Eip1193, WalletInfo } from "./wallet";

/**
 * Wallets on another device (a phone app scanning a QR code on desktop, or the wallet app opened from a mobile
 * browser), through WalletConnect. Loaded only when the visitor picks this option, so it never weighs on the
 * first page load. The wallet's own name and icon come from its session, so the site names no wallet brand.
 */
export const PHONE_RDNS = "walletconnect";

type WcProvider = Eip1193 & {
  enable: () => Promise<string[]>;
  disconnect: () => Promise<void>;
  accounts: string[];
  chainId: number;
  session?: { peer?: { metadata?: { name?: string; icons?: string[] } } };
};

let cached: Promise<WcProvider> | null = null;

function load(projectId: string): Promise<WcProvider> {
  cached ??= import("@walletconnect/ethereum-provider").then(
    ({ EthereumProvider }) =>
      EthereumProvider.init({
        projectId,
        // optional, so wallets that do not know Robinhood Chain yet still connect and can add it afterwards
        optionalChains: [robinhood.id],
        rpcMap: { [robinhood.id]: `${window.location.origin}/api/rpc` },
        optionalMethods: ["eth_sendTransaction", "wallet_switchEthereumChain", "wallet_addEthereumChain", "wallet_getCapabilities", "wallet_sendCalls", "wallet_getCallsStatus"],
        showQrModal: true,
        qrModalOptions: { themeMode: "light" },
        metadata: { name: site.name, description: site.description, url: window.location.origin, icons: [`${window.location.origin}/icon.svg`] },
      }) as unknown as Promise<WcProvider>,
  );
  return cached;
}

function info(p: WcProvider): WalletInfo {
  const meta = p.session?.peer?.metadata;
  return { uuid: PHONE_RDNS, rdns: PHONE_RDNS, name: meta?.name || "Phone wallet", icon: meta?.icons?.[0] ?? "", provider: p };
}

/** Opens the QR code or the wallet list, and resolves once the wallet approves. */
export async function connectPhone(projectId: string): Promise<{ wallet: WalletInfo; accounts: string[]; chainId: number }> {
  const p = await load(projectId);
  const accounts = p.accounts?.length ? p.accounts : await p.enable();
  return { wallet: info(p), accounts, chainId: Number(await p.request({ method: "eth_chainId" })) };
}

/** A session from an earlier visit, without opening anything. */
export async function restorePhone(projectId: string): Promise<{ wallet: WalletInfo; accounts: string[]; chainId: number } | null> {
  const p = await load(projectId);
  if (!p.session || !p.accounts?.length) return null;
  return { wallet: info(p), accounts: p.accounts, chainId: p.chainId };
}

export async function disconnectPhone(projectId: string) {
  const p = await load(projectId);
  await p.disconnect().catch(() => {});
}
