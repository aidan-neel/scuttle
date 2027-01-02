import { afterEach, expect, it, mock, spyOn } from "bun:test";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { makeBotMessaging } from "../../src/services/botMessaging.ts";
import { ThreadService } from "../../src/services/ThreadService.ts";
import { createProjectAgent, runApp } from "../support/appRun.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { waitUntil } from "../support/wait.ts";

const temp = useTempDirs();
afterEach(() => mock.restore());

const sender = { id: "a", name: "Lee", linked: false, threadId: ThreadId.make("a") };
const second = { ...sender, id: "b", threadId: ThreadId.make("b") };

const steerableHost = (deliver: () => Promise<boolean>) => {
  const injected: string[] = [];
  const resumed: string[] = [];
  const started = Promise.withResolvers<void>();
  const answering = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  spyOn(claudeAdapter, "runTurn").mockImplementation(async (input) => {
    input.emit({ kind: "session", providerSessionId: "session" });
    input.onSteerReady?.((prompt) => {
      injected.push(prompt);
      return deliver();
    });
    if (input.prompt.includes("Resume the interrupted work below")) {
      resumed.push(input.prompt);
      return { finalText: "resumed" };
    }
    const aborted = new Promise<void>((resolve) =>
      input.signal.addEventListener("abort", () => resolve(), { once: true }),
    );
    if (input.prompt.includes("Answer only the sending agent")) {
      answering.resolve();
      await Promise.race([finish.promise, aborted]);
      return input.signal.aborted ? { interrupted: true } : { finalText: "private answer" };
    }
    started.resolve();
    await aborted;
    return { interrupted: true };
  });
  return { injected, resumed, started, answering, finish };
};

it("answers agents in their own turns and resumes with the user's live steers", async () => {
  const host = steerableHost(async () => true);
  await runApp((_events, runtime) =>
    Effect.gen(function* () {
      const { agent } = yield* createProjectAgent(temp.make("agent-live-"), "target");
      const threads = yield* ThreadService;
      const bots = yield* makeBotMessaging;
      const thread = agent.primaryThreadId;
      yield* threads.sendTurn(thread, { prompt: "original" });
      yield* Effect.promise(() => host.started.promise);
      yield* threads.dispatchTurn(thread, { prompt: "also check the docs", mode: "steer" });
      expect(host.injected).toEqual(["also check the docs"]);

      const message = { bot: agent.id, message: "agent question", waitMs: 5000 };
      const first = runtime.runPromise(bots.messageBot({ ...message, sender }));
      yield* Effect.promise(() => host.answering.promise);
      const other = runtime.runPromise(bots.messageBot({ ...message, sender: second }));
      const queued = () => runtime.runPromise(threads.listQueuedTurns(thread));
      yield* Effect.promise(() =>
        waitUntil(async () => (await queued()).some((item) => !item.id.startsWith("resume:"))),
      );
      const item = (yield* threads.listQueuedTurns(thread)).find(
        (entry) => !entry.id.startsWith("resume:"),
      );
      yield* threads.promoteQueuedTurn(thread, item!.id);
      host.finish.resolve();

      expect(yield* Effect.promise(() => first)).toMatchObject({ reply: "private answer" });
      expect(yield* Effect.promise(() => other)).toMatchObject({ reply: "private answer" });
      yield* Effect.promise(() => waitUntil(() => host.resumed.length === 1));
      expect(host.resumed[0]).toContain("original\n\nalso check the docs");
      expect(host.injected).toEqual(["also check the docs"]);
    }),
  );
});

it("queues an agent message while a user's live steer is being delivered", async () => {
  const delivery = Promise.withResolvers<boolean>();
  const host = steerableHost(() => delivery.promise);
  await runApp((_events, runtime) =>
    Effect.gen(function* () {
      const { agent } = yield* createProjectAgent(temp.make("agent-live-"), "target");
      const threads = yield* ThreadService;
      const bots = yield* makeBotMessaging;
      const thread = agent.primaryThreadId;
      yield* threads.sendTurn(thread, { prompt: "original" });
      yield* Effect.promise(() => host.started.promise);
      const steer = runtime.runPromise(
        threads.dispatchTurn(thread, { prompt: "also check the docs", mode: "steer" }),
      );
      yield* Effect.promise(() => waitUntil(() => host.injected.length === 1));
      const receipt = yield* bots.messageBot({ bot: agent.id, message: "agent question", sender });
      expect(receipt.delivery).toBe("queued");
      delivery.resolve(true);
      expect((yield* Effect.promise(() => steer)).kind).toBe("steered");
      yield* threads.interrupt(thread);
    }),
  );
});
