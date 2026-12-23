import {
  ChevronDown as ChevronDownIcon,
  EditOne as EditOneIcon,
  Play as PlayIcon,
  TrashTwo as TrashTwoIcon,
} from "@mynaui/icons-react";
import type { ScheduledTask, ScheduledTaskRun, ScheduledTaskRunStatus } from "@scuttle/contracts";
import { Link } from "@tanstack/react-router";
import { Skeleton } from "skullet/react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { cn } from "@/lib/utils";
import { ScheduleRunsSkeleton } from "./SettingsSkeletons.tsx";
import {
  formatAgo,
  formatNextRun,
  formatRunDuration,
  formatScheduleSummary,
  isScheduleFinished,
} from "./schedulesModel.ts";

export type LoadState<T> =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly items: ReadonlyArray<T> }
  | { readonly kind: "error"; readonly message: string };

export type RunsState = LoadState<ScheduledTaskRun>;

const RUN_DOT: Record<ScheduledTaskRunStatus, string> = {
  running: "bg-warning",
  completed: "bg-success",
  failed: "bg-danger",
};

const RUN_LABEL: Record<ScheduledTaskRunStatus, string> = {
  running: "Running",
  completed: "Completed",
  failed: "Failed",
};

const nextRunLabel = (task: ScheduledTask, now: number): string => {
  if (task.lastStatus === "running") return "Running now";
  if (isScheduleFinished(task)) return "Finished";
  return formatNextRun(task.nextRunAt, { enabled: task.enabled, now });
};

const RUN_HISTORY_LIMIT = 8;

function StatusDot({ status }: { readonly status: ScheduledTaskRunStatus | undefined }) {
  return (
    <span
      aria-hidden
      className={cn(
        "size-1.5 shrink-0 rounded-full",
        status === undefined ? "bg-fg-faint" : RUN_DOT[status],
      )}
    />
  );
}

function RunHistory({ state, now }: { readonly state: RunsState; readonly now: number }) {
  if (state.kind === "error") {
    return <p className="py-2 text-label text-danger">{state.message}</p>;
  }
  return (
    <Skeleton loading={state.kind === "loading"} label="Loading runs">
      {state.kind === "loading" ? (
        <div>
          <span skullet-own="" hidden />
          <ScheduleRunsSkeleton />
        </div>
      ) : state.items.length === 0 ? (
        <p className="py-2 text-label text-fg-muted">No runs yet.</p>
      ) : (
        <ul aria-label="Run history" className="space-y-0.5 py-1">
          {state.items.slice(0, RUN_HISTORY_LIMIT).map((run) => (
            <li key={run.id} className="flex min-w-0 items-center gap-2 py-1 text-label">
              <StatusDot status={run.status} />
              <span className="w-20 shrink-0 text-fg-secondary">{RUN_LABEL[run.status]}</span>
              <span
                className="w-16 shrink-0 tabular-nums text-fg-muted"
                title={new Date(run.startedAt).toLocaleString()}
              >
                {formatAgo(run.startedAt, now)}
              </span>
              <span className="w-14 shrink-0 tabular-nums text-fg-faint">
                {run.completedAt === undefined
                  ? ""
                  : formatRunDuration(run.startedAt, run.completedAt)}
              </span>
              <span className="min-w-0 flex-1 truncate text-danger" title={run.error}>
                {run.error ?? ""}
              </span>
              {run.threadId !== undefined && (
                <Link
                  tabIndex={0}
                  to="/threads/$threadId"
                  params={{ threadId: run.threadId }}
                  className="shrink-0 rounded-chip px-1.5 text-fg-secondary outline-none hover:text-fg hover:underline focus-visible:shadow-focus"
                >
                  Open thread
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
    </Skeleton>
  );
}

export function ScheduleRow({
  task,
  projectName,
  now,
  runs,
  expanded,
  busy,
  error,
  onToggleHistory,
  onToggleEnabled,
  onRunNow,
  onEdit,
  onDelete,
}: {
  readonly task: ScheduledTask;
  readonly projectName: string;
  readonly now: number;
  readonly runs: RunsState | undefined;
  readonly expanded: boolean;
  readonly busy: boolean;
  readonly error: string | undefined;
  readonly onToggleHistory: () => void;
  readonly onToggleEnabled: (enabled: boolean) => void;
  readonly onRunNow: () => void;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
}) {
  const historyId = `schedule-history-${task.id}`;
  const running = task.lastStatus === "running";
  return (
    <div className="px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-64">
          <div className="flex min-w-0 items-center gap-2">
            <StatusDot status={task.lastStatus} />
            <span className="min-w-0 truncate text-body text-fg">{task.name}</span>
            <span className="max-w-40 shrink-0 truncate rounded-chip bg-fg/6 px-1.5 text-meta leading-5 text-fg-secondary">
              {projectName}
            </span>
          </div>
          <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 pl-3.5 text-label text-fg-muted">
            <span className="truncate" title={task.cronExpression ?? task.timezone}>
              {formatScheduleSummary(task)}
            </span>
            <span aria-hidden className="text-fg-faint">
              ·
            </span>
            <span className="tabular-nums">{nextRunLabel(task, now)}</span>
            <span aria-hidden className="text-fg-faint">
              ·
            </span>
            <button
              type="button"
              tabIndex={0}
              aria-expanded={expanded}
              aria-controls={historyId}
              onClick={onToggleHistory}
              className="group/history inline-flex cursor-pointer items-center gap-0.5 rounded-chip tabular-nums outline-none hover:text-fg focus-visible:shadow-focus"
            >
              {task.runCount} {task.runCount === 1 ? "run" : "runs"}
              <Icon
                icon={ChevronDownIcon}
                className={cn(
                  "size-[0.8125rem] text-fg-faint transition-transform duration-150 ease-out group-hover/history:text-fg-muted",
                  expanded && "rotate-180",
                )}
              />
            </button>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button variant="secondary" size="sm" disabled={busy || running} onClick={onRunNow}>
            <Icon icon={PlayIcon} />
            Run now
          </Button>
          {!task.automation && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Edit ${task.name}`}
              onClick={onEdit}
            >
              <Icon icon={EditOneIcon} />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Delete ${task.name}`}
            onClick={onDelete}
            className="hover:text-danger"
          >
            <Icon icon={TrashTwoIcon} />
          </Button>
          <Switch
            checked={task.enabled}
            onCheckedChange={onToggleEnabled}
            disabled={busy}
            aria-label={`Enable ${task.name}`}
            className="ml-2"
          />
        </div>
      </div>
      {(error ?? task.lastError) !== undefined && (
        <p
          role={error === undefined ? undefined : "alert"}
          className="mt-1.5 pl-3.5 text-label text-danger"
        >
          {error ?? task.lastError}
        </p>
      )}
      {expanded && (
        <div id={historyId} className="mt-2 ml-3.5 border-t border-line pt-1">
          <RunHistory state={runs ?? { kind: "loading" }} now={now} />
        </div>
      )}
    </div>
  );
}
