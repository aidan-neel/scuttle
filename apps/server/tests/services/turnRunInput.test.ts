import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { ThreadId } from "@scuttle/shared/ids";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { buildHarnessTurnInput } from "../../src/services/turnRunInput.ts";
import { fakeProviderConfig } from "../support/fakeProvider.ts";
import {
  insertHistoryAgent,
  insertHistoryProject,
  insertHistoryThread,
  insertHistoryWorkerDelegation,
} from "../support/threadHistoryFixtures.ts";

describe("buildHarnessTurnInput thread role", () => {
  let db: Database;

  beforeEach(() => {
    db = new Database(":memory:");
    applyScuttleMigrations(db);
    insertHistoryProject(db, "project-1", "Scuttle");
    for (const id of ["thread-plain", "thread-agent", "thread-worker"]) {
      insertHistoryThread(db, {
        id,
        projectId: "project-1",
        title: id,
        updatedAt: "2026-12-01T00:00:00.000Z",
      });
    }
    insertHistoryAgent(db, {
      id: "agent-1",
      projectId: "project-1",
      primaryThreadId: "thread-agent",
    });
    insertHistoryWorkerDelegation(db, {
      id: "delegation-1",
      agentId: "agent-1",
      parentThreadId: "thread-agent",
      childThreadId: "thread-worker",
      title: "Settled worker",
    });
  });

  afterEach(() => db.close());

  const threadRoleOf = (threadId: string) => {
    const thread = readThreadById(db, ThreadId.make(threadId));
    if (!thread) throw new Error(`Thread ${threadId} was not seeded.`);

    return buildHarnessTurnInput({
      db,
      thread,
      providerConfig: fakeProviderConfig("codex", "codex", "codex"),
      prompt: "Go",
      providerSessionId: undefined,
      extraEnv: undefined,
      dataDir: undefined,
      launchOptions: undefined,
    }).threadRole;
  };

  it("marks a worker's turn even after its delegation settled", () => {
    expect(threadRoleOf("thread-worker")).toBe("worker");
  });

  it("does not mark regular threads or persistent agents as workers", () => {
    expect(threadRoleOf("thread-plain")).toBe("thread");
    expect(threadRoleOf("thread-agent")).toBe("agent-primary");
  });
});
