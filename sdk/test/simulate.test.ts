import { describe, expect, it } from "vitest";
import type { Address } from "viem";
import { unexpectedMovements, type Movement } from "../src/simulate";
import { ADDR } from "../src/chain";

const user = "0x00000000000000000000000000000000000000aa" as Address;
const vault = "0x00000000000000000000000000000000000000bb" as Address;
const usdg = "0x00000000000000000000000000000000000000cc" as Address;
const stranger = "0x00000000000000000000000000000000000000dd" as Address;
const zero = "0x0000000000000000000000000000000000000000" as Address;

function plan(action: "withdraw" | "deposit") {
  return {
    approvals: [],
    branches: [{ legs: [{ edge: { action }, market: { address: vault, shareToken: vault } }] }],
  } as never;
}
const mv = (token: Address, to: Address): Movement => ({ token, from: user, to, amount: 5n });

describe("unexpected transfers in a simulation", () => {
  it("accepts the burn of the vault's own shares when the plan withdraws from it", () => {
    expect(unexpectedMovements(plan("withdraw"), [{ to: vault }], [mv(vault, zero)], user)).toEqual([]);
  });

  it("flags a burn of any other token, even in a withdraw plan", () => {
    expect(unexpectedMovements(plan("withdraw"), [{ to: vault }], [mv(usdg, zero)], user)).toHaveLength(1);
  });

  it("flags a share burn when the plan does not withdraw", () => {
    expect(unexpectedMovements(plan("deposit"), [{ to: vault }], [mv(vault, zero)], user)).toHaveLength(1);
  });

  it("flags a transfer to an address the plan never names", () => {
    expect(unexpectedMovements(plan("withdraw"), [{ to: vault }], [mv(usdg, stranger)], user)).toHaveLength(1);
  });

  it("accepts transfers to the transaction target", () => {
    expect(unexpectedMovements(plan("deposit"), [{ to: vault }], [mv(usdg, vault)], user)).toEqual([]);
  });

  it("accepts the WETH burn of an unwrap only when the plan sends a WETH withdraw", () => {
    const unwrap = { to: ADDR.WETH, data: "0x2e1a7d4d0000000000000000000000000000000000000000000000000000000000000005" as const };
    expect(unexpectedMovements(plan("deposit"), [{ to: vault }, unwrap], [mv(ADDR.WETH, zero)], user)).toEqual([]);
    expect(unexpectedMovements(plan("deposit"), [{ to: vault }], [mv(ADDR.WETH, zero)], user)).toHaveLength(1);
    expect(unexpectedMovements(plan("deposit"), [{ to: vault }, unwrap], [mv(usdg, zero)], user)).toHaveLength(1);
  });
});
