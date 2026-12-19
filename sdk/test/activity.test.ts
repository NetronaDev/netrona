import { describe, expect, it } from "vitest";
import { encodeAbiParameters, encodeEventTopics, type Address, type Hex, type Log } from "viem";
import { activityAbi, decodeMorpho, decodeV3Swap, decodeV4Swap, morphoEventsAbi, v4SwapAbi } from "../src/activity";
import type { Market } from "../src/types";

const a = "0x00000000000000000000000000000000000000a1" as Address;
const b = "0x00000000000000000000000000000000000000b2" as Address;
const pool = (kind: Market["kind"], tokens: Address[], params: Market["params"] = {}): Market =>
  ({ id: "0x" + "11".repeat(32), protocolId: "p", kind, address: "0x00000000000000000000000000000000000000cc", tokens, name: "x", params, state: {} }) as Market;
const log = (topics: Hex[], data: Hex): Log => ({ address: "0x00000000000000000000000000000000000000cc", topics, data, blockNumber: 7n, transactionHash: ("0x" + "ab".repeat(32)) as Hex, logIndex: 3 }) as unknown as Log;

describe("activity decoders", () => {
  it("V3: the positive amount is what went into the pool", () => {
    const topics = encodeEventTopics({ abi: activityAbi, eventName: "Swap", args: { sender: a, recipient: b } }) as Hex[];
    const data = encodeAbiParameters([{ type: "int256" }, { type: "int256" }, { type: "uint160" }, { type: "uint128" }, { type: "int24" }], [-50n, 200n, 1n, 1n, 0]);
    const e = decodeV3Swap(pool("uniswap-v3-pool", [a, b]), log(topics, data))!;
    expect(e).toMatchObject({ kind: "swap", tokenIn: b, amountIn: "200", tokenOut: a, amountOut: "50", block: "7" });
  });

  it("V4: the negative amount is what the swapper paid in", () => {
    const topics = encodeEventTopics({ abi: v4SwapAbi, eventName: "Swap", args: { id: ("0x" + "11".repeat(32)) as Hex, sender: a } }) as Hex[];
    const data = encodeAbiParameters([{ type: "int128" }, { type: "int128" }, { type: "uint160" }, { type: "uint128" }, { type: "int24" }, { type: "uint24" }], [-50n, 200n, 1n, 1n, 0, 500]);
    const e = decodeV4Swap(pool("uniswap-v4-pool", [a, b]), log(topics, data))!;
    expect(e).toMatchObject({ kind: "swap", tokenIn: a, amountIn: "50", tokenOut: b, amountOut: "200" });
  });

  it("Morpho: a borrow takes the loan token out against the collateral", () => {
    const id = ("0x" + "11".repeat(32)) as Hex;
    const topics = encodeEventTopics({ abi: morphoEventsAbi, eventName: "Borrow", args: { id, onBehalf: a, receiver: a } }) as Hex[];
    const data = encodeAbiParameters([{ type: "address" }, { type: "uint256" }, { type: "uint256" }], [a, 900n, 1n]);
    const e = decodeMorpho(pool("morpho-market", [a, b], { collateralToken: b }), log(topics, data))!;
    expect(e).toMatchObject({ kind: "borrow", tokenIn: b, tokenOut: a, amountOut: "900" });
  });
});
