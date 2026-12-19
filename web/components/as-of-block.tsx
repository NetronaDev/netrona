"use client";
import { useEffect, useState } from "react";

function ago(s: number) {
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86_400)} d ago`;
}

/** "As of block N · 2 min ago": the block the numbers on the page were read at, and how long ago that block was made. */
export function AsOfBlock({ block, at, prefix = "As of block" }: { block: number; at: string; prefix?: string }) {
  const t = Date.parse(at);
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const utc = new Date(t).toISOString().slice(0, 16).replace("T", " ");
  return (
    <span title={`Block ${block} was made at ${new Date(t).toISOString()}`}>
      {prefix} {block.toLocaleString("en-US")} · <time dateTime={at}>{now === null ? `${utc} UTC` : ago(Math.max(0, Math.round((now - t) / 1000)))}</time>
    </span>
  );
}
