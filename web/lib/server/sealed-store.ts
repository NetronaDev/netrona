import "server-only";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Address, Hex } from "viem";

/**
 * Texts of paid workflows, one JSON file per hash under NETRONA_DATA_DIR/sealed. The chain holds only the hash, so
 * this folder is the one place the text lives: it has to be on a disk that survives a release and is backed up.
 * Paid workflows stay off while the variable is unset.
 */
const dir = () => process.env.NETRONA_DATA_DIR?.trim() || null;
export const sealedStoreOn = () => !!dir();

export type SealedText = { author: Address; text: string };
const HASH = /^0x[0-9a-f]{64}$/;
const file = (hash: Hex) => {
  const d = dir();
  if (!d || !HASH.test(hash)) throw new Error("no sealed store");
  return join(d, "sealed", `${hash}.json`);
};

export async function saveSealed(hash: Hex, v: SealedText): Promise<void> {
  const f = file(hash);
  await mkdir(join(f, ".."), { recursive: true });
  const tmp = `${f}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, JSON.stringify(v), { mode: 0o600, flush: true });
  await rename(tmp, f);
}

/** The text stored for a hash, or null when this server does not have it. */
export async function loadSealed(hash: Hex): Promise<SealedText | null> {
  try {
    const v = JSON.parse(await readFile(file(hash), "utf8")) as SealedText;
    return typeof v?.author === "string" && typeof v?.text === "string" ? v : null;
  } catch {
    return null;
  }
}
