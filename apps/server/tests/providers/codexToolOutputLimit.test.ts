import { describe, expect, it } from "bun:test";
import { codexAppServerArgs } from "../../src/providers/codexHelpers.ts";

const emptyRuntime = {
  env: {},
  extraLaunchArgs: [],
};

const toolOutputLimits = (args: ReadonlyArray<string>) =>
  args.filter((arg) => arg.includes("tool_output_token_limit"));

describe("codex tool output limit", () => {
  it("caps tool results at 2,000 tokens for a delegated worker turn", () => {
    expect(codexAppServerArgs(emptyRuntime, "", { threadRole: "worker" })).toEqual([
      "app-server",
      "-c",
      "thread_unload_delay_secs=0",
      "-c",
      "tool_output_token_limit=2000",
    ]);
  });

  it("keeps Codex's default for primary threads, persistent agents, and probes", () => {
    const turns = [{ threadRole: "thread" }, { threadRole: "agent-primary" }, {}] as const;

    for (const turn of turns) {
      expect(toolOutputLimits(codexAppServerArgs(emptyRuntime, "", turn))).toEqual([]);
    }
    expect(toolOutputLimits(codexAppServerArgs(emptyRuntime, ""))).toEqual([]);
  });

  it("keeps a limit set in the user's launch arguments without adding a second one", () => {
    const args = codexAppServerArgs(emptyRuntime, "-c tool_output_token_limit=5000", {
      threadRole: "worker",
    });

    expect(toolOutputLimits(args)).toEqual(["tool_output_token_limit=5000"]);
  });
});
