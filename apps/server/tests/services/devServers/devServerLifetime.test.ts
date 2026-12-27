import { describe, expect, it } from "bun:test";
import { ThreadId } from "@scuttle/shared/ids";
import {
  finishedOwners,
  finishedThreadOf,
} from "../../../src/services/devServers/devServerLifetime.ts";
import { readDelegationByChildThreadId } from "../../../src/services/agent/agentWorkStore.ts";
import { readThreadById } from "../../../src/services/threadStore.ts";
import { makeMemoryDb } from "../../support/memoryDb.ts";
import {
  insertHistoryAgent,
  insertHistoryProject,
  insertHistoryThread,
  insertHistoryWorkerDelegation,
} from "../../support/threadHistoryFixtures.ts";

const LEAD = ThreadId.make("thread-lead");
const WORKER = ThreadId.make("thread-worker");
const DONE_AT = "2026-12-23T10:00:00.000Z";

const makeCrew = () => {
  const { db } = makeMemoryDb();
  insertHistoryProject(db, "p", "P");
  for (const id of [LEAD, WORKER]) {
    insertHistoryThread(db, { id, projectId: "p", title: id, updatedAt: DONE_AT });
  }
  insertHistoryAgent(db, { id: "agent", projectId: "p", primaryThreadId: LEAD });
  insertHistoryWorkerDelegation(db, {
    id: "d",
    agentId: "agent",
    parentThreadId: LEAD,
    childThreadId: WORKER,
    title: "Work",
  });

  const setWorker = (status: string) => {
    db.query("UPDATE agent_delegations SET status = ?, completed_at = ?").run(status, DONE_AT);
    const delegation = readDelegationByChildThreadId(db, WORKER);
    if (delegation === null) throw new Error("The delegation is missing.");
    return delegation;
  };
  const readThread = (id: ThreadId) => {
    const thread = readThreadById(db, id);
    if (thread === null) throw new Error(`Thread ${id} is missing.`);
    return thread;
  };

  return { db, setWorker, readThread };
};

describe("finished threads", () => {
  it.each(["completed", "failed", "canceled", "needs_review"])(
    "counts a %s worker as finished",
    (status) => {
      const delegation = makeCrew().setWorker(status);

      expect(finishedThreadOf({ kind: "agent.delegation.upserted", delegation })).toEqual({
        threadId: WORKER,
        at: DONE_AT,
      });
    },
  );

  it.each(["queued", "running", "waiting_parent"])("keeps a %s worker's servers", (status) => {
    const delegation = makeCrew().setWorker(status);

    expect(finishedThreadOf({ kind: "agent.delegation.upserted", delegation })).toBeNull();
  });

  it("keeps an idle agent's servers until its thread is archived or deleted", () => {
    const thread = makeCrew().readThread(LEAD);

    expect(thread.status.kind).toBe("idle");
    expect(finishedThreadOf({ kind: "thread.upserted", thread })).toBeNull();
    expect(
      finishedThreadOf({ kind: "thread.upserted", thread: { ...thread, archivedAt: DONE_AT } }),
    ).toEqual({ threadId: LEAD, at: DONE_AT });
    expect(finishedThreadOf({ kind: "thread.deleted", threadId: LEAD })).toEqual({
      threadId: LEAD,
      at: null,
    });
  });

  it("finds the owners that finished while Scuttle was down", () => {
    const { db, setWorker } = makeCrew();
    const gone = ThreadId.make("thread-gone");
    const owners = new Map([LEAD, WORKER, gone, null].map((id) => [id, DONE_AT] as const));

    setWorker("running");
    expect(finishedOwners(db, owners).map(({ threadId }) => threadId)).toEqual([gone]);
    setWorker("completed");
    expect(finishedOwners(db, owners).map(({ threadId }) => threadId)).toEqual([WORKER, gone]);
  });
});
