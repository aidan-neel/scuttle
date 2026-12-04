import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { AgentIssue } from "@scuttle/contracts";
import { AgentId, AgentIssueId } from "@scuttle/shared/ids";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import {
  clickLink,
  type LinkClickSpy,
  linkByText,
  spyOnLinkClicks,
} from "../../support/linkClicks.ts";
import { TEST_TIME } from "../../support/workspaceFixtures.ts";

type ClientModule = typeof import("react-dom/client");
type PanelModule = typeof import("../../../src/components/issues/IssueDetailsPanel.tsx");

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const PR_URL = "https://github.com/example/repo/pull/42";
const EXTERNAL_URL = "https://linear.example.invalid/ISSUE-7";

const ISSUE: AgentIssue = {
  id: AgentIssueId.make("issue-1"),
  agentId: AgentId.make("sandbox"),
  key: "SCUT-1",
  title: "Links open in the browser",
  description: "",
  state: "backlog",
  priority: "normal",
  assignee: { kind: "unassigned" },
  createdBy: "user",
  labels: [],
  prNumber: 42,
  prUrl: PR_URL,
  externalUrl: EXTERNAL_URL,
  createdAt: TEST_TIME,
  updatedAt: TEST_TIME,
};

const state: WorkspaceState = createInitialWorkspaceState();
let originalWorkspace: object;
let client: ClientModule;
let panel: PanelModule;
let root: Root | null = null;
let spy: LinkClickSpy | null = null;

beforeAll(async () => {
  originalWorkspace = { ...(await import(WORKSPACE)) };
  await mock.module(WORKSPACE, () => ({
    ...originalWorkspace,
    useWorkspaceSelector: <T,>(selector: (s: WorkspaceState) => T) => selector(state),
  }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  panel = await import("../../../src/components/issues/IssueDetailsPanel.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  spy?.restore();
  spy = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(WORKSPACE, () => originalWorkspace);
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const renderPanel = async (desktop: boolean) => {
  spy = spyOnLinkClicks(desktop);
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () =>
    root?.render(
      <panel.IssueDetailsPanel
        issue={ISSUE}
        owner={undefined}
        allIssues={[ISSUE]}
        onPatch={() => undefined}
        onSelectIssue={() => undefined}
      />,
    ),
  );

  return { container, spy };
};

describe("IssueDetailsPanel external links", () => {
  test("opens the pull request link through the desktop bridge", async () => {
    const { container, spy } = await renderPanel(true);

    expect(clickLink(linkByText(container, "#42"))).toEqual({ native: false });
    expect(spy.bridgeOpened).toEqual([PR_URL]);
  });

  test("opens the issue's external link through the desktop bridge", async () => {
    const { container, spy } = await renderPanel(true);

    expect(clickLink(linkByText(container, "linear.example.invalid/ISSUE-7"))).toEqual({
      native: false,
    });
    expect(spy.bridgeOpened).toEqual([EXTERNAL_URL]);
  });

  test("keeps native new-tab navigation on the web", async () => {
    const { container, spy } = await renderPanel(false);

    expect(clickLink(linkByText(container, "#42"))).toEqual({ native: true });
    expect(spy.bridgeOpened).toEqual([]);
  });
});
