import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import * as Effect from "effect/Effect";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type {
  ApprovalDecision,
  HarnessTurnInput,
  HarnessTurnResult,
} from "../../src/providers/types.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { apiRequest, awaitTurn, findTurn, runApp, startThread } from "../support/appRun.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const APP_FILES = { "app.txt": "v0\n" };

const untilAborted = (signal: AbortSignal) =>
  new Promise<void>((r) => signal.addEventListener("abort", () => r(), { once: true }));

describe("mid-run steering and assistant paragraph spacing", () => {
  const temp = useTempDirs();
  afterEach(() => mock.restore());

  it("starts a new visible turn for a steering message, keeps the thread running, and resumes the flushed session", async () => {
    const { repo } = temp.gitRepo("scuttle-steer-", APP_FILES);
    const originalStarted = Promise.withResolvers<void>();
    const steerStarted = Promise.withResolvers<void>();
    const steerGate = Promise.withResolvers<void>();
    let steerSessionId: string | undefined;

    spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        if (input.prompt.includes("Original ask")) {
          input.emit({ kind: "session", providerSessionId: "s-1" });
          input.emit({ kind: "assistant.delta", text: "Partial answer" });
          originalStarted.resolve();
          await untilAborted(input.signal);
          await Bun.sleep(30);
          input.emit({ kind: "session", providerSessionId: "s-flushed" });
          return { interrupted: true, providerSessionId: "s-flushed" };
        }
        if (input.prompt.includes("Steer now")) {
          steerSessionId = input.providerSessionId;
          steerStarted.resolve();
          await steerGate.promise;
          return { finalText: "Steered done" };
        }
        return { finalText: "Drained" };
      },
    );

    await runApp((events) =>
      Effect.gen(function* () {
        const threads = yield* ThreadService.ThreadService;
        const created = yield* startThread(repo, "steer", "Original ask");
        const tid = created.thread.id;
        const originalId = created.turns[0]!.id;
        yield* Effect.promise(() => originalStarted.promise);

        const queued = yield* threads.dispatchTurn(tid, {
          prompt: "Queued later",
          mode: "queue",
        });
        expect(queued.kind).toBe("queued");

        const res = yield* apiRequest("POST", `/api/threads/${tid}/turns`, {
          prompt: "Steer now",
          mode: "steer",
        });
        expect(res?.status).toBe(201);
        const body = (yield* Effect.promise(() => res!.json())) as {
          kind: string;
          id: string;
          userMessage: string;
        };
        expect(body.kind).toBe("steered");
        expect(body.id).not.toBe(originalId);
        expect(body.userMessage).toBe("Steer now");
        expect(findTurn(events, { userMessage: "Steer now" }, "running")).toBeDefined();

        yield* Effect.promise(() => steerStarted.promise);
        const interrupted = findTurn(events, { userMessage: "Original ask" }, "interrupted");
        expect(interrupted?.assistantMessage).toBe("Partial answer");
        expect(steerSessionId).toBe("s-flushed");

        const detail = yield* threads.getDetail(tid);
        expect(detail.thread.status.kind).toBe("running");
        expect(detail.turns.map((t) => [t.userMessage, t.status])).toEqual([
          ["Original ask", "interrupted"],
          ["Steer now", "running"],
        ]);
        expect((yield* threads.listQueuedTurns(tid)).map((q) => q.prompt)).toEqual([
          "Queued later",
        ]);

        steerGate.resolve();
        yield* awaitTurn(events, { userMessage: "Queued later" });
        expect(findTurn(events, { userMessage: "Steer now" }, "completed")?.assistantMessage).toBe(
          "Steered done",
        );
      }),
    );
  });

  it("dismisses a pending approval on the superseded run and keeps the thread running for the steer", async () => {
    const { repo } = temp.gitRepo("scuttle-steer-", APP_FILES);
    const approvalRequested = Promise.withResolvers<void>();
    const steerStarted = Promise.withResolvers<void>();
    const decisions: ApprovalDecision[] = [];

    spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        if (input.prompt.includes("Needs approval")) {
          input.emit({
            kind: "approval.requested",
            requestId: "req-1",
            approvalKind: "permission",
            title: "Run rm -rf build",
            options: [{ id: "allow", label: "Allow" }],
            resolve: (decision) => decisions.push(decision),
          });
          approvalRequested.resolve();
          await untilAborted(input.signal);
          return { interrupted: true };
        }
        steerStarted.resolve();
        return { finalText: "Steered" };
      },
    );

    await runApp((events) =>
      Effect.gen(function* () {
        const threads = yield* ThreadService.ThreadService;
        const created = yield* startThread(repo, "approval", "Needs approval");
        yield* Effect.promise(() => approvalRequested.promise);
        expect((yield* threads.getDetail(created.thread.id)).thread.status.kind).toBe(
          "needs-input",
        );

        const steered = yield* threads.dispatchTurn(created.thread.id, {
          prompt: "Skip that, just lint",
          mode: "steer",
        });
        expect(steered.kind).toBe("steered");
        expect(decisions).toEqual([{ optionId: "decline", dismissed: true }]);
        expect((yield* threads.getDetail(created.thread.id)).thread.status.kind).toBe("running");

        yield* Effect.promise(() => steerStarted.promise);
        yield* awaitTurn(events, { userMessage: "Skip that, just lint" });
        expect(findTurn(events, { userMessage: "Needs approval" }, "interrupted")).toBeDefined();
      }),
    );
  });

  it("inserts paragraph breaks between assistant text separated by tool activity, matching the streamed deltas", async () => {
    const { repo } = temp.gitRepo("scuttle-steer-", APP_FILES);
    spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        const tool = (key: string) => {
          input.emit({
            kind: "activity.started",
            key,
            activityKind: "command",
            label: "Ran git status",
            activeLabel: "Running git status",
          });
          input.emit({ kind: "activity.updated", key, status: "completed" });
        };
        input.emit({ kind: "assistant.delta", text: "scope the history feature." });
        tool("t1");
        input.emit({ kind: "assistant.delta", text: "The Scuttle watcher" });
        input.emit({ kind: "assistant.delta", text: " saw a dirty tree.\n" });
        tool("t2");
        input.emit({ kind: "assistant.delta", text: "I opened PR #17." });
        tool("t3");
        input.emit({ kind: "assistant.delta", text: "\n\nAlready spaced." });
        return { finalText: "ignored" };
      },
    );

    await runApp((events) =>
      Effect.gen(function* () {
        const threads = yield* ThreadService.ThreadService;
        yield* startThread(repo, "spacing", "Spacing");
        yield* awaitTurn(events, { userMessage: "Spacing" });
        const expected =
          "scope the history feature.\n\nThe Scuttle watcher saw a dirty tree.\n\nI opened PR #17.\n\nAlready spaced.";
        expect(findTurn(events, { userMessage: "Spacing" }, "completed")?.assistantMessage).toBe(
          expected,
        );
        const streamed = events
          .flatMap((e) => (e.kind === "turn.delta" && e.channel === "assistant" ? [e.delta] : []))
          .join("");
        expect(streamed).toBe(expected);
      }),
    );
  });
});
