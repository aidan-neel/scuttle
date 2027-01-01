import { GlobalRegistrator } from "@happy-dom/global-registrator";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  type Mock,
  mock,
  test,
} from "bun:test";
import type { Agent, CreateAgentInput, Project } from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import { makeAgent, TEST_MODEL, TEST_TIME } from "../../support/workspaceFixtures.ts";

type DialogModule = typeof import("../../../src/components/shell/CreateAgentDialog.tsx");

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const ROUTER = Bun.resolveSync("@tanstack/react-router", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);

const PROJECT: Project = {
  id: ProjectId.make("proj-1"),
  name: "scuttle",
  path: "/repo/scuttle",
  defaultBranch: "main",
  isGitRepo: true,
  isScratch: false,
  createdAt: TEST_TIME,
  updatedAt: TEST_TIME,
};
const SCRATCH: Project = { ...PROJECT, id: ProjectId.make("proj-scratch"), isScratch: true };
const CREATED = makeAgent("agent-new", "thread-new", { name: "Harbor" });

let state: WorkspaceState;
let originals: { workspace: object; router: object; isoLayoutEffect: object };
let client: typeof import("react-dom/client");
let motion: typeof import("motion/react");
let dialog: DialogModule;
let root: Root | null = null;
let createAgent: Mock<(input: CreateAgentInput) => Promise<Agent>>;

beforeAll(async () => {
  originals = {
    workspace: { ...(await import(WORKSPACE)) },
    router: { ...(await import(ROUTER)) },
    isoLayoutEffect: { ...(await import(ISO_LAYOUT_EFFECT)) },
  };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  await mock.module(WORKSPACE, () => ({
    ...originals.workspace,
    useWorkspaceSelector: <T,>(selector: (s: WorkspaceState) => T) => selector(state),
    useWorkspaceActions: () => ({
      createAgent: (input: CreateAgentInput) => createAgent(input),
      listDirectory: () => Promise.resolve({ entries: [] }),
      ensureScratchProject: async () => SCRATCH,
    }),
  }));
  await mock.module(ROUTER, () => ({ ...originals.router, useNavigate: () => async () => {} }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  dialog = await import("../../../src/components/shell/CreateAgentDialog.tsx");
});

beforeEach(() => {
  createAgent = mock(async () => CREATED);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(WORKSPACE, () => originals.workspace);
  await mock.module(ROUTER, () => originals.router);
  await mock.module(ISO_LAYOUT_EFFECT, () => originals.isoLayoutEffect);
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const openWith = async (projects: ReadonlyArray<Project>) => {
  state = {
    ...createInitialWorkspaceState(),
    loading: false,
    projects,
    defaultModelSelection: TEST_MODEL,
  };
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () =>
    root?.render(<dialog.CreateAgentDialog open onOpenChange={() => undefined} />),
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
};

const popup = () => {
  const element = document.querySelector<HTMLElement>('[role="dialog"]');
  if (element === null) throw new Error("The Create an agent dialog is not open.");
  return element;
};

const nameInput = () => popup().querySelector<HTMLInputElement>('input[aria-label="Agent name"]');

const typeName = (value: string) =>
  act(async () => {
    const input = nameInput();
    if (input === null) throw new Error("The name field did not render.");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

const submit = () => act(async () => popup().querySelector("form")?.requestSubmit());

const settingLabels = () =>
  ["Project", "Default environment", "Runtime", "Model"].filter((label) =>
    [...popup().querySelectorAll("span")].some((span) => span.textContent === label),
  );

describe("CreateAgentDialog", () => {
  test("opens on the name, with a color marked and no role or purpose to fill in", async () => {
    await openWith([PROJECT]);

    expect(document.activeElement).toBe(nameInput());
    expect(nameInput()?.placeholder).toBe("Scuttle");
    expect(
      popup().querySelectorAll('[aria-label="Agent color"] [role="radio"][aria-checked="true"]'),
    ).toHaveLength(1);
    expect(popup().querySelector('[aria-label="Role"]')).toBeNull();
    expect(popup().querySelector("textarea")).toBeNull();
  });

  test("offers project, runtime and model, and no environment without a linked machine", async () => {
    await openWith([PROJECT]);

    expect(settingLabels()).toEqual(["Project", "Runtime", "Model"]);
  });

  test("leaves the runtime out when the agent has no project", async () => {
    await openWith([SCRATCH]);

    expect(settingLabels()).toEqual(["Project", "Model"]);
    expect(popup().querySelector('button[aria-label="Project: No project"]')).not.toBeNull();
  });

  test("creates the agent with the typed name and the settings on screen", async () => {
    await openWith([PROJECT]);
    await typeName("  Harbor  ");

    await submit();

    expect(createAgent).toHaveBeenCalledTimes(1);
    expect(createAgent.mock.calls[0]?.[0]).toMatchObject({
      kind: "lead",
      projectId: PROJECT.id,
      name: "Harbor",
      runtime: "local",
      modelSelection: TEST_MODEL,
      environmentId: null,
      startOnboarding: true,
    });
    expect(createAgent.mock.calls[0]?.[0]).not.toHaveProperty("purpose");
    expect(popup().querySelector('button[type="submit"]')?.textContent).toBe("Created");
  });

  test("falls back to the project's name when none is typed", async () => {
    await openWith([PROJECT]);

    await submit();

    expect(createAgent.mock.calls[0]?.[0].name).toBe("Scuttle");
  });

  test("creates an orchestrator with no project, runtime or environment", async () => {
    await openWith([PROJECT]);
    const type = [...popup().querySelectorAll<HTMLElement>('[aria-label="Type"] [role="radio"]')];
    expect(type.map((option) => option.getAttribute("aria-checked"))).toEqual(["true", "false"]);

    await act(async () => type[1]?.click());
    expect(settingLabels()).toEqual(["Model"]);
    expect(nameInput()?.placeholder).toBe("Scuttle");
    await submit();

    const input = createAgent.mock.calls[0]?.[0];
    expect(input).toMatchObject({ kind: "orchestrator", name: "Scuttle" });
    for (const field of ["projectId", "runtime", "environmentId"])
      expect(input).not.toHaveProperty(field);
  });

  test("shows why creating failed and lets the user try again", async () => {
    createAgent = mock(() => Promise.reject(new Error("The server is offline.")));
    await openWith([PROJECT]);

    await submit();

    expect(popup().querySelector('[role="alert"]')?.textContent).toContain("offline");
    expect(popup().querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(false);
  });

  test("keeps its request id when the same draft is retried, and changes it with the draft", async () => {
    createAgent = mock(() => Promise.reject(new Error("Not confirmed.")));
    await openWith([PROJECT]);

    await submit();
    await submit();
    await typeName("Harbor");
    await submit();

    const [first, retry, edited] = createAgent.mock.calls.map(([input]) => input.requestId);
    expect(first).toBeString();
    expect(retry).toBe(first);
    expect(edited).toBeString();
    expect(edited).not.toBe(first);
  });

  test("uses a new request id for the next agent after one is created", async () => {
    await openWith([PROJECT]);
    const show = (open: boolean) =>
      act(async () => {
        root?.render(
          <dialog.CreateAgentDialog
            open={open}
            onOpenChange={() => undefined}
            createdHoldMs={60_000}
          />,
        );
        await new Promise((resolve) => setTimeout(resolve, 50));
      });

    await submit();
    await show(false);
    await show(true);
    await submit();

    const [first, next] = createAgent.mock.calls.map(([input]) => input.requestId);
    expect(first).toBeString();
    expect(next).toBeString();
    expect(next).not.toBe(first);
  });
});
