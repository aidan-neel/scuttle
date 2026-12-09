import { describe, expect, it } from "bun:test";
import {
  canCloseToRight,
  closeOpenTab,
  closeOtherTabs,
  closeTabsToRight,
  convertPromotedThreadTabs,
  pruneOpenTabs,
  pruneSettledTabs,
  readStoredTabs,
  showsWorkspaceTabBar,
  syncTabLabels,
  updateStoredTabs,
  tabFromPathname,
  tabKey,
  tabPath,
  threadTabIds,
  upsertOpenTab,
  writeStoredTabs,
  type WorkspaceTab,
} from "../../src/lib/workspaceTabs.ts";

describe("workspaceTabs", () => {
  it("gives an agent's primary thread no thread tab of its own", () => {
    const ids = threadTabIds(
      [{ id: "captain" }, { id: "worker" }],
      [{ primaryThreadId: "captain" }],
    );
    expect([...ids]).toEqual(["worker"]);
    expect(
      pruneOpenTabs(
        [
          { kind: "agent", agentId: "ag-1" },
          { kind: "thread", threadId: "captain" },
        ],
        new Set(["ag-1"]),
        ids,
      ),
    ).toEqual([{ kind: "agent", agentId: "ag-1" }]);
  });

  it("parses bot and thread paths and ignores unrelated routes", () => {
    expect(tabFromPathname("/bots/ag-1")).toEqual({ kind: "agent", agentId: "ag-1" });
    expect(tabFromPathname("/agents/ag-1")).toEqual({ kind: "agent", agentId: "ag-1" });
    expect(tabFromPathname("/threads/th-2")).toEqual({ kind: "thread", threadId: "th-2" });
    expect(tabFromPathname("/issues")).toBeNull();
    expect(tabFromPathname("/settings/general")).toBeNull();
    expect(tabFromPathname("/")).toBeNull();
  });

  it("upserts without duplicating existing tabs", () => {
    const a: WorkspaceTab = { kind: "agent", agentId: "ag-1" };
    const b: WorkspaceTab = { kind: "thread", threadId: "th-1" };
    const first = upsertOpenTab([], a);
    const second = upsertOpenTab(first, b);
    const dedup = upsertOpenTab(second, a);
    expect(dedup).toBe(second);
    expect(dedup.map(tabPath)).toEqual(["/bots/ag-1", "/threads/th-1"]);
  });

  it("closes active tab and picks adjacent neighbor", () => {
    const tabs: ReadonlyArray<WorkspaceTab> = [
      { kind: "agent", agentId: "ag-1" },
      { kind: "thread", threadId: "th-1" },
      { kind: "thread", threadId: "th-2" },
    ];
    const closedMiddle = closeOpenTab(tabs, tabKey(tabs[1]!), tabKey(tabs[1]!));
    expect(closedMiddle.tabs.length).toBe(2);
    expect(closedMiddle.nextActive).toEqual(tabs[2] ?? null);

    const closedLast = closeOpenTab(
      closedMiddle.tabs,
      tabKey(closedMiddle.tabs[1]!),
      tabKey(closedMiddle.tabs[1]!),
    );
    expect(closedLast.nextActive).toEqual(tabs[0] ?? null);
  });

  it("prunes deleted agents and threads", () => {
    const tabs: ReadonlyArray<WorkspaceTab> = [
      { kind: "agent", agentId: "ag-1" },
      { kind: "agent", agentId: "ag-gone" },
      { kind: "thread", threadId: "th-1" },
    ];
    const pruned = pruneOpenTabs(tabs, new Set(["ag-1"]), new Set(["th-1"]));
    expect(pruned).toEqual([
      { kind: "agent", agentId: "ag-1" },
      { kind: "thread", threadId: "th-1" },
    ]);
  });

  it("syncs cached labels for tabs and preserves reference when unchanged", () => {
    const tabs: ReadonlyArray<WorkspaceTab> = [
      { kind: "agent", agentId: "ag-1" },
      { kind: "thread", threadId: "th-1" },
    ];
    const agentLabels = new Map([["ag-1", "Architect"]]);
    const threadLabels = new Map([["th-1", "Fix layout shudders"]]);
    const labeled = syncTabLabels(tabs, agentLabels, threadLabels);
    expect(labeled).toEqual([
      { kind: "agent", agentId: "ag-1", label: "Architect" },
      { kind: "thread", threadId: "th-1", label: "Fix layout shudders" },
    ]);
    expect(syncTabLabels(labeled, agentLabels, threadLabels)).toBe(labeled);
  });
  const strip: ReadonlyArray<WorkspaceTab> = [
    { kind: "agent", agentId: "ag-1" },
    { kind: "thread", threadId: "th-1" },
    { kind: "thread", threadId: "th-2" },
  ];
  const keyAt = (index: number) => tabKey(strip[index]!);

  it("closes other tabs and keeps the active tab when it is the anchor", () => {
    const result = closeOtherTabs(strip, keyAt(1), keyAt(1));
    expect(result.tabs).toEqual([strip[1]!]);
    expect(result.nextActive).toBeNull();
  });

  it("closes other tabs and activates the anchor when the active tab is closed", () => {
    const result = closeOtherTabs(strip, keyAt(1), keyAt(2));
    expect(result.tabs).toEqual([strip[1]!]);
    expect(result.nextActive).toEqual(strip[1]!);
  });

  it("closes tabs to the right and keeps a surviving active tab", () => {
    const result = closeTabsToRight(strip, keyAt(1), keyAt(0));
    expect(result.tabs).toEqual([strip[0]!, strip[1]!]);
    expect(result.nextActive).toBeNull();
  });

  it("closes tabs to the right and activates the anchor when the active tab is closed", () => {
    const result = closeTabsToRight(strip, keyAt(0), keyAt(2));
    expect(result.tabs).toEqual([strip[0]!]);
    expect(result.nextActive).toEqual(strip[0]!);
  });

  it("returns the same tabs when closing to the right of the rightmost tab", () => {
    const result = closeTabsToRight(strip, keyAt(2), keyAt(2));
    expect(result.tabs).toBe(strip);
    expect(result.nextActive).toBeNull();
  });

  it("returns the same tabs when the anchor key is unknown", () => {
    expect(closeOtherTabs(strip, "thread:missing", keyAt(0)).tabs).toBe(strip);
    expect(closeTabsToRight(strip, "thread:missing", keyAt(0)).tabs).toBe(strip);
  });
  it("closes tabs without navigating when no tab is active", () => {
    const others = closeOtherTabs(strip, keyAt(0), null);
    expect(others.tabs).toEqual([strip[0]!]);
    expect(others.nextActive).toBeNull();
    const right = closeTabsToRight(strip, keyAt(0), null);
    expect(right.tabs).toEqual([strip[0]!]);
    expect(right.nextActive).toBeNull();
  });

  it("returns the same tabs when closing others on a single tab", () => {
    const single = [strip[0]!];
    const result = closeOtherTabs(single, keyAt(0), keyAt(0));
    expect(result.tabs).toBe(single);
    expect(result.nextActive).toBeNull();
  });
});

describe("workspace tab storage", () => {
  it("remembers which open tab was active across launches", () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
    };
    const bot: WorkspaceTab = { kind: "agent", agentId: "captain" };
    const tabs: WorkspaceTab[] = [bot, { kind: "thread", threadId: "worker" }];
    const session = { tabs, lastActiveKey: tabKey(bot) };

    writeStoredTabs(session, storage);

    expect(readStoredTabs(storage)).toEqual(session);
  });

  it("keeps tabs saved by earlier versions", () => {
    const tabs: WorkspaceTab[] = [{ kind: "thread", threadId: "worker" }];
    const storage = { getItem: () => JSON.stringify(tabs), setItem: () => {} };

    expect(readStoredTabs(storage)).toEqual({ tabs, lastActiveKey: null });
  });
});

describe("showsWorkspaceTabBar", () => {
  it("keeps open tabs visible on the new-thread screen", () => {
    expect(showsWorkspaceTabBar("/", 3)).toBe(true);
  });

  it("hides the strip on the new-thread screen only when no tabs are open", () => {
    expect(showsWorkspaceTabBar("/", 0)).toBe(false);
  });

  it("shows the strip on thread and bot routes", () => {
    expect(showsWorkspaceTabBar("/threads/thread-1", 1)).toBe(true);
    expect(showsWorkspaceTabBar("/bots/bot-1", 1)).toBe(true);
  });

  it("stays hidden on routes that are not tabs", () => {
    expect(showsWorkspaceTabBar("/issues", 4)).toBe(false);
    expect(showsWorkspaceTabBar("/settings/general", 4)).toBe(false);
    expect(showsWorkspaceTabBar("/threads/thread-1/files", 4)).toBe(false);
  });
});

describe("pruneSettledTabs", () => {
  const tabs = [
    { kind: "thread", threadId: "sivi-15" },
    { kind: "agent", agentId: "ag-1" },
  ] as const;
  const idle = { loading: false, error: null } as const;

  it("keeps every open tab when the thread and bot lists are empty", () => {
    const result = pruneSettledTabs(tabs, {
      ...idle,
      agentIds: new Set(),
      threadIds: new Set(),
    });
    expect(result).toEqual(tabs);
  });

  it("keeps every open tab while the lists are still loading or failed", () => {
    const ids = { agentIds: new Set(["ag-2"]), threadIds: new Set(["th-2"]) };
    expect(pruneSettledTabs(tabs, { ...ids, loading: true, error: null })).toEqual(tabs);
    expect(pruneSettledTabs(tabs, { ...ids, loading: false, error: "offline" })).toEqual(tabs);
  });

  it("prunes tabs missing from a settled, non-empty list", () => {
    const result = pruneSettledTabs(tabs, {
      ...idle,
      agentIds: new Set(["ag-1"]),
      threadIds: new Set(["th-2"]),
    });
    expect(result).toEqual([{ kind: "agent", agentId: "ag-1" }]);
  });
});

describe("canCloseToRight", () => {
  it("is false for the last rendered tab even when stored entries sit after it", () => {
    expect(canCloseToRight(["thread:a", "thread:b"], "thread:b")).toBe(false);
  });

  it("is true when a rendered tab sits to the right", () => {
    expect(canCloseToRight(["thread:a", "thread:b"], "thread:a")).toBe(true);
  });

  it("is false for a tab that is not rendered", () => {
    expect(canCloseToRight(["thread:a"], "thread:gone")).toBe(false);
  });
});

describe("convertPromotedThreadTabs", () => {
  const agent = { id: "ag-1", name: "Parser Lead", primaryThreadId: "th-1" };
  const stored = (tabs: ReadonlyArray<WorkspaceTab>, lastActiveKey: string | null = null) =>
    updateStoredTabs({ tabs: [], lastActiveKey: null }, tabs, lastActiveKey);

  it("turns an inactive thread tab into its Bot's tab in the same position", () => {
    const before = stored([
      { kind: "thread", threadId: "th-0" },
      { kind: "thread", threadId: "th-1", label: "Old title" },
      { kind: "agent", agentId: "ag-9" },
    ]);

    const after = convertPromotedThreadTabs(before, [agent]);

    expect(after.tabs).toEqual([
      { kind: "thread", threadId: "th-0" },
      { kind: "agent", agentId: "ag-1", label: "Parser Lead" },
      { kind: "agent", agentId: "ag-9" },
    ]);
  });

  it("follows the active tab to its new key", () => {
    const before = stored([{ kind: "thread", threadId: "th-1" }], "thread:th-1");

    expect(convertPromotedThreadTabs(before, [agent]).lastActiveKey).toBe("agent:ag-1");
  });

  it("drops the thread tab when the Bot's tab is already open", () => {
    const before = stored([
      { kind: "agent", agentId: "ag-1" },
      { kind: "thread", threadId: "th-1" },
    ]);

    expect(convertPromotedThreadTabs(before, [agent]).tabs).toEqual([
      { kind: "agent", agentId: "ag-1" },
    ]);
  });

  it("returns the same state when no open thread tab belongs to a Bot", () => {
    const before = stored([{ kind: "thread", threadId: "th-0" }], "thread:th-0");

    expect(convertPromotedThreadTabs(before, [agent])).toBe(before);
  });

  it("keeps the converted tab through the settled-list prune", () => {
    const converted = convertPromotedThreadTabs(stored([{ kind: "thread", threadId: "th-1" }]), [
      agent,
    ]);

    const pruned = pruneSettledTabs(converted.tabs, {
      loading: false,
      error: null,
      agentIds: new Set(["ag-1"]),
      threadIds: threadTabIds([{ id: "th-1" }], [agent]),
    });

    expect(pruned).toEqual([{ kind: "agent", agentId: "ag-1", label: "Parser Lead" }]);
  });
});
