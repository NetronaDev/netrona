"use client";

import { useEffect, useState } from "react";
import { isAddress, getAddress, type Address } from "viem";
import { explorerAddress, submitAdapterTx } from "@netrona/sdk";
import { useWallet } from "./wallet";
import { ConnectButton } from "./connect";
import { TxList, useTxRunner } from "./tx-runner";
import { short } from "@/lib/format";

type Adapter = { address: string; submitter: string; protocolId: string; metadata: string; tier: string; enabledOnRouter: boolean; block: number };
type Resp = { deployed: boolean; registry?: string; router?: string; adapters: Adapter[] };

const TIER: Record<string, { label: string; cls: string; text: string }> = {
  Maintained: { label: "Maintained", cls: "bg-accent-tint text-accent-ink", text: "Kept current by Netrona" },
  Tested: { label: "Tested", cls: "bg-raised text-text", text: "Passed Netrona's fork tests" },
  Community: { label: "Community", cls: "border border-line-strong text-text-3", text: "Submitted, not reviewed" },
};

const field = "mt-1 block h-9 w-full rounded-md border border-line bg-bg px-2.5 text-[14px] text-text";

export function AdapterRegistry() {
  const { account } = useWallet();
  const [data, setData] = useState<Resp | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [form, setForm] = useState({ address: "", protocolId: "", metadata: "" });
  const [formErr, setFormErr] = useState<string | null>(null);
  const runner = useTxRunner();

  useEffect(() => {
    let live = true;
    fetch("/api/v1/adapters/listed")
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j?.error?.message ?? "Adapters could not be read.");
        if (live) setData(j);
      })
      .catch((e) => live && setErr((e as Error).message));
    return () => {
      live = false;
    };
  }, [tick]);

  if (err) return <p className="text-[14px] text-down">{err}</p>;
  if (!data) return <div className="skeleton h-40" />;
  if (!data.deployed) return null;

  const submit = async () => {
    setFormErr(null);
    const a = form.address.trim();
    const id = form.protocolId.trim();
    if (!isAddress(a)) return setFormErr("Enter the adapter's contract address.");
    if (!/^[a-z0-9-]{1,40}$/.test(id)) return setFormErr("Protocol id: 1 to 40 characters of a to z, 0 to 9 and dashes.");
    if (data.adapters.some((x) => x.address.toLowerCase() === a.toLowerCase())) return setFormErr("This adapter is already listed.");
    const ok = await runner.run([{ label: `Submit adapter for ${id}`, ...submitAdapterTx({ registry: data.registry } as never, getAddress(a) as Address, id, form.metadata.trim().slice(0, 2000)) }]);
    if (ok) {
      setForm({ address: "", protocolId: "", metadata: "" });
      setTick((t) => t + 1);
    }
  };

  return (
    <div>
      <p className="max-w-2xl text-[14px] text-text-2">
        Anyone can list an adapter in the registry at{" "}
        <a className="num text-accent hover:text-accent-ink" href={explorerAddress(data.registry!)} target="_blank" rel="noreferrer">
          {short(data.registry!, 4)}
        </a>
        . A listing is a label, not permission: only adapters on the Netrona router&apos;s allow-list can execute, and an adapter reaches it after its fork tests pass.
      </p>
      <div className="mt-5 overflow-x-auto rounded-xl border border-line bg-card">
        <table className="w-full text-left text-[13.5px]">
          <thead className="border-b border-line bg-bg-deep text-[12px] text-text-3">
            <tr>
              <th className="px-4 py-2.5 font-normal">Adapter</th>
              <th className="px-4 py-2.5 font-normal">Protocol</th>
              <th className="px-4 py-2.5 font-normal">Tier</th>
              <th className="px-4 py-2.5 font-normal">Executes on the router</th>
              <th className="px-4 py-2.5 font-normal">Submitted by</th>
            </tr>
          </thead>
          <tbody>
            {data.adapters.map((a) => (
              <tr key={a.address} className="border-b border-line last:border-0">
                <td className="px-4 py-2.5">
                  <a className="num hover:text-accent" href={explorerAddress(a.address)} target="_blank" rel="noreferrer">
                    {short(a.address, 5)}
                  </a>
                </td>
                <td className="px-4 py-2.5 font-mono text-[12.5px]">{a.protocolId}</td>
                <td className="px-4 py-2.5">
                  <span title={TIER[a.tier]?.text} className={`inline-flex rounded px-1.5 py-0.5 text-[12px] font-medium ${TIER[a.tier]?.cls ?? ""}`}>
                    {TIER[a.tier]?.label ?? a.tier}
                  </span>
                </td>
                <td className="px-4 py-2.5 text-text-2">{a.enabledOnRouter ? "Yes" : "No"}</td>
                <td className="px-4 py-2.5">
                  <a className="num text-text-2 hover:text-accent" href={explorerAddress(a.submitter)} target="_blank" rel="noreferrer">
                    {short(a.submitter, 4)}
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-6 max-w-xl rounded-xl border border-line bg-card p-5">
        <p className="font-medium">Submit an adapter</p>
        <p className="mt-1 text-[13px] text-text-2">It implements INetronaAdapter and calls only its protocol&apos;s official contracts. See docs/ADAPTERS.md in the repository.</p>
        <label className="mt-4 block text-[12px] text-text-3">
          Adapter contract
          <input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="0x…" className={`${field} font-mono`} />
        </label>
        <label className="mt-3 block text-[12px] text-text-3">
          Protocol id
          <input value={form.protocolId} onChange={(e) => setForm({ ...form, protocolId: e.target.value.toLowerCase() })} placeholder="my-protocol" className={`${field} font-mono`} />
        </label>
        <label className="mt-3 block text-[12px] text-text-3">
          Source, docs or audit link
          <input value={form.metadata} onChange={(e) => setForm({ ...form, metadata: e.target.value })} placeholder="https://" className={field} />
        </label>
        {formErr && <p className="mt-2 text-[13px] text-down">{formErr}</p>}
        <div className="mt-4">
          {account ? (
            <button onClick={submit} disabled={runner.running} className="h-9 rounded-lg bg-ink px-4 text-[14px] font-medium text-ink-text hover:bg-ink-3 disabled:opacity-50">
              {runner.running ? "Submitting…" : "Submit"}
            </button>
          ) : (
            <ConnectButton />
          )}
        </div>
        <TxList txs={runner.txs} />
      </div>
    </div>
  );
}
