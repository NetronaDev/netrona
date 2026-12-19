import { coreToken, CURATED_VAULTS, type WorkflowSpec } from "@netrona/sdk";

const vaultName = (a: string) => CURATED_VAULTS.vaults.find((v) => v.address.toLowerCase() === a.toLowerCase())?.name ?? `${a.slice(0, 6)}…${a.slice(-4)}`;
const sym = (a: string) => coreToken(a)?.symbol ?? (/^0x0{40}$/i.test(a) ? "ETH" : vaultName(a));

/** A workflow spec written out as branches and steps, for previews and the Say it result. */
export function WorkflowSteps({ wf }: { wf: WorkflowSpec }) {
  return (
    <div className="text-[14px]">
      <p className="text-text-2">
        Start with <span className="num text-text">{wf.input.amount}</span> <span className="text-text">{sym(wf.input.token)}</span>
      </p>
      <ol className="mt-3 space-y-2">
        {wf.branches.map((b, i) => (
          <li key={i} className="rounded-md border border-line bg-bg p-3">
            <p className="num text-[12px] text-text-3">Branch {i + 1} · {b.shareBps / 100}%</p>
            <ul className="mt-1.5 space-y-1">
              {b.steps.map((s) => (
                <li key={s.id} className="flex gap-2">
                  <span className="w-16 shrink-0 capitalize text-text-2">{s.action}</span>
                  <span className="text-text">
                    {s.action === "swap" && "tokenOut" in s ? `to ${sym(s.tokenOut)}` : "vault" in s ? vaultName(s.vault) : ""}
                  </span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </div>
  );
}
