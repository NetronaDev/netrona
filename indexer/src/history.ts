/**
 * Daily history for Time Machine and Yield Rotator. Writes sdk/data/history.<chainId>.json from event logs (the public
 * RPC keeps no historical state, but it keeps logs). Days already in the file are kept, so a daily run only adds one day.
 *
 *   RPC_URLS=http://127.0.0.1:8546 pnpm history            # extend (or build) the last 45 days
 *   HISTORY_DAYS=60 RPC_URLS=... pnpm history              # longer window
 */
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CHAIN_ID, buildHistory, createNetronaClient, type History, type Registry } from "@netrona/sdk";

const here = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(here, `../../sdk/data/history.${CHAIN_ID}.json`);
const REG = resolve(here, `../../sdk/data/registry.${CHAIN_ID}.json`);
const DAYS = Number(process.env.HISTORY_DAYS ?? 45);
const urls = (process.env.RPC_URLS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const client = createNetronaClient(urls, { patient: true });

const reg = JSON.parse(await readFile(REG, "utf8")) as Registry;
const previous = existsSync(OUT) ? (JSON.parse(await readFile(OUT, "utf8")) as History) : null;
const t0 = Date.now();
const h = await buildHistory(client, reg, { days: DAYS, previous, log: (s) => console.log(`[history] ${s}`) });
// round to 8 significant digits: plenty for daily closes, keeps the file small
const round = (x: number) => Number(x.toPrecision(8));
for (const d of h.days) {
  for (const k of Object.keys(d.vaults)) d.vaults[k] = round(d.vaults[k]!);
  for (const k of Object.keys(d.prices)) d.prices[k] = round(d.prices[k]!);
}
await writeFile(OUT, `${JSON.stringify(h, null, 1)}\n`);
console.log(`[history] ${h.days.length} days, ${h.vaults.length} vaults, ${h.priceSources.length} prices -> ${OUT} in ${Math.round((Date.now() - t0) / 1000)} s`);
