import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { Agent, AgentIssue } from "@scuttle/contracts";
import { AgentId, AgentIssueId, ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";

type ClientModule = typeof import("react-dom/client");
type SheetModule = typeof import("../../../src/components/issues/IssueSheet.tsx");

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const ROUTER = Bun.resolveSync("@tanstack/react-router", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/menu", import.meta.dir),
);
const AT = "2026-12-05T00:00:00.000Z";
const COMPOSER_MOUNT_DELAY_MS = 120;

const BOT: Agent = {
  id: AgentId.make("agent-run"),
  kind: "lead",
  projectId: ProjectId.make("project-run"),
  projectName: "Scuttle",
  projectPath: "/tmp/scuttle",
  name: "Runner",
  purpose: "Runs issues",
  primaryThreadId: ThreadId.make("thread-run"),
  runtime: "local",
  modelSelection: {
    providerId: ProviderId.make("claude"),
    providerKind: "claude",
    model: "claude-opus-5-5",
    effort: "high",
  },
  modelStack: {},
  instructionsMd: "",
  pinned: false,
  needsAttention: false,
  createdAt: AT,
  updatedAt: AT,
};

const ISSUE: AgentIssue = {
  id: AgentIssueId.make("issue-run"),
  agentId: BOT.id,
  key: "RUN-1",
  title: "Run me",
  description: "",
  state: "todo",
  priority: "normal",
  assignee: { kind: "unassigned" },
  createdBy: "user",
  labels: [],
  createdAt: AT,
  updatedAt: AT,
};

const state: WorkspaceState = { ...createInitialWorkspaceState(), loading: false };
const navigations: Array<unknown> = [];
let originals: { workspace: object; router: object; isoLayoutEffect: object };
let client: ClientModule;
let sheet: SheetModule;
let motion: typeof import("motion/react");
let root: Root | null = null;

const mountBotPage = () => {
  root?.unmount();
  root = null;
  document.body.innerHTML = "";
  setTimeout(() => {
    const composer = document.createElement("div");
    composer.id = "composer-agent-agent-run";
    composer.tabIndex = -1;
    document.body.append(composer);
  }, COMPOSER_MOUNT_DELAY_MS);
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
      updateIssue: () => Promise.resolve(),
      deleteIssue: () => Promise.resolve(),
      assignIssue: () => Promise.resolve(),
      createIssueComment: () => Promise.resolve(),
      loadIssueActivities: () => Promise.resolve(),
      loadAgentDetail: () => Promise.resolve(),
    }),
  }));
  await mock.module(ROUTER, () => ({
    ...originals.router,
    useNavigate: () => async (location: unknown) => {
      navigations.push(location);
      mountBotPage();
    },
  }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  sheet = await import("../../../src/components/issues/IssueSheet.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  navigations.length = 0;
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

const wait = (ms: number) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));

const renderSheet = async () => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => {
    root?.render(
      <sheet.IssueSheet
        selection={{ kind: "found", issue: ISSUE }}
        column={[ISSUE]}
        agents={[BOT]}
        allIssues={[ISSUE]}
        expanded={false}
        onExpandedChange={() => undefined}
        openProgress={motion.motionValue(1)}
        onSelectIssue={() => undefined}
        onClose={() => undefined}
        issueHref={() => "/issues/RUN-1"}
      />,
    );
  });
  await wait(20);
};

const runButton = () => {
  const button = [...document.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === "Run with Runner",
  );
  if (button === undefined) throw new Error("The sheet has no Run with Runner button");

  return button;
};

describe("Run with a bot from an issue", () => {
  test("focuses the bot's composer once its page mounts", async () => {
    await renderSheet();
    const button = runButton();
    button.focus();
    await act(async () => button.click());
    await wait(COMPOSER_MOUNT_DELAY_MS + 60);

    expect(navigations).toEqual([{ to: "/bots/$agentId", params: { agentId: "agent-run" } }]);
    expect(document.activeElement?.id).toBe("composer-agent-agent-run");
  });

  test("leaves focus alone when the reader already moved it", async () => {
    await renderSheet();
    await act(async () => runButton().click());
    const elsewhere = document.createElement("button");
    document.body.append(elsewhere);
    elsewhere.focus();
    await wait(COMPOSER_MOUNT_DELAY_MS + 60);

    expect(document.activeElement).toBe(elsewhere);
  });
});
