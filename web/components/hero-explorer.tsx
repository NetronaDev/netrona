"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, X } from "lucide-react";
import { amount as fmtAmount } from "@/lib/format";
import { TokenIcon } from "./tokens";
import { STROKE } from "./icons";

/**
 * "Try a route" on the hero graph: pick two tokens (tap them on the graph or use the selects), the best executable
 * route is quoted on chain through /api/v1/routes and drawn along the graph's own lines. No wallet, nothing signed.
 */
export type HeroToken = { address: string; symbol: string; decimals: number };
type Pt = { x: number; y: number };
type Leg = { edge: { label: string; protocolId: string; tokenIn: string; tokenOut: string }; amountIn: string; amountOut: string };
type Route = { legs: Leg[]; amountOut: string; ok: boolean };
type Quote = { block?: string; routes: Route[]; reason?: string; error?: { message: string } };

type Ctx = {
  from: string | null;
  to: string | null;
  best: Route | null;
  pick: (addr: string) => void;
};
const RouteCtx = createContext<Ctx>({ from: null, to: null, best: null, pick: () => {} });

const START: Record<string, string> = { ETH: "0.1", WETH: "0.1", USDG: "100" };
const startAmount = (sym: string) => START[sym] ?? "1";

export function HeroExplorer({ tokens, children }: { tokens: HeroToken[]; children: ReactNode }) {
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [amt, setAmt] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [loading, setLoading] = useState(false);
  const by = useMemo(() => new Map(tokens.map((t) => [t.address, t])), [tokens]);
  const fromT = from ? by.get(from) : undefined;
  const toT = to ? by.get(to) : undefined;

  const pick = useCallback(
    (addr: string) => {
      if (!by.has(addr)) return;
      if (!from || (from && to)) {
        setFrom(addr);
        setTo(null);
        setAmt(startAmount(by.get(addr)!.symbol));
      } else if (addr === from) {
        setFrom(null);
      } else {
        setTo(addr);
      }
    },
    [by, from, to],
  );

  // Quote once both ends and a valid amount are set; a short pause lets typing finish.
  useEffect(() => {
    setQuote(null);
    if (!from || !to || !/^\d*\.?\d+$/.test(amt) || Number(amt) <= 0) return;
    let live = true;
    setLoading(true);
    const t = setTimeout(() => {
      fetch(`/api/v1/routes?from=${from}&to=${to}&amount=${amt}`)
        .then((r) => r.json())
        .then((j: Quote) => live && setQuote(j))
        .catch(() => live && setQuote({ routes: [], error: { message: "The chain could not be read. Try again." } }))
        .finally(() => live && setLoading(false));
    }, 350);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [from, to, amt]);

  const ok = quote?.routes?.filter((r) => r.ok && BigInt(r.amountOut) > 0n) ?? [];
  const best = ok[0] ?? null;
  const clear = () => {
    setFrom(null);
    setTo(null);
  };

  // Tokens on the graph are buttons: delegate clicks and Enter/Space from the server-drawn SVG.
  const onPick = (target: EventTarget | null) => {
    const el = (target as Element | null)?.closest?.("[data-token]");
    const a = el?.getAttribute("data-token");
    if (a) pick(a);
  };

  return (
    <RouteCtx.Provider value={{ from, to, best, pick }}>
      <div
        data-trying={from ? "" : undefined}
        className="hero-explorer"
        onClick={(e) => onPick(e.target)}
        onKeyDown={(e) => {
          if ((e.key === "Enter" || e.key === " ") && (e.target as Element).closest?.("[data-token]")) {
            e.preventDefault();
            onPick(e.target);
          }
        }}
      >
        {children}
      </div>

      <div className="mt-2 rounded-lg border border-line bg-card/80 p-3 backdrop-blur-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="eyebrow">Price a route · wallet not needed</p>
          {from ? (
            <button onClick={clear} className="inline-flex min-h-8 items-center gap-1 rounded-md px-2 text-[12.5px] text-text-2 hover:bg-raised">
              <X size={13} strokeWidth={STROKE} aria-hidden /> Clear
            </button>
          ) : (
            <span className="text-[12.5px] text-text-3">Pick two tokens on the map</span>
          )}
        </div>
        <div className="mt-2 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
          <label className="min-w-0">
            <span className="sr-only">From</span>
            <select
              value={from ?? ""}
              onChange={(e) => {
                const v = e.target.value || null;
                setFrom(v);
                if (v) setAmt(startAmount(by.get(v)!.symbol));
                if (v && v === to) setTo(null);
              }}
              className="h-9 w-full rounded-md border border-line bg-bg px-2 text-[13.5px] text-text focus:border-accent focus:outline-none"
            >
              <option value="">From</option>
              {tokens.map((t) => (
                <option key={t.address} value={t.address}>
                  {t.symbol}
                </option>
              ))}
            </select>
          </label>
          <ArrowRight size={15} strokeWidth={STROKE} className="text-text-3" aria-hidden />
          <label className="min-w-0">
            <span className="sr-only">To</span>
            <select
              value={to ?? ""}
              onChange={(e) => setTo(e.target.value || null)}
              disabled={!from}
              className="h-9 w-full rounded-md border border-line bg-bg px-2 text-[13.5px] text-text focus:border-accent focus:outline-none disabled:opacity-50"
            >
              <option value="">To</option>
              {tokens
                .filter((t) => t.address !== from)
                .map((t) => (
                  <option key={t.address} value={t.address}>
                    {t.symbol}
                  </option>
                ))}
            </select>
          </label>
        </div>

        {from && (
          <label className="mt-2 flex items-center gap-2 rounded-md border border-line bg-bg px-2 focus-within:border-accent">
            <span className="sr-only">Amount</span>
            <input
              value={amt}
              inputMode="decimal"
              onChange={(e) => setAmt(e.target.value.replace(/[^0-9.]/g, ""))}
              className="num h-9 min-w-0 flex-1 bg-transparent text-[14px] text-text focus:outline-none"
            />
            <span className="text-[13px] text-text-2">{fromT?.symbol}</span>
          </label>
        )}

        <div className="min-h-[52px] pt-2" aria-live="polite">
          {!from || !to ? (
            <p className="text-[12.5px] text-text-3">Netrona asks the chain for the best path and lights it up on the map.</p>
          ) : loading ? (
            <div className="space-y-1.5" aria-busy="true">
              <div className="skeleton h-5 w-2/3 rounded" />
              <div className="skeleton h-3.5 w-1/2 rounded" />
            </div>
          ) : quote?.error ? (
            <p className="text-[13px] text-down">{quote.error.message}</p>
          ) : !best ? (
            <p className="text-[13px] text-text-2">{quote?.reason ?? "No route returned a quote right now."}</p>
          ) : (
            <div className="fade-in">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <TokenIcon symbol={toT!.symbol} address={toT!.address} size={18} />
                <span className="num text-[20px] font-medium tracking-tight">{fmtAmount(best.amountOut, toT!.decimals)}</span>
                <span className="text-[13px] text-text-2">{toT!.symbol}</span>
                <span className="text-[12.5px] text-text-3">
                  via{" "}
                  {best.legs
                    .map((l, i) => {
                      const venue = l.edge.label.replace(/^Swap on /, "");
                      const mid = i < best.legs.length - 1 ? by.get(l.edge.tokenOut.toLowerCase())?.symbol : undefined;
                      return mid ? `${venue} to ${mid}` : venue;
                    })
                    .join(", then ")}
                </span>
              </p>
              <p className="mt-1 flex flex-wrap items-center justify-between gap-2 font-mono text-[11.5px] text-text-3">
                <span>
                  best of {ok.length} · block {Number(quote!.block).toLocaleString("en-US")}
                </span>
                <Link
                  href={`/composer?from=${fromT!.symbol}&to=${toT!.symbol}&amount=${amt}`}
                  className="inline-flex min-h-11 items-center gap-1 font-sans text-[13px] font-medium text-accent hover:text-accent-ink sm:min-h-0"
                >
                  Build this <ArrowRight size={12} strokeWidth={STROKE} aria-hidden />
                </Link>
              </p>
            </div>
          )}
        </div>
      </div>
    </RouteCtx.Provider>
  );
}

/** Drawn inside the hero SVG: rings on the picked tokens and the quoted route along the graph's lines. */
/** A light with a short fading tail that runs along a path, eased so it slows into each end. Hidden when motion is reduced. */
export function Comet({ d, dur }: { d: string; dur: number }) {
  const parts = [
    { r: 9, fill: "var(--accent-bright)", opacity: 0.22, lag: 0 },
    { r: 3, fill: "var(--accent)", opacity: 0.35, lag: 0.16 },
    { r: 3.5, fill: "var(--accent)", opacity: 0.6, lag: 0.08 },
    { r: 4.5, fill: "var(--accent)", opacity: 1, lag: 0 },
  ];
  return (
    <g className="hg-comet" aria-hidden>
      {parts.map((p, i) => (
        <circle key={i} r={p.r} fill={p.fill} opacity={p.opacity}>
          {/* A negative start puts the tail behind the head from the first frame, never at the origin. */}
          <animateMotion dur={`${dur}s`} begin={`${-(0.2 - p.lag)}s`} repeatCount="indefinite" path={d} calcMode="spline" keyPoints="0;1" keyTimes="0;1" keySplines="0.45 0 0.55 1" />
        </circle>
      ))}
    </g>
  );
}

export function RouteLayer({ tokens, protocols }: { tokens: Record<string, Pt>; protocols: Record<string, Pt> }) {
  const { from, to, best } = useContext(RouteCtx);
  const [still, setStill] = useState(false);
  useEffect(() => setStill(window.matchMedia("(prefers-reduced-motion: reduce)").matches), []);
  const pts: Pt[] = [];
  if (best) {
    const add = (p?: Pt) => p && (pts.length === 0 || pts[pts.length - 1] !== p) && pts.push(p);
    for (const l of best.legs) {
      add(tokens[l.edge.tokenIn.toLowerCase()]);
      add(protocols[l.edge.protocolId]);
      add(tokens[l.edge.tokenOut.toLowerCase()]);
    }
  }
  const d = pts.map((p, i) => `${i ? "L" : "M"}${p.x},${p.y}`).join(" ");
  const ring = (a: string | null) => (a && tokens[a] ? <circle cx={tokens[a]!.x} cy={tokens[a]!.y} r={23} fill="none" stroke="var(--accent)" strokeWidth="2" className="pop-in" /> : null);
  return (
    <g aria-hidden pointerEvents="none">
      {pts.length > 1 && (
        <g key={d} className="fade-in">
          {/* The route draws itself from the token you start with, then a light keeps running along it. */}
          <path d={d} fill="none" stroke="var(--accent-bright)" strokeOpacity="0.35" strokeWidth="7" strokeLinejoin="round" strokeLinecap="round" pathLength={1} className="draw-in" style={{ animationDuration: "900ms" }} />
          <g className="fade-in" style={{ animationDelay: "600ms" }}>
            <path d={d} fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinejoin="round" className="flow-dash" />
          </g>
          {!still && <Comet d={d} dur={2.2} />}
          {!still && <circle cx={pts[pts.length - 1]!.x} cy={pts[pts.length - 1]!.y} r={20} fill="none" stroke="var(--accent)" strokeWidth="2" className="hg-ping" />}
        </g>
      )}
      {ring(from)}
      {ring(to)}
    </g>
  );
}
