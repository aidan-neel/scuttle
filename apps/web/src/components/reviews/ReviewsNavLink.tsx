import { SearchCheck as SearchCheckIcon } from "@mynaui/icons-react";
import { Link } from "@tanstack/react-router";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { cn } from "@/lib/utils.ts";
import { reviewAttention, type ReviewAttention } from "./reviewModel.ts";
import { useReviews } from "./useReviews.ts";

const attentionLabel = ({ running, withFindings }: ReviewAttention): string | null => {
  const parts = [
    ...(running > 0 ? [`${running} running`] : []),
    ...(withFindings > 0 ? [`${withFindings} with findings`] : []),
  ];
  return parts.length === 0 ? null : parts.join(", ");
};

export function ReviewsNavLink({ active }: { readonly active: boolean }) {
  const reviews = useReviews();
  const attention = reviewAttention(reviews.kind === "ready" ? reviews.value : []);

  return (
    <Tooltip content={attentionLabel(attention)}>
      <Link
        to="/reviews"
        aria-label="Reviews"
        aria-current={active ? "page" : undefined}
        tabIndex={0}
        className={cn(
          "flex h-[1.875rem] items-center gap-2 rounded-row px-2 text-label outline-none transition-colors duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
          active ? "bg-fg/6 text-fg" : "text-fg-secondary hover:bg-fg/4 hover:text-fg",
        )}
      >
        <Icon
          icon={SearchCheckIcon}
          className={cn("size-[0.9375rem] shrink-0", active ? "text-fg" : "text-fg-muted")}
        />
        <span className="min-w-0 flex-1 truncate">Reviews</span>
        {attention.running > 0 ? (
          <DotSpinner variant="working" label="Running" className="size-3.5 text-fg-muted" />
        ) : (
          attention.withFindings > 0 && (
            <span className="shrink-0 text-meta text-fg-muted tabular-nums">
              {attention.withFindings}
            </span>
          )
        )}
      </Link>
    </Tooltip>
  );
}
