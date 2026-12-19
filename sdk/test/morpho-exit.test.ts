import { describe, expect, it } from "vitest";
import { decodeFunctionData, type Address } from "viem";
import registryJson from "../data/registry.4663.json";
import { ADDR, erc20Abi, marketLabel, morphoAbi, morphoClosePositionTxs, morphoWithdrawSupplyTxs, tokenAmount, type Registry } from "../src";

const reg = registryJson as unknown as Registry;
const user = "0x1111111111111111111111111111111111111111" as Address;
const mp = {
  loanToken: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
  collateralToken: "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73",
  oracle: "0x2222222222222222222222222222222222222222",
  irm: "0x3333333333333333333333333333333333333333",
  lltv: "860000000000000000",
};

describe("Morpho Blue exits", () => {
  it("withdraws the whole supply by shares, to the owner", () => {
    const [tx] = morphoWithdrawSupplyTxs(mp, { supplyShares: 123n, assets: 4_977_249n }, user);
    expect(tx!.to).toBe(ADDR.MORPHO_BLUE);
    const d = decodeFunctionData({ abi: morphoAbi, data: tx!.data });
    expect(d.functionName).toBe("withdraw");
    expect(d.args!.slice(1)).toEqual([0n, 123n, user, user]);
    expect(tx!.label).toContain("4.977249 USDG");
  });

  it("repays by shares with an exact approval, resets it, then takes the collateral back", () => {
    const txs = morphoClosePositionTxs(mp, { borrowShares: 10n, debt: 2_000_000n, collateral: 3_000_000_000_000_000n }, user);
    expect(txs.map((t) => decodeFunctionData({ abi: t.to === ADDR.MORPHO_BLUE ? morphoAbi : erc20Abi, data: t.data }).functionName)).toEqual(["approve", "repay", "approve", "withdrawCollateral"]);
    const approve = decodeFunctionData({ abi: erc20Abi, data: txs[0]!.data });
    expect(approve.args).toEqual([ADDR.MORPHO_BLUE, 2_000_000n + 2_000n + 1n]);
    expect(decodeFunctionData({ abi: erc20Abi, data: txs[2]!.data }).args).toEqual([ADDR.MORPHO_BLUE, 0n]);
    const wc = decodeFunctionData({ abi: morphoAbi, data: txs[3]!.data });
    expect(wc.args!.slice(1)).toEqual([3_000_000_000_000_000n, user, user]);
  });

  it("only withdraws collateral when there is no debt", () => {
    const txs = morphoClosePositionTxs(mp, { borrowShares: 0n, debt: 0n, collateral: 5n }, user);
    expect(txs).toHaveLength(1);
    expect(decodeFunctionData({ abi: morphoAbi, data: txs[0]!.data }).functionName).toBe("withdrawCollateral");
  });
});

describe("labels", () => {
  it("tells apart markets that share a name", () => {
    const named = reg.markets.filter((m) => m.name);
    const labels = named.map((m) => marketLabel(reg, m));
    const dupNames = named.length - new Set(named.map((m) => m.name)).size;
    if (dupNames > 0) expect(new Set(labels).size).toBeGreaterThan(new Set(named.map((m) => m.name)).size);
  });
  it("formats token amounts for labels", () => {
    expect(tokenAmount("0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", 5_298n)).toBe("0.005298 USDG");
    expect(tokenAmount("0x0000000000000000000000000000000000000000", 10n ** 18n)).toBe("1 ETH");
  });
});
