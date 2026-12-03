import {
  Plus as PlusIcon,
  ChevronDown as ChevronDownIcon,
  Calendar as CalendarIcon,
  TrashTwo as TrashTwoIcon,
  EditOne as EditOneIcon,
  Play as PlayIcon,
} from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { ScheduledTask, ScheduledTaskRun, ScheduledTaskRunStatus } from "@scuttle/contracts";
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Skeleton } from "skullet/react";
import { Button } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { upsertById } from "@/lib/collections.ts";
import { getPlatformApi, usePlatformEvents } from "@/lib/platformEvents.ts";
import { cn } from "@/lib/utils";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { CreateScheduleDialog } from "./CreateScheduleDialog.tsx";
import { SettingsGroup } from "./primitives.tsx";
import { ScheduleRunsSkeleton, SchedulesListSkeleton } from "./SettingsSkeletons.tsx";
import {
  formatAgo,
  formatNextRun,
  formatRunDuration,
  formatScheduleSummary,
  isScheduleFinished,
} from "./schedulesModel.ts";

let cachedSchedules: ReadonlyArray<ScheduledTask> | null = null;
const cachedScheduleRuns = new Map<string, ReadonlyArray<ScheduledTaskRun>>();

type ListState =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly tasks: ReadonlyArray<ScheduledTask> }
  | { readonly kind: "error"; readonly message: string };

type RunsState =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly runs: ReadonlyArray<ScheduledTaskRun> }
  | { readonly kind: "error"; readonly message: string };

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

const withMember = (
  ids: ReadonlySet<string>,
  id: string,
  present: boolean,
): ReadonlySet<string> => {
  const next = new Set(ids);
  if (present) next.add(id);
  else next.delete(id);
  return next;
};

const RUN_HISTORY_LIMIT = 8;
const TICK_MS = 30_000;

function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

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
      ) : state.runs.length === 0 ? (
        <p className="py-2 text-label text-fg-muted">No runs yet.</p>
      ) : (
        <ul aria-label="Run history" className="space-y-0.5 py-1">
          {state.runs.slice(0, RUN_HISTORY_LIMIT).map((run) => (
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

function ScheduleRow({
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
          <Button variant="ghost" size="icon-sm" aria-label={`Edit ${task.name}`} onClick={onEdit}>
            <Icon icon={EditOneIcon} />
          </Button>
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
            aria-label={task.enabled ? `Pause ${task.name}` : `Resume ${task.name}`}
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

function EmptyState({ onCreate }: { readonly onCreate: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
      <span className="grid size-9 place-items-center rounded-full bg-fg/6 text-fg-muted">
        <Icon icon={CalendarIcon} className="size-[1.1875rem]" />
      </span>
      <div className="space-y-1">
        <p className="text-body font-medium text-fg">No schedules</p>
      </div>
      <Button variant="secondary" size="md" onClick={onCreate}>
        <Icon icon={PlusIcon} />
        New schedule
      </Button>
    </div>
  );
}

export function SchedulesSection() {
  const projects = useWorkspaceSelector((state) => state.projects);
  const now = useNow();
  const [list, setList] = useState<ListState>(() =>
    cachedSchedules !== null ? { kind: "ready", tasks: cachedSchedules } : { kind: "loading" },
  );
  const [reloadKey, setReloadKey] = useState(0);
  const [runs, setRuns] = useState<Readonly<Record<string, RunsState>>>({});
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<ScheduledTask | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState<ScheduledTask | null>(null);

  useEffect(() => {
    let active = true;
    void getPlatformApi()
      .then((api) => api.listScheduledTasks())
      .then((tasks) => {
        cachedSchedules = tasks;
        if (active) setList({ kind: "ready", tasks });
      })
      .catch((cause: unknown) => {
        if (active && cachedSchedules === null) {
          setList({ kind: "error", message: describeApiError(cause, "Could not load schedules.") });
        }
      });
    return () => {
      active = false;
    };
  }, [reloadKey]);

  const updateTasks = (
    transform: (tasks: ReadonlyArray<ScheduledTask>) => ReadonlyArray<ScheduledTask>,
  ) =>
    setList((current) => {
      if (current.kind !== "ready") return current;
      const tasks = transform(current.tasks);
      cachedSchedules = tasks;
      return { kind: "ready", tasks };
    });
  const upsertTask = (task: ScheduledTask) => updateTasks((tasks) => upsertById(tasks, task));
  const removeTask = (taskId: string) =>
    updateTasks((tasks) => tasks.filter((task) => task.id !== taskId));

  const upsertRun = (run: ScheduledTaskRun) =>
    setRuns((current) => {
      const existing = current[run.taskId];
      if (existing?.kind !== "ready") return current;
      const nextRuns = upsertById(existing.runs, run);
      cachedScheduleRuns.set(run.taskId, nextRuns);
      return { ...current, [run.taskId]: { kind: "ready", runs: nextRuns } };
    });

  usePlatformEvents((event) => {
    if (event.kind === "schedule.updated") upsertTask(event.task);
    else if (event.kind === "schedule.deleted") removeTask(event.taskId);
    else if (event.kind === "schedule.run.upserted") upsertRun(event.run);
  });

  const setFlag = (taskId: string, on: boolean) =>
    setBusy((current) => withMember(current, taskId, on));
  const setError = (taskId: string, message: string | undefined) =>
    setErrors((current) => {
      const { [taskId]: _previous, ...rest } = current;
      return message === undefined ? rest : { ...rest, [taskId]: message };
    });
  const loadRuns = (taskId: string) => {
    const cached = cachedScheduleRuns.get(taskId);
    setRuns((current) => ({
      ...current,
      [taskId]: cached !== undefined ? { kind: "ready", runs: cached } : { kind: "loading" },
    }));
    void getPlatformApi()
      .then((api) => api.listScheduledTaskRuns(taskId))
      .then((items) => {
        cachedScheduleRuns.set(taskId, items);
        setRuns((current) => ({ ...current, [taskId]: { kind: "ready", runs: items } }));
      })
      .catch((cause: unknown) => {
        if (!cachedScheduleRuns.has(taskId)) {
          setRuns((current) => ({
            ...current,
            [taskId]: { kind: "error", message: describeApiError(cause, "Could not load runs.") },
          }));
        }
      });
  };
  const toggleHistory = (taskId: string) => {
    const opening = !expanded.has(taskId);
    setExpanded((current) => withMember(current, taskId, opening));
    if (opening) loadRuns(taskId);
  };
  const mutate = async (task: ScheduledTask, action: () => Promise<void>, fallback: string) => {
    setFlag(task.id, true);
    setError(task.id, undefined);
    try {
      await action();
    } catch (cause) {
      setError(task.id, describeApiError(cause, fallback));
    }
    setFlag(task.id, false);
  };
  const toggleEnabled = (task: ScheduledTask, enabled: boolean) => {
    upsertTask({ ...task, enabled });
    void mutate(
      task,
      async () => {
        try {
          upsertTask(await (await getPlatformApi()).updateScheduledTask(task.id, { enabled }));
        } catch (cause) {
          upsertTask(task);
          throw cause;
        }
      },
      enabled ? "Could not resume the schedule." : "Could not pause the schedule.",
    );
  };
  const runNow = (task: ScheduledTask) =>
    void mutate(
      task,
      async () => upsertRun(await (await getPlatformApi()).runScheduledTaskNow(task.id)),
      "Could not start the run.",
    );
  const projectName = (projectId: string) =>
    projects.find((project) => project.id === projectId)?.name ?? "Removed project";
  const openEditor = (task: ScheduledTask | null) => {
    setEditing(task);
    setEditorOpen(true);
  };
  const openCreate = () => openEditor(null);

  return (
    <>
      <SettingsGroup
        title="Schedules"
        action={
          list.kind === "ready" && list.tasks.length > 0 ? (
            <Button variant="ghost" size="sm" onClick={openCreate}>
              <Icon icon={PlusIcon} />
              New schedule
            </Button>
          ) : undefined
        }
      >
        {list.kind === "error" ? (
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <p role="alert" className="min-w-0 text-label text-danger">
              {list.message}
            </p>
            <Button variant="secondary" size="sm" onClick={() => setReloadKey((key) => key + 1)}>
              Retry
            </Button>
          </div>
        ) : (
          <Skeleton
            loading={list.kind === "loading"}
            id="settings-schedules"
            label="Loading schedules"
          >
            {list.kind === "loading" ? (
              <SchedulesListSkeleton />
            ) : list.tasks.length === 0 ? (
              <EmptyState onCreate={openCreate} />
            ) : (
              <div className="divide-y divide-line">
                {list.tasks.map((task) => (
                  <ScheduleRow
                    key={task.id}
                    task={task}
                    projectName={projectName(task.projectId)}
                    now={now}
                    runs={runs[task.id]}
                    expanded={expanded.has(task.id)}
                    busy={busy.has(task.id)}
                    error={errors[task.id]}
                    onToggleHistory={() => toggleHistory(task.id)}
                    onToggleEnabled={(enabled) => toggleEnabled(task, enabled)}
                    onRunNow={() => runNow(task)}
                    onEdit={() => openEditor(task)}
                    onDelete={() => {
                      setDeleting(task);
                      setDeleteOpen(true);
                    }}
                  />
                ))}
              </div>
            )}
          </Skeleton>
        )}
      </SettingsGroup>
      <CreateScheduleDialog
        open={editorOpen}
        task={editing}
        onOpenChange={setEditorOpen}
        onSaved={upsertTask}
      />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete schedule?"
        description={
          deleting === null
            ? ""
            : `“${deleting.name}” stops running. Threads from past runs stay where they are.`
        }
        confirmLabel="Delete schedule"
        onConfirm={async () => {
          if (deleting === null) return;
          await (await getPlatformApi()).deleteScheduledTask(deleting.id);
          removeTask(deleting.id);
        }}
      />
    </>
  );
}
