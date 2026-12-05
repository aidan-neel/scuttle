import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { AgentIssue } from "@scuttle/contracts";
import { AgentId, AgentIssueId } from "@scuttle/shared/ids";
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

const ISSUE: AgentIssue = {
  id: AgentIssueId.make("issue-a11y"),
  agentId: AgentId.make("agent-a11y"),
  key: "A11Y-1",
  title: "Sheet named by its title",
  description: "Steps to reproduce",
  state: "todo",
  priority: "normal",
  assignee: { kind: "unassigned" },
  createdBy: "user",
  labels: [],
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

const state: WorkspaceState = { ...createInitialWorkspaceState(), loading: false };
let originals: { workspace: object; router: object; isoLayoutEffect: object };
let client: ClientModule;
let sheet: SheetModule;
let motion: typeof import("motion/react");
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
    useNavigate: () => () => Promise.resolve(),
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

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));

const renderSheet = async () => {
  const page = document.createElement("p");
  page.textContent = "Board behind the sheet";
  const container = document.createElement("div");
  document.body.append(page, container);
  root = client.createRoot(container);
  await act(async () => {
    root?.render(
      <sheet.IssueSheet
        selection={{ kind: "found", issue: ISSUE }}
        column={[ISSUE]}
        agents={[]}
        allIssues={[ISSUE]}
        expanded={false}
        openProgress={motion.motionValue(1)}
        onExpandedChange={() => undefined}
        onSelectIssue={() => undefined}
        onClose={() => undefined}
        issueHref={() => "/issues/A11Y-1"}
      />,
    );
  });
  await settle();

  const aside = document.querySelector<HTMLElement>("[data-issue-sheet]");
  if (aside === null) throw new Error("The issue sheet did not render");

  return aside;
};

const editTitleButton = () => {
  const button = document.querySelector<HTMLButtonElement>('button[aria-label^="Title:"]');
  if (button === null) throw new Error("The sheet has no Edit title button");

  return button;
};

const pressSelectAll = (target: Element) => {
  const event = new KeyboardEvent("keydown", {
    key: "a",
    metaKey: true,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);

  return event;
};

describe("Issue sheet keyboard and screen reader access", () => {
  test("the Edit title button is in the Tab order", async () => {
    await renderSheet();

    expect(editTitleButton().getAttribute("tabindex")).toBe("0");
  });

  test("the sheet's accessible name is the issue title alone", async () => {
    const aside = await renderSheet();
    const label = document.getElementById(aside.getAttribute("aria-labelledby") ?? "");

    expect(label?.textContent).toBe(ISSUE.title);
    expect(label?.hasAttribute("aria-label")).toBe(false);
    expect(label?.querySelector("[aria-label]") === null).toBe(true);
  });

  test("⌘A on the focused sheet does not select the page behind it", async () => {
    const aside = await renderSheet();
    aside.focus();

    expect(document.activeElement).toBe(aside);
    expect(pressSelectAll(aside).defaultPrevented).toBe(true);
  });

  test("⌘A stays native in the sheet's title field", async () => {
    await renderSheet();
    await act(async () => editTitleButton().click());
    const field = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Title"]');
    if (field === null) throw new Error("The title field did not open");

    expect(pressSelectAll(field).defaultPrevented).toBe(false);
  });
});
