import { beforeEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { resolveSendMode } from "../../../src/components/home/ComposerBottomBar.tsx";
import {
  ActiveTurnDispatchRow,
  activeDispatchDescription,
} from "../../../src/components/settings/ActiveTurnDispatchRow.tsx";
import { readPreferences, writePreference } from "../../../src/components/settings/preferences.ts";

const PREFERENCES_KEY = "scuttle.preferences.v1";

const installStorage = () => {
  const store = new Map<string, string>();
  const storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => void store.set(key, value),
    removeItem: (key) => void store.delete(key),
  };
  Object.defineProperty(globalThis, "localStorage", {
    value: storage,
    configurable: true,
    writable: true,
  });
  if (typeof globalThis.window === "undefined") {
    Object.defineProperty(globalThis, "window", {
      value: {
        dispatchEvent: () => true,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      },
      configurable: true,
      writable: true,
    });
  }
};

const storedBlob = (): unknown => JSON.parse(localStorage.getItem(PREFERENCES_KEY) ?? "null");

describe("send mode while a turn is running", () => {
  beforeEach(installStorage);

  test("a fresh install steers", () => {
    expect(readPreferences().activeTurnDispatch).toBe("steer");
    expect(resolveSendMode(true, readPreferences().activeTurnDispatch, false)).toBe("steer");
  });

  test("an existing user who never chose a mode steers", () => {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ enterBehavior: "mod-enter" }));
    expect(readPreferences().activeTurnDispatch).toBe("steer");
  });

  test("saving another setting does not pin the send mode into storage", () => {
    writePreference("enterBehavior", "mod-enter");
    expect(storedBlob()).toEqual({ enterBehavior: "mod-enter" });
    expect(readPreferences().activeTurnDispatch).toBe("steer");
  });

  test("choosing queue persists and queues by default, with Alt+Enter steering once", () => {
    writePreference("activeTurnDispatch", "queue");
    writePreference("enterBehavior", "mod-enter");
    expect(storedBlob()).toEqual({ activeTurnDispatch: "queue", enterBehavior: "mod-enter" });
    const mode = readPreferences().activeTurnDispatch;
    expect(mode).toBe("queue");
    expect(resolveSendMode(true, mode, false)).toBe("queue");
    expect(resolveSendMode(true, mode, true)).toBe("steer");
  });

  test("a stored queue choice survives a reload", () => {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ activeTurnDispatch: "queue" }));
    expect(readPreferences().activeTurnDispatch).toBe("queue");
  });

  test("switching back to steer restores the default", () => {
    writePreference("activeTurnDispatch", "queue");
    writePreference("activeTurnDispatch", "steer");
    expect(readPreferences().activeTurnDispatch).toBe("steer");
  });
});

describe("ActiveTurnDispatchRow", () => {
  test("labels Steer as the default and names Queue as the shortcut alternative", () => {
    const html = renderToStaticMarkup(<ActiveTurnDispatchRow value="steer" isMac={false} />);
    expect(html).toContain("While a turn is running");
    expect(html).toContain("Steer (default)");
    expect(html).toContain("Alt+Enter queues one instead.");
    expect(html).toContain("Messages to a bot always wait for its turn, and Alt+Enter steers it.");
  });

  test("shows Queue when the person opted into it, with Steer one shortcut away", () => {
    const html = renderToStaticMarkup(<ActiveTurnDispatchRow value="queue" isMac={false} />);
    expect(html).toContain("Queue");
    expect(html).not.toContain("Steer (default)");
    expect(activeDispatchDescription("queue", false)).toBe(
      "New messages wait until the turn ends. Alt+Enter steers one instead.",
    );
  });
});
