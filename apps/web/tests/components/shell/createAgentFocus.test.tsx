import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { Project } from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import { act, useLayoutEffect, useState } from "react";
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
const CREATED_HOLD_MS = 20;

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
const CREATED = makeAgent("agent-new", "thread-new", { name: "Scuttle Bot" });
const COMPOSER_ID = `composer-agent-${CREATED.id}`;

const state: WorkspaceState = {
  ...createInitialWorkspaceState(),
  loading: false,
  projects: [PROJECT],
  defaultModelSelection: TEST_MODEL,
};
let mountOnNavigate = true;
let originals: { workspace: object; router: object; isoLayoutEffect: object };
let client: typeof import("react-dom/client");
let motion: typeof import("motion/react");
let dialog: DialogModule;
let root: Root | null = null;

const mountComposer = () => {
  const composer = document.createElement("div");
  composer.id = COMPOSER_ID;
  composer.tabIndex = -1;
  document.body.append(composer);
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
    useWorkspaceSelector: <T,>(selector: (s: WorkspaceState) => T) => selector(state),
    useWorkspaceActions: () => ({
      listDirectory: () => Promise.resolve({ entries: [] }),
      createAgent: () => Promise.resolve(CREATED),
      addProject: () => Promise.resolve(PROJECT),
    }),
  }));
  await mock.module(ROUTER, () => ({
    ...originals.router,
    useNavigate: () => async () => {
      if (mountOnNavigate) mountComposer();
    },
  }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  dialog = await import("../../../src/components/shell/CreateAgentDialog.tsx");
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

function Harness() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" aria-label="New agent" onClick={() => setOpen(true)} />
      <dialog.CreateAgentDialog
        open={open}
        onOpenChange={setOpen}
        createdHoldMs={CREATED_HOLD_MS}
      />
    </>
  );
}

const wait = (ms: number) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));

const openFromNewBot = async () => {
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () => root?.render(<Harness />));
  const opener = document.querySelector<HTMLButtonElement>('button[aria-label="New agent"]');
  if (opener === null) throw new Error("New agent is not on screen.");
  opener.focus();
  await act(async () => opener.click());
  await wait(50);
};

const submit = async () => {
  const form = document.querySelector<HTMLFormElement>('[role="dialog"] form');
  if (form === null) throw new Error("The New agent dialog is not open.");
  await act(async () => form.requestSubmit());
  await wait(CREATED_HOLD_MS + 300);
};

describe("Create an agent from the sidebar", () => {
  test("focuses the new bot's composer when it mounts after the dialog has gone", async () => {
    mountOnNavigate = false;
    await openFromNewBot();
    await submit();

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement?.tagName).toBe("BODY");

    await act(async () => mountComposer());
    await wait(20);

    expect(document.activeElement?.id).toBe(COMPOSER_ID);
  });

  test("focuses the new bot's composer when it mounts while the dialog is still leaving", async () => {
    mountOnNavigate = true;
    await openFromNewBot();
    await submit();

    expect(document.activeElement?.id).toBe(COMPOSER_ID);
  });

  test("returns focus to New agent when the dialog closes with Escape", async () => {
    await openFromNewBot();
    const popup = document.querySelector<HTMLElement>('[role="dialog"]');
    await act(async () => {
      popup?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await wait(100);

    expect(document.activeElement?.getAttribute("aria-label")).toBe("New agent");
  });
});
