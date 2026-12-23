"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { getAddress, isAddress, parseUnits, type Address } from "viem";
import { COIN_LOCK_NTR, FEATURED, NTR_UNIT, PASS_NTR, cancelUnlockTx, lockTxs, ntrAccess, requestUnlockTx, withdrawLockTx } from "@netrona/sdk";
import { CodeBlock } from "@/components/code-block";
import { ConnectButton } from "@/components/connect";
import { CopyButton } from "@/components/copy-button";
import { TxList, useTxRunner } from "@/components/tx-runner";
import { useWallet } from "@/components/wallet";
import { ntr, short } from "@/lib/format";
import { useAccessKey } from "./access-key";

type Lock = { subject: string; symbol: string | null; active: string; leaving: string; readyAt: number };
type Wallet = { address: string; balance: string; pass: boolean; passMissing: string; orderCheckSec: number; units: number; orders: number; sayPerDay: number; apiPerMinute: number; rpcPerMinute: number; featured: number; locks: Lock[] };
type Coin = { ok: boolean; reason?: string; listed: boolean; locked: string; needed: string; address: string; coin?: { symbol: string; name: string; exitUsd: number } };
type Contracts = { ntr: Address; ntrLock?: Address };
type Live = { orders: boolean; say: boolean; marketplace: boolean; strategies: boolean };

const n = (v: number) => v.toLocaleString("en-US");
const field = "block h-11 w-full min-w-0 rounded-md border border-line bg-bg px-3 text-[15px] text-text outline-none transition-colors focus:border-accent";

function Block({ id, title, lead, children }: { id: string; title: string; lead: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="mt-14 scroll-mt-24 border-t border-line-strong pt-8 sm:mt-16">
      <div className="grid gap-x-12 gap-y-6 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.4fr)]">
        <div>
          <h2 className="display text-[28px] sm:text-[34px]">{title}</h2>
          <p className="mt-3 max-w-md text-[14.5px] text-text-2">{lead}</p>
        </div>
        <div className="min-w-0">{children}</div>
      </div>
    </section>
  );
}

export function NtrView({ contracts, keys, live }: { contracts: Contracts; keys: boolean; live: Live }) {
  const { account } = useWallet();
  const [w, setW] = useState<Wallet | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    // a reload after a transaction keeps the last figures on screen; another wallet starts empty
    setW((prev) => (account && prev?.address.toLowerCase() === account.toLowerCase() ? prev : null));
    setErr(null);
    if (!account) return;
    let on = true;
    fetch(`/api/v1/ntr?address=${account}`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j?.error?.message ?? "Your NTR could not be read.");
        if (on) setW(j.wallet);
      })
      .catch((e) => on && setErr((e as Error).message));
    return () => {
      on = false;
    };
  }, [account, tick]);

  return (
    <>
      <PassCard w={w} err={err} connected={!!account} live={live} retry={reload} />
      {keys && <AccessKey perMinute={w?.apiPerMinute} />}
      {contracts.ntrLock && <OpenCoin contracts={contracts} done={reload} />}
      {contracts.ntrLock && !!w?.locks.length && <Locks contracts={contracts} locks={w.locks} done={reload} />}
    </>
  );
}

/** Ethereum to route for this much NTR: what selling it returns now, plus the pool fee both ways, the router fee and room for the price to move. */
const BUY_OVER_SELL = 1.09;

function useBuyLink(missing: bigint): string {
  const amount = (missing / 10n ** 18n + (missing % 10n ** 18n ? 1n : 0n)).toString();
  const [link, setLink] = useState("/composer?from=ETH&to=NTR&amount=0.005");
  useEffect(() => {
    if (amount === "0") return;
    let on = true;
    fetch(`/api/v1/routes?from=NTR&to=ETH&amount=${amount}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        const best = (j?.routes as Array<{ ok: boolean; amountOut: string }> | undefined)?.find((r) => r.ok);
        if (!on || !best) return;
        const eth = Math.ceil((Number(best.amountOut) / 1e18) * BUY_OVER_SELL * 1e6) / 1e6;
        if (eth > 0) setLink(`/composer?from=ETH&to=NTR&amount=${eth.toFixed(6)}`);
      })
      .catch(() => {});
    return () => {
      on = false;
    };
  }, [amount]);
  return link;
}

function PassCard({ w, err, connected, live, retry }: { w: Wallet | null; err: string | null; connected: boolean; live: Live; retry: () => void }) {
  const free = ntrAccess(0n);
  const pass = ntrAccess(PASS_NTR);
  const balance = w ? BigInt(w.balance) : 0n;
  const missing = w ? BigInt(w.passMissing) : PASS_NTR;
  const buy = useBuyLink(missing);
  const share = w?.pass ? 1 : Number((balance * 1_000n) / PASS_NTR) / 1_000;
  // with the Pass open, the last column shows what the next 200,000 NTR adds
  const then = w?.pass ? ntrAccess(BigInt(w.units + 1) * NTR_UNIT) : pass;
  const every = (sec: number) => `${sec} s`;
  const step = (now: number, next: number) => (next > now ? n(next) : "full");
  const at = w ?? free;
  const rows: Array<{ label: string; note?: string; now: string; then: string; href?: string; go?: string }> = [
    { label: "Time between checks of your open orders", now: every(at.orderCheckSec), then: every(pass.orderCheckSec), ...(live.orders ? { href: "/automation", go: "Place an order" } : {}) },
    { label: "Open orders the keeper runs for you", now: n(at.orders), then: step(at.orders, then.orders) },
    ...(live.say ? [{ label: "Drafts a day in Say it, build it", now: n(at.sayPerDay), then: step(at.sayPerDay, then.sayPerDay), href: "/say", go: "Write a plan" }] : []),
    { label: "API requests a minute", now: n(at.apiPerMinute), then: step(at.apiPerMinute, then.apiPerMinute), href: "/developers", go: "Read the API" },
    { label: "RPC relay requests a minute, for the MCP server", now: n(at.rpcPerMinute), then: step(at.rpcPerMinute, then.rpcPerMinute), href: "/developers#mcp", go: "Set up MCP" },
    { label: "Featured workflows in the marketplace", note: `one per ${ntr(FEATURED.ntrPerWorkflow)}`, now: n(at.featured), then: at.featured >= FEATURED.max ? "full" : w?.pass ? n(at.featured + 1) : n(pass.featured), ...(live.marketplace ? { href: "/marketplace", go: "Open the marketplace" } : {}) },
  ];
  return (
    <>
      <div className="grid gap-px overflow-hidden rounded-xl border border-line bg-line lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.4fr)]">
        <div className="flex flex-col bg-ink p-6 text-ink-text sm:p-8">
          <p className="text-[13.5px] text-ink-text-2">{!connected ? "Your Pass opens at" : w?.pass ? "Your Pass is open" : "In your wallet"}</p>
          <p className="num mt-3 break-words text-[34px] leading-none sm:text-[44px]">{!connected ? n(Number(PASS_NTR / 10n ** 18n)) : w ? ntr(w.balance).replace(" NTR", "") : err ? "" : "…"}</p>
          <p className="mt-2 font-mono text-[13px] text-ink-text-2">NTR</p>
          {connected && w && !w.pass && (
            <div className="mt-6 h-1.5 bg-ink-text/15" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)} aria-label="NTR toward Netrona Pass">
              <span className="block h-full origin-left bg-accent-bright transition-transform duration-500" style={{ transform: `scaleX(${share})` }} />
            </div>
          )}
          <div className="mt-auto pt-8">
            {!connected ? (
              <ConnectButton />
            ) : err ? (
              <p className="text-[14px]">
                {err}{" "}
                <button className="underline" onClick={retry}>
                  Read again
                </button>
              </p>
            ) : (
              w &&
              (w.pass ? (
                live.orders && (
                  <Link href="/automation" className="btn btn-primary">
                    Place an order
                  </Link>
                )
              ) : (
                <>
                  <p className="mb-4 text-[14px] text-ink-text-2">{ntr(missing)} more opens your Pass.</p>
                  <Link href={buy} className="btn btn-primary">
                    Route Ethereum to NTR
                  </Link>
                </>
              ))
            )}
          </div>
        </div>
        <div className="overflow-x-auto bg-card">
          <table className="w-full text-left text-[14px]">
            <thead className="border-b border-line text-[12px] text-text-3">
              <tr>
                <th className="px-5 py-3 font-normal sm:px-7">What it opens</th>
                <th className="px-3 py-3 text-right font-normal">{w ? "Now" : "Without"}</th>
                <th className="px-3 py-3 text-right font-normal">{w?.pass ? "Next step" : "With the Pass"}</th>
                <th className="hidden px-5 py-3 sm:table-cell sm:px-7" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.label} className="border-b border-line last:border-0">
                  <td className="px-5 py-3.5 sm:px-7">
                    {r.label}
                    {r.note && <span className="block text-[12.5px] text-text-3">{r.note}</span>}
                  </td>
                  <td className="num whitespace-nowrap px-3 py-3.5 text-right text-[17px]">{r.now}</td>
                  <td className={`num whitespace-nowrap px-3 py-3.5 text-right ${w?.pass ? "text-text-3" : "text-[17px] text-accent-ink"}`}>{w?.pass && i === 0 ? "full" : r.then}</td>
                  <td className="hidden whitespace-nowrap px-5 py-3.5 text-right text-[13px] sm:table-cell sm:px-7">
                    {r.href && (
                      <Link href={r.href} className="text-accent hover:text-accent-ink">
                        {r.go}
                      </Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <p className="mt-3 text-[13px] text-text-3">Orders, API and relay limits rise with every {ntr(NTR_UNIT)} in the wallet, below the Pass and above it.</p>
    </>
  );
}

function AccessKey({ perMinute }: { perMinute?: number }) {
  const { account } = useWallet();
  const k = useAccessKey();
  return (
    <Block id="key" title="One key for the API and MCP" lead="Sign an EIP-4361 message and get an access key for this wallet. Requests that carry it use your balance's limits. The signature sends no transaction and approves no token.">
      {!account ? (
        <ConnectButton />
      ) : !k.key ? (
        <div>
          <button type="button" onClick={() => void k.make()} disabled={k.busy} className="btn btn-dark">
            {k.busy ? "Check your wallet…" : "Sign and make a key"}
          </button>
          {k.error && <p className="mt-3 text-[13.5px] text-down">{k.error}</p>}
        </div>
      ) : (
        <div>
          <div className="flex flex-wrap items-center gap-2 border-b border-line pb-4">
            <span className="num min-w-0 truncate text-[13.5px]">{`${k.key.slice(0, 14)}…${k.key.slice(-6)}`}</span>
            <CopyButton value={k.key} label="Copy key" />
            <button type="button" onClick={k.forget} className="h-7 rounded-md px-2 text-[12px] text-text-3 hover:text-text">
              Remove from this browser
            </button>
            <span className="basis-full text-[12.5px] text-text-3">
              Works until {new Date(k.expires! * 1000).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}
              {perMinute ? ` · ${n(perMinute)} API requests a minute today` : ""}
            </span>
          </div>
          <p className="mt-5 text-[13.5px] text-text-2">In a request</p>
          <CodeBlock className="mt-2" code={`curl -H "x-netrona-key: $NETRONA_KEY" \\\n  "https://netrona.me/api/v1/routes?from=USDG&to=NVDA&amount=100"`} />
          <p className="mt-5 text-[13.5px] text-text-2">In the MCP server&apos;s environment</p>
          <CodeBlock className="mt-2" code={`NETRONA_KEY=<your key>`} />
        </div>
      )}
    </Block>
  );
}

function OpenCoin({ contracts, done }: { contracts: Contracts; done: () => void }) {
  const { account } = useWallet();
  const runner = useTxRunner();
  const [input, setInput] = useState("");
  const [coin, setCoin] = useState<Coin | null>(null);
  const [amt, setAmt] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const check = async (address: string) => {
    setErr(null);
    setCoin(null);
    if (!isAddress(address.trim())) return setErr("Enter the coin's contract address.");
    setBusy(true);
    try {
      const r = await fetch(`/api/v1/ntr/coin?address=${address.trim()}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j?.error?.message ?? "The coin could not be read.");
      setCoin(j);
      const left = BigInt(j.needed) - BigInt(j.locked);
      setAmt(left > 0n ? (left / 10n ** 18n).toString() : "");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const locked = coin ? BigInt(coin.locked) : 0n;
  const share = coin ? Math.min(1, Number((locked * 10_000n) / BigInt(coin.needed)) / 10_000) : 0;
  const valid = /^\d{1,12}(\.\d{1,18})?$/.test(amt) && Number(amt) > 0;

  return (
    <Block id="coin" title="Open a coin on Netrona" lead={<>Lock {ntr(COIN_LOCK_NTR)} behind a coin launched through Pons and Netrona opens routes, workflows and orders for it. Several wallets can fill one lock together.</>}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void check(input);
        }}
        className="flex flex-col gap-2 sm:flex-row"
      >
        <label htmlFor="coin-ca" className="sr-only">
          Coin contract address
        </label>
        <input id="coin-ca" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Coin contract address, 0x…" spellCheck={false} className={`${field} font-mono text-[13.5px]`} />
        <button type="submit" disabled={busy} className="btn btn-dark shrink-0">
          {busy ? "Checking…" : "Check the coin"}
        </button>
      </form>
      {err && <p className="mt-3 text-[13.5px] text-down">{err}</p>}
      {coin && !coin.ok && !coin.listed && <p className="mt-4 text-[14px] text-text-2">{coin.reason}</p>}
      {coin?.listed && (
        <p className="mt-4 text-[14px]">
          This coin is already open on Netrona.{" "}
          <Link href="/composer" className="text-accent hover:text-accent-ink">
            Build a plan with it
          </Link>
        </p>
      )}
      {coin?.ok && !coin.listed && (
        <div className="mt-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-[16px] font-medium">
              {coin.coin!.name} <span className="font-mono text-[13px] text-text-3">{coin.coin!.symbol}</span>
            </p>
            <p className="num text-[13.5px] text-text-2">
              {ntr(locked)} of {ntr(coin.needed)}
            </p>
          </div>
          <div className="mt-2 h-2 bg-raised" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)} aria-label="NTR locked for this coin">
            <span className="block h-full origin-left bg-accent transition-transform duration-500" style={{ transform: `scaleX(${share})` }} />
          </div>
          {share >= 1 ? (
            <p className="mt-4 text-[14px] text-text-2">The lock is full. The coin joins the token list at the next index refresh.</p>
          ) : (
            <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:items-end">
              <label className="min-w-0 flex-1 text-[13px] text-text-2">
                NTR to lock
                <input value={amt} inputMode="decimal" onChange={(e) => setAmt(e.target.value.replace(/[^0-9.]/g, ""))} className={`${field} num mt-1`} />
              </label>
              {account ? (
                <button
                  type="button"
                  disabled={!valid || runner.running}
                  onClick={async () => {
                    if (await runner.run(lockTxs(contracts, getAddress(coin.address), parseUnits(amt, 18)))) {
                      await check(coin.address);
                      done();
                    }
                  }}
                  className="btn btn-primary shrink-0"
                >
                  {runner.running ? "Check your wallet…" : `Lock for ${coin.coin!.symbol}`}
                </button>
              ) : (
                <ConnectButton />
              )}
            </div>
          )}
          <p className="mt-3 text-[13px] text-text-3">The NTR stays yours. Start a 7 day notice any time and withdraw it to the same wallet.</p>
          <TxList txs={runner.txs} />
        </div>
      )}
    </Block>
  );
}

function Locks({ contracts, locks, done }: { contracts: Contracts; locks: Lock[]; done: () => void }) {
  const runner = useTxRunner();
  const now = Math.floor(Date.now() / 1000);
  const act = async (tx: Parameters<typeof runner.run>[0][number]) => {
    if (await runner.run([tx])) done();
  };
  const btn = "btn btn-secondary btn-sm";
  return (
    <Block id="locks" title="Your locks" lead="NTR you locked behind coins and strategy vaults. A notice runs for 7 days, then the tokens can be withdrawn to this wallet.">
      <ul className="border-t border-line">
        {locks.map((l) => {
          const subject = getAddress(l.subject);
          const active = BigInt(l.active);
          const leaving = BigInt(l.leaving);
          const ready = leaving > 0n && now >= l.readyAt;
          return (
            <li key={l.subject} className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-4">
              <div>
                <p className="num text-[14px]">{l.symbol ?? short(l.subject, 6)}</p>
                <p className="mt-0.5 text-[13px] text-text-2">
                  {active > 0n && <>{ntr(active)} locked</>}
                  {active > 0n && leaving > 0n && " · "}
                  {leaving > 0n && <>{ntr(leaving)} {ready ? "ready to withdraw" : `ready ${new Date(l.readyAt * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`}</>}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {ready && (
                  <button type="button" disabled={runner.running} onClick={() => act(withdrawLockTx(contracts, subject))} className="btn btn-primary btn-sm">
                    Withdraw
                  </button>
                )}
                {leaving > 0n && (
                  <button type="button" disabled={runner.running} onClick={() => act(cancelUnlockTx(contracts, subject))} className={btn}>
                    Keep it locked
                  </button>
                )}
                {active > 0n && leaving === 0n && (
                  <button type="button" disabled={runner.running} onClick={() => act(requestUnlockTx(contracts, subject, active))} className={btn}>
                    Start the 7 day notice
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <TxList txs={runner.txs} />
    </Block>
  );
}
