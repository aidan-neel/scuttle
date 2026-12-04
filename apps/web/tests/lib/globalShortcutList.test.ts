import { describe, expect, test } from "bun:test";
import {
  appMenuShortcutRows,
  globalShortcutRows,
  type ShortcutChord,
  type ShortcutEnvironment,
} from "@/lib/globalShortcutList.ts";
import { resolveGlobalShortcut } from "@/lib/globalShortcuts.ts";

const MAC_DESKTOP = { isMac: true, isDesktop: true };
const PC_DESKTOP = { isMac: false, isDesktop: true };
const MAC_WEB = { isMac: true, isDesktop: false };
const PC_WEB = { isMac: false, isDesktop: false };
const ENVIRONMENTS = [
  ["Mac desktop", MAC_DESKTOP],
  ["Windows and Linux desktop", PC_DESKTOP],
  ["Mac browser", MAC_WEB],
  ["Windows and Linux browser", PC_WEB],
] as const;

const labels = (env: ShortcutEnvironment) =>
  Object.fromEntries(globalShortcutRows(env).map((row) => [row.action, row.keys.join(" ")]));

const KEY_CODES: Record<string, string> = { "[": "BracketLeft", "]": "BracketRight" };

const codeFor = (key: string) => {
  if (/^[a-z]$/.test(key)) return `Key${key.toUpperCase()}`;
  if (/^[0-9]$/.test(key)) return `Digit${key}`;
  return KEY_CODES[key] ?? "";
};

const eventFor = (env: ShortcutEnvironment, { modifiers, key }: ShortcutChord) => ({
  key: key.length === 1 ? key.toLowerCase() : key,
  code: codeFor(key.toLowerCase()),
  metaKey: env.isMac && modifiers.includes("mod"),
  ctrlKey: modifiers.includes("ctrl") || (!env.isMac && modifiers.includes("mod")),
  altKey: modifiers.includes("alt"),
  shiftKey: modifiers.includes("shift"),
});

const resolveIn = (env: ShortcutEnvironment, event: ReturnType<typeof eventFor>) =>
  resolveGlobalShortcut(event, { ...env, isEditableTarget: false, hasOpenDialog: false });

const signature = (event: ReturnType<typeof eventFor>) =>
  [event.metaKey, event.ctrlKey, event.altKey, event.shiftKey, event.key].join(":");

const PROBE_KEYS = [..."abcdefghijklmnopqrstuvwxyz0123456789[]/,.;'`-=", "Tab", "Enter", "Escape"];

const PROBE_MODIFIER_SETS = Array.from({ length: 16 }, (_, bits) => ({
  metaKey: (bits & 1) !== 0,
  ctrlKey: (bits & 2) !== 0,
  altKey: (bits & 4) !== 0,
  shiftKey: (bits & 8) !== 0,
}));

describe("globalShortcutRows labels", () => {
  test("lists the desktop-only ⌘N, ⌘W, and ⌘1–9 bindings on the Mac desktop app", () => {
    expect(labels(MAC_DESKTOP)).toMatchObject({
      "New thread": "⌘ N",
      "Close active tab": "⌘ W",
      "Switch to tab 1–8": "⌘ 1–8",
      "Switch to last tab": "⌘ 9",
      "Toggle sidebar": "⌘ B",
      "Search threads and projects": "⌘ K",
    });
  });

  test("lists Ctrl bindings on the Windows and Linux desktop app", () => {
    expect(labels(PC_DESKTOP)).toMatchObject({
      "New thread": "Ctrl N",
      "Close active tab": "Ctrl W",
      "Switch to tab 1–8": "Ctrl 1–8",
      "Switch to last tab": "Ctrl 9",
      "Toggle sidebar": "Ctrl B",
    });
  });

  test("keeps browser-safe fallbacks and omits tab numbers in a Mac browser", () => {
    const macWeb = labels(MAC_WEB);

    expect(macWeb).toMatchObject({ "New thread": "⌘ ⇧ N", "Close active tab": "⌥ W" });
    expect(macWeb).not.toHaveProperty("Switch to tab 1–8");
    expect(macWeb).not.toHaveProperty("Switch to last tab");
  });

  test("lists Alt tab numbers in a Windows or Linux browser", () => {
    expect(labels(PC_WEB)).toMatchObject({
      "New thread": "Ctrl Shift N",
      "Close active tab": "Alt W",
      "Switch to tab 1–8": "Alt 1–8",
      "Switch to last tab": "Alt 9",
    });
  });

  test("lists the native window menu only in the Mac desktop app", () => {
    expect(
      appMenuShortcutRows(MAC_DESKTOP).map((row) => `${row.action} ${row.keys.join("")}`),
    ).toEqual(["Minimize window ⌘M", "Hide the app ⌘H", "Quit the app ⌘Q"]);
    expect(appMenuShortcutRows(PC_DESKTOP)).toEqual([]);
    expect(appMenuShortcutRows(MAC_WEB)).toEqual([]);
    expect(appMenuShortcutRows(PC_WEB)).toEqual([]);
  });

  test.each(ENVIRONMENTS)("gives every %s row a unique action and unique keys", (_, env) => {
    const rows = [...globalShortcutRows(env), ...appMenuShortcutRows(env)];

    expect(new Set(rows.map((row) => row.action)).size).toBe(rows.length);
    for (const row of rows) expect(new Set(row.keys).size).toBe(row.keys.length);
  });
});

describe("globalShortcutRows matches resolveGlobalShortcut", () => {
  test.each(ENVIRONMENTS)("every listed %s chord runs its action", (_, env) => {
    for (const row of globalShortcutRows(env)) {
      if (row.kind !== "handled") continue;

      for (const chord of row.chords) {
        expect({ row: row.action, action: resolveIn(env, eventFor(env, chord)) }).toEqual({
          row: row.action,
          action: chord.action,
        });
      }
    }
  });

  test.each(ENVIRONMENTS)("every chord the %s handler accepts is listed", (_, env) => {
    const listed = new Map(
      globalShortcutRows(env).flatMap((row) =>
        row.kind === "handled"
          ? row.chords.map((chord) => [signature(eventFor(env, chord)), chord.action] as const)
          : [],
      ),
    );
    const unlisted = PROBE_MODIFIER_SETS.flatMap((modifiers) =>
      PROBE_KEYS.map((key) => ({ ...modifiers, key, code: codeFor(key) })),
    ).filter((event) => {
      const action = resolveIn(env, event);
      return action !== null && !Bun.deepEquals(listed.get(signature(event)), action);
    });

    expect(unlisted.map(signature)).toEqual([]);
  });
});
