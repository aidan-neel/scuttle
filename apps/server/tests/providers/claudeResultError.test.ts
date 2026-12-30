import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { ClaudeSessionLostError, claudeFailure } from "../../src/providers/claudeResultError.ts";
import { ProviderQuotaError } from "../../src/providers/quotaError.ts";
import { makeClaudeConfig, writeFakeScript } from "../support/fakeProvider.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const temp = useTempDirs();

const failure = (frame: Record<string, unknown>, stderr = "", limitRejected = false) =>
  claudeFailure(frame, { stderr, limitRejected });

describe("claudeFailure", () => {
  it.each([
    [{ result: "API Error: 529" }, "", "API Error: 529"],
    [{ errors: ["Bad flag", "Bad flag", "No model"] }, "", "Bad flag\nNo model"],
    [{ subtype: "error_max_turns" }, "", "Claude Code reached its turn limit before finishing."],
    [{ subtype: "error_during_execution" }, "spawn failed\n", "spawn failed"],
    [{}, "", "Claude Code stopped without saying why."],
  ])("explains %j", (frame, stderr, message) => {
    expect(failure(frame, stderr).message).toBe(message);
  });

  it("keeps a used-up plan recognizable", () => {
    expect(failure({ errors: ["No capacity"] }, "", true)).toBeInstanceOf(ProviderQuotaError);
  });

  it("recognizes a missing session with or without the startup reason", () => {
    const errors = ["No conversation found with session ID: s-1"];
    expect(failure({ errors })).toBeInstanceOf(ClaudeSessionLostError);
    expect(failure({ startup_failure_reason: "resume_target_not_found" })).toBeInstanceOf(
      ClaudeSessionLostError,
    );
  });
});

const runAgainstLostSession = async (failFreshToo: boolean) => {
  const dir = temp.make("scuttle-claude-lost-");
  const logPath = NodePath.join(dir, "launches.jsonl");
  const scriptPath = writeFakeScript(
    dir,
    "fake-claude",
    `import * as NodeFS from "node:fs";
const resumed = process.argv.includes("--resume");
const rl = (await import("node:readline")).createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const content = JSON.parse(line).message.content;
  NodeFS.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({ resumed, content }) + "\\n");
  const lost = { type: "result", session_id: "gone", is_error: true, subtype: "error_during_execution", errors: ["No conversation found with session ID: gone"], startup_failure_reason: "resume_target_not_found" };
  const ok = { type: "result", session_id: "fresh", is_error: false, result: "Hello again." };
  process.stdout.write(JSON.stringify(resumed || ${failFreshToo} ? lost : ok) + "\\n");
});`,
  );
  const outcome = claudeAdapter.runTurn({
    config: makeClaudeConfig(scriptPath),
    cwd: dir,
    prompt: "hi",
    freshSessionPrompt: "Context. hi",
    model: "claude-sonnet-4-6",
    runtimeMode: "full-access",
    interactionMode: "default",
    providerSessionId: "gone",
    signal: new AbortController().signal,
    emit: () => {},
  });
  const result = await outcome.catch((error: Error) => error);
  const launches = NodeFS.readFileSync(logPath, "utf8").trim().split("\n");
  return { result, launches: launches.map((line): unknown => JSON.parse(line)) };
};

describe("a Claude session that no longer exists", () => {
  it("starts over with the full context instead of failing every turn", async () => {
    const { result, launches } = await runAgainstLostSession(false);

    expect(result).toMatchObject({ providerSessionId: "fresh", finalText: "Hello again." });
    expect(launches).toMatchObject([{ resumed: true }, { resumed: false }]);
    expect(JSON.stringify(launches[1])).toContain("Context. hi");
  });

  it("starts over only once", async () => {
    const { result, launches } = await runAgainstLostSession(true);

    expect(result).toBeInstanceOf(ClaudeSessionLostError);
    expect(launches).toHaveLength(2);
  });
});
