"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * A cached page can reach the first visitor after a quiet spell with numbers from an old block, while the server
 * rebuilds it in the background. When the block the page was read at is older than `maxAgeSec`, this asks for the
 * rebuilt page (after 1.5 s, then every 5 s, four times at most), so the visitor lands on current numbers without a
 * reload. A fresh `at` from the server ends it.
 */
export function RefreshIfStale({ at, maxAgeSec = 300 }: { at: string; maxAgeSec?: number }) {
  const router = useRouter();
  useEffect(() => {
    if (!((Date.now() - Date.parse(at)) / 1000 > maxAgeSec)) return;
    let n = 0;
    let t: ReturnType<typeof setTimeout>;
    const go = () => {
      if (n++ >= 4) return;
      router.refresh();
      t = setTimeout(go, 5000);
    };
    t = setTimeout(go, 1500);
    return () => clearTimeout(t);
  }, [at, maxAgeSec, router]);
  return null;
}
