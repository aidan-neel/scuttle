import { useEffect, useRef } from "react";

import { TOOL_STEPS } from "@/lib/demo/content";
import type { ToolStep } from "@/lib/demo/content";
import { useClock, useMotion } from "@/lib/motion/MotionProvider";
import { Collapse } from "@/lib/stageshow/motion/Collapse";

export const WORKED_SECONDS = 38;
const DEMO_SECONDS_PER_SECOND = 7.4;

export const workedSeconds = (elapsed: number): number =>
  Math.min(WORKED_SECONDS - 1, Math.floor(elapsed * DEMO_SECONDS_PER_SECOND));

const Elapsed = ({ working }: { readonly working: boolean }) => {
  const ref = useRef<HTMLSpanElement>(null);
  const startedAt = useRef<number | null>(null);
  const { clock } = useMotion();

  useEffect(() => {
    startedAt.current = working ? clock.time() : null;
    if (ref.current) ref.current.textContent = working ? "0s" : `${WORKED_SECONDS}s`;
  }, [working, clock]);

  useClock((time) => {
    const el = ref.current;
    const start = startedAt.current;
    if (!el || start === null) return;
    const text = `${workedSeconds(time - start)}s`;
    if (el.textContent !== text) el.textContent = text;
  });

  return <span ref={ref} />;
};

const StepLabel = ({ step, live }: { readonly step: ToolStep; readonly live: boolean }) => (
  <li className="flex max-w-full items-baseline gap-1.5 py-0.5 text-[0.875rem] leading-[1.5]">
    <span className={`min-w-0 truncate ${live ? "work-shimmer" : "text-fg-muted"}`}>
      {live ? step.live : step.verb}{" "}
      <span className="font-mono text-[0.8125rem]">{step.target}</span>
    </span>
    {step.detail && !live ? (
      <span className="shrink-0 font-mono text-meta text-success tabular-nums">{step.detail}</span>
    ) : null}
  </li>
);

interface WorkProgressProps {
  readonly working: boolean;
  readonly tools: number;
}

export const WorkProgress = ({ working, tools }: WorkProgressProps) => {
  const liveStep = working ? TOOL_STEPS[Math.max(0, tools - 1)] : undefined;
  return (
    <div>
      <div className="flex items-center justify-center">
        <span className="inline-flex max-w-full items-center gap-1.5 py-0.5 text-[0.8125rem] leading-[1.5] font-medium text-fg-muted tabular-nums">
          <span className={`shrink-0 ${working ? "work-shimmer" : "work-shimmer-settled"}`}>
            {working ? "Working for " : "Worked for "}
            <Elapsed working={working} />
          </span>
          {liveStep ? (
            <>
              <span aria-hidden="true" className="shrink-0 text-fg-faint">
                ·
              </span>
              <span className="min-w-0 truncate font-normal text-fg-muted">
                {liveStep.live} {liveStep.target}
              </span>
            </>
          ) : null}
        </span>
      </div>
      <ol className={`flex flex-col transition-[margin] duration-300 ${working ? "mt-2" : "mt-0"}`}>
        {TOOL_STEPS.map((step, index) => (
          <Collapse key={step.target} open={working && index < tools}>
            <StepLabel step={step} live={working && index === tools - 1} />
          </Collapse>
        ))}
      </ol>
    </div>
  );
};
