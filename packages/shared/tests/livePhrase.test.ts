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

  test("a shell loop names its last body command, never the closing keyword", () => {
    expect(commandSummary("for i in 1 2 3; do echo $i; sleep 1; done")).toBe("sleep 1");
    expect(commandSummary("while read line; do grep -q x $line; done < files.txt")).toBe("grep");
  });

  test("a conditional names its branch command, never fi", () => {
    expect(commandSummary("if [ -f a ]; then echo ok; fi")).toBe("echo ok");
  });

  test("a bash -lc wrapper is unwrapped and leaves no stray quote", () => {
    expect(commandSummary("bash -lc 'for i in 1 2; do echo tick; done'")).toBe("echo tick");
    expect(commandSummary("bash -lc 'cd x && npm test' > log 2>&1")).toBe("npm test");
    expect(commandSummary(`/bin/zsh -lc "cd web && bun run build"`)).toBe("bun run build");
    expect(commandSummary("sh -c 'git status --short'")).toBe("git status");
  });

  test("a multi-line argument never turns its last line into the command", () => {
    const commit = `git commit -m "$(cat <<'EOF'\nFix it\n\nCo-Authored-By: X\nEOF\n)"`;
    expect(commandSummary(commit)).toBe("git commit");
    expect(commandSummary("python3 - <<'EOF'\nprint(1)\nEOF")).toBe("python3");
    expect(commandSummary("docker run \\\n  -it img")).toBe("docker run");
  });

  test("a half-quoted argument is not mistaken for a subcommand", () => {
    expect(commandSummary(`echo "line $i"`)).toBe("echo");
  });

  test("a fully quoted script name is kept without its quotes", () => {
    expect(commandSummary("npm run 'lint:fix'")).toBe("npm run lint:fix");
    expect(commandSummary("cat ~/notes.md")).toBe("cat ~/notes.md");
  });

  test("a parenthesized group names its inner command", () => {
    expect(commandSummary("(cd web && bun test)")).toBe("bun test");
    expect(commandSummary("(npm test)")).toBe("npm test");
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

  test("internal agent tools read as plain actions", () => {
    expect(liveToolPhrase({ activityKind: "tool", activeLabel: "Running ToolSearch" })).toEqual({
      phrase: "Searching tools",
    });
    expect(liveToolPhrase({ activityKind: "tool", activeLabel: "Running TodoWrite" }).phrase).toBe(
      "Updating the plan",
    );
    expect(
      liveToolPhrase({ activityKind: "tool", activeLabel: "Running update plan" }).phrase,
    ).toBe("Updating the plan");
  });

  test("a wrapped shell loop never reads as running done", () => {
    const { phrase } = liveToolPhrase({
      activityKind: "command",
      activeLabel: "Running a script",
      detail: "bash -lc 'for i in 1 2 3; do echo tick; sleep 1; done'",
    });
    expect(phrase).toBe("Running sleep 1");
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
