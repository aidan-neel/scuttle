import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import type { Agent, AgentIssue } from "@scuttle/contracts";
import { AgentId, AgentIssueId, ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";

type ClientModule = typeof import("react-dom/client");
type MenuModule = typeof import("../../../src/components/issues/IssueCardContextMenu.tsx");
type ProviderModule = typeof import("../../../src/components/issues/IssueCardMenuProvider.tsx");

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const ROUTER = Bun.resolveSync("@tanstack/react-router", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/menu", import.meta.dir),
);
const AT = "2026-12-05T00:00:00.000Z";

const BOT: Agent = {
  id: AgentId.make("agent-menu"),
  projectId: ProjectId.make("project-menu"),
  projectName: "Scuttle",
  projectPath: "/tmp/scuttle",
  name: "Runner",
  purpose: "Runs issues",
  primaryThreadId: ThreadId.make("thread-menu"),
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
  id: AgentIssueId.make("issue-menu"),
  agentId: BOT.id,
  key: "ISS-12",
  title: "Right-click me",
  description: "",
  state: "todo",
  priority: "normal",
  assignee: { kind: "unassigned" },
  createdBy: "user",
  labels: [],
  createdAt: AT,
  updatedAt: AT,
};

const state: WorkspaceState = {
  ...createInitialWorkspaceState(),
  loading: false,
  agents: [BOT],
  issues: [ISSUE],
};
const calls: Array<ReadonlyArray<unknown>> = [];
const opened: Array<string> = [];
const deleted: Array<string> = [];
let failure: Error | null = null;
let originals: { workspace: object; router: object; isoLayoutEffect: object };
let client: ClientModule;
let menu: MenuModule;
let provider: ProviderModule;
let root: Root | null = null;

const record =
  (name: string) =>
  async (...args: ReadonlyArray<unknown>) => {
    calls.push([name, ...args]);
    if (failure !== null) throw failure;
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
      updateIssue: record("updateIssue"),
      deleteIssue: record("deleteIssue"),
      assignIssue: record("assignIssue"),
    }),
  }));
  await mock.module(ROUTER, () => ({
    ...originals.router,
    useNavigate: () => record("navigate"),
  }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  menu = await import("../../../src/components/issues/IssueCardContextMenu.tsx");
  provider = await import("../../../src/components/issues/IssueCardMenuProvider.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  failure = null;
  calls.length = 0;
  opened.length = 0;
  deleted.length = 0;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(WORKSPACE, () => originals.workspace);
  await mock.module(ROUTER, () => originals.router);
  await mock.module(ISO_LAYOUT_EFFECT, () => originals.isoLayoutEffect);
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 30)));

const click = async (element: HTMLElement) => {
  await act(async () => element.click());
  await settle();
};

const openMenu = async (issue: AgentIssue = ISSUE) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => {
    root?.render(
      <provider.IssueCardMenuProvider onDeleted={(gone) => deleted.push(gone.key)}>
        <menu.IssueCardContextMenu issue={issue} onOpen={(next) => opened.push(next.key)}>
          <button type="button" data-issue-card={issue.id}>
            {issue.title}
          </button>
        </menu.IssueCardContextMenu>
      </provider.IssueCardMenuProvider>,
    );
  });
  const card = document.querySelector<HTMLElement>("[data-issue-card]");
  await act(async () => {
    card?.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }),
    );
  });
  await settle();
};

const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')];

const item = (label: string) => {
  const found = menuItems().find((candidate) => candidate.textContent === label);
  if (found === undefined) throw new Error(`The menu has no "${label}" item.`);

  return found;
};

const choose = async (submenu: string, label: string) => {
  await click(item(submenu));
  await click(item(label));
};

const dialogButton = (label: string) => {
  const found = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
    (candidate) => candidate.textContent === label,
  );
  if (found === undefined) throw new Error(`The dialog has no "${label}" button.`);

  return found;
};

describe("the issue card context menu", () => {
  test("lists every card action when the card is right-clicked", async () => {
    await openMenu();

    expect(menuItems().map((entry) => entry.textContent)).toEqual([
      "Open issue",
      "Run with Runner",
      "Status",
      "Priority",
      "Assign",
      "Copy key",
      "Copy title",
      "Delete issue",
    ]);
    expect(opened).toEqual([]);
  });

  test("opens the issue from Open issue", async () => {
    await openMenu();
    await click(item("Open issue"));

    expect(opened).toEqual(["ISS-12"]);
  });

  test("starts the bot the same way the sheet's run button does", async () => {
    await openMenu();
    await click(item("Run with Runner"));

    expect(calls).toEqual([
      ["assignIssue", BOT.id, ISSUE.id, { mode: "agent", agentId: BOT.id }],
      ["navigate", { to: "/bots/$agentId", params: { agentId: BOT.id } }],
    ]);
  });

  test("hides Run when the issue already has a thread", async () => {
    await openMenu({ ...ISSUE, assignedThreadId: ThreadId.make("thread-busy") });

    expect(menuItems().map((entry) => entry.textContent)).not.toContain("Run with Runner");
  });

  test("checks the current status and saves a new one", async () => {
    await openMenu();
    await click(item("Status"));
    expect(item("Todo").getAttribute("aria-checked")).toBe("true");
    await click(item("In review"));

    expect(calls).toEqual([
      ["updateIssue", BOT.id, ISSUE.id, { state: "in_review", actor: "user" }],
    ]);
  });

  test("saves a new priority", async () => {
    await openMenu();
    await choose("Priority", "Urgent");

    expect(calls).toEqual([
      ["updateIssue", BOT.id, ISSUE.id, { priority: "urgent", actor: "user" }],
    ]);
  });

  test("saves nothing when the current priority is chosen again", async () => {
    await openMenu();
    await choose("Priority", "Normal");

    expect(calls).toEqual([]);
  });

  test.each([
    ["Assign to you", { kind: "user" }],
    ["Runner", { kind: "agent", agentId: BOT.id }],
  ])("assigns through %s without starting a run", async (label, assignee) => {
    await openMenu();
    await choose("Assign", label);

    expect(calls).toEqual([["updateIssue", BOT.id, ISSUE.id, { assignee, actor: "user" }]]);
  });

  test("unassigns an assigned issue", async () => {
    await openMenu({ ...ISSUE, assignee: { kind: "user" } });
    await choose("Assign", "Unassign");

    expect(calls).toEqual([
      ["updateIssue", BOT.id, ISSUE.id, { assignee: { kind: "unassigned" }, actor: "user" }],
    ]);
  });

  test("shows why a change failed", async () => {
    failure = new Error("offline");
    await openMenu();
    await choose("Status", "Done");

    expect(document.querySelector('[role="alert"]')?.textContent).toContain("offline");
  });

  test("deletes only after the dialog is confirmed", async () => {
    await openMenu();
    await click(item("Delete issue"));
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("Delete ISS-12?");
    expect(dialog?.textContent).toContain("Right-click me");
    expect(calls).toEqual([]);
    await click(dialogButton("Delete issue"));

    expect(calls).toEqual([["deleteIssue", BOT.id, ISSUE.id]]);
    expect(deleted).toEqual(["ISS-12"]);
  });

  test("deletes nothing when the dialog is canceled", async () => {
    await openMenu();
    await click(item("Delete issue"));
    await click(dialogButton("Cancel"));

    expect(calls).toEqual([]);
    expect(deleted).toEqual([]);
  });

  test("keeps the dialog open with an inline error when deletion fails", async () => {
    failure = new Error("offline");
    await openMenu();
    await click(item("Delete issue"));
    await click(dialogButton("Delete issue"));

    expect(document.querySelector('[role="dialog"] [role="alert"]')).not.toBeNull();
    expect(deleted).toEqual([]);
  });
});

const dragCard = async (destination: string) => {
  const { Route } = await import("../../../src/routes/issues.tsx");
  const Page = Route.options.component;
  if (!Page) throw new Error("Missing issues page");
  const search = spyOn(Route, "useSearch").mockReturnValue({});
  try {
    const container = document.createElement("div");
    document.body.append(container);
    root = client.createRoot(container);
    await act(async () => root?.render(<Page />));
    const card = container.querySelector<HTMLElement>("[data-issue-card]");
    const target = container.querySelector<HTMLElement>(
      `[aria-label="New issue in ${destination}"]`,
    );
    if (!card || !target) throw new Error("Missing board");
    const hit = spyOn(document, "elementFromPoint").mockReturnValue(target);
    try {
      for (const type of ["pointerdown", "pointermove", "pointerup"]) {
        await act(async () => {
          card.dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
              pointerId: 1,
              isPrimary: true,
              button: 0,
              clientX: type === "pointerdown" ? 400 : 100,
              clientY: 100,
            }),
          );
        });
      }
    } finally {
      hit.mockRestore();
    }
  } finally {
    search.mockRestore();
  }
};

test("dragging a card to another column saves the new state without opening it", async () => {
  await dragCard("In progress");
  expect(calls).toEqual([
    ["updateIssue", BOT.id, ISSUE.id, { state: "in_progress", actor: "user" }],
  ]);
});

test("dropping back in the original column does nothing", async () => {
  await dragCard("Todo");
  expect(calls).toEqual([]);
});

test("a rejected drop shows the board error", async () => {
  failure = new Error("offline");
  await dragCard("In progress");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("offline");
});
