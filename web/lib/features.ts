import { flags } from "./config";

/**
 * The post-launch features. One list feeds the home tools section, the /soon page, the Tools menu and each
 * feature's own page, so turning a flag on moves the feature from "Coming soon" to live everywhere at once.
 */
export type FeatureId = "say" | "guard" | "strategies" | "timeMachine" | "rotator" | "baskets" | "ladder" | "allowances" | "earnings";

export type Feature = {
  id: FeatureId;
  name: string;
  href: string;
  /** NEXT_PUBLIC_FEATURE_* variable that switches it on */
  flag: string;
  live: boolean;
  /** one line that sells it */
  pitch: string;
  /** three facts for the Coming soon page */
  facts: [string, string][];
};

export const FEATURES: Feature[] = [
  {
    id: "say",
    name: "Say it, build it",
    href: "/say",
    flag: "NEXT_PUBLIC_FEATURE_SAY_IT",
    live: flags.sayIt,
    pitch: "Describe the move you want in a sentence. Netrona drafts the plan; you check it, dry-run it and sign it.",
    facts: [
      ["Listed pieces only", "Drafts are built from listed tokens and curated vaults alone. Ask for something else and you get a refusal that says why."],
      ["Same checks as hand-built", "A drafted plan faces exactly the checks and dry run a plan you assemble yourself would."],
      ["Words in, nothing else", "The sentence is all that gets read. Your address, balances and positions are never sent."],
    ],
  },
  {
    id: "guard",
    name: "Position Guard",
    href: "/guard",
    flag: "NEXT_PUBLIC_FEATURE_POSITION_GUARD",
    live: flags.positionGuard,
    pitch: "Shield a Morpho loan from liquidation. Once its LTV hits your trigger, collateral goes in or debt comes down until it is back at your target.",
    facts: [
      ["Limits you sign", "Trigger, target, a cap per run and an overall budget all come from you, and the contract stays inside them."],
      ["Sized by Morpho data", "How much to add or repay is worked out from Morpho's own state and oracle, never picked by a person."],
      ["Pauses on old prices", "Attach a price feed, and runs are held back whenever its last update is older than you allow."],
    ],
  },
  {
    id: "strategies",
    name: "Strategy Vaults",
    href: "/strategies",
    flag: "NEXT_PUBLIC_FEATURE_STRATEGY_VAULTS",
    live: flags.strategyVaults,
    pitch: "Put money behind someone's published plan in a single deposit. The author's share of gains is fixed at 20% or less and visible before you join.",
    facts: [
      ["Locked recipe", "Where the money goes, and in what split, is decided when the vault is created. It cannot be sent elsewhere later."],
      ["Paid from gains", "The author earns only on gains past the highest share price reached, never on deposits, and that rate can only be lowered."],
      ["Exit whenever", "Redeem shares and your slice of every holding lands in your wallet."],
    ],
  },
  {
    id: "timeMachine",
    name: "Time Machine",
    href: "/time-machine",
    flag: "NEXT_PUBLIC_FEATURE_TIME_MACHINE",
    live: flags.timeMachine,
    pitch: "Replay a plan over recent weeks on Robinhood Chain and compare it with just holding.",
    facts: [
      ["Daily points from chain", "Each day gets one price for every vault share and token, taken from events on the chain itself."],
      ["Costs taken first", "Pool fees, price impact and the Netrona fee come off before the first point is drawn."],
      ["Assumptions spelled out", "Beside each chart sits the full list of what that replay assumes."],
    ],
  },
  {
    id: "rotator",
    name: "Yield Rotator",
    href: "/rotator",
    flag: "NEXT_PUBLIC_FEATURE_YIELD_ROTATOR",
    live: flags.yieldRotator,
    pitch: "Let a vault position hop to whichever curated vault pays more, but only when the difference clears the bar you set.",
    facts: [
      ["Within the curated list", "Hops stay among curated vaults holding the same asset. Moving out of a vault that left the list is always possible."],
      ["Rates checked on chain", "Share prices recorded a day or more apart are compared, so no single block can stage a fake rate."],
      ["Your rules for timing", "A hop waits for gas under your limit and for your cooldown to pass, and stops after your end date."],
    ],
  },
  {
    id: "baskets",
    name: "Baskets",
    href: "/baskets",
    flag: "NEXT_PUBLIC_FEATURE_BASKETS",
    live: flags.baskets,
    pitch: "Buy up to four stock tokens with USDG from one reviewed plan, split the way you choose.",
    facts: [
      ["Your picks, your split", "You choose the tokens and the percent for each. Netrona suggests neither."],
      ["Quoted before you sign", "Each token gets a live quote and a minimum received, read from Robinhood Chain."],
      ["Exact approval", "USDG is approved for the basket total and nothing more."],
    ],
  },
  {
    id: "ladder",
    name: "Ladder orders",
    href: "/ladder",
    flag: "NEXT_PUBLIC_FEATURE_LADDER",
    live: flags.ladder && flags.automation,
    pitch: "Sell a holding in steps: up to four price orders, each at a higher target, placed in one go.",
    facts: [
      ["Targets you set", "You choose how much sells at each step and how far above today's price."],
      ["A floor on every order", "Each order carries a minimum in USDG that the contract enforces."],
      ["Cancel any rung", "Every step is its own order, so you can drop one and keep the rest."],
    ],
  },
  {
    id: "allowances",
    name: "Allowances",
    href: "/allowances",
    flag: "NEXT_PUBLIC_FEATURE_ALLOWANCES",
    live: flags.allowances,
    pitch: "See which contracts may spend your tokens, and take that right back.",
    facts: [
      ["Read from chain", "Every amount is read from the token now, and your approval history turns up spenders on what you hold."],
      ["Named where possible", "Netrona and protocol contracts are labelled; anything else shows its address."],
      ["Revoke in one click", "A revoke sets that approval to zero, signed by you."],
    ],
  },
  {
    id: "earnings",
    name: "Earnings",
    href: "/earnings",
    flag: "NEXT_PUBLIC_FEATURE_EARNINGS",
    live: flags.earnings,
    pitch: "See what your vault and lending positions have earned since you put money in.",
    facts: [
      ["Your own history", "Deposits and withdrawals are read from the chain's events, not estimated from a rate."],
      ["No guessed figures", "If the history does not explain a position, it is marked not computed."],
      ["One total per asset", "Amounts in different tokens are never added together."],
    ],
  },
];

export const feature = (id: FeatureId) => FEATURES.find((f) => f.id === id)!;
export const anyLive = FEATURES.some((f) => f.live);
export const allLive = FEATURES.every((f) => f.live);

/** "A", "A and B", "A, B and C". */
const listed = (names: string[]) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const liveNames = FEATURES.filter((f) => f.live).map((f) => f.name);
const soonNames = FEATURES.filter((f) => !f.live).map((f) => f.name);

/** Headings for the tools section and /soon, true to whatever the flags say. */
export const toolsCopy = {
  eyebrow: anyLive ? "Tools" : "Coming soon",
  title: anyLive ? "More ways to use a plan." : "On the workbench.",
  metaTitle: anyLive ? "Tools" : "Coming soon",
  summary: [liveNames.length ? `${listed(liveNames)} ${liveNames.length > 1 ? "are" : "is"} live.` : "", soonNames.length ? `${listed(soonNames)} ${soonNames.length > 1 ? "are" : "is"} coming soon.` : ""].filter(Boolean).join(" "),
};

export type ToolLink = { href: string; label: string; soon: boolean };

/** The Tools menu: what can be used now first, then what is still to come. */
export const TOOL_LINKS: ToolLink[] = [
  ...FEATURES.filter((f) => f.live).map((f) => ({ href: f.href, label: f.name, soon: false })),
  // the marketplace has no page to show while its flag is off
  ...(flags.marketplace ? [{ href: "/marketplace", label: "Marketplace", soon: false }] : []),
  ...FEATURES.filter((f) => !f.live).map((f) => ({ href: f.href, label: f.name, soon: true })),
];
