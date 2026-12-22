"use client";

import { createWalletClient, http, numberToHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { robinhood } from "@netrona/sdk";
import type { Eip1193, WalletInfo } from "./wallet";

/**
 * Local fork only. The key comes from NEXT_PUBLIC_DEV_WALLET_KEY (use anvil's first public test key), set only in a
 * local fork build; a normal build has no key and never imports this module.
 */
export function devWallet(): WalletInfo | null {
  const key = process.env.NEXT_PUBLIC_DEV_WALLET_KEY as `0x${string}` | undefined;
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) return null;
  const account = privateKeyToAccount(key);
  const rpcUrl = process.env.NEXT_PUBLIC_DEV_RPC || "http://127.0.0.1:8545";
  const wc = createWalletClient({ account, chain: robinhood, transport: http(rpcUrl) });
  const provider: Eip1193 = {
    async request({ method, params }) {
      if (method === "eth_requestAccounts" || method === "eth_accounts") return [account.address];
      if (method === "eth_chainId") return numberToHex(robinhood.id);
      if (method === "wallet_switchEthereumChain" || method === "wallet_addEthereumChain") return null;
      if (method === "eth_sendTransaction") {
        const t = (params as any[])[0];
        return wc.sendTransaction({ to: t.to, data: t.data, value: t.value ? BigInt(t.value) : 0n, chain: robinhood });
      }
      if (method === "personal_sign") return account.signMessage({ message: { raw: (params as [`0x${string}`])[0] } });
      throw new Error(`dev wallet: ${method} not supported`);
    },
  };
  const icon = "data:image/svg+xml;utf8," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#0a0e17"/><text x="12" y="16" font-size="10" text-anchor="middle" fill="#ff6b2c" font-family="monospace">DEV</text></svg>');
  return { uuid: "dev", name: "Dev wallet (local fork)", icon, rdns: "local.dev", provider };
}

