import { describe, expect, it } from "bun:test";
import type { DesktopBridge, DesktopVoiceHotkeyEvent, VoiceHudState } from "@scuttle/contracts";
import { buildDesktopBridgePreload } from "../src/bun/bridgePreload.ts";
import {
  createGlobalVoiceHotkeyController,
  type NativeGlobalShortcutApi,
} from "../src/bun/globalVoiceHotkey.ts";
import {
  computeVoiceHudFrame,
  createVoiceHudController,
  parseVoiceHudState,
  type VoiceHudWindow,
} from "../src/bun/voiceHud.ts";

const sleepMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe("createGlobalVoiceHotkeyController", () => {
  const createFakeGlobalShortcut = () => {
    const callbacks = new Map<string, () => void>();
    const calls: Array<{ readonly op: string; readonly accelerator: string }> = [];
    let failNextRegister = false;

    const api: NativeGlobalShortcutApi = {
      register: (accelerator, callback) => {
        calls.push({ op: "register", accelerator });
        if (failNextRegister || callbacks.has(accelerator)) {
          failNextRegister = false;
          return false;
        }
        callbacks.set(accelerator, callback);
        return true;
      },
      unregister: (accelerator) => {
        calls.push({ op: "unregister", accelerator });
        return callbacks.delete(accelerator);
      },
      isRegistered: (accelerator) => callbacks.has(accelerator),
    };

    return {
      api,
      calls,
      callbacks,
      setFailNextRegister: () => {
        failNextRegister = true;
      },
      trigger: (accelerator: string) => {
        callbacks.get(accelerator)?.();
      },
    };
  };

  it("registers, replaces, disables, triggers with focus state, and disposes cleanly", () => {
    const fake = createFakeGlobalShortcut();
    const events: DesktopVoiceHotkeyEvent[] = [];
    let focused = false;

    const controller = createGlobalVoiceHotkeyController({
      globalShortcut: fake.api,
      isWindowFocused: () => focused,
      onTrigger: (event) => events.push(event),
    });

    expect(
      controller.setShortcut({ enabled: true, accelerator: "CommandOrControl+Shift+D" }),
    ).toEqual({
      registered: true,
      accelerator: "CommandOrControl+Shift+D",
    });
    expect(controller.getActiveAccelerator()).toBe("CommandOrControl+Shift+D");

    expect(
      controller.setShortcut({ enabled: true, accelerator: "CommandOrControl+Shift+D" }),
    ).toEqual({
      registered: true,
      accelerator: "CommandOrControl+Shift+D",
    });
    expect(fake.calls.filter((c) => c.op === "register")).toHaveLength(1);

    fake.trigger("CommandOrControl+Shift+D");
    focused = true;
    fake.trigger("CommandOrControl+Shift+D");
    expect(events).toEqual([
      { kind: "trigger", focused: false },
      { kind: "trigger", focused: true },
    ]);

    expect(
      controller.setShortcut({ enabled: true, accelerator: "CommandOrControl+Alt+Space" }),
    ).toEqual({
      registered: true,
      accelerator: "CommandOrControl+Alt+Space",
    });
    expect(fake.callbacks.has("CommandOrControl+Shift+D")).toBe(false);
    expect(fake.callbacks.has("CommandOrControl+Alt+Space")).toBe(true);
    expect(controller.getActiveAccelerator()).toBe("CommandOrControl+Alt+Space");

    expect(
      controller.setShortcut({ enabled: false, accelerator: "CommandOrControl+Alt+Space" }),
    ).toEqual({
      registered: false,
      accelerator: null,
    });
    expect(fake.callbacks.size).toBe(0);
    expect(controller.getActiveAccelerator()).toBeNull();

    fake.setFailNextRegister();
    expect(controller.setShortcut({ enabled: true, accelerator: "F13" })).toEqual({
      registered: false,
      accelerator: "F13",
    });
    expect(controller.getActiveAccelerator()).toBeNull();

    expect(controller.setShortcut({ enabled: true, accelerator: "F14" })).toEqual({
      registered: true,
      accelerator: "F14",
    });
    controller.dispose();
    expect(fake.callbacks.has("F14")).toBe(false);
    expect(controller.getActiveAccelerator()).toBeNull();

    fake.trigger("F14");
    expect(events).toHaveLength(2);
    expect(controller.setShortcut({ enabled: true, accelerator: "F15" })).toEqual({
      registered: false,
      accelerator: null,
    });
  });

  it("defaults focused to false if isWindowFocused throws", () => {
    const fake = createFakeGlobalShortcut();
    const events: DesktopVoiceHotkeyEvent[] = [];

    const controller = createGlobalVoiceHotkeyController({
      globalShortcut: fake.api,
      isWindowFocused: () => {
        throw new Error("no focus query");
      },
      onTrigger: (event) => events.push(event),
    });

    controller.setShortcut({ enabled: true, accelerator: "CommandOrControl+Shift+D" });
    fake.trigger("CommandOrControl+Shift+D");
    expect(events).toEqual([{ kind: "trigger", focused: false }]);
    controller.dispose();
  });
});

describe("createVoiceHudController", () => {
  const createFakeHudFactory = () => {
    const created: Array<{
      html: string;
      frame: { x: number; y: number; width: number; height: number };
      alwaysOnTopCalls: boolean[];
      showInactiveCalls: number;
      hideCalls: number;
      closeCalls: number;
      positions: Array<{ x: number; y: number }>;
      executedScripts: string[];
      emitDomReady: () => void;
    }> = [];

    const createWindow = (opts: {
      readonly html: string;
      readonly frame: {
        readonly x: number;
        readonly y: number;
        readonly width: number;
        readonly height: number;
      };
    }): VoiceHudWindow => {
      const domReadyListeners: Array<() => void> = [];
      const record = {
        html: opts.html,
        frame: { ...opts.frame },
        alwaysOnTopCalls: [] as boolean[],
        showInactiveCalls: 0,
        hideCalls: 0,
        closeCalls: 0,
        positions: [] as Array<{ x: number; y: number }>,
        executedScripts: [] as string[],
        emitDomReady: () => {
          for (const listener of domReadyListeners) {
            listener();
          }
        },
      };
      created.push(record);

      return {
        setAlwaysOnTop: (alwaysOnTop) => {
          record.alwaysOnTopCalls.push(alwaysOnTop);
        },
        setVisibleOnAllWorkspaces: () => {},
        setPosition: (x, y) => {
          record.positions.push({ x, y });
        },
        showInactive: () => {
          record.showInactiveCalls += 1;
        },
        hide: () => {
          record.hideCalls += 1;
        },
        close: () => {
          record.closeCalls += 1;
        },
        webview: {
          on: (event, listener) => {
            if (event === "dom-ready") {
              domReadyListeners.push(listener);
            }
          },
          executeJavascript: (js) => {
            record.executedScripts.push(js);
          },
        },
      };
    };

    return { created, createWindow };
  };

  it("keeps idle hidden, shows inactive always-on-top bottom-center when recording, auto-hides, and disposes", async () => {
    const factory = createFakeHudFactory();
    const hud = createVoiceHudController({
      createWindow: factory.createWindow,
      getPrimaryDisplay: () => ({
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
        workArea: { x: 0, y: 0, width: 1920, height: 1032 },
      }),
      insertedHideDelayMs: 25,
      errorHideDelayMs: 30,
    });

    hud.setState({ phase: "idle" });
    expect(factory.created).toHaveLength(0);
    expect(hud.isVisible()).toBe(false);

    hud.setState({
      phase: "recording",
      level: 0.72,
      elapsedMs: 1200,
      preview: "hello world",
      skillLabel: "/go",
    });
    expect(factory.created).toHaveLength(1);
    const win = factory.created[0]!;
    expect(win.frame).toEqual(
      computeVoiceHudFrame({
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
        workArea: { x: 0, y: 0, width: 1920, height: 1032 },
      }),
    );
    expect(win.alwaysOnTopCalls).toEqual([true]);
    expect(win.showInactiveCalls).toBe(1);
    expect(hud.isVisible()).toBe(true);

    win.emitDomReady();
    expect(win.executedScripts).toHaveLength(1);
    expect(win.executedScripts[0]).toContain('"phase":"recording"');
    expect(win.executedScripts[0]).toContain('"skillLabel":"/go"');

    hud.setState({ phase: "recording", level: 0.9, elapsedMs: 2400, preview: "hello world again" });
    expect(win.showInactiveCalls).toBe(1);
    expect(win.executedScripts).toHaveLength(2);

    hud.setState({ phase: "inserted", detail: "Inserted" });
    expect(hud.isVisible()).toBe(true);
    await sleepMs(45);
    expect(win.hideCalls).toBe(1);
    expect(hud.isVisible()).toBe(false);
    expect(hud.getState().phase).toBe("idle");

    hud.setState({ phase: "error", detail: "Microphone unavailable" });
    expect(win.showInactiveCalls).toBe(2);
    expect(hud.isVisible()).toBe(true);
    await sleepMs(50);
    expect(win.hideCalls).toBe(2);
    expect(hud.isVisible()).toBe(false);

    hud.setState({ phase: "preparing" });
    expect(hud.isVisible()).toBe(true);
    hud.setState({ phase: "idle" });
    expect(win.hideCalls).toBe(3);
    expect(hud.isVisible()).toBe(false);

    hud.dispose();
    expect(win.closeCalls).toBe(1);
  });

  it("fails silently if creating the HUD window throws and validates HUD state payloads", () => {
    const hud = createVoiceHudController({
      createWindow: () => {
        throw new Error("headless display unavailable");
      },
      getPrimaryDisplay: () => ({
        bounds: { x: 0, y: 0, width: 1280, height: 800 },
        workArea: { x: 0, y: 0, width: 1280, height: 760 },
      }),
    });
    expect(() => hud.setState({ phase: "recording", level: 0.5 })).not.toThrow();
    expect(hud.isVisible()).toBe(false);
    expect(() => hud.dispose()).not.toThrow();

    expect(parseVoiceHudState({ phase: "recording", level: 0.4, skillLabel: "/go" })).toEqual({
      phase: "recording",
      level: 0.4,
      skillLabel: "/go",
    });
    expect(parseVoiceHudState({ phase: "bogus" })).toBeNull();
    expect(parseVoiceHudState(null)).toBeNull();
  });
});

describe("DesktopBridge preload voice methods", () => {
  it("exposes setVoiceGlobalShortcut, onVoiceHotkey, and setVoiceHudState", async () => {
    const sent: Array<Record<string, unknown>> = [];
    const win: {
      __electrobunSendToHost?: (message: unknown) => void;
      __scuttleDesktopEmit?: (event: unknown) => void;
      scuttleDesktop?: DesktopBridge;
    } = {
      __electrobunSendToHost: (message) => {
        sent.push(message as Record<string, unknown>);
      },
    };
    const script = buildDesktopBridgePreload({
      platform: "linux",
      appVersion: "0.1.0",
      serverUrl: "http://127.0.0.1:4312",
    });
    new Function("window", script)(win);

    const bridge = win.scuttleDesktop!;
    expect(typeof bridge.setVoiceGlobalShortcut).toBe("function");
    expect(typeof bridge.onVoiceHotkey).toBe("function");
    expect(typeof bridge.setVoiceHudState).toBe("function");

    const receivedHotkeys: DesktopVoiceHotkeyEvent[] = [];
    const unsub = bridge.onVoiceHotkey!((event) => receivedHotkeys.push(event));

    win.__scuttleDesktopEmit!({
      kind: "voice-hotkey",
      event: { kind: "trigger", focused: false },
    });
    expect(receivedHotkeys).toEqual([{ kind: "trigger", focused: false }]);

    unsub();
    win.__scuttleDesktopEmit!({
      kind: "voice-hotkey",
      event: { kind: "trigger", focused: true },
    });
    expect(receivedHotkeys).toHaveLength(1);

    const shortcutPromise = bridge.setVoiceGlobalShortcut!({
      enabled: true,
      accelerator: "CommandOrControl+Shift+D",
    });
    const shortcutMsg = sent.find((m) => m["kind"] === "voice.setGlobalShortcut");
    expect(shortcutMsg).toBeDefined();
    expect(shortcutMsg!["enabled"]).toBe(true);
    expect(shortcutMsg!["accelerator"]).toBe("CommandOrControl+Shift+D");

    win.__scuttleDesktopEmit!({
      kind: "voice-shortcut-reply",
      requestId: shortcutMsg!["requestId"],
      result: { registered: true, accelerator: "CommandOrControl+Shift+D" },
    });
    expect(await shortcutPromise).toEqual({
      registered: true,
      accelerator: "CommandOrControl+Shift+D",
    });

    const hudState: VoiceHudState = {
      phase: "recording",
      level: 0.6,
      elapsedMs: 500,
      preview: "testing",
    };
    await bridge.setVoiceHudState!(hudState);
    expect(sent.at(-1)).toEqual({
      kind: "voice.hud",
      state: hudState,
    });
  });
});
