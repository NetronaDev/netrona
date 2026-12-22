import "server-only";
import type { Address, Hex } from "viem";
import { featuredListings, openSealed, protocolsOf, readListings, readNtrBalances, readPay, validateWorkflow, workflowPayAbi, workflowTitle, type Registry, type WorkflowSpec } from "@netrona/sdk";
import { flags } from "@/lib/config";
import { deployment, getRegistry, shared } from "./data";
import { keysOn, ntrContracts, ntrToken } from "./ntr";
import { rpc } from "./rpc";
import { loadSealed, sealedStoreOn } from "./sealed-store";

/** Paid workflows need the payment contract, a store for their texts and keys that say who is asking. */
export const paidOn = () => flags.ntr && !!ntrContracts().workflowPay && sealedStoreOn() && keysOn();

export async function publishedWorkflows() {
  const reg = await getRegistry();
  const dep = deployment();
  if (!dep?.registry) return null;
  const r = await shared("marketplace", 15_000, () => readListings(rpc(), dep, reg));
  return { dep, reg, ...r };
}

/**
 * A sealed workflow this server can hand out: the text matches the hash on chain, was stored for the same author who
 * published it (so a copy of someone's hash opens nothing) and still passes the checks every workflow passes.
 */
export async function openWorkflow(s: { author: Address; hash: Hex }, reg: Registry): Promise<{ text: string; spec: WorkflowSpec } | null> {
  const stored = await loadSealed(s.hash);
  if (!stored || stored.author.toLowerCase() !== s.author.toLowerCase()) return null;
  const v = validateWorkflow(openSealed(stored.text, s.hash), reg, { automation: true });
  return v.ok && v.spec ? { text: stored.text, spec: v.spec } : null;
}

/** Everything the marketplace page shows. The NTR parts are empty while the feature is off. */
export async function marketplace() {
  const m = await publishedWorkflows();
  if (!m) return null;
  const base = { registry: m.dep.registry, listings: m.listings, hidden: m.hidden };
  const ntr = ntrToken();
  if (!ntr) return { ...base, ntr: null, featured: [], paid: [], pay: {} };
  const c = ntrContracts();
  const paid = !paidOn()
    ? []
    : (
        await Promise.all(
          m.sealed
            .filter((s) => !s.withdrawn)
            .map(async (s) => {
              const o = await openWorkflow(s, m.reg);
              // the title, steps and protocols come from the plan itself; amounts, splits and vaults stay sealed
              return o && { id: s.id, author: s.author, block: s.block, tx: s.tx, hash: s.hash, title: workflowTitle(o.spec), actions: o.spec.branches.map((b) => b.steps.map((x) => x.action)), protocols: protocolsOf(o.spec, m.reg) };
            }),
        )
      ).filter((x) => x !== null);
  const all = [...m.listings, ...paid].map((l) => ({ id: l.id, author: l.author }));
  const [balances, pay] = await Promise.all([
    shared("marketplace-ntr", 30_000, () => readNtrBalances(rpc(), ntr, all.map((l) => l.author))),
    // keyed by id: the cached answer may be from before the newest listing
    c.workflowPay ? shared("marketplace-pay", 15_000, async () => Object.fromEntries((await readPay(rpc(), c, all.map((l) => l.id))).map((p, i) => [all[i]!.id, p]))) : {},
  ]);
  return {
    ...base,
    ntr: { token: ntr, workflowPay: c.workflowPay ?? null, paid: paidOn() },
    featured: featuredListings(all, balances),
    paid,
    pay,
  };
}

/** Has this wallet bought the workflow? Read from NetronaWorkflowPay. */
export const bought = (id: number, wallet: Address): Promise<boolean> =>
  rpc().readContract({ address: ntrContracts().workflowPay!, abi: workflowPayAbi, functionName: "hasBought", args: [BigInt(id), wallet] });
