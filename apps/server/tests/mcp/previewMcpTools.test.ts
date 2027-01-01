import { describe, expect, it } from "bun:test";
import type { PreviewActionInput, PreviewHistoryInput, PreviewTab } from "@scuttle/contracts";
import { PreviewTabId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type { McpSessionContext } from "../../src/mcp/McpSessionRegistry.ts";
import { dispatchPreviewMcpTool, PREVIEW_MCP_TOOLS } from "../../src/mcp/previewMcpTools.ts";
import type { PreviewLifetime } from "../../src/services/browser/previewTabSession.ts";
import { PreviewService, PreviewServiceError } from "../../src/services/PreviewService.ts";

const TAB: PreviewTab = {
  id: PreviewTabId.make("preview-1"),
  url: "http://127.0.0.1:5173/",
  title: "App",
  loading: false,
  width: 1440,
  height: 900,
  mobile: false,
  colorScheme: "system",
  consoleErrorCount: 0,
  networkErrorCount: 0,
  revision: 1,
  updatedAt: "2026-12-07T00:00:00.000Z",
};

const SESSION: McpSessionContext = {
  threadId: "thread-1",
  projectId: "project-1",
  createdAt: 0,
  lastSeenAt: 0,
};

const unused = () => Effect.die("not used by this test");

const makeRecorder = () => {
  const actions: Array<PreviewActionInput> = [];
  const history: Array<PreviewHistoryInput> = [];
  const lifetimes: Array<PreviewLifetime | undefined> = [];
  const service = PreviewService.of({
    errors: unused,
    reapIdle: unused,
    listTabs: () => Effect.succeed([]),
    getTab: unused,
    openTab: (_input, lifetime) => {
      lifetimes.push(lifetime);
      return Effect.succeed(TAB);
    },
    closeTab: unused,
    navigate: unused,
    history: (tabId, input) => {
      history.push(input);
      return tabId === TAB.id
        ? Effect.succeed(TAB)
        : Effect.fail(new PreviewServiceError({ reason: "not-found", detail: "missing" }));
    },
    resize: unused,
    setAppearance: unused,
    snapshot: unused,
    performAction: (_tabId, input) => {
      actions.push(input);
      return Effect.succeed(TAB);
    },
    evaluate: unused,
    waitFor: unused,
    captureScreenshot: unused,
    glance: unused,
  });
  const call = (name: string, args: Record<string, unknown>) =>
    dispatchPreviewMcpTool(name, args, SESSION, service);
  return { actions, history, lifetimes, call };
};

const toolSchema = (name: string) => PREVIEW_MCP_TOOLS.find((tool) => tool.name === name);

describe("preview MCP interaction tools", () => {
  it("advertises scroll, press_key, and history with their required arguments", () => {
    expect(toolSchema("scuttle_preview_scroll")?.inputSchema).toMatchObject({
      required: ["tabId"],
      properties: { to: { enum: ["top", "bottom"] } },
    });
    expect(toolSchema("scuttle_preview_press_key")?.inputSchema).toMatchObject({
      required: ["tabId"],
      properties: { key: { type: "string" }, text: { type: "string" } },
    });
    expect(toolSchema("scuttle_preview_history")?.inputSchema).toMatchObject({
      required: ["tabId", "action"],
      properties: { action: { enum: ["back", "forward", "reload"] } },
    });
  });

  it("maps scroll deltas, jumps, and element targets onto a scroll action", async () => {
    const { actions, call } = makeRecorder();
    await call("scuttle_preview_scroll", { tabId: TAB.id, deltaY: -200, deltaX: 50 });
    await call("scuttle_preview_scroll", { tabId: TAB.id, to: "bottom" });
    await call("scuttle_preview_scroll", { tabId: TAB.id, locator: "aria-ref=e4" });
    expect(actions).toEqual([
      { kind: "scroll", deltaY: -200, deltaX: 50 },
      { kind: "scroll", to: "bottom" },
      { kind: "scroll", locator: "aria-ref=e4" },
    ]);
  });

  it("rejects a scroll jump that is not top or bottom", async () => {
    const { actions, call } = makeRecorder();
    await expect(call("scuttle_preview_scroll", { tabId: TAB.id, to: "middle" })).rejects.toThrow();
    expect(actions).toEqual([]);
  });

  it("presses a named key or types text, focusing a target first when given", async () => {
    const { actions, call } = makeRecorder();
    await call("scuttle_preview_press_key", { tabId: TAB.id, key: "Enter" });
    await call("scuttle_preview_press_key", {
      tabId: TAB.id,
      text: "hello",
      selector: "#search",
    });
    expect(actions).toEqual([
      { kind: "press", key: "Enter" },
      { kind: "type", value: "hello", selector: "#search" },
    ]);
  });

  it.each([
    ["both key and text", { key: "Enter", text: "hi" }],
    ["neither key nor text", {}],
  ])("rejects press_key with %s", async (_name, extra) => {
    const { actions, call } = makeRecorder();
    await expect(call("scuttle_preview_press_key", { tabId: TAB.id, ...extra })).rejects.toThrow(
      "Give exactly one of 'key'",
    );
    expect(actions).toEqual([]);
  });

  it("runs history actions on the tab and rejects unknown ones", async () => {
    const { history, call } = makeRecorder();
    expect(await call("scuttle_preview_history", { tabId: TAB.id, action: "back" })).toEqual(TAB);
    await call("scuttle_preview_history", { tabId: TAB.id, action: "reload" });
    await expect(
      call("scuttle_preview_history", { tabId: TAB.id, action: "home" }),
    ).rejects.toThrow();
    await expect(
      call("scuttle_preview_history", { tabId: "preview-gone", action: "forward" }),
    ).rejects.toThrow("missing");
    expect(history).toEqual([{ action: "back" }, { action: "reload" }, { action: "forward" }]);
  });

  it("opens a tab for this turn only, unless keepOpen asks for longer", async () => {
    const { lifetimes, call } = makeRecorder();
    await call("scuttle_preview_open", { port: 5173 });
    await call("scuttle_preview_open", { port: 5173, keepOpen: true });
    expect(lifetimes).toEqual(["turn", "kept"]);
  });
});
