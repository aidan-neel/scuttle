import { describe, expect, it } from "bun:test";
import type { ServerPushEvent, ThreadTurn } from "@scuttle/contracts";
import { ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { onThreadTurnEnd } from "../../src/services/browser/threadTurnEnd.ts";
import { MODEL } from "../support/threadOrchestrationHarness.ts";

const threadId = ThreadId.make("thread-1");

const upserted = (id: string, status: ThreadTurn["status"]): ServerPushEvent => ({
  kind: "turn.upserted",
  turn: {
    id: TurnId.make(id),
    threadId,
    userMessage: "",
    assistantMessage: "",
    thinkingText: "",
    status,
    startedAt: "2026-12-23T00:00:00.000Z",
    modelSelection: MODEL,
    activities: [],
    approvals: [],
  },
});

const countEnds = (events: ReadonlyArray<ServerPushEvent>) =>
  Effect.runSync(
    Effect.scoped(
      Effect.gen(function* () {
        let ends = 0;
        let emit: (event: ServerPushEvent) => void = () => {};
        const subscribe = (listener: typeof emit) => {
          emit = listener;
          return () => {};
        };
        yield* onThreadTurnEnd({ subscribe }, () =>
          Effect.sync(() => {
            ends += 1;
          }),
        );

        for (const event of events) emit(event);
        return ends;
      }),
    ),
  );

describe("onThreadTurnEnd", () => {
  it.each(["completed", "failed", "interrupted"] as const)("fires once for a %s turn", (status) => {
    expect(
      countEnds([upserted("a", "running"), upserted("a", status), upserted("a", status)]),
    ).toBe(1);
  });

  it("ignores a late update to an older turn while a newer one runs", () => {
    expect(
      countEnds([upserted("a", "running"), upserted("b", "running"), upserted("a", "completed")]),
    ).toBe(0);
  });
});
