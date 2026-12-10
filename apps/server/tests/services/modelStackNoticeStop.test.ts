import { afterEach, describe, expect, it, spyOn } from "bun:test";
import type { ModelSelection } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type {
  HarnessEvent,
  HarnessTurnInput,
  HarnessTurnResult,
} from "../../src/providers/types.ts";
import {
  writeModelStackEnabled,
  writeModelTierScope,
} from "../../src/services/ModelTierService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { awaitTurn, createProjectAgent, runApp } from "../support/appRun.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { waitUntil } from "../support/wait.ts";

const NANO: ModelSelection = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: "claude-haiku-5-5",
  effort: "low",
};
const NOTICE_OPEN = "<scuttle_model_stack_changes>";

const temp = useTempDirs();

afterEach(() => {
  (claudeAdapter.runTurn as { mockRestore?: () => void }).mockRestore?.();
});

const sentText = (input: HarnessTurnInput) => `${input.prompt}\n${input.freshSessionPrompt ?? ""}`;

const SESSION: HarnessEvent = { kind: "session", providerSessionId: "claude-sess-1" };
const THINKING: HarnessEvent = { kind: "thinking.delta", text: "Reading the stack." };
const COMPACTION: HarnessEvent = {
  kind: "activity.started",
  key: "context-compaction-1",
  activityKind: "compaction",
  label: "Compacted context",
  activeLabel: "Compacting context",
};

/** The first turn emits `events` and then runs until it is stopped. */
const stopFirstTurn = (events: ReadonlyArray<HarnessEvent>) =>
  spyOn(claudeAdapter, "runTurn")
    .mockImplementationOnce(
      (input: HarnessTurnInput) =>
        new Promise<HarnessTurnResult>((resolve) => {
          for (const event of events) input.emit(event);
          input.signal.addEventListener("abort", () => resolve({ interrupted: true }));
        }),
    )
    .mockImplementation(async () => ({ finalText: "Ok." }));

const twoTurnsWithAStop = (emitted: ReadonlyArray<HarnessEvent>, resent: boolean) => {
  const runTurn = stopFirstTurn(emitted);
  return runApp((events) =>
    Effect.gen(function* () {
      const { db } = yield* Sqlite.SqliteDatabase;
      const threads = yield* ThreadService.ThreadService;
      const { agent } = yield* createProjectAgent(
        temp.gitRepo("scuttle-notice-stop-").repo,
        "repo",
      );
      writeModelStackEnabled(db, true);
      writeModelTierScope(db, { kind: "global" }, { nano: NANO });

      yield* threads.sendTurn(agent.primaryThreadId, { prompt: "Plan it" });
      yield* Effect.promise(() => waitUntil(() => runTurn.mock.calls.length === 1));
      yield* threads.interrupt(agent.primaryThreadId);
      yield* awaitTurn(events, { userMessage: "Plan it" }, "interrupted");

      yield* threads.sendTurn(agent.primaryThreadId, { prompt: "Go on" });
      yield* awaitTurn(events, { userMessage: "Go on" });
      return runTurn.mock.calls.map(([input]) => sentText(input).includes(NOTICE_OPEN));
    }).pipe(Effect.map((carried) => expect(carried).toEqual([true, resent]))),
  );
};

describe("the model stack notice on a stopped turn", () => {
  it("is not sent again once the provider took the prompt that carried it", async () => {
    await twoTurnsWithAStop([SESSION, THINKING], false);
  });

  it("is sent again when the turn stopped before the provider took the prompt", async () => {
    await twoTurnsWithAStop([SESSION], true);
  });

  it("is sent again when the turn stopped after only a compaction status", async () => {
    await twoTurnsWithAStop([SESSION, COMPACTION], true);
  });
});
