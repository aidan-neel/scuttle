import { Refresh as RefreshIcon, User as UserIcon } from "@mynaui/icons-react";
import type { Agent, AgentIssueActivity } from "@scuttle/contracts";
import { Skeleton } from "skullet/react";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { MarkdownView } from "@/components/thread/MarkdownView.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { HorizontalSlidingIndicator } from "@/components/ui/SlidingTabIndicator.tsx";
import { useSlowLoading } from "@/lib/useSlowLoading.ts";
import { cn } from "@/lib/utils.ts";
import { formatRelativeIssueTime } from "./issueMeta.ts";

export type ActivityFilter = "all" | "comments" | "updates";

export type ActivityLoad = "loading" | "error" | "ready";

const FILTERS: ReadonlyArray<readonly [ActivityFilter, string]> = [
  ["all", "All"],
  ["comments", "Comments"],
  ["updates", "Updates"],
];

const EMPTY_TEXT: Readonly<Record<ActivityFilter, string>> = {
  all: "No activity yet.",
  comments: "No comments yet.",
  updates: "No updates yet.",
};

const matchesActivityFilter = (item: AgentIssueActivity, filter: ActivityFilter) =>
  filter === "all" || (filter === "comments") === (item.kind === "comment");

function ActorMark({
  agent,
  small,
}: {
  readonly agent: Agent | undefined;
  readonly small: boolean;
}) {
  if (agent) {
    return (
      <BotIdenticon
        avatar={botAvatarFor(agent)}
        size="sm"
        className={small ? "size-3.5" : undefined}
      />
    );
  }
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center rounded-full bg-avatar text-on-avatar",
        small ? "size-3.5" : "size-4",
      )}
    >
      <Icon icon={UserIcon} className={small ? "size-[0.5625rem]" : "size-[0.6875rem]"} />
    </span>
  );
}

interface IssueActivityFeedProps {
  readonly activities: ReadonlyArray<AgentIssueActivity> | undefined;
  readonly load: ActivityLoad;
  readonly onRetry: () => void;
  readonly filter: ActivityFilter;
  readonly onFilterChange: (filter: ActivityFilter) => void;
  readonly agents: ReadonlyArray<Agent>;
  readonly issueAgent: Agent | undefined;
}

export function IssueActivityFeed({
  activities,
  load,
  onRetry,
  filter,
  onFilterChange,
  agents,
  issueAgent,
}: IssueActivityFeedProps) {
  const showSkeleton = useSlowLoading(load === "loading" && activities === undefined);
  const visible = (activities ?? []).filter((item) => matchesActivityFilter(item, filter));

  return (
    <section aria-label="Activity" className="mt-6">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-label font-medium text-fg">Activity</h3>
        <div
          role="radiogroup"
          aria-label="Show activity"
          className="relative flex items-center gap-0.5 rounded-control bg-panel p-0.5"
        >
          <HorizontalSlidingIndicator activeKey={filter} className="rounded-chip bg-selected" />
          {FILTERS.map(([value, label]) => (
            <button
              key={value}
              type="button"
              tabIndex={0}
              role="radio"
              aria-checked={filter === value}
              onClick={() => onFilterChange(value)}
              className={cn(
                "relative cursor-pointer rounded-chip px-2 py-0.5 text-meta font-medium outline-none transition-colors focus-visible:shadow-focus",
                filter === value ? "text-fg" : "text-fg-muted hover:text-fg-secondary",
              )}
            >
              <span className="relative z-10">{label}</span>
            </button>
          ))}
        </div>
      </div>

      {load === "error" && activities === undefined ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-card border border-danger/30 bg-danger/8 px-3 py-2 text-label text-fg"
        >
          <span>Activity did not load.</span>
          <Button variant="secondary" size="sm" onClick={onRetry}>
            <Icon icon={RefreshIcon} />
            Try again
          </Button>
        </div>
      ) : (
        <Skeleton loading={showSkeleton} label="Loading issue activity">
          {showSkeleton ? (
            <div className="space-y-3">
              <span skullet-own="" hidden />
              <div className="rounded-card bg-panel p-3 shadow-raised">
                <div className="mb-1.5 flex items-center gap-2">
                  <span skullet-block="" className="size-4 rounded-full" />
                  <span className="text-label font-medium text-fg">Architect</span>
                  <span className="text-meta text-fg-muted">12m ago</span>
                </div>
                <p className="text-body text-fg">Reviewed the loading paths across surfaces.</p>
              </div>
            </div>
          ) : activities === undefined ? null : visible.length === 0 ? (
            <p className="text-label text-fg-muted">{EMPTY_TEXT[filter]}</p>
          ) : (
            <ol className="space-y-3">
              {visible.map((item) => {
                const actorAgent = item.actorAgentId
                  ? agents.find((a) => a.id === item.actorAgentId)
                  : item.actorKind === "agent"
                    ? issueAgent
                    : undefined;
                const actorName = item.actorKind === "agent" ? (actorAgent?.name ?? "Bot") : "You";
                const time = formatRelativeIssueTime(item.createdAt);
                if (item.kind === "comment") {
                  return (
                    <li
                      key={item.id}
                      data-activity-id={item.id}
                      className="min-w-0 scroll-mt-4 rounded-card bg-panel p-3 shadow-raised"
                    >
                      <div className="mb-1.5 flex items-center gap-2">
                        <ActorMark agent={actorAgent} small={false} />
                        <span className="text-label font-medium text-fg">{actorName}</span>
                        <time dateTime={item.createdAt} className="text-meta text-fg-muted">
                          {time}
                        </time>
                      </div>
                      <div className="min-w-0 break-words">
                        <MarkdownView content={item.body} />
                      </div>
                    </li>
                  );
                }
                return (
                  <li
                    key={item.id}
                    data-activity-id={item.id}
                    className="flex min-w-0 items-start gap-2 text-meta text-fg-muted"
                  >
                    <span className="mt-0.5">
                      <ActorMark agent={actorAgent} small />
                    </span>
                    <p className="min-w-0 flex-1 break-words">
                      <span className="font-medium text-fg-secondary">{actorName}</span> {item.body}{" "}
                      <time dateTime={item.createdAt} className="whitespace-nowrap">
                        {time}
                      </time>
                    </p>
                  </li>
                );
              })}
            </ol>
          )}
        </Skeleton>
      )}
    </section>
  );
}
