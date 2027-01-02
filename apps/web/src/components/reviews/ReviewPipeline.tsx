import type { ReviewSummary } from "@scuttle/contracts";
import { Shimmer } from "@/components/ui/Shimmer.tsx";
import { formatElapsedSeconds } from "@/lib/format.ts";
import { useLiveNow } from "@/lib/liveClock.ts";
import { cn } from "@/lib/utils.ts";
import { type PipelineState, pipelineStates } from "./reviewModel.ts";

const LABEL_TONE: Record<PipelineState, string> = {
  done: "text-fg-secondary",
  current: "font-medium text-fg",
  waiting: "text-fg-muted",
};

/** The share of the running step that is done, or half when the step does not count its work. */
const currentFill = ({ stage, metrics }: ReviewSummary): number => {
  if (stage !== "reviewing" || metrics.unitsTotal === 0) return 50;
  return Math.max(8, Math.round((metrics.unitsCompleted / metrics.unitsTotal) * 100));
};

const FILL: Record<Exclude<PipelineState, "current">, number> = { done: 100, waiting: 0 };

export function ReviewPipeline({ review }: { readonly review: ReviewSummary }) {
  const now = useLiveNow(true);
  const steps = pipelineStates(review.stage);
  const current = steps.find((step) => step.state === "current");
  const { unitsCompleted, unitsTotal } = review.metrics;

  return (
    <section aria-label="Progress" className="rounded-card bg-panel shadow-raised px-4 py-3.5">
      <div className="flex items-baseline justify-between gap-4">
        <p aria-live="polite" className="min-w-0 truncate text-body font-medium text-fg">
          <Shimmer active className="max-w-full">
            <span className="truncate">{review.stageMessage ?? current?.label ?? "Running"}</span>
          </Shimmer>
        </p>
        <span className="flex shrink-0 gap-3 text-label text-fg-muted tabular-nums">
          {unitsTotal > 0 && (
            <span>
              {unitsCompleted} of {unitsTotal}
            </span>
          )}
          <span>{formatElapsedSeconds(now - Date.parse(review.createdAt))}</span>
        </span>
      </div>
      <ol className="mt-3.5 grid grid-cols-6 gap-1.5">
        {steps.map((step) => (
          <li
            key={step.id}
            aria-current={step.state === "current" ? "step" : undefined}
            className="flex min-w-0 flex-col gap-1.5"
          >
            <span className="h-1 overflow-hidden rounded-full bg-fg/10">
              <span
                className="block h-full rounded-full bg-fg-secondary transition-[width] duration-500 ease-out-quint"
                style={{
                  width: `${step.state === "current" ? currentFill(review) : FILL[step.state]}%`,
                }}
              />
            </span>
            <span
              className={cn(
                "sr-only truncate text-meta @min-[34rem]/review:not-sr-only",
                LABEL_TONE[step.state],
              )}
            >
              {step.label}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
