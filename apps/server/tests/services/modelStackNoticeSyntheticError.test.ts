import { afterEach, describe, expect, it, spyOn } from "bun:test";
import type { ModelSelection } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput } from "../../src/providers/types.ts";
import {
  writeModelStackEnabled,
  writeModelTierScope,
} from "../../src/services/ModelTierService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { awaitTurn, createProjectAgent, findTurn, runApp } from "../support/appRun.ts";
import { makeClaudeConfig, writeFakeScript } from "../support/fakeProvider.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const NANO: ModelSelection = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: "claude-haiku-5-5",
  effort: "low",
};
const NOTICE_OPEN = "<scuttle_model_stack_changes>";
const AUTH_ERROR = "Invalid API key · Please run /login";

const temp = useTempDirs();

afterEach(() => {
  (claudeAdapter.runTurn as { mockRestore?: () => void }).mockRestore?.();
});

/** A Claude CLI that answers the prompt with Claude Code's own synthetic auth-error frame. */
const failingClaude = () => {
  const stream = [
    {
      type: "assistant",
      session_id: "s1",
      message: { model: "<synthetic>", content: [{ type: "text", text: AUTH_ERROR }] },
    },
    { type: "result", session_id: "s1", is_error: true, result: AUTH_ERROR },
  ]
    .map((line) => JSON.stringify(line))
    .join("\n");
  return writeFakeScript(
    temp.make("scuttle-synthetic-error-"),
    "fake-claude",
    `const rl = (await import("node:readline")).createInterface({ input: process.stdin });
     rl.once("line", () => console.log(${JSON.stringify(stream)}));`,
  );
};

describe("the model stack notice after a synthetic error", () => {
  it("is sent again when the only reply was Claude Code's synthetic auth error", async () => {
    const config = makeClaudeConfig(failingClaude());
    const realRunTurn = claudeAdapter.runTurn;
    const runTurn = spyOn(claudeAdapter, "runTurn")
      .mockImplementationOnce((input: HarnessTurnInput) => realRunTurn({ ...input, config }))
      .mockImplementation(async () => ({ finalText: "Ok." }));

    await runApp((events) =>
      Effect.gen(function* () {
        const { db } = yield* Sqlite.SqliteDatabase;
        const threads = yield* ThreadService.ThreadService;
        const { agent } = yield* createProjectAgent(
          temp.gitRepo("scuttle-notice-synthetic-").repo,
          "repo",
        );
        writeModelStackEnabled(db, true);
        writeModelTierScope(db, { kind: "global" }, { nano: NANO });

        yield* threads.sendTurn(agent.primaryThreadId, { prompt: "Plan it" });
        yield* awaitTurn(events, { userMessage: "Plan it" }, "failed");
        expect(findTurn(events, { userMessage: "Plan it" }, "failed")?.assistantMessage).toBe(
          AUTH_ERROR,
        );

        yield* threads.sendTurn(agent.primaryThreadId, { prompt: "Go on" });
        yield* awaitTurn(events, { userMessage: "Go on" });
        const carried = runTurn.mock.calls.map(([input]) =>
          `${input.prompt}\n${input.freshSessionPrompt ?? ""}`.includes(NOTICE_OPEN),
        );
        expect(carried).toEqual([true, true]);
      }),
    );
  });
});
