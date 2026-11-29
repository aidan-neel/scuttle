import { PreviewColorScheme, PreviewViewportPreset } from "@scuttle/contracts";
import { PreviewTabId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as PreviewService from "../services/PreviewService.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";

export type PreviewServiceShape = PreviewService.PreviewService["Service"];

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
      "Open a built-in headless browser preview tab for a URL or local dev-server port, optionally reusing an existing tab in this thread.",
    inputSchema: obj(
      {
        url: { ...s, description: "Target URL or bare host (e.g. localhost:3000)." },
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
    description: "Navigate an existing preview tab to a URL or local port.",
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
  ctx: McpSessionContext,
  service: PreviewServiceShape,
): Promise<unknown> => {
  switch (name) {
    case "scuttle_preview_open": {
      const parsed = Schema.decodeUnknownSync(OpenArgsSchema)(args);
      return await Effect.runPromise(
        service.openTab({
          ...parsed,
          threadId: ThreadId.make(ctx.threadId),
        }),
      );
    }
    case "scuttle_preview_status": {
      const parsed = Schema.decodeUnknownSync(StatusArgsSchema)(args);
      if (parsed.tabId !== undefined) {
        return await Effect.runPromise(service.getTab(PreviewTabId.make(parsed.tabId)));
      }
      const tabs = await Effect.runPromise(
        service.listTabs(parsed.allThreads ? undefined : ThreadId.make(ctx.threadId)),
      );
      return { threadId: ctx.threadId, tabs };
    }
    case "scuttle_preview_navigate": {
      const parsed = Schema.decodeUnknownSync(NavigateArgsSchema)(args);
      const { tabId, ...rest } = parsed;
      return await Effect.runPromise(service.navigate(PreviewTabId.make(tabId), rest));
    }
    case "scuttle_preview_resize": {
      const parsed = Schema.decodeUnknownSync(ResizeArgsSchema)(args);
      const { tabId, ...rest } = parsed;
      return await Effect.runPromise(service.resize(PreviewTabId.make(tabId), rest));
    }
    case "scuttle_preview_set_appearance": {
      const parsed = Schema.decodeUnknownSync(AppearanceArgsSchema)(args);
      return await Effect.runPromise(
        service.setAppearance(PreviewTabId.make(parsed.tabId), { colorScheme: parsed.colorScheme }),
      );
    }
    case "scuttle_preview_snapshot": {
      const parsed = Schema.decodeUnknownSync(SnapshotArgsSchema)(args);
      const { tabId, ...opts } = parsed;
      return await Effect.runPromise(service.snapshot(PreviewTabId.make(tabId), opts));
    }
    case "scuttle_preview_click": {
      const parsed = Schema.decodeUnknownSync(ClickArgsSchema)(args);
      const { tabId, ...rest } = parsed;
      return await Effect.runPromise(
        service.performAction(PreviewTabId.make(tabId), { kind: "click", ...rest }),
      );
    }
    case "scuttle_preview_fill": {
      const parsed = Schema.decodeUnknownSync(FillArgsSchema)(args);
      const { tabId, ...rest } = parsed;
      return await Effect.runPromise(
        service.performAction(PreviewTabId.make(tabId), { kind: "fill", ...rest }),
      );
    }
    case "scuttle_preview_evaluate": {
      const parsed = Schema.decodeUnknownSync(EvaluateArgsSchema)(args);
      return await Effect.runPromise(
        service.evaluate(PreviewTabId.make(parsed.tabId), { expression: parsed.expression }),
      );
    }
    case "scuttle_preview_wait_for": {
      const parsed = Schema.decodeUnknownSync(WaitForArgsSchema)(args);
      const { tabId, ...rest } = parsed;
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
