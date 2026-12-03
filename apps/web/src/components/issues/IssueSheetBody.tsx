import { Play as PlayIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { Agent, AgentIssue, UpdateIssueInput } from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import type { ActivityFilter, ActivityLoad } from "./IssueActivityFeed.tsx";
import { IssueCommentComposer } from "./IssueCommentComposer.tsx";
import { IssueConversation } from "./IssueConversation.tsx";
import { IssueDetailsPanel } from "./IssueDetailsPanel.tsx";
import { IssueDueDatePicker } from "./IssueDueDatePicker.tsx";
import {
  IssueAssigneePicker,
  IssueLabelsPicker,
  IssuePriorityPicker,
  IssueStatePicker,
} from "./IssuePropertyPickers.tsx";
import { IssueSheetTitle } from "./IssueSheetTitle.tsx";

const CHIP_CLASS =
  "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-control px-2 text-label font-medium outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-(--wash) focus-visible:shadow-focus data-popup-open:bg-(--wash)";

type SheetTab = "conversation" | "details";
const TABS: ReadonlyArray<readonly [SheetTab, string]> = [
  ["conversation", "Conversation"],
  ["details", "Details"],
];

interface IssueSheetBodyProps {
  readonly issue: AgentIssue;
  readonly agents: ReadonlyArray<Agent>;
  readonly allIssues: ReadonlyArray<AgentIssue>;
  readonly titleId: string;
  readonly onSelectIssue: (issue: AgentIssue) => void;
}

export function IssueSheetBody({
  issue,
  agents,
  allIssues,
  titleId,
  onSelectIssue,
}: IssueSheetBodyProps) {
  const navigate = useNavigate();
  const { updateIssue, loadIssueActivities, assignIssue, loadAgentDetail } = useWorkspaceActions();
  const activities = useWorkspaceSelector((s) => s.issueActivities[issue.id]);
  const ownerWorkLoaded = useWorkspaceSelector((s) => s.agentWork[issue.agentId] !== undefined);
  const [tab, setTab] = useState<SheetTab>("conversation");
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<{
    readonly issueId: string;
    readonly attempt: number;
    readonly status: ActivityLoad;
  }>({ issueId: issue.id, attempt: 0, status: "loading" });
  const [error, setError] = useState<{ readonly issueId: string; readonly text: string } | null>(
    null,
  );
  const [running, setRunning] = useState(false);
  const [scrollToActivity, setScrollToActivity] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef(new Map<SheetTab, HTMLButtonElement>());

  const owner = agents.find((agent) => agent.id === issue.agentId);
  const assignee = issue.assignee;
  const runner =
    assignee.kind === "agent" ? agents.find((agent) => agent.id === assignee.agentId) : owner;
  const activityLoad =
    load.issueId === issue.id && load.attempt === attempt ? load.status : "loading";
  const visibleError = error?.issueId === issue.id ? error.text : null;

  useEffect(() => {
    let active = true;
    const settle = (status: ActivityLoad) => {
      if (active) setLoad({ issueId: issue.id, attempt, status });
    };
    loadIssueActivities(issue.agentId, issue.id).then(
      () => settle("ready"),
      () => settle("error"),
    );
    return () => {
      active = false;
    };
  }, [issue.agentId, issue.id, attempt]);

  useEffect(() => {
    if (!ownerWorkLoaded) void loadAgentDetail(issue.agentId).catch(() => undefined);
  }, [issue.agentId, ownerWorkLoaded]);

  useEffect(() => {
    if (scrollToActivity === null) return;
    const node = scrollRef.current?.querySelector(`[data-activity-id="${scrollToActivity}"]`);
    if (!node) return;
    node.scrollIntoView({ block: "nearest" });
    setScrollToActivity(null);
  }, [scrollToActivity, activities]);

  const fail = (err: unknown, fallback: string) =>
    setError({ issueId: issue.id, text: describeApiError(err, fallback) });

  const patch = (input: UpdateIssueInput) => {
    setError(null);
    return updateIssue(issue.agentId, issue.id, { ...input, actor: "user" }).then(
      () => true,
      (err: unknown) => {
        fail(err, "The change was not saved.");
        return false;
      },
    );
  };

  const runWithAgent = async () => {
    if (running || runner === undefined) return;
    setRunning(true);
    setError(null);
    try {
      await assignIssue(issue.agentId, issue.id, { mode: "agent", agentId: runner.id });
      void navigate({ to: "/agents/$agentId", params: { agentId: runner.id } });
    } catch (err) {
      fail(err, `${runner.name} could not start this issue.`);
    } finally {
      setRunning(false);
    }
  };

  const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    event.stopPropagation();
    const next: SheetTab = tab === "conversation" ? "details" : "conversation";
    setTab(next);
    tabRefs.current.get(next)?.focus();
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto w-full max-w-[48rem] px-5 pt-1 pb-6">
          <IssueSheetTitle
            id={titleId}
            issueId={issue.id}
            title={issue.title}
            onRename={(title) => void patch({ title })}
          />
          <div className="-mx-2 mt-2 flex flex-wrap items-center gap-0.5">
            <IssueStatePicker
              value={issue.state}
              className={CHIP_CLASS}
              onChange={(state) => state !== issue.state && void patch({ state })}
            />
            <IssuePriorityPicker
              value={issue.priority}
              className={CHIP_CLASS}
              onChange={(priority) => priority !== issue.priority && void patch({ priority })}
            />
            <IssueAssigneePicker
              assignee={issue.assignee}
              agents={agents}
              className={CHIP_CLASS}
              onChange={(assignee) => void patch({ assignee })}
            />
            <IssueDueDatePicker
              value={issue.dueDate ?? null}
              className={CHIP_CLASS}
              onChange={(dueDate) => void patch({ dueDate })}
            />
            <IssueLabelsPicker
              labels={issue.labels}
              className={CHIP_CLASS}
              onChange={(labels) => void patch({ labels })}
            />
          </div>
          {issue.assignedThreadId === undefined && runner !== undefined && (
            <Button
              variant="secondary"
              size="md"
              className="mt-2"
              disabled={running}
              onClick={() => void runWithAgent()}
            >
              <Icon icon={PlayIcon} />
              {running ? "Starting…" : `Run with ${runner.name}`}
            </Button>
          )}
          {visibleError !== null && (
            <p role="alert" className="mt-2 text-label text-danger">
              {visibleError}
            </p>
          )}

          <div
            role="tablist"
            aria-label="Issue sections"
            onKeyDown={onTabKeyDown}
            className="sticky top-0 z-10 -mx-5 mt-4 mb-4 flex gap-5 border-b border-line bg-canvas px-5"
          >
            {TABS.map(([value, label]) => (
              <button
                key={value}
                ref={(node) => {
                  if (node) tabRefs.current.set(value, node);
                }}
                type="button"
                role="tab"
                id={`issue-tab-${value}`}
                aria-selected={tab === value}
                aria-controls={`issue-panel-${value}`}
                tabIndex={tab === value ? 0 : -1}
                onClick={() => setTab(value)}
                className={cn(
                  "-mb-px cursor-pointer border-b-2 py-2 text-label font-medium outline-none transition-colors focus-visible:shadow-focus",
                  tab === value
                    ? "border-primary text-fg"
                    : "border-transparent text-fg-muted hover:text-fg-secondary",
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <div role="tabpanel" id={`issue-panel-${tab}`} aria-labelledby={`issue-tab-${tab}`}>
            {tab === "conversation" ? (
              <IssueConversation
                issue={issue}
                owner={owner}
                agents={agents}
                activities={activities}
                activityLoad={activityLoad}
                onRetryActivity={() => setAttempt((n) => n + 1)}
                filter={filter}
                onFilterChange={setFilter}
                onSaveDescription={(description) => patch({ description })}
              />
            ) : (
              <IssueDetailsPanel
                issue={issue}
                owner={owner}
                allIssues={allIssues}
                onPatch={(input) => void patch(input)}
                onSelectIssue={onSelectIssue}
              />
            )}
          </div>
        </div>
      </div>
      {tab === "conversation" && (
        <IssueCommentComposer
          issue={issue}
          agents={agents}
          filesRoot={owner?.projectPath}
          onPosted={(activity) => {
            if (filter === "updates") setFilter("all");
            setScrollToActivity(activity.id);
          }}
        />
      )}
    </div>
  );
}
