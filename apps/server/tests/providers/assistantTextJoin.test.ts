import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { ProviderId } from "@scuttle/shared/ids";
import { paragraphSeparator } from "../../src/providers/assistantTextJoin.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessEvent } from "../../src/providers/types.ts";
import { removeDir } from "../support/removeDir.ts";

describe("paragraphSeparator", () => {
  it("adds a blank line between sentences that would otherwise glue together", () => {
    expect(paragraphSeparator("scope the history feature.", "The Scuttle watcher")).toBe("\n\n");
  });

  it("tops up a single trailing newline to a paragraph break", () => {
    expect(paragraphSeparator("dirty tree.\n", "I opened PR #17")).toBe("\n");
    expect(paragraphSeparator("dirty tree.\n", "\nI opened PR #17")).toBe("");
  });

  it("adds nothing when either side already carries the break or is empty", () => {
    expect(paragraphSeparator("done.\n\n", "Next")).toBe("");
    expect(paragraphSeparator("done.", "\n\nNext")).toBe("");
    expect(paragraphSeparator("done.", " next")).toBe("");
    expect(paragraphSeparator("", "First")).toBe("");
    expect(paragraphSeparator("done.", "")).toBe("");
  });
});

describe("claudeAdapter text block joining", () => {
  const tempDirs: string[] = [];
  afterEach(() => {
    while (tempDirs.length > 0) removeDir(tempDirs.pop()!);
  });

  it("separates consecutive text content blocks with a paragraph break", async () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-claude-join-"));
    tempDirs.push(dir);
    const scriptPath = NodePath.join(dir, "fake-claude");
    const stream = (event: unknown) => ({ type: "stream_event", event });
    const lines = [
      stream({ type: "content_block_start", content_block: { type: "text", text: "" } }),
      stream({ type: "content_block_delta", delta: { type: "text_delta", text: "First block." } }),
      stream({ type: "content_block_start", content_block: { type: "text", text: "" } }),
      stream({ type: "content_block_delta", delta: { type: "text_delta", text: "Second block." } }),
      { type: "result", session_id: "sess-join", is_error: false, result: "ignored" },
    ];
    NodeFS.writeFileSync(
      scriptPath,
      `#!/usr/bin/env bun
const rl = (await import("node:readline")).createInterface({ input: process.stdin });
rl.on("line", () => {
  for (const line of ${JSON.stringify(lines)}) process.stdout.write(JSON.stringify(line) + "\\n");
});
`,
      { mode: 0o755 },
    );

    const events: HarnessEvent[] = [];
    await claudeAdapter.runTurn({
      config: {
        id: ProviderId.make("claude"),
        kind: "claude",
        name: "Claude Code",
        enabled: true,
        binaryPath: scriptPath,
        launchArgs: "",
      },
      cwd: dir,
      prompt: "Say two things",
      model: "claude-sonnet-4-6",
      runtimeMode: "auto",
      interactionMode: "default",
      signal: new AbortController().signal,
      emit: (e) => events.push(e),
    });

    const text = events.flatMap((e) => (e.kind === "assistant.delta" ? [e.text] : [])).join("");
    expect(text).toBe("First block.\n\nSecond block.");
  });
});
