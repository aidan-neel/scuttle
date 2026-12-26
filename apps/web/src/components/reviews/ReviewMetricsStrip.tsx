import type { ReviewSummary } from "@scuttle/contracts";
import type { ReactNode } from "react";
import { formatElapsedSeconds } from "@/lib/format.ts";

function Metric({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-label text-fg-muted">{label}</dt>
      <dd className="mt-0.5 truncate text-body font-medium text-fg tabular-nums">{children}</dd>
    </div>
  );
}

export function ReviewMetricsStrip({
  metrics,
  running,
}: {
  readonly metrics: ReviewSummary["metrics"];
  /** The progress panel counts the time while a review runs, so the strip leaves it out. */
  readonly running: boolean;
}) {
  const { filesReviewed, filesOmitted } = metrics;

  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-card bg-panel px-4 py-3 @min-[34rem]/review:grid-flow-col @min-[34rem]/review:grid-cols-none @min-[34rem]/review:auto-cols-fr">
      <Metric label="Files reviewed">
        {filesOmitted === 0 ? filesReviewed : `${filesReviewed} (${filesOmitted} skipped)`}
      </Metric>
      <Metric label="Candidates">
        {metrics.candidatesVerified} verified, {metrics.candidatesRefuted} refuted
      </Metric>
      {!running && <Metric label="Duration">{formatElapsedSeconds(metrics.durationMs)}</Metric>}
      <Metric label="Model calls">{metrics.modelCalls}</Metric>
    </dl>
  );
}
