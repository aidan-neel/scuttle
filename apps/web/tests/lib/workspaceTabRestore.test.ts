import { describe, expect, it } from "bun:test";
import { createMemoryHistory } from "@tanstack/react-router";
import { createWorkspaceTabRestore, NEW_THREAD_LOCATION } from "../../src/lib/workspaceTabRestore";
import { tabKey, type WorkspaceTab } from "../../src/lib/workspaceTabs";

const bot: WorkspaceTab = { kind: "agent", agentId: "bot-1" };
const thread: WorkspaceTab = { kind: "thread", threadId: "thread-1" };
const tabs = [bot, thread];
const workspace = {
  loading: false,
  error: null,
  agents: [{ id: bot.agentId, primaryThreadId: "bot-thread" }],
  threads: [{ id: thread.threadId }],
};
const storedTabs = (active: WorkspaceTab) => ({ tabs, lastActiveKey: tabKey(active) });

describe("workspace tab startup", () => {
  it.each([
    { tab: bot, href: "/bots/bot-1" },
    { tab: thread, href: "/threads/thread-1" },
  ])("restores $href after the workspace loads", ({ tab, href }) => {
    const history = createMemoryHistory({ initialEntries: ["/"] });
    const restore = createWorkspaceTabRestore(history);
    const stored = storedTabs(tab);

    restore(stored, { ...workspace, loading: true, agents: [], threads: [] });
    expect(history.location.href).toBe("/");
    restore(stored, workspace);

    expect(history.location.href).toBe(href);
    expect(history.canGoBack()).toBe(false);

    history.push(NEW_THREAD_LOCATION.to, NEW_THREAD_LOCATION.state);
    restore(stored, workspace);
    expect(history.location.href).toBe("/");
  });

  it.each([bot, thread])("stays on home if the saved $kind was deleted", (tab) => {
    const history = createMemoryHistory({ initialEntries: ["/"] });
    const restore = createWorkspaceTabRestore(history);
    const stored = storedTabs(tab);
    const missing = tab.kind === "agent" ? { agents: [] } : { threads: [] };

    restore(stored, { ...workspace, ...missing });
    expect(history.location.href).toBe("/");

    restore(stored, workspace);
    expect(history.location.href).toBe("/");
  });

  it("stays on home when there is no saved active tab", () => {
    const history = createMemoryHistory({ initialEntries: ["/"] });

    createWorkspaceTabRestore(history)({ tabs, lastActiveKey: null }, workspace);

    expect(history.location.href).toBe("/");
  });

  it("honors New Thread before the workspace loads and after reloading that entry", () => {
    const history = createMemoryHistory({ initialEntries: ["/"] });
    const restore = createWorkspaceTabRestore(history);

    history.replace(NEW_THREAD_LOCATION.to, NEW_THREAD_LOCATION.state);
    restore(storedTabs(thread), workspace);
    expect(history.location.href).toBe("/");

    createWorkspaceTabRestore(history)(storedTabs(thread), workspace);
    expect(history.location.href).toBe("/");
  });

  it.each(["/threads/thread-1", "/issues", "/?draft=1", "/#draft"])(
    "preserves the explicit startup location %s",
    (href) => {
      const history = createMemoryHistory({ initialEntries: [href] });
      const restore = createWorkspaceTabRestore(history);

      restore(storedTabs(bot), workspace);
      expect(history.location.href).toBe(href);

      history.push("/");
      restore(storedTabs(bot), workspace);
      expect(history.location.href).toBe("/");
    },
  );
});
