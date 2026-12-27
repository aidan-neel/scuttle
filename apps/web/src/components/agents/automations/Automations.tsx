import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { ChevronRight, Plus } from "@mynaui/icons-react";
import type { Agent, ScheduledTask } from "@scuttle/contracts";
import { describeApiError } from "@scuttle/client-runtime";
import { useState, useEffect } from "react";
import { useOpenCreateAgent } from "@/components/shell/openCreateAgent.ts";
import { ExpandSidebarButton } from "@/components/shell/SidebarContext.tsx";
import { handleDesktopDragDoubleClick } from "@/components/shell/WindowControls.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import {
  PIXEL_AUTOMATION_SYMBOL,
  PixelArtBoard,
  PixelArtEmptyState,
} from "@/components/ui/PixelArtEmpty.tsx";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { useAutomations, useRuns } from "./useAutomations.ts";
import { cadenceText, dayText, localTime, sourceText } from "./scheduleView.ts";
import { Setup } from "./Setup.tsx";
import { Overview } from "./Overview.tsx";
import { RunDetail } from "./RunDetail.tsx";

const columns = "grid-cols-[minmax(0,1fr)_9rem_8rem_8rem_6rem_11rem_7rem_1rem] items-center gap-3";
const results = { running: "Running", failed: "Failed", completed: "Completed" };

function AutomationsHeader({ action }: { readonly action?: React.ReactNode }) {
  return (
    <header
      onDoubleClick={handleDesktopDragDoubleClick}
      className="desktop-drag flex h-12 shrink-0 items-center gap-2 pr-[calc(1rem+var(--desktop-controls-inset))] pl-4"
    >
      <ExpandSidebarButton
        className="-mr-1"
        contentClassName="pr-1"
        buttonClassName="-mr-0.5 ml-[max(-0.375rem,calc(var(--desktop-mac-canvas-inset)-1rem))]"
      />
      <h1 className="mr-auto shrink-0 text-[0.9375rem] font-medium tracking-[-0.01em] text-fg">
        Automations
      </h1>
      {action}
    </header>
  );
}

function AutomationList({
  agents,
  tasks,
  now,
  select,
  create,
}: {
  agents: readonly Agent[];
  tasks: readonly ScheduledTask[];
  now: Date;
  select: (id: string, agentId: string) => void;
  create: () => void;
}) {
  if (!tasks.length)
    return (
      <div className="grid min-h-full place-items-center pb-20">
        <PixelArtEmptyState
          art={<PixelArtBoard symbol={PIXEL_AUTOMATION_SYMBOL} tone="blue" />}
          title="No automations yet"
        >
          <Button type="button" variant="keycap" size="lg" onClick={create}>
            New automation
          </Button>
        </PixelArtEmptyState>
      </div>
    );
  return (
    <div className="@container mx-auto max-w-[72rem] pt-6">
      <div className={"hidden h-10 px-3 text-label text-fg-muted @min-[65rem]:grid " + columns}>
        {["Name", "Agent", "Cadence", "Sources", "Status", "Next run", "Last run"].map((title) => (
          <span key={title}>{title}</span>
        ))}
      </div>
      <ul className="divide-y divide-dialog-line border-y border-dialog-line">
        {tasks
          .toSorted((a, b) => Number(b.enabled) - Number(a.enabled))
          .map((task) => {
            const config = task.automation!;
            const agent = agents.find((a) => a.id === config.agentId);
            const next = task.enabled && task.nextRunAt ? new Date(task.nextRunAt) : null;
            return (
              <li key={task.id}>
                <button
                  type="button"
                  tabIndex={0}
                  onClick={() => select(task.id, config.agentId)}
                  className={
                    "flex min-h-14 w-full cursor-pointer flex-wrap rounded-control px-3 py-3 text-left text-label text-fg-secondary outline-none hover:bg-(--wash) focus-visible:shadow-focus @min-[65rem]:grid " +
                    columns
                  }
                >
                  <span className="w-full truncate text-body font-medium text-fg" title={task.name}>
                    {task.name}
                  </span>
                  <span className="flex min-w-0 items-center gap-2">
                    {agent && <BotIdenticon avatar={botAvatarFor(agent)} size="sm" />}
                    <span className="truncate">{agent?.name}</span>
                  </span>
                  <span className="truncate tabular-nums">{cadenceText(config.cadence)}</span>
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
                    <span className="text-fg-muted @min-[65rem]:sr-only">Next run </span>
                    {next ? (
                      <>
                        {dayText(next, task.timezone, now)}{" "}
                        <span className="tabular-nums">{localTime(next, task.timezone, true)}</span>
                      </>
                    ) : (
                      "—"
                    )}
                  </span>
                  <span className={task.lastStatus === "failed" ? "text-danger" : ""}>
                    <span className="text-fg-muted @min-[65rem]:sr-only">Last run </span>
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

export function Automations({
  agents,
  selected,
  runId,
  select,
  conversation,
}: {
  agents: readonly Agent[];
  selected?: string | undefined;
  runId?: string | undefined;
  select: (id?: string, agentId?: string, run?: string) => void;
  conversation: (id: string) => void;
}) {
  const { state, refresh } = useAutomations();
  const target = useWorkspaceTarget();
  const openCreateAgent = useOpenCreateAgent();
  const [setup, show] = useState<ScheduledTask | null>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(id);
  }, []);
  const tasks =
    state.kind === "loaded"
      ? state.tasks.filter((t) =>
          agents.some((a) => a.id === t.automation?.agentId && a.projectId === t.projectId),
        )
      : [];
  const task = tasks.find((t) => t.id === selected);
  const agent = agents.find((a) => a.id === task?.automation?.agentId) ?? agents[0];
  const history = useRuns(task?.id);
  const back = () => {
    setError("");
    show(undefined);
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
  if (!agent)
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <AutomationsHeader />
        <div className="grid min-h-0 flex-1 place-items-center overflow-y-auto px-6 pb-20">
          <PixelArtEmptyState
            art={<PixelArtBoard symbol={PIXEL_AUTOMATION_SYMBOL} tone="stone" />}
            title="No agents yet"
            description="Create an agent to set up automations."
          >
            <Button type="button" variant="keycap" size="lg" onClick={openCreateAgent}>
              Create agent
            </Button>
          </PixelArtEmptyState>
        </div>
      </div>
    );
  const runs = history?.runs ?? [];
  const index = runs.findIndex((r) => r.id === runId);
  const run = runs[index];
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {!task && (
        <AutomationsHeader
          action={
            tasks.length > 0 ? (
              <Button
                type="button"
                variant="primary"
                className="desktop-no-drag"
                onClick={() => show(null)}
              >
                <Icon icon={Plus} />
                New automation
              </Button>
            ) : undefined
          }
        />
      )}
      <div className="min-h-0 flex-1 overflow-auto px-6 pb-12">
        {setup === undefined && (error || history?.error) && (
          <p role="alert" className="my-3 text-center text-danger">
            {error || history?.error}
          </p>
        )}
        {!task ? (
          <AutomationList
            agents={agents}
            tasks={tasks}
            now={now}
            select={select}
            create={() => show(null)}
          />
        ) : run ? (
          <RunDetail
            run={run}
            number={task.runCount - index}
            task={task}
            now={now}
            back={() => select(task.id, agent.id)}
            conversation={() => conversation(agent.id)}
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
            edit={() => show(task)}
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
            detail={(id) => select(task.id, agent.id, id)}
          />
        )}
        {setup !== undefined && (
          <Setup
            agents={agents}
            agent={agent}
            task={setup}
            now={now}
            busy={busy}
            error={error}
            cancel={back}
            save={(fields) =>
              act(async () => {
                const api = await getPlatformApi(target);
                const owner = agents.find((a) => a.id === fields.automation.agentId);
                if (!owner) throw new Error("Agent unavailable.");
                const saved = setup
                  ? await api.updateScheduledTask(setup.id, fields)
                  : await api.createScheduledTask({
                      ...fields,
                      projectId: owner.projectId,
                      threadId: owner.primaryThreadId,
                      prompt: "Triage project issues",
                    });
                select(saved.id, owner.id);
              })
            }
          />
        )}
      </div>
    </div>
  );
}
