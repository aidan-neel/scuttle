import { ClockCircle, Plus } from "@mynaui/icons-react";
import type { Agent, ScheduledTask } from "@scuttle/contracts";
import { describeApiError } from "@scuttle/client-runtime";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { useState, useEffect } from "react";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { useAutomations, useRuns } from "./useAutomations.ts";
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

export function Empty({ agent, onCreate }: { agent: Agent; onCreate: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 pb-10 text-center">
      <BotIdenticon avatar={botAvatarFor(agent)} size="xl" />
      <h2 className="text-[1.375rem] leading-7 font-medium tracking-tight">
        Give {agent.name} a schedule
      </h2>
      <p className="max-w-[23rem] text-body text-fg-secondary">
        Have {agent.name} check Scuttle and GitHub for issues, verify fixes and open PRs for your
        review.
      </p>
      <Button variant="primary" className="mt-1" onClick={onCreate}>
        <Icon icon={Plus} />
        New automation
      </Button>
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
  const task = tasks.find((t) => t.id === selected) ?? tasks[0];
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
  if (view.kind === "setup")
    return (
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
    );
  const create = () => show({ kind: "setup", task: null });
  if (!task) return <Empty agent={agent} onCreate={create} />;
  const runs = history?.runs ?? [];
  const index = view.kind === "run" ? runs.findIndex((r) => r.id === view.id) : -1;
  const run = runs[index];
  return (
    <div className="min-h-0 flex-1 overflow-auto px-6 pb-12">
      {(error || history?.error) && (
        <p role="alert" className="my-3 text-center text-danger">
          {error || history?.error}
        </p>
      )}
      {run ? (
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
          tasks={tasks}
          select={select}
          create={create}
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
    </div>
  );
}
