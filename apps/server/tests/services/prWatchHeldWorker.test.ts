import type { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import * as EventBus from "../../src/services/EventBus.ts";
import { markPrSeenByWatches } from "../../src/services/prWatch/watchSeen.ts";
import { prSnapshot } from "../support/completionProbes.ts";
import { ghCheck, makeGhPr, PR_URL, THREAD_ID, withHarness } from "../support/prWatchHarness.ts";

const NOW = "2026-12-01T00:00:00Z";
const FAILED = makeGhPr({ statusCheckRollup: [ghCheck("test", "COMPLETED", "FAILURE", "1")] });

const insertTurn = (db: Database, id: string, seq: number) =>
  db
    .query(
      `INSERT INTO turns (id, thread_id, seq, user_message, model_selection_json, status, started_at)
       VALUES (?, ?, ?, 'x', '{}', 'completed', ?)`,
    )
    .run(id, THREAD_ID, seq, NOW);

const insertHeldWorker = (db: Database) => {
  insertTurn(db, "turn-1", 1);
  db.query(
    `INSERT INTO agent_delegations (id, parent_thread_id, child_thread_id, role, kind, title, brief, model_selection_json, status, pr_url, created_at, held_turn_id)
     VALUES ('worker', ?1, ?1, 'small', 'pr', 'Ship', 'Ship', '{}', 'running', ?2, ?3, 'turn-1')`,
  ).run(THREAD_ID, PR_URL, NOW);
};

describe("a PR watch on the PR of a held worker", () => {
  it("leaves the outcome to the worker's result until the hold ends", async () => {
    await withHarness(
      (argv) => ({ exitCode: 0, stdout: argv[1] === "pr" ? FAILED : "[]" }),
      async (h) => {
        await h.run(h.svc.watch({ threadId: THREAD_ID, url: PR_URL }));
        insertHeldWorker(h.db);
        await h.run(h.svc.pollAll());
        expect(h.dispatched).toHaveLength(0);

        insertTurn(h.db, "turn-2", 2);
        await h.run(h.svc.pollAll());
        expect(h.dispatched).toHaveLength(1);
      },
    );
  });

  it("does not repeat an outcome the result reported, but still wakes for comments", async () => {
    const comment = { id: "c1", author: { login: "bob" }, body: "Why?", createdAt: NOW };
    const failedPr = makeGhPr({
      statusCheckRollup: [ghCheck("test", "COMPLETED", "FAILURE", "1")],
      comments: [comment],
    });
    let pr = makeGhPr({ statusCheckRollup: [ghCheck("test", "IN_PROGRESS", null)] });
    await withHarness(
      (argv) => ({ exitCode: 0, stdout: argv[1] === "pr" ? pr : "[]" }),
      async (h) => {
        const watch = await h.watchAndPoll(PR_URL);
        const bus = await Effect.runPromise(EventBus.EventBus.pipe(Effect.provide(EventBus.layer)));
        const reported = prSnapshot(PR_URL, {
          headSha: "abc1234567890",
          failedChecks: 1,
          checks: [{ name: "test", status: "failed" }],
        });
        markPrSeenByWatches(h.db, bus, THREAD_ID, reported);

        pr = FAILED;
        await h.poll(watch.id);
        expect(h.dispatched).toHaveLength(0);

        pr = failedPr;
        const polled = await h.poll(watch.id);
        expect(polled.lastWakeReason).toBe("1 new review comment(s) from bob");
      },
    );
  });
});
