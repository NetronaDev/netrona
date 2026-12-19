import { coreToken, tokenLabel, type Registry } from "@netrona/sdk";
import { protocolLogo, tokenLogo } from "./tokens";
import { LiveLayer } from "./live-activity";
import { Comet, HeroExplorer, RouteLayer, type HeroToken } from "./hero-explorer";

/**
 * Signature visual: the protocol graph drawn from the live registry. Protocols sit on the outer ring, the tokens
 * they share on the inner ring, and an edge for every protocol-token relationship the indexer found.
 * The highlighted route is the flagship workflow (ETH -> swap -> USDG -> vault). Pulses on top are real events of the
 * last minute (LiveLayer), travelling token in, protocol, token out.
 */
export function HeroGraph({ reg }: { reg: Registry }) {
  const W = 560;
  const H = 520;
  const cx = W / 2;
  const cy = H / 2;
  const protocols = reg.protocols.filter((p) => p.id !== "weth");
  const tokenCount = new Map<string, number>();
  const links = new Set<string>();
  for (const m of reg.markets) {
    for (const t of m.tokens) {
      const k = t.toLowerCase();
      tokenCount.set(k, (tokenCount.get(k) ?? 0) + 1);
      links.add(`${m.protocolId}|${k}`);
    }
  }
  const tokens = [...tokenCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 9).map(([t]) => t);
  const R1 = 220;
  const R2 = 118;
  const pillW = (name: string) => Math.max(84, name.length * 6.6 + (protocolLogo(name) ? 34 : 22));
  const pPos = new Map(protocols.map((p, i) => {
    const a = (i / protocols.length) * Math.PI * 2 - Math.PI / 2;
    const w = pillW(p.name);
    // Keep the whole pill inside the drawing, so a long name on the ring's edge is never cut off.
    const x = Math.min(W - 4 - w / 2, Math.max(4 + w / 2, cx + R1 * Math.cos(a)));
    return [p.id, { x, y: cy + R1 * Math.sin(a) }];
  }));
  const tPos = new Map(tokens.map((t, i) => {
    const a = (i / tokens.length) * Math.PI * 2 - Math.PI / 2 + 0.3;
    return [t, { x: cx + R2 * Math.cos(a), y: cy + R2 * Math.sin(a) }];
  }));
  const weth = "0x0bd7d308f8e1639fab988df18a8011f41eacad73";
  const usdg = "0x5fc5360d0400a0fd4f2af552add042d716f1d168";
  const route = [pPos.get("uniswap-v3"), tPos.get(weth), tPos.get(usdg), pPos.get("morpho-vaults")].filter(Boolean) as Array<{ x: number; y: number }>;

  // Tokens a route can start or end at: the graph's tokens whose decimals are known (native ETH and the core list).
  const pickable: HeroToken[] = tokens.flatMap((t) => {
    const dec = t === "0x0000000000000000000000000000000000000000" ? 18 : coreToken(t)?.decimals;
    return typeof dec === "number" ? [{ address: t, symbol: tokenLabel(reg, t), decimals: dec }] : [];
  });
  const canPick = new Set(pickable.map((t) => t.address));
  const layout = { tokens: Object.fromEntries(tPos), protocols: Object.fromEntries(pPos) };

  return (
    <HeroExplorer tokens={pickable}>
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`Protocol graph: ${protocols.length} protocols linked through ${tokens.length} shared tokens on Robinhood Chain`}>
      <defs>
        <clipPath id="hg-token" clipPathUnits="objectBoundingBox">
          <circle cx="0.5" cy="0.5" r="0.5" />
        </clipPath>
        <clipPath id="hg-proto" clipPathUnits="objectBoundingBox">
          <rect width="1" height="1" rx="0.22" />
        </clipPath>
        <radialGradient id="hg-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="var(--accent-bright)" stopOpacity="0.22" />
          <stop offset="100%" stopColor="var(--accent-bright)" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx={cx} cy={cy} r={R1} fill="none" stroke="var(--line)" strokeDasharray="2 6" />
      <circle cx={cx} cy={cy} r={R2} fill="none" stroke="var(--line)" strokeDasharray="2 6" />
      <circle cx={cx} cy={cy} r={90} fill="url(#hg-glow)" />
      {[...links].map((l, i) => {
        const [pid, t] = l.split("|") as [string, string];
        const a = pPos.get(pid);
        const b = tPos.get(t);
        if (!a || !b) return null;
        return <line key={l} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="var(--line-strong)" strokeWidth="1" pathLength={1} className="draw-in" style={{ animationDelay: `${200 + (i % 24) * 25}ms` }} />;
      })}
      {/* Every protocol and token runs into Netrona: one spoke each, drawn from the node into the Netrona box (the box covers the end). */}
      {[...pPos.entries(), ...tPos.entries()].map(([id, p], i) => (
        <line key={`hub-${id}`} x1={p.x} y1={p.y} x2={cx} y2={cy} stroke="var(--text)" strokeOpacity="0.7" strokeWidth="1.8" strokeLinecap="round" pathLength={1} className="draw-in" style={{ animationDelay: `${300 + i * 35}ms` }} />
      ))}
      {route.length === 4 && (
        <g className="hg-flagship">
          <polyline points={route.map((p) => `${p.x},${p.y}`).join(" ")} fill="none" stroke="var(--accent)" strokeOpacity="0.35" strokeWidth="2" strokeLinejoin="round" pathLength={1} className="draw-in" style={{ animationDelay: "900ms" }} />
          <g className="fade-in" style={{ animationDelay: "1600ms" }}>
            <polyline points={route.map((p) => `${p.x},${p.y}`).join(" ")} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" className="flow-dash" />
            <Comet d={route.map((p, i) => `${i ? "L" : "M"}${p.x},${p.y}`).join(" ")} dur={3.4} />
          </g>
        </g>
      )}
      <g className="hg-live">
        <LiveLayer {...layout} />
      </g>
      <RouteLayer {...layout} />
      {tokens.map((t, i) => {
        const p = tPos.get(t)!;
        const label = tokenLabel(reg, t);
        const logo = tokenLogo(label, t);
        return (
          <g
            key={t}
            className={`pop-in${canPick.has(t) ? " hg-tok" : ""}`}
            style={{ animationDelay: `${450 + i * 40}ms` }}
            {...(canPick.has(t) ? { "data-token": t, role: "button", tabIndex: 0, "aria-label": `Route from or to ${label}` } : {})}
          >
            <title>{label}</title>
            {canPick.has(t) && <circle cx={p.x} cy={p.y} r={26} fill="transparent" />}
            <circle cx={p.x} cy={p.y} r={17} fill="var(--card)" stroke={t === usdg || t === weth ? "var(--accent)" : "var(--line-strong)"} strokeWidth={t === usdg || t === weth ? 1.5 : 1} />
            {logo ? (
              <>
                <image href={logo} x={p.x - 13} y={p.y - 13} width={26} height={26} clipPath="url(#hg-token)" preserveAspectRatio="xMidYMid slice" />
                <text x={p.x} y={p.y + 29} textAnchor="middle" fontSize="9" fontFamily="var(--font-mono)" fill="var(--text-2)">
                  {label.slice(0, 5)}
                </text>
              </>
            ) : (
              <text x={p.x} y={p.y + 3.5} textAnchor="middle" fontSize="9.5" fontFamily="var(--font-mono)" fill="var(--text)">
                {label.slice(0, 5)}
              </text>
            )}
          </g>
        );
      })}
      {protocols.map((p, i) => {
        const pos = pPos.get(p.id)!;
        const logo = protocolLogo(p.name);
        const w = pillW(p.name);
        const live = p.integration === "supported";
        return (
          <g key={p.id} className="pop-in" pointerEvents="none" style={{ animationDelay: `${120 + i * 60}ms` }}>
            <rect x={pos.x - w / 2} y={pos.y - 15} width={w} height={30} rx={6} fill={live ? "var(--ink)" : "var(--card)"} stroke={live ? "var(--ink)" : "var(--line-strong)"} />
            {logo ? (
              <image href={logo} x={pos.x - w / 2 + 7} y={pos.y - 9} width={18} height={18} clipPath="url(#hg-proto)" />
            ) : (
              <circle cx={pos.x - w / 2 + 11} cy={pos.y} r={3} fill={live ? "var(--accent-bright)" : "var(--text-3)"} />
            )}
            {live && logo && <circle cx={pos.x + w / 2 - 9} cy={pos.y} r={2.5} fill="var(--accent-bright)" />}
            <text x={pos.x + (logo ? 7 : 5)} y={pos.y + 4} textAnchor="middle" fontSize="11" fontFamily="var(--font-geist)" fill={live ? "var(--ink-text)" : "var(--text-2)"}>
              {p.name}
            </text>
          </g>
        );
      })}
      <g className="pop-in">
        <rect x={cx - 40} y={cy - 18} width={80} height={36} rx={18} fill="var(--accent)" />
        <text x={cx} y={cy + 5} textAnchor="middle" fontSize="13" letterSpacing="2" fontFamily="var(--font-saira)" fill="var(--on-accent)">
          YOUR PLAN
        </text>
      </g>
    </svg>
    </HeroExplorer>
  );
}
