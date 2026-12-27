import {
  PreviewColorScheme,
  PreviewHistoryAction,
  PreviewViewportPreset,
} from "@scuttle/contracts";
import { PreviewTabId, ThreadId } from "@scuttle/shared/ids";
import { omitUndefined } from "@scuttle/shared/object";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as PreviewService from "../services/PreviewService.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";

type PreviewServiceShape = PreviewService.PreviewService["Service"];

const NonEmpty = Schema.String.check(Schema.isMinLength(1));
const PosNumber = Schema.Number.check(Schema.isGreaterThanOrEqualTo(1));

const PRESETS = [
  "desktop",
  "laptop",
  "ipad-air",
  "ipad-pro",
  "iphone-14-pro",
  "iphone-se",
  "pixel-7",
] as const;

const s = { type: "string" };
const num = { type: "number" };
const bool = { type: "boolean" };
const tabIdProp = { type: "string", minLength: 1, description: "Preview tab ID." };
const obj = (properties: Record<string, unknown>, required: ReadonlyArray<string>) => ({
  type: "object",
  properties,
  required,
});

export const PREVIEW_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "scuttle_preview_open",
    title: "Open Browser Preview Tab",
    description:
      "Open a tab in the built-in browser. Accepts a local dev server (port 5173, or url 'localhost:3000/settings') or a public page ('https://github.com/org/repo', 'docs.example.com'). Returns the tabId the other preview tools take. The tab closes when your turn ends, unless the user is looking at it.",
    inputSchema: obj(
      {
        url: {
          ...s,
          description:
            "http(s) URL or bare host. Bare localhost hosts use http, other bare hosts use https.",
        },
        port: {
          type: "integer",
          minimum: 1,
          maximum: 65535,
          description: "Local dev-server port.",
        },
        path: { ...s, description: "Optional path appended to port or host (e.g. /settings)." },
        preset: { type: "string", enum: [...PRESETS] },
        width: { type: "number", minimum: 100 },
        height: { type: "number", minimum: 100 },
        reuseExisting: bool,
        keepOpen: {
          ...bool,
          description: "Keep the tab after this turn. It still closes after 15 idle minutes.",
        },
      },
      [],
    ),
  },
  {
    name: "scuttle_preview_status",
    title: "Get Browser Preview Status",
    description:
      "List open browser preview tabs for this thread (or all threads), or inspect one tabId.",
    inputSchema: obj(
      {
        tabId: tabIdProp,
        allThreads: bool,
      },
      [],
    ),
  },
  {
    name: "scuttle_preview_navigate",
    title: "Navigate Browser Preview Tab",
    description:
      "Navigate an open preview tab to a local port or any http(s) URL. Fails with the network error when the page can't load.",
    inputSchema: obj(
      {
        tabId: tabIdProp,
        url: s,
        port: { type: "integer", minimum: 1, maximum: 65535 },
        path: s,
      },
      ["tabId"],
    ),
  },
  {
    name: "scuttle_preview_resize",
    title: "Resize Browser Preview Viewport",
    description: "Resize a preview tab using a device preset, orientation, or custom width/height.",
    inputSchema: obj(
      {
        tabId: tabIdProp,
        preset: { type: "string", enum: [...PRESETS] },
        orientation: { type: "string", enum: ["portrait", "landscape"] },
        width: { type: "number", minimum: 100 },
        height: { type: "number", minimum: 100 },
        mobile: bool,
      },
      ["tabId"],
    ),
  },
  {
    name: "scuttle_preview_set_appearance",
    title: "Set Preview Color Scheme",
    description: "Override prefers-color-scheme ('system', 'light', or 'dark') for a preview tab.",
    inputSchema: obj(
      {
        tabId: tabIdProp,
        colorScheme: { type: "string", enum: ["system", "light", "dark"] },
      },
      ["tabId", "colorScheme"],
    ),
  },
  {
    name: "scuttle_preview_snapshot",
    title: "Snapshot Browser Preview Tab",
    description:
      "Capture DOM interactive elements (with aria-ref=e1 locators), page text (max 20KB), console errors, network >=400 errors, and optional PNG screenshot.",
    inputSchema: obj(
      {
        tabId: tabIdProp,
        includeImage: bool,
        savePath: { ...s, description: "Optional local path to save the PNG screenshot." },
      },
      ["tabId"],
    ),
  },
  {
    name: "scuttle_preview_click",
    title: "Click Preview Element",
    description: "Click an element by aria-ref locator, CSS selector, or x/y viewport coordinates.",
    inputSchema: obj(
      {
        tabId: tabIdProp,
        locator: { ...s, description: "e.g. 'aria-ref=e1'" },
        selector: { ...s, description: "CSS selector." },
        x: num,
        y: num,
      },
      ["tabId"],
    ),
  },
  {
    name: "scuttle_preview_fill",
    title: "Fill Preview Input",
    description: "Set the value of a form input, textarea, select, or contenteditable element.",
    inputSchema: obj(
      {
        tabId: tabIdProp,
        value: s,
        locator: { ...s, description: "e.g. 'aria-ref=e2'" },
        selector: s,
        x: num,
        y: num,
      },
      ["tabId", "value"],
    ),
  },
  {
    name: "scuttle_preview_scroll",
    title: "Scroll Preview",
    description:
      "Scroll the page or a scrollable element by deltaY/deltaX pixels, jump to: 'top' or 'bottom', or scroll a locator/selector into view when no delta or 'to' is given. Defaults to 400px down.",
    inputSchema: obj(
      {
        tabId: tabIdProp,
        deltaY: { ...num, description: "Vertical pixels. Negative scrolls up." },
        deltaX: { ...num, description: "Horizontal pixels. Negative scrolls left." },
        to: { type: "string", enum: ["top", "bottom"] },
        locator: { ...s, description: "e.g. 'aria-ref=e7'. Scrolls this element instead." },
        selector: { ...s, description: "CSS selector. Scrolls this element instead." },
      },
      ["tabId"],
    ),
  },
  {
    name: "scuttle_preview_press_key",
    title: "Press Key in Preview",
    description:
      "Press one key (Enter, Escape, Tab, Backspace, Delete, Space, ArrowUp, ArrowDown, ArrowLeft, ArrowRight, PageUp, PageDown, Home, End, or a single character) or type text into the focused element. Pass locator/selector to focus a target first. Give exactly one of key or text.",
    inputSchema: obj(
      {
        tabId: tabIdProp,
        key: { ...s, minLength: 1, description: "Key name, e.g. 'Enter'." },
        text: { ...s, minLength: 1, description: "Text to type as if from the keyboard." },
        locator: { ...s, description: "e.g. 'aria-ref=e2'. Clicked to focus before the key." },
        selector: { ...s, description: "CSS selector clicked to focus before the key." },
      },
      ["tabId"],
    ),
  },
  {
    name: "scuttle_preview_history",
    title: "Preview History",
    description: "Go back, go forward, or reload an open preview tab.",
    inputSchema: obj(
      {
        tabId: tabIdProp,
        action: { type: "string", enum: ["back", "forward", "reload"] },
      },
      ["tabId", "action"],
    ),
  },
  {
    name: "scuttle_preview_evaluate",
    title: "Evaluate JavaScript in Preview",
    description: "Evaluate a JavaScript expression in the preview tab and return its JSON value.",
    inputSchema: obj(
      {
        tabId: tabIdProp,
        expression: { ...s, minLength: 1 },
      },
      ["tabId", "expression"],
    ),
  },
  {
    name: "scuttle_preview_wait_for",
    title: "Wait for Preview Condition",
    description: "Wait until a selector, page text, or URL substring appears in the preview tab.",
    inputSchema: obj(
      {
        tabId: tabIdProp,
        selector: s,
        text: s,
        urlIncludes: s,
        timeoutMs: { type: "number", minimum: 100, maximum: 60000 },
      },
      ["tabId"],
    ),
  },
  {
    name: "scuttle_preview_close",
    title: "Close Browser Preview Tab",
    description: "Close an open browser preview tab.",
    inputSchema: obj({ tabId: tabIdProp }, ["tabId"]),
  },
];

const OpenArgsSchema = Schema.Struct({
  url: Schema.optionalKey(Schema.String),
  port: Schema.optionalKey(Schema.Number),
  path: Schema.optionalKey(Schema.String),
  preset: Schema.optionalKey(PreviewViewportPreset),
  width: Schema.optionalKey(PosNumber),
  height: Schema.optionalKey(PosNumber),
  reuseExisting: Schema.optionalKey(Schema.Boolean),
  keepOpen: Schema.optionalKey(Schema.Boolean),
});

const StatusArgsSchema = Schema.Struct({
  tabId: Schema.optionalKey(NonEmpty),
  allThreads: Schema.optionalKey(Schema.Boolean),
});

const NavigateArgsSchema = Schema.Struct({
  tabId: NonEmpty,
  url: Schema.optionalKey(Schema.String),
  port: Schema.optionalKey(Schema.Number),
  path: Schema.optionalKey(Schema.String),
});

const ResizeArgsSchema = Schema.Struct({
  tabId: NonEmpty,
  preset: Schema.optionalKey(PreviewViewportPreset),
  orientation: Schema.optionalKey(Schema.Literals(["portrait", "landscape"])),
  width: Schema.optionalKey(PosNumber),
  height: Schema.optionalKey(PosNumber),
  mobile: Schema.optionalKey(Schema.Boolean),
});

const AppearanceArgsSchema = Schema.Struct({
  tabId: NonEmpty,
  colorScheme: PreviewColorScheme,
});

const SnapshotArgsSchema = Schema.Struct({
  tabId: NonEmpty,
  includeImage: Schema.optionalKey(Schema.Boolean),
  savePath: Schema.optionalKey(Schema.String),
});

const ClickArgsSchema = Schema.Struct({
  tabId: NonEmpty,
  locator: Schema.optionalKey(Schema.String),
  selector: Schema.optionalKey(Schema.String),
  x: Schema.optionalKey(Schema.Number),
  y: Schema.optionalKey(Schema.Number),
});

const FillArgsSchema = Schema.Struct({
  tabId: NonEmpty,
  value: Schema.String,
  locator: Schema.optionalKey(Schema.String),
  selector: Schema.optionalKey(Schema.String),
  x: Schema.optionalKey(Schema.Number),
  y: Schema.optionalKey(Schema.Number),
});

const ScrollArgsSchema = Schema.Struct({
  tabId: NonEmpty,
  deltaY: Schema.optionalKey(Schema.Finite),
  deltaX: Schema.optionalKey(Schema.Finite),
  to: Schema.optionalKey(Schema.Literals(["top", "bottom"])),
  locator: Schema.optionalKey(Schema.String),
  selector: Schema.optionalKey(Schema.String),
});

const PressKeyArgsSchema = Schema.Struct({
  tabId: NonEmpty,
  key: Schema.optionalKey(NonEmpty),
  text: Schema.optionalKey(NonEmpty),
  locator: Schema.optionalKey(Schema.String),
  selector: Schema.optionalKey(Schema.String),
}).check(
  Schema.makeFilter(
    (args) =>
      (args.key === undefined) !== (args.text === undefined) ||
      "Give exactly one of 'key' (e.g. 'Enter') or 'text' (e.g. 'hello').",
  ),
);

const HistoryArgsSchema = Schema.Struct({
  tabId: NonEmpty,
  action: PreviewHistoryAction,
});

const EvaluateArgsSchema = Schema.Struct({
  tabId: NonEmpty,
  expression: NonEmpty,
});

const WaitForArgsSchema = Schema.Struct({
  tabId: NonEmpty,
  selector: Schema.optionalKey(Schema.String),
  text: Schema.optionalKey(Schema.String),
  urlIncludes: Schema.optionalKey(Schema.String),
  timeoutMs: Schema.optionalKey(Schema.Number),
});

const TabIdArgsSchema = Schema.Struct({
  tabId: NonEmpty,
});

export const PREVIEW_MCP_TOOL_NAMES = PREVIEW_MCP_TOOLS.map((tool) => tool.name);

export const dispatchPreviewMcpTool = async (
  name: string,
  args: Record<string, unknown>,
  session: McpSessionContext,
  service: PreviewServiceShape,
): Promise<unknown> => {
  switch (name) {
    case "scuttle_preview_open": {
      const { keepOpen, ...input } = Schema.decodeUnknownSync(OpenArgsSchema)(args);
      return await Effect.runPromise(
        service.openTab(
          { ...input, threadId: ThreadId.make(session.threadId) },
          keepOpen ? "kept" : "turn",
        ),
      );
    }
    case "scuttle_preview_status": {
      const parsed = Schema.decodeUnknownSync(StatusArgsSchema)(args);
      if (parsed.tabId !== undefined) {
        return await Effect.runPromise(service.getTab(PreviewTabId.make(parsed.tabId)));
      }
      const tabs = await Effect.runPromise(
        service.listTabs(parsed.allThreads ? undefined : ThreadId.make(session.threadId)),
      );
      return { threadId: session.threadId, tabs };
    }
    case "scuttle_preview_navigate": {
      const { tabId, ...rest } = Schema.decodeUnknownSync(NavigateArgsSchema)(args);
      return await Effect.runPromise(service.navigate(PreviewTabId.make(tabId), rest));
    }
    case "scuttle_preview_resize": {
      const { tabId, ...rest } = Schema.decodeUnknownSync(ResizeArgsSchema)(args);
      return await Effect.runPromise(service.resize(PreviewTabId.make(tabId), rest));
    }
    case "scuttle_preview_set_appearance": {
      const parsed = Schema.decodeUnknownSync(AppearanceArgsSchema)(args);
      return await Effect.runPromise(
        service.setAppearance(PreviewTabId.make(parsed.tabId), { colorScheme: parsed.colorScheme }),
      );
    }
    case "scuttle_preview_snapshot": {
      const { tabId, ...options } = Schema.decodeUnknownSync(SnapshotArgsSchema)(args);
      return await Effect.runPromise(service.snapshot(PreviewTabId.make(tabId), options));
    }
    case "scuttle_preview_click": {
      const { tabId, ...rest } = Schema.decodeUnknownSync(ClickArgsSchema)(args);
      return await Effect.runPromise(
        service.performAction(PreviewTabId.make(tabId), { kind: "click", ...rest }),
      );
    }
    case "scuttle_preview_fill": {
      const { tabId, ...rest } = Schema.decodeUnknownSync(FillArgsSchema)(args);
      return await Effect.runPromise(
        service.performAction(PreviewTabId.make(tabId), { kind: "fill", ...rest }),
      );
    }
    case "scuttle_preview_scroll": {
      const { tabId, ...rest } = Schema.decodeUnknownSync(ScrollArgsSchema)(args);
      return await Effect.runPromise(
        service.performAction(PreviewTabId.make(tabId), { kind: "scroll", ...rest }),
      );
    }
    case "scuttle_preview_press_key": {
      const { tabId, key, text, ...target } = Schema.decodeUnknownSync(PressKeyArgsSchema)(args);
      const action =
        text === undefined
          ? { kind: "press" as const, ...omitUndefined({ key }) }
          : { kind: "type" as const, value: text };
      return await Effect.runPromise(
        service.performAction(PreviewTabId.make(tabId), { ...action, ...target }),
      );
    }
    case "scuttle_preview_history": {
      const { tabId, action } = Schema.decodeUnknownSync(HistoryArgsSchema)(args);
      return await Effect.runPromise(service.history(PreviewTabId.make(tabId), { action }));
    }
    case "scuttle_preview_evaluate": {
      const parsed = Schema.decodeUnknownSync(EvaluateArgsSchema)(args);
      return await Effect.runPromise(
        service.evaluate(PreviewTabId.make(parsed.tabId), { expression: parsed.expression }),
      );
    }
    case "scuttle_preview_wait_for": {
      const { tabId, ...rest } = Schema.decodeUnknownSync(WaitForArgsSchema)(args);
      return await Effect.runPromise(service.waitFor(PreviewTabId.make(tabId), rest));
    }
    case "scuttle_preview_close": {
      const parsed = Schema.decodeUnknownSync(TabIdArgsSchema)(args);
      await Effect.runPromise(service.closeTab(PreviewTabId.make(parsed.tabId)));
      return { closed: true, tabId: parsed.tabId };
    }
    default:
      throw new Error(`Unknown preview MCP tool: ${name}`);
  }
};
