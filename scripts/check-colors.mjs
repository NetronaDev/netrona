// Fails when a hex colour appears outside the tokens file (docs/DESIGN.md rule).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../web", import.meta.url));
// globals.css holds the tokens; layout.tsx sets the theme-color meta; the OG image and the dev wallet icon are generated images, not UI styles.
const allowed = new Set(["app/globals.css", "app/layout.tsx", "app/opengraph-image.tsx", "components/dev-wallet.ts"]);
const hex = /(?<![&\w])#[0-9a-fA-F]{3,8}\b/g;
const bad = [];

function walk(dir) {
  for (const f of readdirSync(dir)) {
    if (f === "node_modules" || f === ".next" || f === "public") continue;
    const p = join(dir, f);
    if (statSync(p).isDirectory()) {
      walk(p);
      continue;
    }
    if (!/\.(tsx?|css|mjs)$/.test(f)) continue;
    const rel = relative(root, p).split(sep).join("/");
    if (allowed.has(rel)) continue;
    readFileSync(p, "utf8")
      .split("\n")
      .forEach((line, i) => {
        for (const m of line.matchAll(hex)) {
          const before = line.slice(0, m.index);
          // skip in-page anchors such as href="#section" or `#${id}`
          if (/href=["{`]?[^"]*$/.test(before) && !/["']\s*$/.test(before.slice(-1))) continue;
          bad.push(`${rel}:${i + 1} ${m[0]}`);
        }
      });
  }
}

walk(root);
if (bad.length) {
  console.error(`Hex colours outside globals.css:\n${bad.join("\n")}`);
  process.exit(1);
}
console.log("check:colors ok");
