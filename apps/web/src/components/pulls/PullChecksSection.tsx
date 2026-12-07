import {
  Check as CheckIcon,
  ClockCircle as ClockIcon,
  Minus as MinusIcon,
  X as XIcon,
} from "@mynaui/icons-react";
import type { PrCheckItem, PrCheckStatus } from "@scuttle/contracts";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/Button.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils.ts";
import { PullSection } from "./PullSection.tsx";
import { type PullRequestEntry, statusSummary } from "./pullRequestGroups.ts";
import type { PrActivityState } from "./usePrActivity.ts";

const VISIBLE_CHECKS = 8;

const CHECK_META: Record<
  PrCheckStatus,
  { readonly icon: UiIcon; readonly tone: string; readonly label: string; readonly bar: string }
> = {
  passed: { icon: CheckIcon, tone: "text-success", label: "Passed", bar: "bg-success" },
  failed: { icon: XIcon, tone: "text-danger", label: "Failed", bar: "bg-danger" },
  pending: { icon: ClockIcon, tone: "text-warning", label: "Running", bar: "bg-warning" },
  skipped: { icon: MinusIcon, tone: "text-fg-muted", label: "Skipped", bar: "bg-edge-strong" },
  neutral: { icon: MinusIcon, tone: "text-fg-muted", label: "Neutral", bar: "bg-edge-strong" },
};

const BAR_ORDER: ReadonlyArray<PrCheckStatus> = [
  "passed",
  "pending",
  "failed",
  "neutral",
  "skipped",
];

function ChecksBar({ checks }: { readonly checks: ReadonlyArray<PrCheckItem> }) {
  const counts = BAR_ORDER.map((status) => ({
    status,
    count: checks.filter((check) => check.status === status).length,
  })).filter(({ count }) => count > 0);

  return (
    <div aria-hidden className="flex h-1 gap-0.5 overflow-hidden rounded-full">
      {counts.map(({ status, count }) => (
        <span key={status} style={{ flexGrow: count }} className={CHECK_META[status].bar} />
      ))}
    </div>
  );
}

const ROW = "flex h-9 items-center gap-2.5 px-3";

export function PullChecksSection({
  entry,
  state,
  onRetry,
}: {
  readonly entry: PullRequestEntry;
  readonly state: PrActivityState;
  readonly onRetry: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const firstRevealedRef = useRef<HTMLLIElement | null>(null);
  const checks = state.kind === "ready" ? state.activity.checks : [];
  const visible = expanded ? checks : checks.slice(0, VISIBLE_CHECKS);
  const overflow = checks.length - VISIBLE_CHECKS;

  // The revealed checks render above the toggle, so focus starts at the first of them.
  const toggleChecks = () => {
    if (expanded) {
      setExpanded(false);
      return;
    }

    flushSync(() => setExpanded(true));
    firstRevealedRef.current?.focus();
  };

  return (
    <PullSection id="pull-checks-heading" title="Checks" summary={statusSummary(entry.pull)}>
      {checks.length > 0 && <ChecksBar checks={checks} />}

      <div className="rounded-card border border-edge">
        {state.kind === "loading" && (
          <p className={cn(ROW, "text-meta text-fg-muted")}>Loading checks…</p>
        )}

        {state.kind === "error" && (
          <div className={cn(ROW, "pr-1.5")}>
            <p className="min-w-0 flex-1 truncate text-meta text-danger">{state.message}</p>
            <Button variant="ghost" size="sm" onClick={onRetry}>
              Retry
            </Button>
          </div>
        )}

        {state.kind === "ready" && checks.length === 0 && (
          <p className={cn(ROW, "text-meta text-fg-muted")}>
            No checks reported for this {entry.forge === "gitlab" ? "merge" : "pull"} request.
          </p>
        )}

        {visible.length > 0 && (
          <ul id="pull-checks-list" className="divide-y divide-line">
            {visible.map((check, index) => {
              const meta = CHECK_META[check.status];
              const firstRevealed = index === VISIBLE_CHECKS;
              return (
                <li
                  key={`${check.name}-${index}`}
                  ref={firstRevealed ? firstRevealedRef : undefined}
                  tabIndex={firstRevealed ? -1 : undefined}
                  aria-label={firstRevealed ? `${check.name}, ${check.status}` : undefined}
                  className={cn(ROW, "outline-none focus-visible:shadow-focus")}
                >
                  <Icon icon={meta.icon} className={cn("size-3.5", meta.tone)} />
                  <span className="min-w-0 flex-1 truncate font-mono text-meta text-fg-secondary">
                    {check.name}
                  </span>
                  <span className="shrink-0 text-meta text-fg-muted">{meta.label}</span>
                </li>
              );
            })}
          </ul>
        )}

        {overflow > 0 && (
          <button
            type="button"
            tabIndex={0}
            aria-expanded={expanded}
            aria-controls="pull-checks-list"
            onClick={toggleChecks}
            className={cn(
              ROW,
              "w-full cursor-pointer rounded-b-[calc(var(--radius-card)-1px)] border-t border-line pl-9 text-left text-meta text-fg-muted outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus",
            )}
          >
            {expanded ? "Show fewer" : `${overflow} more`}
          </button>
        )}
      </div>
    </PullSection>
  );
}
