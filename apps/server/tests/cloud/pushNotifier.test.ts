import { describe, expect, it } from "bun:test";
import {
  AgentDelegationQuestion,
  PendingApproval,
  SendPushNotifyRequest,
  strictParseOptions,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { SqliteDatabase } from "../../src/persistence/Sqlite.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { insertApprovalRow } from "../../src/services/turnRunnerHelpers.ts";
import { createProjectAgent } from "../support/appRun.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { waitUntil } from "../support/wait.ts";
import {
  completedTurn,
  json,
  makeFakeCloud,
  runCloudApp,
  SESSION_TOKEN,
  signIn,
  standardHandler,
} from "./cloudHarness.ts";
import { pair } from "./fakeFleetCloud.ts";

const dirs = useTempDirs();
const pushPath = "/v1/push/notify";
const setup = () => {
  const dataDir = dirs.make("scuttle-push-");
  const fake = makeFakeCloud((call) =>
    call.url.endsWith(pushPath)
      ? json({ sent: 1, skipped: 0, disabled: false })
      : standardHandler(call),
  );
  const calls = () => fake.calls.filter((c) => c.url.endsWith(pushPath));
  const awaitCalls = (count: number) =>
    Effect.promise(() => waitUntil(() => calls().length >= count, 1500));

  return { dataDir, fake, enablePush: true, calls, awaitCalls };
};

describe("push notifier", () => {
  it("uses a headless machine token, collapses bursts and sends each actionable event", async () => {
    const options = setup();
    pair(options.dataDir, "machine-a");
    let now = Date.now();
    await runCloudApp({ ...options, cloudNow: () => new Date(now) }, (_events, publish) =>
      Effect.gen(function* () {
        const { agent } = yield* createProjectAgent(options.dataDir, "Example");
        const thread = readThreadById((yield* SqliteDatabase).db, agent.primaryThreadId);
        if (!thread) throw new Error("Missing primary thread");

        const turn = { ...completedTurn("turn-checkin"), threadId: thread.id };
        const approval = Schema.decodeUnknownSync(PendingApproval)({
          id: "approval-1",
          threadId: thread.id,
          turnId: turn.id,
          kind: "permission",
          title: "Run tests?",
          status: "pending",
          options: [],
          createdAt: turn.startedAt,
        });
        const question = Schema.decodeUnknownSync(AgentDelegationQuestion)({
          id: "worker-question",
          delegationId: "worker",
          agentId: agent.id,
          parentThreadId: thread.id,
          childThreadId: "child",
          kind: "other",
          question: "Which branch?",
          status: "pending",
          bounceNumber: 1,
          createdAt: turn.startedAt,
        });
        const waiting = {
          ...thread,
          status: { kind: "needs-input" as const, approvalId: approval.id },
        };
        for (let n = 0; n < 3; n++) {
          yield* publish({ kind: "approval.updated", approval });
          yield* publish({
            kind: "approval.updated",
            approval: { ...approval, kind: "question", title: "Proceed?" },
          });
          yield* publish({ kind: "agent.delegation.question.upserted", question });
          yield* publish({ kind: "thread.upserted", thread: waiting });
          yield* publish({
            kind: "turn.upserted",
            turn: { ...turn, status: "failed", error: "Failed" },
          });
          yield* publish({ kind: "turn.upserted", turn: { ...turn, origin: "checkin" } });
          yield* publish({ kind: "turn.upserted", turn });
        }
        yield* options.awaitCalls(7);
        const requests = options.calls().map((call) => {
          expect(call.method).toBe("POST");
          expect(call.authorization).toBe("Bearer fake-machine-token");

          return Schema.decodeUnknownSync(SendPushNotifyRequest)(
            JSON.parse(call.body ?? "null"),
            strictParseOptions,
          );
        });
        expect(requests.map((r) => r.category)).toEqual([
          "approval",
          "question",
          "question",
          "needs_input",
          "turn_failed",
          "check_in",
          "turn_completed",
        ]);
        expect(requests[0]).toMatchObject({
          title: "Approval needed: " + thread.title,
          body: "Run tests?",
          environmentId: "machine-a",
          agentId: agent.id,
        });
        expect(requests[1]).toMatchObject({
          title: thread.title + " has a question",
          body: "Proceed?",
        });
        expect(requests[2]?.body).toBe("Which branch?");
        expect(requests.every((r) => r.threadId === thread.id && r.collapseId)).toBe(true);

        now += 10001;
        yield* publish({ kind: "thread.upserted", thread: waiting });
        yield* publish({ kind: "approval.updated", approval: { ...approval, status: "resolved" } });
        yield* publish({ kind: "turn.upserted", turn: { ...turn, origin: "system" } });
        yield* publish({ kind: "turn.upserted", turn: { ...turn, status: "running" } });
        yield* publish({ kind: "turn.upserted", turn: { ...turn, origin: "checkin" } });
        yield* options.awaitCalls(8);
        expect(options.calls()[7]?.body).toBe(options.calls()[5]?.body);
      }),
    );
  });

  it("announces a question once and not that its turn completed", async () => {
    const options = setup();
    pair(options.dataDir, "machine-a");
    let now = Date.now();
    await runCloudApp({ ...options, cloudNow: () => new Date(now) }, (_events, publish) =>
      Effect.gen(function* () {
        const { agent } = yield* createProjectAgent(options.dataDir, "Example");
        const { db } = yield* SqliteDatabase;
        const thread = readThreadById(db, agent.primaryThreadId);
        if (!thread) throw new Error("Missing primary thread");
        const turn = { ...completedTurn("turn-asked"), threadId: thread.id };
        db.query(
          `INSERT INTO turns (id, thread_id, seq, user_message, model_selection_json, status, started_at)
           VALUES (?, ?, 1, 'Hi', '{}', 'completed', ?)`,
        ).run(turn.id, thread.id, turn.startedAt);
        const approval = Schema.decodeUnknownSync(PendingApproval)({
          id: "question-1",
          threadId: thread.id,
          turnId: turn.id,
          kind: "question",
          title: "Ship it?",
          status: "pending",
          options: [],
          createdAt: turn.startedAt,
        });
        insertApprovalRow(db, approval, undefined, true);
        const waiting = {
          ...thread,
          status: { kind: "needs-input" as const, approvalId: approval.id, turnEnded: true },
        };
        const running = {
          kind: "running" as const,
          startedAt: turn.startedAt,
          phase: "working" as const,
        };

        yield* publish({ kind: "thread.upserted", thread: waiting });
        yield* publish({ kind: "turn.upserted", turn });
        now += 10_001;
        yield* publish({ kind: "thread.upserted", thread: { ...thread, status: running } });
        yield* publish({ kind: "thread.upserted", thread: waiting });
        yield* publish({ kind: "turn.upserted", turn: { ...turn, status: "failed", error: "x" } });
        yield* options.awaitCalls(2);
        const categories = options
          .calls()
          .map((call) =>
            Schema.decodeUnknownSync(SendPushNotifyRequest)(JSON.parse(call.body ?? "")),
          )
          .map((request) => request.category);
        expect(categories).toEqual(["needs_input", "turn_failed"]);
      }),
    );
  });

  it("falls back to the active session and keeps delivering after network failures and 404s", async () => {
    const options = setup();
    await runCloudApp(options, (_events, publish) =>
      Effect.gen(function* () {
        yield* signIn;
        options.fake.setHandler(() => {
          throw new Error("offline");
        });
        yield* publish({ kind: "turn.upserted", turn: completedTurn("offline") });
        yield* options.awaitCalls(1);
        options.fake.setHandler(standardHandler);
        yield* publish({ kind: "turn.upserted", turn: completedTurn("unsupported") });
        yield* options.awaitCalls(2);
        options.fake.setHandler(() => json({ sent: 1, skipped: 0, disabled: false }));
        yield* publish({ kind: "turn.upserted", turn: completedTurn("online") });
        yield* options.awaitCalls(3);
        expect(options.calls().map((c) => c.authorization)).toEqual(
          Array(3).fill("Bearer " + SESSION_TOKEN),
        );
      }),
    );
  });
});
