import {
  PREVIEW_PRESET_DIMENSIONS,
  type PreviewActionInput,
  type PreviewColorScheme,
  type PreviewTab,
  type PreviewViewportPreset,
} from "@scuttle/contracts";

export interface ElementRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export type PreviewTarget = { readonly port: number } | { readonly url: string };

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

export const projectClickToViewport = (
  clickX: number,
  clickY: number,
  imgRect: ElementRect,
  viewportWidth: number,
  viewportHeight: number,
): { readonly x: number; readonly y: number } => {
  const maxX = Math.max(0, Math.floor(viewportWidth) - 1);
  const maxY = Math.max(0, Math.floor(viewportHeight) - 1);
  const ratioX = imgRect.width > 0 ? (clickX - imgRect.left) / imgRect.width : 0;
  const ratioY = imgRect.height > 0 ? (clickY - imgRect.top) / imgRect.height : 0;
  return {
    x: clamp(Math.floor(ratioX * viewportWidth), 0, maxX),
    y: clamp(Math.floor(ratioY * viewportHeight), 0, maxY),
  };
};

const PORT_PATTERN = /^:?(\d{1,5})$/;
const SCHEME_PATTERN = /^[a-z][a-z\d+\-.]*:\/\//i;
const LOOPBACK_PATTERN = /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:|\/|$)/i;

export const parsePreviewTarget = (raw: string): PreviewTarget | null => {
  const value = raw.trim();
  if (value.length === 0 || /\s/.test(value)) return null;
  const portMatch = PORT_PATTERN.exec(value);
  if (portMatch !== null) {
    const port = Number(portMatch[1]);
    return port >= 1 && port <= 65535 ? { port } : null;
  }
  if (value === "about:blank") return { url: value };
  const withScheme = SCHEME_PATTERN.test(value)
    ? value
    : `${LOOPBACK_PATTERN.test(value) ? "http" : "https"}://${value}`;
  if (!URL.canParse(withScheme)) return null;
  const parsed = new URL(withScheme);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (parsed.hostname.length === 0) return null;
  return { url: parsed.toString() };
};

export const displayPreviewAddress = (url: string): string => {
  if (!URL.canParse(url)) return url;
  const parsed = new URL(url);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
    return url === "about:blank" ? "" : url;
  const path = parsed.pathname === "/" ? "" : parsed.pathname;
  const host = parsed.protocol === "http:" ? parsed.host : `https://${parsed.host}`;
  return `${host}${path}${parsed.search}${parsed.hash}`;
};

export interface PresetOption {
  readonly value: PreviewViewportPreset | "custom";
  readonly label: string;
}

const PRESET_LABELS: ReadonlyArray<readonly [PreviewViewportPreset, string]> = [
  ["desktop", "Desktop"],
  ["laptop", "Laptop"],
  ["ipad-air", "iPad Air"],
  ["iphone-14-pro", "iPhone 14 Pro"],
  ["pixel-7", "Pixel 7"],
];

export const PREVIEW_PRESET_OPTIONS: ReadonlyArray<PresetOption> = PRESET_LABELS.map(
  ([value, label]) => ({ value, label }),
);

export const isMobilePreset = (preset: PresetOption["value"]): boolean =>
  preset !== "custom" && PREVIEW_PRESET_DIMENSIONS[preset].mobile;

const matchListedPreset = (
  tab: Pick<PreviewTab, "width" | "height" | "mobile" | "preset">,
): PreviewViewportPreset | undefined => {
  if (tab.preset !== undefined && PRESET_LABELS.some(([value]) => value === tab.preset)) {
    return tab.preset;
  }
  return PRESET_LABELS.find(([value]) => {
    const dims = PREVIEW_PRESET_DIMENSIONS[value];
    return dims.width === tab.width && dims.height === tab.height && dims.mobile === tab.mobile;
  })?.[0];
};

export const presetPickerState = (
  tab: Pick<PreviewTab, "width" | "height" | "mobile" | "preset">,
): { readonly value: PresetOption["value"]; readonly options: ReadonlyArray<PresetOption> } => {
  const listed = matchListedPreset(tab);
  if (listed !== undefined) return { value: listed, options: PREVIEW_PRESET_OPTIONS };
  const custom = {
    value: "custom",
    label: `${Math.round(tab.width)}×${Math.round(tab.height)}`,
  } as const;
  return { value: "custom", options: [...PREVIEW_PRESET_OPTIONS, custom] };
};

const SCHEME_ORDER: ReadonlyArray<PreviewColorScheme> = ["system", "light", "dark"];

export const nextColorScheme = (current: PreviewColorScheme): PreviewColorScheme =>
  SCHEME_ORDER[(SCHEME_ORDER.indexOf(current) + 1) % SCHEME_ORDER.length] ?? "system";

export const COLOR_SCHEME_LABELS: Record<PreviewColorScheme, string> = {
  system: "System",
  light: "Light",
  dark: "Dark",
};

export const fitViewport = (
  viewportWidth: number,
  viewportHeight: number,
  boxWidth: number,
  boxHeight: number,
): { readonly width: number; readonly height: number } => {
  if (viewportWidth <= 0 || viewportHeight <= 0 || boxWidth <= 0 || boxHeight <= 0) {
    return { width: 0, height: 0 };
  }
  const scale = Math.min(1, boxWidth / viewportWidth, boxHeight / viewportHeight);
  return {
    width: Math.floor(viewportWidth * scale),
    height: Math.floor(viewportHeight * scale),
  };
};

const PRESS_KEYS = new Set([
  "Enter",
  "Escape",
  "Backspace",
  "Delete",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  "ArrowLeft",
  "ArrowUp",
  "ArrowRight",
  "ArrowDown",
]);

export interface KeyInput {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
}

export type KeyIntent =
  | { readonly kind: "type"; readonly text: string }
  | { readonly kind: "press"; readonly key: string };

export const keyToPreviewIntent = (input: KeyInput): KeyIntent | null => {
  if (input.ctrlKey || input.metaKey || input.altKey) return null;
  if (PRESS_KEYS.has(input.key)) return { kind: "press", key: input.key };
  if ([...input.key].length === 1) return { kind: "type", text: input.key };
  return null;
};

export const intentToAction = (intent: KeyIntent): PreviewActionInput =>
  intent.kind === "type"
    ? { kind: "type", value: intent.text }
    : { kind: "press", key: intent.key };

const LINE_HEIGHT_PX = 16;

export const normalizeWheelDelta = (deltaY: number, deltaMode: number, pageHeight: number) =>
  deltaMode === 1 ? deltaY * LINE_HEIGHT_PX : deltaMode === 2 ? deltaY * pageHeight : deltaY;

export const upsertPreviewTab = (
  tabs: ReadonlyArray<PreviewTab>,
  tab: PreviewTab,
): ReadonlyArray<PreviewTab> => {
  const index = tabs.findIndex((existing) => existing.id === tab.id);
  if (index === -1) return [...tabs, tab];
  const current = tabs[index];
  if (current !== undefined && current.revision > tab.revision) return tabs;
  return tabs.map((existing, i) => (i === index ? tab : existing));
};

export const removePreviewTab = (
  tabs: ReadonlyArray<PreviewTab>,
  tabId: string,
): ReadonlyArray<PreviewTab> =>
  tabs.some((tab) => tab.id === tabId) ? tabs.filter((tab) => tab.id !== tabId) : tabs;

export const previewErrorCount = (
  tab: Pick<PreviewTab, "consoleErrorCount" | "networkErrorCount">,
) => tab.consoleErrorCount + tab.networkErrorCount;

export const formatErrorCount = (count: number): string => (count > 99 ? "99+" : String(count));
