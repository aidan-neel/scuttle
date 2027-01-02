import { describe, expect, it } from "bun:test";

const bridgeSource = await Bun.file(new URL("../src-tauri/src/bridge.js", import.meta.url)).text();

type Handler = (event: { readonly payload: unknown }) => void;
type DomListener = (event: Record<string, unknown>) => void;

interface BridgeUnderTest {
  readonly info: {
    readonly platform: string;
    readonly flavor?: string;
    readonly serverUrl: string;
  };
  readonly getDesktopInfo: () => Promise<{ readonly serverUrl: string }>;
  readonly restartBackend: () => Promise<unknown>;
  readonly onWindowStateChange: (listener: (state: unknown) => void) => () => void;
  readonly getBackgroundServiceState: () => Promise<unknown>;
  readonly setBackgroundServiceEnabled: (enabled: boolean) => Promise<unknown>;
  readonly onBackgroundServiceStateChange: (listener: (state: unknown) => void) => () => void;
  readonly onNavigate: (listener: (href: unknown) => void) => () => void;
  readonly setUpdateTrack: (track: string) => Promise<unknown>;
  readonly endWindowMove: () => Promise<void>;
}

const BRIDGE_METHODS = [
  "getDesktopInfo",
  "openExternal",
  "openFolder",
  "saveFile",
  "minimizeWindow",
  "toggleMaximizeWindow",
  "endWindowMove",
  "closeWindow",
  "getWindowState",
  "onWindowStateChange",
  "onNavigate",
  "onBeforeQuit",
  "getUpdateState",
  "checkForDesktopUpdate",
  "downloadDesktopUpdate",
  "applyDesktopUpdate",
  "setUpdateTrack",
  "onUpdateStateChange",
  "setVoiceGlobalShortcut",
  "onVoiceHotkey",
  "setVoiceHudState",
  "getRuntimeState",
  "setRuntimePreference",
  "restartBackend",
  "onRuntimeStateChange",
  "getBackgroundServiceState",
  "setBackgroundServiceEnabled",
  "onBackgroundServiceStateChange",
] as const;

const isBridge = (value: unknown): value is BridgeUnderTest =>
  typeof value === "object" &&
  value !== null &&
  BRIDGE_METHODS.every((method) => typeof Reflect.get(value, method) === "function");

class FakeElement {
  constructor(private readonly selectors: ReadonlySet<string>) {}

  closest(selector: string): FakeElement | null {
    return this.selectors.has(selector) ? this : null;
  }
}

const DRAG_EXCLUDED =
  '.desktop-no-drag, button, a, input, select, textarea, [role="button"], [role="tab"]';
const NATIVE_MENU_TARGETS =
  'input, textarea, [contenteditable]:not([contenteditable="false"]), a[href], img';

interface InstallOptions {
  readonly hostname?: string;
  readonly platform?: string;
  readonly flavor?: string;
  readonly replies?: object;
  readonly selection?: string;
}

const install = (options: InstallOptions = {}) => {
  const hostname = options.hostname ?? "127.0.0.1";
  const invoked: Array<readonly [string, unknown]> = [];
  const events = new Map<string, Handler>();
  const dom = new Map<string, DomListener>();
  const page: Record<string, unknown> = {
    location: { protocol: "http:", hostname, origin: `http://${hostname}:4312`, pathname: "/" },
    Element: FakeElement,
    getSelection: () => options.selection ?? "",
    addEventListener: (type: string, listener: DomListener) => dom.set(type, listener),
    __TAURI__: {
      core: {
        invoke: (command: string, args?: unknown) => {
          invoked.push([command, args]);
          return Promise.resolve(Reflect.get(options.replies ?? {}, command));
        },
      },
      event: {
        listen: (name: string, handler: Handler) => {
          events.set(name, handler);
          return Promise.resolve(() => undefined);
        },
      },
    },
  };
  const boot = {
    platform: options.platform ?? "linux",
    appVersion: "0.5.1",
    flavor: options.flavor,
    serverUrl: "",
  };
  new Function("window", "__SCUTTLE_BOOT__", bridgeSource)(page, boot);
  const bridge = Reflect.get(page, "scuttleDesktop");
  if (!isBridge(bridge)) throw new Error("bridge.js did not install window.scuttleDesktop");

  return { bridge, invoked, events, dom };
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("bridge.js", () => {
  it("installs a frozen bridge with every DesktopBridge method", () => {
    const { bridge } = install();

    expect(Object.isFrozen(bridge)).toBe(true);
    expect(bridge.info.platform).toBe("linux");
  });

  it("restarts the managed backend and returns the settled runtime state", async () => {
    const state = { activeMode: "local", switching: false };
    const { bridge, invoked } = install({ replies: { restart_backend: state } });

    expect(await bridge.restartBackend()).toEqual(state);
    expect(invoked).toContainEqual(["restart_backend", undefined]);
  });

  it("forwards service settings and unsubscribes from live state", async () => {
    const running = { enabled: true, status: "running" };
    const { bridge, events, invoked } = install({
      replies: { get_background_service_state: running },
    });
    expect(await bridge.getBackgroundServiceState()).toEqual(running);
    await bridge.setBackgroundServiceEnabled(false);
    expect(invoked).toContainEqual(["set_background_service_enabled", { enabled: false }]);

    const seen: unknown[] = [];
    const unsubscribe = bridge.onBackgroundServiceStateChange((state) => seen.push(state));
    const emit = events.get("scuttle://background-service-state");
    emit?.({ payload: running });
    unsubscribe();
    emit?.({ payload: null });
    expect(seen).toEqual([running]);
  });

  it("passes the build flavor through the boot info", () => {
    expect(install({ flavor: "dev" }).bridge.info.flavor).toBe("dev");
    expect(install({ flavor: "dev-server" }).bridge.info.flavor).toBe("dev-server");
    expect(install().bridge.info.flavor).toBeUndefined();
  });

  it("reports the page origin as the server URL when served over http", async () => {
    const { bridge } = install({ replies: { get_desktop_info: { serverUrl: "" } } });

    expect(bridge.info.serverUrl).toBe("http://127.0.0.1:4312");
    expect((await bridge.getDesktopInfo()).serverUrl).toBe("http://127.0.0.1:4312");
  });

  it("keeps the host's server URL on the Windows boot origin", async () => {
    const replies = { get_desktop_info: { serverUrl: "http://127.0.0.1:4400" } };
    const { bridge } = install({ hostname: "tauri.localhost", replies });

    expect(bridge.info.serverUrl).toBe("");
    expect((await bridge.getDesktopInfo()).serverUrl).toBe("http://127.0.0.1:4400");
  });

  it("starts a native drag only on a single primary click inside a drag region", () => {
    const { invoked, dom } = install();
    const mousedown = dom.get("mousedown");
    const region = new FakeElement(new Set([".desktop-drag"]));
    const button = new FakeElement(new Set([".desktop-drag", DRAG_EXCLUDED]));

    mousedown?.({ button: 0, detail: 1, target: region });
    mousedown?.({ button: 0, detail: 2, target: region });
    mousedown?.({ button: 2, detail: 1, target: region });
    mousedown?.({ button: 0, detail: 1, target: button });

    expect(invoked.filter(([command]) => command === "start_window_drag")).toHaveLength(1);
  });

  it("delivers window state once per distinct value", async () => {
    const maximized = { maximized: true, insets: { top: 0, right: 0, bottom: 0, left: 0 } };
    const { bridge, events } = install({ replies: { get_window_state: maximized } });
    const seen: unknown[] = [];

    bridge.onWindowStateChange((state) => seen.push(state));
    await settle();
    events.get("scuttle://window-state")?.({ payload: maximized });
    events.get("scuttle://window-state")?.({ payload: { ...maximized, maximized: false } });

    expect(seen).toEqual([maximized, { ...maximized, maximized: false }]);
  });

  it("leaves the page's links alone on Windows", () => {
    const { bridge, dom } = install({ platform: "win32" });

    expect(bridge.info.platform).toBe("win32");
    expect([...dom.keys()].sort()).toEqual([
      "contextmenu",
      "error",
      "keydown",
      "mousedown",
      "unhandledrejection",
    ]);
  });

  it("suppresses the native context menu on Windows without stopping propagation", () => {
    const { dom } = install({ platform: "win32" });
    const calls: string[] = [];
    const event = {
      defaultPrevented: false,
      preventDefault: () => calls.push("preventDefault"),
      stopPropagation: () => calls.push("stopPropagation"),
    };

    dom.get("contextmenu")?.(event);
    dom.get("contextmenu")?.({ ...event, defaultPrevented: true });

    expect(calls).toEqual(["preventDefault"]);
  });

  it("keeps the native context menu on Windows for fields, links, images, and selected text", () => {
    const rightClick = (target: FakeElement, selection = "") => {
      const { dom } = install({ platform: "win32", selection });
      let prevented = false;
      dom.get("contextmenu")?.({
        defaultPrevented: false,
        target,
        preventDefault: () => {
          prevented = true;
        },
      });
      return prevented;
    };
    const chrome = new FakeElement(new Set());
    const editable = new FakeElement(new Set([NATIVE_MENU_TARGETS]));

    expect(rightClick(editable)).toBe(false);
    expect(rightClick(chrome, "selected words")).toBe(false);
    expect(rightClick(chrome)).toBe(true);
  });

  it("keeps the native context menu off Windows", () => {
    for (const platform of ["darwin", "linux"]) {
      expect(install({ platform }).dom.has("contextmenu")).toBe(false);
    }
  });

  it("steps the zoom with the platform's modifier and plus, minus, or zero", () => {
    const press = (platform: string, init: Record<string, unknown>) => {
      const { invoked, dom } = install({ platform });
      let prevented = false;
      dom.get("keydown")?.({
        defaultPrevented: false,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        preventDefault: () => {
          prevented = true;
        },
        ...init,
      });
      const zoom = invoked.filter(([command]) => command === "set_zoom");
      return { zoom, prevented };
    };

    expect(press("win32", { key: "=", ctrlKey: true }).zoom).toEqual([
      ["set_zoom", { step: "in" }],
    ]);
    expect(press("linux", { key: "-", ctrlKey: true }).zoom).toEqual([
      ["set_zoom", { step: "out" }],
    ]);
    expect(press("darwin", { key: "0", metaKey: true })).toEqual({
      zoom: [["set_zoom", { step: "reset" }]],
      prevented: true,
    });
    expect(press("darwin", { key: "=", ctrlKey: true }).zoom).toEqual([]);
    expect(press("win32", { key: "=", ctrlKey: true, altKey: true }).zoom).toEqual([]);
    expect(press("win32", { key: "=", ctrlKey: true, defaultPrevented: true }).zoom).toEqual([]);
    expect(press("win32", { key: "a", ctrlKey: true })).toEqual({ zoom: [], prevented: false });
  });

  it("swallows held-down zoom keys without stepping again", () => {
    const { invoked, dom } = install({ platform: "win32" });
    let prevented = false;
    dom.get("keydown")?.({
      key: "=",
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      repeat: true,
      defaultPrevented: false,
      preventDefault: () => {
        prevented = true;
      },
    });

    expect(invoked.filter(([command]) => command === "set_zoom")).toEqual([]);
    expect(prevented).toBe(true);
  });

  it("forwards host navigation requests to every listener", () => {
    const { bridge, events } = install();
    const seen: unknown[] = [];

    bridge.onNavigate((href) => seen.push(href));
    events.get("scuttle://navigate")?.({ payload: "/settings" });

    expect(seen).toEqual(["/settings"]);
  });

  it("rate-limits renderer error reports", () => {
    const { invoked, dom } = install();
    for (let index = 0; index < 30; index += 1) {
      dom.get("error")?.({ error: new Error(`boom ${index}`), message: "boom" });
    }

    expect(invoked.filter(([command]) => command === "report_renderer_error")).toHaveLength(20);
  });

  it("normalizes update tracks and keeps endWindowMove local", async () => {
    const { bridge, invoked } = install();

    await bridge.setUpdateTrack("beta");
    await bridge.setUpdateTrack("nightly");
    await bridge.setUpdateTrack("canary");
    await bridge.endWindowMove();

    expect(invoked.filter(([command]) => command === "set_update_track")).toEqual([
      ["set_update_track", { track: "beta" }],
      ["set_update_track", { track: "nightly" }],
      ["set_update_track", { track: "stable" }],
    ]);
    expect(invoked.some(([command]) => command === "end_window_move")).toBe(false);
  });
});
