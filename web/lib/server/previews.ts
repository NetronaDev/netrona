import "server-only";
import { coreToken, backtest, draftToWorkflow, lltvBps, rankVaults, sayCatalog, type WorkflowSpec } from "@netrona/sdk";
import { zeroAddress } from "viem";
import { getRegistry } from "./data";
import { history } from "./features";

/**
 * Static previews for the Coming soon pages. Each one runs the real feature code on real data (the indexed registry
 * and the daily history); only the inputs (a sample plan, sample settings) are chosen here, and they are labelled so.
 */

export const SAMPLE_PLAN = "Split 1000 USDG evenly between the Steakhouse USDG vault and ETH.";

/** The workflow "Say it, build it" makes from SAMPLE_PLAN, built through the same draft check the live feature uses. */
export async function samplePlanWorkflow(): Promise<WorkflowSpec | null> {
  const reg = await getRegistry();
  const cat = sayCatalog(reg);
  const steak = cat.vaults.find((v) => /steakhouse/i.test(v.name)) ?? cat.vaults[0];
  if (!steak) return null;
  const r = draftToWorkflow(
    {
      feasible: true,
      note: "Half goes into the Steakhouse USDG vault, half is swapped to ETH.",
      name: "USDG vault and ETH split",
      input: "USDG",
      amount: "1000",
      branches: [
        { sharePercent: 50, steps: [{ action: "deposit", token: "", vault: steak.address }] },
        { sharePercent: 50, steps: [{ action: "swap", token: "ETH", vault: "" }] },
      ],
    },
    cat,
    reg,
  );
  return r.ok && r.workflow ? r.workflow : null;
}

export async function timeMachinePreview() {
  const wf = await samplePlanWorkflow();
  const h = history();
  if (!wf || h.days.length < 2) return null;
  const r = backtest(wf, h, await getRegistry());
  return r.ok ? r : null;
}

export function rotatorPreview(days = 7) {
  const h = history();
  if (h.days.length < 2) return null;
  return { builtAt: h.builtAt, ranked: rankVaults(h, h.vaults, days) };
}

export async function guardPreview() {
  const reg = await getRegistry();
  const markets = reg.markets
    .filter((m) => m.kind === "morpho-market" && String(m.params.oracle ?? zeroAddress) !== zeroAddress && BigInt(String(m.params.lltv ?? "0")) > 0n)
    .filter((m) => coreToken(String(m.params.loanToken)) && coreToken(String(m.params.collateralToken)))
    .map((m) => ({ id: m.id, name: m.name ?? "Morpho market", lltvBps: lltvBps(String(m.params.lltv)), borrowed: BigInt(m.state.totalBorrowAssets ?? "0"), loan: coreToken(String(m.params.loanToken))! }))
    .sort((a, b) => (b.borrowed > a.borrowed ? 1 : b.borrowed < a.borrowed ? -1 : 0));
  // rank by debt only among markets that lend the same token, so amounts compare like for like
  return { count: markets.length, top: markets.filter((m) => m.loan.symbol === "USDG").slice(0, 5) };
}
