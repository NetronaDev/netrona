import { getRegistry, indexMeta, json, snapshotMeta } from "@/lib/server/data";
import { rpc } from "@/lib/server/rpc";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Robinhood Chain makes a block about every 101 ms: 3,000 blocks is about 5 minutes. */
const MAX_LAG = Number(process.env.HEALTH_MAX_LAG_BLOCKS ?? 3000);

/**
 * GET /api/health : 200 when the data the site serves is within MAX_LAG blocks of the chain head, 503 otherwise
 * (or when the chain cannot be read). For an uptime monitor; never cached.
 */
export async function GET() {
  try {
    const [registry, head] = await Promise.all([getRegistry(), rpc().getBlockNumber()]);
    const lag = Number(head) - registry.block;
    const snap = snapshotMeta();
    // Markets and their state are read up to the head on request; the protocol list and discovered contracts come
    // from the bundled snapshot, so an old snapshot fails the check too.
    const snapshotOk = snap.snapshotAgeHours <= snap.snapshotMaxAgeHours;
    const ok = registry.live && lag <= MAX_LAG && snapshotOk;
    return json({ ok, ...indexMeta(registry), chainHead: Number(head), lagBlocks: lag, maxLagBlocks: MAX_LAG, ...snap, snapshotOk }, { status: ok ? 200 : 503 });
  } catch (e) {
    return json({ ok: false, ...snapshotMeta(), error: "The chain could not be read.", detail: String((e as Error).message ?? e).slice(0, 200) }, { status: 503 });
  }
}
