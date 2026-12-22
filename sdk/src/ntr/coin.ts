import { encodeAbiParameters, getAddress, keccak256, parseAbi, zeroAddress, type Address, type Hex, type PublicClient } from "viem";
import { ponsHookAbi, ponsV2HookAbi, v4QuoterAbi } from "../abis";
import { ADDR } from "../chain";
import { CORE_TOKENS, LINKY } from "../tokens";
import { readEthUsd } from "./orders";

/**
 * Checks a coin launched through Pons before Netrona opens routes to it. The same checks run on the site, before
 * anyone locks NTR for the coin, and in the indexer, every time the token list is rebuilt.
 */
const ORBIO = getAddress("0xaa07a0e9209e16ac99708c3ec70159c6ef3128a3");
const ORBIO_USDG_POOL: Address = "0x75Ee717303F5212CC1bE3C52ea21f7128954902e";
/** Selling 0.1% of the supply must return at least this much, in USD. */
export const COIN_MIN_EXIT_USD = 5;

/** Byte ranges of the launcher token that hold constructor-set addresses, then the compiler metadata from TAIL on. */
const MASK: Array<[number, number]> = [[391, 410], [541, 560], [1106, 1125], [1369, 1388]];
const TAIL = 3205;

/** True when `code` is the Pons launcher token, byte for byte outside the constructor-set addresses and the metadata. */
export function isPonsTemplate(code: Hex | undefined, template: Hex | undefined): boolean {
  if (!code || !template || code.length !== template.length) return false;
  const a = code.toLowerCase();
  const b = template.toLowerCase();
  for (let i = 0; i < Math.min(TAIL, (a.length - 2) / 2); i++) {
    if (MASK.some(([x, y]) => i >= x && i <= y)) continue;
    if (a.slice(2 + i * 2, 4 + i * 2) !== b.slice(2 + i * 2, 4 + i * 2)) return false;
  }
  return true;
}

export type PonsKey = { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address };
export type PonsCoin = { address: Address; symbol: string; name: string; decimals: 18; quote: Address; hook: "gen3" | "v2"; poolId: Hex; exitUsd: number };

/** The launch pool a coin has on a Pons hook against `quote` (every Pons launch uses fee 0 and tick spacing 200). */
export function ponsPoolKey(token: Address, quote: Address, hooks: Address): { key: PonsKey; id: Hex } {
  const [currency0, currency1] = token.toLowerCase() < quote.toLowerCase() ? [token, quote] : [quote, token];
  const key = { currency0, currency1, fee: 0, tickSpacing: 200, hooks };
  const id = keccak256(encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }], [currency0, currency1, 0, 200, hooks]));
  return { key, id };
}

const erc20 = parseAbi(["function symbol() view returns (string)", "function name() view returns (string)", "function decimals() view returns (uint8)", "function totalSupply() view returns (uint256)"]);
const v3 = parseAbi(["function slot0() view returns (uint160 sqrtPriceX96, int24, uint16, uint16, uint16, uint8, bool)", "function token0() view returns (address)"]);

async function orbioUsd(client: PublicClient): Promise<number> {
  const [slot, t0] = await Promise.all([client.readContract({ address: ORBIO_USDG_POOL, abi: v3, functionName: "slot0" }), client.readContract({ address: ORBIO_USDG_POOL, abi: v3, functionName: "token0" })]);
  const p = (Number(slot[0]) / 2 ** 96) ** 2;
  return (t0.toLowerCase() === ORBIO.toLowerCase() ? p : 1 / p) * 1e12;
}

/** Every reason is a sentence the site can show. Throws only when the chain cannot be read. */
export async function checkPonsCoin(client: PublicClient, token: Address): Promise<{ ok: true; coin: PonsCoin } | { ok: false; reason: string }> {
  const no = (reason: string) => ({ ok: false as const, reason });
  const [code, template] = await Promise.all([client.getCode({ address: token }), client.getCode({ address: ORBIO })]);
  if (!template) throw new Error("template code could not be read");
  if (!code) return no("There is no contract at this address on Robinhood Chain.");
  if (!isPonsTemplate(code, template)) return no("This is not a coin launched through Pons: its code differs from the launcher's token.");

  const tries = ([[ADDR.PONS_HOOK, "gen3"], [ADDR.PONS_V2_HOOK, "v2"]] as const).flatMap(([hook, gen]) => [zeroAddress, ADDR.USDG, ORBIO].map((quote) => ({ gen, quote, ...ponsPoolKey(token, quote, hook) })));
  const found = await client.multicall({
    allowFailure: false,
    contracts: tries.map((t) => ({ address: t.key.hooks, abi: t.gen === "gen3" ? ponsHookAbi : ponsV2HookAbi, functionName: "launches", args: [t.id] }) as const) as never,
  });
  const i = (found as unknown as Array<readonly [boolean, boolean, Address]>).findIndex((r) => r[0] && r[2].toLowerCase() === token.toLowerCase());
  if (i < 0) return no("No Pons launch pool against Ethereum, USDG or ORBIO was found for this coin.");
  const pool = tries[i]!;

  const [symbol, name, decimals, supply] = await client.multicall({
    allowFailure: false,
    contracts: [
      { address: token, abi: erc20, functionName: "symbol" },
      { address: token, abi: erc20, functionName: "name" },
      { address: token, abi: erc20, functionName: "decimals" },
      { address: token, abi: erc20, functionName: "totalSupply" },
    ],
  });
  if (decimals !== 18) return no("The coin does not use 18 decimals.");
  if (!/^[A-Za-z0-9]{2,12}$/.test(symbol) || LINKY.test(symbol) || LINKY.test(name)) return no("The coin's symbol must be 2 to 12 plain letters or digits, and its name must not read like a link.");
  if (CORE_TOKENS.some((t) => t.symbol.toUpperCase() === symbol.toUpperCase() && t.address.toLowerCase() !== token.toLowerCase())) return no("The coin's symbol copies a token Netrona already lists.");

  let out: bigint;
  try {
    const { result } = await client.simulateContract({
      address: ADDR.UNI_V4_QUOTER,
      abi: v4QuoterAbi,
      functionName: "quoteExactInputSingle",
      args: [{ poolKey: pool.key, zeroForOne: pool.key.currency0 === token, exactAmount: supply / 1000n, hookData: "0x" }],
    });
    out = result[0];
  } catch {
    return no("The launch pool gives no working quote for selling the coin.");
  }
  const usd = pool.quote === ADDR.USDG ? Number(out) / 1e6 : (Number(out) / 1e18) * (pool.quote === ORBIO ? await orbioUsd(client) : ((await readEthUsd(client)) ?? 0));
  const exitUsd = Math.round(usd * 100) / 100;
  if (exitUsd < COIN_MIN_EXIT_USD) return no(`Selling 0.1% of the supply returns ${exitUsd.toFixed(2)} USD today. It has to return at least ${COIN_MIN_EXIT_USD} USD.`);
  return { ok: true, coin: { address: getAddress(token), symbol, name: name.slice(0, 48), decimals: 18, quote: pool.quote, hook: pool.gen, poolId: pool.id, exitUsd } };
}
