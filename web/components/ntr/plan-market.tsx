"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { parseUnits, type Address } from "viem";
import { buyWorkflowTxs, encodeShare, explorerAddress, setPriceTx, tipTxs, withdrawWorkflowTx, workflowPayAbi, type WorkflowSpec } from "@netrona/sdk";
import { ConnectButton } from "@/components/connect";
import { loadSaved } from "@/components/composer/model";
import { TxList, useTxRunner, type RunTx } from "@/components/tx-runner";
import { browserClient, useWallet } from "@/components/wallet";
import { ntr, short } from "@/lib/format";
import { useAccessKey } from "./access-key";

export type PayInfo = { price: string; sales: number; tips: string };
export type PaidPlan = { id: number; author: string; block: number; tx: string; hash: string; title: string; actions: string[][]; protocols: string[] };
export type NtrMarket = { token: Address; workflowPay: Address | null; paid: boolean };

const field = "block h-9 w-full min-w-0 rounded-md border border-line bg-bg px-2.5 text-[14px] text-text outline-none transition-colors focus:border-accent";
const isAmount = (v: string) => /^\d{1,12}(\.\d{1,18})?$/.test(v) && Number(v) > 0;
const pay = (m: NtrMarket) => ({ ntr: m.token, workflowPay: m.workflowPay ?? undefined });

/** What the author has been tipped, as a row of a card's facts; nothing until the first tip. */
export function TipsRow({ tips }: { tips?: string }) {
  if (!tips || BigInt(tips) === 0n) return null;
  return (
    <>
      <dt className="text-text-3">Tipped</dt>
      <dd className="num text-text-2">{ntr(tips)}</dd>
    </>
  );
}

/** Send NTR straight to a plan's author. Closed until asked for, so a card stays about the plan. */
export function Tip({ market, id, author, done, shared }: { market: NtrMarket; id: number; author: string; done: () => void; shared?: ReturnType<typeof useTxRunner> }) {
  const { account } = useWallet();
  const own = useTxRunner();
  // a card that also sells runs both through one runner: two approvals at once would overwrite each other
  const runner = shared ?? own;
  const [open, setOpen] = useState(false);
  const [amt, setAmt] = useState("10000");
  if (!market.workflowPay || account?.toLowerCase() === author.toLowerCase()) return null;
  return (
    <div className={open ? "basis-full" : ""}>
      {!open ? (
        <button type="button" onClick={() => setOpen(true)} className="rounded-lg border border-line-strong px-3 py-1.5 text-[13px] text-text-2 hover:text-text">
          Tip the author
        </button>
      ) : !account ? (
        <ConnectButton />
      ) : (
        <form
          className="flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await runner.run(tipTxs(pay(market), id, parseUnits(amt, 18)))) done();
          }}
        >
          <input aria-label="NTR to tip" autoFocus value={amt} inputMode="decimal" onChange={(e) => setAmt(e.target.value.replace(/[^0-9.]/g, ""))} className={`${field} num max-w-[9rem]`} />
          <button type="submit" disabled={!isAmount(amt) || runner.running} className="btn btn-primary btn-sm">
            {runner.running ? "Check your wallet…" : "Send tip"}
          </button>
        </form>
      )}
      {!shared && <TxList txs={runner.txs} />}
    </div>
  );
}

/** A plan sold for NTR: what it does and touches is shown, its amounts, splits and vaults open after the purchase. */
export function PaidCard({ plan, info, market, registry, action, done }: { plan: PaidPlan; info?: PayInfo; market: NtrMarket; registry: string; action: Record<string, string>; done: () => void }) {
  const router = useRouter();
  const { account } = useWallet();
  const runner = useTxRunner();
  const key = useAccessKey();
  const mine = account?.toLowerCase() === plan.author.toLowerCase();
  const price = BigInt(info?.price ?? "0");
  const [has, setHas] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [newPrice, setNewPrice] = useState("");

  const readBought = async () => {
    if (!account || mine) return setHas(false);
    setHas(await browserClient().readContract({ address: market.workflowPay!, abi: workflowPayAbi, functionName: "hasBought", args: [BigInt(plan.id), account] }).catch(() => false));
  };
  useEffect(() => {
    void readBought();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account, plan.id]);

  const open = async () => {
    setMsg(null);
    setOpening(true);
    try {
      const k = key.key ?? (await key.make());
      if (!k) return;
      const r = await fetch(`/api/v1/marketplace/sealed/${plan.id}`, { headers: { "x-netrona-key": k } });
      const j = (await r.json()) as { workflow?: WorkflowSpec; error?: { message: string } };
      if (!r.ok || !j.workflow) throw new Error(j.error?.message ?? "The plan could not be opened. Try again.");
      router.push(`/composer?w=${encodeShare(j.workflow)}`);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setOpening(false);
    }
  };
  const send = async (txs: RunTx[]) => {
    if (await runner.run(txs)) {
      await readBought();
      done();
    }
  };

  return (
    <div className="flex h-full flex-col rounded-2xl border border-line bg-card p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-mono text-[11.5px] text-text-3">#{plan.id}</p>
          <h3 className="mt-1 text-[17px] font-medium">{plan.title}</h3>
        </div>
        <span className="num whitespace-nowrap text-[14px] text-accent-ink">{price > 0n ? ntr(price) : ""}</span>
      </div>
      <ol className="mt-3 flex flex-wrap gap-1.5 text-[12.5px]">
        {plan.actions.flatMap((b, i) =>
          b.map((a, k) => (
            <li key={`${i}-${k}`} className="rounded border border-line px-1.5 py-0.5 text-text-2">
              {action[a] ?? a}
            </li>
          )),
        )}
      </ol>
      <dl className="mt-4 grid grid-cols-2 gap-y-1 text-[12.5px]">
        <dt className="text-text-3">Protocols</dt>
        <dd className="text-text-2">{plan.protocols.join(", ") || "none"}</dd>
        <dt className="text-text-3">Published by</dt>
        <dd>
          <a className="num text-text-2 hover:text-accent" href={explorerAddress(plan.author)} target="_blank" rel="noreferrer">
            {short(plan.author, 4)}
          </a>
        </dd>
        <dt className="text-text-3">Hash on chain</dt>
        <dd className="num text-text-2" title={plan.hash}>
          {short(plan.hash, 4)}
        </dd>
        {!!info?.sales && (
          <>
            <dt className="text-text-3">Bought</dt>
            <dd className="num text-text-2">{info.sales.toLocaleString("en-US")}</dd>
          </>
        )}
        <TipsRow tips={info?.tips} />
      </dl>
      <div className="mt-auto flex flex-wrap items-center gap-2 pt-5">
        {mine || has ? (
          <button type="button" onClick={() => void open()} disabled={opening} className="rounded-lg bg-ink px-3 py-1.5 text-[13px] font-medium text-ink-text hover:opacity-90 disabled:opacity-50">
            {opening ? "Opening…" : "Open in composer"}
          </button>
        ) : !account ? (
          <ConnectButton />
        ) : price === 0n ? null : (
          <button type="button" disabled={runner.running} onClick={() => void send(buyWorkflowTxs(pay(market), plan.id, price))} className="rounded-lg bg-accent px-3 py-1.5 text-[13px] font-medium text-on-accent hover:bg-accent-ink disabled:opacity-50">
            {runner.running ? "Check your wallet…" : `Buy for ${ntr(price)}`}
          </button>
        )}
        {mine ? (
          <>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void send([setPriceTx(pay(market), plan.id, parseUnits(newPrice, 18))]);
              }}
            >
              <input aria-label="Price in NTR" placeholder={price > 0n ? "New price, NTR" : "Price, NTR"} value={newPrice} inputMode="decimal" onChange={(e) => setNewPrice(e.target.value.replace(/[^0-9.]/g, ""))} className={`${field} num max-w-[9rem]`} />
              <button type="submit" disabled={!isAmount(newPrice) || runner.running} className="btn btn-primary btn-sm">
                {price > 0n ? "Change" : "Put on sale"}
              </button>
            </form>
            <button type="button" disabled={runner.running} onClick={() => void send([{ label: `Withdraw listing #${plan.id}`, ...withdrawWorkflowTx({ registry } as never, plan.id) }])} className="rounded-lg border border-line-strong px-3 py-1.5 text-[13px] text-text-2 hover:text-text disabled:opacity-50">
              Withdraw
            </button>
          </>
        ) : (
          <Tip market={market} id={plan.id} author={plan.author} done={done} shared={runner} />
        )}
        {(msg || key.error) && <p className="basis-full text-[13px] text-down">{msg ?? key.error}</p>}
        <div className="basis-full empty:hidden">
          <TxList txs={runner.txs} />
        </div>
      </div>
    </div>
  );
}

/** Put a saved plan on sale: the server keeps its text, the chain gets its hash, the author then sets the price. */
export function SellPlan({ done }: { done: () => void }) {
  const { account } = useWallet();
  const runner = useTxRunner();
  const [saved, setSaved] = useState<ReturnType<typeof loadSaved>>([]);
  const [pick, setPick] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    const list = loadSaved();
    setSaved(list);
    setPick(list[0]?.key ?? "");
  }, []);
  const wf = saved.find((s) => s.key === pick)?.wf;

  const publish = async () => {
    setMsg(null);
    try {
      const r = await fetch("/api/v1/marketplace/sealed", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ workflow: wf, author: account }) });
      const j = (await r.json()) as { ok?: boolean; txs?: RunTx[]; issues?: Array<{ level: string; message: string }>; error?: { message: string } };
      if (!j.ok || !j.txs) return setMsg({ ok: false, text: j.issues?.find((i) => i.level === "error")?.message ?? j.error?.message ?? "This plan could not be prepared." });
      if (await runner.run(j.txs)) {
        setMsg({ ok: true, text: "Published. Its card appears above in a moment. Set the price there and it is on sale." });
        done();
      }
    } catch {
      setMsg({ ok: false, text: "The request did not reach Netrona. Try again." });
    }
  };

  return (
    <section className="mt-12 grid gap-x-12 gap-y-5 border-t border-line-strong pt-8 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.4fr)]">
      <div>
        <h2 className="display text-[28px]">Sell a plan for NTR</h2>
        <p className="mt-3 max-w-md text-[14.5px] text-text-2">The marketplace shows what your plan does and which protocols it touches. The keccak256 hash of the full plan goes on chain, and buyers open the text that matches it. You receive the whole price.</p>
      </div>
      <div className="min-w-0">
        {!account ? (
          <ConnectButton />
        ) : saved.length === 0 ? (
          <p className="text-[14px] text-text-2">Save a plan in the composer and it appears here, ready to publish.</p>
        ) : (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <label className="min-w-0 flex-1 text-[13px] text-text-2">
              Saved plan
              <select value={pick} onChange={(e) => setPick(e.target.value)} className={`${field} mt-1`}>
                {saved.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.wf.name}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" disabled={!wf || runner.running} onClick={() => void publish()} className="btn btn-dark btn-sm">
              {runner.running ? "Check your wallet…" : "Publish the sealed plan"}
            </button>
          </div>
        )}
        {msg && <p className={`mt-3 text-[13.5px] ${msg.ok ? "text-up" : "text-down"}`}>{msg.text}</p>}
        <TxList txs={runner.txs} />
      </div>
    </section>
  );
}
