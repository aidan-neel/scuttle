import { describe, expect, test } from "bun:test";
import { resolveGlobalShortcut } from "@/lib/globalShortcuts.ts";

const baseEvent = {
  key: "",
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
};

const macDesktop = { isMac: true, isDesktop: true, isEditableTarget: false };
const linuxWeb = { isMac: false, isDesktop: false, isEditableTarget: false };

describe("resolveGlobalShortcut", () => {
  test("resolves search, sidebar, settings, and new-thread chords", () => {
    expect(resolveGlobalShortcut({ ...baseEvent, key: "k", metaKey: true }, macDesktop)).toEqual({
      kind: "toggle-search",
    });
    expect(resolveGlobalShortcut({ ...baseEvent, key: "b", ctrlKey: true }, linuxWeb)).toEqual({
      kind: "toggle-sidebar",
    });
    expect(resolveGlobalShortcut({ ...baseEvent, key: ",", metaKey: true }, macDesktop)).toEqual({
      kind: "toggle-settings",
    });
    expect(
      resolveGlobalShortcut({ ...baseEvent, key: "N", ctrlKey: true, shiftKey: true }, linuxWeb),
    ).toEqual({ kind: "new-thread" });
  });

  test("gates browser-reserved Cmd+N, Cmd+W, and Cmd+1-9 to desktop", () => {
    expect(resolveGlobalShortcut({ ...baseEvent, key: "n", metaKey: true }, macDesktop)).toEqual({
      kind: "new-thread",
    });
    expect(
      resolveGlobalShortcut(
        { ...baseEvent, key: "n", metaKey: true },
        { ...macDesktop, isDesktop: false },
      ),
    ).toBeNull();

    expect(resolveGlobalShortcut({ ...baseEvent, key: "w", metaKey: true }, macDesktop)).toEqual({
      kind: "close-tab",
    });
    expect(resolveGlobalShortcut({ ...baseEvent, key: "3", metaKey: true }, macDesktop)).toEqual({
      kind: "select-tab",
      index: 2,
    });
  });

  test("cycles tabs with Ctrl+Tab and Alt+brackets, and protects editable targets from Alt+W", () => {
    expect(resolveGlobalShortcut({ ...baseEvent, key: "Tab", ctrlKey: true }, macDesktop)).toEqual({
      kind: "cycle-tab",
      delta: 1,
    });
    expect(
      resolveGlobalShortcut({ ...baseEvent, key: "Tab", ctrlKey: true, shiftKey: true }, linuxWeb),
    ).toEqual({ kind: "cycle-tab", delta: -1 });
    expect(resolveGlobalShortcut({ ...baseEvent, key: "[", altKey: true }, linuxWeb)).toEqual({
      kind: "cycle-tab",
      delta: -1,
    });
    expect(resolveGlobalShortcut({ ...baseEvent, key: "w", altKey: true }, linuxWeb)).toEqual({
      kind: "close-tab",
    });
    expect(
      resolveGlobalShortcut(
        { ...baseEvent, key: "w", altKey: true },
        { ...linuxWeb, isEditableTarget: true },
      ),
    ).toBeNull();
  });

  test.each([
    ["BracketLeft", "“", { kind: "cycle-tab", delta: -1 }],
    ["BracketRight", "‘", { kind: "cycle-tab", delta: 1 }],
    ["KeyW", "∑", { kind: "close-tab" }],
  ] satisfies Array<[string, string, ReturnType<typeof resolveGlobalShortcut>]>)(
    "resolves Option+%s when macOS reports a modified character",
    (code, key, action) => {
      expect(resolveGlobalShortcut({ ...baseEvent, code, key, altKey: true }, macDesktop)).toEqual(
        action,
      );
    },
  );

  test("allows Option+W to type its character in editable fields", () => {
    expect(
      resolveGlobalShortcut(
        { ...baseEvent, code: "KeyW", key: "∑", altKey: true },
        { ...macDesktop, isEditableTarget: true },
      ),
    ).toBeNull();
  });

  test("focuses composer on plain / outside editable fields and dialogs", () => {
    expect(resolveGlobalShortcut({ ...baseEvent, key: "/" }, macDesktop)).toEqual({
      kind: "focus-composer",
    });
    expect(
      resolveGlobalShortcut({ ...baseEvent, key: "/" }, { ...macDesktop, isEditableTarget: true }),
    ).toBeNull();
    expect(
      resolveGlobalShortcut({ ...baseEvent, key: "/" }, { ...macDesktop, hasOpenDialog: true }),
    ).toBeNull();
    expect(resolveGlobalShortcut({ ...baseEvent, key: "/", metaKey: true }, macDesktop)).toBeNull();
  });

  test("ignores composing or already-handled events", () => {
    expect(
      resolveGlobalShortcut(
        { ...baseEvent, key: "k", metaKey: true, isComposing: true },
        macDesktop,
      ),
    ).toBeNull();
    expect(
      resolveGlobalShortcut(
        { ...baseEvent, key: "k", metaKey: true, defaultPrevented: true },
        macDesktop,
      ),
    ).toBeNull();
  });
});
