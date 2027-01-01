import {
  CheckCircle as CheckCircleIcon,
  DangerCircle as DangerCircleIcon,
  QuestionCircle as QuestionCircleIcon,
} from "@mynaui/icons-react";
import type { ReviewSummary, ReviewVerdict } from "@scuttle/contracts";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { MetaLine } from "@/components/ui/MetaLine.tsx";
import { modelLabel } from "@/lib/modelName.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { verdictCountLabel } from "./reviewModel.ts";

const OUTCOME: Record<
  ReviewVerdict["outcome"],
  { readonly label: string; readonly icon: UiIcon; readonly tone: string }
> = {
  ready: { label: "Ready to push", icon: CheckCircleIcon, tone: "text-success" },
  "needs-work": { label: "Needs work", icon: DangerCircleIcon, tone: "text-danger" },
  unproven: { label: "Unproven", icon: QuestionCircleIcon, tone: "text-fg-muted" },
};

export function ReviewVerdictLine({ review }: { readonly review: ReviewSummary }) {
  const providers = useWorkspaceSelector((state) => state.providers);
  const { verdict, seats } = review;
  if (verdict === undefined) return null;

  const { label, icon, tone } = OUTCOME[verdict.outcome];
  const models = [
    ...new Set((seats?.reviewers ?? []).map((seat) => modelLabel(providers, seat.model))),
  ];

  return (
    <section aria-label="Verdict" className="flex flex-col gap-0.5">
      <p className="flex items-center gap-2 text-[1rem] leading-6 font-medium text-fg">
        <Icon icon={icon} className={cn("size-[1.125rem] shrink-0", tone)} />
        {label}
      </p>
      <MetaLine className="text-label text-fg-muted">
        <span className="tabular-nums">{verdictCountLabel(review)}</span>
        {models.length > 0 && <span>{models.join(" & ")}</span>}
        {seats?.independence === "same-vendor" && <span>Same vendor as the author</span>}
      </MetaLine>
    </section>
  );
}
