import { PreviewTabId, ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";

export const PreviewColorScheme = Schema.Literals(["system", "light", "dark"]);
export type PreviewColorScheme = typeof PreviewColorScheme.Type;

export const PreviewViewportPreset = Schema.Literals([
  "desktop",
  "laptop",
  "ipad-air",
  "ipad-pro",
  "iphone-14-pro",
  "iphone-se",
  "pixel-7",
]);
export type PreviewViewportPreset = typeof PreviewViewportPreset.Type;

export const PREVIEW_PRESET_DIMENSIONS: Record<
  PreviewViewportPreset,
  {
    readonly width: number;
    readonly height: number;
    readonly mobile: boolean;
    readonly label: string;
  }
> = {
  desktop: { width: 1440, height: 900, mobile: false, label: "Desktop (1440×900)" },
  laptop: { width: 1280, height: 800, mobile: false, label: "Laptop (1280×800)" },
  "ipad-air": { width: 820, height: 1180, mobile: true, label: "iPad Air (820×1180)" },
  "ipad-pro": { width: 1024, height: 1366, mobile: true, label: "iPad Pro (1024×1366)" },
  "iphone-14-pro": { width: 393, height: 852, mobile: true, label: "iPhone 14 Pro (393×852)" },
  "iphone-se": { width: 375, height: 667, mobile: true, label: "iPhone SE (375×667)" },
  "pixel-7": { width: 412, height: 915, mobile: true, label: "Pixel 7 (412×915)" },
};

export const PreviewConsoleEntry = Schema.Struct({
  level: Schema.Literals(["log", "info", "warn", "error"]),
  text: Schema.String,
  timestamp: Schema.String,
});
export type PreviewConsoleEntry = typeof PreviewConsoleEntry.Type;

export const PreviewNetworkError = Schema.Struct({
  url: Schema.String,
  method: Schema.String,
  status: Schema.Number,
  statusText: Schema.String,
  timestamp: Schema.String,
});
export type PreviewNetworkError = typeof PreviewNetworkError.Type;

export const PreviewAccessibilityNode = Schema.Struct({
  ref: Schema.String,
  role: Schema.String,
  name: Schema.String,
  value: Schema.optionalKey(Schema.String),
  tag: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export type PreviewAccessibilityNode = typeof PreviewAccessibilityNode.Type;

export const PreviewTab = Schema.Struct({
  id: PreviewTabId,
  threadId: Schema.optionalKey(ThreadId),
  url: Schema.String,
  title: Schema.String,
  loading: Schema.Boolean,
  width: Schema.Number,
  height: Schema.Number,
  mobile: Schema.Boolean,
  preset: Schema.optionalKey(PreviewViewportPreset),
  colorScheme: PreviewColorScheme,
  consoleErrorCount: Schema.Number,
  networkErrorCount: Schema.Number,
  revision: Schema.Number,
  updatedAt: Schema.String,
});
export type PreviewTab = typeof PreviewTab.Type;

export const PreviewSnapshot = Schema.Struct({
  tab: PreviewTab,
  text: Schema.String,
  elements: Schema.Array(PreviewAccessibilityNode),
  consoleErrors: Schema.Array(PreviewConsoleEntry),
  networkErrors: Schema.Array(PreviewNetworkError),
  screenshotBase64: Schema.optionalKey(Schema.String),
  screenshotPath: Schema.optionalKey(Schema.String),
});
export type PreviewSnapshot = typeof PreviewSnapshot.Type;

export const PreviewOpenInput = Schema.Struct({
  threadId: Schema.optionalKey(ThreadId),
  url: Schema.optionalKey(Schema.String),
  port: Schema.optionalKey(Schema.Number),
  path: Schema.optionalKey(Schema.String),
  preset: Schema.optionalKey(PreviewViewportPreset),
  width: Schema.optionalKey(Schema.Number),
  height: Schema.optionalKey(Schema.Number),
  reuseExisting: Schema.optionalKey(Schema.Boolean),
});
export type PreviewOpenInput = typeof PreviewOpenInput.Type;

export const PreviewNavigateInput = Schema.Struct({
  url: Schema.optionalKey(Schema.String),
  port: Schema.optionalKey(Schema.Number),
  path: Schema.optionalKey(Schema.String),
});
export type PreviewNavigateInput = typeof PreviewNavigateInput.Type;

export const PreviewResizeInput = Schema.Struct({
  preset: Schema.optionalKey(PreviewViewportPreset),
  orientation: Schema.optionalKey(Schema.Literals(["portrait", "landscape"])),
  width: Schema.optionalKey(Schema.Number),
  height: Schema.optionalKey(Schema.Number),
  mobile: Schema.optionalKey(Schema.Boolean),
});
export type PreviewResizeInput = typeof PreviewResizeInput.Type;

export const PreviewAppearanceInput = Schema.Struct({
  colorScheme: PreviewColorScheme,
});
export type PreviewAppearanceInput = typeof PreviewAppearanceInput.Type;

export const PreviewActionInput = Schema.Struct({
  kind: Schema.Literals(["click", "fill", "type", "press", "scroll", "hover"]),
  locator: Schema.optionalKey(Schema.String),
  selector: Schema.optionalKey(Schema.String),
  x: Schema.optionalKey(Schema.Number),
  y: Schema.optionalKey(Schema.Number),
  value: Schema.optionalKey(Schema.String),
  key: Schema.optionalKey(Schema.String),
  deltaY: Schema.optionalKey(Schema.Number),
  deltaX: Schema.optionalKey(Schema.Number),
  to: Schema.optionalKey(Schema.Literals(["top", "bottom"])),
});
export type PreviewActionInput = typeof PreviewActionInput.Type;

export const PreviewHistoryAction = Schema.Literals(["back", "forward", "reload"]);
export type PreviewHistoryAction = typeof PreviewHistoryAction.Type;

export const PreviewHistoryInput = Schema.Struct({
  action: PreviewHistoryAction,
});
export type PreviewHistoryInput = typeof PreviewHistoryInput.Type;

export const PreviewEvaluateInput = Schema.Struct({
  expression: Schema.String.check(Schema.isMinLength(1)),
});
export type PreviewEvaluateInput = typeof PreviewEvaluateInput.Type;

export const PreviewWaitForInput = Schema.Struct({
  selector: Schema.optionalKey(Schema.String),
  text: Schema.optionalKey(Schema.String),
  urlIncludes: Schema.optionalKey(Schema.String),
  timeoutMs: Schema.optionalKey(Schema.Number),
});
export type PreviewWaitForInput = typeof PreviewWaitForInput.Type;
