"use client";

import "@xyflow/react/dist/style.css";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Background, Controls, Handle, Position, ReactFlow, applyNodeChanges, type NodeChange, type ReactFlowInstance, type Connection, type Edge as FlowEdge, type Node as FlowNode, type NodeProps } from "@xyflow/react";
import { zeroAddress, type Address } from "viem";
import { OFF_LIST_VAULT, decodeShare, isWorkflowVault, encodeShare, fromShareLink, publishWorkflowTx, validateWorkflow, type Issue, type Registry, type WorkflowSpec, type WorkflowStep, IS_TESTNET } from "@netrona/sdk";
import { ProtocolIcon, TokenIcon } from "../tokens";
import { ActionIcon, STROKE } from "../icons";
import { Arrow } from "../brand";
import { BLOCKS, autoTitle, blank, buysTexel, defaultStep, type Held, loadSaved, storeSaved, symbolOf, templates, tokensAlong, type Block, type ComposerData, type Saved } from "./model";
import { Inspector } from "./inspector";
import { Review } from "./review";
import { useWallet } from "../wallet";
import { useTxRunner } from "../tx-runner";
import { ChevronDown, CircleAlert, CircleCheck, Plus, X } from "lucide-react";

export type { ComposerData } from "./model";

type Sel = { kind: "input" } | { kind: "step"; bi: number; si: number } | { kind: "branch"; bi: number } | null;

const ACTION_TITLE: Record<string, string> = Object.fromEntries(BLOCKS.map((b) => [b.action, b.title]));
const stepTitle = (s: WorkflowStep, data: ComposerData) => (buysTexel(s, data) ? "Buy Texel credits" : ACTION_TITLE[s.action] ?? s.action);

function stepSummary(s: WorkflowStep, data: ComposerData): string {
  switch (s.action) {
    case "swap":
      return `to ${symbolOf(s.tokenOut, data)} · ${s.via === "best" ? "best route" : s.via}`;
    case "deposit":
    case "withdraw":
      return data.vaults.find((v) => v.address.toLowerCase() === s.vault.toLowerCase())?.label ?? s.vault.slice(0, 10);
    case "supply":
    case "repay":
      return data.lending.find((m) => m.id.toLowerCase() === s.market.toLowerCase())?.label ?? s.market.slice(0, 10);
    case "addLiquidity":
      return `${data.pools.find((p) => p.id.toLowerCase() === s.market.toLowerCase())?.label ?? s.market.slice(0, 10)} · ${s.range === "full" ? "full range" : `±${s.range}%`}`;
    case "borrow":
      return `${data.lending.find((m) => m.id.toLowerCase() === s.market.toLowerCase())?.label ?? s.market.slice(0, 10)} · ${s.ltvPct}% of max LTV`;
    case "condition":
      return `${s.metric} ${s.op} ${s.value}`;
    case "monitor":
      return s.target;
    case "notify":
      return s.message;
  }
}

const PROTOCOL_NAME: Record<string, string> = { "uniswap-v3": "Uniswap", "uniswap-v4": "Uniswap", "morpho-vaults": "Morpho Vaults", "morpho-blue": "Morpho Blue", orbio: "Orbio", delta: "Delta", priors: "Priors", blend: "Blend", texel: "Texel", longbow: "Longbow" };

/** What a step acts on, for its node: the protocol's logo, or for a best-route swap the token it ends in. */
function stepMark(s: WorkflowStep, data: ComposerData): { protocol?: string; token?: { symbol: string; address: string } } {
  const pid = (addrOrId: string) => (data.markets as Array<{ id: string; address?: string; protocolId: string }>).find((m) => m.id.toLowerCase() === addrOrId.toLowerCase() || m.address?.toLowerCase() === addrOrId.toLowerCase())?.protocolId;
  switch (s.action) {
    case "swap":
      return s.via !== "best" && PROTOCOL_NAME[s.via] ? { protocol: PROTOCOL_NAME[s.via] } : { token: { symbol: symbolOf(s.tokenOut, data), address: s.tokenOut } };
    case "deposit":
    case "withdraw": {
      const id = pid(s.vault);
      return { protocol: id ? PROTOCOL_NAME[id] ?? "ERC-4626" : "ERC-4626" };
    }
    case "supply":
    case "borrow":
    case "repay":
      return { protocol: "Morpho Blue" };
    case "addLiquidity":
      return { protocol: "Uniswap" };
    default:
      return {};
  }
}

type StepNodeData = { action: string; mark: ReturnType<typeof stepMark>; title: string; summary: string; receives: string; auto: boolean; error?: string; warn?: string; selected: boolean; vertical?: boolean };
function StepNode({ data }: NodeProps<FlowNode<StepNodeData>>) {
  return (
    <div className={`node-in w-[230px] rounded-xl border bg-card shadow-[var(--shadow-sm)] ${data.selected ? "border-accent ring-2 ring-accent-tint" : data.error ? "border-down" : "border-line-strong"}`}>
      <Handle type="target" position={data.vertical ? Position.Top : Position.Left} />
      <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-1.5">
        <span className="flex min-w-0 items-center gap-2">
          <ActionIcon action={data.action} size={22} tone={data.auto ? "card" : "accent"} />
          <span className="truncate text-[13px] font-medium">{data.title}</span>
        </span>
        {data.auto ? (
          <span className="rounded bg-raised px-1 py-0.5 font-mono text-[10px] text-text-3">automation</span>
        ) : data.mark.protocol ? (
          <ProtocolIcon name={data.mark.protocol} size={18} />
        ) : data.mark.token ? (
          <TokenIcon symbol={data.mark.token.symbol} address={data.mark.token.address} size={18} />
        ) : (
          <span className="h-1.5 w-1.5 rounded-full bg-accent" />
        )}
      </div>
      <div className="px-3 py-2">
        <p className="truncate text-[12.5px] text-text-2">{data.summary}</p>
        <p className="mt-1 font-mono text-[10.5px] text-text-3">receives {data.receives}</p>
        {data.error && <p className="mt-1.5 text-[11.5px] leading-snug text-down">{data.error}</p>}
        {!data.error && data.warn && <p className="mt-1.5 text-[11.5px] leading-snug text-warn">{data.warn}</p>}
      </div>
      <Handle type="source" position={data.vertical ? Position.Bottom : Position.Right} />
    </div>
  );
}

type IONodeData = { label: string; sub: string; symbol: string; address?: string; selected: boolean; out?: boolean; vertical?: boolean };
function IONode({ data }: NodeProps<FlowNode<IONodeData>>) {
  return (
    <div className={`w-[180px] rounded-xl px-3 py-2.5 ${data.out ? "border border-dashed border-line-strong bg-bg" : "bg-ink text-ink-text"} ${data.selected ? "ring-2 ring-accent" : ""}`}>
      {data.out && <Handle type="target" position={data.vertical ? Position.Top : Position.Left} />}
      <p className={`eyebrow ${data.out ? "" : "!text-ink-text-2"}`}>{data.label}</p>
      <div className="mt-1 flex items-center gap-2">
        <TokenIcon symbol={data.symbol} address={data.address} size={20} />
        <span className="truncate text-[14px] font-medium">{data.sub}</span>
      </div>
      {!data.out && <Handle type="source" position={data.vertical ? Position.Bottom : Position.Right} />}
    </div>
  );
}

const nodeTypes = { step: StepNode, io: IONode };

/**
 * The page is prerendered without a query string, so the first client render must match it. A link (?w=, ?from=, ?template=, ...)
 * is read on the render after hydration: the composer mounts again with the query, which keeps React from a hydration mismatch.
 */
export function Composer({ data }: { data: ComposerData }) {
  const query = useSearchParams();
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  const linked = query.toString() !== "";
  return <ComposerWorkspace key={hydrated && linked ? "linked" : "plain"} data={data} params={hydrated ? query : EMPTY_PARAMS} />;
}

const EMPTY_PARAMS = new URLSearchParams();

function ComposerWorkspace({ data, params }: { data: ComposerData; params: Pick<URLSearchParams, "get"> }) {
  const router = useRouter();
  const { account } = useWallet();
  const publisher = useTxRunner();
  const reg = useMemo(() => ({ markets: data.markets, protocols: [], discovered: [], chainId: 4663, block: data.block, generatedAt: "", stats: {} }) as unknown as Registry, [data]);
  const tpls = useMemo(() => templates(data), [data]);
  const [sel, setSel] = useState<Sel>({ kind: "input" });
  const [activeBranch, setActiveBranch] = useState(0);
  const [saved, setSaved] = useState<Saved[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [planKey, setPlanKey] = useState(0);
  const [showReview, setShowReview] = useState(false);
  const [moved, setMoved] = useState<Record<string, { x: number; y: number }>>({});
  const [ready, setReady] = useState(false);
  const [vertical, setVertical] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const apply = () => {
      setVertical(mq.matches);
      setMoved({});
    };
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);
  const [gallery, setGallery] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const inspectorRef = useRef<HTMLDivElement>(null);

  // Load from link: ?w=<share code> · ?from&to&amount · ?template=<id> · ?protocol=<id> · ?templates=1 opens the gallery.
  // Worked out before the first render, so the canvas never shows an empty workflow first.
  /** Opens a share code. The link's name, description and author are never shown: the site writes the title. */
  const fromCode = (w: string): { wf: WorkflowSpec | null; msg?: string } | null => {
    try {
        const v = validateWorkflow(decodeShare(w), reg, { automation: data.automation });
        // A link may only use curated and partner vaults; the message is the site's own.
        const offList = v.spec?.branches.some((br) => br.steps.some((s) => (s.action === "deposit" || s.action === "withdraw") && !isWorkflowVault(s.vault)));
        if (offList || v.issues.some((i) => i.message === OFF_LIST_VAULT)) return { wf: null, msg: "That link uses a vault that is not on Netrona's curated list. Nothing was loaded." };
        // The link's name, description and author are never shown: the site writes the title from the steps.
        if (v.spec) {
          const safe = fromShareLink(v.spec, reg);
          return { wf: { ...safe, name: autoTitle(safe, data) ?? safe.name }, msg: "Workflow loaded from the link." };
        }
      } catch {
        /* fall through */
      }
    return null;
  };
  const [boot] = useState<{ wf: WorkflowSpec | null; msg?: string }>(() => {
    const w = params.get("w");
    if (w) {
      const got = fromCode(w);
      if (got) return got;
    }
    const fail = w ? "That share link could not be read." : undefined;
    const from = params.get("from");
    const to = params.get("to");
    if (from && to) {
      const f = from.toUpperCase() === "ETH" ? zeroAddress : data.tokens.find((t) => t.symbol.toUpperCase() === from.toUpperCase())?.address;
      const t = to.toUpperCase() === "ETH" ? zeroAddress : data.tokens.find((x) => x.symbol.toUpperCase() === to.toUpperCase())?.address;
      const amount = /^\d+(\.\d+)?$/.test(params.get("amount") ?? "") ? params.get("amount")! : "1";
      if (f && t) return { wf: { ...blank(`${from.toUpperCase()} to ${to.toUpperCase()}`), input: { token: f as Address, amount }, branches: [{ shareBps: 10_000, steps: [{ id: "s1", action: "swap", tokenOut: t as Address, via: "best" }] }] }, msg: fail };
    }
    const byId = tpls.find((x) => x.id === params.get("template"));
    if (byId) return { wf: byId.wf(), msg: fail };
    const p = params.get("protocol");
    // Delta: stake ETH in the Delta vault that holds the most liquidity (a vault takes either of its two tokens; ETH goes in as WETH)
    const deltaVault = p === "delta" ? data.vaults.find((v) => v.delta && !v.minor) : undefined;
    if (deltaVault) return { wf: { ...blank(`ETH into ${deltaVault.label}`), input: { token: zeroAddress, amount: "0.01" }, branches: [{ shareBps: 10_000, steps: [{ id: "s1", action: "deposit", vault: deltaVault.address as Address }] }] }, msg: fail };
    // Priors: lend 25 USDG to its credit pool
    const priorsPool = p === "priors" ? data.vaults.find((v) => v.priors) : undefined;
    const usdgTok = data.tokens.find((x) => x.symbol === "USDG");
    if (priorsPool && usdgTok) return { wf: { ...blank(`USDG into the ${priorsPool.label}`), input: { token: usdgTok.address as Address, amount: "25" }, branches: [{ shareBps: 10_000, steps: [{ id: "s1", action: "deposit", vault: priorsPool.address as Address }] }] }, msg: fail };
    // Longbow: 25 USDG into its largest vault
    const longbow = p === "longbow" ? data.vaults.find((v) => v.longbow && !v.minor) : undefined;
    if (longbow && usdgTok) return { wf: { ...blank(`USDG into ${longbow.label}`), input: { token: usdgTok.address as Address, amount: "25" }, branches: [{ shareBps: 10_000, steps: [{ id: "s1", action: "deposit", vault: longbow.address as Address }] }] }, msg: fail };
    // Blend: 25 USDG into the first listed basket
    const basket = p === "blend" ? data.vaults.find((v) => v.blend) : undefined;
    if (basket && usdgTok) return { wf: { ...blank(`USDG into the ${basket.label}`), input: { token: usdgTok.address as Address, amount: "25" }, branches: [{ shareBps: 10_000, steps: [{ id: "s1", action: "deposit", vault: basket.address as Address }] }] }, msg: fail };
    // Texel: 10 USDG of credits
    const texel = p === "texel" ? data.vaults.find((v) => v.texel) : undefined;
    if (texel && usdgTok) return { wf: { ...blank("Buy Texel credits"), input: { token: usdgTok.address as Address, amount: "10" }, branches: [{ shareBps: 10_000, steps: [{ id: "s1", action: "deposit", vault: texel.address as Address }] }] }, msg: fail };
    // Orbio sells CREDIT for USDG: open that swap, best price (Orbio's book or the Uniswap pools, whichever pays more).
    const credit = p === "orbio" ? data.tokens.find((x) => x.symbol === "CREDIT") : undefined;
    const usdg = data.tokens.find((x) => x.symbol === "USDG");
    if (credit && usdg) return { wf: { ...blank("USDG to CREDIT"), input: { token: usdg.address as Address, amount: "1000" }, branches: [{ shareBps: 10_000, steps: [{ id: "s1", action: "swap", tokenOut: credit.address as Address, via: "best" }] }] }, msg: fail };
    const pick = p === "morpho-blue" ? tpls.find((x) => x.id === "split") : p === "morpho-vaults" ? tpls.find((x) => x.id === "eth-vault") : tpls[0];
    return { wf: pick ? pick.wf() : null, msg: fail };
  });
  const [wf, setWf] = useState<WorkflowSpec>(() => boot.wf ?? blank());
  useEffect(() => {
    setSaved(loadSaved());
    if (boot.msg) flash(boot.msg);
    if (params.get("templates")) setGallery(true);
    setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Short link: ?s=<id> is read from the site's store, then opened like a ?w= link.
  useEffect(() => {
    const id = params.get("s");
    if (!id || params.get("w")) return;
    let live = true;
    fetch(`/api/v1/share/${encodeURIComponent(id)}`)
      .then(async (res) => {
        const body = (await res.json()) as { w?: string };
        if (!live) return;
        const got = res.ok && body.w ? fromCode(body.w) : null;
        if (got?.wf) setWf(got.wf);
        flash(got?.msg ?? (res.status === 404 ? "That short link does not exist or has expired." : "That share link could not be read."));
      })
      .catch(() => live && flash("That share link could not be read. Check your connection and open it again."));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** On narrow screens the inspector sits under the canvas: bring it into view after picking something to edit. */
  const revealInspector = () => {
    if (typeof window === "undefined" || window.innerWidth >= 1024) return;
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setTimeout(() => inspectorRef.current?.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" }), 50);
  };

  const open = (next: WorkflowSpec) => {
    setWf(next);
    setShowReview(false);
    setSel({ kind: "input" });
    setActiveBranch(0);
    setMoved({});
    setGallery(false);
  };

  const flash = (m: string) => {
    setNote(m);
    setTimeout(() => setNote((x) => (x === m ? null : x)), 4000);
  };

  const validation = useMemo(() => validateWorkflow(wf, reg, { automation: data.automation }), [wf, reg, data.automation]);
  const issuesAt = useCallback((path: string) => validation.issues.filter((i) => i.path === path || i.path.startsWith(`${path}.`)), [validation]);

  // A workflow keeps a name that says what it does until the user names it.
  const tplNames = useMemo(() => new Set(["Untitled workflow", ...tpls.map((t) => t.wf().name)]), [tpls]);
  // a workflow from a share link starts with the site's title, so it keeps following the steps until the user names it
  const lastAuto = useRef<string | null>(params.get("w") && boot.wf ? boot.wf.name : null);
  const update = (fn: (w: WorkflowSpec) => WorkflowSpec) => {
    setWf((w) => {
      const next = fn(structuredClone(w));
      const unnamed = tplNames.has(w.name) || w.name === lastAuto.current;
      const changed = JSON.stringify(next.branches) !== JSON.stringify(w.branches) || next.input.token !== w.input.token;
      if (unnamed && next.name === w.name && changed) {
        const n = autoTitle(next, data);
        if (n) {
          next.name = n;
          lastAuto.current = n;
        }
      }
      return next;
    });
    setShowReview(false);
  };

  // Vault shares and Morpho debts of the connected wallet, so Withdraw and Repay start on the right one.
  const [held, setHeld] = useState<Held>({ vaults: [], debts: [] });
  useEffect(() => {
    if (!account) return setHeld({ vaults: [], debts: [] });
    let live = true;
    fetch(`/api/v1/positions/${account}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { positions?: Array<{ kind: string; marketId?: string; debt?: string }> } | null) => {
        if (!live || !j?.positions) return;
        const vaults = j.positions.filter((p) => p.kind === "vault").map((p) => data.markets.find((m) => (m as { id: string }).id === p.marketId) as { address?: string } | undefined).map((m) => m?.address ?? "").filter(Boolean);
        const debts = j.positions.filter((p) => p.kind === "lending-borrow" && BigInt(p.debt ?? "0") > 0n).map((p) => p.marketId!);
        setHeld({ vaults, debts });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [account, data.markets]);

  const addBlock = (action: Block, bi = activeBranch) => {
    update((w) => {
      const b = w.branches[bi] ?? w.branches[0]!;
      const along = tokensAlong(w, w.branches.indexOf(b), data);
      if (b.steps.length >= 8) return w;
      b.steps.push(defaultStep(action, along[along.length - 1]!, data, held));
      setSel({ kind: "step", bi: w.branches.indexOf(b), si: b.steps.length - 1 });
      return w;
    });
    revealInspector();
  };

  const onConnect = (c: Connection) => {
    // Drag a connection onto a block to put it right after the source (or first, when the source is the input).
    const tgt = parseNode(c.target);
    const src = parseNode(c.source);
    if (!tgt || tgt.kind !== "step") return;
    update((w) => {
      const step = w.branches[tgt.bi]!.steps.splice(tgt.si, 1)[0]!;
      if (src?.kind === "step") {
        const b = w.branches[src.bi]!;
        const at = src.bi === tgt.bi && tgt.si < src.si ? src.si : src.si + 1;
        b.steps.splice(at, 0, step);
      } else {
        w.branches[tgt.bi]!.steps.unshift(step);
      }
      return w;
    });
  };

  // ------------------------------------------------------------------ canvas
  const { nodes, edges } = useMemo(() => {
    const nodes: FlowNode[] = [];
    const edges: FlowEdge[] = [];
    // Left to right on wide screens; top to bottom on phones, one column per branch.
    const rowH = 170;
    const top = -((wf.branches.length - 1) * rowH) / 2;
    const colW = 250;
    const left = -((wf.branches.length - 1) * colW) / 2;
    const stepAt = (bi: number, si: number) => (vertical ? { x: left + bi * colW, y: 130 + si * 130 } : { x: 260 + si * 270, y: top + bi * rowH - 20 });
    const outAt = (bi: number, n: number) => (vertical ? { x: left + bi * colW + 25, y: 130 + Math.max(1, n) * 130 } : { x: 260 + Math.max(1, n) * 270, y: top + bi * rowH - 10 });
    const inSym = symbolOf(wf.input.token, data);
    nodes.push({ id: "input", type: "io", position: moved.input ?? (vertical ? { x: 25, y: 0 } : { x: 0, y: -30 }), data: { vertical, label: "Input", sub: `${wf.input.amount} ${inSym}`, symbol: inSym, address: wf.input.token, selected: sel?.kind === "input" } });
    wf.branches.forEach((b, bi) => {
      const along = tokensAlong(wf, bi, data);
      let prev = "input";
      b.steps.forEach((s, si) => {
        const id = `b${bi}-${s.id}`;
        const path = `branches.${bi}.steps.${si}`;
        const iss = issuesAt(path);
        nodes.push({
          id,
          type: "step",
          position: moved[id] ?? stepAt(bi, si),
          data: {
            vertical,
            action: s.action,
            mark: stepMark(s, data),
            title: stepTitle(s, data),
            summary: stepSummary(s, data),
            receives: symbolOf(along[si]!, data),
            auto: s.action === "monitor" || s.action === "notify" || s.action === "condition",
            error: iss.find((i) => i.level === "error")?.message,
            warn: iss.find((i) => i.level === "warning")?.message,
            selected: sel?.kind === "step" && sel.bi === bi && sel.si === si,
          },
        });
        edges.push({ id: `${prev}->${id}`, source: prev, target: id, className: "edge-in", animated: true, label: si === 0 && wf.branches.length > 1 ? `${b.shareBps / 100}%` : undefined, style: { stroke: "var(--accent)", strokeWidth: 1.6 } });
        prev = id;
      });
      const outId = `out${bi}`;
      const fin = along[along.length - 1]!;
      const texelEnd = b.steps.some((s) => buysTexel(s, data));
      nodes.push({ id: outId, type: "io", position: moved[outId] ?? outAt(bi, b.steps.length), data: { vertical, label: wf.branches.length > 1 ? `Result ${bi + 1}` : "Result", sub: texelEnd ? "Texel credits" : symbolOf(fin, data), symbol: texelEnd ? "TEXEL" : symbolOf(fin, data), address: fin, selected: false, out: true } });
      edges.push({ id: `${prev}->${outId}`, source: prev, target: outId, className: "edge-in", style: { stroke: "var(--line-strong)", strokeDasharray: "4 4" } });
    });
    return { nodes, edges };
  }, [wf, data, sel, issuesAt, moved, vertical]);

  // React Flow needs its own copy of the nodes to follow the pointer while a node is dragged: drag positions are
  // applied here every frame, and only the final position is kept in `moved` (on drop). Without this the node stood
  // still during a drag and jumped on release.
  const [flowNodes, setFlowNodes] = useState<FlowNode[]>(nodes);
  useEffect(() => setFlowNodes(nodes), [nodes]);
  const onNodesChange = useCallback((changes: NodeChange[]) => setFlowNodes((ns) => applyNodeChanges(changes, ns)), []);

  // Keep every step in view when steps are added or removed.
  const [rf, setRf] = useState<ReactFlowInstance | null>(null);
  useEffect(() => {
    if (!rf) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // Two frames: the new positions (a layout switch to vertical on a phone) reach the canvas a render after this effect.
    let id = requestAnimationFrame(() => {
      id = requestAnimationFrame(() => rf.fitView({ padding: vertical ? 0.3 : 0.2, maxZoom: 1, duration: reduce ? 0 : 300 }));
    });
    return () => cancelAnimationFrame(id);
  }, [rf, nodes.length, vertical]);

  function parseNode(id: string | null): Sel {
    if (!id) return null;
    if (id === "input") return { kind: "input" };
    const m = /^b(\d+)-(.+)$/.exec(id);
    if (!m) return null;
    const bi = Number(m[1]);
    const si = wf.branches[bi]?.steps.findIndex((s) => s.id === m[2]) ?? -1;
    return si >= 0 ? { kind: "step", bi, si } : null;
  }

  // ----------------------------------------------------------------- file ops
  const save = () => {
    const list = loadSaved();
    const key = `${wf.name}`;
    const next = [{ key, savedAt: new Date().toISOString(), wf: { ...wf, meta: { ...wf.meta, version: (wf.meta.version ?? 1) + (list.some((s) => s.key === key) ? 1 : 0) } } }, ...list.filter((s) => s.key !== key)];
    storeSaved(next);
    setSaved(next);
    flash(`Saved in this browser as "${wf.name}".`);
  };
  const duplicate = () => {
    update((w) => ({ ...w, name: `${w.name} (copy)`.slice(0, 80), meta: { ...w.meta, version: 1 } }));
    flash("Duplicated. Save to keep the copy.");
  };
  const exportJson = () => {
    const blob = new Blob([JSON.stringify(wf, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${wf.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase() || "workflow"}.netrona.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const importJson = async (f: File) => {
    try {
      const v = validateWorkflow(JSON.parse(await f.text()), reg, { automation: data.automation });
      if (!v.spec) throw new Error(v.issues[0]?.message ?? "Not a Netrona workflow.");
      setWf(v.spec);
      setShowReview(false);
      flash(`Imported "${v.spec.name}".`);
    } catch (e) {
      flash(`Import failed: ${(e as Error).message}`);
    }
  };
  const share = async () => {
    let url = `${location.origin}/composer?w=${encodeShare(wf)}`;
    if (data.shortShare) {
      // short link kept by the site; the full link is the fallback when the store cannot be reached
      try {
        const res = await fetch("/api/v1/share", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ w: encodeShare(wf) }) });
        const body = (await res.json()) as { id?: string };
        if (res.ok && body.id) url = `${location.origin}/composer?s=${body.id}`;
      } catch {
        /* keep the full link */
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      flash("Share link copied. It holds the workflow, never a signature.");
    } catch {
      prompt("Copy this link", url);
    }
  };

  const publish = async () => {
    if (!data.registry) return;
    if (!validation.ok) return flash("Fix the errors first: only workflows that validate are listed.");
    if (!account) return flash("Connect a wallet to publish. The listing is signed by your address.");
    const forkOf = Number(params.get("fork") ?? 0) || 0;
    flash("Confirm the publish transaction in your wallet.");
    const ok = await publisher.run([{ label: `Publish "${wf.name}"`, ...publishWorkflowTx({ registry: data.registry } as never, wf, forkOf) }]);
    flash(ok ? "Published. It shows in the marketplace within a few seconds." : "Publishing did not go through. Nothing was listed.");
  };

  const errors = validation.issues.filter((i) => i.level === "error");
  const warnings = validation.issues.filter((i) => i.level === "warning");
  const stepCount = wf.branches.reduce((n, b) => n + b.steps.length, 0);
  const palette = BLOCKS.filter((b) => !(IS_TESTNET && (b.action === "swap" || b.action === "supply" || b.action === "borrow" || b.action === "repay" || b.action === "addLiquidity")) && (data.automation || b.group !== "Automation"));
  const hintFor = (b: (typeof BLOCKS)[number]) => (data.v4 ? b.hint : b.hint.replace("Uniswap V3, V4 and Orbio", "Uniswap V3 and Orbio").replace("Uniswap V3 or V4", "Uniswap V3"));
  const fileActions: MenuAction[] = [
    { label: "Save in this browser", hint: "Kept under its name on this device", run: save },
    { label: "Duplicate", run: duplicate },
    { label: "Copy share link", hint: "The link holds the workflow, never a signature", run: share },
    { label: "Export JSON", run: exportJson },
    { label: "Import JSON", run: () => fileRef.current?.click() },
    ...(data.registry ? [{ label: "Publish to the marketplace", hint: "Signed by your wallet", run: publish }] : []),
    ...(data.canAutomate ? [{ label: "Automate", hint: "Run it on a schedule within limits you set", run: () => router.push(`/automation?w=${encodeShare(wf)}`) }] : []),
  ];
  const simulate = () => {
    setPlanKey((k) => k + 1);
    setShowReview(true);
  };
  const blocked = errors.length > 0 ? `Fix ${errors.length === 1 ? "1 issue" : `${errors.length} issues`} to simulate` : null;

  /** Select the step or branch an issue points at and bring it into view. */
  const focusPath = (path: string) => {
    const m = /^branches\.(\d+)(?:\.steps\.(\d+))?/.exec(path);
    if (!m) return setSel({ kind: "input" });
    const bi = Number(m[1]);
    setActiveBranch(bi);
    if (m[2] === undefined) return setSel({ kind: "branch", bi });
    const si = Number(m[2]);
    setSel({ kind: "step", bi, si });
    const id = `b${bi}-${wf.branches[bi]?.steps[si]?.id}`;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    rf?.fitView({ nodes: [{ id }], maxZoom: 1, padding: 1.2, duration: reduce ? 0 : 300 });
    revealInspector();
  };
  const stepIssue = (bi: number, si: number) => {
    const iss = issuesAt(`branches.${bi}.steps.${si}`);
    return iss.some((i) => i.level === "error") ? "error" : iss.length ? "warning" : null;
  };

  return (
    <div className="flex flex-col lg:h-[calc(100dvh-57px)] lg:overflow-hidden">
      {/* toolbar: name on the left, one primary action on the right */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 border-b border-line bg-bg px-4 py-2.5 sm:px-5">
        <div className="flex min-w-0 flex-1 basis-64 items-center gap-2">
          <p className="eyebrow hidden shrink-0 sm:block">Composer</p>
          {!ready ? (
            <span className="skeleton h-7 min-w-0 flex-1 rounded-md sm:max-w-[320px]" aria-hidden />
          ) : (
          <input
            value={wf.name}
            onChange={(e) => update((w) => ({ ...w, name: e.target.value.slice(0, 80) || "Untitled workflow" }))}
            aria-label="Workflow name"
            className="h-9 min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-2 text-[17px] font-medium transition-colors hover:border-line focus:border-accent focus:bg-card focus:outline-none sm:max-w-[420px]"
          />
          )}
          <span className="hidden shrink-0 font-mono text-[11px] text-text-3 md:inline">v{wf.meta.version ?? 1}</span>
        </div>
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <button onClick={() => setGallery(true)} className="btn btn-secondary btn-sm">
            Templates
          </button>
          <FileMenu actions={fileActions} />
          <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => e.target.files?.[0] && importJson(e.target.files[0])} />
          {!ready ? (
            <span className="ml-auto" />
          ) : blocked ? (
            <button onClick={() => focusPath(errors[0]!.path)} className="ml-auto inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-[12.5px] text-down transition-colors hover:bg-raised">
              <CircleAlert size={14} strokeWidth={STROKE} aria-hidden /> <span className="hidden md:inline">{blocked}</span>
              <span className="md:hidden">{errors.length === 1 ? "1 issue" : `${errors.length} issues`}</span>
            </button>
          ) : (
            <span className="ml-auto inline-flex items-center gap-1.5 text-[12.5px] text-text-3">
              <CircleCheck size={14} strokeWidth={STROKE} className="text-up" aria-label="Ready to simulate" />
              <span className="hidden md:inline">{warnings.length ? `${warnings.length} to review` : "Ready to simulate"}</span>
            </span>
          )}
          <button onClick={simulate} disabled={!validation.ok || !ready} title={blocked ?? undefined} className="btn btn-primary btn-sm">
            Simulate <Arrow size={12} />
          </button>
        </div>
      </div>

      {note && (
        <p role="status" className="fade-in fixed bottom-5 left-1/2 z-40 w-[min(92vw,480px)] -translate-x-1/2 rounded-lg bg-ink px-4 py-3 text-[13.5px] text-ink-text shadow-[var(--shadow-lg)]">
          {note}
        </p>
      )}

      {/* workspace: on wide screens it fills the window and only the side panels scroll */}
      <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_340px] lg:grid-rows-[auto_minmax(0,1fr)] xl:grid-cols-[236px_minmax(0,1fr)_356px] xl:grid-rows-1">
        {/* left panel: steps to add, then the steps in this workflow */}
        <aside aria-label="Steps you can add" className="panel-scroll min-w-0 border-b border-line bg-card px-2 py-2 lg:col-span-2 xl:col-span-1 xl:overflow-y-auto xl:border-b-0 xl:border-r xl:px-3 xl:py-3">
          <div className="scroll-x flex items-center gap-1.5 overflow-x-auto pr-8 xl:flex-col xl:items-stretch xl:overflow-visible xl:pr-0">
            <span className="eyebrow shrink-0 px-1.5 xl:hidden">Add</span>
            {(data.automation ? (["Execute", "Automation"] as const) : (["Execute"] as const)).map((g) => {
              const blocks = palette.filter((b) => b.group === g);
              if (!blocks.length) return null;
              return (
                <Fragment key={g}>
                  <p className={`eyebrow mb-0.5 hidden px-1 xl:block ${g === "Execute" ? "" : "mt-3"}`}>{g === "Automation" && !data.automation ? "Automation · coming soon" : g === "Execute" ? `Add to branch ${activeBranch + 1}` : g}</p>
                  {g === "Automation" && <span className="mx-1 h-5 w-px shrink-0 bg-line xl:hidden" aria-hidden />}
                  {blocks.map((b) => (
                    <button
                      key={b.action}
                      draggable
                      onDragStart={(e) => e.dataTransfer.setData("application/netrona-block", b.action)}
                      onClick={() => addBlock(b.action)}
                      className="group flex shrink-0 items-center gap-2 rounded-lg border border-line px-2 py-1.5 text-left transition-colors duration-150 hover:border-accent hover:bg-accent-tint xl:gap-2.5 xl:border-transparent"
                      title={hintFor(b)}
                    >
                      <ActionIcon action={b.action} size={26} />
                      <span className="min-w-0 flex-1">
                        <span className="block whitespace-nowrap text-[13px] font-medium">{b.title}</span>
                        <span className="hidden text-[11.5px] leading-snug text-text-3 xl:block">{hintFor(b)}</span>
                      </span>
                      <Plus size={14} strokeWidth={STROKE} className="hidden shrink-0 text-text-3 opacity-0 transition-opacity group-hover:opacity-100 xl:block" aria-hidden />
                    </button>
                  ))}
                </Fragment>
              );
            })}
          </div>
          <p className="mt-2 hidden px-1 text-[11.5px] leading-snug text-text-3 xl:block">Tap to add, or drag it into place.</p>

          {/* outline: every step in order, one click to open it */}
          <div className="mt-4 hidden border-t border-line pt-3 xl:block">
            <p className="eyebrow mb-1.5 px-1">This workflow</p>
            <ol className="space-y-0.5 text-[13px]">
              <li>
                <button onClick={() => setSel({ kind: "input" })} aria-current={sel?.kind === "input" || undefined} className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors ${sel?.kind === "input" ? "bg-accent-tint text-accent-ink" : "hover:bg-raised"}`}>
                  <TokenIcon symbol={symbolOf(wf.input.token, data)} address={wf.input.token} size={18} />
                  <span className="truncate">
                    {wf.input.amount} {symbolOf(wf.input.token, data)}
                  </span>
                </button>
              </li>
              {wf.branches.map((b, bi) => (
                <li key={bi}>
                  {wf.branches.length > 1 && (
                    <button onClick={() => focusPath(`branches.${bi}`)} className="mt-1.5 w-full px-2 text-left font-mono text-[11px] text-text-3 hover:text-text">
                      Branch {bi + 1} · {b.shareBps / 100}%
                    </button>
                  )}
                  <ol className="space-y-0.5">
                    {b.steps.map((st, si) => {
                      const on = sel?.kind === "step" && sel.bi === bi && sel.si === si;
                      const flag = stepIssue(bi, si);
                      return (
                        <li key={st.id}>
                          <button onClick={() => focusPath(`branches.${bi}.steps.${si}`)} aria-current={on || undefined} className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors ${on ? "bg-accent-tint text-accent-ink" : "hover:bg-raised"}`}>
                            <span className="w-3 shrink-0 font-mono text-[10.5px] text-text-3">{si + 1}</span>
                            <ActionIcon action={st.action} size={18} />
                            <span className="min-w-0 flex-1 truncate">{stepTitle(st, data)}</span>
                            {flag && <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${flag === "error" ? "bg-down" : "bg-warn"}`} aria-label={flag === "error" ? "Has an error" : "Has a warning"} />}
                          </button>
                        </li>
                      );
                    })}
                    {b.steps.length === 0 && <li className="px-2 py-1 text-[12px] text-text-3">No steps yet</li>}
                  </ol>
                </li>
              ))}
            </ol>
          </div>
        </aside>

        {/* canvas */}
        <section
          aria-label="Workflow canvas"
          className="relative h-[62dvh] min-h-[420px] min-w-0 overflow-hidden border-b border-line bg-card lg:h-full lg:min-h-0 lg:border-b-0"
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes("application/netrona-block")) e.preventDefault();
          }}
          onDrop={(e) => {
            const a = e.dataTransfer.getData("application/netrona-block") as Block;
            if (a) addBlock(a);
          }}
        >
          {!ready ? (
            <div className="skeleton absolute inset-3" aria-busy="true" aria-label="Loading the workflow" />
          ) : (
            <ReactFlow
              // Handles move between the sides and the top/bottom when the layout turns; a fresh mount re-measures them.
              key={vertical ? "vertical" : "horizontal"}
              nodes={flowNodes}
              onNodesChange={onNodesChange}
              edges={edges}
              nodeTypes={nodeTypes}
              fitView
              fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
              onInit={setRf}
              onNodeClick={(_, n) => {
                const s = n.id.startsWith("out") ? null : parseNode(n.id);
                setSel(s);
                if (s?.kind === "step") setActiveBranch(s.bi);
                if (s) revealInspector();
              }}
              onNodeDragStop={(_, n) => setMoved((m) => ({ ...m, [n.id]: n.position }))}
              onConnect={onConnect}
              onPaneClick={() => setSel(null)}
              deleteKeyCode={null}
              proOptions={{ hideAttribution: true }}
            >
              <Background gap={22} size={1} color="var(--line-strong)" />
              <Controls showInteractive={false} />
            </ReactFlow>
          )}
          {ready && stepCount === 0 && (
            <div className="pointer-events-none absolute inset-x-0 top-4 flex justify-center px-4">
              <div className="fade-in pointer-events-auto w-full max-w-md rounded-xl border border-line bg-card px-4 py-3.5 text-center shadow-[var(--shadow-md)]">
                <p className="font-medium">Start with a step</p>
                <p className="mt-0.5 text-[13px] text-text-2">Pick what happens to your {symbolOf(wf.input.token, data)} first, or open a template.</p>
                <div className="mt-3 flex flex-wrap justify-center gap-2">
                  {palette
                    .filter((b) => b.group === "Execute")
                    .slice(0, 3)
                    .map((b) => (
                      <button key={b.action} onClick={() => addBlock(b.action)} className="btn btn-secondary btn-sm gap-1.5">
                        <ActionIcon action={b.action} size={18} />
                        {b.title}
                      </button>
                    ))}
                </div>
                <button onClick={() => setGallery(true)} className="mt-2.5 inline-flex items-center gap-1 text-[13px] font-medium text-accent hover:text-accent-ink">
                  Browse templates <Arrow size={12} />
                </button>
              </div>
            </div>
          )}
          <div className="absolute bottom-3 left-14 right-3 flex flex-wrap items-center gap-2 text-[12px]">
            {wf.branches.map((b, bi) => (
              <button
                key={bi}
                onClick={() => {
                  setActiveBranch(bi);
                  setSel({ kind: "branch", bi });
                  revealInspector();
                }}
                aria-pressed={activeBranch === bi}
                className={`rounded-md border px-2 py-1 transition-colors ${activeBranch === bi ? "border-accent bg-accent-tint text-accent-ink" : "border-line bg-card hover:bg-raised"}`}
              >
                Branch {bi + 1} · {b.shareBps / 100}%
              </button>
            ))}
            {wf.branches.length < 4 && (
              <button
                onClick={() =>
                  update((w) => {
                    const n = w.branches.length + 1;
                    const each = Math.floor(10_000 / n);
                    w.branches.push({ shareBps: each, steps: [] as unknown as WorkflowSpec["branches"][number]["steps"] });
                    w.branches.forEach((b, i) => (b.shareBps = i === n - 1 ? 10_000 - each * (n - 1) : each));
                    setActiveBranch(n - 1);
                    return w;
                  })
                }
                className="rounded-md border border-dashed border-line-strong bg-card px-2 py-1 text-text-2 transition-colors hover:text-text"
              >
                + Add a parallel branch
              </button>
            )}
          </div>
        </section>

        {/* right panel: what is selected, then the checks; scrolls on its own */}
        <aside ref={inspectorRef} aria-label="Selected step" className="panel-scroll min-w-0 scroll-mt-20 space-y-3 bg-bg p-3 lg:overflow-y-auto lg:border-l lg:border-line">
          {ready && errors.length > 0 && (
            <div className="rounded-xl border border-down bg-card p-3">
              <p className="eyebrow mb-1.5">Fix before simulating</p>
              <ul className="space-y-1">
                {errors.map((i: Issue, k) => (
                  <li key={k}>
                    <button onClick={() => focusPath(i.path)} className="w-full rounded-md px-1.5 py-1 text-left text-[12.5px] leading-snug text-down transition-colors hover:bg-raised">
                      <span className="font-medium">{labelPath(i.path)}</span> {i.message}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <Inspector wf={wf} sel={sel} data={data} update={update} setSel={setSel} issues={validation.issues} />
          <div id="checks" className="scroll-mt-20 rounded-xl border border-line bg-card p-4">
            <p className="eyebrow mb-2">Checks</p>
            {errors.length === 0 && warnings.length === 0 ? (
              <p className="text-[13px] text-up">Each step accepts what the last one hands over.</p>
            ) : (
              <ul className="space-y-1">
                {[...errors, ...warnings].map((i: Issue, k) => (
                  <li key={k}>
                    <button onClick={() => focusPath(i.path)} className={`w-full rounded-md px-1.5 py-1 text-left text-[12.5px] leading-snug transition-colors hover:bg-raised ${i.level === "error" ? "text-down" : "text-warn"}`}>
                      {labelPath(i.path)} {i.message}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 border-t border-line pt-2 text-[12px] text-text-3">
              {data.atomic && wf.settings.mode !== "stepwise" && !wf.branches.some((b) => b.steps.some((s) => buysTexel(s, data))) ? "Runs as one transaction through the Netrona router when possible." : "Your wallet sends one transaction per step, each to the protocol itself."}
            </p>
          </div>
        </aside>
      </div>

      {gallery && <TemplateGallery tpls={tpls} saved={saved} onOpen={open} onClose={() => setGallery(false)} />}
      {showReview && <Review key={planKey} wf={wf} data={data} onClose={() => setShowReview(false)} onReplan={() => setPlanKey((k) => k + 1)} />}
    </div>
  );
}

type MenuAction = { label: string; hint?: string; run: () => void };

/** The file actions live in one menu so the toolbar keeps a single primary action. */
function FileMenu({ actions }: { actions: MenuAction[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", down);
    window.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", down);
      window.removeEventListener("keydown", key);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} className="btn btn-secondary btn-sm">
        File
        <ChevronDown size={14} strokeWidth={STROKE} aria-hidden className={`transition-transform duration-150 ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div role="menu" className="menu-drop absolute left-0 z-30 mt-1.5 w-72 rounded-xl border border-line bg-card p-1.5 shadow-[var(--shadow-lg)] sm:left-auto sm:right-0">
          {actions.map((a, i) => (
            <button
              key={a.label}
              role="menuitem"
              autoFocus={i === 0}
              onClick={() => {
                setOpen(false);
                a.run();
              }}
              className="block w-full rounded-lg px-3 py-2 text-left transition-colors hover:bg-raised focus:bg-raised focus:outline-none"
            >
              <span className="block text-[13.5px]">{a.label}</span>
              {a.hint && <span className="block text-[11.5px] text-text-3">{a.hint}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Templates are built from what the registry holds now; saved workflows come from this browser. */
function TemplateGallery({
  tpls,
  saved,
  onOpen,
  onClose,
}: {
  tpls: Array<{ id: string; title: string; text: string; wf: () => WorkflowSpec }>;
  saved: Saved[];
  onOpen: (w: WorkflowSpec) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <div
      className="fade-in fixed inset-0 z-50 grid place-items-center bg-[color-mix(in_srgb,var(--ink)_45%,transparent)] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tpl-title"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="dialog-in max-h-[85dvh] w-full max-w-[760px] overflow-y-auto rounded-2xl bg-bg shadow-[var(--shadow-lg)]">
        <div className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b border-line bg-bg px-5 py-4">
          <div>
            <p className="eyebrow">Templates</p>
            <h2 id="tpl-title" className="text-[18px] font-medium">
              Start from a working plan
            </h2>
          </div>
          <button onClick={onClose} aria-label="Close templates" className="grid h-9 w-9 place-items-center rounded-md transition-colors hover:bg-raised">
            <X size={17} strokeWidth={STROKE} aria-hidden />
          </button>
        </div>
        <div className="p-5">
          <ul className="stagger grid gap-3 sm:grid-cols-2">
            {tpls.map((t, i) => (
              <li key={t.id}>
                <button autoFocus={i === 0} onClick={() => onOpen(t.wf())} className="card-link flex h-full w-full flex-col rounded-xl border border-line bg-card p-4 text-left">
                  <span className="font-medium">{t.title}</span>
                  <span className="mt-1 text-[13px] text-text-2">{t.text}</span>
                  <span className="mt-auto inline-flex items-center gap-1 pt-3 text-[13px] font-medium text-accent">
                    Use this template <Arrow size={12} />
                  </span>
                </button>
              </li>
            ))}
            <li>
              <button onClick={() => onOpen(blank())} className="card-link flex h-full w-full flex-col rounded-xl border border-dashed border-line-strong p-4 text-left">
                <span className="font-medium">Blank workflow</span>
                <span className="mt-1 text-[13px] text-text-2">Pick the input, then add steps one by one.</span>
                <span className="mt-auto inline-flex items-center gap-1 pt-3 text-[13px] font-medium text-text-2">
                  Start empty <Arrow size={12} />
                </span>
              </button>
            </li>
          </ul>
          {saved.length > 0 && (
            <>
              <p className="eyebrow mb-2 mt-6">Saved in this browser</p>
              <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-card">
                {saved.map((s) => (
                  <li key={s.key}>
                    <button onClick={() => onOpen(s.wf)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-raised">
                      <span className="truncate text-[14px]">{s.key}</span>
                      <span className="shrink-0 font-mono text-[11.5px] text-text-3">{new Date(s.savedAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function labelPath(p: string) {
  const m = /^branches\.(\d+)(?:\.steps\.(\d+))?/.exec(p);
  if (!m) return "";
  return m[2] !== undefined ? `Branch ${Number(m[1]) + 1}, step ${Number(m[2]) + 1}:` : `Branch ${Number(m[1]) + 1}:`;
}
