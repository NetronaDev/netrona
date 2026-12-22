import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { getAddress, isAddress, recoverMessageAddress, type Address, type Hex } from "viem";
import { parseSiweMessage, validateSiweMessage } from "viem/siwe";
import { CHAIN_ID, parseNtrContracts, readNtrBalances, type NtrContracts } from "@netrona/sdk";
import { flags, site } from "@/lib/config";
import { deploymentFile } from "./features";
import { rpc } from "./rpc";

let nc: NtrContracts | undefined;
/** NTR and its contracts on this network; a missing contract keeps its part of the site hidden. */
export function ntrContracts(): NtrContracts {
  if (!nc) {
    nc = parseNtrContracts(deploymentFile());
    if (!nc.ntr && site.tokenCA) nc.ntr = getAddress(site.tokenCA);
  }
  return nc;
}

/** The token when the feature is on, else null: with the flag off nothing here reads the chain. */
export const ntrToken = (): Address | null => (flags.ntr ? ntrContracts().ntr ?? null : null);

const HELD_MS = 60_000;
const held = new Map<string, { at: number; value: Promise<bigint | null> }>();
/** A wallet's NTR, at most `maxAge` old (a minute by default); null when it cannot be read (the free limits then apply). */
export function heldBy(wallet: string, maxAge = HELD_MS): Promise<bigint | null> {
  const ntr = ntrToken();
  if (!ntr) return Promise.resolve(null);
  const k = wallet.toLowerCase();
  const hit = held.get(k);
  if (hit && Date.now() - hit.at < maxAge) return hit.value;
  const value = readNtrBalances(rpc(), ntr, [k]).then(
    (m) => m.get(k) ?? null,
    () => null,
  );
  held.set(k, { at: Date.now(), value });
  // a failed read is tried again on the next request
  void value.then((v) => v === null && held.delete(k));
  if (held.size > 5_000) for (const [a, h] of held) if (Date.now() - h.at >= HELD_MS) held.delete(a);
  return value;
}

// ---------------------------------------------------------------- access keys
/**
 * An access key proves which wallet a request speaks for. The wallet signs an EIP-4361 message once; the server
 * answers with "ntr1.<address>.<expiry>.<hmac>" and stores nothing. It moves no funds and opens no account: it only
 * attaches the wallet's live NTR balance to API limits, and lets its owner open the paid workflows they bought.
 */
export const KEY_HEADER = "x-netrona-key";
const KEY_DAYS = 90;
const SIGN_WINDOW_MS = 10 * 60_000;
const secret = () => {
  const s = process.env.NETRONA_KEY_SECRET?.trim() ?? "";
  return s.length >= 32 ? s : null;
};
export const keysOn = () => flags.ntr && !!secret();
const mac = (body: string, s: string) => createHmac("sha256", s).update(body).digest("hex");

export function issueKey(address: Address, now = Date.now()): { key: string; expires: number } {
  const s = secret();
  if (!s) throw new Error("NETRONA_KEY_SECRET is not set");
  const expires = Math.floor(now / 1000) + KEY_DAYS * 86_400;
  const body = `ntr1.${address.slice(2).toLowerCase()}.${expires}`;
  return { key: `${body}.${mac(body, s)}`, expires };
}

/** The wallet behind a key, or null for a missing, altered or expired one. */
export function walletOfKey(key: string | null | undefined, now = Date.now()): Address | null {
  const s = secret();
  const m = /^(ntr1\.([0-9a-f]{40})\.(\d{10}))\.([0-9a-f]{64})$/.exec(key?.trim() ?? "");
  if (!s || !m || Number(m[3]) * 1000 < now) return null;
  return timingSafeEqual(Buffer.from(m[4]!, "hex"), Buffer.from(mac(m[1]!, s), "hex")) ? getAddress(`0x${m[2]}`) : null;
}

export const walletOf = (req: Request): Address | null => (keysOn() ? walletOfKey(req.headers.get(KEY_HEADER)) : null);

/** Checks the signed EIP-4361 message: this site, this chain, signed within ten minutes, by the wallet it names. */
export async function verifySignIn(message: string, signature: Hex, hosts: readonly string[], now = Date.now()): Promise<Address | null> {
  const m = parseSiweMessage(message);
  if (!m.address || !isAddress(m.address) || !m.domain || !m.issuedAt || !m.uri) return null;
  if (!hosts.includes(m.domain) || m.chainId !== CHAIN_ID || Math.abs(now - m.issuedAt.getTime()) > SIGN_WINDOW_MS) return null;
  if (!validateSiweMessage({ message: m, address: m.address, domain: m.domain, time: new Date(now) })) return null;
  try {
    if ((await recoverMessageAddress({ message, signature })).toLowerCase() === m.address.toLowerCase()) return getAddress(m.address);
  } catch {
    /* a contract wallet's signature is not an ECDSA one */
  }
  // contract wallets: EIP-1271 and EIP-6492
  return (await rpc().verifyMessage({ address: m.address, message, signature }).catch(() => false)) ? getAddress(m.address) : null;
}

/** Hosts a sign-in message may name: this site, its older addresses and local development. */
export function signInHosts(): string[] {
  return [site.url, ...site.aliases, "http://localhost:3210", "http://127.0.0.1:3210", "http://localhost:3211"].map((u) => new URL(u).host);
}
