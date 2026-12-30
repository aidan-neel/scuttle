import { SearchCheck as SearchCheckIcon } from "@mynaui/icons-react";
import { Link } from "@tanstack/react-router";
import { NavRowLabel } from "@/components/shell/NavRowLabel.tsx";
import { navRowClass } from "@/components/shell/sidebarRow.ts";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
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
        className={navRowClass(active)}
      >
        <NavRowLabel icon={SearchCheckIcon} label="Reviews" active={active} />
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
