import { User as UserIcon } from "@mynaui/icons-react";
import type { Agent, AgentIssueActivity } from "@scuttle/contracts";
import { useState } from "react";
import { Skeleton } from "skullet/react";
import { MarkdownView } from "@/components/thread/MarkdownView.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Identicon } from "@/components/ui/Identicon.tsx";
import { HorizontalSlidingIndicator } from "@/components/ui/SlidingTabIndicator.tsx";
import { useSlowLoading } from "@/lib/useSlowLoading.ts";
import { cn } from "@/lib/utils.ts";
import { formatRelativeIssueTime } from "./issueMeta.ts";

type ActivityTab = "all" | "comments" | "updates";

export function IssueActivityFeed({
  activities,
  agents,
  issueAgent,
}: {
  readonly activities: ReadonlyArray<AgentIssueActivity> | undefined;
  readonly agents: ReadonlyArray<Agent>;
  readonly issueAgent: Agent | undefined;
}) {
  const [activityTab, setActivityTab] = useState<ActivityTab>("all");
  const showSkeleton = useSlowLoading(activities === undefined);
  const visibleActivities = (activities ?? []).filter((item) => {
    if (activityTab === "comments") return item.kind === "comment";
    if (activityTab === "updates") return item.kind !== "comment";
    return true;
  });

  return (
    <div className="mt-6 border-t border-line pt-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-label font-medium text-fg-muted">Activity</h3>
        <div
          role="tablist"
          aria-label="Activity filter"
          className="relative flex items-center gap-0.5 rounded-control bg-panel p-0.5"
        >
          <HorizontalSlidingIndicator
            activeKey={activityTab}
            className="rounded-chip bg-selected"
          />
          {(
            [
              ["all", "All"],
              ["comments", "Comments"],
              ["updates", "Updates"],
            ] as const
          ).map(([tab, label]) => {
            const active = activityTab === tab;
            return (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActivityTab(tab)}
                className={cn(
                  "relative cursor-pointer rounded-chip px-2 py-0.5 text-meta font-medium outline-none transition-colors focus-visible:shadow-focus",
                  active ? "text-fg" : "text-fg-muted hover:text-fg-secondary",
                )}
              >
                <span className="relative z-10">{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <Skeleton loading={showSkeleton} label="Loading issue activity">
        {showSkeleton ? (
          <div className="space-y-3">
            <span skullet-own="" hidden />
            <div className="rounded-card bg-panel p-3 shadow-raised">
              <div className="mb-1.5 flex items-center gap-2">
                <span skullet-block="" className="size-4 rounded-full" />
                <span className="text-label font-medium text-fg">Architect</span>
                <span className="text-meta text-fg-faint">12m ago</span>
              </div>
              <p className="text-body text-fg">
                Reviewed the loading paths and verified layout stability across all surfaces.
              </p>
            </div>
            <div className="flex items-center gap-2 text-meta text-fg-muted">
              <span skullet-block="" className="size-3.5 rounded-full" />
              <span className="font-medium text-fg-secondary">You</span>
              <span className="min-w-0 flex-1 truncate">moved this issue to In Progress</span>
              <span className="shrink-0 text-fg-faint">1h ago</span>
            </div>
          </div>
        ) : activities === undefined ? null : (
          <div className="space-y-3">
            {visibleActivities.length === 0 ? (
              <p className="text-label text-fg-faint">No activity yet.</p>
            ) : (
              visibleActivities.map((item) => {
                const actorAgent = item.actorAgentId
                  ? agents.find((a) => a.id === item.actorAgentId)
                  : item.actorKind === "agent"
                    ? issueAgent
                    : undefined;
                const actorName =
                  item.actorKind === "agent" ? (actorAgent?.name ?? "Agent") : "You";
                if (item.kind === "comment") {
                  return (
                    <div key={item.id} className="rounded-card bg-panel p-3 shadow-raised">
                      <div className="mb-1.5 flex items-center gap-2">
                        {item.actorKind === "agent" && actorAgent ? (
                          <Identicon
                            name={actorAgent.name}
                            style={actorAgent.identiconStyle}
                            size="sm"
                          />
                        ) : (
                          <span className="grid size-4 place-items-center rounded-full bg-avatar text-on-avatar">
                            <Icon icon={UserIcon} className="size-[0.6875rem]" />
                          </span>
                        )}
                        <span className="text-label font-medium text-fg">{actorName}</span>
                        <span className="text-meta text-fg-faint">
                          {formatRelativeIssueTime(item.createdAt)}
                        </span>
                      </div>
                      <MarkdownView content={item.body} />
                    </div>
                  );
                }
                return (
                  <div key={item.id} className="flex items-center gap-2 text-meta text-fg-muted">
                    {item.actorKind === "agent" && actorAgent ? (
                      <Identicon
                        name={actorAgent.name}
                        style={actorAgent.identiconStyle}
                        size="sm"
                        className="size-3.5"
                      />
                    ) : (
                      <span className="grid size-3.5 place-items-center rounded-full bg-avatar text-on-avatar">
                        <Icon icon={UserIcon} className="size-[0.5625rem]" />
                      </span>
                    )}
                    <span className="font-medium text-fg-secondary">{actorName}</span>
                    <span className="min-w-0 flex-1 truncate">{item.body}</span>
                    <span className="shrink-0 text-fg-faint">
                      {formatRelativeIssueTime(item.createdAt)}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        )}
      </Skeleton>
    </div>
  );
}
