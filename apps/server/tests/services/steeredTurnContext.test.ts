import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import * as Effect from "effect/Effect";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { awaitTurn, createProjectAgent, runApp } from "../support/appRun.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const TAG = "<scuttle_previous_turn_interrupted>";

const untilAborted = (signal: AbortSignal) =>
  new Promise<void>((r) => signal.addEventListener("abort", () => r(), { once: true }));

describe("the turn that replaces a running one", () => {
  const temp = useTempDirs();
  afterEach(() => mock.restore());

  const steerBot = async (nextMode: "steer" | "after-stop") => {
    const cutOffRunning = Promise.withResolvers<void>();
    const prompts: string[] = [];
    spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        prompts.push(input.prompt);
        if (!input.prompt.includes("Fix the header")) return { finalText: "Ok." };
        const step = (key: string, label: string) =>
          input.emit({
            kind: "activity.started",
            key,
            activityKind: "tool",
            label,
            activeLabel: label,
          });
        input.emit({ kind: "session", providerSessionId: "s-1" });
        step("t1", "Read the header code");
        input.emit({ kind: "activity.updated", key: "t1", status: "completed" });
        input.emit({ kind: "assistant.delta", text: "I'll start a worker for it." });
        step("t2", "Start the worker");
        // Stop must not land in the millisecond the first step finished, or both look cut off.
        await Bun.sleep(5);
        cutOffRunning.resolve();
        await untilAborted(input.signal);
        return { interrupted: true };
      },
    );

    await runApp((events) =>
      Effect.gen(function* () {
        const threads = yield* ThreadService.ThreadService;
        const { agent } = yield* createProjectAgent(temp.gitRepo("scuttle-cut-").repo, "repo");
        const threadId = agent.primaryThreadId;
        yield* threads.sendTurn(threadId, { prompt: "Hello" });
        yield* awaitTurn(events, { userMessage: "Hello" });
        yield* threads.sendTurn(threadId, { prompt: "Fix the header" });
        yield* Effect.promise(() => cutOffRunning.promise);
        if (nextMode === "after-stop") {
          yield* threads.interrupt(threadId);
          yield* awaitTurn(events, { userMessage: "Fix the header" }, "interrupted");
        }
        yield* threads.dispatchTurn(threadId, { prompt: "What happened?", mode: "steer" });
        yield* awaitTurn(events, { userMessage: "What happened?" });
      }),
    );
    return prompts.at(-1) ?? "";
  };

  it("is told what the replaced turn said and finished, though that turn has not settled", async () => {
    const prompt = await steerBot("steer");
    expect(prompt).toContain(TAG);
    expect(prompt).toContain("stopped partway by the new message below");
    expect(prompt).toContain("I'll start a worker for it.");
    expect(prompt).toContain("- Read the header code");
    expect(prompt).not.toContain("- Start the worker");
  });

  it("is not told that a step the user's Stop cut off had finished", async () => {
    const prompt = await steerBot("after-stop");
    expect(prompt).toContain(TAG);
    expect(prompt).toContain("- Read the header code");
    expect(prompt).not.toContain("- Start the worker");
  });
});
