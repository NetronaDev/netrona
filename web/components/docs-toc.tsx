"use client";

import { useEffect, useRef, useState } from "react";

/**
 * "On this page": a sticky list on wide screens that marks the section being read,
 * and a sticky chip strip on phones. The active section is the last one whose heading passed the header.
 */
export function DocsToc({ items }: { items: Array<{ id: string; title: string }> }) {
  const [active, setActive] = useState(items[0]?.id ?? "");
  // after a click, the clicked section stays marked until the jump has settled
  const pinned = useRef(0);

  useEffect(() => {
    const els = items.map((i) => document.getElementById(i.id)).filter((e): e is HTMLElement => !!e);
    const onScroll = () => {
      if (Date.now() < pinned.current) return;
      const line = 150;
      let cur = els[0]?.id ?? "";
      for (const el of els) if (el.getBoundingClientRect().top - line <= 0) cur = el.id;
      // at the very bottom the last section is the one being read
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) cur = els[els.length - 1]?.id ?? cur;
      setActive(cur);
    };
    const fromHash = window.location.hash.slice(1);
    if (items.some((i) => i.id === fromHash)) {
      setActive(fromHash);
      pinned.current = Date.now() + 1000;
    } else onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [items]);

  // keep the active chip visible in the phone strip
  useEffect(() => {
    // scroll only the strip, never the page
    const chip = document.getElementById(`toc-chip-${active}`);
    const strip = chip?.closest("ul");
    if (chip && strip && strip.clientWidth > 0) strip.scrollTo({ left: Math.max(0, chip.offsetLeft - strip.offsetLeft - 16), behavior: "smooth" });
  }, [active]);

  return (
    <>
      <nav aria-label="On this page" className="sticky top-16 z-10 -mx-4 mb-8 border-b border-line bg-bg/95 px-4 py-2 backdrop-blur lg:hidden">
        <ul className="scroll-x flex gap-1.5 overflow-x-auto text-[13px]">
          {items.map((s) => (
            <li key={s.id} className="shrink-0">
              <a
                id={`toc-chip-${s.id}`}
                href={`#${s.id}`}
                onClick={() => {
                  setActive(s.id);
                  pinned.current = Date.now() + 1000;
                }}
                aria-current={active === s.id ? "location" : undefined}
                className={`flex min-h-8 items-center rounded-full border px-3 transition-colors duration-150 ${active === s.id ? "border-ink bg-ink text-ink-text" : "border-line-strong bg-card text-text-2"}`}
              >
                {s.title}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <nav aria-label="On this page" className="hidden lg:sticky lg:top-24 lg:block lg:self-start">
        <p className="eyebrow mb-3">On this page</p>
        <ul className="space-y-0.5 border-l border-line text-[14px]">
          {items.map((s) => (
            <li key={s.id}>
              <a
                href={`#${s.id}`}
                onClick={() => {
                  setActive(s.id);
                  pinned.current = Date.now() + 1000;
                }}
                aria-current={active === s.id ? "location" : undefined}
                className={`-ml-px block border-l-2 py-1 pl-3 transition-colors duration-150 ${active === s.id ? "border-accent text-text" : "border-transparent text-text-2 hover:text-text"}`}
              >
                {s.title}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </>
  );
}
