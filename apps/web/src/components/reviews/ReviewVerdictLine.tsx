import {
  CheckCircle as CheckCircleIcon,
  DangerCircle as DangerCircleIcon,
  QuestionCircle as QuestionCircleIcon,
} from "@mynaui/icons-react";
import type { ReviewSeats, ReviewSummary, ReviewVerdict } from "@scuttle/contracts";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { modelLabel } from "@/lib/modelName.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";

const OUTCOME: Record<
  ReviewVerdict["outcome"],
  { readonly label: string; readonly icon: UiIcon; readonly tone: string }
> = {
  ready: { label: "Ready to push", icon: CheckCircleIcon, tone: "text-success" },
  "needs-work": { label: "Needs work", icon: DangerCircleIcon, tone: "text-danger" },
  unproven: { label: "Unproven", icon: QuestionCircleIcon, tone: "text-fg-muted" },
};

const INDEPENDENCE_NOTE: Record<ReviewSeats["independence"], string | null> = {
  "cross-vendor": null,
  "same-vendor": "Same vendor as the author",
  "unknown-author": null,
};

export function ReviewVerdictLine({ review }: { readonly review: ReviewSummary }) {
  const providers = useWorkspaceSelector((state) => state.providers);
  const { verdict, seats } = review;
  if (verdict === undefined) return null;

  const { label, icon, tone } = OUTCOME[verdict.outcome];
  const note = seats === undefined ? null : INDEPENDENCE_NOTE[seats.independence];
  const models = [
    ...new Set((seats?.reviewers ?? []).map((seat) => modelLabel(providers, seat.model))),
  ];

  return (
    <section aria-label="Verdict" className="flex items-start gap-2.5">
      <Icon icon={icon} className={cn("mt-0.5 size-5 shrink-0", tone)} />
      <div className="min-w-0">
        <p className="text-[1rem] leading-6 font-medium text-fg">{label}</p>
        {(models.length > 0 || verdict.checks === "none") && (
          <p className="flex flex-wrap gap-x-3 text-label text-fg-muted">
            {models.length > 0 && <span>Reviewed by {models.join(" and ")}</span>}
            {note !== null && <span>{note}</span>}
            {verdict.checks === "none" && <span>No current proof</span>}
          </p>
        )}
      </div>
    </section>
  );
}
