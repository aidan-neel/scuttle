import { describe, expect, test } from "bun:test";
import { composerShortcutRows, uploadAttachmentLabel } from "@/lib/composerShortcutList.ts";

const labels = (isMac: boolean) =>
  Object.fromEntries(
    composerShortcutRows({ isMac, enterBehavior: "enter", activeTurnDispatch: "steer" }).map(
      (row) => [row.action, row.keys.join(" ")],
    ),
  );

describe("composerShortcutRows", () => {
  test("lists Upload attachment as ⌘/ on macOS", () => {
    expect(labels(true)["Upload attachment"]).toBe("⌘ /");
  });

  test("lists Upload attachment as Ctrl+/ on Windows and Linux", () => {
    expect(labels(false)["Upload attachment"]).toBe("Ctrl /");
  });

  test("matches the label the composer + menu shows", () => {
    expect(uploadAttachmentLabel(true)).toBe("⌘/");
    expect(uploadAttachmentLabel(false)).toBe("Ctrl+/");
  });

  test("follows the send key and active-turn dispatch preferences", () => {
    const rows = composerShortcutRows({
      isMac: false,
      enterBehavior: "mod-enter",
      activeTurnDispatch: "queue",
    });

    expect(rows.map((row) => [row.action, row.keys.join(" ")])).toEqual([
      ["Send message", "Ctrl Enter"],
      ["New line", "Enter"],
      ["Steer turn while running", "Alt Enter"],
      ["Stop the running agent", "Esc"],
      ["Upload attachment", "Ctrl /"],
    ]);
  });

  test("names the Alt+Enter action the same way on bots and threads", () => {
    expect(labels(false)["Queue message while running"]).toBe("Alt Enter");
  });
});
