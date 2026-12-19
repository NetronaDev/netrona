import type { ReactNode } from "react";

export function PageHeader({ eyebrow, title, lede, children }: { eyebrow: ReactNode; title: ReactNode; lede?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-10 flex flex-wrap items-end justify-between gap-6">
      <div className="max-w-3xl">
        <p className="eyebrow mb-3">{eyebrow}</p>
        <h1 className="display text-[38px] sm:text-[52px]">{title}</h1>
        {lede && <p className="mt-4 max-w-2xl text-[15.5px] text-text-2">{lede}</p>}
      </div>
      {children}
    </div>
  );
}

const STATUS: Record<string, { label: string; cls: string }> = {
  supported: { label: "Executable", cls: "bg-accent-tint text-accent-ink" },
  "read-only": { label: "Read only", cls: "bg-raised text-text-2" },
  discovered: { label: "Discovered · unsupported", cls: "border border-line-strong text-text-3" },
  // a vault off Netrona's curated list: listed, no action
  "vault-discovered": { label: "Discovered", cls: "border border-line-strong text-text-3" },
  executable: { label: "Executable", cls: "bg-accent-tint text-accent-ink" },
  theoretical: { label: "Not live", cls: "bg-raised text-text-3" },
};

export function StatusPill({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, cls: "bg-raised text-text-2" };
  return <span className={`inline-flex whitespace-nowrap rounded px-1.5 py-0.5 text-[12px] font-medium ${s.cls}`}>{s.label}</span>;
}

export function ComingSoon({ title, items }: { title: string; items: Array<[string, string]> }) {
  return (
    <div className="rounded-2xl border border-line bg-card p-8 sm:p-10">
      <p className="eyebrow mb-3">Coming soon</p>
      <h2 className="display text-[34px] sm:text-[42px]">{title}</h2>
      <ul className="mt-8 grid gap-4 sm:grid-cols-2">
        {items.map(([t, d]) => (
          <li key={t} className="rounded-xl border border-line p-5">
            <p className="font-medium">{t}</p>
            <p className="mt-1 text-[14px] text-text-2">{d}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
