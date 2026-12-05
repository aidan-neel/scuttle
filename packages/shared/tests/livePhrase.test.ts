import { describe, expect, test } from "bun:test";
import {
  approvalPhrase,
  cleanOutputLine,
  commandSummary,
  liveToolPhrase,
} from "../src/livePhrase.ts";

describe("commandSummary", () => {
  test("keeps the program and its subcommand", () => {
    expect(commandSummary("bun test --filter recoder")).toBe("bun test");
    expect(commandSummary("git status --short")).toBe("git status");
  });

  test("keeps the script name after a runner verb", () => {
    expect(commandSummary("bun run check")).toBe("bun run check");
    expect(commandSummary("npx vitest run")).toBe("npx vitest");
  });

  test("skips cd prefixes and environment assignments", () => {
    expect(commandSummary("cd apps/web && FOO=1 bun run build")).toBe("bun run build");
  });

  test("uses the basename of an absolute program path", () => {
    expect(commandSummary("/usr/bin/make -j4")).toBe("make");
  });
});

describe("liveToolPhrase", () => {
  test("a shell call reads as running its command, with the model's description as the note", () => {
    expect(
      liveToolPhrase({
        activityKind: "command",
        activeLabel: "Check Nori's rerun",
        detail: "bun run bench --filter recoder",
      }),
    ).toEqual({ phrase: "Running bun run bench", note: "Check Nori's rerun" });
  });

  test("a shell call without a description has no note", () => {
    expect(
      liveToolPhrase({
        activityKind: "command",
        activeLabel: "Running a script",
        detail: "bun test",
      }),
    ).toEqual({ phrase: "Running bun test" });
  });

  test("a file call names only the file", () => {
    expect(
      liveToolPhrase({
        activityKind: "file",
        activeLabel: "Reading services/WorktreeService.ts",
        detail: "/repo/apps/server/src/services/WorktreeService.ts",
      }),
    ).toEqual({ phrase: "Reading WorktreeService.ts" });
  });

  test("delegation tools read as crew actions", () => {
    expect(
      liveToolPhrase({ activityKind: "tool", activeLabel: "Running scuttle delegate task" }).phrase,
    ).toBe("Starting a worker");
    expect(
      liveToolPhrase({ activityKind: "tool", activeLabel: "Running scuttle task status" }).phrase,
    ).toBe("Checking on workers");
  });

  test("other tools keep their recorded label", () => {
    expect(liveToolPhrase({ activityKind: "search", activeLabel: 'Searching "sortBy"' })).toEqual({
      phrase: 'Searching "sortBy"',
    });
  });
});

describe("approvalPhrase", () => {
  test("a permission names what it waits on", () => {
    expect(approvalPhrase("permission", "Run bun test")).toBe("Waiting for your OK · Run bun test");
  });

  test("a question waits for an answer", () => {
    expect(approvalPhrase("question", "Pick a branch")).toBe("Waiting for your answer");
  });
});

describe("cleanOutputLine", () => {
  test("strips terminal colors and keeps the last carriage-return redraw", () => {
    expect(cleanOutputLine("\u001b[32m✓\u001b[0m decode.bench.ts")).toBe("✓ decode.bench.ts");
    expect(cleanOutputLine("warming 1 of 5\rwarming 3 of 5")).toBe("warming 3 of 5");
  });

  test("bounds a very long line", () => {
    expect(cleanOutputLine("x".repeat(500)).length).toBe(160);
  });
});
