import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { SubagentRun, TurnMessageVersion } from "@scuttle/contracts";
import { MessageVersionId, SubagentRunId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { act, type ReactNode, useState } from "react";
import { filterHub, type HubData } from "../src/components/captains/workspace/hubModel.ts";
import type { SubagentItem } from "../src/components/captains/workspace/subagentRows.ts";
import {
  type CaptainTab,
  type CaptainTabsController,
  captainTabsReducer,
  createCaptainTabsStore,
  INITIAL_TABS_STATE,
  tabId,
} from "../src/components/captains/workspace/tabModel.ts";

let workspace: typeof import("../src/components/captains/workspace/index.ts");
let steering: typeof import("../src/components/captains/steering/index.ts");
let tooltip: typeof import("../src/components/ui/Tooltip.tsx");
let client: typeof import("react-dom/client");
let root: import("react-dom/client").Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  workspace = await import("../src/components/captains/workspace/index.ts");
  steering = await import("../src/components/captains/steering/index.ts");
  tooltip = await import("../src/components/ui/Tooltip.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const show = async (children: ReactNode) => {
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () =>
    root?.render(<tooltip.TooltipProvider>{children}</tooltip.TooltipProvider>),
  );
};

const all = (selector: string) => [...document.body.querySelectorAll<HTMLElement>(selector)];
const one = (selector: string): HTMLElement => {
  const found = all(selector)[0];
  if (found === undefined) throw new Error(`Nothing matches ${selector}`);
  return found;
};
const button = (name: string): HTMLElement => {
  const found = all("button").find(
    (item) => item.getAttribute("aria-label") === name || item.textContent === name,
  );
  if (found === undefined) throw new Error(`No button called ${name}`);
  return found;
};
const click = (element: HTMLElement) => act(async () => element.click());
const press = (element: HTMLElement, key: string, init: KeyboardEventInit = {}) =>
  act(async () => {
    element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...init }));
  });
const type = (element: HTMLElement, text: string) =>
  act(async () => {
    const field = Object.getPrototypeOf(element);
    Object.getOwnPropertyDescriptor(field, "value")?.set?.call(element, text);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });

const memoryStorage = () => {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  };
};

const PR: CaptainTab = { kind: "pr", number: 421 };
const DIFF: CaptainTab = { kind: "diff", branch: null };
const SUBAGENTS: CaptainTab = { kind: "subagents", runId: null };
const SIDE_CHAT: CaptainTab = { kind: "side-chat", chatId: null };

const EMPTY_HUB: HubData = {
  requests: [],
  goals: [],
  limits: [],
  limitsResetAt: null,
  subagents: [],
  pullRequests: [],
  pages: [],
  diffs: [],
  services: [],
};
const HUB: HubData = {
  ...EMPTY_HUB,
  requests: [{ id: "r", title: "Pick who can replay", createdAt: new Date().toISOString() }],
  pullRequests: [
    {
      number: 421,
      title: "Show failed deliveries",
      state: "open",
      changes: { additions: 214, deletions: 38 },
    },
    {
      number: 418,
      title: "Store dead letters",
      state: "open",
      changes: { additions: 162, deletions: 9 },
    },
  ],
  services: [{ id: "web", name: "Web", slot: "slot 03", port: 20060, status: "ready" }],
};

describe("captain tabs", () => {
  test("opens, switches and closes tabs, and never leaves the pane empty", () => {
    let state = captainTabsReducer(INITIAL_TABS_STATE, { type: "open", tab: PR });
    state = captainTabsReducer(state, { type: "open", tab: DIFF });
    state = captainTabsReducer(state, { type: "open", tab: PR });
    expect(state.top.tabs.map(tabId)).toEqual(["new-tab", "pr:421", "diff"]);
    expect(state.top.activeId).toBe("pr:421");

    state = captainTabsReducer(state, { type: "close", pane: "top", id: "pr:421" });
    expect(state.top.activeId).toBe("diff");
    state = captainTabsReducer(state, { type: "close", pane: "top", id: "diff" });
    state = captainTabsReducer(state, { type: "close", pane: "top", id: "new-tab" });
    expect(state).toEqual(INITIAL_TABS_STATE);
  });

  test("stacks a companion tab below and moves it up when the top closes", () => {
    let state = captainTabsReducer(INITIAL_TABS_STATE, {
      type: "replace",
      pane: "top",
      id: "new-tab",
      tab: SUBAGENTS,
    });
    state = captainTabsReducer(state, { type: "open", tab: SIDE_CHAT });
    expect(state.top.tabs.map(tabId)).toEqual(["subagents"]);
    expect(state.bottom?.tabs.map(tabId)).toEqual(["side-chat"]);

    state = captainTabsReducer(state, { type: "toggle-expanded", pane: "bottom" });
    expect(state.expanded).toBe("bottom");
    state = captainTabsReducer(state, { type: "close", pane: "top", id: "subagents" });
    expect(state.top.tabs.map(tabId)).toEqual(["side-chat"]);
    expect(state.bottom).toBeNull();
    expect(state.expanded).toBeNull();
  });

  test("keeps tabs for each thread across reloads and ignores damaged storage", () => {
    const storage = memoryStorage();
    createCaptainTabsStore(() => storage).dispatch("one", { type: "open", tab: PR });
    const reloaded = createCaptainTabsStore(() => storage);
    expect(reloaded.read("one").top.activeId).toBe("pr:421");
    expect(reloaded.read("two")).toEqual(INITIAL_TABS_STATE);

    storage.items.set("scuttle.captain-tabs.three", '{"top":{"tabs":[{"kind":"nope"}]}}');
    expect(reloaded.read("three")).toEqual(INITIAL_TABS_STATE);

    const blocked = createCaptainTabsStore(() => {
      throw new Error("blocked");
    });
    blocked.dispatch("one", { type: "open", tab: PR });
    expect(blocked.read("one").top.activeId).toBe("pr:421");
  });

  test("the strip switches on click, closes on middle click and keeps the last New tab", async () => {
    const store = createCaptainTabsStore(memoryStorage);
    store.dispatch("t", { type: "open", tab: PR });
    store.dispatch("t", { type: "open", tab: DIFF });
    const controllers: CaptainTabsController[] = [];
    const Harness = () => {
      const tabs = workspace.useCaptainTabs("t", store);
      controllers.push(tabs);
      return (
        <workspace.CaptainRightPane
          tabs={tabs}
          hub={{
            hub: { kind: "ready", value: EMPTY_HUB },
            keepAwake: false,
            onKeepAwakeChange: () => {},
            onOpenService: () => {},
          }}
          subagents={{ subagents: { kind: "ready", value: [] }, onSelect: () => {} }}
          sideChat={() => {
            throw new Error("No side chat is open");
          }}
          slots={{ diff: () => <p>Diff slot</p>, pr: (tab) => <p>Pull request {tab.number}</p> }}
          onTogglePanel={() => {}}
        />
      );
    };
    await show(<Harness />);
    const names = () => all('[role="tab"]').map((tab) => tab.textContent);
    const middleClick = (index: number) =>
      act(async () => {
        const event = new MouseEvent("auxclick", { button: 1, bubbles: true, cancelable: true });
        all('[role="tab"]')[index]?.dispatchEvent(event);
      });

    expect(names()).toEqual(["New tab", "#421", "Diff"]);
    expect(one('[role="tabpanel"]').textContent).toBe("Diff slot");

    await click(all('[role="tab"]')[1] ?? document.body);
    expect(one('[role="tab"][aria-selected="true"]').textContent).toBe("#421");
    expect(one('[role="tabpanel"]').textContent).toBe("Pull request 421");

    await middleClick(2);
    expect(names()).toEqual(["New tab", "#421"]);
    await middleClick(1);
    expect(names()).toEqual(["New tab"]);
    await middleClick(0);
    expect(names()).toEqual(["New tab"]);
    expect(all('[aria-label^="Close"]')).toHaveLength(0);
    expect(controllers.at(-1)?.state).toEqual(INITIAL_TABS_STATE);
  });
});

describe("NewTabHub", () => {
  const hub = (value: HubData, onOpen: (tab: CaptainTab) => void = () => {}) => (
    <workspace.NewTabHub
      hub={{ kind: "ready", value }}
      keepAwake={false}
      onKeepAwakeChange={() => {}}
      onOpen={onOpen}
      onOpenService={() => {}}
    />
  );

  test("shows only the sections that hold something", async () => {
    await show(hub(HUB));
    const text = document.body.textContent ?? "";
    for (const name of ["Needs you", "Pull requests", "Services", "Keep awake"]) {
      expect(text).toContain(name);
    }
    for (const name of ["Goals", "Limits", "Subagents", "Pages", "Diffs"]) {
      expect(text).not.toContain(name);
    }
  });

  test("filters every section while typing and opens the first match on Enter", async () => {
    const onOpen = mock((_tab: CaptainTab) => {});
    await show(hub(HUB, onOpen));
    await press(document.body, "/");
    const search = one('input[aria-label="Search or open anything"]');
    expect(document.activeElement).toBe(search);

    await type(search, "dead");
    expect(document.body.textContent).toContain("Store dead letters");
    for (const gone of ["Show failed deliveries", "Needs you", "Services", "Terminal"]) {
      expect(document.body.textContent).not.toContain(gone);
    }
    await press(search, "Enter");
    expect(onOpen.mock.calls).toEqual([[{ kind: "pr", number: 418 }]]);

    await type(search, "zebra");
    expect(document.body.textContent).toContain("No matches");
    await press(search, "Escape");
    expect(document.body.textContent).toContain("Show failed deliveries");
  });

  test("matches section names, numbers and ports in any word order", () => {
    expect(filterHub(HUB, "#421").data.pullRequests.map((item) => item.number)).toEqual([421]);
    expect(filterHub(HUB, "20060 web").data.services).toHaveLength(1);
    expect(filterHub(HUB, "services").data.services).toHaveLength(1);
    expect(filterHub(HUB, "side").tiles).toEqual(["side-chat"]);
  });
});

const item = (path: string, parent: string, status: SubagentRun["status"]): SubagentItem => ({
  provider: "codex",
  run: {
    id: SubagentRunId.make(`run-${path}`),
    rootThreadId: ThreadId.make("root"),
    parentThreadId: ThreadId.make(parent),
    childThreadId: ThreadId.make(`thread-${path}`),
    depth: path.split(".").length,
    dottedPath: path,
    mode: "read",
    title: `Task ${path}`,
    status,
    summary: null,
    createdAt: "2026-01-01T10:00:00.000Z",
    completedAt: status === "running" ? null : "2026-01-01T10:02:00.000Z",
  },
});

describe("SubagentTreePane", () => {
  test("nests runs under their parent with tree roles and moves by arrow key", async () => {
    const onSelect = mock((_run: SubagentRun) => {});
    await show(
      <workspace.SubagentTreePane
        subagents={{
          kind: "ready",
          value: [
            item("2", "root", "failed"),
            item("1.2", "thread-1", "completed"),
            item("1.1", "thread-1", "running"),
            item("1", "root", "running"),
          ],
        }}
        selectedId="run-1.1"
        onSelect={onSelect}
      />,
    );
    expect(one('[role="tree"]').getAttribute("aria-label")).toBe("Subagents");
    const rows = all('[role="treeitem"]');
    const attributes = (name: string) => rows.map((row) => row.getAttribute(name));
    expect(rows.map((row) => /Subagent ([\d.]+?)Codex/.exec(row.textContent ?? "")?.[1])).toEqual([
      "1",
      "1.1",
      "1.2",
      "2",
    ]);
    expect(attributes("aria-level")).toEqual(["1", "2", "2", "1"]);
    expect(attributes("aria-posinset")).toEqual(["1", "1", "2", "2"]);
    expect(attributes("aria-setsize")).toEqual(["2", "2", "2", "2"]);
    expect(attributes("aria-selected")).toEqual(["false", "true", "false", "false"]);
    expect(attributes("tabindex")).toEqual(["-1", "0", "-1", "-1"]);
    expect(rows[2]?.textContent).toContain("2m");
    expect(rows[2]?.querySelector('[aria-label="Done"]')).not.toBeNull();
    expect(rows[3]?.querySelector('[aria-label="Failed"]')).not.toBeNull();

    rows[1]?.focus();
    await press(rows[1] ?? document.body, "ArrowLeft");
    expect(document.activeElement).toBe(rows[0] ?? null);
    await press(rows[0] ?? document.body, "ArrowRight");
    expect(document.activeElement).toBe(rows[1] ?? null);
    await click(rows[3] ?? document.body);
    expect(onSelect.mock.calls[0]?.[0].dottedPath).toBe("2");
  });
});

describe("SelectionPopover", () => {
  test("offers each action on the selected text and shows nothing without one", async () => {
    const onAction = mock((_action: string, _text: string) => {});
    const passage = { text: "skip it", anchor: document.createRange() };
    const popover = (selected: typeof passage | null) => (
      <steering.SelectionPopover passage={selected} onAction={onAction} onDismiss={() => {}} />
    );
    await show(popover(null));
    expect(all('[role="toolbar"]')).toHaveLength(0);
    await act(async () =>
      root?.render(<tooltip.TooltipProvider>{popover(passage)}</tooltip.TooltipProvider>),
    );

    const toolbar = one('[role="toolbar"][aria-label="Selection"]');
    const actions = [...toolbar.querySelectorAll("button")];
    expect(actions.map((action) => action.textContent)).toEqual([
      "Quote",
      "Copy",
      "Fork",
      "Fork summary",
      "Side chat",
    ]);
    for (const action of actions) await click(action);
    expect(onAction.mock.calls).toEqual(
      ["quote", "copy", "fork", "fork-summary", "side-chat"].map((action) => [action, "skip it"]),
    );
  });
});

const version = (number: number): TurnMessageVersion => ({
  id: MessageVersionId.make(`v${number}`),
  threadId: ThreadId.make("root"),
  turnId: TurnId.make("turn"),
  version: number,
  content: `Version ${number}`,
  createdAt: "2026-01-01T10:00:00.000Z",
});

describe("MessageVersionBar", () => {
  const Bar = ({ count }: { readonly count: number }) => {
    const versions = Array.from({ length: count }, (_, index) => version(index + 1));
    const [activeId, setActiveId] = useState<string>("v1");
    return (
      <steering.MessageVersionBar
        versions={versions}
        activeId={activeId}
        onSelect={(next) => setActiveId(next.id)}
        onCopy={() => {}}
        onEdit={() => {}}
      />
    );
  };

  test("cycles through versions and wraps at both ends", async () => {
    await show(<Bar count={2} />);
    const count = () => one('[aria-live="polite"]').textContent;
    expect(one("[data-pinned]").dataset.pinned).toBe("true");
    expect(count()).toBe("1/2");
    await click(button("Next version"));
    expect(count()).toBe("2/2");
    await click(button("Next version"));
    expect(count()).toBe("1/2");
    await click(button("Previous version"));
    expect(count()).toBe("2/2");
  });

  test("waits for hover or focus when there is one version", async () => {
    await show(<Bar count={1} />);
    expect(one("[data-pinned]").dataset.pinned).toBe("false");
    expect(one("[data-pinned]").className).toContain("group-hover/message:opacity-100");
    expect(all('[aria-label="Versions"]')).toHaveLength(0);
    expect(button("Copy")).toBeDefined();
    expect(button("Edit")).toBeDefined();
  });
});

describe("SteeringDock", () => {
  const noop = () => {};
  const dock = (
    props: Partial<import("../src/components/captains/steering/index.ts").SteeringDockProps>,
  ) => (
    <steering.SteeringDock
      captainName="Rook"
      working
      waiting={[]}
      draft="Skip the test accounts"
      onDraftChange={noop}
      onSubmit={noop}
      onSendNow={noop}
      onEdit={noop}
      onRemove={noop}
      onAttach={noop}
      {...props}
    />
  );

  test("labels shortcuts for the platform", async () => {
    await show(dock({ isMac: true }));
    const text = () => document.body.textContent ?? "";
    for (const label of ["Interrupt⌘↵", "Queue⌥↵", "Steer↵"]) expect(text()).toContain(label);
    await act(async () =>
      root?.render(<tooltip.TooltipProvider>{dock({ isMac: false })}</tooltip.TooltipProvider>),
    );
    for (const label of ["Interrupt", "Ctrl", "Queue", "Alt", "Steer↵"]) {
      expect(text()).toContain(label);
    }
    expect(text()).not.toMatch(/[⌘⌥]/);
  });

  test("shows steering only while the Captain works and there is text", async () => {
    await show(dock({ draft: "  " }));
    expect(document.body.textContent).not.toContain("Interrupt");
    await act(async () =>
      root?.render(<tooltip.TooltipProvider>{dock({ working: false })}</tooltip.TooltipProvider>),
    );
    expect(document.body.textContent).not.toContain("Interrupt");
  });

  test("sends the trimmed draft in the mode the keys ask for", async () => {
    const onSubmit = mock((_mode: string, _text: string) => {});
    await show(dock({ isMac: false, draft: " Skip it ", onSubmit }));
    const field = one("textarea");
    await press(field, "Enter");
    await press(field, "Enter", { altKey: true });
    await press(field, "Enter", { ctrlKey: true });
    await press(field, "Enter", { shiftKey: true });
    expect(onSubmit.mock.calls).toEqual([
      ["steer", "Skip it"],
      ["queue", "Skip it"],
      ["interrupt", "Skip it"],
    ]);

    const enter = { key: "Enter", shiftKey: false, altKey: false, ctrlKey: false, metaKey: true };
    expect(steering.submitModeFor(enter, { isMac: true, working: true })).toBe("interrupt");
    expect(steering.submitModeFor(enter, { isMac: true, working: false })).toBe("send");
  });

  test("acts on the waiting message in its row", async () => {
    const onSendNow = mock((_message: { readonly id: string }) => {});
    const onRemove = mock((_message: { readonly id: string }) => {});
    await show(
      dock({
        waiting: [
          { id: "a", mode: "steer", text: "Only count 90 days" },
          { id: "b", mode: "queue", text: "Then write the help page" },
        ],
        onSendNow,
        onRemove,
      }),
    );
    const rows = all('[aria-label="Waiting"] li');
    expect(rows.map((row) => row.textContent)).toEqual([
      "SteerOnly count 90 daysSend now",
      "QueueThen write the help pageSend now",
    ]);
    await click(button("Send now"));
    await click(rows[1]?.querySelector<HTMLElement>('[aria-label="Remove"]') ?? document.body);
    expect(onSendNow.mock.calls[0]?.[0].id).toBe("a");
    expect(onRemove.mock.calls[0]?.[0].id).toBe("b");
  });
});
