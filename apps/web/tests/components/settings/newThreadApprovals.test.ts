import { beforeEach, describe, expect, test } from "bun:test";
import { readPreferences, writePreference } from "../../../src/components/settings/preferences.ts";

const PREFERENCES_KEY = "scuttle.preferences.v1";

beforeEach(() => {
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "window", {
    value: {
      dispatchEvent: () => true,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    },
    configurable: true,
    writable: true,
  });
});

describe("approvals for new threads", () => {
  test("a fresh install starts threads with full access", () => {
    expect(readPreferences().newThreadRuntimeMode).toBe("full-access");
  });

  test("a stricter mode chosen in settings survives saving another setting", () => {
    localStorage.setItem(
      PREFERENCES_KEY,
      JSON.stringify({ newThreadRuntimeMode: "approval-required" }),
    );

    writePreference("enterBehavior", "mod-enter");

    expect(readPreferences().newThreadRuntimeMode).toBe("approval-required");
  });
});
