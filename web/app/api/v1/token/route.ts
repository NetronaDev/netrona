import { getAddress, isAddress, parseAbi, type Address } from "viem";
import { EXPLORER } from "@netrona/sdk";
import { json } from "@/lib/server/data";
import { rpc } from "@/lib/server/rpc";
import project from "../../../../../project.config.json";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ZERO = /^0x0{40}$/i;
const ERC20 = parseAbi(["function symbol() view returns (string)", "function name() view returns (string)"]);
const meta = new Map<Address, { symbol: string; name: string }>();

/**
 * The platform token's contract address, read at request time so it can change without a rebuild:
 * NETRONA_TOKEN_CA in the server environment first, then project.config.json. Symbol and name come from the token itself.
 */
function configured(): Address | null {
  const raw = (process.env.NETRONA_TOKEN_CA || project.platformTokenCA?.["4663"] || "").trim();
  return isAddress(raw) && !ZERO.test(raw) ? getAddress(raw) : null;
}

/** GET /api/v1/token : the platform token on Robinhood Chain, or { address: null } while none is set. */
export async function GET() {
  const address = configured();
  if (!address) return json({ chainId: 4663, address: null }, { cache: "none" });
  let m = meta.get(address);
  if (!m) {
    try {
      const [symbol, name] = await Promise.all([
        rpc().readContract({ address, abi: ERC20, functionName: "symbol" }),
        rpc().readContract({ address, abi: ERC20, functionName: "name" }),
      ]);
      m = { symbol, name };
      meta.set(address, m);
    } catch {
      m = { symbol: project.platformTicker || "", name: project.name };
    }
  }
  return json({ chainId: 4663, address, symbol: m.symbol, name: m.name, explorer: `${EXPLORER}/token/${address}` }, { cache: "none" });
}
