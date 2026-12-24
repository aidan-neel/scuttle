import { Database } from "bun:sqlite";
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { Agent, AgentDelegation, ThreadDetail } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { type ScuttleServerHandle, startScuttleServer } from "../../src/server.ts";
import {
  MAX_RESTART_RESUMES,
  RESTART_ERROR,
} from "../../src/services/agent/agentMaintenanceStore.ts";
import { RESUME_PROMPT } from "../../src/services/agent/agentWorkerResume.ts";
import * as completionCheck from "../../src/services/agent/completionCheck.ts";
import type {
  CompletionEvidence,
  CompletionProbe,
} from "../../src/services/agent/completionCheck.ts";
import { listInboundDelegations } from "../../src/services/environment/remote/inboundDelegations.ts";
import { foundPr } from "../support/completionProbes.ts";
import { makeCrewHarness, until } from "../support/crewHarness.ts";

const decodeAgents = Schema.decodeUnknownSync(Schema.Array(Agent));
const decodeDelegation = Schema.decodeUnknownSync(AgentDelegation);
const decodeDetail = Schema.decodeUnknownSync(ThreadDetail);

const verifiedEvidence = (url: string): CompletionEvidence => ({
  diff: { kind: "known", commitsAhead: 1, uncommittedFiles: 0 },
  pr: foundPr(url),
});

const removeDir = async (dir: string) => {
  await until(() => {
    try {
      NodeFS.rmSync(dir, { recursive: true, force: true });
      return !NodeFS.existsSync(dir);
    } catch {
      return false;
    }
  });
};

const makeRestartHost = (options: { readonly completionProbe?: CompletionProbe } = {}) => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-reconcile-"));
  const dbPath = NodePath.join(root, "state.sqlite");
  const prompts: string[] = [];
  let workersHang = true;
  let resumesHang = false;
  const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(
    (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
      prompts.push(input.prompt);
      const isWorker = /^Task \(\w+\): /m.test(input.prompt);
      const isResume = input.prompt.includes(RESUME_PROMPT);
      const hangs = isResume ? resumesHang : isWorker ? workersHang : false;
      if (!hangs) return Promise.resolve({ finalText: "Ok." });
      return new Promise((resolve) =>
        input.signal.addEventListener("abort", () => resolve({ interrupted: true }), {
          once: true,
        }),
      );
    },
  );
  const probeSpy = options.completionProbe
    ? spyOn(completionCheck, "makeCompletionProbe").mockReturnValue(options.completionProbe)
    : null;
  let server: ScuttleServerHandle | null = null;
  const start = async () => {
    server = await startScuttleServer({
      host: "127.0.0.1",
      port: 0,
      dbPath,
      dataDir: root,
      seedCwdProject: false,
    });
  };
  const stop = async () => {
    await server?.stop();
    server = null;
  };
  const request = async (path: string, method = "GET", body?: unknown): Promise<unknown> => {
    const response = await fetch(`${server!.url}${path}`, {
      method,
      ...(body !== undefined
        ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
        : {}),
    });
    if (!response.ok) throw new Error(`${method} ${path}: ${await response.text()}`);
    return response.status === 204 ? null : response.json();
  };
  const withDb = <T>(fn: (db: Database) => T): T => {
    const db = new Database(dbPath);
    try {
      return fn(db);
    } finally {
      db.close();
    }
  };
  const captain = async () => {
    await request("/api/projects", "POST", { path: root, name: "reconcile" });
    const agent = decodeAgents(await request("/api/agents")).find((a) => a.projectPath === root);
    if (!agent) throw new Error("No captain was seeded.");
    return agent;
  };
  const delegate = async (
    agent: Agent,
    title: string,
    kind: "task" | "pr" = "task",
  ): Promise<AgentDelegation> =>
    decodeDelegation(
      await request(`/api/agents/${agent.id}/delegations`, "POST", {
        role: "small",
        kind,
        title,
        brief: title,
        runtime: "local",
      }),
    );
  const wakeups = async (threadId: string) =>
    decodeDetail(await request(`/api/threads/${threadId}`)).turns.filter((turn) =>
      turn.userMessage.includes("Scuttle woke you"),
    );

  return {
    prompts,
    start,
    stop,
    restart: async () => {
      await stop();
      await start();
    },
    request,
    withDb,
    captain,
    delegate,
    wakeups,
    hangWorkers: (hang: boolean) => {
      workersHang = hang;
    },
    hangResumes: (hang: boolean) => {
      resumesHang = hang;
    },
    dispose: async () => {
      await stop();
      spy.mockRestore();
      probeSpy?.mockRestore();
      await removeDir(root);
    },
  };
};

describe("reconciling delegation outcomes across restarts", () => {
  const disposers: Array<() => Promise<void>> = [];
  afterEach(async () => {
    while (disposers.length > 0) await disposers.pop()!();
  });

  const makeHost = (options: { readonly completionProbe?: CompletionProbe } = {}) => {
    const host = makeRestartHost(options);
    disposers.push(() => host.dispose());
    return host;
  };

  it("restores queued first turns with their original brief and saved global limit", async () => {
    const host = makeHost();
    await host.start();
    const captain = await host.captain();
    await expect(
      host.request("/api/system/workers", "PATCH", { maxWorkers: 1.5 }),
    ).rejects.toThrow();
    await host.request("/api/system/workers", "PATCH", { maxWorkers: 1 });
    await host.delegate(captain, "First");
    const queued = await host.delegate(captain, "Deferred brief");
    expect(queued.queue).toEqual({ position: 1, reason: "cap" });
    expect(host.prompts.some((p) => p.includes("Deferred brief"))).toBe(false);
    host.hangWorkers(false);
    await host.restart();
    expect(await host.request("/api/system/workers")).toMatchObject({ maxWorkers: 1 });
    await until(() => host.prompts.some((p) => p.includes("Task (task): Deferred brief")), 15000);
    expect(host.prompts.filter((p) => p.includes("Task (task): Deferred brief"))).toHaveLength(1);
  }, 30000);

  it("settles a worker whose completed turn landed during shutdown without resuming it", async () => {
    const host = makeHost();
    await host.start();
    const captain = await host.captain();
    const worker = await host.delegate(captain, "Finish during restart");
    await host.stop();

    const now = new Date().toISOString();
    host.withDb((db) => {
      db.query(
        `UPDATE turns
         SET status = 'completed', assistant_message = 'Shipped cleanly.', error = NULL, completed_at = ?
         WHERE thread_id = ?`,
      ).run(now, worker.childThreadId);
      db.query(`UPDATE threads SET status_json = '{"kind":"idle"}' WHERE id = ?`).run(
        worker.childThreadId,
      );
      db.query(
        "UPDATE agent_delegations SET status = 'running', completed_at = NULL, result_summary = NULL WHERE id = ?",
      ).run(worker.id);
    });

    await host.start();
    await until(async () => {
      const wakeups = await host.wakeups(captain.primaryThreadId);
      return wakeups.length === 1 && wakeups[0]!.status === "completed";
    });

    expect(host.prompts.some((prompt) => prompt.includes(RESUME_PROMPT))).toBe(false);
    const row = host.withDb((db) =>
      db
        .query<{ status: string; result_summary: string | null }, [string]>(
          "SELECT status, result_summary FROM agent_delegations WHERE id = ?",
        )
        .get(worker.id),
    );
    expect(row?.status).toBe("completed");
    expect(row?.result_summary).toContain("Shipped cleanly.");
    expect(host.prompts.at(-1)).toContain("[completed]");
    expect(host.prompts.at(-1)).toContain("Finish during restart");
  }, 15_000);

  it("settles a failed worker turn instead of re-queuing it on restart", async () => {
    const host = makeHost();
    await host.start();
    const captain = await host.captain();
    const worker = await host.delegate(captain, "Fail during restart");
    await host.stop();

    const now = new Date().toISOString();
    host.withDb((db) => {
      db.query(
        `UPDATE turns
         SET status = 'failed', assistant_message = '', error = 'Provider crashed', completed_at = ?
         WHERE thread_id = ?`,
      ).run(now, worker.childThreadId);
      db.query(`UPDATE threads SET status_json = '{"kind":"idle"}' WHERE id = ?`).run(
        worker.childThreadId,
      );
      db.query(
        "UPDATE agent_delegations SET status = 'running', completed_at = NULL, result_summary = NULL WHERE id = ?",
      ).run(worker.id);
    });

    await host.start();
    await until(async () => {
      const wakeups = await host.wakeups(captain.primaryThreadId);
      return wakeups.length === 1 && wakeups[0]!.status === "completed";
    });

    expect(host.prompts.some((prompt) => prompt.includes(RESUME_PROMPT))).toBe(false);
    const row = host.withDb((db) =>
      db
        .query<{ status: string; result_summary: string | null }, [string]>(
          "SELECT status, result_summary FROM agent_delegations WHERE id = ?",
        )
        .get(worker.id),
    );
    expect(row?.status).toBe("failed");
    expect(row?.result_summary).toContain("Provider crashed");
  }, 15_000);

  it("does not cancel a completed worker that survived more than MAX_RESTART_RESUMES prior restarts", async () => {
    const host = makeHost();
    await host.start();
    const captain = await host.captain();
    const worker = await host.delegate(captain, "Resilient worker");
    await host.stop();

    const now = new Date().toISOString();
    host.withDb((db) => {
      for (let i = 1; i <= MAX_RESTART_RESUMES + 1; i += 1) {
        db.query(
          `INSERT INTO turns (id, thread_id, seq, origin, session_epoch, user_message, assistant_message, thinking_text, status, started_at, completed_at, cost_usd, model_selection_json, error)
           SELECT ?1, thread_id, seq + ?2, origin, session_epoch, user_message, '', '', 'interrupted', started_at, ?3, 0, model_selection_json, ?4
           FROM turns WHERE thread_id = ?5 ORDER BY seq ASC LIMIT 1`,
        ).run(`prior-restart-${i}`, i, now, RESTART_ERROR, worker.childThreadId);
      }
      db.query(
        `INSERT INTO turns (id, thread_id, seq, origin, session_epoch, user_message, assistant_message, thinking_text, status, started_at, completed_at, cost_usd, model_selection_json, error)
         SELECT 'final-done', thread_id, seq + ?1, origin, session_epoch, user_message, 'Finally finished.', '', 'completed', started_at, ?2, 0, model_selection_json, NULL
         FROM turns WHERE thread_id = ?3 ORDER BY seq ASC LIMIT 1`,
      ).run(MAX_RESTART_RESUMES + 2, now, worker.childThreadId);
      db.query(
        "UPDATE agent_delegations SET status = 'running', completed_at = NULL, result_summary = NULL WHERE id = ?",
      ).run(worker.id);
    });

    await host.start();
    await until(async () => {
      const wakeups = await host.wakeups(captain.primaryThreadId);
      return wakeups.length === 1 && wakeups[0]!.status === "completed";
    });

    expect(host.prompts.some((prompt) => prompt.includes(RESUME_PROMPT))).toBe(false);
    const row = host.withDb((db) =>
      db
        .query<{ status: string; result_summary: string | null }, [string]>(
          "SELECT status, result_summary FROM agent_delegations WHERE id = ?",
        )
        .get(worker.id),
    );
    expect(row?.status).toBe("completed");
    expect(row?.result_summary).toContain("Finally finished.");
  }, 15_000);

  it("self-heals a queued worker whose latest turn already completed", async () => {
    const host = makeHost();
    await host.start();
    const captain = await host.captain();
    const worker = await host.delegate(captain, "Wrongly queued");
    await host.stop();

    const now = new Date().toISOString();
    host.withDb((db) => {
      db.query(
        `UPDATE turns
         SET status = 'completed', assistant_message = 'Already done.', error = NULL, completed_at = ?
         WHERE thread_id = ?`,
      ).run(now, worker.childThreadId);
      db.query(
        "UPDATE agent_delegations SET status = 'queued', completed_at = NULL WHERE id = ?",
      ).run(worker.id);
    });

    await host.start();
    await until(async () => {
      const wakeups = await host.wakeups(captain.primaryThreadId);
      return wakeups.length === 1 && wakeups[0]!.status === "completed";
    });

    expect(host.prompts.some((prompt) => prompt.includes(RESUME_PROMPT))).toBe(false);
    const row = host.withDb((db) =>
      db
        .query<{ status: string }, [string]>("SELECT status FROM agent_delegations WHERE id = ?")
        .get(worker.id),
    );
    expect(row?.status).toBe("completed");
  }, 15_000);

  it("re-runs PR verification on restart when a PR worker finished before shutdown", async () => {
    const prUrl = "https://github.com/example/repo/pull/42";
    let probed = 0;
    const host = makeHost({
      completionProbe: () =>
        Effect.sync(() => {
          probed += 1;
          return verifiedEvidence(prUrl);
        }),
    });
    await host.start();
    const captain = await host.captain();
    const worker = await host.delegate(captain, "Open PR", "pr");
    await host.stop();

    const now = new Date().toISOString();
    host.withDb((db) => {
      db.query(
        `UPDATE turns
         SET status = 'completed', assistant_message = ?, error = NULL, completed_at = ?
         WHERE thread_id = ?`,
      ).run(`Opened ${prUrl}`, now, worker.childThreadId);
      db.query(
        "UPDATE agent_delegations SET status = 'running', completed_at = NULL, result_summary = NULL WHERE id = ?",
      ).run(worker.id);
    });

    await host.start();
    await until(async () => {
      const wakeups = await host.wakeups(captain.primaryThreadId);
      return wakeups.length === 1 && wakeups[0]!.status === "completed";
    });

    expect(probed).toBe(1);
    expect(host.prompts.some((prompt) => prompt.includes(RESUME_PROMPT))).toBe(false);
    const row = host.withDb((db) =>
      db
        .query<{ status: string; pr_url: string | null }, [string]>(
          "SELECT status, pr_url FROM agent_delegations WHERE id = ?",
        )
        .get(worker.id),
    );
    expect(row?.status).toBe("completed");
    expect(row?.pr_url).toBe(prUrl);
  }, 15_000);

  it("keeps holding a worker for its PR's checks across a restart and wakes the lead once", async () => {
    const prUrl = "https://github.com/example/repo/pull/43";
    let failedChecks = 0;
    let looks = 0;
    const host = makeHost({
      completionProbe: () =>
        Effect.sync(() => {
          looks += 1;
          return {
            ...verifiedEvidence(prUrl),
            pr: foundPr(prUrl, { failedChecks, pendingChecks: 3 }),
          };
        }),
    });
    host.hangWorkers(false);
    await host.start();
    const captain = await host.captain();
    const worker = await host.delegate(captain, "Open PR", "pr");
    const readStatus = () =>
      host.withDb((db) =>
        db
          .query<{ status: string }, [string]>("SELECT status FROM agent_delegations WHERE id = ?")
          .get(worker.id),
      )?.status;
    await until(() => looks === 1);
    expect(readStatus()).toBe("running");
    expect(await host.wakeups(captain.primaryThreadId)).toHaveLength(0);

    await host.stop();
    failedChecks = 1;
    await host.start();
    await until(async () => (await host.wakeups(captain.primaryThreadId)).length > 0);

    expect(readStatus()).toBe("needs_review");
    expect(looks).toBe(2);
    expect(await host.wakeups(captain.primaryThreadId)).toHaveLength(1);
    expect(host.prompts.some((prompt) => prompt.includes(RESUME_PROMPT))).toBe(false);
  }, 15_000);

  it("keeps a lead worker waiting for its sub-worker across restart without sending RESUME_PROMPT to the lead", async () => {
    const host = makeHost();
    await host.start();
    const captain = await host.captain();
    const lead = await host.delegate(captain, "Lead");
    await host.request(`/api/threads/${lead.childThreadId}/delegations`, "POST", {
      role: "small",
      kind: "task",
      title: "Nested",
      brief: "Nested",
      runtime: "local",
    });
    await host.stop();

    const now = new Date().toISOString();
    host.withDb((db) => {
      db.query(
        `UPDATE turns
         SET status = 'completed', assistant_message = 'Waiting on Nested.', error = NULL, completed_at = ?
         WHERE thread_id = ?`,
      ).run(now, lead.childThreadId);
      db.query(`UPDATE threads SET status_json = '{"kind":"idle"}' WHERE id = ?`).run(
        lead.childThreadId,
      );
      db.query(
        "UPDATE agent_delegations SET status = 'running', completed_at = NULL WHERE id = ?",
      ).run(lead.id);
    });

    await host.start();
    await until(async () => {
      const wakeups = await host.wakeups(captain.primaryThreadId);
      return wakeups.length === 1 && wakeups[0]!.status === "completed";
    });

    expect(host.prompts.filter((prompt) => prompt.includes(RESUME_PROMPT))).toHaveLength(1);
    const leadDetail = decodeDetail(await host.request(`/api/threads/${lead.childThreadId}`));
    expect(leadDetail.turns.some((turn) => turn.userMessage.includes(RESUME_PROMPT))).toBe(false);
    expect(leadDetail.turns.some((turn) => turn.userMessage.includes("Scuttle woke you"))).toBe(
      true,
    );
  }, 15_000);

  it("settles a waiting_parent worker that completes with a PR URL requiring verification", async () => {
    const prUrl = "https://github.com/example/repo/pull/99";
    const crew = await makeCrewHarness(
      {},
      { completionProbe: () => Effect.succeed(verifiedEvidence(prUrl)) },
    );
    disposers.push(() => crew.dispose());

    const worker = await crew.delegate("Blocked PR worker");
    await crew.started("Blocked PR worker");
    crew.db
      .query("UPDATE agent_delegations SET status = 'waiting_parent' WHERE id = ?")
      .run(worker.id);
    crew.finish("Blocked PR worker", `Opened ${prUrl}`);

    await until(() => crew.workers().find((d) => d.id === worker.id)?.status === "completed");
    expect(crew.workers().find((d) => d.id === worker.id)?.prUrl).toBe(prUrl);
  }, 15_000);

  it("skips deleted inbound worker threads instead of failing listInboundDelegations", async () => {
    const crew = await makeCrewHarness();
    disposers.push(() => crew.dispose());

    const gone = await crew.delegate("Deleted inbound worker");
    const live = await crew.delegate("Live inbound worker");
    await crew.started("Deleted inbound worker");
    await crew.started("Live inbound worker");
    crew.db
      .query(
        `INSERT INTO inbound_delegations (delegation_id, origin_environment_id, request_id, seat_index)
         VALUES (?, 'origin-a', 'req-gone', 0), (?, 'origin-a', 'req-live', 0)`,
      )
      .run(gone.id, live.id);
    await crew.run(crew.threads.remove(gone.childThreadId));

    const snapshots = await crew.run(listInboundDelegations({ origin: "origin-a" }));
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]!.delegation.id).toBe(live.id);
  }, 15_000);
});
