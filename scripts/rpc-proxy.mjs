#!/usr/bin/env node
// Local JSON-RPC proxy for forge, anvil and scripts on networks whose DNS hides chain RPC hosts.
// Resolves the upstream host with DNS-over-HTTPS (Cloudflare, then Google) and forwards every request unchanged.
// Usage: node scripts/rpc-proxy.mjs [--port 8546] [--upstream https://rpc.mainnet.chain.robinhood.com]
import http from "node:http";
import https from "node:https";

const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
};
const PORT = Number(opt("port", process.env.RPC_PROXY_PORT ?? 8546));
const UPSTREAM = new URL(opt("upstream", process.env.RPC_UPSTREAM ?? "https://rpc.mainnet.chain.robinhood.com"));

const cache = new Map();
async function doh(host) {
  const hit = cache.get(host);
  if (hit && hit.until > Date.now()) return hit.ip;
  for (const base of ["https://cloudflare-dns.com/dns-query", "https://dns.google/resolve"]) {
    try {
      const r = await fetch(`${base}?name=${encodeURIComponent(host)}&type=A`, { headers: { accept: "application/dns-json" } });
      const j = await r.json();
      const a = (j.Answer ?? []).find((x) => x.type === 1);
      if (a) {
        cache.set(host, { ip: a.data, until: Date.now() + Math.max(30, a.TTL ?? 60) * 1000 });
        return a.data;
      }
    } catch {
      /* try next resolver */
    }
  }
  throw new Error(`DoH could not resolve ${host}`);
}

// CORS only for local dev pages (the dev wallet of a local build sends from the browser).
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (origin && LOCAL_ORIGIN.test(origin)) {
    res.setHeader("access-control-allow-origin", origin);
    res.setHeader("access-control-allow-headers", "content-type");
    res.setHeader("access-control-allow-methods", "POST, OPTIONS");
  }
  if (req.method === "OPTIONS") {
    res.writeHead(204).end();
    return;
  }
  if (req.method !== "POST") {
    res.writeHead(405).end();
    return;
  }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks);
  try {
    const ip = await doh(UPSTREAM.hostname);
    const up = https.request(
      {
        host: ip,
        servername: UPSTREAM.hostname,
        port: UPSTREAM.port || 443,
        path: UPSTREAM.pathname + UPSTREAM.search,
        method: "POST",
        headers: { host: UPSTREAM.hostname, "content-type": "application/json", "content-length": body.length },
        timeout: 60_000,
      },
      (ur) => {
        res.writeHead(ur.statusCode ?? 502, { "content-type": "application/json" });
        ur.pipe(res);
      },
    );
    up.on("timeout", () => up.destroy(new Error("upstream timeout")));
    up.on("error", (e) => {
      if (!res.headersSent) res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32603, message: `proxy: ${e.message}` } }));
    });
    up.end(body);
  } catch (e) {
    res.writeHead(502, { "content-type": "application/json" });
    res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32603, message: `proxy: ${e.message}` } }));
  }
});

server.listen(PORT, "127.0.0.1", () => console.log(`rpc proxy http://127.0.0.1:${PORT} -> ${UPSTREAM.origin} (DoH)`));
