import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { CreateScheduledTaskInput, Project, ScheduledTask } from "@scuttle/contracts";
import { ProjectId, ScheduledTaskId } from "@scuttle/shared/ids";
import { act, type ReactNode, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";

type SectionModule = typeof import("../../../src/components/settings/SchedulesSection.tsx");

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const PLATFORM = Bun.resolveSync("../../../src/lib/platformEvents.ts", import.meta.dir);
const ROUTER = Bun.resolveSync("@tanstack/react-router", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);
const AT = "2026-12-05T00:00:00.000Z";

const PROJECT: Project = {
  id: ProjectId.make("project-schedules"),
  name: "scuttle",
  path: "/repo/scuttle",
  defaultBranch: "main",
  isGitRepo: true,
  isScratch: false,
  createdAt: AT,
  updatedAt: AT,
};

const scheduleFrom = (id: string, input: CreateScheduledTaskInput): ScheduledTask => ({
  id: ScheduledTaskId.make(id),
  projectId: input.projectId,
  name: input.name,
  prompt: input.prompt,
  timezone: input.timezone ?? "UTC",
  enabled: true,
  exactTiming: input.exactTiming ?? false,
  runCount: 0,
  runtime: input.runtime ?? "local",
  createdAt: AT,
  updatedAt: AT,
  ...(input.cronExpression === undefined ? {} : { cronExpression: input.cronExpression }),
});

const state: WorkspaceState = {
  ...createInitialWorkspaceState(),
  loading: false,
  projects: [PROJECT],
};
let serverTasks: Array<ScheduledTask> = [];
const api = {
  listScheduledTasks: async () => [...serverTasks],
  listScheduledTaskRuns: async () => [],
  createScheduledTask: async (input: CreateScheduledTaskInput) => {
    const task = scheduleFrom(`schedule-${serverTasks.length + 1}`, input);
    serverTasks = [...serverTasks, task];
    return task;
  },
};

let originals: { workspace: object; platform: object; router: object; isoLayoutEffect: object };
let client: typeof import("react-dom/client");
let motion: typeof import("motion/react");
let section: SectionModule;
let root: Root | null = null;

beforeAll(async () => {
  originals = {
    workspace: { ...(await import(WORKSPACE)) },
    platform: { ...(await import(PLATFORM)) },
    router: { ...(await import(ROUTER)) },
    isoLayoutEffect: { ...(await import(ISO_LAYOUT_EFFECT)) },
  };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  await mock.module(WORKSPACE, () => ({
    ...originals.workspace,
    useWorkspaceSelector: <T,>(selector: (s: WorkspaceState) => T) => selector(state),
  }));
  await mock.module(PLATFORM, () => ({
    ...originals.platform,
    getPlatformApi: async () => api,
  }));
  await mock.module(ROUTER, () => ({
    ...originals.router,
    Link: ({ children }: { readonly children: ReactNode }) => <a href="/">{children}</a>,
  }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  section = await import("../../../src/components/settings/SchedulesSection.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(WORKSPACE, () => originals.workspace);
  await mock.module(PLATFORM, () => originals.platform);
  await mock.module(ROUTER, () => originals.router);
  await mock.module(ISO_LAYOUT_EFFECT, () => originals.isoLayoutEffect);
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

const renderSection = async () => {
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () => root?.render(<section.SchedulesSection />));
  await settle();
};

const buttonNamed = (label: string) => {
  const button = [...document.querySelectorAll("button")].find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  if (button === undefined) throw new Error(`No "${label}" button is on screen.`);

  return button;
};

const type = (label: string, text: string) =>
  act(async () => {
    const element = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      `[aria-label="${label}"]`,
    );
    if (element === null) throw new Error(`The ${label} field is not on screen.`);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")?.set?.call(
      element,
      text,
    );
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });

const createSchedule = async (name: string) => {
  const opener = buttonNamed("New schedule");
  opener.focus();
  await act(async () => opener.click());
  await settle();
  await type("Name", name);
  await type("Prompt", "Check dependencies");
  await act(async () => buttonNamed("Create schedule").click());
  await settle();
  await settle();
};

describe("Create a schedule from Settings", () => {
  test("moves focus to New schedule after creating the first one from the empty state", async () => {
    serverTasks = [];
    await renderSection();
    await createSchedule("Nightly deps");

    expect(document.body.textContent).toContain("Nightly deps");
    expect(document.activeElement?.textContent?.trim()).toBe("New schedule");
    expect(document.activeElement?.isConnected).toBe(true);
  });

  test("keeps focus on New schedule after creating another one", async () => {
    await renderSection();
    await createSchedule("Weekly audit");

    expect(document.body.textContent).toContain("Weekly audit");
    expect(document.activeElement?.textContent?.trim()).toBe("New schedule");
  });
});
