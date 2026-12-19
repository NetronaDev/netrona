"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { PlanBuild } from "./plan-build";

export type StoryStep = { id: string; title: string; text: string; visual: ReactNode };

/**
 * Pinned scroll story: on wide screens the index on the left stays in place while the steps scroll by,
 * and the step in view is marked. On phones the steps simply stack, each with its number.
 */
export function WorkflowStory({ steps }: { steps: StoryStep[] }) {
  const [active, setActive] = useState(0);
  const refs = useRef<Array<HTMLElement | null>>([]);

  useEffect(() => {
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.i));
        }
      },
      { rootMargin: "-45% 0px -45% 0px" },
    );
    refs.current.forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, []);

  return (
    <div className="grid gap-10 lg:grid-cols-[340px_minmax(0,1fr)] lg:gap-16">
      <div className="lg:sticky lg:top-24 lg:self-start">
        <p className="eyebrow-dark mb-4">From contract to signature</p>
        <h2 className="display text-[40px] sm:text-[52px]">
          Four stages
          <br />
          behind every plan.
        </h2>
        <ol className="mt-6 hidden lg:block" aria-label="Steps">
          {steps.map((s, i) => (
            <li key={s.id}>
              <a
                href={`#story-${s.id}`}
                aria-current={active === i ? "step" : undefined}
                className={`flex items-baseline gap-3 border-l-2 py-1.5 pl-4 transition-colors duration-200 ${active === i ? "border-accent-bright text-ink-text" : "border-ink-line text-ink-text-2 hover:text-ink-text"}`}
              >
                <span className="num text-[12px]">{String(i + 1).padStart(2, "0")}</span>
                <span className="font-medium">{s.title}</span>
              </a>
            </li>
          ))}
        </ol>
        <div className="hidden lg:block">
          <PlanBuild stage={active} />
        </div>
      </div>
      <div className="space-y-6 lg:space-y-0">
        {steps.map((s, i) => (
          <section
            key={s.id}
            id={`story-${s.id}`}
            data-i={i}
            ref={(el) => {
              refs.current[i] = el;
            }}
            className="flex min-w-0 flex-col justify-center lg:min-h-[56vh]"
            aria-labelledby={`story-h-${s.id}`}
          >
            <p className="num text-[12px] text-accent-bright">{String(i + 1).padStart(2, "0")} / {String(steps.length).padStart(2, "0")}</p>
            <h3 id={`story-h-${s.id}`} className="mt-1 text-[24px] font-medium sm:text-[28px]">
              {s.title}
            </h3>
            <p className="mt-2 max-w-xl text-[15px] text-ink-text-2">{s.text}</p>
            <div className="mt-6 min-w-0 text-text">{s.visual}</div>
          </section>
        ))}
      </div>
    </div>
  );
}
