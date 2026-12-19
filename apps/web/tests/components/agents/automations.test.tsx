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
import { act, useLayoutEffect, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";

const workspace = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
let original: object;
const layoutHook = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/checkbox", import.meta.dir),
);
let originalHook: object;
let root: Root;
let tab: typeof import("../../../src/components/agents/automations/AutomationTab.tsx");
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
  tab = await import("../../../src/components/agents/automations/AutomationTab.tsx");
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
test("toggles to Automations and starts setup from the empty state", async () => {
  const change = mock(() => {}),
    create = mock(() => {});
  await render(
    <>
      <tab.AgentTabs open={false} onChange={change} />
      <tab.Empty agent={agent} onCreate={create} />
    </>,
  );
  await click("Automations");
  expect(change).toHaveBeenCalledWith(true);
  await click("New automation");
  expect(create).toHaveBeenCalledTimes(1);
});
test("previews and saves the selected cadence and verification", async () => {
  const save = mock(() => {});
  await render(
    <sheet.Setup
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
  expect(dialog.querySelectorAll('[role="checkbox"]')).toHaveLength(5);
  expect(dialog.querySelectorAll('[role="radio"]')).toHaveLength(3);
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
  await click("3h");
  expect(document.body.textContent).toContain("0 8,11,14,17,20 * * *");
  await click("Create automation");
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      automation: expect.objectContaining({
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
        tasks={[task]}
        now={now}
        runs={[run]}
        detail={detail}
        create={() => {}}
        select={() => {}}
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
