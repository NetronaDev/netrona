#!/usr/bin/env node
// Every page must name itself as canonical and og:url (site URL from project.config.json + its own path).
//   node scripts/check-canonical.mjs                 -> reads web/.next/server/app/*.html after `next build`
//   node scripts/check-canonical.mjs --url <base>     -> fetches the same pages from a public deployment
//   node scripts/check-canonical.mjs --dir <folder>   -> reads saved HTML (index.html, docs.html, ...)
// The live mode is the one that matters: on 18 Dec the layout's relative canonical ("./") gave the home page
// https://netrona-rh.vercel.app/index on Vercel while a local build rendered it correctly.
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const site = JSON.parse(readFileSync(join(root, "project.config.json"), "utf8")).site.replace(/\/$/, "");
const dirArg = process.argv.indexOf("--dir");
const dir = dirArg > 0 ? process.argv[dirArg + 1] : join(root, "web", ".next", "server", "app");
const urlArg = process.argv.indexOf("--url");
const base = urlArg > 0 ? process.argv[urlArg + 1]?.replace(/\/$/, "") : null;
// pages checked live when there is no local build to list them
const DEFAULT_ROUTES = ["", "/composer", "/explorer", "/graph", "/portfolio", "/developers", "/docs", "/soon", "/say", "/guard", "/strategies", "/time-machine", "/rotator", "/explorer/morpho-blue"];

const files = [];
if (existsSync(dir)) {
  (function walk(d) {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f.endsWith(".html")) files.push(p);
    }
  })(dir);
} else if (!base) {
  console.error("check:canonical: run `next build` in web first, or pass --url <deployment>");
  process.exit(1);
}
const routes = files.length
  ? files.map((f) => relative(dir, f).split(sep).join("/").replace(/\.html$/, "")).filter((r) => !/(^|\/)_/.test(r)).map((r) => (r === "index" ? "" : `/${r}`))
  : DEFAULT_ROUTES;

const norm = (u) => u.replace(/\/$/, "");
const bad = [];
let checked = 0;
for (const route of routes) {
  let html;
  if (base) {
    const r = await fetch(base + (route || "/"), { redirect: "follow" });
    if (!r.ok) {
      if (r.status !== 404) bad.push(`${route || "/"}: HTTP ${r.status}`);
      continue; // flag-gated or fork-only pages may 404
    }
    if (new URL(r.url).hostname === "vercel.com") {
      console.error(`check:canonical: ${base} is behind Vercel deployment protection; check the public domain instead`);
      process.exit(2);
    }
    html = await r.text();
  } else html = readFileSync(join(dir, `${route ? route.slice(1) : "index"}.html`), "utf8");
  const canonical = html.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
  const ogUrl = html.match(/<meta property="og:url" content="([^"]+)"/)?.[1];
  const want = site + route;
  checked++;
  for (const [k, v] of [["canonical", canonical], ["og:url", ogUrl]]) {
    if (!v) bad.push(`${route || "/"}: no ${k}`);
    else if (norm(v) !== want || /\/index$/.test(v)) bad.push(`${route || "/"}: ${k} is ${v}, expected ${want}`);
  }
}
if (bad.length) {
  console.error(`check:canonical failed (${bad.length}):\n  ${bad.join("\n  ")}`);
  process.exit(1);
}
console.log(`check:canonical ok (${checked} pages${base ? ` on ${base}` : ""})`);
