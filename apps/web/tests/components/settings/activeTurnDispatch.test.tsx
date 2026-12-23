import { beforeEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { resolveSendMode } from "../../../src/components/home/ComposerBottomBar.tsx";
import {
  ActiveTurnDispatchRow,
  activeDispatchHint,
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
  test.each(["steer", "queue"] as const)("offers both modes with %s checked", (mode) => {
    const html = renderToStaticMarkup(<ActiveTurnDispatchRow value={mode} isMac={false} />);
    const checked = html.match(/aria-checked="true"[^>]*>(?:<[^>]*>)*([^<]+)/)?.[1];

    expect(html).toContain("Messages while an agent works");
    expect(html).toContain("Steer");
    expect(html).toContain("Queue");
    expect(checked?.toLowerCase()).toBe(mode);
  });

  test("names the shortcut that sends one message the other way", () => {
    expect(activeDispatchHint("steer", false)).toBe(
      "New messages redirect the agent right away. Alt+Enter queues one instead.",
    );
    expect(activeDispatchHint("queue", false)).toBe(
      "New messages wait until the agent finishes. Alt+Enter steers one instead.",
    );
  });
});
