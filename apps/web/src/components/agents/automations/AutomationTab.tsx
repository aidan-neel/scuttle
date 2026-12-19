import { ChevronRight, ClockCircle, Plus } from "@mynaui/icons-react";
import type { Agent, ScheduledTask } from "@scuttle/contracts";
import { describeApiError } from "@scuttle/client-runtime";
import { useState, useEffect } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { useAutomations, useRuns } from "./useAutomations.ts";
import { cadenceText, dayText, localTime, sourceText } from "./scheduleView.ts";
import { Setup } from "./Setup.tsx";
import { Overview } from "./Overview.tsx";
import { RunDetail } from "./RunDetail.tsx";

export function AgentTabs({
  open,
  onChange,
}: {
  open: boolean;
  onChange: (open: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-1">
      <Button
        variant="ghost"
        aria-pressed={!open}
        className={!open ? "bg-fg/10 text-fg" : ""}
        onClick={() => onChange(false)}
      >
        Conversation
      </Button>
      <Button
        variant="ghost"
        aria-pressed={open}
        className={open ? "bg-fg/10 text-fg" : ""}
        onClick={() => onChange(true)}
      >
        <Icon icon={ClockCircle} className="text-input" />
        Automations
      </Button>
    </div>
  );
}

const columns = "grid-cols-[minmax(0,1fr)_8rem_8rem_6rem_11rem_7rem_1rem] items-center gap-3";
const results = { running: "Running", failed: "Failed", completed: "Completed" };

function AutomationList({
  tasks,
  now,
  select,
  create,
}: {
  tasks: readonly ScheduledTask[];
  now: Date;
  select: (id: string) => void;
  create: () => void;
}) {
  const button = (
    <Button variant="primary" onClick={create}>
      <Icon icon={Plus} />
      New automation
    </Button>
  );
  if (!tasks.length)
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 text-body text-fg-secondary">
        No automations yet.
        {button}
      </div>
    );
  return (
    <div className="@container mx-auto max-w-[62rem] pt-10">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[1.375rem] font-medium tracking-tight">Automations</h2>
        {button}
      </header>
      <div className={"hidden h-10 px-3 text-label text-fg-muted @min-[55rem]:grid " + columns}>
        {["Name", "Cadence", "Sources", "Status", "Next run", "Last run"].map((title) => (
          <span key={title}>{title}</span>
        ))}
      </div>
      <ul className="divide-y divide-dialog-line border-y border-dialog-line">
        {tasks
          .toSorted((a, b) => Number(b.enabled) - Number(a.enabled))
          .map((task) => {
            const config = task.automation!;
            const next = task.enabled && task.nextRunAt ? new Date(task.nextRunAt) : null;
            return (
              <li key={task.id}>
                <button
                  type="button"
                  tabIndex={0}
                  onClick={() => select(task.id)}
                  className={
                    "flex min-h-14 w-full cursor-pointer flex-wrap rounded-control px-3 py-3 text-left text-label text-fg-secondary outline-none hover:bg-(--wash) focus-visible:shadow-focus @min-[55rem]:grid " +
                    columns
                  }
                >
                  <span className="w-full truncate text-body font-medium text-fg" title={task.name}>
                    {task.name}
                  </span>
                  <span className="truncate">{cadenceText(config.cadence)}</span>
                  <span>{sourceText(config)}</span>
                  <span className="flex items-center gap-2">
                    <span
                      className={
                        "size-2 rounded-full " + (task.enabled ? "bg-success" : "bg-warning")
                      }
                    />
                    {task.enabled ? "Active" : "Paused"}
                  </span>
                  <span>
                    <span className="text-fg-muted @min-[55rem]:sr-only">Next run </span>
                    {next ? (
                      <>
                        {dayText(next, task.timezone, now)}{" "}
                        <span className="font-mono tabular-nums">
                          {localTime(next, task.timezone, true)}
                        </span>
                      </>
                    ) : (
                      "—"
                    )}
                  </span>
                  <span className={task.lastStatus === "failed" ? "text-danger" : ""}>
                    <span className="text-fg-muted @min-[55rem]:sr-only">Last run </span>
                    {task.lastStatus ? results[task.lastStatus] : "No runs yet"}
                  </span>
                  <Icon icon={ChevronRight} className="ml-auto size-4 text-fg-faint" />
                </button>
              </li>
            );
          })}
      </ul>
    </div>
  );
}

type View =
  | { kind: "overview" }
  | { kind: "setup"; task: ScheduledTask | null }
  | { kind: "run"; id: string };
export function AutomationTab({ agent, conversation }: { agent: Agent; conversation: () => void }) {
  const { state, refresh } = useAutomations();
  const target = useWorkspaceTarget();
  const [selected, select] = useState<string>();
  const [view, show] = useState<View>({ kind: "overview" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(id);
  }, []);
  const tasks =
    state.kind === "loaded" ? state.tasks.filter((t) => t.automation?.agentId === agent.id) : [];
  const task = tasks.find((t) => t.id === selected);
  const history = useRuns(task?.id);
  const back = () => {
    setError("");
    show({ kind: "overview" });
  };
  const act = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await action();
      await refresh();
      back();
    } catch (e) {
      setError(describeApiError(e, "Could not update automation."));
    } finally {
      setBusy(false);
    }
  };
  if (state.kind === "loading") return <p className="m-auto text-fg-muted">Loading automations…</p>;
  if (state.kind === "error")
    return (
      <Button className="m-auto" onClick={refresh}>
        {state.message} Retry
      </Button>
    );
  const runs = history?.runs ?? [];
  const index = view.kind === "run" ? runs.findIndex((r) => r.id === view.id) : -1;
  const run = runs[index];
  return (
    <div className="min-h-0 flex-1 overflow-auto px-6 pb-12">
      {view.kind !== "setup" && (error || history?.error) && (
        <p role="alert" className="my-3 text-center text-danger">
          {error || history?.error}
        </p>
      )}
      {!task ? (
        <AutomationList
          tasks={tasks}
          now={now}
          select={select}
          create={() => show({ kind: "setup", task: null })}
        />
      ) : run ? (
        <RunDetail
          run={run}
          number={task.runCount - index}
          task={task}
          now={now}
          back={back}
          conversation={conversation}
        />
      ) : (
        <Overview
          task={task}
          back={() => {
            back();
            select(undefined);
          }}
          now={now}
          busy={busy}
          runs={history?.runs}
          edit={() => show({ kind: "setup", task })}
          toggle={() =>
            act(async () => {
              await (
                await getPlatformApi(target)
              ).updateScheduledTask(task.id, { enabled: !task.enabled });
            })
          }
          start={() =>
            act(async () => {
              await (await getPlatformApi(target)).runScheduledTaskNow(task.id);
            })
          }
          detail={(id) => show({ kind: "run", id })}
        />
      )}
      {view.kind === "setup" && (
        <Setup
          agent={agent}
          task={view.task}
          now={now}
          busy={busy}
          error={error}
          cancel={back}
          save={(fields) =>
            act(async () => {
              const api = await getPlatformApi(target);
              const saved = view.task
                ? await api.updateScheduledTask(view.task.id, fields)
                : await api.createScheduledTask({
                    ...fields,
                    projectId: agent.projectId,
                    threadId: agent.primaryThreadId,
                    prompt: "Triage project issues",
                  });
              select(saved.id);
            })
          }
        />
      )}
    </div>
  );
}
