import { describe, expect, test } from "bun:test";
import { act } from "react";
import {
  actionTarget,
  all,
  click,
  emitGoalsChanged,
  GOAL,
  installCaptainsIntegration,
  nameOf,
  named,
  posts,
  ROOK,
  settle,
  showConversation,
  showSidebar,
  text,
  world,
} from "./support/captainsIntegrationHarness.tsx";

installCaptainsIntegration();

describe("live sidebar", () => {
  test("lists live Captains, Crew and threads, and links every page", async () => {
    await showSidebar();
    expect(text()).toContain("Rook");
    expect(text()).toContain("Fix login");
    const hrefs = all('nav[aria-label="Pages"] a').map((link) => link.getAttribute("href"));
    for (const href of ["/issues", "/automations", "/skills", "/drive"]) {
      expect(hrefs).toContain(href);
    }
    expect(hrefs).not.toContain("/pulls");
    expect(all('a[href="/threads/plain"]')).toHaveLength(1);
  });

  test("renames a thread from its row menu", async () => {
    const renames: ReadonlyArray<unknown>[] = [];
    Reflect.set(actionTarget, "renameThread", (...args: ReadonlyArray<unknown>) => {
      renames.push(args);
      return Promise.resolve();
    });
    await showSidebar();
    await act(async () =>
      named('[data-thread-row="plain"]', "Fix login").dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
      ),
    );
    await settle();
    expect(all('[role="menuitem"]').some((item) => nameOf(item).includes("Workers"))).toBe(false);
    await click(named('[role="menuitem"]', "Rename thread"));
    await settle();

    const field = all('[role="dialog"] input')[0];
    if (!(field instanceof HTMLInputElement)) throw new Error("No title field");
    expect(field.value).toBe("Fix login");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
        field,
        "Fix sign-in",
      );
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () =>
      field.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    await settle();
    expect(renames).toEqual([["plain", "Fix sign-in"]]);
    Reflect.deleteProperty(actionTarget, "renameThread");
  });
});

describe("live right pane", () => {
  test("loads nothing until it opens, then lists live work", async () => {
    const view = await showConversation();
    expect(all('[role="tablist"]')).toHaveLength(0);
    expect(world.calls.some(({ path }) => path.endsWith("/subagents"))).toBe(false);

    await act(async () => view.bench().setPaneOpen(true));
    await settle();
    expect(text()).toContain("bundle_kb");
    expect(text()).toContain("Read the importer");
    expect(text()).toContain("Launch plan");
    expect(text()).toContain("Keep awake");
  });

  test("refetches what a server event changed", async () => {
    const view = await showConversation();
    await view.open({ kind: "goals", goalId: GOAL.id });
    world.routes["GET /api/threads/rook/goals"] = () => [{ ...GOAL, key: "entry_kb" }];
    await emitGoalsChanged(ROOK.id);
    await settle();
    expect(text()).toContain("entry_kb");
  });

  test("turns Keep awake on", async () => {
    world.routes["PUT /api/threads/rook/keep-awake"] = () => undefined;
    const view = await showConversation();
    await view.open({ kind: "services", serviceId: null });
    await click(named('[role="switch"]', "Keep awake"));
    expect(posts()).toEqual([
      { method: "PUT", path: "/api/threads/rook/keep-awake", body: { enabled: true } },
    ]);
  });

  test("ticks a goal's criterion", async () => {
    world.routes["POST /api/goals/goal-1/criteria/c2/toggle"] = () => GOAL;
    const view = await showConversation();
    await view.open({ kind: "goals", goalId: GOAL.id });
    await click(named('[role="checkbox"]', "Drop moment"));
    expect(posts().map(({ path }) => path)).toEqual(["/api/goals/goal-1/criteria/c2/toggle"]);
  });

  test("shows a subagent's own thread below the tree", async () => {
    const view = await showConversation();
    await view.open({ kind: "subagents", runId: null });
    await click(named('[role="treeitem"], button', "Read the importer"));
    expect(text()).toContain("It saves a round trip.");
  });

  test("renders Markdown pages, and HTML pages without scripts", async () => {
    const view = await showConversation();
    await view.open({ kind: "pages", pageId: null, title: null });
    await click(named("button", "Launch plan"));
    expect(text()).toContain("Ship on Tuesday");

    await click(named("button", "All pages"));
    await click(named("button", "Week"));
    const frame = all("iframe")[0];
    expect(frame?.getAttribute("sandbox")).toBe("");
    expect(frame?.getAttribute("srcdoc")).toContain("<p>Week</p>");
  });

  test("fills every other tab", async () => {
    const view = await showConversation();
    const tabs = [
      { kind: "needs-you", requestId: null },
      { kind: "preview", url: null },
      { kind: "design" },
      { kind: "files", path: null },
      { kind: "diff", branch: null },
      { kind: "pr", number: null },
      { kind: "limits" },
    ] as const;
    for (const tab of tabs) {
      await view.open(tab);
      expect({ kind: tab.kind, empty: text().includes("Nothing here yet") }).toEqual({
        kind: tab.kind,
        empty: false,
      });
    }
  });
});
