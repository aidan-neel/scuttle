import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { Project } from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import { act, useLayoutEffect, useSyncExternalStore } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";

type ClientModule = typeof import("react-dom/client");
type SectionsModule = typeof import("../../../src/components/settings/AgentSections.tsx");

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const ROUTER = Bun.resolveSync("@tanstack/react-router", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);
const AT = "2026-12-04T00:00:00.000Z";

const project = (id: string, name: string): Project => ({
  id: ProjectId.make(id),
  name,
  path: `/repo/${id}`,
  defaultBranch: "main",
  isGitRepo: false,
  isScratch: false,
  createdAt: AT,
  updatedAt: AT,
});

const ALPHA = project("alpha", "alpha");
const BETA = project("beta", "beta");
const GAMMA = project("gamma", "gamma");

const listeners = new Set<() => void>();
let state: WorkspaceState = createInitialWorkspaceState();
let originals: { workspace: object; router: object; isoLayoutEffect: object };
let client: ClientModule;
let sections: SectionsModule;
let motion: typeof import("motion/react");
let root: Root | null = null;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const deleteProject = async (projectId: string) => {
  state = { ...state, projects: state.projects.filter((candidate) => candidate.id !== projectId) };
  for (const listener of listeners) listener();
};

beforeAll(async () => {
  originals = {
    workspace: { ...(await import(WORKSPACE)) },
    router: { ...(await import(ROUTER)) },
    isoLayoutEffect: { ...(await import(ISO_LAYOUT_EFFECT)) },
  };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  await mock.module(WORKSPACE, () => ({
    ...originals.workspace,
    useWorkspace: () => ({ ...useSyncExternalStore(subscribe, () => state), deleteProject }),
    useWorkspaceSelector: <T,>(selector: (current: WorkspaceState) => T) =>
      selector(useSyncExternalStore(subscribe, () => state)),
    useWorkspaceActions: () => ({
      listDirectory: () => Promise.resolve({ entries: [] }),
      deleteProject,
      refreshWorkspace: () => Promise.resolve(),
    }),
  }));
  await mock.module(ROUTER, () => ({
    ...originals.router,
    useNavigate: () => () => Promise.resolve(),
  }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  sections = await import("../../../src/components/settings/AgentSections.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  listeners.clear();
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

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

const renderSection = async (projects: ReadonlyArray<Project>) => {
  state = { ...createInitialWorkspaceState(), loading: false, projects };
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(<sections.ProjectsSection />));
  await settle();
};

const removeButton = (name: string) => {
  const found = document.querySelector<HTMLButtonElement>(
    `button[aria-label="Remove ${name} from Scuttle"]`,
  );
  if (found === null) throw new Error(`No remove button for ${name}`);

  return found;
};

const removeProject = async (name: string) => {
  const trigger = removeButton(name);
  trigger.focus();
  await act(async () => trigger.click());
  await settle();

  const confirm = [
    ...document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
  ].find((button) => button.textContent === "Remove project");
  if (confirm === undefined) throw new Error("The Remove project confirm did not open");
  await act(async () => confirm.click());
  await settle();
};

const focusedLabel = () =>
  document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent;

describe("Remove project from Settings", () => {
  test("moves focus to the next project's remove button", async () => {
    await renderSection([ALPHA, BETA, GAMMA]);
    await removeProject("beta");

    expect(document.body.textContent).not.toContain("beta");
    expect(focusedLabel()).toBe("Remove gamma from Scuttle");
  });

  test("moves focus to the previous project's remove button after the last one", async () => {
    await renderSection([ALPHA, BETA, GAMMA]);
    await removeProject("gamma");

    expect(focusedLabel()).toBe("Remove beta from Scuttle");
  });

  test("moves focus to Add project once no project is left", async () => {
    await renderSection([ALPHA]);
    await removeProject("alpha");

    expect(focusedLabel()).toBe("Add project");
  });
});
