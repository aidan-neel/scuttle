import { afterEach, describe, expect, it, spyOn } from "bun:test";
import type { ThreadDetail } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { call } from "../cloud/cloudHarness.ts";
import { awaitTurn, createProjectAgent, runApp } from "../support/appRun.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const dirs = useTempDirs();

const holdFirstTurn = () => {
  const gate = Promise.withResolvers<HarnessTurnResult>();
  const runTurn = spyOn(claudeAdapter, "runTurn")
    .mockImplementationOnce((input: HarnessTurnInput) =>
      Promise.race([
        gate.promise,
        new Promise<HarnessTurnResult>((resolve) =>
          input.signal.addEventListener("abort", () => resolve({ interrupted: true })),
        ),
      ]),
    )
    .mockImplementation(async () => ({ finalText: "Done." }));

  return { finish: () => gate.resolve({ finalText: "Fixed the tabs." }), runTurn };
};

afterEach(() => {
  (claudeAdapter.runTurn as { mockRestore?: () => void }).mockRestore?.();
});

const post = (agentId: string, body: object) => call("POST", `/api/agents/${agentId}/turns`, body);

const readThread = (threadId: string) =>
  Effect.map(call("GET", `/api/threads/${threadId}`), (response) => response.body as ThreadDetail);

describe("POST /api/agents/:id/turns", () => {
  it("queues a message sent while the bot's turn runs instead of stopping it", async () => {
    const first = holdFirstTurn();
    await runApp((events) =>
      Effect.gen(function* () {
        const { agent } = yield* createProjectAgent(dirs.make("scuttle-bot-turns-"), "Bot");
        const started = yield* post(agent.id, { prompt: "Fix the tabs" });
        expect(started).toMatchObject({ status: 201, body: { kind: "started" } });

        const queued = yield* post(agent.id, { prompt: "Also check the footer" });
        expect(queued).toMatchObject({
          status: 201,
          body: { kind: "queued", queuedTurn: { prompt: "Also check the footer" } },
        });
        const waiting = yield* readThread(agent.primaryThreadId);
        expect(waiting.turns.map((turn) => [turn.userMessage, turn.status])).toEqual([
          ["Fix the tabs", "running"],
        ]);

        first.finish();
        yield* awaitTurn(events, { userMessage: "Also check the footer" });
        const done = yield* readThread(agent.primaryThreadId);
        expect(done.turns.map((turn) => [turn.userMessage, turn.status])).toEqual([
          ["Fix the tabs", "completed"],
          ["Also check the footer", "completed"],
        ]);
      }),
    );
  });

  it("steers the running turn when the message asks to", async () => {
    holdFirstTurn();
    await runApp((events) =>
      Effect.gen(function* () {
        const { agent } = yield* createProjectAgent(dirs.make("scuttle-bot-turns-"), "Bot");
        yield* post(agent.id, { prompt: "Fix the tabs" });

        const steered = yield* post(agent.id, { prompt: "Use the other file", mode: "steer" });
        expect(steered).toMatchObject({ status: 201, body: { kind: "steered" } });
        yield* awaitTurn(events, { userMessage: "Fix the tabs" }, "interrupted");
      }),
    );
  });
});
