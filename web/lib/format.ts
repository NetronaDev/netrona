import { formatUnits } from "viem";

export const short = (a: string, n = 4) => (a.length > 2 * n + 2 ? `${a.slice(0, n + 2)}…${a.slice(-n)}` : a);

/** Human amount: sensible decimals for the size, never rounds up, tiny values as <0.0001. */
export function amount(raw: bigint | string, decimals: number, maxDp?: number): string {
  const v = typeof raw === "string" ? BigInt(raw) : raw;
  if (v === 0n) return "0";
  const s = formatUnits(v < 0n ? -v : v, decimals);
  const [i, d = ""] = s.split(".");
  const iNum = Number(i);
  const dp = maxDp ?? (iNum >= 100_000 ? 0 : iNum >= 1_000 ? 2 : iNum >= 1 ? 4 : 6);
  let frac = d.slice(0, dp).replace(/0+$/, "");
  const intStr = Number(i).toLocaleString("en-US");
  if (!frac && iNum === 0) {
    if (/[1-9]/.test(d)) return `${v < 0n ? "-" : ""}<0.${"0".repeat(dp - 1)}1`;
  }
  return `${v < 0n ? "-" : ""}${intStr}${frac ? `.${frac}` : ""}`;
}

/** Compact large numbers: 12.4K, 3.1M. */
export function compact(raw: bigint | string, decimals: number): string {
  const n = Number(formatUnits(typeof raw === "string" ? BigInt(raw) : raw, decimals));
  if (n === 0) return "0";
  if (n < 1) return n < 0.0001 ? "<0.0001" : n.toFixed(4).replace(/0+$/, "");
  return Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: n < 1000 ? 2 : 1 }).format(n);
}

/** Whole NTR in words a page can use: 1,400,000 NTR. */
export const ntr = (raw: bigint | string) => `${amount(raw, 18, 2)} NTR`;

export const pct = (bps: number) => `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 2)}%`;

/** Adapter action ids as words: "addLiquidity" reads "Add liquidity". */
export const actionLabel = (a: string) => {
  const s = a.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
};
