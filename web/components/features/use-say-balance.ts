"use client";

import { useEffect, useState } from "react";
import { erc20Abi, formatUnits, type Address } from "viem";
import { coreToken } from "@netrona/sdk";
import { browserClient, useWallet } from "../wallet";

/** Gas units kept aside in ETH when Max is pressed: room for a plan of several transactions. */
const ETH_GAS_UNITS = 3_000_000n;
/** Max is cut down to this many decimals, never rounded up. */
const SHOWN_DECIMALS = 8;

export type SayBalance =
  | { state: "no-wallet" }
  | { state: "reading" }
  | { state: "failed" }
  | { state: "ready"; held: string; max: string; native: boolean };

const cut = (units: bigint, decimals: number) => {
  const [whole, part = ""] = formatUnits(units, decimals).split(".");
  const frac = part.slice(0, SHOWN_DECIMALS).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole!;
};

/** The connected wallet's balance of the plan's input, read in the browser. The address never goes to the drafting model. */
export function useSayBalance(token: string): SayBalance {
  const { account } = useWallet();
  const [result, setResult] = useState<SayBalance>({ state: "no-wallet" });

  useEffect(() => {
    if (!account) return setResult({ state: "no-wallet" });
    let live = true;
    setResult({ state: "reading" });
    const client = browserClient();
    const native = /^0x0{40}$/i.test(token);
    const address = token as Address;
    const read = async (): Promise<SayBalance> => {
      if (native) {
        const [held, gasPrice] = await Promise.all([client.getBalance({ address: account }), client.getGasPrice()]);
        const reserve = gasPrice * ETH_GAS_UNITS;
        return { state: "ready", held: cut(held, 18), max: cut(held > reserve ? held - reserve : 0n, 18), native };
      }
      const [held, decimals] = await Promise.all([
        client.readContract({ address, abi: erc20Abi, functionName: "balanceOf", args: [account] }),
        coreToken(token)?.decimals ?? client.readContract({ address, abi: erc20Abi, functionName: "decimals" }),
      ]);
      return { state: "ready", held: cut(held, decimals), max: cut(held, decimals), native };
    };
    read().then(
      (r) => live && setResult(r),
      () => live && setResult({ state: "failed" }),
    );
    return () => {
      live = false;
    };
  }, [account, token]);

  return result;
}
