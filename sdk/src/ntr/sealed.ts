import { keccak256, toHex, type Hex } from "viem";
import { workflowTitle, type WorkflowSpec } from "../workflow";

/**
 * Paid workflows. NetronaRegistry keeps every spec in public event data, so a paid workflow publishes a sealed stub
 * instead: a tag and the hash of the full text. The text itself carries a random salt, because a spec alone has few
 * enough choices to be guessed from its hash. Netrona's server hands the text to the author and to buyers; the hash
 * on chain lets a buyer check that it is the one the author published.
 */
export const SEALED_SPEC = "netrona.sealed/1" as const;
const HASH = /^0x[0-9a-f]{64}$/;

export type SealedStub = { spec: typeof SEALED_SPEC; hash: Hex };

/** The full text of a sealed workflow and the stub to publish for it. `salt` is 16 random bytes as hex. */
export function sealWorkflow(wf: WorkflowSpec, salt: Hex): { text: string; stub: SealedStub } {
  if (!/^0x[0-9a-f]{32}$/.test(salt)) throw new Error("salt must be 16 bytes of hex");
  const spec: WorkflowSpec = { ...wf, name: workflowTitle(wf), description: undefined, meta: { ...wf.meta, author: undefined } };
  const text = JSON.stringify({ salt, workflow: spec });
  return { text, stub: { spec: SEALED_SPEC, hash: keccak256(toHex(text)) } };
}

/** The stub inside a published spec, or null when it is a normal workflow. */
export function parseSealedStub(v: unknown): SealedStub | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  return r.spec === SEALED_SPEC && typeof r.hash === "string" && HASH.test(r.hash) ? { spec: SEALED_SPEC, hash: r.hash as Hex } : null;
}

/** The workflow inside a sealed text, or null when the text is not the one the hash on chain names. */
export function openSealed(text: string, hash: string): unknown | null {
  if (keccak256(toHex(text)) !== hash) return null;
  try {
    return (JSON.parse(text) as { workflow?: unknown }).workflow ?? null;
  } catch {
    return null;
  }
}
