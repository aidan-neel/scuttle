import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { Project } from "@scuttle/contracts";
import { AgentDelegationId, ProjectId } from "@scuttle/shared/ids";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { countLiveBackgroundTasks, makeClaudeStdin } from "../../src/providers/claudeStdin.ts";
import type { HarnessEvent } from "../../src/providers/types.ts";
import { buildThreadDelegationBrief } from "../../src/services/agent/agentBounceDispatcher.ts";
import { makeClaudeConfig, writeFakeScript } from "../support/fakeProvider.ts";
import { removeDir } from "../support/removeDir.ts";

const STREAM_CLOSED = "Tool permission request failed: AbortError: Stream closed";

// Mirrors Claude Code: a background task outlives stdin EOF and wakes the model once it finishes.
const fakeClaude = (capturePath: string) => `
import * as NodeFS from "node:fs";
const rl = (await import("node:readline")).createInterface({ input: process.stdin });
const captured = { messages: [], stdinClosedAt: [] };
let phase = "first";
let stdinClosed = false;
const send = (event) => process.stdout.write(JSON.stringify({ session_id: "sess-bg", ...event }) + "\\n");
const tasks = (...list) => send({ type: "system", subtype: "background_tasks_changed", tasks: list });
const monitor = { task_id: "m1", task_type: "monitor", description: "watch", ambient: true };
const finish = (toolResult, isError, reply) => {
  send({ type: "user", message: { role: "user", content: [
    { type: "tool_result", tool_use_id: "toolu_commit", content: toolResult, is_error: isError },
  ] } });
  send({ type: "result", is_error: false, result: reply });
  phase = "settled";
};
const exit = () => {
  NodeFS.writeFileSync(${JSON.stringify(capturePath)}, JSON.stringify(captured));
  process.exit(0);
};
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  captured.messages.push(msg);
  if (msg.type === "user") {
    send({ type: "system", subtype: "init" });
    tasks({ task_id: "b1", task_type: "local_bash", description: "bun run check" }, monitor);
    send({ type: "result", is_error: false, result: "Started checks in the background." });
    phase = "waiting";
    setTimeout(() => {
      send({ type: "system", subtype: "task_notification", task_id: "b1", status: "completed" });
      tasks(monitor);
      send({ type: "system", subtype: "init" });
      send({ type: "assistant", message: { content: [
        { type: "tool_use", id: "toolu_commit", name: "Bash", input: { command: "git commit -m fix" } },
      ] } });
      if (stdinClosed) {
        finish(${JSON.stringify(STREAM_CLOSED)}, true, "My tools stopped working.");
        exit();
      }
      phase = "woken";
      send({ type: "control_request", request_id: "req-commit", request: {
        subtype: "can_use_tool", tool_name: "Bash", input: { command: "git commit -m fix" },
      } });
    }, 50);
  } else if (msg.type === "control_response" && phase === "woken") {
    finish("committed", false, "Checks passed and the fix is committed.");
  }
});
rl.on("close", () => {
  stdinClosed = true;
  captured.stdinClosedAt.push(phase);
  if (phase !== "waiting") exit();
});
`;

describe("claudeAdapter background tasks", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) removeDir(dir);
  });

  it("keeps the permission channel open until a woken reply settles", async () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-claude-bg-"));
    tempDirs.push(dir);
    const capturePath = NodePath.join(dir, "captured.json");
    const scriptPath = writeFakeScript(dir, "fake-claude", fakeClaude(capturePath));

    const events: HarnessEvent[] = [];
    const result = await claudeAdapter.runTurn({
      config: makeClaudeConfig(scriptPath),
      cwd: dir,
      prompt: "Fix it, verify, and commit",
      model: "claude-sonnet-4-6",
      runtimeMode: "full-access",
      interactionMode: "default",
      signal: new AbortController().signal,
      emit: (e) => events.push(e),
    });

    expect(result.finalText).toBe("Checks passed and the fix is committed.");
    const captured = JSON.parse(NodeFS.readFileSync(capturePath, "utf8")) as {
      messages: Array<Record<string, unknown>>;
      stdinClosedAt: string[];
    };
    expect(captured.stdinClosedAt).toEqual(["settled"]);
    expect(captured.messages[1]).toEqual({
      type: "control_response",
      response: {
        subtype: "success",
        request_id: "req-commit",
        response: { behavior: "allow", updatedInput: { command: "git commit -m fix" } },
      },
    });
    expect(events.some((e) => e.kind === "activity.updated" && e.status === "failed")).toBe(false);
  });
});

describe("makeClaudeStdin", () => {
  const makeSink = () => {
    const sink = { ended: 0, write: () => 0, flush: () => 0, end: () => (sink.ended += 1) };
    return sink;
  };

  it("closes on a settled reply only once no background task is live", () => {
    const sink = makeSink();
    const stdin = makeClaudeStdin(sink);
    stdin.backgroundTasksChanged(1);
    stdin.replySettled();
    expect(sink.ended).toBe(0);
    expect(stdin.write({ type: "control_response" })).toBe(true);

    stdin.backgroundTasksChanged(0);
    stdin.replyStarted();
    stdin.replySettled();
    expect(sink.ended).toBe(1);
    expect(stdin.write({ type: "control_response" })).toBe(false);
  });

  it("closes after a grace period when a finished task never wakes a reply", async () => {
    const sink = makeSink();
    const stdin = makeClaudeStdin(sink, 10);
    stdin.backgroundTasksChanged(1);
    stdin.replySettled();
    stdin.backgroundTasksChanged(0);
    expect(sink.ended).toBe(0);
    await Bun.sleep(30);
    expect(sink.ended).toBe(1);
  });

  it("ignores ambient tasks such as session monitors", () => {
    expect(
      countLiveBackgroundTasks([
        { task_id: "b1", task_type: "local_bash" },
        { task_id: "m1", task_type: "monitor", ambient: true },
      ]),
    ).toBe(1);
    expect(countLiveBackgroundTasks(undefined)).toBe(0);
  });
});

describe("worker brief", () => {
  it("tells workers to finish verification before replying", () => {
    const project: Project = {
      id: ProjectId.make("p1"),
      name: "Repo",
      path: "/repo",
      isGitRepo: true,
      isScratch: false,
      defaultBranch: "main",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    };
    const brief = buildThreadDelegationBrief({
      project,
      delegationId: AgentDelegationId.make("d1"),
      maxBounces: 0,
      kind: "pr",
      title: "Fix",
      brief: "Fix the bug.",
    });
    expect(brief).toContain("## Before You Reply");
    expect(brief).toContain(
      "Never send your final reply while a verification or background command is still running",
    );
  });
});
