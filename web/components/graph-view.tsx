"use client";

import "@xyflow/react/dist/style.css";
import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  applyNodeChanges,
  Controls,
  Handle,
  Position,
  ReactFlow,
  ViewportPortal,
  type Edge as FlowEdge,
  type EdgeProps,
  type Node as FlowNode,
  type NodeChange,
  type NodeProps,
  type ReactFlowInstance,
  useStore,
} from "@xyflow/react";
import { ArrowDownUp, ArrowRight, ArrowUpRight, MousePointerClick, RotateCcw, X } from "lucide-react";
import { TokenIcon } from "./tokens";
import { STROKE } from "./icons";
import { amount as fmtAmount } from "@/lib/format";

export type GraphData = {
  block: number;
  tokens: Array<{ id: string; address: string; label: string }>;
  positions: Array<{
    id: string;
    protocolId: string;
    label: string;
    protocolName: string;
  }>;
  protocols: Array<{ id: string; name: string; integration: string }>;
  edges: Array<{
    id: string;
    protocolId: string;
    adapterId: string;
    action: string;
    from: string;
    to: string;
    markets: number;
    executable: boolean;
  }>;
  unsupported: number;
};

/** Bright tints that read on the dark stage and as dots on white. Defined in globals.css. */
const PROTOCOL_COLOR: Record<string, string> = {
  "uniswap-v3": "var(--graph-v3)",
  "uniswap-v4": "var(--graph-v4)",
  "morpho-vaults": "var(--graph-vaults)",
  "morpho-blue": "var(--graph-blue)",
  weth: "var(--graph-weth)",
  orbio: "var(--graph-orbio)",
  delta: "var(--graph-delta)",
  priors: "var(--graph-priors)",
  texel: "var(--graph-texel)",
};
const colorOf = (pid: string) => PROTOCOL_COLOR[pid] ?? "var(--graph-other)";

/** The three tokens most routes pass through. They sit in the middle of the swap view. */
const HUBS = ["ETH", "WETH", "USDG"];

type View = "swaps" | "positions";
type Look = { dim: boolean; active: boolean; near: boolean };
type TokenNodeData = { label: string; address: string };
type PosNodeData = { label: string; protocolName: string; protocolId: string };
type SpokeData = {
  /** one colour per protocol on this pair, most markets first; drawn as parallel lines */
  colors: string[];
  state: "base" | "near" | "dim" | "route" | "picked";
  dashed: boolean;
  width: number;
  /** the route runs from target to source, so the moving dot goes backwards */
  reverse: boolean;
  still: boolean;
  /** live events crossing this line right now; forward = source to target */
  pulses: Array<{ id: number; forward: boolean }>;
};
type Pulse = { id: number; key: string; forward: boolean };

const handle = "!h-1 !w-1 !min-h-0 !min-w-0 !border-0 !bg-transparent";
const Centre = () => (
  <>
    <Handle type="target" position={Position.Top} className={handle} style={{ top: "50%", left: "50%" }} />
    <Handle type="source" position={Position.Top} className={handle} style={{ top: "50%", left: "50%" }} />
  </>
);
/**
 * Hover, focus and the drawn route reach the nodes through context, so the node objects React Flow holds never
 * change on hover. Replacing them makes React Flow measure every node again, which hid them all for a frame (the blink).
 */
const LookCtx = createContext<{ look: (id: string) => Look; hub: (id: string) => boolean }>({
  look: () => ({ dim: false, active: false, near: false }),
  hub: () => false,
});
const lookAttrs = (d: Look) => ({
  "data-dim": d.dim || undefined,
  "data-active": d.active || undefined,
  "data-near": d.near || undefined,
});

/** Node sizes are fixed so the ring layout can centre them exactly. */
const TOKEN = { w: 68, h: 60 };
const HUB = { w: 96, h: 84 };
const POS = { w: 184, h: 60 };

/** Labels keep at least ~10.5 px on screen when the map is zoomed out (phones), without growing past 2.4x. */
const zoomSel = (s: { transform: [number, number, number] }) => s.transform[2];
const labelPx = (base: number, zoom: number) => Math.min(base * 2.4, Math.max(base, 10.5 / Math.max(zoom, 0.01)));

function TokenNode({ id, data }: NodeProps<FlowNode<TokenNodeData>>) {
  const ctx = useContext(LookCtx);
  const zoom = useStore(zoomSel);
  const hub = ctx.hub(id);
  const size = hub ? 44 : 30;
  return (
    <div
      className={`gv-node flex flex-col items-center justify-start gap-1.5 ${hub ? "gv-hub" : ""}`}
      style={hub ? { width: HUB.w, height: HUB.h } : { width: TOKEN.w, height: TOKEN.h }}
      {...lookAttrs(ctx.look(id))}
    >
      <Centre />
      <span className="gv-orb relative grid place-items-center rounded-full" style={{ width: size + 10, height: size + 10 }}>
        <TokenIcon symbol={data.label} address={data.address} size={size} />
      </span>
      <span className={`gv-label whitespace-nowrap font-mono leading-none ${hub ? "font-medium" : ""}`} style={{ fontSize: labelPx(hub ? 13 : 11.5, zoom) }}>
        {data.label}
      </span>
    </div>
  );
}

function PosNode({ id, data }: NodeProps<FlowNode<PosNodeData>>) {
  const ctx = useContext(LookCtx);
  const zoom = useStore(zoomSel);
  return (
    <div
      className="gv-node gv-pos grid place-items-center rounded-xl border border-dashed px-3 text-center"
      style={{ width: POS.w, height: POS.h, borderColor: colorOf(data.protocolId) }}
      {...lookAttrs(ctx.look(id))}
    >
      <Centre />
      <span>
        <span className="block font-medium leading-tight text-ink-text" style={{ fontSize: labelPx(14, zoom) }}>{data.label}</span>
        <span className="block font-mono leading-tight" style={{ color: colorOf(data.protocolId), fontSize: labelPx(12, zoom) }}>
          {data.protocolName}
        </span>
      </span>
    </div>
  );
}

function Spoke({ id, sourceX, sourceY, targetX, targetY, data }: EdgeProps<FlowEdge<SpokeData>>) {
  const s = data!;
  const d = `M${sourceX},${sourceY} L${targetX},${targetY}`;
  const hot = s.state === "route" || s.state === "near" || s.state === "picked";
  // parallel lines, one per protocol, spread across the line's normal
  const len = Math.hypot(targetX - sourceX, targetY - sourceY) || 1;
  const nx = -(targetY - sourceY) / len;
  const ny = (targetX - sourceX) / len;
  const k = s.colors.length;
  // lanes sit apart enough that each protocol keeps its own colour instead of blending
  const gap = 3.6;
  const w = k > 1 ? 1.15 : s.width;
  const lane = (i: number) => {
    const o = (i - (k - 1) / 2) * gap;
    return `M${sourceX + nx * o},${sourceY + ny * o} L${targetX + nx * o},${targetY + ny * o}`;
  };
  return (
    <g className="gv-spoke" data-state={s.state}>
      {/* wide invisible stroke so a thin line is easy to point at and tap */}
      <path d={d} fill="none" stroke="transparent" strokeWidth={16} className="gv-hit" aria-hidden />
      {(s.state === "route" || s.state === "picked") && <path d={d} fill="none" stroke="var(--accent-bright)" strokeOpacity="0.3" strokeWidth={10 + k * 2} strokeLinecap="round" />}
      {s.state === "route" ? (
        <path d={d} fill="none" stroke="var(--accent-bright)" strokeWidth={2.5} strokeLinecap="round" className="flow-dash" />
      ) : (
        s.colors.map((c, i) => (
          <path
            key={i}
            d={lane(i)}
            fill="none"
            stroke={c}
            strokeWidth={hot ? w + 0.7 : w}
            strokeDasharray={s.dashed ? "4 4" : undefined}
            strokeLinecap="round"
            className={hot && !s.dashed ? "flow-dash" : undefined}
          />
        ))
      )}
      {s.state === "route" && !s.still && (
        <circle r={4.5} fill="var(--on-accent)" stroke="var(--accent-bright)" strokeWidth={2}>
          <animateMotion dur="1.6s" repeatCount="indefinite" path={d} keyPoints={s.reverse ? "1;0" : "0;1"} keyTimes="0;1" calcMode="linear" />
        </circle>
      )}
      {!s.still &&
        s.pulses.map((p) => (
          <g key={`${id}-${p.id}`}>
            <circle r={3.2} fill="var(--ink-text)" className="gv-pulse">
              <animateMotion dur="1.2s" repeatCount="1" fill="freeze" path={d} keyPoints={p.forward ? "0;1" : "1;0"} keyTimes="0;1" calcMode="linear" />
            </circle>
          </g>
        ))}
    </g>
  );
}

const nodeTypes = { token: TokenNode, pos: PosNode };
const edgeTypes = { spoke: Spoke };

type RouteLeg = {
  edge: {
    adapterId: string;
    protocolId: string;
    tokenIn: string;
    tokenOut: string;
    label: string;
  };
  amountIn: string;
  amountOut: string;
};
type RouteResp = {
  block?: string;
  routes: Array<{
    legs: RouteLeg[];
    amountOut: string;
    ok: boolean;
    error?: string;
  }>;
  reason?: string;
  error?: { message: string };
};

/** Positions are whole pixels so the server render and the browser agree (float strings caused a hydration warning). */
const at = (x: number, y: number, s: { w: number; h: number }) => ({
  x: Math.round(x - s.w / 2),
  y: Math.round(y - s.h / 2),
});

/** Room for the overlays: view switch and protocols on top (two rows on phones), the readout below. */
const FIT_PADDING = { top: "64px", bottom: "60px", left: "20px", right: "20px" } as const;
const FIT_PADDING_NARROW = { top: "108px", bottom: "56px", left: "12px", right: "12px" } as const;

const ringRadius = (n: number) => Math.max(240, (n * 108) / (2 * Math.PI));

/**
 * Radial layout. Swaps: the listed stocks on a ring, ETH, WETH and USDG in the middle, so every pool is a spoke.
 * Positions: every token on the ring and the position nodes (liquidity, vault shares, lending) in the middle.
 */
function layout(data: GraphData, view: View) {
  const pos = new Map<string, { x: number; y: number }>();
  const hubs = HUBS.map((l) => data.tokens.find((t) => t.label === l)).filter((t): t is GraphData["tokens"][number] => !!t);
  const stocks = data.tokens.filter((t) => !HUBS.includes(t.label)).sort((a, b) => a.label.localeCompare(b.label));
  const ring = view === "swaps" ? stocks : [...hubs, ...stocks];
  const R = ringRadius(ring.length);
  ring.forEach((t, i) => {
    const a = -Math.PI / 2 + (i / ring.length) * Math.PI * 2;
    pos.set(t.id, at(R * Math.cos(a), R * Math.sin(a), TOKEN));
  });
  if (view === "swaps") {
    const centre = [
      { x: 0, y: -92 },
      { x: -112, y: 70 },
      { x: 112, y: 70 },
    ];
    hubs.forEach((t, i) => pos.set(t.id, at(centre[i]!.x, centre[i]!.y, HUB)));
    data.positions.forEach((p) => pos.set(p.id, at(0, 0, POS)));
  } else {
    const n = data.positions.length;
    data.positions.forEach((p, i) => {
      const a = -Math.PI / 2 + (i / Math.max(1, n)) * Math.PI * 2;
      const r = n > 1 ? 135 : 0;
      pos.set(p.id, at(r * Math.cos(a), r * Math.sin(a), POS));
    });
  }
  return { pos, R };
}

const pairKey = (a: string, b: string) => [a, b].sort().join("|");
const isPos = (id: string) => id.startsWith("pos:");

/** One entry per protocol, action and status for a token pair: both directions of the same markets read as one link, and a link that runs one way says which. */
function linkGroups(es: GraphData["edges"], focus: string) {
  const m = new Map<string, { key: string; protocolId: string; action: string; executable: boolean; markets: number; out: boolean; in: boolean }>();
  for (const e of es) {
    const key = `${e.protocolId}|${e.action}|${e.executable}`;
    const g = m.get(key) ?? { key, protocolId: e.protocolId, action: e.action, executable: e.executable, markets: 0, out: false, in: false };
    g.markets = Math.max(g.markets, e.markets);
    if (e.from === focus) g.out = true;
    else g.in = true;
    m.set(key, g);
  }
  return [...m.values()].map((g) => ({ ...g, oneWay: g.out && g.in ? null : g.out ? ("out" as const) : ("in" as const) }));
}
const VALID_AMOUNT = /^\d*\.?\d+$/;

export function GraphView({ data }: { data: GraphData }) {
  const [view, setView] = useState<View>("swaps");
  const [focus, setFocus] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [from, setFrom] = useState("USDG");
  const [to, setTo] = useState("TSLA");
  const [amt, setAmt] = useState("100");
  // quotes start once the visitor touches the path finder, so a page view alone reads nothing
  const [armed, setArmed] = useState(false);
  const [route, setRoute] = useState<RouteResp | null>(null);
  const [routing, setRouting] = useState(false);
  const [pick, setPick] = useState(0);
  const [rf, setRf] = useState<ReactFlowInstance | null>(null);
  const [reduced, setReduced] = useState(false);
  const [narrow, setNarrow] = useState(false);
  /** the line the visitor picked, as its pair key "a|b" */
  const [pair, setPair] = useState<string | null>(null);
  const live = useLiveActivity();
  const [pulses, setPulses] = useState<Pulse[]>([]);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const on = () => setReduced(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    setNarrow(mq.matches);
    const on = () => setNarrow(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setFocus(null);
      setPair(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const byId = useMemo(() => new Map(data.tokens.map((t) => [t.id, t])), [data.tokens]);
  const byAddr = useMemo(() => new Map(data.tokens.map((t) => [t.address, t])), [data.tokens]);
  const bySymbol = useMemo(() => new Map(data.tokens.map((t) => [t.label, t])), [data.tokens]);
  const tokenOf = useCallback((a: string) => byAddr.get(a.toLowerCase()), [byAddr]);
  const label = useCallback(
    (id: string) => byId.get(id)?.label ?? data.positions.find((p) => p.id === id)?.label ?? id,
    [byId, data.positions],
  );
  const name = (pid: string) => data.protocols.find((p) => p.id === pid)?.name ?? pid;

  const { pos, R } = useMemo(() => layout(data, view), [data, view]);

  // best quote first; only paths that returned an amount
  const chosen = useMemo(
    () =>
      (route?.routes ?? [])
        .filter((r) => r.ok && BigInt(r.amountOut) > 0n)
        .sort((a, b) => (BigInt(b.amountOut) > BigInt(a.amountOut) ? 1 : BigInt(b.amountOut) < BigInt(a.amountOut) ? -1 : 0)),
    [route],
  );
  /** pair key → the direction the selected route walks it */
  const highlight = useMemo(() => {
    const r = chosen[pick];
    if (!r) return null;
    const m = new Map<string, { from: string; to: string }>();
    for (const l of r.legs) {
      const a = tokenOf(l.edge.tokenIn)?.id;
      const b = tokenOf(l.edge.tokenOut)?.id;
      if (a && b) m.set(pairKey(a, b), { from: a, to: b });
    }
    return m;
  }, [chosen, pick, tokenOf]);

  // a route is drawn on the swap view, where its tokens are
  useEffect(() => {
    if (highlight) setView("swaps");
  }, [highlight]);

  // one line per node pair in the current view; the protocols behind it are listed in the side panel
  const drawn = useMemo(() => {
    const m = new Map<string, { key: string; a: string; b: string; protocols: Set<string>; markets: Map<string, number>; executable: boolean }>();
    for (const e of data.edges) {
      if (hidden.has(e.protocolId)) continue;
      const touchesPos = isPos(e.from) || isPos(e.to);
      if ((view === "swaps") === touchesPos) continue;
      const key = pairKey(e.from, e.to);
      const cur = m.get(key) ?? { key, a: e.from, b: e.to, protocols: new Set<string>(), markets: new Map<string, number>(), executable: false };
      cur.protocols.add(e.protocolId);
      cur.markets.set(e.protocolId, Math.max(cur.markets.get(e.protocolId) ?? 0, e.markets));
      cur.executable ||= e.executable;
      m.set(key, cur);
    }
    return [...m.values()];
  }, [data.edges, hidden, view]);

  // live layer: each poll's events are replayed over the next 10 s as dots running along their line
  const drawnKeys = useMemo(() => new Map(drawn.map((e) => [e.key, e.a])), [drawn]);
  useEffect(() => {
    if (!live.data || reduced) return;
    const nodeOf = (addr: string | undefined, pid: string) => (addr ? `t:${addr.toLowerCase()}` : `pos:${pid}`);
    const evs = live.data.events
      .map((ev) => {
        const a = nodeOf(ev.tokenIn, ev.protocolId);
        const b = ev.tokenOut ? nodeOf(ev.tokenOut, ev.protocolId) : `pos:${ev.protocolId}`;
        const key = pairKey(a, b);
        const src = drawnKeys.get(key);
        return src ? { key, forward: src === a } : null;
      })
      .filter((x): x is { key: string; forward: boolean } => !!x)
      .reverse(); // oldest first
    const pick = evs.length > 14 ? evs.filter((_, i) => i % Math.ceil(evs.length / 14) === 0) : evs;
    const timers: Array<ReturnType<typeof setTimeout>> = [];
    pick.forEach((ev, i) => {
      timers.push(
        setTimeout(() => {
          const id = nextPulseId();
          setPulses((ps) => [...ps.slice(-24), { id, key: ev.key, forward: ev.forward }]);
          timers.push(setTimeout(() => setPulses((ps) => ps.filter((p) => p.id !== id)), 1300));
        }, Math.round((i * 9500) / Math.max(1, pick.length))),
      );
    });
    return () => timers.forEach(clearTimeout);
  }, [live.data, drawnKeys, reduced]);

  const active = focus ?? hover;
  const connected = useMemo(() => {
    if (!active) return null;
    const s = new Set([active]);
    for (const e of drawn) if (e.a === active || e.b === active) s.add(e.a).add(e.b);
    return s;
  }, [active, drawn]);
  const routeNodes = useMemo(() => (highlight && view === "swaps" ? new Set([...highlight.keys()].flatMap((k) => k.split("|"))) : null), [highlight, view]);
  const pairNodes = useMemo(() => (pair ? new Set(pair.split("|")) : null), [pair]);

  const lookCtx = useMemo(
    () => ({
      look: (id: string): Look => ({
        dim: connected ? !connected.has(id) : pairNodes ? !pairNodes.has(id) : routeNodes ? !routeNodes.has(id) : false,
        active: active === id || (!active && !!(pairNodes ?? routeNodes)?.has(id)),
        near: !!connected?.has(id) && active !== id,
      }),
      hub: (id: string) => view === "swaps" && HUBS.includes(byId.get(id)?.label ?? ""),
    }),
    [connected, routeNodes, pairNodes, active, view, byId],
  );

  // React Flow owns the node list after the first render (it adds each node's measured size). A view change only
  // moves nodes, keeping what was measured, so they glide to their new place instead of being rebuilt.
  const [flowNodes, setFlowNodes] = useState<FlowNode[]>(() => [
    ...data.tokens.map((t) => ({ id: t.id, type: "token", position: pos.get(t.id) ?? { x: 0, y: 0 }, data: { label: t.label, address: t.address } })),
    ...data.positions.map((p) => ({
      id: p.id,
      type: "pos",
      hidden: view === "swaps",
      position: pos.get(p.id) ?? { x: 0, y: 0 },
      data: { label: p.label, protocolName: p.protocolName, protocolId: p.protocolId },
    })),
  ]);
  useEffect(() => {
    setFlowNodes((ns) => {
      const moved = ns.some((n) => {
        const q = pos.get(n.id);
        return (q && (q.x !== n.position.x || q.y !== n.position.y)) || (isPos(n.id) && !!n.hidden !== (view === "swaps"));
      });
      if (!moved) return ns;
      return ns.map((n) => ({ ...n, position: pos.get(n.id) ?? n.position, hidden: isPos(n.id) ? view === "swaps" : n.hidden }));
    });
  }, [pos, view]);
  const onNodesChange = useCallback((changes: NodeChange[]) => setFlowNodes((ns) => applyNodeChanges(changes, ns)), []);

  const edges = useMemo<FlowEdge<SpokeData>[]>(
    () =>
      drawn.map((e) => {
        const hl = view === "swaps" ? highlight?.get(e.key) : undefined;
        const near = !!active && (e.a === active || e.b === active);
        const picked = pair === e.key;
        const state: SpokeData["state"] = picked && !active ? "picked" : hl && !active && !pair ? "route" : near ? "near" : active || pair || (highlight && view === "swaps") ? "dim" : "base";
        const order = [...e.markets.entries()].sort((x, y) => y[1] - x[1]).map(([p]) => p);
        const total = [...e.markets.values()].reduce((x, y) => x + y, 0);
        return {
          id: e.key,
          source: e.a,
          target: e.b,
          type: "spoke",
          className: "edge-in",
          zIndex: state === "route" || state === "near" ? 1 : 0,
          data: {
            colors: order.map(colorOf),
            state,
            dashed: !e.executable,
            // more markets on the pair, thicker lines (1 market 1.1 px, 16 or more about 2.3 px)
            width: Math.min(2.4, 1.1 + Math.log2(Math.max(1, total)) * 0.3),
            reverse: !!hl && hl.from === e.b,
            still: reduced,
            pulses: pulses.filter((p) => p.key === e.key).map((p) => ({ id: p.id, forward: p.forward })),
          },
        };
      }),
    [drawn, highlight, active, reduced, pair, view, pulses],
  );

  // re-fit when the view changes so the ring always fills the stage
  const fit = useCallback(
    () => rf?.fitView({ padding: narrow ? FIT_PADDING_NARROW : FIT_PADDING, duration: reduced ? 0 : 500 }),
    [rf, reduced, narrow],
  );
  useEffect(() => {
    if (!rf) return;
    const t = setTimeout(fit, 30);
    return () => clearTimeout(t);
  }, [rf, view, fit]);

  // quote on chain once armed; a short pause lets typing finish
  useEffect(() => {
    if (!armed) return;
    if (from === to || !VALID_AMOUNT.test(amt) || Number(amt) <= 0) {
      setRoute(null);
      return;
    }
    let live = true;
    setRouting(true);
    const t = setTimeout(() => {
      fetch(`/api/v1/routes?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&amount=${encodeURIComponent(amt)}`)
        .then((r) => r.json())
        .then((j: RouteResp) => {
          if (!live) return;
          setPick(0);
          setFocus(null);
          setRoute(j);
        })
        .catch(() => live && setRoute({ routes: [], error: { message: "The chain could not be read. Try again." } }))
        .finally(() => live && setRouting(false));
    }, 400);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [armed, from, to, amt]);
  const requote = () => {
    setArmed(false);
    setTimeout(() => setArmed(true), 0);
  };

  // what the selected node touches, grouped by the node on the other side
  const focusRows = useMemo(() => {
    if (!focus) return [];
    const m = new Map<string, Array<GraphData["edges"][number]>>();
    for (const e of data.edges) {
      if (e.from !== focus && e.to !== focus) continue;
      const other = e.from === focus ? e.to : e.from;
      m.set(other, [...(m.get(other) ?? []), e]);
    }
    return [...m.entries()].sort((a, b) => label(a[0]).localeCompare(label(b[0])));
  }, [focus, data.edges, label]);

  // what the hovered or selected node does, for the readout on the stage
  const readout = useMemo(() => {
    if (!active) return null;
    const ps = new Set<string>();
    let pairs = 0;
    for (const e of drawn)
      if (e.a === active || e.b === active) {
        pairs++;
        e.protocols.forEach((p) => ps.add(p));
      }
    return { id: active, pairs, protocols: [...ps] };
  }, [active, drawn]);

  // USDG and ETH first, then the stocks A to Z
  const symbols = useMemo(
    () =>
      data.tokens
        .map((t) => t.label)
        .filter((l) => l !== "WETH")
        .sort((a, b) => (HUBS.includes(a) || HUBS.includes(b) ? HUBS.indexOf(b) - HUBS.indexOf(a) : 0) || a.localeCompare(b)),
    [data.tokens],
  );
  const toDec = to === "USDG" ? 6 : 18;
  const listed = data.protocols.filter((p) => data.edges.some((e) => e.protocolId === p.id));
  const counts = useMemo(() => {
    const c = { swaps: new Set<string>(), positions: new Set<string>() };
    for (const e of data.edges) (isPos(e.from) || isPos(e.to) ? c.positions : c.swaps).add(pairKey(e.from, e.to));
    return { swaps: c.swaps.size, positions: c.positions.size };
  }, [data.edges]);
  const chips = useMemo(
    () =>
      [...data.tokens].sort(
        (a, b) => (HUBS.includes(a.label) || HUBS.includes(b.label) ? HUBS.indexOf(b.label) - HUBS.indexOf(a.label) : 0) || a.label.localeCompare(b.label),
      ),
    [data.tokens],
  );
  const routeFrom = (sym: string) => {
    const s = sym === "WETH" ? "ETH" : sym;
    setFrom(s);
    if (to === s) setTo(s === "USDG" ? "TSLA" : "USDG");
    setAmt(s === "USDG" ? "100" : s === "ETH" ? "0.1" : "1");
    setArmed(true);
  };

  const fromT = bySymbol.get(from);
  const toT = bySymbol.get(to);
  const ready = from !== to && VALID_AMOUNT.test(amt) && Number(amt) > 0;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
      {/* stage */}
      <LookCtx.Provider value={lookCtx}>
      <div className="gv-stage relative min-w-0 h-[68dvh] min-h-[460px] overflow-hidden rounded-2xl text-ink-text lg:h-[calc(100dvh-250px)] lg:min-h-[540px]">
        <div className="grid-ink pointer-events-none absolute inset-0 opacity-40" aria-hidden />
        {!rf && (
          <div className="absolute inset-0 z-10 grid place-items-center" aria-hidden>
            <div className="relative h-72 w-72">
              {Array.from({ length: 14 }, (_, i) => {
                const a = -Math.PI / 2 + (i / 14) * Math.PI * 2;
                return (
                  <div
                    key={i}
                    className="absolute h-8 w-8 animate-pulse rounded-full bg-ink-3"
                    style={{
                      left: `calc(50% + ${Math.round(Math.cos(a) * 125)}px - 16px)`,
                      top: `calc(50% + ${Math.round(Math.sin(a) * 125)}px - 16px)`,
                    }}
                  />
                );
              })}
            </div>
          </div>
        )}
        <ReactFlow
          nodes={flowNodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onInit={setRf}
          fitView
          fitViewOptions={{ padding: FIT_PADDING }}
          nodesConnectable={false}
          nodesDraggable={false}
          elementsSelectable={false}
          onNodeClick={(_, n) => {
            setPair(null);
            setFocus((f) => (f === n.id ? null : n.id));
          }}
          onEdgeClick={(_, e) => {
            setFocus(null);
            setPair((p) => (p === e.id ? null : e.id));
          }}
          onNodeMouseEnter={(_, n) => setHover(n.id)}
          onNodeMouseLeave={() => setHover(null)}
          onPaneClick={() => {
            setFocus(null);
            setPair(null);
          }}
          minZoom={0.3}
          maxZoom={2.2}
          zoomOnScroll={false}
          preventScrolling={false}
          proOptions={{ hideAttribution: true }}
          className={rf ? "fade-in" : "opacity-0"}
        >
          {/* guide rings in graph space, so they pan and zoom with the tokens */}
          <ViewportPortal>
            <svg
              aria-hidden
              width={R * 2 + 80}
              height={R * 2 + 80}
              className="pointer-events-none absolute"
              style={{ transform: `translate(${-R - 40}px, ${-R - 40}px)`, zIndex: -1 }}
            >
              <circle cx={R + 40} cy={R + 40} r={R} fill="none" stroke="var(--ink-line)" strokeDasharray="2 6" />
              <circle cx={R + 40} cy={R + 40} r={R * 0.5} fill="none" stroke="var(--ink-line)" strokeOpacity="0.6" />
            </svg>
          </ViewportPortal>
          <Controls showInteractive={false} position="bottom-right" />
        </ReactFlow>

        {/* top overlay: what the graph shows, and which protocols */}
        <div className="pointer-events-none absolute inset-x-3 top-3 flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div role="group" aria-label="What the graph shows" className="pointer-events-auto inline-flex shrink-0 self-start rounded-lg border border-ink-line bg-ink-2/90 p-1 text-[13px]">
            {(["swaps", "positions"] as const).map((v) => (
              <button
                key={v}
                onClick={() => {
                  setView(v);
                  setFocus(null);
                  setPair(null);
                }}
                aria-pressed={view === v}
                className={`flex min-h-8 items-center gap-1.5 rounded-md px-3 transition-colors duration-150 ${view === v ? "bg-ink-text text-ink" : "text-ink-text-2 hover:text-ink-text"}`}
              >
                {v === "swaps" ? "Swaps" : "Positions"}
                <span className="num text-[11px] opacity-70">{counts[v]}</span>
              </button>
            ))}
          </div>
          <div role="group" aria-label="Protocols" className="scroll-x pointer-events-auto -mx-3 flex min-w-0 gap-1.5 overflow-x-auto px-3 text-[12px] sm:mx-0 sm:flex-wrap sm:justify-end sm:overflow-visible sm:px-0">
            {listed.map((p) => {
              const off = hidden.has(p.id);
              return (
                <button
                  key={p.id}
                  onClick={() => setHidden((h) => (h.has(p.id) ? new Set([...h].filter((x) => x !== p.id)) : new Set([...h, p.id])))}
                  aria-pressed={!off}
                  title={off ? `Show ${p.name}` : `Hide ${p.name}`}
                  className={`flex min-h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 transition-colors duration-150 ${off ? "border-ink-line bg-ink/60 text-ink-text-2/60 line-through" : "border-ink-line bg-ink-2/90 text-ink-text hover:bg-ink-3"}`}
                >
                  <span className="h-2 w-2 rounded-full" style={{ background: off ? "var(--ink-line)" : colorOf(p.id) }} />
                  {p.name}
                </button>
              );
            })}
          </div>
        </div>

        {/* bottom overlay: what is under the pointer, or how to read the lines */}
        <div className="pointer-events-none absolute bottom-3 left-3 right-16 flex items-end">
          {readout ? (
            <div key={readout.id} className="fade-in rounded-lg border border-ink-line bg-ink-2/95 px-3 py-2">
              <p className="flex items-center gap-2 text-[14px] font-medium">
                {!isPos(readout.id) && <TokenIcon symbol={label(readout.id)} address={byId.get(readout.id)?.address} size={18} />}
                {label(readout.id)}
                <span className="num text-[12px] font-normal text-ink-text-2">
                  {readout.pairs} {readout.pairs === 1 ? "link" : "links"}
                </span>
              </p>
              {readout.protocols.length > 0 && (
                <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] text-ink-text-2">
                  {readout.protocols.map((p) => (
                    <span key={p} className="inline-flex items-center gap-1.5">
                      <span className="h-1.5 w-1.5 rounded-full" style={{ background: colorOf(p) }} />
                      {name(p)}
                    </span>
                  ))}
                </p>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-ink-line bg-ink-2/90 px-3 py-2 text-[11.5px] text-ink-text-2">
              <LiveStatus live={live} />
              <span className="hidden items-center gap-1.5 sm:flex">
                <MousePointerClick size={13} strokeWidth={STROKE} aria-hidden /> Tap a token or a line for details
              </span>
              <span className="flex items-center gap-1.5">
                <svg width="18" height="2" aria-hidden>
                  <line x1="0" y1="1" x2="18" y2="1" stroke="var(--ink-text)" strokeWidth="2" />
                </svg>
                Executable
              </span>
              <span className="flex items-center gap-1.5">
                <svg width="18" height="2" aria-hidden>
                  <line x1="0" y1="1" x2="18" y2="1" stroke="var(--ink-text)" strokeWidth="2" strokeDasharray="4 3" />
                </svg>
                Read only
              </span>
            </div>
          )}
        </div>
        <button
          onClick={fit}
          aria-label="Reset the view"
          title="Reset the view"
          className="absolute bottom-[86px] right-[15px] grid h-[27px] w-[27px] place-items-center rounded-md border border-ink-line bg-ink-2 text-ink-text-2 transition-colors hover:bg-ink-3 hover:text-ink-text"
        >
          <RotateCcw size={13} strokeWidth={STROKE} aria-hidden />
        </button>
      </div>

      </LookCtx.Provider>

      {/* side panel */}
      <aside className="min-w-0 space-y-4 lg:sticky lg:top-20 lg:self-start">
        <div className="rounded-2xl border border-line bg-card p-4">
          <div className="mb-3 flex items-center justify-between">
            <p className="eyebrow">Find a path</p>
            <span className="text-[12px] text-text-3">Priced on chain, wallet not needed</span>
          </div>

          <div className="rounded-xl border border-line bg-bg p-3">
            <div className="flex items-center justify-between text-[12px] text-text-3">
              <span>You put in</span>
            </div>
            <div className="mt-1.5 flex items-center gap-2">
              <input
                value={amt}
                onChange={(e) => {
                  setAmt(e.target.value.replace(/[^0-9.]/g, ""));
                  setArmed(true);
                }}
                inputMode="decimal"
                aria-label={`Amount of ${from}`}
                className="num h-10 min-w-0 flex-1 bg-transparent text-[22px] tracking-tight text-text focus:outline-none"
              />
              <TokenSelect value={from} options={symbols} token={fromT} label="From" onChange={(v) => { setFrom(v); setArmed(true); }} />
            </div>
          </div>
          <div className="relative z-10 -my-2.5 flex justify-center">
            <button
              type="button"
              onClick={() => {
                setFrom(to);
                setTo(from);
                setArmed(true);
              }}
              aria-label="Swap from and to"
              title="Swap from and to"
              className="grid h-9 w-9 place-items-center rounded-lg border border-line bg-card text-text-2 shadow-[var(--shadow-sm)] transition-[color,transform] duration-200 hover:rotate-180 hover:text-text"
            >
              <ArrowDownUp size={15} strokeWidth={STROKE} aria-hidden />
            </button>
          </div>
          <div className="rounded-xl border border-line bg-bg p-3">
            <div className="text-[12px] text-text-3">You receive</div>
            <div className="mt-1.5 flex items-center gap-2">
              <span className={`num h-10 min-w-0 flex-1 truncate text-[22px] leading-10 tracking-tight ${chosen[pick] && !routing ? "text-text" : "text-text-3"}`}>
                {routing ? <span className="skeleton inline-block h-6 w-28 rounded align-middle" /> : chosen[pick] ? fmtAmount(chosen[pick]!.amountOut, toDec) : "0"}
              </span>
              <TokenSelect value={to} options={symbols} token={toT} label="To" onChange={(v) => { setTo(v); setArmed(true); }} />
            </div>
          </div>

          {!armed && (
            <button onClick={() => setArmed(true)} disabled={!ready} className="btn btn-primary btn-sm mt-3 w-full">
              {from === to ? "Pick two different tokens" : "Find paths"}
            </button>
          )}

          {armed && (
            <div className="mt-3" aria-live="polite">
              {!ready ? (
                <p className="text-[13px] text-text-2">{from === to ? "Pick two different tokens." : "Enter an amount."}</p>
              ) : routing && !route ? (
                <div className="space-y-2" aria-hidden>
                  <div className="skeleton h-12 rounded-lg" />
                  <div className="skeleton h-12 rounded-lg opacity-60" />
                </div>
              ) : route?.error ? (
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[13px] text-down">{route.error.message}</p>
                  <button onClick={requote} className="btn btn-secondary btn-sm shrink-0">
                    Try again
                  </button>
                </div>
              ) : route && chosen.length === 0 ? (
                <p className="text-[13px] text-text-2">{route.reason ?? "No path returned a quote right now."}</p>
              ) : route ? (
                <div className={routing ? "opacity-60 transition-opacity" : "transition-opacity"}>
                  <p className="eyebrow mb-1.5">
                    {chosen.length} {chosen.length === 1 ? "path" : "paths"} · tap one to draw it
                  </p>
                  <ul className="space-y-1.5">
                    {chosen.slice(0, 5).map((r, i) => {
                      const hops = [r.legs[0]?.edge.tokenIn, ...r.legs.map((l) => l.edge.tokenOut)].map((a) => (a ? tokenOf(a) : undefined));
                      const on = pick === i;
                      return (
                        <li key={i}>
                          <button
                            onClick={() => setPick(i)}
                            aria-pressed={on}
                            className={`w-full rounded-lg border px-3 py-2 text-left transition-colors duration-150 ${on ? "border-accent bg-accent-tint" : "border-line hover:bg-raised"}`}
                          >
                            <span className="flex items-center justify-between gap-2">
                              <span className="flex min-w-0 items-center gap-1">
                                {hops.map((t, j) => (
                                  <Fragment key={j}>
                                    {j > 0 && <ArrowRight size={11} strokeWidth={STROKE} className="shrink-0 text-text-3" aria-hidden />}
                                    <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[12px]">
                                      {t && <TokenIcon symbol={t.label} address={t.address} size={16} />}
                                      <span className={j > 0 && j < hops.length - 1 ? "hidden sm:inline" : ""}>{t?.label ?? "?"}</span>
                                    </span>
                                  </Fragment>
                                ))}
                              </span>
                              <span className={`num shrink-0 text-[13.5px] ${on ? "text-accent-ink" : ""}`}>{fmtAmount(r.amountOut, toDec)}</span>
                            </span>
                            <span className="mt-1 flex items-center gap-2 text-[11.5px] text-text-3">
                              <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
                                {r.legs.map((l, j) => (
                                  <span key={j} className="inline-flex items-center gap-1">
                                    <span className="h-1.5 w-1.5 rounded-full" style={{ background: colorOf(l.edge.protocolId) }} />
                                    {l.edge.label.replace(/^\w+ (on|into|from) /, "") || name(l.edge.protocolId)}
                                  </span>
                                ))}
                              </span>
                              {i === 0 && <span className="ml-auto shrink-0 rounded bg-up/10 px-1.5 font-medium text-up">Best</span>}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  <p className="mt-2 flex items-center justify-between gap-2 font-mono text-[11.5px] text-text-3">
                    <span>Block {Number(route.block).toLocaleString("en-US")}</span>
                    <button onClick={requote} className="inline-flex items-center gap-1 hover:text-text">
                      <RotateCcw size={11} strokeWidth={STROKE} aria-hidden /> Quote again
                    </button>
                  </p>
                  <Link href={`/composer?from=${from}&to=${to}&amount=${amt}`} className="btn btn-dark btn-sm mt-3 w-full">
                    Build this in the composer <ArrowRight size={13} strokeWidth={STROKE} className="arrow" aria-hidden />
                  </Link>
                </div>
              ) : null}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-line bg-card p-4">
          {pair ? (
            <PairPanel
              pairKey={pair}
              label={label}
              token={(id) => byId.get(id)}
              onClose={() => setPair(null)}
              onRoute={(a, b) => {
                const sa = label(a) === "WETH" ? "ETH" : label(a);
                const sb = label(b) === "WETH" ? "ETH" : label(b);
                if (!symbols.includes(sa) || !symbols.includes(sb) || sa === sb) return;
                setFrom(sa);
                setTo(sb);
                setAmt(sa === "USDG" ? "100" : sa === "ETH" ? "0.1" : "1");
                setPair(null);
                setArmed(true);
              }}
            />
          ) : !focus ? (
            <>
              <p className="eyebrow mb-2.5">Inspect a token</p>
              <div className="flex flex-wrap gap-1.5">
                {chips.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => setFocus(t.id)}
                    onMouseEnter={() => setHover(t.id)}
                    onMouseLeave={() => setHover(null)}
                    className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-line py-1 pl-1 pr-2.5 font-mono text-[12px] transition-colors hover:border-accent hover:bg-accent-tint"
                  >
                    <TokenIcon symbol={t.label} address={t.address} size={20} />
                    {t.label}
                  </button>
                ))}
              </div>
              <p className="mt-2.5 text-[12px] text-text-3">Or tap a token on the map.</p>
            </>
          ) : (
            <div key={focus} className="fade-in">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  {!isPos(focus) && <TokenIcon symbol={label(focus)} address={byId.get(focus)?.address} size={34} />}
                  <div>
                    <p className="text-[16px] font-medium leading-tight">{label(focus)}</p>
                    <p className="num text-[12px] text-text-3">
                      {focusRows.length} {focusRows.length === 1 ? "link" : "links"} · {new Set(focusRows.flatMap(([, es]) => es.map((e) => e.protocolId))).size} protocols
                    </p>
                  </div>
                </div>
                <button onClick={() => setFocus(null)} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-md text-text-3 transition-colors hover:bg-raised hover:text-text">
                  <X size={15} strokeWidth={STROKE} aria-hidden />
                </button>
              </div>
              {!isPos(focus) && symbols.includes(label(focus) === "WETH" ? "ETH" : label(focus)) && (
                <button onClick={() => routeFrom(label(focus))} className="btn btn-secondary btn-sm mt-3 w-full">
                  Find paths from {label(focus) === "WETH" ? "ETH" : label(focus)}
                </button>
              )}
              <ul className="panel-scroll mt-3 max-h-[300px] space-y-1 overflow-auto text-[13px]">
                {focusRows.length === 0 && <li className="text-text-2">No indexed market uses this token yet.</li>}
                {focusRows.map(([other, es]) => {
                  const ot = byId.get(other);
                  return (
                    <li key={other} className="rounded-lg px-2 py-1.5 transition-colors hover:bg-raised" onMouseEnter={() => setHover(other)} onMouseLeave={() => setHover(null)}>
                      <p className="flex items-center justify-between gap-2 font-medium">
                        <span className="flex items-center gap-2">
                          {ot && <TokenIcon symbol={ot.label} address={ot.address} size={18} />}
                          {isPos(other) ? `${data.positions.find((p) => p.id === other)?.protocolName ?? ""} ${label(other).toLowerCase()}`.trim() : label(other)}
                        </span>
                        <button
                          onClick={() => {
                            setHover(null);
                            setFocus(null);
                            setPair(pairKey(focus, other));
                          }}
                          className="text-[12px] font-normal text-text-3 underline decoration-line-strong underline-offset-2 hover:text-text"
                        >
                          Markets
                        </button>
                      </p>
                      <p className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 pl-[26px] text-[12px] text-text-3">
                        {linkGroups(es, focus).map((g) => (
                          <Link key={g.key} href={`/explorer/${g.protocolId}`} className="inline-flex items-center gap-1.5 hover:text-text">
                            <span className="h-1.5 w-1.5 rounded-full" style={{ background: colorOf(g.protocolId) }} />
                            {name(g.protocolId)} · {g.action}
                            {g.markets > 1 && ` · ${g.markets} markets`}
                            {g.oneWay && !isPos(other) && ` · ${g.oneWay === "out" ? `${label(focus)} to ${label(other)}` : `${label(other)} to ${label(focus)}`} only`}
                            {!g.executable && " · read only"}
                          </Link>
                        ))}
                      </p>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>

        <p className="px-1 text-[12px] text-text-3">
          {data.unsupported} further markets are tracked, waiting for an adapter that can act on them. The whole map is available as JSON at{" "}
          <Link href="/api/v1/graph" className="font-mono underline decoration-line-strong underline-offset-2 hover:text-text">
            /api/v1/graph
          </Link>
          .
        </p>
      </aside>
    </div>
  );
}

/** A native select with the token's logo, so it stays accessible and works on phones. */
function TokenSelect({
  value,
  options,
  token,
  label,
  onChange,
}: {
  value: string;
  options: string[];
  token?: { label: string; address: string };
  label: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="relative inline-flex shrink-0 items-center">
      <span className="sr-only">{label}</span>
      <span className="pointer-events-none absolute left-1.5">
        <TokenIcon symbol={value} address={token?.address} size={22} />
      </span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 cursor-pointer appearance-none rounded-full border border-line-strong bg-card py-0 pl-9 pr-7 font-mono text-[13.5px] text-text transition-colors hover:bg-raised focus:border-accent focus:outline-none"
      >
        {options.map((s) => (
          <option key={s}>{s}</option>
        ))}
      </select>
      <svg className="pointer-events-none absolute right-2.5 text-text-3" width="10" height="10" viewBox="0 0 10 10" aria-hidden>
        <path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    </label>
  );
}

/** Unique even across a hot reload of this module, which resets plain counters while old dots are still on screen. */
let pulseSeq = 0;
const nextPulseId = () => Date.now() * 1000 + (pulseSeq++ % 1000);

type ActivityResp = {
  head: string;
  seconds: number;
  events: Array<{ protocolId: string; kind: string; tokenIn: string; tokenOut?: string; tx: string }>;
};
type Live = { data: ActivityResp | null; failed: boolean };

/** One poll of the live feed every 10 s while the tab is visible; the server shares one chain read between visitors. */
function useLiveActivity(): Live {
  const [state, setState] = useState<Live>({ data: null, failed: false });
  useEffect(() => {
    let stop = false;
    let t: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (document.visibilityState === "visible") {
        try {
          const r = await fetch("/api/v1/activity");
          if (!r.ok) throw new Error(String(r.status));
          const j = (await r.json()) as ActivityResp;
          if (!stop) setState({ data: j, failed: false });
        } catch {
          if (!stop) setState((s) => ({ data: s.data, failed: true }));
        }
      }
      if (!stop) t = setTimeout(tick, 10_000);
    };
    void tick();
    const onVis = () => {
      if (document.visibilityState === "visible") {
        clearTimeout(t);
        void tick();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      stop = true;
      clearTimeout(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);
  return state;
}

function LiveStatus({ live }: { live: Live }) {
  if (!live.data && !live.failed) {
    return <span className="skeleton inline-block h-3 w-28 rounded" aria-hidden />;
  }
  if (live.failed || !live.data) {
    return <span className="flex items-center gap-1.5">Live feed paused, retrying</span>;
  }
  const n = live.data.events.length;
  return (
    <span className="flex items-center gap-1.5 text-ink-text" title={`Events in indexed markets up to block ${Number(live.data.head).toLocaleString("en-US")}`}>
      <span className="live-dot h-1.5 w-1.5 rounded-full bg-up" aria-hidden />
      Live · <span className="num">{n}</span> {n === 1 ? "event" : "events"} in <span className="num">{live.data.seconds}</span>s
    </span>
  );
}

type PairResp = {
  indexedAtBlock?: number;
  markets?: Array<{
    id: string;
    protocolId: string;
    protocolName: string;
    name: string;
    executable: boolean;
    link: string;
    facts: Array<{ label: string; value: string }>;
  }>;
  error?: { message: string };
};

/** What one line of the map stands for: every market on the pair, read on the server at the newest indexed block. */
function PairPanel({
  pairKey: key,
  label,
  token,
  onClose,
  onRoute,
}: {
  pairKey: string;
  label: (id: string) => string;
  token: (id: string) => { label: string; address: string } | undefined;
  onClose: () => void;
  onRoute: (a: string, b: string) => void;
}) {
  const [a, b] = key.split("|") as [string, string];
  const [res, setRes] = useState<PairResp | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    setRes(null);
    fetch(`/api/v1/graph/pair?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`)
      .then(async (r) => {
        const j = (await r.json()) as PairResp;
        if (live) setRes(r.ok ? j : { error: j.error ?? { message: "The markets could not be read. Try again." } });
      })
      .catch(() => live && setRes({ error: { message: "The markets could not be read. Try again." } }));
    return () => {
      live = false;
    };
  }, [a, b, n]);
  const ta = token(a);
  const tb = token(b);
  const swappable = !isPos(a) && !isPos(b);
  return (
    <div key={key} className="fade-in">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="flex -space-x-2">
            {ta && <TokenIcon symbol={ta.label} address={ta.address} size={30} />}
            {tb && <TokenIcon symbol={tb.label} address={tb.address} size={30} />}
          </span>
          <div>
            <p className="text-[16px] font-medium leading-tight">
              {label(a)} <span className="text-text-3">/</span> {label(b)}
            </p>
            <p className="num text-[12px] text-text-3">
              {res?.markets ? `${res.markets.length} ${res.markets.length === 1 ? "market" : "markets"} · block ${Number(res.indexedAtBlock ?? 0).toLocaleString("en-US")}` : "Reading markets"}
            </p>
          </div>
        </div>
        <button onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-md text-text-3 transition-colors hover:bg-raised hover:text-text">
          <X size={15} strokeWidth={STROKE} aria-hidden />
        </button>
      </div>
      {swappable && (
        <button onClick={() => onRoute(a, b)} className="btn btn-secondary btn-sm mt-3 w-full">
          Find paths {label(a) === "WETH" ? "ETH" : label(a)} to {label(b) === "WETH" ? "ETH" : label(b)}
        </button>
      )}
      <div className="panel-scroll mt-3 max-h-[340px] overflow-auto" aria-live="polite">
        {!res ? (
          <div className="space-y-2" aria-hidden>
            <div className="skeleton h-16 rounded-lg" />
            <div className="skeleton h-16 rounded-lg opacity-60" />
          </div>
        ) : res.error ? (
          <div className="flex items-center justify-between gap-2">
            <p className="text-[13px] text-down">{res.error.message}</p>
            <button onClick={() => setN((x) => x + 1)} className="btn btn-secondary btn-sm shrink-0">
              Try again
            </button>
          </div>
        ) : res.markets!.length === 0 ? (
          <p className="text-[13px] text-text-2">No indexed market links these two right now.</p>
        ) : (
          <ul className="space-y-1.5">
            {res.markets!.slice(0, 12).map((m) => (
              <li key={m.id} className="rounded-lg border border-line px-3 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5 text-[13px] font-medium">
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: colorOf(m.protocolId) }} />
                    <span className="truncate">{m.protocolName}</span>
                    {!m.executable && <span className="shrink-0 rounded bg-raised px-1.5 text-[11px] font-normal text-text-3">read only</span>}
                  </span>
                  <a href={m.link} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-0.5 text-[12px] text-text-3 hover:text-text">
                    Contract <ArrowUpRight size={12} strokeWidth={STROKE} aria-hidden />
                  </a>
                </div>
                {m.name && <p className="mt-0.5 truncate text-[12px] text-text-2">{m.name}</p>}
                <dl className="mt-1.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-[12px]">
                  {m.facts.map((f) => (
                    <Fragment key={f.label}>
                      <dt className="text-text-3">{f.label}</dt>
                      <dd className="num truncate text-right" title={f.value}>
                        {f.value}
                      </dd>
                    </Fragment>
                  ))}
                </dl>
              </li>
            ))}
            {res.markets!.length > 12 && <li className="px-1 text-[12px] text-text-3">{res.markets!.length - 12} smaller markets not shown.</li>}
          </ul>
        )}
      </div>
    </div>
  );
}
