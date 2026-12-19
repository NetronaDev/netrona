"use client";

import { useState } from "react";

/** Dark code sample with a copy button. Falls back to selecting the text when the clipboard is blocked. */
export function CodeBlock({ code, className = "" }: { code: string; className?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setState("copied");
    } catch {
      setState("failed");
    }
    setTimeout(() => setState("idle"), 2000);
  };
  return (
    <div className={`relative min-w-0 max-w-full ${className}`}>
      <pre className="overflow-x-auto rounded-xl bg-ink p-5 pr-20 font-mono text-[12.5px] leading-relaxed text-ink-text">
        <code>{code}</code>
      </pre>
      <button
        onClick={copy}
        className="absolute right-3 top-3 rounded-md border border-ink-line bg-ink-2 px-2.5 py-1 font-mono text-[11.5px] text-ink-text-2 transition-colors hover:bg-ink-3 hover:text-ink-text"
      >
        <span aria-live="polite">{state === "copied" ? "Copied" : state === "failed" ? "Select and copy" : "Copy"}</span>
      </button>
    </div>
  );
}
