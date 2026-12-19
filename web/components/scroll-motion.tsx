"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

/**
 * Scroll motion for content pages, in every browser: section headings wipe up, cards and list blocks rise in one
 * after another, and large stat numbers count up to their real value as they come into view.
 * Elements are only hidden once this script runs, so without JavaScript everything simply shows.
 * Work screens (the composer, anything inside a React Flow canvas) and `[data-no-reveal]` stay still,
 * and nothing moves when the visitor asks for reduced motion.
 */
const STILL_ROUTES = ["/composer", "/say"];
const SKIP = ".react-flow, header, [data-no-reveal], [role=dialog], table";

export function ScrollMotion() {
  const pathname = usePathname();

  useEffect(() => {
    if (STILL_ROUTES.some((r) => pathname.startsWith(r))) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const main = document.getElementById("main");
    if (!main) return;

    // Each waiting element is checked against the screen on scroll (one check per frame). Anything that has reached
    // the lower part of the screen, or was scrolled past quickly, is shown; nothing can be skipped by a fast flick.
    const waiting = new Map<HTMLElement, Element>();
    let frame = 0;
    const check = () => {
      frame = 0;
      const line = window.innerHeight * 0.94;
      for (const [el, target] of waiting) {
        if (target.getBoundingClientRect().top < line) {
          waiting.delete(el);
          reveal(el);
        }
      }
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(check);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    // A clipped heading has no visible box of its own: measure its parent instead.
    const watch = (el: HTMLElement, target: Element) => waiting.set(el, target);

    const tag = (el: HTMLElement, kind: "up" | "head", delay = 0) => {
      if (el.dataset.sr || el.closest(SKIP) || el.parentElement?.closest("[data-sr]")) return;
      const r = el.getBoundingClientRect();
      // Nothing to show (empty or hidden): leave it alone.
      if (r.width === 0 || r.height === 0) return;
      el.dataset.sr = kind;
      // Already on screen when the page opens: show it at once, the page entrance covers it.
      if (r.top < window.innerHeight * 0.9 && r.bottom > 0) return;
      el.style.setProperty("--sr-delay", `${delay}ms`);
      el.classList.add("sr", kind === "head" ? "sr-head" : "sr-up");
      watch(el, kind === "head" ? (el.parentElement ?? el) : el);
    };

    const scan = () => {
      // Explicit markers from the markup
      main.querySelectorAll<HTMLElement>(".reveal").forEach((el) => {
        // A marked list or grid lets its items rise one by one instead (below).
        if (!(el.matches("ul, .grid") && el.children.length >= 2)) tag(el, "up");
      });
      main.querySelectorAll<HTMLElement>(".reveal-stagger").forEach((g) => [...g.children].forEach((c, i) => tag(c as HTMLElement, "up", (i % 6) * 80)));
      // Section headings and their small label
      main.querySelectorAll<HTMLElement>("h2, .eyebrow, .eyebrow-dark").forEach((el) => tag(el, el.tagName === "H2" ? "head" : "up"));
      // Card grids and stacked lists: each item rises a little after the one before
      main.querySelectorAll<HTMLElement>("section .grid, section ul").forEach((g) => {
        if (g.children.length < 2 || g.children.length > 24 || g.closest("[data-sr]")) return;
        [...g.children].forEach((c, i) => tag(c as HTMLElement, "up", (i % 6) * 70));
      });
      // Lists drawn as rows with dividers (protocol lists, endpoint tables) on any page
      main.querySelectorAll<HTMLElement>("[class*='divide-y']").forEach((g) => {
        if (g.closest("[data-sr]")) return;
        [...g.children].slice(0, 40).forEach((c, i) => tag(c as HTMLElement, "up", (i % 8) * 50));
      });
      // Pages without sections: the blocks of the page column rise in as they come up
      main.querySelectorAll<HTMLElement>(".page-enter > div > *, .page-enter > div > div > *").forEach((el) => {
        if (!el.querySelector("[data-sr]")) tag(el, "up");
      });
      // Paragraphs and code blocks that sit directly in a section
      main.querySelectorAll<HTMLElement>("section > div > p, section pre").forEach((el) => {
        if (!el.closest("[data-sr]")) tag(el, "up", 60);
      });
    };

    // Lists and cards that load after the first paint get the same treatment.
    let t: ReturnType<typeof setTimeout> | undefined;
    const mo = new MutationObserver(() => {
      clearTimeout(t);
      t = setTimeout(() => {
        scan();
        check();
      }, 150);
    });
    // Start only after the page has loaded and React has finished hydrating it, so no server markup is touched early.
    let s: ReturnType<typeof setTimeout> | undefined;
    const start = () => {
      s = setTimeout(() => {
        scan();
        check();
        mo.observe(main, { childList: true, subtree: true });
      }, 250);
    };
    if (document.readyState === "complete") start();
    else window.addEventListener("load", start, { once: true });

    return () => {
      window.removeEventListener("load", start);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(frame);
      mo.disconnect();
      clearTimeout(t);
      clearTimeout(s);
    };
  }, [pathname]);

  return null;
}

function reveal(el: HTMLElement) {
  el.classList.add("sr-in");
  el.querySelectorAll<HTMLElement>(".num").forEach(countUp);
  if (el.classList.contains("num")) countUp(el);
  const delay = parseFloat(el.style.getPropertyValue("--sr-delay")) || 0;
  // Hand the element back once it has arrived, so hover lifts and other transforms work as before.
  setTimeout(() => {
    el.classList.remove("sr", "sr-up", "sr-head", "sr-in");
    el.style.removeProperty("--sr-delay");
  }, delay + 900);
}

/** Counts a large stat (a lone number such as "1,785" or "4 of 6") up from zero to the value already on the page. */
function countUp(el: HTMLElement) {
  // Only a lone text node, changed in place, so React keeps the node it owns and later updates still land.
  const node = el.childNodes.length === 1 && el.firstChild?.nodeType === Node.TEXT_NODE ? (el.firstChild as Text) : null;
  if (el.dataset.counted || !node) return;
  const original = node.nodeValue ?? "";
  const text = original.trim();
  const m = text.match(/^(\d{1,3}(?:,\d{3})*|\d+)(\s.*)?$/);
  if (!m || parseFloat(getComputedStyle(el).fontSize) < 20) return;
  const target = Number(m[1]!.replace(/,/g, ""));
  if (!Number.isFinite(target) || target < 2) return;
  const rest = m[2] ?? "";
  el.dataset.counted = "1";
  const start = performance.now();
  const dur = 900;
  const step = (now: number) => {
    const p = Math.min(1, (now - start) / dur);
    const v = Math.round(target * (1 - Math.pow(1 - p, 3)));
    // Stop if React has written a newer value meanwhile.
    if (node.nodeValue !== original && el.dataset.counting !== node.nodeValue) return;
    const next = p < 1 ? `${v.toLocaleString("en-US")}${rest}` : original;
    el.dataset.counting = next;
    node.nodeValue = next;
    if (p < 1) requestAnimationFrame(step);
    else delete el.dataset.counting;
  };
  requestAnimationFrame(step);
}
