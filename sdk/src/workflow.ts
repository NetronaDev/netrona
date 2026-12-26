import { getAddress, isAddress, parseUnits, sha256, stringToHex, zeroAddress, type Address } from "viem";
import { z } from "zod";
import { ADDR, CHAIN_ID } from "./chain";
import { coreToken, isNative, safeTag, shortAddr } from "./tokens";
import type { Registry } from "./types";
import { tokenLabel } from "./graph";
import { isWorkflowVault } from "./curated";
import { isBlendBasket } from "./adapters/blend";

/**
 * Portable workflow specification `netrona.workflow/1` (brief §8). Plain JSON, versioned, safe to share:
 * it holds intent (tokens, markets, settings), never amounts already signed or any key.
 */
export const SPEC_VERSION = "netrona.workflow/1" as const;
/** Spec id written before the rename. Accepted on input and read as SPEC_VERSION, so old share links and saved files still open. */
export const LEGACY_SPEC_VERSIONS = ["nexora.workflow/1"] as const;

const addr = z.string().refine((s) => isAddress(s), "Not an address").transform((s) => getAddress(s));
const id = z.string().min(1).max(40);

export const ExecStep = z.discriminatedUnion("action", [
  // "tessel" was removed 2026-11-29: older saved workflows that name it fall back to the best quote
  z.object({
    id,
    action: z.literal("swap"),
    tokenOut: addr,
    via: z.preprocess((v) => (v === "tessel" ? "best" : v), z.enum(["best", "uniswap-v3", "uniswap-v4"]).default("best")),
  }),
  z.object({ id, action: z.literal("deposit"), vault: addr }),
  z.object({ id, action: z.literal("withdraw"), vault: addr }),
  z.object({ id, action: z.literal("supply"), market: z.string().regex(/^0x[0-9a-fA-F]{64}$/, "Morpho market id") }),
  /** collateral in, loan token out; ltvPct is the target share of the market's liquidation LTV */
  z.object({ id, action: z.literal("borrow"), market: z.string().regex(/^0x[0-9a-fA-F]{64}$/, "Morpho market id"), ltvPct: z.number().int().min(1).max(90).default(50) }),
  z.object({ id, action: z.literal("repay"), market: z.string().regex(/^0x[0-9a-fA-F]{64}$/, "Morpho market id") }),
  /** single-token entry into a Uniswap V3 pool (address) or V4 pool (pool id): balancing swap, then the position */
  z.object({
    id,
    action: z.literal("addLiquidity"),
    market: z.string().regex(/^0x([0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/, "Uniswap V3 pool address or V4 pool id"),
    range: z.union([z.literal("full"), z.number().min(1).max(95)]).default(10),
  }),
]);

/** Blocks that need the automation layer. Saved and shared, executed only when automation is switched on. */
export const AutoStep = z.discriminatedUnion("action", [
  z.object({ id, action: z.literal("monitor"), target: z.string().max(80), note: z.string().max(140).optional() }),
  z.object({ id, action: z.literal("notify"), channel: z.enum(["in-app", "webhook"]).default("in-app"), message: z.string().max(140) }),
  z.object({
    id,
    action: z.literal("condition"),
    metric: z.enum(["price", "balance", "vault-assets", "time"]),
    op: z.enum([">", "<", ">=", "<="]),
    value: z.string().max(40),
  }),
]);

export const Step = z.union([ExecStep, AutoStep]);
export type WorkflowStep = z.infer<typeof Step>;
export type ExecWorkflowStep = z.infer<typeof ExecStep>;

export const Branch = z.object({
  /** share of the input in basis points; all branches add up to 10,000 */
  shareBps: z.number().int().min(1).max(10_000),
  steps: z.array(Step).min(1, "Add at least one step to this branch.").max(8, "A branch holds at most 8 steps."),
});

export const Workflow = z.object({
  spec: z.preprocess((v) => ((LEGACY_SPEC_VERSIONS as readonly unknown[]).includes(v) ? SPEC_VERSION : v), z.literal(SPEC_VERSION)),
  name: z.string().min(1).max(80),
  description: z.string().max(500).optional(),
  chainId: z.literal(CHAIN_ID),
  input: z.object({ token: addr.or(z.literal(zeroAddress)), amount: z.string().regex(/^\d+(\.\d+)?$/, "Use digits and one dot, e.g. 100.5") }),
  branches: z.array(Branch).min(1).max(4),
  settings: z
    .object({
      slippageBps: z.number().int().min(1).max(1_000).default(50),
      deadlineMinutes: z.number().int().min(1).max(120).default(20),
      mode: z.enum(["auto", "atomic", "stepwise"]).default("auto"),
    })
    .default({}),
  meta: z.object({ createdAt: z.string().optional(), author: z.string().max(42).optional(), version: z.number().int().default(1) }).default({}),
});
export type WorkflowSpec = z.infer<typeof Workflow>;

export type Issue = { level: "error" | "warning"; path: string; message: string };

export const isAutomationStep = (s: WorkflowStep) => s.action === "monitor" || s.action === "notify" || s.action === "condition";

/**
 * Structural and asset-compatibility validation against the registry. Balance, allowance and simulation checks
 * happen in the planner, because they need the user's address and the current block.
 */
export const OFF_LIST_BASKET = "This basket is not on Netrona's list, so it cannot be used in a workflow.";

/** Error a workflow gets for a vault off Netrona's curated list. */
export const OFF_LIST_VAULT = "This vault is not on Netrona's curated list, so it cannot be used in a workflow.";

export function validateWorkflow(input: unknown, reg: Registry, opts: { automation?: boolean; curated?: (address: string) => boolean } = {}): { ok: boolean; spec?: WorkflowSpec; issues: Issue[] } {
  const parsed = Workflow.safeParse(input);
  if (!parsed.success) {
    return { ok: false, issues: parsed.error.issues.map((i) => ({ level: "error", path: i.path.join("."), message: i.message })) };
  }
  const wf = parsed.data;
  const issues: Issue[] = [];
  // only curated and partner vaults can be used; a vault anyone can make from a factory is refused
  const curated = opts.curated ?? isWorkflowVault;
  const OFF_LIST = OFF_LIST_VAULT;
  const total = wf.branches.reduce((s, b) => s + b.shareBps, 0);
  if (total !== 10_000) issues.push({ level: "error", path: "branches", message: `Branch shares add up to ${total / 100}%, not 100%.` });

  const inTok = wf.input.token;
  if (!isNative(inTok) && !coreToken(inTok) && !reg.markets.some((m) => m.shareToken?.toLowerCase() === inTok.toLowerCase())) {
    issues.push({ level: "error", path: "input.token", message: "Input token is not on the Netrona list." });
  }
  try {
    if (parseUnits(wf.input.amount, 18) === 0n) issues.push({ level: "error", path: "input.amount", message: "Enter an amount above zero." });
  } catch {
    issues.push({ level: "error", path: "input.amount", message: "Amount is not a number." });
  }

  wf.branches.forEach((b, bi) => {
    let cur: Address | "position" = isNative(inTok) ? (zeroAddress as Address) : inTok;
    b.steps.forEach((s, si) => {
      const path = `branches.${bi}.steps.${si}`;
      if (isAutomationStep(s)) {
        if (!opts.automation) issues.push({ level: "warning", path, message: `${s.action} runs once automation is live. It is skipped when you execute now.` });
        return;
      }
      if (cur === "position") {
        issues.push({ level: "error", path, message: "Nothing to pass on: the previous step ends in a lending position." });
        return;
      }
      const curErc: Address = isNative(cur) ? ADDR.WETH : cur;
      const here = tokenLabel(reg, cur);
      switch (s.action) {
        case "swap": {
          if (s.tokenOut.toLowerCase() === curErc.toLowerCase() || s.tokenOut.toLowerCase() === cur.toLowerCase()) {
            issues.push({ level: "error", path, message: `Swap goes from ${here} to ${here}.` });
          }
          if (!coreToken(s.tokenOut) && !isNative(s.tokenOut)) issues.push({ level: "error", path, message: "Swap target is not on the Netrona list." });
          cur = s.tokenOut;
          break;
        }
        case "deposit": {
          const texel = reg.markets.find((m) => m.kind === "texel-credits" && m.address?.toLowerCase() === s.vault.toLowerCase());
          if (texel) {
            // a payment for Texel credits: they are booked by Texel, not a token, so the branch ends here
            if (texel.tokens[0]!.toLowerCase() !== curErc.toLowerCase()) {
              issues.push({ level: "error", path, message: `Texel credits are paid in USDG, but the step receives ${here}. Add a swap first.` });
            }
            cur = "position";
            break;
          }
          const priors = reg.markets.find((m) => m.kind === "priors-pool" && m.address?.toLowerCase() === s.vault.toLowerCase());
          if (priors) {
            // a Priors deposit lends USDG; the shares cannot be transferred, so the branch ends here
            if (priors.tokens[0]!.toLowerCase() !== curErc.toLowerCase()) {
              issues.push({ level: "error", path, message: `The Priors credit pool takes USDG, but the step receives ${here}. Add a swap first.` });
            }
            cur = "position";
            break;
          }
          const basket = reg.markets.find((m) => m.kind === "blend-basket" && m.address?.toLowerCase() === s.vault.toLowerCase());
          if (basket) {
            if (!isBlendBasket(basket.address)) issues.push({ level: "error", path, message: OFF_LIST_BASKET });
            else if (basket.tokens[0]!.toLowerCase() !== curErc.toLowerCase()) {
              issues.push({ level: "error", path, message: `A Blend basket is bought with USDG, but the step receives ${here}. Add a swap first.` });
            }
            cur = s.vault;
            break;
          }
          const delta = reg.markets.find((m) => m.kind === "delta-vault" && m.address?.toLowerCase() === s.vault.toLowerCase());
          if (delta) {
            // a Delta deposit takes either of the vault's two tokens and ends staked in its farm
            if (!delta.tokens.some((t) => t.toLowerCase() === curErc.toLowerCase())) {
              issues.push({ level: "error", path, message: `This Delta vault takes ${delta.tokens.map((t) => tokenLabel(reg, t)).join(" or ")}, but the step receives ${here}. Add a swap first.` });
            }
            cur = "position";
            break;
          }
          const v = reg.markets.find((m) => m.kind === "erc4626-vault" && m.address?.toLowerCase() === s.vault.toLowerCase());
          if (!v) issues.push({ level: "error", path, message: "Vault is not in the registry." });
          else if (!curated(v.address!)) issues.push({ level: "error", path, message: OFF_LIST });
          else if (v.tokens[0]!.toLowerCase() !== curErc.toLowerCase()) {
            issues.push({ level: "error", path, message: `This vault takes ${tokenLabel(reg, v.tokens[0]!)}, but the step receives ${here}. Add a swap first.` });
          }
          cur = s.vault;
          break;
        }
        case "withdraw": {
          const basket = reg.markets.find((m) => m.kind === "blend-basket" && m.address?.toLowerCase() === s.vault.toLowerCase());
          if (basket) {
            if (!isBlendBasket(basket.address)) issues.push({ level: "error", path, message: OFF_LIST_BASKET });
            else if (s.vault.toLowerCase() !== cur.toLowerCase()) issues.push({ level: "error", path, message: `Selling needs shares of this basket, but the step receives ${here}.` });
            cur = basket.tokens[0]!;
            break;
          }
          const delta = reg.markets.find((m) => m.kind === "delta-vault" && m.address?.toLowerCase() === s.vault.toLowerCase());
          if (delta) {
            if (s.vault.toLowerCase() !== cur.toLowerCase()) issues.push({ level: "error", path, message: `Withdraw needs shares of this vault, but the step receives ${here}.` });
            cur = delta.tokens[0]!;
            break;
          }
          const v = reg.markets.find((m) => m.kind === "erc4626-vault" && m.address?.toLowerCase() === s.vault.toLowerCase());
          if (!v) issues.push({ level: "error", path, message: "Vault is not in the registry." });
          else if (!curated(v.address!)) issues.push({ level: "error", path, message: OFF_LIST });
          else if (s.vault.toLowerCase() !== cur.toLowerCase()) issues.push({ level: "error", path, message: `Withdraw needs shares of this vault, but the step receives ${here}.` });
          cur = v ? v.tokens[0]! : cur;
          break;
        }
        case "supply": {
          const m = reg.markets.find((x) => x.kind === "morpho-market" && x.id.toLowerCase() === s.market.toLowerCase());
          if (!m) issues.push({ level: "error", path, message: "Morpho market is not in the registry." });
          else if ((m.params.loanToken as string).toLowerCase() !== curErc.toLowerCase()) {
            issues.push({ level: "error", path, message: `This market lends ${tokenLabel(reg, m.params.loanToken as string)}, but the step receives ${here}.` });
          }
          cur = "position";
          break;
        }
        case "borrow": {
          const m = reg.markets.find((x) => x.kind === "morpho-market" && x.id.toLowerCase() === s.market.toLowerCase());
          if (!m) issues.push({ level: "error", path, message: "Morpho market is not in the registry." });
          else if ((m.params.collateralToken as string).toLowerCase() !== curErc.toLowerCase()) {
            issues.push({ level: "error", path, message: `This market takes ${tokenLabel(reg, m.params.collateralToken as string)} as collateral, but the step receives ${here}.` });
          }
          if (s.ltvPct > 80) issues.push({ level: "warning", path, message: `At ${s.ltvPct}% of the liquidation LTV a small price move can make the position liquidatable.` });
          cur = m ? (m.params.loanToken as Address) : cur;
          break;
        }
        case "addLiquidity": {
          const m = reg.markets.find((x) => (x.kind === "uniswap-v3-pool" || x.kind === "uniswap-v4-pool") && x.id.toLowerCase() === s.market.toLowerCase());
          if (!m) issues.push({ level: "error", path, message: "Pool is not in the registry." });
          else {
            const toks = m.tokens.map((t) => (t.toLowerCase() === zeroAddress ? ADDR.WETH : t).toLowerCase());
            if (!toks.includes(curErc.toLowerCase())) {
              issues.push({ level: "error", path, message: `This pool holds ${m.tokens.map((t) => tokenLabel(reg, t)).join(" and ")}, but the step receives ${here}. Add a swap first.` });
            }
            if (s.range !== "full" && s.range < 2) issues.push({ level: "warning", path, message: `A ±${s.range}% range stops earning fees as soon as the price leaves it.` });
          }
          cur = "position";
          break;
        }
        case "repay": {
          const m = reg.markets.find((x) => x.kind === "morpho-market" && x.id.toLowerCase() === s.market.toLowerCase());
          if (!m) issues.push({ level: "error", path, message: "Morpho market is not in the registry." });
          else if ((m.params.loanToken as string).toLowerCase() !== curErc.toLowerCase()) {
            issues.push({ level: "error", path, message: `This market's debt is in ${tokenLabel(reg, m.params.loanToken as string)}, but the step receives ${here}.` });
          }
          cur = "position";
          break;
        }
      }
    });
    const exec = b.steps.filter((s) => !isAutomationStep(s));
    if (exec.length === 0) issues.push({ level: "error", path: `branches.${bi}`, message: "Branch has no step that moves assets." });
  });

  return { ok: !issues.some((i) => i.level === "error"), spec: wf, issues };
}

export function emptyWorkflow(): WorkflowSpec {
  return {
    spec: SPEC_VERSION,
    name: "Untitled workflow",
    chainId: CHAIN_ID,
    input: { token: zeroAddress, amount: "0.01" },
    branches: [{ shareBps: 10_000, steps: [] as unknown as WorkflowSpec["branches"][number]["steps"] }],
    settings: { slippageBps: 50, deadlineMinutes: 20, mode: "auto" },
    meta: { version: 1 },
  };
}

/** URL-safe share code (base64url of the JSON). */
/** Share code for a workflow. It carries the steps only: name, description and author are left out, since the opener writes the title. */
export function encodeShare(wf: WorkflowSpec): string {
  const { author: _author, ...meta } = wf.meta ?? { version: 1 };
  const json = JSON.stringify({ ...wf, name: workflowTitle(wf), description: undefined, meta });
  const b64 = typeof btoa === "function" ? btoa(unescape(encodeURIComponent(json))) : Buffer.from(json, "utf8").toString("base64");
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Longest share code the server keeps for a short link (8 KB of base64url). */
export const MAX_SHARE_CODE = 8192;

/** Short link id: 10 characters of base64url. */
export const SHARE_ID_RE = /^[A-Za-z0-9_-]{10}$/;
export const isShareId = (id: string) => SHARE_ID_RE.test(id);

/**
 * Short id for a share code: the first 60 bits of its SHA-256 in base64url. The same workflow always gets the same id,
 * so saving a link twice stores it once. The server stores only codes it wrote itself with `encodeShare`.
 */
export function shareIdFor(code: string): string {
  const hex = sha256(stringToHex(code)).slice(2, 17);
  const n = BigInt(`0x${hex}`);
  const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let out = "";
  for (let i = 9; i >= 0; i--) out += abc[Number((n >> BigInt(i * 6)) & 63n)];
  return out;
}

export function decodeShare(code: string): unknown {
  const b64 = code.replace(/-/g, "+").replace(/_/g, "/");
  const json = typeof atob === "function" ? decodeURIComponent(escape(atob(b64))) : Buffer.from(b64, "base64").toString("utf8");
  return JSON.parse(json);
}

/** Token name for a site-written title: ETH, a listed core token's symbol or a short address, never a name read from a contract. */
const titleToken = (a: string) => (a.toLowerCase() === zeroAddress ? "ETH" : coreToken(a)?.symbol ?? shortAddr(a));

/**
 * Title written by the site from the decoded steps, in the composer's own format ("ETH to USDG", "USDG to Steakhouse USDG").
 * Shared links carry a name and description chosen by whoever made the link; those are never shown.
 * Vault and pool names are the registry's safe tags (letters, digits, `._$+-`, 16 characters), never raw contract text.
 */
export function workflowTitle(wf: Pick<WorkflowSpec, "input" | "branches">, reg?: Registry): string {
  const inSym = titleToken(wf.input.token);
  if (wf.branches.length > 1) return `Split ${inSym} across ${wf.branches.length} branches`;
  const steps = (wf.branches[0]?.steps ?? []).filter((s) => !isAutomationStep(s));
  const last = steps[steps.length - 1];
  if (!last) return `${inSym} workflow`;
  const market = (id: string) => reg?.markets.find((m) => m.id.toLowerCase() === id.toLowerCase() || m.address?.toLowerCase() === id.toLowerCase());
  const end = (() => {
    switch (last.action) {
      case "swap":
        return titleToken(last.tokenOut);
      case "deposit": {
        const v = market(last.vault);
        return v ? safeTag(v.name, last.vault) : "a vault";
      }
      case "withdraw": {
        const v = market(last.vault);
        return v ? titleToken(v.tokens[0]!) : "the vault asset";
      }
      case "supply":
        return "lending on Morpho";
      case "borrow": {
        const m = market(last.market);
        return `${m ? titleToken(m.params.loanToken as string) : "a loan"} borrowed on Morpho`;
      }
      case "repay":
        return "a Morpho debt repaid";
      case "addLiquidity":
        return "a Uniswap position";
      default:
        return "a workflow";
    }
  })();
  return `${inSym} to ${end}`.slice(0, 80);
}

/** A workflow opened from a share link: the link's name, description and author are dropped and the site writes the title. */
export function fromShareLink(wf: WorkflowSpec, reg?: Registry): WorkflowSpec {
  const { author: _author, ...meta } = wf.meta ?? { version: 1 };
  return { ...wf, name: workflowTitle(wf, reg), description: undefined, meta: meta as WorkflowSpec["meta"] };
}
