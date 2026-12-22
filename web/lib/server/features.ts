import "server-only";
import { existsSync, readFileSync } from "node:fs";
import mainnetDeployment from "@netrona/sdk/deployment";
import testnetDeployment from "@netrona/sdk/deployment-testnet";
import mainnetHistory from "@netrona/sdk/history";
import testnetHistory from "@netrona/sdk/history-testnet";
import { IS_TESTNET, parseFeatureContracts, type FeatureContracts, type History } from "@netrona/sdk";
import { flags, site } from "@/lib/config";
import { apiError } from "./data";

/** Feature contract addresses (deployment file, or NETRONA_DEPLOYMENT_FILE on a local fork). */
let fc: FeatureContracts | undefined;
export function featureContracts(): FeatureContracts {
  fc ??= parseFeatureContracts(deploymentFile());
  return fc;
}

/** The raw deployment file every contract list is parsed from. */
export function deploymentFile(): unknown {
  const f = process.env.NETRONA_DEPLOYMENT_FILE;
  if (f && existsSync(f)) {
    try {
      return JSON.parse(readFileSync(f, "utf8"));
    } catch {
      /* fall back to the bundled file */
    }
  }
  return IS_TESTNET ? testnetDeployment : mainnetDeployment;
}

export const history = (): History => (IS_TESTNET ? testnetHistory : mainnetHistory) as unknown as History;

/** A feature API answers 404 while its flag is off, exactly like a route that does not exist. */
export function featureOff(on: boolean): Response | null {
  return on ? null : apiError(404, "not_found", "Not found.");
}

export const featureFlags = flags;

/**
 * Small fixed-window limiter per key (client IP). In-memory: each server instance counts on its own, which is enough to
 * stop one client from hammering a paid API; a shared store can replace it without changing callers.
 */
const windows = new Map<string, { start: number; count: number }>();
export function rateLimit(key: string, limit: number, windowMs: number): { ok: boolean; retryAfter: number } {
  const now = Date.now();
  const w = windows.get(key);
  if (!w || now - w.start >= windowMs) {
    windows.set(key, { start: now, count: 1 });
    if (windows.size > 5_000) {
      for (const [k, v] of windows) if (now - v.start >= windowMs) windows.delete(k);
    }
    return { ok: true, retryAfter: 0 };
  }
  if (w.count >= limit) return { ok: false, retryAfter: Math.ceil((w.start + windowMs - now) / 1000) };
  w.count++;
  return { ok: true, retryAfter: 0 };
}

/** Best client IP Vercel passes on; "unknown" groups clients without one. */
export function clientIp(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  return (xff?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown").slice(0, 64);
}

/** A browser request from another site is refused (same allow list as /api/v1/share). Server-to-server calls carry no Origin. */
export function originOk(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  const allowed = [site.url, ...site.aliases, "http://localhost:3210", "http://127.0.0.1:3210"];
  const host = req.headers.get("host");
  if (host) allowed.push(`https://${host}`, `http://${host}`);
  return allowed.includes(origin);
}

/** Parse a decimal amount of a listed token into base units, or null. */
export function parseAmount(v: unknown, decimals: number): bigint | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const s = String(v).trim();
  if (!/^\d{1,30}(\.\d{1,36})?$/.test(s)) return null;
  const [w, f = ""] = s.split(".");
  if (f.length > decimals) return null;
  return BigInt(w! + f.padEnd(decimals, "0"));
}

/** Read a JSON body, or null when it is not an object. */
export async function readBody(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const b = await req.json();
    return b && typeof b === "object" && !Array.isArray(b) ? (b as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
