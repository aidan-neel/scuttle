import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { beforeAll, afterAll, afterEach, expect, test, mock } from "bun:test";
import type { Agent, Automation, ScheduledTask, ScheduledTaskRun } from "@scuttle/contracts";
import {
  AgentId,
  AgentIssueId,
  ThreadId,
  ProjectId,
  ProviderId,
  ScheduledTaskId,
  ScheduledTaskRunId,
} from "@scuttle/shared/ids";
import { act, useState, useLayoutEffect, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";

const workspace = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const hooks = Bun.resolveSync(
  "../../../src/components/agents/automations/useAutomations.ts",
  import.meta.dir,
);
let originalHooks: object;
let schedules: readonly ScheduledTask[] = [];
let original: object;
const layoutHook = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/checkbox", import.meta.dir),
);
let originalHook: object;
let root: Root;
let tab: typeof import("../../../src/components/agents/automations/Automations.tsx");
let sheet: typeof import("../../../src/components/agents/automations/Setup.tsx");
let history: typeof import("../../../src/components/agents/automations/Overview.tsx");
let details: typeof import("../../../src/components/agents/automations/RunDetail.tsx");
beforeAll(async () => {
  originalHook = { ...(await import(layoutHook)) };
  await mock.module(layoutHook, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  original = { ...(await import(workspace)) };
  await mock.module(workspace, () => ({
    ...original,
    useWorkspaceSelector: <T,>(fn: (s: ReturnType<typeof createInitialWorkspaceState>) => T) =>
      fn(createInitialWorkspaceState()),
  }));
  originalHooks = { ...(await import(hooks)) };
  await mock.module(hooks, () => ({
    useAutomations: () => ({ state: { kind: "loaded", tasks: schedules } }),
    useRuns: (id: string | undefined) =>
      id === task.id ? { runs: [run], error: null } : undefined,
  }));
  tab = await import("../../../src/components/agents/automations/Automations.tsx");
  sheet = await import("../../../src/components/agents/automations/Setup.tsx");
  history = await import("../../../src/components/agents/automations/Overview.tsx");
  details = await import("../../../src/components/agents/automations/RunDetail.tsx");
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});
afterAll(async () => {
  await mock.module(layoutHook, () => originalHook);
  await mock.module(hooks, () => originalHooks);
  await mock.module(workspace, () => original);
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});
async function render(content: ReactNode) {
  const { createRoot } = await import("react-dom/client");
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(content));
}
async function click(text: string) {
  const button = Array.from(document.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === text,
  );
  expect(button).toBeDefined();
  await act(async () => button!.click());
}
const now = new Date("2026-12-17T11:42:00Z");
const agent: Agent = {
  id: AgentId.make("triage"),
  kind: "lead",
  name: "Triageman",
  projectId: ProjectId.make("project"),
  projectName: "Project",
  projectPath: "/project",
  primaryThreadId: ThreadId.make("thread"),
  purpose: "",
  runtime: "local",
  instructionsMd: "",
  pinned: false,
  needsAttention: false,
  modelSelection: { providerId: ProviderId.make("codex"), providerKind: "codex", model: "example" },
  modelStack: {},
  createdAt: now.toISOString(),
  updatedAt: now.toISOString(),
};
const config: Automation = {
  agentId: agent.id,
  cadence: { kind: "interval", hours: 6 },
  start: 8,
  end: 21,
  action: "fix",
  verification: ["tests"],
  maxWorkers: 2,
  workerModel: agent.modelSelection,
  scuttle: { states: ["todo"], labels: [] },
  github: null,
};
const task: ScheduledTask = {
  id: ScheduledTaskId.make("task"),
  name: "Issue triage",
  automation: config,
  projectId: agent.projectId,
  prompt: "Triage",
  runtime: "local",
  enabled: true,
  timezone: "UTC",
  exactTiming: true,
  runCount: 42,
  createdAt: agent.createdAt,
  updatedAt: agent.updatedAt,
};
const run: ScheduledTaskRun = {
  id: ScheduledTaskRunId.make("run"),
  taskId: task.id,
  status: "completed",
  startedAt: "2026-12-17T08:00:00Z",
  completedAt: "2026-12-17T08:08:14Z",
  triage: {
    config,
    workers: [],
    scanned: 18,
    issues: [
      {
        id: AgentIssueId.make("issue"),
        key: "TEST-1",
        agentId: agent.id,
        title: "Freeze",
        github: { url: "https://github.com/example/repo/issues/212", number: 212 },
        outcome: { kind: "skipped", reason: "Duplicate of TEST-2" },
      },
    ],
  },
};
const other = { ...agent, id: AgentId.make("other"), name: "Scout" };
function Page() {
  const [[selected, runId], select] = useState<readonly (string | undefined)[]>([]);
  return (
    <tab.Automations
      agents={[agent, other]}
      selected={selected}
      runId={runId}
      select={(id, _agentId, run) => select([id, run])}
      conversation={() => {}}
    />
  );
}

test("empty state starts setup for an agent with no automations", async () => {
  schedules = [{ ...task, automation: { ...config, agentId: AgentId.make("outside") } }];
  await render(<Page />);
  expect(document.body.textContent).toContain("No automations yet");
  await click("New automation");
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Create automation");
});

test("lists active before paused, opens setup and drills into the selected run", async () => {
  schedules = [
    {
      ...task,
      id: ScheduledTaskId.make("paused"),
      name: "Weekly triage",
      automation: { ...config, agentId: other.id },
      enabled: false,
      lastStatus: "failed",
    },
    { ...task, nextRunAt: "2026-12-17T14:00:00Z", lastStatus: "completed" },
  ];
  await render(<Page />);
  const rows = document.querySelectorAll<HTMLButtonElement>("li button");
  expect(rows).toHaveLength(2);
  for (const text of ["Issue triage", "Active", "Every 6 hours", "Scuttle", "14:00", "Completed"]) {
    expect(rows[0]?.textContent).toContain(text);
  }
  expect(rows[0]?.textContent).toContain(agent.name);
  expect(rows[1]?.textContent).toContain(other.name);
  expect(rows[1]?.textContent).toContain("Paused");
  expect(rows[1]?.textContent).toContain("Failed");
  await click("New automation");
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Create automation");
  await click("Cancel");
  await act(async () => rows[0]!.click());
  expect(document.body.textContent).toContain("Run history");
  await click("#42");
  expect(document.body.textContent).toContain("Run #42");
  await click("Issue triage");
  await click("Automations");
  expect(document.body.textContent).toContain("Weekly triage");
  expect(document.body.textContent).not.toContain("Run history");
});
test("selects and saves the selected cadence and verification", async () => {
  const save = mock(() => {});
  await render(
    <sheet.Setup
      agents={[agent, other]}
      agent={agent}
      task={null}
      now={now}
      busy={false}
      error=""
      cancel={() => {}}
      save={save}
    />,
  );
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain("New automation");
  expect(dialog.querySelector("select")).toBeNull();
  expect(dialog.querySelectorAll('[role="checkbox"]')).toHaveLength(3);
  expect(dialog.textContent).toContain("Fix and open a PR");
  for (const label of [
    "Start hour: 08:00",
    "End hour: 21:00",
    "Time zone:",
    "Parallel workers: 2",
  ]) {
    expect(dialog.querySelector(`button[aria-label^="${label}"]`)).not.toBeNull();
  }
  const screenshot = Array.from(dialog.querySelectorAll<HTMLElement>('[role="checkbox"]')).find(
    (box) => box.textContent === "Screenshot",
  );
  await act(async () => screenshot!.click());
  await click(agent.name);
  const option = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')).find(
    (el) => el.textContent?.includes(other.name),
  );
  expect(option).toBeDefined();
  await act(async () => option!.click());
  await click("6 hours");
  const choose = async (label: string) => {
    const item = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')).find(
      (el) => el.textContent?.trim() === label,
    );
    expect(item).toBeDefined();
    await act(async () => item!.click());
  };
  await choose("3 hours");
  expect(dialog.textContent).toContain("3 hours");
  await click("Fix and open a PR");
  await choose("Triage only");
  expect(dialog.textContent).not.toContain("Required");
  await click("Triage only");
  await choose("Fix and open a PR");
  await click("Create automation");
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      automation: expect.objectContaining({
        agentId: other.id,
        cadence: { kind: "interval", hours: 3 },
        verification: ["tests", "typecheck"],
      }),
    }),
  );
});
for (const enabled of [true, false])
  test("shows run history when " + (enabled ? "active" : "paused"), async () => {
    const detail = mock(() => {});
    await render(
      <history.Overview
        task={{ ...task, enabled }}
        now={now}
        runs={[run]}
        detail={detail}
        back={() => {}}
        start={() => {}}
        edit={() => {}}
        toggle={() => {}}
        busy={false}
      />,
    );
    expect(document.body.textContent).toContain(
      enabled ? "Next run in 2h 18m" : "Scheduled runs are paused",
    );
    expect(document.body.textContent).toContain("8m 14s");
    await click("#42");
    expect(detail).toHaveBeenCalledWith(run.id);
  });
test("shows the issue and outcome in run detail", async () => {
  await render(
    <details.RunDetail
      task={task}
      run={run}
      number={42}
      now={now}
      back={() => {}}
      conversation={() => {}}
    />,
  );
  expect(document.body.textContent).toContain("GitHub #212");
  expect(document.body.textContent).toContain("Duplicate of TEST-2");
});
