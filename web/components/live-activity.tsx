"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ExternalLink } from "lucide-react";
import { explorerTx } from "@netrona/sdk";
import { amount } from "@/lib/format";
import { protocolLogo } from "./tokens";
import { STROKE } from "./icons";
import { Tick } from "./tick";

/**
 * Live chain activity for the home hero: one poll of /api/v1/activity shared by the graph's pulse layer and the
 * ticker. Every pulse is a real event from the last minute, replayed in block order; nothing is generated.
 */
type Ev = {
  protocolId: string;
  kind: string;
  tokenIn: string;
  amountIn: string;
  tokenOut?: string;
  amountOut?: string;
  block: string;
  tx: string;
  logIndex: number;
};
type Feed = { head: string; from: string; seconds: number; events: Ev[]; counts: Record<string, number>; tokens: Record<string, { symbol: string; decimals: number }> };
type State = { feed: Feed | null; error: boolean; current: Ev | null };

const POLL_MS = 10_000;
let state: State = { feed: null, error: false, current: null };
const subs = new Set<() => void>();
const emit = (s: Partial<State>) => {
  state = { ...state, ...s };
  subs.forEach((f) => f());
};
let timer: ReturnType<typeof setTimeout> | undefined;
let users = 0;

let reading = false;
async function poll() {
  if (reading) return;
  clearTimeout(timer);
  reading = true;
  if (document.visibilityState === "visible") {
    try {
      const r = await fetch("/api/v1/activity", { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      const j = (await r.json()) as Feed;
      if (!Array.isArray(j.events) || !j.counts || !j.tokens) throw new Error("bad body");
      emit({ feed: j, error: false });
    } catch {
      // A failed read clears the numbers: the ticker shows the error, never an old count.
      emit({ feed: null, error: true });
    }
  }
  reading = false;
  if (users > 0) timer = setTimeout(poll, state.error ? 5_000 : POLL_MS);
}
const onVisible = () => document.visibilityState === "visible" && poll();
function subscribe(f: () => void) {
  subs.add(f);
  if (users++ === 0) {
    poll();
    document.addEventListener("visibilitychange", onVisible);
  }
  return () => {
    subs.delete(f);
    if (--users === 0) {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    }
  };
}
const useLive = () => useSyncExternalStore(subscribe, () => state, () => state);

const key = (e: Ev) => `${e.tx}:${e.logIndex}`;
const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

type Pt = { x: number; y: number };
type Pulse = { id: string; pts: Pt[]; start: number };
const PULSE_MS = 1700;

/** Pulses on the hero graph: each event travels token in, protocol, token out along the graph's own lines. */
export function LiveLayer({ tokens, protocols }: { tokens: Record<string, Pt>; protocols: Record<string, Pt> }) {
  const { feed } = useLive();
  const seen = useRef(new Set<string>());
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const lastLine = useRef(-Infinity);
  const [pulses, setPulses] = useState<Pulse[]>([]);
  const [now, setNow] = useState(0);

  // Replay each new batch across the poll interval, oldest first, so the graph moves at the chain's pace.
  useEffect(() => {
    if (!feed) return;
    const fresh = feed.events.filter((e) => !seen.current.has(key(e))).reverse();
    for (const e of feed.events) seen.current.add(key(e));
    if (seen.current.size > 2000) seen.current = new Set(feed.events.map(key));
    // At most 12 pulses per interval, picked evenly in block order, so each one can be followed by eye.
    // The ticker's counts still hold every event.
    const n = Math.min(12, fresh.length);
    const list = Array.from({ length: n }, (_, i) => fresh[Math.floor(((i + 1) * fresh.length) / n) - 1]!);
    const step = n ? (POLL_MS - 800) / n : 0;
    const still = reducedMotion();
    list.forEach((e, i) => {
      const t = setTimeout(() => {
        // The ticker line changes at most every 2.5 s so it stays readable.
        if (performance.now() - lastLine.current > 2500) {
          lastLine.current = performance.now();
          emit({ current: e });
        }
        if (still) return;
        const p = protocols[e.protocolId];
        if (!p) return;
        const a = tokens[e.tokenIn.toLowerCase()];
        const b = e.tokenOut ? tokens[e.tokenOut.toLowerCase()] : undefined;
        const pts = [a, p, b && b !== a ? b : undefined].filter(Boolean) as Pt[];
        setPulses((ps) => [...ps.filter((x) => performance.now() - x.start < PULSE_MS), { id: key(e) + i, pts, start: performance.now() }]);
      }, 300 + i * step);
      timers.current = [...timers.current.slice(-40), t];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feed]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  useEffect(() => {
    if (!pulses.length) return;
    let raf = 0;
    const tick = () => {
      const t = performance.now();
      setNow(t);
      if (pulses.some((p) => t - p.start < PULSE_MS)) raf = requestAnimationFrame(tick);
      else setPulses([]);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [pulses]);

  return (
    <g aria-hidden pointerEvents="none">
      {pulses.map((p) => {
        const t = Math.min(1, Math.max(0, (now - p.start) / PULSE_MS));
        if (t >= 1) return null;
        const pos = along(p.pts, ease(t));
        const hub = p.pts.length > 1 ? p.pts[1]! : p.pts[0]!;
        const ring = p.pts.length === 1 ? t : Math.max(0, (t - 0.35) / 0.65);
        return (
          <g key={p.id}>
            {p.pts.length > 1 && <polyline points={p.pts.map((q) => `${q.x},${q.y}`).join(" ")} fill="none" stroke="var(--accent)" strokeWidth="1.5" strokeLinejoin="round" opacity={0.55 * (1 - t)} />}
            {ring > 0 && <circle cx={hub.x} cy={hub.y} r={10 + ring * 26} fill="none" stroke="var(--accent-bright)" strokeWidth="1.5" opacity={0.7 * (1 - ring)} />}
            <circle cx={pos.x} cy={pos.y} r={8} fill="var(--accent-bright)" opacity={0.22} />
            <circle cx={pos.x} cy={pos.y} r={3.5} fill="var(--accent)" />
          </g>
        );
      })}
    </g>
  );
}

const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
function along(pts: Pt[], t: number): Pt {
  if (pts.length === 1) return pts[0]!;
  const seg = pts.slice(1).map((b, i) => Math.hypot(b.x - pts[i]!.x, b.y - pts[i]!.y));
  let d = t * seg.reduce((s, x) => s + x, 0);
  for (let i = 0; i < seg.length; i++) {
    if (d <= seg[i]! || i === seg.length - 1) {
      const k = seg[i] ? Math.min(1, d / seg[i]!) : 1;
      return { x: pts[i]!.x + (pts[i + 1]!.x - pts[i]!.x) * k, y: pts[i]!.y + (pts[i + 1]!.y - pts[i]!.y) * k };
    }
    d -= seg[i]!;
  }
  return pts[pts.length - 1]!;
}

const VERB: Record<string, string> = {
  deposit: "Deposited",
  supply: "Supplied",
  repay: "Repaid",
  supplyCollateral: "Added collateral",
  borrow: "Borrowed",
  withdrawCollateral: "Removed collateral",
};

/** One line in plain words, with amounts only where the token's decimals are known. */
function describe(e: Ev, tokens: Feed["tokens"]): string {
  const fmt = (addr: string | undefined, raw: string | undefined) => {
    const m = addr ? tokens[addr.toLowerCase()] : undefined;
    if (!m) return "";
    return raw && raw !== "0" ? `${amount(raw, m.decimals)} ${m.symbol}` : m.symbol;
  };
  const inn = fmt(e.tokenIn, e.amountIn);
  const out = fmt(e.tokenOut, e.amountOut);
  if (e.kind === "swap") return inn && out ? `Swapped ${inn} for ${out}` : "Swap";
  if (e.kind === "withdraw") return out ? `Withdrew ${out}` : "Withdrawal";
  if (e.kind === "borrow" || e.kind === "withdrawCollateral") return `${VERB[e.kind]}${out ? ` ${out}` : ""}`;
  return `${VERB[e.kind] ?? e.kind}${inn ? ` ${inn}` : ""}`;
}

/** Ticker beside the graph: event counts of the last minute per protocol and the event the graph is showing now. */
export function LiveTicker({ names }: { names: Record<string, string> }) {
  const { feed, error, current } = useLive();
  const shown = current && feed ? current : feed?.events[0];
  const total = feed ? Object.values(feed.counts).reduce((s, n) => s + n, 0) : 0;
  const order = feed ? Object.entries(feed.counts).sort((a, b) => b[1] - a[1]) : [];

  return (
    <div className="mt-6 min-h-[96px] max-w-[520px] rounded-lg border border-line bg-card/80 px-4 py-3 backdrop-blur-sm" aria-live="polite">
      {error ? (
        <p className="py-[14px] text-[13px] text-text-2">Live activity could not be read. Retrying.</p>
      ) : !feed ? (
        <div className="space-y-2 py-1" aria-label="Reading live activity">
          <div className="skeleton h-3.5 w-3/4 rounded" />
          <div className="skeleton h-3.5 w-1/2 rounded" />
        </div>
      ) : (
        <>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11.5px] text-text-3">
            <span className="inline-flex items-center gap-1.5 text-text-2">
              <span className="live-dot h-1.5 w-1.5 rounded-full bg-up" aria-hidden /> Live
            </span>
            <span>
              block <Tick value={Number(feed.head).toLocaleString("en-US")} />
            </span>
            <span>
              {total.toLocaleString("en-US")} events in the last {feed.seconds} s
            </span>
          </p>
          <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
            {order.map(([pid, n]) => {
              const name = names[pid] ?? pid;
              const logo = protocolLogo(name);
              return (
                <li key={pid} className="inline-flex items-center gap-1.5 text-[12.5px] text-text-2">
                  {logo && <img src={logo} alt="" width={14} height={14} className="rounded-[3px]" />}
                  {name} <Tick className="font-mono text-text" value={n.toLocaleString("en-US")} />
                </li>
              );
            })}
          </ul>
          {shown && (
            <a
              href={explorerTx(shown.tx)}
              target="_blank"
              rel="noreferrer"
              className="group mt-2 flex items-center gap-2 border-t border-line pt-2 text-[13px] text-text hover:text-accent-ink"
            >
              <span key={`${shown.tx}-${shown.block}`} className="feed-in min-w-0 flex-1 truncate">
                {describe(shown, feed.tokens)} <span className="text-text-3">on {names[shown.protocolId] ?? shown.protocolId}</span>
              </span>
              <span className="shrink-0 font-mono text-[11px] text-text-3">#{Number(shown.block).toLocaleString("en-US")}</span>
              <ExternalLink size={13} strokeWidth={STROKE} className="shrink-0 text-text-3 group-hover:text-accent-ink" aria-label="View transaction" />
            </a>
          )}
        </>
      )}
    </div>
  );
}
