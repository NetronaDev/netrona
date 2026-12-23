// Bundles the keeper for a server without the repository: `pnpm build:keeper` writes indexer/dist, laid out the way
// the keeper expects (indexer/src/keeper.mjs reading ../../sdk/data), so the whole folder copies over as it is.
import { copyFile, mkdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const at = (p) => fileURLToPath(new URL(p, import.meta.url));

await rm(at("dist"), { recursive: true, force: true });
await build({
  entryPoints: [at("src/keeper.ts")],
  outfile: at("dist/indexer/src/keeper.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  // some dependencies still call require()
  banner: { js: 'import{createRequire as __cr}from"node:module";const require=__cr(import.meta.url);' },
});
await mkdir(at("dist/sdk/data"), { recursive: true });
for (const f of ["deployment.4663.json", "registry.4663.json"]) await copyFile(at(`../sdk/data/${f}`), at(`dist/sdk/data/${f}`));
console.log("indexer/dist is ready: indexer/src/keeper.mjs and sdk/data");
