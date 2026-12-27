import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import * as Effect from "effect/Effect";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { ApprovalDecision, HarnessTurnInput } from "../../src/providers/types.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { awaitTurn, findTurn, runApp, startThread } from "../support/appRun.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const APP_FILES = { "app.txt": "v0\n" };

interface ApprovalStateRow {
  readonly id: string;
  readonly status: string;
  readonly selected_option_id: string | null;
  readonly dismissed: number;
  readonly resolved_at: string | null;
}

const readApprovalStates = (db: import("bun:sqlite").Database): ReadonlyArray<ApprovalStateRow> =>
  db
    .query<ApprovalStateRow, []>(
      "SELECT id, status, selected_option_id, dismissed, resolved_at FROM approvals ORDER BY created_at",
    )
    .all();

const expectDismissed = (rows: ReadonlyArray<ApprovalStateRow>, count: number): void => {
  expect(rows).toHaveLength(count);
  for (const row of rows) {
    expect(row.status).toBe("resolved");
    expect(row.selected_option_id).toBe("__dismissed__");
    expect(row.dismissed).toBe(1);
    expect(row.resolved_at).not.toBeNull();
  }
};

const resolvedApprovalEvents = (
  events: ReadonlyArray<import("@scuttle/contracts").ServerPushEvent>,
) =>
  events.filter(
    (event) =>
      event.kind === "approval.updated" &&
      event.approval.status === "resolved" &&
      event.approval.dismissed === true,
  );

const ask = (
  kind: "question" | "permission",
  title: string,
  resolve: (d: ApprovalDecision) => void,
) => ({
  kind: "approval.requested" as const,
  requestId: title,
  approvalKind: kind,
  title,
  options: [{ id: "allow", label: "Allow" }],
  resolve,
});

describe("pending approval cleanup", () => {
  const temp = useTempDirs();
  afterEach(() => mock.restore());

  it("dismisses pending Q&A and permission approvals when a turn settles completed", async () => {
    const { repo } = temp.gitRepo("scuttle-cleanup-complete-", APP_FILES);
    const decisions: ApprovalDecision[] = [];
    spyOn(claudeAdapter, "runTurn").mockImplementation(async (input: HarnessTurnInput) => {
      input.emit(ask("question", "Which?", (decision) => decisions.push(decision)));
      input.emit(ask("permission", "Run it?", (decision) => decisions.push(decision)));
      return { finalText: "Done" };
    });

    await runApp((events) =>
      Effect.gen(function* () {
        const { db } = yield* Sqlite.SqliteDatabase;
        yield* startThread(repo, "cleanup", "Ask and settle");
        yield* awaitTurn(events, { userMessage: "Ask and settle" }, "completed");

        expectDismissed(readApprovalStates(db), 2);
        expect(resolvedApprovalEvents(events)).toHaveLength(2);
        expect(decisions).toEqual([
          { optionId: "", dismissed: true },
          { optionId: "", dismissed: true },
        ]);
      }),
    );
  });

  it("dismisses pending approvals when a turn settles failed", async () => {
    const { repo } = temp.gitRepo("scuttle-cleanup-failed-", APP_FILES);
    spyOn(claudeAdapter, "runTurn").mockImplementation(async (input: HarnessTurnInput) => {
      input.emit(ask("permission", "Run it?", () => undefined));
      throw new Error("provider exploded");
    });

    await runApp((events) =>
      Effect.gen(function* () {
        const { db } = yield* Sqlite.SqliteDatabase;
        yield* startThread(repo, "cleanup", "Fail it");
        yield* awaitTurn(events, { userMessage: "Fail it" }, "failed");

        expectDismissed(readApprovalStates(db), 1);
        expect(resolvedApprovalEvents(events)).toHaveLength(1);
      }),
    );
  });

  it("dismisses pending approvals when a turn is interrupted", async () => {
    const { repo } = temp.gitRepo("scuttle-cleanup-interrupt-", APP_FILES);
    const requested = Promise.withResolvers<void>();
    spyOn(claudeAdapter, "runTurn").mockImplementation(async (input: HarnessTurnInput) => {
      input.emit(ask("question", "Which?", () => undefined));
      requested.resolve();
      await new Promise<void>((resolve) => {
        input.signal.addEventListener("abort", () => resolve(), { once: true });
      });
      return { interrupted: true };
    });

    await runApp((events) =>
      Effect.gen(function* () {
        const { db } = yield* Sqlite.SqliteDatabase;
        const threads = yield* ThreadService.ThreadService;
        const created = yield* startThread(repo, "cleanup", "Wait");
        yield* Effect.promise(() => requested.promise);
        yield* threads.interrupt(created.thread.id);
        yield* awaitTurn(events, { userMessage: "Wait" }, "interrupted");

        expectDismissed(readApprovalStates(db), 1);
        expect(resolvedApprovalEvents(events)).toHaveLength(1);
      }),
    );
  });

  it("dismisses pending approvals on the thread when the user sends a new message", async () => {
    const { repo } = temp.gitRepo("scuttle-cleanup-send-", APP_FILES);
    const requested = Promise.withResolvers<void>();
    const decisions: ApprovalDecision[] = [];
    spyOn(claudeAdapter, "runTurn").mockImplementation(async (input: HarnessTurnInput) => {
      if (input.prompt.includes("First")) {
        input.emit(ask("question", "Which?", (decision) => decisions.push(decision)));
        requested.resolve();
        await new Promise<void>((resolve) => {
          input.signal.addEventListener("abort", () => resolve(), { once: true });
        });
        return { interrupted: true };
      }
      return { finalText: "Second done" };
    });

    await runApp((events) =>
      Effect.gen(function* () {
        const { db } = yield* Sqlite.SqliteDatabase;
        const threads = yield* ThreadService.ThreadService;
        const created = yield* startThread(repo, "cleanup", "First");
        yield* Effect.promise(() => requested.promise);

        const outcome = yield* threads.dispatchTurn(created.thread.id, {
          prompt: "Second",
          mode: "steer",
        });
        expect(outcome.kind).toBe("steered");
        expectDismissed(readApprovalStates(db), 1);
        expect(resolvedApprovalEvents(events)).toHaveLength(1);
        expect(decisions).toEqual([{ optionId: "", dismissed: true }]);

        yield* awaitTurn(events, { userMessage: "Second" }, "completed");
      }),
    );
  });

  it("keeps a pending question answerable when the user queues a message behind it", async () => {
    const { repo } = temp.gitRepo("scuttle-cleanup-queue-", APP_FILES);
    const answer = Promise.withResolvers<ApprovalDecision>();
    const requested = Promise.withResolvers<void>();
    spyOn(claudeAdapter, "runTurn").mockImplementation(async (input: HarnessTurnInput) => {
      if (!input.prompt.includes("First")) return { finalText: "Second done" };
      input.emit(ask("question", "Which?", answer.resolve));
      requested.resolve();
      return { finalText: `Picked ${(await answer.promise).optionId}` };
    });

    await runApp((events) =>
      Effect.gen(function* () {
        const threads = yield* ThreadService.ThreadService;
        const { thread } = yield* startThread(repo, "cleanup", "First");
        yield* Effect.promise(() => requested.promise);

        const outcome = yield* threads.dispatchTurn(thread.id, { prompt: "Second", mode: "queue" });
        expect(outcome.kind).toBe("queued");
        const waiting = yield* threads.getDetail(thread.id);
        const question = waiting.turns[0]?.approvals[0];
        expect(question?.status).toBe("pending");
        expect(waiting.thread.status).toEqual({ kind: "needs-input", approvalId: question!.id });

        yield* threads.respondApproval(thread.id, question!.id, { optionId: "allow" });
        yield* awaitTurn(events, { userMessage: "First" }, "completed");
        const first = findTurn(events, { userMessage: "First" }, "completed");
        expect(first?.assistantMessage).toBe("Picked allow");
        yield* awaitTurn(events, { userMessage: "Second" }, "completed");
      }),
    );
  });
});
