"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPublicClient, getAddress, http, numberToHex, type Address, type Hex } from "viem";
import { EXPLORER, robinhood } from "@netrona/sdk";
import { walletConnectId } from "@/lib/config";

export type Eip1193 = { request: (a: { method: string; params?: unknown[] }) => Promise<unknown>; on?: (e: string, f: (...a: any[]) => void) => void; removeListener?: (e: string, f: (...a: any[]) => void) => void };
export type WalletInfo = { uuid: string; name: string; icon: string; rdns: string; provider: Eip1193 };

type Ctx = {
  wallets: WalletInfo[];
  wallet: WalletInfo | null;
  account: Address | null;
  chainId: number | null;
  wrongNetwork: boolean;
  connecting: boolean;
  error: string | null;
  connect: (w?: WalletInfo) => Promise<void>;
  /** WalletConnect: a wallet app on a phone. Null while no project id is configured. */
  connectPhone: (() => Promise<void>) | null;
  disconnect: () => void;
  switchNetwork: () => Promise<void>;
  sendTransaction: (tx: { to: Address; data: Hex; value: bigint }) => Promise<Hex>;
  /** EIP-5792: true when the wallet can send several calls as one atomic batch on this chain, null while unknown */
  canBatch: boolean | null;
  /** sends the calls as one atomic batch (one confirmation) and returns the batch id */
  sendCalls: (calls: Array<{ to: Address; data: Hex; value: bigint }>) => Promise<string>;
  /** status of a batch: pending, confirmed (with receipts) or failed */
  callsStatus: (id: string) => Promise<{ state: "pending" | "confirmed" | "failed"; hashes: Hex[] }>;
};

const WalletCtx = createContext<Ctx | null>(null);
export const useWallet = () => {
  const c = useContext(WalletCtx);
  if (!c) throw new Error("useWallet outside WalletProvider");
  return c;
};

/** Browser reads go through the server proxy, so RPC keys never reach the client. */
export function browserClient() {
  return createPublicClient({ chain: robinhood, transport: http(typeof window === "undefined" ? "http://localhost/api/rpc" : `${window.location.origin}/api/rpc`, { retryCount: 3 }) });
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [wallets, setWallets] = useState<WalletInfo[]>([]);

  // Local fork testing only; the import is removed from normal builds because the flag is inlined at build time.
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_DEV_WALLET !== "1") return;
    import("./dev-wallet").then(({ devWallet }) => {
      const dev = devWallet();
      if (dev) setWallets((ws) => (ws.some((w) => w.uuid === "dev") ? ws : [dev, ...ws]));
    });
  }, []);
  const [wallet, setWallet] = useState<WalletInfo | null>(null);
  const [account, setAccount] = useState<Address | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const walletRef = useRef<WalletInfo | null>(null);

  // EIP-6963 discovery: every wallet announces itself with its own name and icon.
  useEffect(() => {
    const onAnnounce = (e: Event) => {
      const d = (e as CustomEvent).detail as { info: { uuid: string; name: string; icon: string; rdns: string }; provider: Eip1193 };
      if (!d?.info?.uuid) return;
      setWallets((ws) => (ws.some((w) => w.uuid === d.info.uuid || w.rdns === d.info.rdns) ? ws : [...ws, { ...d.info, provider: d.provider }]));
    };
    window.addEventListener("eip6963:announceProvider", onAnnounce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    return () => window.removeEventListener("eip6963:announceProvider", onAnnounce);
  }, []);

  // Listen to the connected wallet.
  useEffect(() => {
    const p = wallet?.provider;
    if (!p?.on) return;
    const onAccounts = (a: string[]) => setAccount(a?.[0] ? getAddress(a[0]) : null);
    const onChain = (c: string) => setChainId(Number(c));
    const onDisconnect = () => {
      setAccount(null);
      setWallet(null);
    };
    p.on("accountsChanged", onAccounts);
    p.on("chainChanged", onChain);
    p.on("disconnect", onDisconnect);
    return () => {
      p.removeListener?.("accountsChanged", onAccounts);
      p.removeListener?.("chainChanged", onChain);
      p.removeListener?.("disconnect", onDisconnect);
    };
  }, [wallet]);

  // Restore a previous session silently (eth_accounts never prompts).
  useEffect(() => {
    const last = localStorage.getItem("netrona:wallet") ?? localStorage.getItem("nexora:wallet"); // second key: saved before the rename
    if (!last) return;
    const w = wallets.find((x) => x.rdns === last);
    if (!w || walletRef.current) return;
    w.provider
      .request({ method: "eth_accounts" })
      .then(async (a) => {
        const list = a as string[];
        if (list?.[0]) {
          walletRef.current = w;
          setWallet(w);
          setAccount(getAddress(list[0]));
          setChainId(Number(await w.provider.request({ method: "eth_chainId" })));
        }
      })
      .catch(() => {});
  }, [wallets]);

  const connect = useCallback(
    async (w?: WalletInfo) => {
      const target = w ?? wallets[0];
      if (!target) {
        setError("No wallet found in this browser.");
        return;
      }
      setConnecting(true);
      setError(null);
      try {
        const a = (await target.provider.request({ method: "eth_requestAccounts" })) as string[];
        walletRef.current = target;
        setWallet(target);
        setAccount(a?.[0] ? getAddress(a[0]) : null);
        setChainId(Number(await target.provider.request({ method: "eth_chainId" })));
        localStorage.setItem("netrona:wallet", target.rdns);
      } catch (e) {
        const code = (e as { code?: number }).code;
        setError(code === 4001 ? "Connection cancelled." : "The wallet did not connect. Unlock it and try again.");
      } finally {
        setConnecting(false);
      }
    },
    [wallets],
  );

  const connectPhone = useCallback(async () => {
    if (!walletConnectId) return;
    setConnecting(true);
    setError(null);
    try {
      const { connectPhone: open } = await import("./phone-wallet");
      const r = await open(walletConnectId);
      walletRef.current = r.wallet;
      setWallet(r.wallet);
      setAccount(r.accounts[0] ? getAddress(r.accounts[0]) : null);
      setChainId(r.chainId);
      localStorage.setItem("netrona:wallet", r.wallet.rdns);
    } catch (e) {
      const msg = String((e as Error)?.message ?? "");
      setError(/reject|closed|cancel/i.test(msg) ? "Connection cancelled." : "The wallet app did not connect. Try again.");
    } finally {
      setConnecting(false);
    }
  }, []);

  // Restore a phone wallet session from an earlier visit.
  useEffect(() => {
    if (!walletConnectId || localStorage.getItem("netrona:wallet") !== "walletconnect") return;
    import("./phone-wallet")
      .then(({ restorePhone }) => restorePhone(walletConnectId!))
      .then((r) => {
        if (!r || walletRef.current) return;
        walletRef.current = r.wallet;
        setWallet(r.wallet);
        setAccount(r.accounts[0] ? getAddress(r.accounts[0]) : null);
        setChainId(r.chainId);
      })
      .catch(() => {});
  }, []);

  const disconnect = useCallback(() => {
    if (walletRef.current?.rdns === "walletconnect" && walletConnectId) import("./phone-wallet").then(({ disconnectPhone }) => disconnectPhone(walletConnectId!));
    walletRef.current = null;
    setWallet(null);
    setAccount(null);
    setChainId(null);
    localStorage.removeItem("netrona:wallet");
    localStorage.removeItem("nexora:wallet");
  }, []);

  const switchNetwork = useCallback(async () => {
    const p = wallet?.provider;
    if (!p) return;
    const hex = numberToHex(robinhood.id);
    try {
      await p.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
    } catch (e) {
      if ((e as { code?: number }).code === 4902) {
        await p.request({
          method: "wallet_addEthereumChain",
          params: [{ chainId: hex, chainName: robinhood.name, nativeCurrency: robinhood.nativeCurrency, rpcUrls: robinhood.rpcUrls.default.http, blockExplorerUrls: [EXPLORER] }],
        });
      } else throw e;
    }
    setChainId(Number(await p.request({ method: "eth_chainId" })));
  }, [wallet]);

  const sendTransaction = useCallback(
    async (tx: { to: Address; data: Hex; value: bigint }) => {
      const p = wallet?.provider;
      if (!p || !account) throw new Error("Connect a wallet first.");
      const cid = Number(await p.request({ method: "eth_chainId" }));
      if (cid !== robinhood.id) throw new Error(`Switch your wallet to ${robinhood.name}.`);
      return (await p.request({ method: "eth_sendTransaction", params: [{ from: account, to: tx.to, data: tx.data, value: numberToHex(tx.value) }] })) as Hex;
    },
    [wallet, account],
  );

  // EIP-5792 capabilities: atomic batching turns a whole workflow into one confirmation.
  const [canBatch, setCanBatch] = useState<boolean | null>(null);
  useEffect(() => {
    const p = wallet?.provider;
    setCanBatch(null);
    if (!p || !account || chainId !== robinhood.id) return;
    let live = true;
    const hex = numberToHex(robinhood.id);
    p.request({ method: "wallet_getCapabilities", params: [account, [hex]] })
      .then((caps) => {
        const c = (caps as Record<string, { atomic?: { status?: string }; atomicBatch?: { supported?: boolean } }> | null)?.[hex];
        const ok = c?.atomic?.status === "ready" || c?.atomic?.status === "supported" || c?.atomicBatch?.supported === true;
        if (live) setCanBatch(ok);
      })
      .catch(() => live && setCanBatch(false));
    return () => {
      live = false;
    };
  }, [wallet, account, chainId]);

  const sendCalls = useCallback(
    async (calls: Array<{ to: Address; data: Hex; value: bigint }>) => {
      const p = wallet?.provider;
      if (!p || !account) throw new Error("Connect a wallet first.");
      const cid = Number(await p.request({ method: "eth_chainId" }));
      if (cid !== robinhood.id) throw new Error(`Switch your wallet to ${robinhood.name}.`);
      const res = await p.request({
        method: "wallet_sendCalls",
        params: [{ version: "2.0.0", chainId: numberToHex(robinhood.id), from: account, atomicRequired: true, calls: calls.map((c) => ({ to: c.to, data: c.data, value: numberToHex(c.value) })) }],
      });
      const id = typeof res === "string" ? res : (res as { id?: string })?.id;
      if (!id) throw new Error("The wallet did not return a batch id.");
      return id;
    },
    [wallet, account],
  );

  const callsStatus = useCallback(
    async (id: string) => {
      const p = wallet?.provider;
      if (!p) throw new Error("Connect a wallet first.");
      const r = (await p.request({ method: "wallet_getCallsStatus", params: [id] })) as { status?: number | string; receipts?: Array<{ transactionHash?: Hex; status?: string }> };
      const hashes = [...new Set((r?.receipts ?? []).map((x) => x.transactionHash).filter((h): h is Hex => !!h))];
      const st = r?.status;
      // 2.0.0 uses numeric codes (100 pending, 200 confirmed, 4xx/5xx/6xx failed); older wallets use strings.
      const failedReceipt = (r?.receipts ?? []).some((x) => x.status === "0x0");
      if (st === 100 || st === "PENDING" || st === "pending") return { state: "pending" as const, hashes };
      if ((st === 200 || st === "CONFIRMED" || st === "confirmed") && !failedReceipt) return { state: "confirmed" as const, hashes };
      if (typeof st === "number" && st < 200) return { state: "pending" as const, hashes };
      return { state: "failed" as const, hashes };
    },
    [wallet],
  );

  const value = useMemo<Ctx>(
    () => ({ wallets, wallet, account, chainId, wrongNetwork: !!account && chainId !== robinhood.id, connecting, error, connect, connectPhone: walletConnectId ? connectPhone : null, disconnect, switchNetwork, sendTransaction, canBatch, sendCalls, callsStatus }),
    [wallets, wallet, account, chainId, connecting, error, connect, connectPhone, disconnect, switchNetwork, sendTransaction, canBatch, sendCalls, callsStatus],
  );
  return <WalletCtx.Provider value={value}>{children}</WalletCtx.Provider>;
}
