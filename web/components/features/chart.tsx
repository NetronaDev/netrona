/** Two-line chart for a Time Machine run: the workflow against holding the input. Values in USDG. */
export type ChartPoint = { date: string; strategy: number; hold: number };

const W = 640;
const H = 220;
const PAD = { l: 8, r: 8, t: 16, b: 26 };

function money(v: number) {
  return v >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 0 }) : v.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

export function BacktestChart({ points, strategyLabel = "Workflow", holdLabel = "Hold" }: { points: ChartPoint[]; strategyLabel?: string; holdLabel?: string }) {
  if (points.length < 2) return null;
  const vals = points.flatMap((p) => [p.strategy, p.hold]);
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  if (hi - lo < hi * 0.002) {
    hi += hi * 0.001 + 0.01;
    lo -= lo * 0.001 + 0.01;
  }
  const x = (i: number) => PAD.l + (i / (points.length - 1)) * (W - PAD.l - PAD.r);
  const y = (v: number) => PAD.t + (1 - (v - lo) / (hi - lo)) * (H - PAD.t - PAD.b);
  const line = (k: "strategy" | "hold") => points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`).join("");
  const last = points[points.length - 1]!;
  return (
    <figure className="w-full">
      <div className="mb-3 flex flex-wrap gap-x-5 gap-y-1 text-[12.5px]">
        <span className="inline-flex items-center gap-2 text-text">
          <span className="inline-block h-0.5 w-4 bg-accent" aria-hidden /> {strategyLabel} <span className="num text-text-2">{money(last.strategy)} USDG</span>
        </span>
        <span className="inline-flex items-center gap-2 text-text">
          <span className="inline-block h-0.5 w-4 bg-text-3" aria-hidden /> {holdLabel} <span className="num text-text-2">{money(last.hold)} USDG</span>
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`${strategyLabel} ends at ${money(last.strategy)} USDG, ${holdLabel.toLowerCase()} at ${money(last.hold)} USDG`}>
        {[0, 0.5, 1].map((f) => (
          <line key={f} x1={PAD.l} x2={W - PAD.r} y1={PAD.t + f * (H - PAD.t - PAD.b)} y2={PAD.t + f * (H - PAD.t - PAD.b)} className="stroke-line" strokeWidth={1} />
        ))}
        <path d={line("hold")} fill="none" className="stroke-text-3" strokeWidth={1.5} strokeDasharray="4 3" />
        <path d={line("strategy")} fill="none" className="stroke-accent" strokeWidth={2} strokeLinejoin="round" />
        <text x={PAD.l} y={H - 6} className="fill-text-3 text-[11px]">{points[0]!.date}</text>
        <text x={W - PAD.r} y={H - 6} textAnchor="end" className="fill-text-3 text-[11px]">{last.date}</text>
      </svg>
    </figure>
  );
}
