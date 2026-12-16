import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { EnvironmentBinding, type HealthStatus, type Project } from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import { setLocalHealth } from "../../../src/lib/useLocalMachine.ts";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import { TEST_MODEL, TEST_TIME } from "../../support/workspaceFixtures.ts";

type DialogModule = typeof import("../../../src/components/shell/CreateAgentDialog.tsx");

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const ROUTER = Bun.resolveSync("@tanstack/react-router", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);

const REMOTE = Schema.decodeUnknownSync(EnvironmentBinding)({ id: "env-ws", name: "workstation" });
const HEALTH: HealthStatus = {
  status: "ok",
  service: "scuttle-server",
  version: "1.0.0",
  uptimeMs: 1,
  databaseReady: true,
  timestamp: "2026-12-07T00:00:00Z",
  platform: "linux",
  hostname: "homeserver",
};

const project = (extra: Partial<Project> = {}): Project => ({
  id: ProjectId.make("proj-1"),
  name: "scuttle",
  path: "/home/aidan/scuttle",
  defaultBranch: "main",
  isGitRepo: true,
  isScratch: false,
  createdAt: TEST_TIME,
  updatedAt: TEST_TIME,
  ...extra,
});

let state: WorkspaceState;
let originals: { workspace: object; router: object; isoLayoutEffect: object };
let client: typeof import("react-dom/client");
let motion: typeof import("motion/react");
let dialog: DialogModule;
let root: Root | null = null;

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
      createAgent: () => Promise.reject(new Error("unused")),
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

const openWith = async (current: Project) => {
  state = {
    ...createInitialWorkspaceState(),
    loading: false,
    projects: [current],
    defaultModelSelection: TEST_MODEL,
  };
  setLocalHealth(HEALTH);
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () =>
    root?.render(<dialog.CreateAgentDialog open onOpenChange={() => undefined} />),
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

  return document.body.textContent ?? "";
};

describe("Create an agent for a project whose folder is missing", () => {
  test("warns with the path and machine label when the project is on the local machine", async () => {
    const text = await openWith(project({ folderMissing: true }));

    expect(text).toContain("/home/aidan/scuttle isn’t on homeserver");
  });

  test("stays quiet when the folder is present", async () => {
    expect(await openWith(project())).not.toContain("isn’t on");
  });

  test("stays quiet when the project lives on a linked machine", async () => {
    const text = await openWith(project({ folderMissing: true, environment: REMOTE }));

    expect(text).not.toContain("isn’t on");
  });
});
