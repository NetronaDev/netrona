import { ArrowRight, ArrowUpRight } from "lucide-react";
import { STROKE } from "./icons";

/** Netrona mark: three nodes and two edges forming an N, the last node lit. Works at 16 px. */
export function Mark({ size = 24, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden className={`shrink-0 ${className}`}>
      <rect x="0.75" y="0.75" width="22.5" height="22.5" rx="5.25" fill="var(--ink)" />
      <path d="M7 17V7l10 10V7" stroke="var(--ink-text)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="7" cy="17" r="2" fill="var(--ink)" stroke="var(--ink-text)" strokeWidth="1.4" />
      <circle cx="7" cy="7" r="2" fill="var(--ink)" stroke="var(--ink-text)" strokeWidth="1.4" />
      <circle cx="17" cy="17" r="2" fill="var(--ink)" stroke="var(--ink-text)" strokeWidth="1.4" />
      <circle cx="17" cy="7" r="2.3" fill="var(--accent-bright)" />
    </svg>
  );
}

export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <Mark size={22} />
      <span className="font-display text-[19px] font-medium uppercase tracking-[0.08em]">Netrona</span>
    </span>
  );
}

export function XIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden fill="currentColor">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}

/** GitHub mark, from GitHub's logo guidelines. */
export function GitHubIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden fill="currentColor">
      <path d="M12 .3a12 12 0 0 0-3.8 23.4c.6.1.8-.3.8-.6v-2.2c-3.3.7-4-1.6-4-1.6-.6-1.4-1.4-1.8-1.4-1.8-1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1 1.8 2.8 1.3 3.5 1 .1-.8.4-1.3.7-1.6-2.7-.3-5.5-1.3-5.5-5.9 0-1.3.5-2.4 1.2-3.2-.1-.3-.5-1.5.1-3.2 0 0 1-.3 3.3 1.2a11.5 11.5 0 0 1 6 0C17.3 4.7 18.3 5 18.3 5c.6 1.7.2 2.9.1 3.2.8.8 1.2 1.9 1.2 3.2 0 4.6-2.8 5.6-5.5 5.9.4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6A12 12 0 0 0 12 .3" />
    </svg>
  );
}

export function Arrow({ size = 14 }: { size?: number }) {
  return (
    <ArrowRight size={size} strokeWidth={STROKE} aria-hidden className="arrow shrink-0" />
  );
}

export function ExternalIcon({ size = 12 }: { size?: number }) {
  return (
    <ArrowUpRight size={size + 1} strokeWidth={STROKE} aria-hidden className="shrink-0" />
  );
}
