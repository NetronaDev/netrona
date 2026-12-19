"use client";

import { useState } from "react";

/** Small copy control for addresses and ids. Says "Copied", or "Select and copy" when the clipboard is blocked. */
export function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      setState("failed");
    }
    setTimeout(() => setState("idle"), 1800);
  };
  return (
    <button
      type="button"
      onClick={copy}
      aria-label={`${label} ${value}`}
      className={`inline-flex h-7 items-center rounded-md border px-2 font-mono text-[11px] transition-colors duration-150 ${state === "copied" ? "border-up/40 text-up" : "border-line text-text-3 hover:bg-raised hover:text-text"}`}
    >
      <span aria-live="polite">{state === "copied" ? "Copied" : state === "failed" ? "Select and copy" : label}</span>
    </button>
  );
}
