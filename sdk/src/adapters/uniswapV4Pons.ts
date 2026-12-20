import type { Address, Hex } from "viem";
import { ADDR } from "../chain";
import { ponsHookAbi, ponsV2HookAbi } from "../abis";
import type { AdapterSpec } from "./types";
import type { Edge, Market } from "../types";
import { graphToken } from "./uniswapShared";
import { ponsHookOf, quoteSwap, uniswapV4Adapter, v4Blocker, zeroForOneOf } from "./uniswapV4";

const bpsLabel = (bps: number) => `${(bps / 100).toFixed(2).replace(/0+$/, "").replace(/\.$/, "")}%`;

type Gen = "gen3" | "v2";

/** The fees a Pons hook takes on every swap of this pool (hook fee plus the creator's tax), read from the hook. */
async function ponsFee(client: Parameters<AdapterSpec["quote"]>[0], gen: Gen, m: Market) {
  if (gen === "gen3") {
    const r = await client.readContract({ address: ADDR.PONS_HOOK, abi: ponsHookAbi, functionName: "launches", args: [m.id as Hex] });
    return { registered: r[0], quoteToken: r[3] as Address, bps: Number(r[9]) + Number(r[6]) };
  }
  const r = await client.readContract({ address: ADDR.PONS_V2_HOOK, abi: ponsV2HookAbi, functionName: "launches", args: [m.id as Hex] });
  return { registered: r[0], quoteToken: r[3] as Address, bps: Number(r[10]) + Number(r[7]) };
}

/**
 * Uniswap V4 pools on a Pons hook Netrona checked (NTR, Orbio's agent tokens and other Pons launches). Swaps only,
 * through the official PoolManager: atomic mode uses UniswapV4HookAdapter, one instance fixed to each hook; stepwise
 * mode the Universal Router. The hook charges its fee and the creator's tax through the PoolManager's own accounting
 * (gen3 in the quote token, v2 out of what the swap pays out); quotes come from the official V4Quoter, so they already
 * include it, and the plan shows it as a fee.
 */
function ponsSpec(gen: Gen): AdapterSpec {
  const id = gen === "gen3" ? "uniswap-v4-pons" : "uniswap-v4-pons-v2";
  const hook = gen === "gen3" ? ADDR.PONS_HOOK : ADDR.PONS_V2_HOOK;
  return {
    ...uniswapV4Adapter,
    id,
    version: "1.0.0",
    name: gen === "gen3" ? "Uniswap V4 (Pons pools)" : "Uniswap V4 (Pons v2 pools)",
    contracts: { ...uniswapV4Adapter.contracts, ponsHook: hook },
    actions: ["swap"],
    stepwiseOnly: [],
    nativeActions: ["swap"],
    supportsMarket: (m) => ponsHookOf(m) === gen,
    edges(m) {
      const [a, b] = (m.tokens as Address[]).map(graphToken) as [Address, Address];
      const blocker = v4Blocker(m);
      const status = blocker ? ("theoretical" as const) : ("executable" as const);
      const swap = (tin: Address, tout: Address): Edge => ({
        id: `${id}:${m.id}:${tin}`,
        adapterId: id,
        protocolId: "uniswap-v4",
        action: "swap",
        marketId: m.id,
        tokenIn: tin,
        tokenOut: tout,
        label: "Swap on a Uniswap V4 Pons pool",
        status,
        reason: blocker,
      });
      return [swap(a, b), swap(b, a)];
    },
    async quote(client, edge, m, amountIn) {
      if (edge.action !== "swap") throw new Error("Pons pools are used for swaps only");
      const [fee, q] = await Promise.all([ponsFee(client, gen, m), quoteSwap(client, m, zeroForOneOf(m, edge.tokenIn), amountIn)]);
      if (!fee.registered) throw new Error("Pool is not registered with the Pons hook");
      const inIsQuote = (graphToken(fee.quoteToken) as string).toLowerCase() === edge.tokenIn.toLowerCase();
      // gen3: a buy pays the fee out of its input, a sell out of what the pool pays. v2: always out of the payout.
      const fromInput = gen === "gen3" && inIsQuote;
      const amount = fromInput ? (amountIn * BigInt(fee.bps)) / 10_000n : (q.amountOut * BigInt(fee.bps)) / BigInt(10_000 - fee.bps);
      return {
        amountOut: q.amountOut,
        gasEstimate: q.gasEstimate,
        protocolFee: { amount, token: fromInput ? edge.tokenIn : edge.tokenOut, label: `Pons fee ${bpsLabel(fee.bps)} (hook fee and creator tax)` },
      };
    },
    constraints: {
      ...uniswapV4Adapter.constraints,
      notes: [
        `Official PoolManager, V4Quoter and Universal Router only. The hook is Pons ${gen} (${hook}), source verified on Sourcify, fixed in the on-chain adapter.`,
        "The hook takes its fee and the creator's tax on every swap through the PoolManager; quotes include it.",
        "A swap the pool cannot fill in full reverts instead of paying less.",
      ],
    },
    describe: (_e, m) => `Swap through Uniswap V4 Pons pool ${m.id.slice(0, 10)}…`,
  };
}

export const uniswapV4PonsAdapter = ponsSpec("gen3");
export const uniswapV4PonsV2Adapter = ponsSpec("v2");
