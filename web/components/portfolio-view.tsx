"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { isAddress } from "viem";
import { IS_TESTNET, explorerAddress, partnerOn } from "@netrona/sdk";
import { LpPositions } from "./lp-positions";
import { RunHistory } from "./run-history";
import { TxList, useTxRunner, type RunTx } from "./tx-runner";
import { useWallet } from "./wallet";
import { ConnectButton } from "./connect";
import { ProtocolIcon, TokenIcon } from "./tokens";
import { Arrow, ExternalIcon } from "./brand";
import { Wallet } from "lucide-react";
import { STROKE } from "./icons";
import { CopyButton } from "./copy-button";
import { amount, short } from "@/lib/format";

type Pos =
  | {
      kind: "wallet";
      protocolId: "wallet";
      token: string;
      symbol: string;
      decimals: number;
      amount: string;
    }
  | {
      kind: "vault";
      protocolId: string;
      marketId: string;
      name: string;
      shares: string;
      shareDecimals: number;
      asset: string;
      assets: string;
    }
  | {
      kind: "lending-supply";
      protocolId: "morpho-blue";
      marketId: string;
      name: string;
      loanToken: string;
      supplyShares: string;
      assets: string;
    }
  | {
      kind: "lending-borrow";
      protocolId: "morpho-blue";
      marketId: string;
      name: string;
      loanToken: string;
      borrowShares: string;
      debt: string;
      collateral: string;
      collateralToken: string;
    }
  | {
      kind: "priors-lend";
      protocolId: "priors";
      marketId: string;
      name: string;
      shares: string;
      assets: string;
      payout: string;
      exitFee: string;
      feeFreeAt: number;
      poolLiquidity: string;
    }
  | {
      kind: "delta-stake";
      protocolId: "delta";
      marketId: string;
      name: string;
      token0: string;
      token1: string;
      staked: string;
      wallet: string;
      amount0: string;
      amount1: string;
      rewardToken: string;
      reward: string;
    };
type Report = {
  user: string;
  block: string;
  positions: Pos[];
  coverage: string[];
  notCovered: string[];
  failedReads: number;
};

const GROUP: Record<
  string,
  { name: string; icon: string; href?: string; next?: [string, string] }
> = {
  wallet: {
    name: "Wallet",
    icon: "Wallet",
    next: ["/composer", "Put it to work"],
  },
  "morpho-vaults": {
    name: "Morpho vaults",
    icon: "Morpho Vaults",
    href: "/explorer/morpho-vaults",
    next: ["/composer?protocol=morpho-vaults", "Deposit or withdraw"],
  },
  "morpho-blue": {
    name: "Morpho Blue lending",
    icon: "Morpho Blue",
    href: "/explorer/morpho-blue",
    next: ["/composer?protocol=morpho-blue", "Supply more"],
  },
  longbow: {
    name: "Longbow vaults",
    icon: "Longbow",
    href: "/explorer/longbow",
    next: ["/composer?protocol=longbow", "Deposit or withdraw"],
  },
  delta: {
    name: "Delta vaults",
    icon: "Delta",
    href: "/explorer/delta",
  },
  priors: {
    name: "Priors credit pool",
    icon: "Priors",
    href: "/explorer/priors",
    next: ["/composer?protocol=priors", "Lend more"],
  },
  blend: {
    name: "Blend baskets",
    icon: "Blend",
    href: "/explorer/blend",
    next: ["/composer?protocol=blend", "Buy or sell"],
  },
  "test-vaults": { name: "Netrona test vaults", icon: "Test Vaults" },
};
const ORDER = ["wallet", "morpho-vaults", "longbow", "morpho-blue", "delta", "priors", "blend", "test-vaults"];

/** What a lookup shows, so the empty page explains itself before anyone connects. */
const WHAT = [
  {
    t: "Wallet balances",
    d: "ETH plus each listed token, stock tokens included.",
  },
  {
    t: "Vaults and lending",
    d: IS_TESTNET
      ? "Vault shares and the assets they are worth now."
      : partnerOn("priors")
        ? "Shares in Morpho and Delta vaults, USDG lent in the Priors pool, and Morpho Blue deposits, loans and collateral."
        : "Shares in Morpho and Delta vaults, and Morpho Blue deposits, loans and collateral.",
  },
  ...(IS_TESTNET
    ? []
    : [
        {
          t: "Uniswap liquidity",
          d: "V3 and V4 positions with their range and unclaimed fees, ready to collect or close.",
        },
      ]),
];

export function PortfolioView({
  tokens,
}: {
  tokens: Array<{ address: string; symbol: string; decimals: number }>;
}) {
  const params = useSearchParams();
  const router = useRouter();
  const { account } = useWallet();
  const queried = params.get("address");
  const [input, setInput] = useState(queried ?? "");
  const [touched, setTouched] = useState(false);
  const addr = queried && isAddress(queried) ? queried : account;
  const viewingOther =
    !!account && !!addr && addr.toLowerCase() !== account.toLowerCase();
  const [rep, setRep] = useState<Report | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [lpCount, setLpCount] = useState<number | null>(null);
  const runner = useTxRunner();
  const [busy, setBusy] = useState<string | null>(null);
  const [action, setAction] = useState<{ title: string; error?: string } | null>(null);
  const owner = !!account && !!rep && account.toLowerCase() === rep.user.toLowerCase();

  /** Morpho Blue and Delta: prepared and simulated on the server from a fresh read, then sent from the wallet. */
  const prepared = async (path: "lending" | "delta" | "priors", marketId: string, kind: string, title: string) => {
    setBusy(`${marketId}:${kind}`);
    setAction({ title });
    runner.reset();
    try {
      const r = await fetch(`/api/v1/${path}/prepare`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ user: account, marketId, action: kind }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j?.error?.message ?? "The transactions could not be prepared.");
      if (!j.ok) throw new Error(`Simulation did not pass: ${j.simulation.find((x: { ok: boolean }) => !x.ok)?.error ?? "unknown reason"}. Nothing was sent.`);
      const ok = await runner.run(j.txs as RunTx[]);
      if (ok) setRefresh((x) => x + 1);
    } catch (e) {
      setAction({ title, error: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };
  const lendButton = (marketId: string, kind: "withdraw" | "close" | "claim", label: string, title: string, path: "lending" | "delta" | "priors" = "lending") =>
    owner && !viewingOther ? (
      <button
        onClick={() => prepared(path, marketId, kind, title)}
        disabled={!!busy || runner.running}
        className="btn btn-secondary btn-sm mt-2"
      >
        {busy === `${marketId}:${kind}` ? (runner.running ? "Confirm in your wallet" : "Preparing…") : label}
      </button>
    ) : null;

  useEffect(() => setInput(queried ?? ""), [queried]);

  useEffect(() => {
    if (!addr) return;
    let live = true;
    setLoading(true);
    setErr(null);
    fetch(`/api/v1/positions/${addr}`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok)
          throw new Error(j?.error?.message ?? "Positions could not be read.");
        if (live) setRep(j);
      })
      .catch((e) => live && setErr((e as Error).message))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [addr, refresh]);

  // a different address starts clean, so old rows never sit under a new address
  useEffect(() => {
    setRep(null);
    setLpCount(null);
  }, [addr]);

  const tok = (a: string) =>
    tokens.find((t) => t.address.toLowerCase() === a.toLowerCase());
  const groups = new Map<string, Pos[]>();
  for (const p of rep?.positions ?? [])
    groups.set(p.protocolId, [...(groups.get(p.protocolId) ?? []), p]);
  const ordered = [...groups.entries()].sort(
    (a, b) =>
      ((ORDER.indexOf(a[0]) + 99) % 99) - ((ORDER.indexOf(b[0]) + 99) % 99),
  );
  const walletCount = groups.get("wallet")?.length ?? 0;
  const otherCount = (rep?.positions.length ?? 0) - walletCount;
  const valid = isAddress(input.trim());

  return (
    <div>
      <form
        className="mb-6 rounded-xl border border-line bg-card p-3 sm:p-4"
        onSubmit={(e) => {
          e.preventDefault();
          setTouched(true);
          if (valid) router.push(`/portfolio?address=${input.trim()}`);
        }}
      >
        <div className="flex flex-col gap-2 sm:flex-row">
          <label className="sr-only" htmlFor="pf-address">
            Address
          </label>
          <input
            id="pf-address"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onBlur={() => input && setTouched(true)}
            placeholder="Paste any address, 0x…"
            spellCheck={false}
            autoComplete="off"
            aria-invalid={touched && !!input && !valid}
            aria-describedby="pf-hint"
            className={`num h-11 min-w-0 flex-1 rounded-lg border bg-bg px-3 text-[14px] outline-none transition-colors focus:border-accent ${touched && input && !valid ? "border-down" : "border-line"}`}
          />
          <button className="btn btn-dark shrink-0">Look up</button>
          {!account && (
            <div className="flex items-center gap-2 sm:border-l sm:border-line sm:pl-2">
              <span className="text-[13px] text-text-3 sm:hidden">or</span>
              <ConnectButton />
            </div>
          )}
        </div>
        <p
          id="pf-hint"
          className={`mt-2 text-[12.5px] ${touched && input && !valid ? "text-down" : "text-text-3"}`}
        >
          {touched && input && !valid
            ? "That is not an address. It starts with 0x and has 40 more characters."
            : "View only. Checking an address never needs a signature."}
        </p>
        {viewingOther && (
          <p className="mt-2 flex flex-wrap items-center gap-2 border-t border-line pt-2 text-[13px] text-text-2">
            Viewing another address.
            <Link
              href="/portfolio"
              className="font-medium text-accent hover:text-accent-ink"
            >
              Back to my wallet
            </Link>
          </p>
        )}
      </form>

      {!addr ? (
        <div className="rounded-xl border border-dashed border-line-strong bg-card p-6 sm:p-8">
          <p className="font-medium">
            Connect a wallet, or paste any address, to see what it holds.
          </p>
          <p className="mt-1 text-[14px] text-text-2">
            Holdings appear under the protocol keeping them, as of the newest
            block.
          </p>
          <ul
            className={`mt-6 grid gap-3 ${WHAT.length === 3 ? "md:grid-cols-3" : "md:grid-cols-2"}`}
          >
            {WHAT.map((w, i) => (
              <li key={w.t} className="rounded-lg border border-line bg-bg p-4">
                <p className="num text-[12px] text-text-3">0{i + 1}</p>
                <p className="mt-1 font-medium">{w.t}</p>
                <p className="mt-1 text-[13.5px] text-text-2">{w.d}</p>
              </li>
            ))}
          </ul>
        </div>
      ) : loading && !rep ? (
        <div
          className="space-y-4"
          aria-busy="true"
          aria-label="Reading positions"
        >
          <div className="skeleton h-[74px] rounded-xl" />
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="skeleton h-48 rounded-xl" />
            <div className="skeleton h-48 rounded-xl opacity-70" />
          </div>
        </div>
      ) : err && !rep ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-card p-5 text-[14px]">
          <p className="text-down">{err}</p>
          <button
            onClick={() => setRefresh((r) => r + 1)}
            className="btn btn-secondary btn-sm"
          >
            Try again
          </button>
        </div>
      ) : rep ? (
        <div className="fade-in" key={rep.user}>
          <div className={`mb-4 grid gap-px overflow-hidden rounded-xl border border-line bg-line ${IS_TESTNET ? "grid-cols-2 lg:grid-cols-[minmax(0,1.4fr)_repeat(2,minmax(0,1fr))]" : "grid-cols-3 lg:grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))]"}`}>
            <div className={`${IS_TESTNET ? "col-span-2" : "col-span-3"} bg-card px-4 py-3 lg:col-span-1`}>
              <p className="text-[12px] text-text-3">
                {viewingOther || !account ? "Address" : "Your wallet"}
              </p>
              <div className="mt-1 flex items-center gap-2">
                <a
                  href={explorerAddress(rep.user)}
                  target="_blank"
                  rel="noreferrer"
                  className="num inline-flex items-center gap-1 text-[15px] hover:text-accent"
                >
                  {short(rep.user, 6)} <ExternalIcon />
                </a>
                <CopyButton value={rep.user} />
              </div>
            </div>
            {[
              ["Wallet tokens", walletCount],
              [
                IS_TESTNET ? "Vault positions" : "Vault and lending",
                otherCount,
              ],
              ...(IS_TESTNET
                ? []
                : [
                    ["Liquidity positions", lpCount] as [string, number | null],
                  ]),
            ].map(([k, v]) => (
              <div key={k as string} className="bg-card px-4 py-3">
                <p className="text-[12px] text-text-3">{k}</p>
                <p className="num mt-0.5 text-[22px]">
                  {v === null ? (
                    <span className="skeleton inline-block h-6 w-8 align-middle" />
                  ) : (
                    v
                  )}
                </p>
              </div>
            ))}
          </div>

          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <p className="eyebrow">
              Read at block {Number(rep.block).toLocaleString("en-US")}
            </p>
            <button
              onClick={() => setRefresh((r) => r + 1)}
              disabled={loading}
              className="btn btn-secondary btn-sm"
            >
              {loading ? "Reading…" : "Read again"}
            </button>
          </div>

          {err && (
            <p className="mb-4 rounded-lg border border-line bg-card px-4 py-3 text-[13.5px] text-down">
              {err} The list below is from block{" "}
              {Number(rep.block).toLocaleString("en-US")}.
            </p>
          )}
          {rep.failedReads > 0 && (
            <p
              className="mb-4 rounded-lg border border-line bg-card px-4 py-3 text-[13.5px] text-warn"
              role="status"
            >
              {rep.failedReads} of the reads failed, so this list may be
              incomplete. Read again to retry.
            </p>
          )}

          {action && (
            <div className="mb-4 rounded-xl border border-line bg-card px-4 py-3" role="status">
              <p className="text-[13.5px] font-medium">{action.title}</p>
              {action.error && <p className="mt-1 text-[13px] text-down">{action.error}</p>}
              <TxList txs={runner.txs} />
            </div>
          )}

          {rep.positions.length === 0 && rep.failedReads === 0 ? (
            !IS_TESTNET && lpCount !== 0 ? null : (
              <div className="rounded-xl border border-dashed border-line-strong bg-card p-8 text-center text-[14px] text-text-2">
                <p>
                  {IS_TESTNET
                    ? "Nothing found for this address in the protocols Netrona reads."
                    : "No wallet balance, vault, Morpho or Uniswap position for this address."}
                </p>
                <Link href="/composer" className="btn btn-primary btn-sm mt-4">
                  Open the composer <Arrow size={12} />
                </Link>
              </div>
            )
          ) : (
            <div className="stagger grid items-start gap-4 lg:grid-cols-2">
              {ordered.map(([pid, list]) => {
                const g = GROUP[pid] ?? { name: pid, icon: pid };
                return (
                  <section
                    key={pid}
                    className="overflow-hidden rounded-xl border border-line bg-card"
                  >
                    <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
                      <span className="flex min-w-0 items-center gap-2.5">
                        {g.icon === "Wallet" ? (
                          <span className="grid h-[26px] w-[26px] place-items-center rounded-md bg-ink text-ink-text" aria-hidden>
                            <Wallet size={15} strokeWidth={STROKE} />
                          </span>
                        ) : (
                          <ProtocolIcon name={g.icon} size={26} />
                        )}
                        {g.href ? (
                          <Link
                            href={g.href}
                            className="truncate font-medium hover:text-accent"
                          >
                            {g.name}
                          </Link>
                        ) : (
                          <span className="truncate font-medium">{g.name}</span>
                        )}
                        <span className="num text-[12px] text-text-3">
                          {list.length}
                        </span>
                      </span>
                      {g.next && !viewingOther && (
                        <Link
                          href={g.next[0]}
                          className="inline-flex shrink-0 items-center gap-1 text-[13px] font-medium text-accent hover:text-accent-ink"
                        >
                          {g.next[1]} <Arrow size={11} />
                        </Link>
                      )}
                    </header>
                    <ul>
                      {list.map((p, i) => (
                        <li
                          key={i}
                          className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 text-[14px] transition-colors duration-150 last:border-0 hover:bg-bg"
                        >
                          {p.kind === "wallet" && (
                            <>
                              <span className="flex items-center gap-2.5">
                                <TokenIcon
                                  symbol={p.symbol}
                                  address={p.token}
                                  size={24}
                                />{" "}
                                {p.symbol}
                              </span>
                              <span className="num">
                                {amount(p.amount, p.decimals)}
                              </span>
                            </>
                          )}
                          {p.kind === "vault" && (
                            <>
                              <span className="flex min-w-0 items-center gap-2.5">
                                {tok(p.asset) && (
                                  <TokenIcon
                                    symbol={tok(p.asset)!.symbol}
                                    address={p.asset}
                                    size={24}
                                  />
                                )}
                                <span className="min-w-0">
                                  <span className="block truncate font-medium">
                                    {p.name}
                                  </span>
                                  <span className="num text-[12px] text-text-3">
                                    {amount(p.shares, p.shareDecimals)} shares
                                  </span>
                                </span>
                              </span>
                              <span className="num shrink-0 text-right">
                                {amount(p.assets, tok(p.asset)?.decimals ?? 18)}{" "}
                                {tok(p.asset)?.symbol}
                                <span className="block text-[12px] text-text-3">
                                  worth now
                                </span>
                              </span>
                            </>
                          )}
                          {p.kind === "lending-supply" && (
                            <>
                              <span className="min-w-0">
                                <span className="block truncate font-medium">
                                  {p.name}
                                </span>
                                <span className="block text-[12px] text-text-3">
                                  Supplied, earning interest
                                </span>
                                {lendButton(p.marketId, "withdraw", "Withdraw all", `Withdraw from ${p.name}`)}
                              </span>
                              <span className="num shrink-0">
                                {amount(
                                  p.assets,
                                  tok(p.loanToken)?.decimals ?? 18,
                                )}{" "}
                                {tok(p.loanToken)?.symbol}
                              </span>
                            </>
                          )}
                          {p.kind === "lending-borrow" && (
                            <>
                              <span className="min-w-0">
                                <span className="block truncate font-medium">
                                  {p.name}
                                </span>
                                <span className="block text-[12px] text-text-3">
                                  {BigInt(p.debt) > 0n ? "Borrowed against collateral" : "Collateral, no debt"}
                                </span>
                                {BigInt(p.debt) > 0n
                                  ? lendButton(p.marketId, "close", "Repay and withdraw", `Repay and withdraw in ${p.name}`)
                                  : lendButton(p.marketId, "close", "Withdraw collateral", `Withdraw collateral from ${p.name}`)}
                              </span>
                              <span className="num shrink-0 text-right">
                                {BigInt(p.debt) > 0n && (
                                <span className="block text-down">
                                  Debt{" "}
                                  {amount(
                                    p.debt,
                                    tok(p.loanToken)?.decimals ?? 18,
                                  )}{" "}
                                  {tok(p.loanToken)?.symbol}
                                </span>
                                )}
                                <span className={`block ${BigInt(p.debt) > 0n ? "text-[12px] text-text-3" : ""}`}>
                                  Collateral{" "}
                                  {amount(
                                    p.collateral,
                                    tok(p.collateralToken)?.decimals ?? 18,
                                  )}{" "}
                                  {tok(p.collateralToken)?.symbol}
                                </span>
                              </span>
                            </>
                          )}
                          {p.kind === "priors-lend" && (
                            <>
                              <span className="min-w-0">
                                <span className="block truncate font-medium">{p.name}</span>
                                <span className="num block text-[12px] text-text-3">
                                  {amount(p.shares, 6)} shares, lent in your name
                                  {BigInt(p.exitFee) > 0n && p.feeFreeAt > 0 && `; 0.5% exit fee until ${new Date(p.feeFreeAt * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`}
                                </span>
                                {BigInt(p.payout) > BigInt(p.poolLiquidity) && (
                                  <span className="block text-[12px] text-text-3">The pool&apos;s USDG is lent out right now; a full withdraw waits for repayments.</span>
                                )}
                                <span className="flex flex-wrap gap-2">
                                  {BigInt(p.payout) <= BigInt(p.poolLiquidity) &&
                                    lendButton(p.marketId, "withdraw", "Withdraw all", `Withdraw from the ${p.name}`, "priors")}
                                </span>
                              </span>
                              <span className="num shrink-0 text-right">
                                <span className="block">{amount(p.assets, 6)} USDG</span>
                                {BigInt(p.exitFee) > 0n && <span className="block text-[12px] text-text-3">{amount(p.payout, 6)} after the exit fee</span>}
                              </span>
                            </>
                          )}
                          {p.kind === "delta-stake" && (
                            <>
                              <span className="min-w-0">
                                <span className="block truncate font-medium">
                                  {p.name}
                                </span>
                                <span className="num block text-[12px] text-text-3">
                                  {BigInt(p.staked) > 0n && `${amount(p.staked, 18)} shares staked`}
                                  {BigInt(p.staked) > 0n && BigInt(p.wallet) > 0n && ", "}
                                  {BigInt(p.wallet) > 0n && `${amount(p.wallet, 18)} not staked, earning nothing`}
                                  {BigInt(p.staked) === 0n && BigInt(p.wallet) === 0n && "Reward left to claim"}
                                </span>
                                <span className="flex flex-wrap gap-2">
                                  {BigInt(p.staked) + BigInt(p.wallet) > 0n &&
                                    lendButton(p.marketId, "withdraw", "Withdraw all", `Withdraw from ${p.name}`, "delta")}
                                  {BigInt(p.reward) > 0n &&
                                    lendButton(p.marketId, "claim", "Claim reward", `Claim the reward of ${p.name}`, "delta")}
                                </span>
                              </span>
                              <span className="num shrink-0 text-right">
                                {BigInt(p.amount0) + BigInt(p.amount1) > 0n && (
                                  <>
                                    <span className="block">
                                      {amount(p.amount0, tok(p.token0)?.decimals ?? 18)} {tok(p.token0)?.symbol}
                                    </span>
                                    <span className="block">
                                      {amount(p.amount1, tok(p.token1)?.decimals ?? 18)} {tok(p.token1)?.symbol}
                                    </span>
                                  </>
                                )}
                                {BigInt(p.reward) > 0n && (
                                  <span className="block text-[12px] text-up">
                                    Reward {amount(p.reward, tok(p.rewardToken)?.decimals ?? 18)} {tok(p.rewardToken)?.symbol ?? "WETH"}
                                  </span>
                                )}
                              </span>
                            </>
                          )}
                        </li>
                      ))}
                    </ul>
                  </section>
                );
              })}
            </div>
          )}
          {!IS_TESTNET && (
            <LpPositions
              address={rep.user}
              tokens={tokens}
              refresh={refresh}
              onCount={setLpCount}
              onDone={() => setRefresh((r) => r + 1)}
            />
          )}
          <RunHistory address={rep.user} refresh={refresh} />
          <p className="mt-6 text-[12.5px] text-text-3">
            Reads {rep.coverage.join(", ")}
            {!IS_TESTNET && ", Uniswap V3 and V4 liquidity positions"}.
            {rep.notCovered.length > 0 &&
              ` Not read yet: ${rep.notCovered.join(", ")}.`}
          </p>
        </div>
      ) : null}
    </div>
  );
}
