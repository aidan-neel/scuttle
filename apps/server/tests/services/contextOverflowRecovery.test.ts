import { describe, expect, it, spyOn } from "bun:test";
import type { ServerPushEvent, ThreadTurn, TurnUsage } from "@scuttle/contracts";
import { ProviderId, type ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { makeWaitUntil } from "../support/wait.ts";

const waitUntil = makeWaitUntil(3_000);

type Reply = (input: HarnessTurnInput) => HarnessTurnResult | Error;

const runPlainThread = async (
  repo: string,
  reply: Reply,
  script: (api: {
    readonly send: (prompt: string) => Effect.Effect<void, unknown>;
    readonly detail: () => Effect.Effect<{ readonly turns: ReadonlyArray<ThreadTurn> }, unknown>;
    readonly threadEpoch: () => Effect.Effect<number, unknown>;
    readonly events: ReadonlyArray<ServerPushEvent>;
  }) => Effect.Effect<void, unknown>,
) => {
  const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(async (input) => {
    const result = reply(input);
    if (result instanceof Error) throw result;
    return result;
  });
  const runtime = ManagedRuntime.make(
    makeAppLayer({ dbPath: ":memory:" }, undefined, { wakeupDebounceMs: 60_000 }),
  );
  try {
    await runtime.runPromise(
      Effect.gen(function* () {
        const events: ServerPushEvent[] = [];
        (yield* EventBus.EventBus).subscribe((e) => events.push(e));
        const projects = yield* ProjectService.ProjectService;
        const threads = yield* ThreadService.ThreadService;
        const project = yield* projects.create({ path: repo, name: "repo" });
        let threadId: ThreadId | undefined;
        const current = () => {
          if (threadId === undefined) throw new Error("Send a message before reading the thread.");
          return threadId;
        };
        const settled = (count: number) =>
          waitUntil(async () => {
            if (threadId === undefined) return false;
            const detail = await runtime.runPromise(threads.getDetail(current()));
            const done = detail.turns.filter((t) => t.status !== "running");
            return done.length >= count && detail.thread.status.kind !== "running";
          });
        let expected = 0;
        const send = (prompt: string) =>
          Effect.gen(function* () {
            expected += 1;
            if (threadId === undefined) {
              const created = yield* threads.create({
                projectId: project.id,
                prompt,
                runtime: "local",
                branch: "main",
                modelSelection: {
                  providerId: ProviderId.make("claude"),
                  providerKind: "claude",
                  model: "claude-sonnet-4-5",
                },
              });
              threadId = created.thread.id;
            } else {
              yield* threads.sendTurn(current(), { prompt });
            }
            yield* Effect.promise(() => settled(expected));
          });
        yield* script({
          send,
          detail: () => threads.getDetail(current()),
          threadEpoch: () =>
            threads.getDetail(current()).pipe(Effect.map((d) => d.thread.sessionEpoch ?? 0)),
          events,
        });
      }),
    );
  } finally {
    spy.mockRestore();
    await runtime.dispose();
  }
};

const usage = (inputTokens: number): TurnUsage => ({
  inputTokens,
  outputTokens: 500,
  contextWindowTokens: 200_000,
});

const answer = (input: HarnessTurnInput, tokens: number): HarnessTurnResult => {
  const sessionId = input.providerSessionId ?? `sess-${crypto.randomUUID()}`;
  input.emit({ kind: "session", providerSessionId: sessionId });
  input.emit({ kind: "usage", usage: usage(tokens) });
  return { finalText: "Done.", providerSessionId: sessionId, usage: usage(tokens) };
};

const OVERFLOW = "Prompt is too long: 214000 tokens > 200000 maximum";

describe("context compaction on plain threads", () => {
  const temp = useTempDirs();

  it("compacts a regular thread once a turn fills the budget", async () => {
    const { repo } = temp.gitRepo("scuttle-overflow-test-");
    await runPlainThread(
      repo,
      (input) => answer(input, input.prompt.includes("Read every log") ? 170_000 : 20_000),
      ({ send, threadEpoch }) =>
        Effect.gen(function* () {
          yield* send("Plan the work");
          expect(yield* threadEpoch()).toBe(0);
          yield* send("Read every log");
          yield* Effect.promise(() =>
            waitUntil(async () => (await Effect.runPromise(threadEpoch())) === 1),
          );
        }),
    );
  });

  it("compacts and retries a turn once when the provider reports a context overflow", async () => {
    const { repo } = temp.gitRepo("scuttle-overflow-test-");
    const attempts: Array<string | undefined> = [];
    await runPlainThread(
      repo,
      (input) => {
        if (!input.prompt.includes("Summarize the logs")) return answer(input, 20_000);
        attempts.push(input.providerSessionId);
        return input.providerSessionId === undefined ? answer(input, 30_000) : new Error(OVERFLOW);
      },
      ({ send, detail, threadEpoch }) =>
        Effect.gen(function* () {
          yield* send("Plan the work");
          yield* send("Summarize the logs");
          yield* Effect.promise(() =>
            waitUntil(async () => {
              const turns = (await Effect.runPromise(detail())).turns;
              return turns.at(-1)?.status === "completed" && turns.length === 3;
            }),
          );
          expect(attempts).toHaveLength(2);
          expect(attempts[0]).toBeDefined();
          expect(attempts[1]).toBeUndefined();
          expect(yield* threadEpoch()).toBe(1);
          const turns = (yield* detail()).turns;
          expect(turns.map((t) => [t.userMessage, t.status])).toEqual([
            ["Plan the work", "completed"],
            ["Summarize the logs", "failed"],
            ["Summarize the logs", "completed"],
          ]);
          const notice = turns[1]!.activities.find((a) => a.kind === "compaction");
          expect(notice?.detail).toContain("retried");
        }),
    );
  });

  it("does not retry again when the compacted session overflows too", async () => {
    const { repo } = temp.gitRepo("scuttle-overflow-test-");
    let attempts = 0;
    await runPlainThread(
      repo,
      (input) => {
        if (!input.prompt.includes("Summarize the logs")) return answer(input, 20_000);
        attempts += 1;
        return new Error(OVERFLOW);
      },
      ({ send, detail, threadEpoch }) =>
        Effect.gen(function* () {
          yield* send("Plan the work");
          yield* send("Summarize the logs");
          yield* Effect.promise(() =>
            waitUntil(async () => (await Effect.runPromise(detail())).turns.length === 3),
          );
          yield* Effect.promise(() => Bun.sleep(100));
          expect(attempts).toBe(2);
          expect(yield* threadEpoch()).toBe(1);
          const turns = (yield* detail()).turns;
          expect(turns.map((t) => t.status)).toEqual(["completed", "failed", "failed"]);
        }),
    );
  });
});
