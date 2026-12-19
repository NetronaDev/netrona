import { describe, expect, it } from "vitest";
import { ADDR, minorVault, type Market } from "../src";

const vault = (name: string, totalAssets: string, asset = ADDR.USDG): Market =>
  ({ id: "0x1", protocolId: "morpho-vaults", kind: "erc4626-vault", address: "0x0000000000000000000000000000000000000001", tokens: [asset], name, params: {}, state: { totalAssets } }) as Market;

describe("minorVault", () => {
  it("hides trial names", () => {
    for (const n of ["Navi USDG - demo", "Test Beta USDG Vault", "ORBIT Develop SPCX Pilot", "TestVaultUSDG", "Robinhood Test 5", "Tempora Labs Cash Plus USDG (Test 2D)"]) {
      expect(minorVault(vault(n, "999999999999"))).toBe("Name marks a trial vault");
    }
  });
  it("hides tiny balances and keeps real ones", () => {
    expect(minorVault(vault("Raven USDG", "100000000"))).toBeNull(); // 100 USDG
    expect(minorVault(vault("Denar USDG", "10303315"))).toMatch(/less than 100 USDG/);
    expect(minorVault(vault("Galaxy USDG RH Stock Tokens", "503364459747"))).toBeNull();
    expect(minorVault(vault("Longbow ETH", "53353238552571070", ADDR.WETH))).toBeNull();
    expect(minorVault(vault("Sinjoh WETH", "1683652400011054", ADDR.WETH))).toMatch(/WETH/);
  });
  it("leaves other markets alone", () => {
    expect(minorVault({ ...vault("Test", "0"), kind: "morpho-market" } as Market)).toBeNull();
  });
});
