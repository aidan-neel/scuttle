import { describe, expect, it } from "bun:test";
import type { PreviewTab } from "@scuttle/contracts";
import { PreviewTabId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import {
  displayPreviewAddress,
  fitViewport,
  keyToPreviewIntent,
  nextColorScheme,
  parsePreviewTarget,
  presetPickerState,
  projectClickToViewport,
  removePreviewTab,
  upsertPreviewTab,
} from "../../../src/components/preview/previewModel.ts";

const rect = { left: 100, top: 50, width: 720, height: 450 };

const makeTab = (
  id: string,
  revision: number,
  overrides: Partial<PreviewTab> = {},
): PreviewTab => ({
  id: Schema.decodeUnknownSync(PreviewTabId)(id),
  url: "http://127.0.0.1:5173/",
  title: "App",
  loading: false,
  width: 1440,
  height: 900,
  mobile: false,
  colorScheme: "system",
  consoleErrorCount: 0,
  networkErrorCount: 0,
  revision,
  updatedAt: "2026-11-27T10:00:00.000Z",
  ...overrides,
});

describe("projectClickToViewport", () => {
  it("scales a click on a half-size image to viewport pixels", () => {
    expect(projectClickToViewport(460, 275, rect, 1440, 900)).toEqual({ x: 720, y: 450 });
  });

  it("maps the image origin to the viewport origin", () => {
    expect(projectClickToViewport(100, 50, rect, 1440, 900)).toEqual({ x: 0, y: 0 });
  });

  it("clamps clicks outside the image to the last in-bounds pixel", () => {
    expect(projectClickToViewport(2000, 2000, rect, 1440, 900)).toEqual({ x: 1439, y: 899 });
    expect(projectClickToViewport(-40, -10, rect, 1440, 900)).toEqual({ x: 0, y: 0 });
  });

  it("returns integers for fractional positions", () => {
    const point = projectClickToViewport(100.3, 50.7, rect, 393, 852);
    expect(Number.isInteger(point.x)).toBe(true);
    expect(Number.isInteger(point.y)).toBe(true);
  });

  it("returns the origin when the image has no size yet", () => {
    expect(projectClickToViewport(300, 300, { ...rect, width: 0, height: 0 }, 1440, 900)).toEqual({
      x: 0,
      y: 0,
    });
  });
});

describe("parsePreviewTarget", () => {
  it("turns a bare port into a port target", () => {
    expect(parsePreviewTarget("5173")).toEqual({ port: 5173 });
    expect(parsePreviewTarget("  :3000 ")).toEqual({ port: 3000 });
  });

  it("rejects ports outside 1-65535", () => {
    expect(parsePreviewTarget("0")).toBeNull();
    expect(parsePreviewTarget("70000")).toBeNull();
  });

  it("uses http for loopback hosts without a scheme", () => {
    expect(parsePreviewTarget("localhost:5173")).toEqual({ url: "http://localhost:5173/" });
    expect(parsePreviewTarget("127.0.0.1:8080/docs")).toEqual({
      url: "http://127.0.0.1:8080/docs",
    });
  });

  it("uses https for other hosts without a scheme", () => {
    expect(parsePreviewTarget("example.com/pricing")).toEqual({
      url: "https://example.com/pricing",
    });
  });

  it("keeps explicit https URLs", () => {
    expect(parsePreviewTarget("https://scuttle.dev/a?b=1#c")).toEqual({
      url: "https://scuttle.dev/a?b=1#c",
    });
  });

  it("rejects empty, spaced, and non-web input", () => {
    expect(parsePreviewTarget("   ")).toBeNull();
    expect(parsePreviewTarget("not a url")).toBeNull();
    expect(parsePreviewTarget("javascript://alert(1)")).toBeNull();
  });
});

describe("displayPreviewAddress", () => {
  it("drops the http scheme and root slash but keeps https", () => {
    expect(displayPreviewAddress("http://localhost:5173/")).toBe("localhost:5173");
    expect(displayPreviewAddress("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(displayPreviewAddress("about:blank")).toBe("");
  });
});

describe("fitViewport", () => {
  it("scales down to fit the box while keeping the aspect ratio", () => {
    expect(fitViewport(1440, 900, 720, 900)).toEqual({ width: 720, height: 450 });
    expect(fitViewport(393, 852, 600, 426)).toEqual({ width: 196, height: 426 });
  });

  it("never scales above the real viewport size", () => {
    expect(fitViewport(393, 852, 2000, 2000)).toEqual({ width: 393, height: 852 });
  });
});

describe("presetPickerState", () => {
  it("selects a listed preset by name or matching dimensions", () => {
    expect(presetPickerState(makeTab("a", 1, { preset: "pixel-7" })).value).toBe("pixel-7");
    expect(presetPickerState(makeTab("a", 1, { width: 1280, height: 800 })).value).toBe("laptop");
  });

  it("adds a custom option labelled with the real size when nothing matches", () => {
    const state = presetPickerState(makeTab("a", 1, { width: 1000, height: 700 }));
    expect(state.value).toBe("custom");
    expect(state.options.at(-1)).toEqual({ value: "custom", label: "1000×700" });
  });
});

describe("keyToPreviewIntent", () => {
  const key = (value: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean }> = {}) =>
    keyToPreviewIntent({ key: value, ctrlKey: false, metaKey: false, altKey: false, ...mods });

  it("types printable characters and presses named keys", () => {
    expect(key("a")).toEqual({ kind: "type", text: "a" });
    expect(key("Enter")).toEqual({ kind: "press", key: "Enter" });
  });

  it("ignores Tab, modifiers, and shortcuts so focus and host shortcuts keep working", () => {
    expect(key("Tab")).toBeNull();
    expect(key("Shift")).toBeNull();
    expect(key("r", { metaKey: true })).toBeNull();
  });
});

describe("tab list helpers", () => {
  it("replaces a tab only with a newer or equal revision", () => {
    const tabs = [makeTab("a", 3)];
    expect(upsertPreviewTab(tabs, makeTab("a", 2))).toBe(tabs);
    expect(upsertPreviewTab(tabs, makeTab("a", 4))[0]?.revision).toBe(4);
    expect(upsertPreviewTab(tabs, makeTab("b", 1)).map((tab) => String(tab.id))).toEqual([
      "a",
      "b",
    ]);
  });

  it("removes a closed tab and keeps the list when the id is unknown", () => {
    const tabs = [makeTab("a", 1), makeTab("b", 1)];
    expect(removePreviewTab(tabs, "a").map((tab) => String(tab.id))).toEqual(["b"]);
    expect(removePreviewTab(tabs, "zzz")).toBe(tabs);
  });

  it("cycles appearance system, light, dark", () => {
    expect(nextColorScheme("system")).toBe("light");
    expect(nextColorScheme("light")).toBe("dark");
    expect(nextColorScheme("dark")).toBe("system");
  });
});
