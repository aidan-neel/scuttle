import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import type { DesktopBridge, DesktopPlatform } from "@scuttle/contracts";
import { act } from "react";

type RowModule = typeof import("../../../src/components/settings/KeepRunningRow.tsx");

let row: RowModule;
let client: typeof import("react-dom/client");

const baseBridge: DesktopBridge = {
  getDesktopInfo: async () => ({
    platform: "win32",
    appVersion: "0.6.3",
    serverUrl: "http://127.0.0.1:4312",
  }),
  openExternal: async () => {},
};

const keepRunningBridge = (saved: boolean, writes: boolean[], fail = false): DesktopBridge => ({
  ...baseBridge,
  getKeepRunningInBackground: async () => saved,
  setKeepRunningInBackground: async (enabled) => {
    writes.push(enabled);
    if (fail) throw "Could not save the background setting, so it is unchanged: disk full";
    return enabled;
  },
});

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  row = await import("../../../src/components/settings/KeepRunningRow.tsx");
});

afterEach(() => {
  Reflect.deleteProperty(window, "scuttleDesktop");
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const renderRow = async (bridge: DesktopBridge | null, platform: DesktopPlatform = "win32") => {
  if (bridge !== null) Reflect.set(window, "scuttleDesktop", bridge);
  const container = document.createElement("div");
  document.body.append(container);
  const root = client.createRoot(container);
  await act(async () => root.render(<row.KeepRunningRow platform={platform} />));
  await act(async () => Bun.sleep(0));

  return {
    container,
    toggle: () => container.querySelector<HTMLElement>('[role="switch"]'),
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
};

describe("KeepRunningRow", () => {
  test("render nothing in a browser or on a desktop build without the methods", async () => {
    for (const bridge of [null, baseBridge]) {
      const view = await renderRow(bridge);
      try {
        expect(view.container.innerHTML).toBe("");
      } finally {
        await view.unmount();
      }
    }
  });

  test("show the saved choice and save a change through the bridge", async () => {
    const errors = spyOn(console, "error");
    const writes: boolean[] = [];
    const view = await renderRow(keepRunningBridge(true, writes));
    try {
      expect(view.container.textContent).toContain(
        "Keep Scuttleheads running when the window closes",
      );
      expect(view.container.textContent).toContain("press Alt+F4");
      expect(view.toggle()?.getAttribute("aria-checked")).toBe("true");

      await act(async () => view.toggle()?.click());
      await act(async () => Bun.sleep(0));

      expect(writes).toEqual([false]);
      expect(view.toggle()?.getAttribute("aria-checked")).toBe("false");
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
      await view.unmount();
    }
  });

  test("revert the switch and show the error when saving fails", async () => {
    const writes: boolean[] = [];
    const view = await renderRow(keepRunningBridge(false, writes, true));
    try {
      expect(view.toggle()?.getAttribute("aria-checked")).toBe("false");

      await act(async () => view.toggle()?.click());
      await act(async () => Bun.sleep(0));

      expect(writes).toEqual([true]);
      expect(view.toggle()?.getAttribute("aria-checked")).toBe("false");
      expect(view.container.querySelector('[role="alert"]')?.textContent).toContain("disk full");
    } finally {
      await view.unmount();
    }
  });

  test("name Cmd+Q and the menu bar on macOS", () => {
    expect(row.keepRunningDescription("darwin")).toContain("Cmd+Q");
    expect(row.keepRunningDescription("darwin")).toContain("menu bar");
    expect(row.keepRunningDescription("linux")).toContain("Alt+F4");
  });
});
