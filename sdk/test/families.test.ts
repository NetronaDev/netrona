import { describe, expect, it } from "vitest";
import { encodeAbiParameters, type Address, type Hex } from "viem";
import { FAMILY_TOPICS, isProxy, judgeV2, judgeV3, judgeVault, maskImmutables, sightingsFromLogs, type V2Facts, type V3Facts, type VaultFacts } from "../src/discovery/families";

const F = "0x00000000000000000000000000000000000000f1" as Address;
const F2 = "0x00000000000000000000000000000000000000f2" as Address;
const P = "0x00000000000000000000000000000000000000a1" as Address;
const T0 = "0x00000000000000000000000000000000000000b1" as Address;
const T1 = "0x00000000000000000000000000000000000000b2" as Address;
const failed = (v: { checks: Array<{ id: string; pass: boolean }> }) => v.checks.filter((c) => !c.pass).map((c) => c.id);

const v2: V2Facts = { factory: F, pair: P, factoryHasCode: true, pairsLength: 10n, token0: T0, token1: T1, reservesOk: true, pairFactory: F, getPair: P, proxy: false };

describe("Uniswap V2 family", () => {
  it("labels a pair that passes every check as compatible", () => {
    const v = judgeV2(v2);
    expect(v.confidence).toBe("compatible");
    expect(failed(v)).toEqual([]);
  });

  it("never says exact, since Netrona integrates no V2 to compare code with", () => {
    expect(judgeV2(v2).confidence).not.toBe("exact");
  });

  it("refuses a pair whose factory() reverts (seen on chain: beacon-proxy pairs that claim the Uniswap V2 name)", () => {
    const v = judgeV2({ ...v2, pairFactory: undefined, proxy: true });
    expect(v.confidence).toBe("none");
    expect(failed(v)).toEqual(["pair-factory", "not-proxy"]);
  });

  it("refuses a pair that names a factory which does not return it", () => {
    const v = judgeV2({ ...v2, getPair: "0x0000000000000000000000000000000000000000" });
    expect(v.confidence).toBe("none");
    expect(failed(v)).toEqual(["get-pair"]);
  });

  it("refuses a pair that points at a different factory", () => {
    expect(judgeV2({ ...v2, pairFactory: F2 }).confidence).toBe("none");
  });

  it("refuses a pair with the same token twice or without reserves", () => {
    expect(judgeV2({ ...v2, token1: T0 }).confidence).toBe("none");
    expect(judgeV2({ ...v2, reservesOk: false }).confidence).toBe("none");
  });

  it("refuses a factory with no pairs or no code", () => {
    expect(judgeV2({ ...v2, pairsLength: 0n }).confidence).toBe("none");
    expect(judgeV2({ ...v2, factoryHasCode: false }).confidence).toBe("none");
  });
});

const ref = { factoryCodeHash: "0x01" as Hex, poolCodeHash: "0x02" as Hex };
const v3: V3Facts = {
  factory: F,
  pool: P,
  factoryHasCode: true,
  tickSpacing500: 10,
  tickSpacing3000: 60,
  token0: T0,
  token1: T1,
  fee: 3000,
  tickSpacing: 60,
  slot0Ok: true,
  liquidityOk: true,
  poolFactory: F,
  getPool: P,
  proxy: false,
  factoryCodeHash: "0x09",
  poolCodeHash: "0x08",
  reference: ref,
};

describe("Uniswap V3 family", () => {
  it("says exact only when factory and pool code both match the integrated Uniswap V3", () => {
    expect(judgeV3({ ...v3, factoryCodeHash: ref.factoryCodeHash, poolCodeHash: ref.poolCodeHash }).confidence).toBe("exact");
    expect(judgeV3({ ...v3, factoryCodeHash: ref.factoryCodeHash }).confidence).toBe("compatible");
    expect(judgeV3({ ...v3, poolCodeHash: ref.poolCodeHash }).confidence).toBe("compatible");
  });

  it("is compatible when behaviour matches but code differs", () => {
    expect(judgeV3(v3).confidence).toBe("compatible");
  });

  it("same code is not enough when a behaviour check fails", () => {
    const v = judgeV3({ ...v3, factoryCodeHash: ref.factoryCodeHash, poolCodeHash: ref.poolCodeHash, getPool: F2 });
    expect(v.confidence).toBe("none");
    expect(failed(v)).toEqual(["get-pool"]);
  });

  it("refuses a pool that cannot report its price or liquidity", () => {
    expect(failed(judgeV3({ ...v3, slot0Ok: false }))).toEqual(["pool-shape"]);
    expect(failed(judgeV3({ ...v3, liquidityOk: false }))).toEqual(["pool-shape"]);
  });

  it("refuses a factory without fee tiers, or a proxy pool", () => {
    expect(failed(judgeV3({ ...v3, tickSpacing500: 0, tickSpacing3000: undefined }))).toEqual(["fee-tiers"]);
    expect(failed(judgeV3({ ...v3, proxy: true }))).toEqual(["not-proxy"]);
  });
});

describe("ERC-4626 family", () => {
  const ok: VaultFacts = { assetDecimals: 6, totalAssetsOk: true, convertToSharesOk: true, convertToAssetsOk: true, previewDepositOk: true, previewRedeemOk: true, maxDepositOk: true, proxy: false };
  it("labels a vault that answers every ERC-4626 read", () => {
    expect(judgeVault(ok).confidence).toBe("compatible");
  });
  it("refuses a contract that only has asset() and totalAssets()", () => {
    const v = judgeVault({ ...ok, convertToSharesOk: false, previewDepositOk: false, maxDepositOk: false });
    expect(v.confidence).toBe("none");
    expect(failed(v)).toEqual(["convert", "preview", "max-deposit"]);
  });
  it("refuses an asset without decimals", () => {
    expect(judgeVault({ ...ok, assetDecimals: undefined }).confidence).toBe("none");
  });
});

describe("proxy and code helpers", () => {
  it("spots EIP-1967 slots and minimal clones", () => {
    expect(isProxy({ code: "0x6080", beaconSlot: `0x${"0".repeat(24)}${"cd".repeat(20)}` })).toBe(true);
    expect(isProxy({ code: "0x6080", implSlot: `0x${"0".repeat(64)}` })).toBe(false);
    expect(isProxy({ code: "0x363d3d373d3d3d363d73aaaa" })).toBe(true);
  });

  it("masks immutables so two clones with different tokens hash the same", () => {
    const word = (a: string) => a.slice(2).padStart(64, "0");
    const a = `0x60${word(T0)}61${word(T1)}62` as Hex;
    const b = `0x60${word(T1)}61${word(T0)}62` as Hex;
    expect(maskImmutables(a, [BigInt(T0), BigInt(T1)])).toBe(maskImmutables(b, [BigInt(T0), BigInt(T1)]));
    expect(maskImmutables(a, [])).not.toBe(maskImmutables(b, []));
  });
});

describe("factory sightings from logs", () => {
  const log = (address: string, topics: string[], data: Hex, block: number) => ({ address, topics, data, blockNumber: `0x${block.toString(16)}` }) as never;
  const t = (a: string) => `0x${a.slice(2).padStart(64, "0")}`;
  it("groups pool-creation events by factory and keeps the newest pool as the sample", () => {
    const pair1 = "0x00000000000000000000000000000000000000c1";
    const pair2 = "0x00000000000000000000000000000000000000c2";
    const pool = "0x00000000000000000000000000000000000000d1";
    const s = sightingsFromLogs([
      log(F, [FAMILY_TOPICS.v2PairCreated, t(T0), t(T1)], encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [pair1, 1n]), 5),
      log(F, [FAMILY_TOPICS.v2PairCreated, t(T0), t(T1)], encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [pair2, 2n]), 9),
      log(F2, [FAMILY_TOPICS.v3PoolCreated, t(T0), t(T1), t("0xbb8")], encodeAbiParameters([{ type: "int24" }, { type: "address" }], [60, pool]), 7),
    ]);
    expect(s).toHaveLength(2);
    const v2s = s.find((x) => x.family === "uniswap-v2")!;
    expect(v2s.count).toBe(2);
    expect(v2s.samplePool.toLowerCase()).toBe(pair2);
    expect([v2s.firstBlock, v2s.lastBlock]).toEqual([5, 9]);
    expect(s.find((x) => x.family === "uniswap-v3")!.samplePool.toLowerCase()).toBe(pool);
  });

  it("ignores an event with the right topic but the wrong shape", () => {
    expect(sightingsFromLogs([log(F, [FAMILY_TOPICS.v2PairCreated, t(T0)], "0x", 3)])).toEqual([]);
    expect(sightingsFromLogs([log(F, [FAMILY_TOPICS.v3PoolCreated, t(T0), t(T1), t("0x1")], "0x1234", 3)])).toEqual([]);
  });
});
