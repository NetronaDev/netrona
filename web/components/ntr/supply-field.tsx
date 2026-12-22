/**
 * The launch supply drawn to scale: 1,000 cells of 1,000,000 NTR each, coloured by where that NTR is at this block.
 * Parts are rounded to whole cells by largest remainder, and a part that holds anything gets at least one cell.
 */
export type SupplyPart = { id: string; label: string; note: string; value: bigint; color: string; hollow?: boolean };

const CELLS = 1_000;

export function cellsFor(values: readonly bigint[], total: bigint): number[] {
  const exact = values.map((v) => (total > 0n ? Number((v * 1_000_000n) / total) / 1_000_000 : 0) * CELLS);
  const cells = exact.map((x, i) => (values[i]! > 0n ? Math.max(1, Math.floor(x)) : 0));
  let left = CELLS - cells.reduce((a, b) => a + b, 0);
  for (const i of exact.map((x, k) => [x - Math.floor(x), k] as const).sort((a, b) => b[0] - a[0]).map((x) => x[1])) {
    if (left <= 0) break;
    if (values[i]! > 0n) {
      cells[i]!++;
      left--;
    }
  }
  if (left < 0) cells[exact.indexOf(Math.max(...exact))]! += left;
  return cells;
}

export function SupplyField({ parts, total }: { parts: SupplyPart[]; total: bigint }) {
  const cells = cellsFor(parts.map((p) => p.value), total);
  const share = (v: bigint) => `${(Number((v * 1_000_000n) / total) / 10_000).toFixed(1)}%`;
  const grid = (cols: number, cls: string) => {
    const rows = CELLS / cols;
    let at = 0;
    return (
      <svg viewBox={`0 0 ${cols * 10} ${rows * 10}`} className={cls} aria-hidden>
        {parts.map((p, i) => {
          const from = at;
          at += cells[i]!;
          // one path per part: a square per cell, filled column by column so each part reads as a block
          let d = "";
          for (let c = from; c < at; c++) d += `M${Math.floor(c / rows) * 10 + 1} ${(c % rows) * 10 + 1}h8v8h-8z`;
          return d && <path key={p.id} d={d} fill={p.hollow ? "none" : `var(${p.color})`} stroke={p.hollow ? `var(${p.color})` : "none"} />;
        })}
      </svg>
    );
  };
  return (
    <figure className="rounded-xl bg-ink p-5 text-ink-text sm:p-8">
      {grid(50, "hidden w-full sm:block")}
      {grid(25, "w-full sm:hidden")}
      <figcaption className="mt-4 font-mono text-[12px] text-ink-text-2">1 square = 1,000,000 NTR · 1,000 squares = the launch supply</figcaption>
      <dl className="mt-6 grid gap-x-8 gap-y-6 sm:grid-cols-2 lg:grid-cols-4">
        {parts.map((p) => (
          <div key={p.id}>
            <dt className="flex items-center gap-2 text-[14px]">
              <span className="h-2.5 w-2.5 shrink-0" style={p.hollow ? { border: `1px solid var(${p.color})` } : { background: `var(${p.color})` }} aria-hidden />
              {p.label}
            </dt>
            <dd className="num mt-1.5 text-[22px] leading-tight">{share(p.value)}</dd>
            <dd className="num text-[12.5px] text-ink-text-2">{Math.round(Number(p.value / 10n ** 18n)).toLocaleString("en-US")} NTR</dd>
            <dd className="mt-1.5 text-[13px] text-ink-text-2">{p.note}</dd>
          </div>
        ))}
      </dl>
    </figure>
  );
}
