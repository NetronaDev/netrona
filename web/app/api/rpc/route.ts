import { NextRequest } from "next/server";
import { forwardRpc } from "@netrona/sdk";
import { RPC_URLS, serverFetch } from "@/lib/server/rpc";
import { site } from "@/lib/config";

export const runtime = "nodejs";

/** Read-only JSON-RPC proxy for the browser. Keys stay on the server; it is not a free public RPC. */
const ALLOWED = new Set([
  "eth_chainId",
  "eth_blockNumber",
  "eth_call",
  "eth_getBalance",
  "eth_getCode",
  "eth_getLogs",
  "eth_getTransactionReceipt",
  "eth_getTransactionByHash",
  "eth_getBlockByNumber",
  "eth_gasPrice",
  "eth_estimateGas",
  "eth_maxPriorityFeePerGas",
  "eth_feeHistory",
  "eth_getTransactionCount",
  "net_version",
]);
const MAX_BATCH = 20;
const MAX_LOG_SPAN = 100_000n;

function originOk(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true; // same-origin fetches from server components / curl without Origin
  const allowed = [site.url, ...site.aliases, `http://localhost:${process.env.PORT ?? 3210}`, "http://localhost:3210", "http://127.0.0.1:3210"];
  const host = req.headers.get("host");
  if (host) allowed.push(`https://${host}`, `http://${host}`);
  return allowed.includes(origin);
}

type Call = { jsonrpc?: string; id?: unknown; method?: string; params?: unknown[] };

function check(c: Call): string | null {
  if (!c || typeof c.method !== "string" || !ALLOWED.has(c.method)) return `Method not allowed: ${String(c?.method)}`;
  if (c.method === "eth_getLogs") {
    const f = (c.params?.[0] ?? {}) as { address?: unknown; fromBlock?: string; toBlock?: string; blockHash?: string };
    if (!f.address) return "eth_getLogs needs a contract address";
    if (f.blockHash) return null;
    if (!f.fromBlock?.startsWith("0x") || !f.toBlock?.startsWith("0x")) return "eth_getLogs needs a hex fromBlock and toBlock";
    if (BigInt(f.toBlock) - BigInt(f.fromBlock) > MAX_LOG_SPAN) return "eth_getLogs block range too wide";
  }
  return null;
}

export async function POST(req: NextRequest) {
  if (!originOk(req)) return new Response("Forbidden", { status: 403 });
  let body: Call | Call[];
  try {
    body = await req.json();
  } catch {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 });
  }
  const calls = Array.isArray(body) ? body : [body];
  if (calls.length === 0 || calls.length > MAX_BATCH) return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Batch size 1 to 20" } }, { status: 400 });
  for (const c of calls) {
    const why = check(c);
    if (why) return Response.json({ jsonrpc: "2.0", id: c?.id ?? null, error: { code: -32601, message: why } }, { status: 400 });
  }
  const r = await forwardRpc(RPC_URLS, body, serverFetch as never);
  if (r.ok) return Response.json(r.body, { headers: { "cache-control": "no-store" } });
  const last = r.reason;
  console.error("[rpc] all upstreams failed:", last);
  return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32603, message: "Chain unavailable" } }, { status: 502 });
}
