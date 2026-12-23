import { Menu } from "@base-ui/react/menu";
import {
  Check as CheckIcon,
  ChevronDown as ChevronDownIcon,
  Refresh as RefreshIcon,
} from "@mynaui/icons-react";
import type { Agent, AgentIssueActivity } from "@scuttle/contracts";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { Skeleton } from "skullet/react";
import { MarkdownView } from "@/components/thread/MarkdownView.tsx";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { personDitherUri } from "@/components/ui/ditherPixels.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { MENU_ITEM_CLASS, MenuPopup } from "@/components/ui/Menu.tsx";
import { useSlowLoading } from "@/lib/useSlowLoading.ts";
import { cn } from "@/lib/utils.ts";
import { formatRelativeIssueTime } from "./issueMeta.ts";

export type ActivityFilter = "all" | "comments" | "updates";
export type ActivityLoad = "loading" | "error" | "ready";

const FILTER_LABELS: Readonly<Record<ActivityFilter, string>> = {
  all: "Activity",
  comments: "Comments",
  updates: "Updates",
};

const FILTER_OPTIONS: ReadonlyArray<readonly [ActivityFilter, string]> = [
  ["all", "Everything"],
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

function ActorMark({ agent }: { readonly agent: Agent | undefined }) {
  if (agent) {
    return <BotIdenticon avatar={botAvatarFor(agent)} size="sm" className="size-5" />;
  }
  return (
    <img
      src={personDitherUri()}
      alt=""
      aria-hidden
      draggable={false}
      className="pixelated size-5 shrink-0 rounded-full"
    />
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
    <section aria-label="Activity" className="mt-8">
      <div className="mb-3">
        <Menu.Root modal={false}>
          <Menu.Trigger
            tabIndex={0}
            className="-ml-2 inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-control px-2 text-body font-medium text-fg outline-none transition-colors hover:bg-(--wash) focus-visible:shadow-focus data-popup-open:bg-(--wash)"
          >
            <span>{FILTER_LABELS[filter]}</span>
            <Icon icon={ChevronDownIcon} className="size-3.5 text-fg-muted" />
          </Menu.Trigger>
          <MenuPopup label="Filter activity" align="start" className="w-40">
            {FILTER_OPTIONS.map(([value, label]) => (
              <Menu.Item
                key={value}
                className={MENU_ITEM_CLASS}
                onClick={() => onFilterChange(value)}
              >
                <span className="flex-1">{label}</span>
                {filter === value && <Icon icon={CheckIcon} className="size-3.5 text-fg" />}
              </Menu.Item>
            ))}
          </MenuPopup>
        </Menu.Root>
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
            <div className="space-y-4">
              <span skullet-own="" hidden />
              <div className="flex gap-2.5">
                <span skullet-block="" className="size-5 shrink-0 rounded-full" />
                <div className="space-y-1.5">
                  <span className="block text-label font-medium text-fg">Architect</span>
                  <p className="text-body text-fg-secondary">
                    Reviewed the loading paths across surfaces.
                  </p>
                </div>
              </div>
            </div>
          ) : activities === undefined ? null : visible.length === 0 ? (
            <p className="text-label text-fg-muted">{EMPTY_TEXT[filter]}</p>
          ) : (
            <ol className="space-y-5">
              {visible.map((item) => {
                const actorAgent = item.actorAgentId
                  ? agents.find((a) => a.id === item.actorAgentId)
                  : item.actorKind === "agent"
                    ? issueAgent
                    : undefined;
                const actorName =
                  item.actorKind === "agent" ? (actorAgent?.name ?? "Agent") : "You";
                const time = formatRelativeIssueTime(item.createdAt);
                if (item.kind === "comment") {
                  return (
                    <li
                      key={item.id}
                      data-activity-id={item.id}
                      className="group/entry flex min-w-0 scroll-mb-6 gap-2.5"
                    >
                      <span className="mt-0.5 shrink-0">
                        <ActorMark agent={actorAgent} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline gap-2">
                          <span className="text-body font-medium text-fg">{actorName}</span>
                          <time
                            dateTime={item.createdAt}
                            className="shrink-0 text-meta text-fg-muted opacity-0 transition-opacity group-hover/entry:opacity-100"
                          >
                            {time}
                          </time>
                        </div>
                        <div className="mt-0.5 min-w-0 break-words text-fg-secondary">
                          <MarkdownView content={item.body} />
                        </div>
                      </div>
                    </li>
                  );
                }
                return (
                  <li
                    key={item.id}
                    data-activity-id={item.id}
                    className="group/entry flex min-w-0 items-center gap-2.5 text-label text-fg-muted"
                  >
                    <span className="shrink-0">
                      <ActorMark agent={actorAgent} />
                    </span>
                    <p className="flex min-w-0 flex-1 items-baseline gap-2 break-words">
                      <span>
                        <span className={cn("font-medium text-fg-secondary")}>{actorName}</span>{" "}
                        {item.body}
                      </span>
                      <time
                        dateTime={item.createdAt}
                        className="shrink-0 text-meta text-fg-faint opacity-0 transition-opacity group-hover/entry:opacity-100"
                      >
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
